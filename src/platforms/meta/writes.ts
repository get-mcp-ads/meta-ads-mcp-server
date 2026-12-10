/** Copyright 2026 GetMCPAds. SPDX-License-Identifier: Apache-2.0 */
import { z } from "zod";
import type { ToolShape } from "../../tool-quality.js";
import { readBoundedText } from "../../core/http.js";
import { metaRateLimited, registerMetaExtendedWrites, verifyMetaWriteScope } from "./extended-writes.js";
type Handler = (args: Record<string, unknown>) => Promise<unknown>;
type Collector = { tool: (n: string, d: string, s: ToolShape, h: Handler) => void };

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function ko(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

/**
 * Every write is a preview until `confirm` is true.
 *
 * An assistant composes these calls: it can pick the wrong account, the wrong
 * campaign or the wrong order of magnitude on a budget. A mandatory preview
 * makes the mistake visible before it costs money, and gives a human the
 * stopping point the protocol does not guarantee.
 */
function preview(action: string, details: Record<string, unknown>) {
  return ok({
    applied: false,
    action,
    change: details,
    message:
      "Preview only, nothing was changed. Repeat the same call with confirm: true " +
      "to apply this change to the live account.",
  });
}

const confirmSchema = z
  .boolean()
  .optional()
  .describe("Set to true to actually apply the change. Without it, the tool only previews.");

/**
 * One Graph mutation, never retried. A transport failure or a server error
 * leaves the outcome unknown: the message says so, so the caller reads the
 * object before trying again.
 */
async function request(url: string, init: RequestInit, context: string, accessToken: string): Promise<unknown> {
  const redact = (text: string) => text.replaceAll(accessToken, "[redacted]");
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000), redirect: "error" });
  } catch {
    throw new Error(`${context}: Meta could not be reached or did not answer in time. The outcome is unknown; read the object before retrying.`);
  }
  let body: string;
  try {
    body = await readBoundedText(response);
  } catch {
    throw new Error(`${context}: Meta returned an unreadable response. The outcome is unknown; read the object before retrying.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = body;
  }
  const error = parsed && typeof parsed === "object" ? (parsed as { error?: unknown }).error : undefined;
  if (!response.ok || error) {
    const detail = typeof parsed === "string" ? parsed.slice(0, 300) : JSON.stringify(error ?? parsed).slice(0, 300);
    const outcome = response.status >= 500 ? " The outcome is unknown; read the object before retrying." : "";
    const rateLimited = metaRateLimited(response.status, parsed, response.headers);
    throw Object.assign(new Error(redact(`${context}: ${detail}${outcome}`)), rateLimited ? { rateLimited } : {});
  }
  return parsed;
}

export function registerMetaWrites(c: Collector, config: Record<string, string>): void {
  registerMetaExtendedWrites(c, config);
  const destination = c;
  c = { tool(n,d,s,h) { destination.tool(n,d,s,async raw => {
    try { const a=z.object(s).strict().parse(raw); if(a.confirm) await verifyMetaWriteScope(config,a); return await h(a); }
    catch(e) { const limited=(e as {rateLimited?:unknown}).rateLimited; return limited&&raw.confirm===true ? limited : ko((e as Error).message); }
  }); } };
  const version = config.apiVersion || "v26.0";
  const graph = (path: string) => `https://graph.facebook.com/${version}/${path}`;

  const statusTool = (toolName: string, target: "campaign" | "ad set" | "ad", param: string) =>
    c.tool(
      toolName,
      `Pause or reactivate a Meta ${target}. Previews by default: without confirm: true, ` +
        `the tool describes the change without applying it.`,
      {
        [param]: z.string().describe(`${target} ID.`),
        adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
        status: z.enum(["ACTIVE", "PAUSED"]).describe("ACTIVE reactivates, PAUSED stops delivery."),
        confirm: confirmSchema,
      },
      async (a) => {
        const id = String(a[param]);
        const { status, confirm } = a as Record<string, string | boolean>;
        if (!confirm) return preview(toolName, { target: id, newStatus: status });
        const result = await request(
          graph(id),
          {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${config.accessToken}` },
            body: new URLSearchParams({ status: String(status) }),
          },
          `Meta ${target} status`,
          config.accessToken,
        );
        return ok({ applied: true, action: toolName, result: result });
      },
    );

  statusTool("meta_update_campaign_status", "campaign", "campaignId");
  statusTool("meta_update_adset_status", "ad set", "adSetId");
  statusTool("meta_update_ad_status", "ad", "adId");

  const readStatus = async (id: string, fields: string): Promise<Record<string, unknown>> => {
    const response = await fetch(`${graph(id)}?fields=${encodeURIComponent(fields)}`, { headers: { authorization: `Bearer ${config.accessToken}` }, signal: AbortSignal.timeout(30_000), redirect: "error" });
    return JSON.parse(await readBoundedText(response)) as Record<string, unknown>;
  };

  c.tool(
    "meta_archive_ad",
    "Archive a Meta ad: it stops counting against its ad set's 50 ads and stays readable, but Meta cannot switch it back on. " +
      "Previews by default: without confirm: true, the tool describes the change without applying it.",
    {
      adId: z.string().describe("ad ID."),
      adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
      confirm: confirmSchema,
    },
    async (a) => {
      const id = String(a.adId);
      if (!a.confirm) return preview("meta_archive_ad", { target: id, newStatus: "ARCHIVED", irreversible: true });
      const result = await request(
        graph(id),
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${config.accessToken}` },
          body: new URLSearchParams({ status: "ARCHIVED" }),
        },
        "Meta ad archive",
        config.accessToken,
      );
      return ok({ applied: true, action: "meta_archive_ad", result });
    },
  );

  const deleteTool = (toolName: string, target: "campaign" | "ad set" | "ad", param: string, contents: string) =>
    c.tool(
      toolName,
      `Delete exactly one Meta ${target} of this ad account (status DELETED). Meta cannot restore it${contents}; ` +
        `pausing (PAUSED) or archiving is the reversible choice. Ownership is read first. Apply only after the person ` +
        `explicitly asked for this deletion. Previews by default: without confirm: true, ` +
        `the tool describes the change without applying it.`,
      {
        [param]: z.string().describe(`${target} ID.`),
        adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
        confirm: confirmSchema,
      },
      async (a) => {
        const id = String(a[param]);
        if (!a.confirm) return preview(toolName, { target: id, newStatus: "DELETED", irreversible: true });
        const result = await request(
          graph(id),
          {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${config.accessToken}` },
            body: new URLSearchParams({ status: "DELETED" }),
          },
          `Meta ${target} deletion`,
          config.accessToken,
        );
        let verification: Record<string, unknown>;
        try {
          const data = await readStatus(id, "status,effective_status");
          verification = data.error
            ? { confirmed: false, read: "failed" }
            : { confirmed: data.status === "DELETED" || data.effective_status === "DELETED", status: data.status ?? null, effective_status: data.effective_status ?? null };
        } catch {
          verification = { confirmed: false, read: "failed" };
        }
        return ok({ applied: true, action: toolName, result, verification });
      },
    );

  deleteTool("meta_delete_campaign", "campaign", "campaignId", " and deletes its ad sets and ads");
  deleteTool("meta_delete_adset", "ad set", "adSetId", " and deletes its ads");
  deleteTool("meta_delete_ad", "ad", "adId", "");

  // An ad creative takes no status: it is deleted with DELETE on its node, and Meta refuses it while an ad uses it.
  c.tool(
    "meta_delete_ad_creative",
    "Delete exactly one Meta ad creative of this ad account that no ad uses, for example one made for a draft. " +
      "Meta refuses it while an ad uses the creative and cannot restore it. Ownership is read first. Apply only after " +
      "the person explicitly asked for this deletion. Previews by default: without confirm: true, the tool describes " +
      "the change without applying it.",
    {
      creativeId: z.string().describe("ad creative ID."),
      adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
      confirm: confirmSchema,
    },
    async (a) => {
      const id = String(a.creativeId);
      if (!a.confirm) return preview("meta_delete_ad_creative", { target: id, deleted: true, irreversible: true });
      const result = await request(
        graph(id),
        { method: "DELETE", headers: { authorization: `Bearer ${config.accessToken}` } },
        "Meta ad creative deletion",
        config.accessToken,
      );
      let verification: Record<string, unknown>;
      try {
        const data = await readStatus(id, "status") as { status?: unknown; error?: { code?: unknown; error_subcode?: unknown } };
        // A deleted creative reads back DELETED, or no longer reads at all (100/33: the object does not exist).
        verification = data.error
          ? data.error.code === 100 && data.error.error_subcode === 33 ? { confirmed: true, status: "DELETED" } : { confirmed: false, read: "failed" }
          : { confirmed: data.status === "DELETED", status: data.status ?? null };
      } catch {
        verification = { confirmed: false, read: "failed" };
      }
      return ok({ applied: true, action: "meta_delete_ad_creative", result, verification });
    },
  );

  const renameTool = (toolName: string, target: "campaign" | "ad set" | "ad", param: string) =>
    c.tool(
      toolName,
      `Rename a Meta ${target}. The name is the only thing that changes. Previews by default.`,
      {
        [param]: z.string().describe(`${target} ID.`),
        adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
        name: z.string().min(1).max(400).describe("New name. This is the only thing the call changes."),
        confirm: confirmSchema,
      },
      async (a) => {
        const id = String(a[param]);
        const { name, confirm } = a as Record<string, string | boolean>;
        if (!confirm) return preview(toolName, { target: id, newName: name });
        const result = await request(
          graph(id),
          {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${config.accessToken}` },
            body: new URLSearchParams({ name: String(name) }),
          },
          `Meta ${target} rename`,
          config.accessToken,
        );
        let verification: Record<string, unknown>;
        try {
          const read = await readStatus(id, "id,name");
          verification = read.error
            ? { confirmed: false, message: "The rename returned success, but its readback failed. Read the name before renaming again." }
            : { id: read.id, name: read.name, confirmed: String(read.id) === id && read.name === name };
        } catch { verification = { confirmed: false, message: "The rename returned success, but its readback failed. Read the name before renaming again." }; }
        return ok({ applied: true, action: toolName, result, verification });
      },
    );

  renameTool("meta_rename_campaign", "campaign", "campaignId");
  renameTool("meta_rename_adset", "ad set", "adSetId");
  renameTool("meta_rename_ad", "ad", "adId");

  c.tool(
    "meta_rename_ad_account",
    "Rename a Meta ad account. The name is the only thing that changes. Previews by default.",
    {
      adAccountId: z.string().describe("Ad account to rename (act_… or bare ID)."),
      name: z.string().min(1).max(400).describe("New name. This is the only thing the call changes."),
      confirm: confirmSchema,
    },
    async (a) => {
      const account = `act_${String(a.adAccountId).replace(/^act_/, "")}`;
      const { name, confirm } = a as Record<string, string | boolean>;
      if (!confirm) return preview("meta_rename_ad_account", { target: account, newName: name });
      const result = await request(
        graph(account),
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${config.accessToken}` },
          body: new URLSearchParams({ name: String(name) }),
        },
        "Meta ad account rename",
        config.accessToken,
      );
      return ok({ applied: true, action: "meta_rename_ad_account", result });
    },
  );
}
