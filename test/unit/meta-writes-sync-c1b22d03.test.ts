/**
 * Write behaviour synchronized from getmcpads revision c1b22d03: dates in the
 * ad account time zone, delivery hours, campaign dates set on its ad sets,
 * rate-limit refusals, deletions, rename readback and customer-list hashing.
 * Every provider call is a mocked fetch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collect } from "./catalogue";
import { adsetHours, setReadbackWait, zonedIso } from "../../src/platforms/meta/extended-writes";
import { yesterdayIn } from "../../src/platforms/meta/meta-native";

const TOKEN = "PRIVATE_TOKEN";
const config = { accessToken: TOKEN, apiVersion: "v26.0" };
const tools = () => collect("meta_ads", config);
const raw = async (name: string, args: Record<string, unknown>) =>
  await tools().find(t => t.name === name)!.handler(args) as { isError?: boolean; content: { text: string }[]; _meta?: Record<string, unknown> };
const run = async (name: string, args: Record<string, unknown>) => {
  const text = (await raw(name, args)).content[0].text;
  try { return JSON.parse(text); } catch { return text; }
};
type Post = { path: string; method: string; body: URLSearchParams };
let posts: Post[];
const graph = (answer: (u: URL, method: string, body: URLSearchParams) => unknown) => {
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: RequestInit = {}) => {
    expect(init.redirect).toBe("error");
    const u = new URL(String(input)), method = init.method || "GET", body = new URLSearchParams(init.body as string);
    if (method !== "GET") posts.push({ path: u.pathname, method, body });
    const value = answer(u, method, body);
    return value instanceof Response ? value : Response.json(value);
  }));
};
beforeEach(() => { posts = []; setReadbackWait(0); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("dates and delivery hours", () => {
  it("reads a day or a local time in the ad account time zone, with the end day included", () => {
    expect(zonedIso("2026-12-01", "Europe/Paris")).toBe("2026-12-01T00:00:00+01:00");
    expect(zonedIso("2026-12-15", "Europe/Paris", true)).toBe("2026-12-15T23:59:59+01:00");
    expect(zonedIso("2026-07-01T09:30", "Europe/Paris")).toBe("2026-07-01T09:30:00+02:00");
    expect(zonedIso("2026-11-27", "America/Los_Angeles", true)).toBe("2026-11-27T23:59:59-08:00");
    expect(zonedIso("2026-12-01T00:00:00Z", "Europe/Paris")).toBe("2026-12-01T00:00:00Z");
  });

  it("turns hours into Meta's day-parting windows", () => {
    expect(adsetHours([{ days: [5, 1, 1], startHour: 9, endHour: 18 }])).toEqual([{ days: [1, 5], start_minute: 540, end_minute: 1080, timezone_type: "ADVERTISER" }]);
    expect(() => adsetHours([{ days: [1], startHour: 18, endHour: 9 }])).toThrow(/end after it starts/);
  });

  it("previews an end day as the end of that day in the account zone", async () => {
    graph(u => u.pathname.endsWith("/act_1")
      ? { id: "act_1", timezone_name: "Europe/Paris", currency: "EUR" }
      : { id: "300", account_id: "1", campaign_id: "200", start_time: "2026-11-20T00:00:00+0100", daily_budget: "5000" });
    const body = await run("meta_update_adset_schedule", { adAccountId: "act_1", adSetId: "300", endTime: "2026-12-15" });
    expect(body.payload).toEqual({ end_time: "2026-12-15T23:59:59+01:00" });
    expect(body.times).toEqual({ accountTimeZone: "Europe/Paris", converted: [{ field: "endTime", given: "2026-12-15", sent: "2026-12-15T23:59:59+01:00" }] });
    expect(posts).toHaveLength(0);
  });

  it("refuses delivery hours with a daily budget before any change", async () => {
    graph(u => u.pathname.endsWith("/act_1") ? { id: "act_1", currency: "EUR", timezone_name: "Europe/Paris" }
      : u.pathname.endsWith("/300") ? { id: "300", account_id: "1", campaign_id: "200", daily_budget: "5000" } : { id: "200", account_id: "1" });
    const body = await run("meta_update_adset_schedule", { adAccountId: "act_1", adSetId: "300", hours: [{ days: [1, 2, 3, 4, 5], startHour: 9, endHour: 18 }], confirm: true });
    expect(body.error).toMatch(/lifetime budget/);
    expect(posts).toHaveLength(0);
  });

  it("sets day-parting pacing with a lifetime budget, and [] removes it", async () => {
    graph((u, method) => method === "POST" ? { success: true }
      : u.pathname.endsWith("/act_1") ? { id: "act_1", currency: "EUR" }
      : u.pathname.endsWith("/300") ? { id: "300", account_id: "1", campaign_id: "200", status: "PAUSED", lifetime_budget: "100000", end_time: "2026-12-31T23:59:59+0100" }
      : { id: "200", account_id: "1" });
    const on = await run("meta_update_adset_schedule", { adAccountId: "act_1", adSetId: "300", hours: [{ days: [6, 0], startHour: 10, endHour: 22 }], confirm: true });
    expect(on.error).toBeUndefined();
    expect(JSON.parse(posts.at(-1)!.body.get("adset_schedule")!)).toEqual([{ days: [0, 6], start_minute: 600, end_minute: 1320, timezone_type: "ADVERTISER" }]);
    expect(JSON.parse(posts.at(-1)!.body.get("pacing_type")!)).toEqual(["day_parting"]);
    expect(on.verification.confirmed).toBe(false);
    expect(on.verification.notStoredAsSent[0].field).toBe("adset_schedule");
    await run("meta_update_adset_schedule", { adAccountId: "act_1", adSetId: "300", hours: [], confirm: true });
    expect(JSON.parse(posts.at(-1)!.body.get("pacing_type")!)).toEqual(["standard"]);
  });

  it("sets a campaign's dates on each of its ad sets", async () => {
    const stored: Record<string, Record<string, string>> = { "301": { start_time: "2026-12-10T00:00:00+0100" }, "302": { start_time: "2026-12-01T00:00:00+0100" } };
    graph((u, method, body) => {
      const id = u.pathname.split("/").pop()!;
      if (method === "POST") { stored[id] = { ...stored[id], end_time: body.get("end_time")!.replace(/([+-]\d\d):(\d\d)$/, "$1$2") }; return { success: true }; }
      if (u.pathname.endsWith("/act_1")) return { id: "act_1", timezone_name: "Europe/Paris" };
      if (u.pathname.endsWith("/200/adsets")) return { data: [{ id: "301", name: "A", ...stored["301"], effective_status: "PAUSED" }, { id: "302", name: "B", ...stored["302"], effective_status: "ACTIVE" }, { id: "303", name: "Old", effective_status: "ARCHIVED" }] };
      if (u.pathname.endsWith("/200")) return { id: "200", account_id: "1" };
      return { id, ...stored[id] };
    });
    const tooEarly = await run("meta_update_campaign_schedule", { adAccountId: "act_1", campaignId: "200", endTime: "2026-12-05", confirm: true });
    expect(tooEarly.error).toMatch(/Ad set A \(301\) would end before it starts/);
    expect(posts).toHaveLength(0);
    const preview = await run("meta_update_campaign_schedule", { adAccountId: "act_1", campaignId: "200", endTime: "2026-12-24" });
    expect(preview.payload.adSets.map((x: { adSetId: string }) => x.adSetId)).toEqual(["301", "302"]);
    const done = await run("meta_update_campaign_schedule", { adAccountId: "act_1", campaignId: "200", endTime: "2026-12-24", confirm: true });
    expect(posts.map(p => [p.path.split("/").pop(), p.body.get("end_time")])).toEqual([["301", "2026-12-24T23:59:59+01:00"], ["302", "2026-12-24T23:59:59+01:00"]]);
    expect(done.verification.confirmed).toBe(true);
  });
});

describe("rate-limit refusals on a confirmed write", () => {
  const now = "2026-10-30T16:56:30.000Z";
  const after = (s: number) => new Date(Date.parse(now) + s * 1000).toISOString();
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(now)); });

  it("waits until Meta says access returns, and never retries", async () => {
    const usage = JSON.stringify({ "55": [{ type: "ads_management", call_count: 100, estimated_time_to_regain_access: 2 }] });
    graph((u, method) => method === "POST"
      ? new Response(JSON.stringify({ error: { code: 613, error_subcode: 5044001, message: "rate limit", is_transient: true } }), { status: 400, headers: { "x-business-use-case-usage": usage } })
      : { id: u.pathname.split("/").pop(), account_id: "123", currency: "EUR", campaign_id: "200" });
    const result = await raw("meta_create_ad", { adAccountId: "123", adSetId: "300", creativeId: "400", name: "Reviewed ad", confirm: true });
    expect(result._meta).toEqual({ providerNotApplied: "rate_limited", providerRetryAt: after(120) });
    expect(JSON.parse(result.content[0].text)).toMatchObject({ applied: false, outcome: "rate_limited", retryAt: after(120), code: 613, subcode: 5044001 });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    expect(posts).toHaveLength(1);
  });

  it("returns the wait from a simple status write too", async () => {
    graph((u, method) => method === "POST"
      ? new Response(JSON.stringify({ error: { code: 17, message: "User request limit reached" } }), { status: 400 })
      : { id: u.pathname.split("/").pop(), account_id: "123", currency: "EUR" });
    const result = await raw("meta_update_ad_status", { adId: "500", adAccountId: "123", status: "PAUSED", confirm: true });
    expect(JSON.parse(result.content[0].text)).toMatchObject({ applied: false, outcome: "rate_limited", retryAt: after(300) });
  });

  it("keeps the spending-limit refusal conclusive, not a wait", async () => {
    graph((u, method) => method === "POST"
      ? new Response(JSON.stringify({ error: { code: 613, error_subcode: 1487225, message: "limit" } }), { status: 400 })
      : { id: u.pathname.split("/").pop(), account_id: "123", currency: "EUR", campaign_id: "200" });
    const result = await raw("meta_create_ad", { adAccountId: "123", adSetId: "300", creativeId: "400", name: "Reviewed ad", confirm: true });
    expect(result._meta).toBeUndefined();
    expect(JSON.parse(result.content[0].text).outcome).not.toBe("rate_limited");
  });
});

describe("conclusive refusals", () => {
  it("reports a security checkpoint answered with HTTP 200 as a rejected creation", async () => {
    graph((u, method) => method === "POST"
      ? { error: { code: 31, error_subcode: 3858385, message: "Authenticate this account", fbtrace_id: "Meta_trace-123" } }
      : { id: "300", account_id: "123" });
    const body = await run("meta_create_ad", { adAccountId: "123", adSetId: "300", creativeId: "400", name: "Reviewed ad", confirm: true });
    expect(body).toMatchObject({ applied: false, outcome: "rejected", retrySafe: false, code: 31, subcode: 3858385, httpStatus: 200 });
  });

  it("still requires the web URL of a web and app creative to equal its link", async () => {
    graph(() => ({ id: "1", account_id: "123" }));
    const spec = { applink_treatment: "automatic", object_story_spec: { page_id: "99", link_data: { image_hash: "h", link: "https://example.com/offer" } }, omnichannel_link_spec: { web: { url: "https://example.com/other" } } };
    const body = await run("meta_create_adcreative", { adAccountId: "123", name: "Web and app", spec, confirm: true });
    expect(body.error).toContain("must equal the creative link");
    expect(posts).toHaveLength(0);
  });
});

describe("deletions and renames", () => {
  it("previews a deletion without any request, then deletes a creative and confirms it is gone", async () => {
    graph(() => ({ id: "1", account_id: "123" }));
    const preview = await run("meta_delete_ad_creative", { creativeId: "400", adAccountId: "123" });
    expect(preview).toMatchObject({ applied: false, change: { target: "400", deleted: true, irreversible: true } });
    graph((u, method) => method === "DELETE" ? { success: true }
      : u.searchParams.get("fields") === "status" ? new Response(JSON.stringify({ error: { code: 100, error_subcode: 33 } }), { status: 400 })
      : { id: "400", account_id: "123" });
    const body = await run("meta_delete_ad_creative", { creativeId: "400", adAccountId: "123", confirm: true });
    expect(posts.map(p => [p.method, p.path])).toEqual([["DELETE", "/v26.0/400"]]);
    expect(body).toMatchObject({ applied: true, verification: { confirmed: true, status: "DELETED" } });
  });

  it("refuses to delete an object of another ad account", async () => {
    graph(u => u.pathname.endsWith("/act_123") ? { id: "act_123", currency: "EUR" } : { id: "200", account_id: "999" });
    const body = await run("meta_delete_campaign", { campaignId: "200", adAccountId: "123", confirm: true });
    expect(String(body)).toContain("different ad account");
    expect(posts).toHaveLength(0);
  });

  it("reads a renamed campaign back and says whether the name was kept", async () => {
    graph((u, method) => method === "POST" ? { success: true }
      : u.searchParams.get("fields") === "id,name" ? { id: "200", name: "Spring" }
      : { id: "200", account_id: "123", currency: "EUR" });
    const body = await run("meta_rename_campaign", { campaignId: "200", adAccountId: "123", name: "Spring", confirm: true });
    expect(body).toMatchObject({ applied: true, verification: { id: "200", name: "Spring", confirmed: true } });
  });
});

describe("customer-list members", () => {
  it("hashes normalized emails and phones and never sends or returns raw values", async () => {
    graph((u, method) => method === "POST" ? { audience_id: "700", num_received: 2, num_invalid_entries: 0 }
      : u.pathname.endsWith("/act_123") ? { id: "act_123", currency: "EUR", business: { id: "55" } }
      : { id: "700", account_id: "123", subtype: "CUSTOM" });
    const members = [{ email: " Person@Example.com " }, { phone: "+1 555 555 0123" }];
    const body = await run("meta_add_custom_audience_users", { adAccountId: "123", audienceId: "700", members, confirm: true });
    const sent = posts.map(p => p.body.toString()).join(" ");
    expect(sent).not.toContain("example.com");
    expect(sent).not.toContain("5555550123");
    expect(JSON.stringify(body)).not.toMatch(/example\.com|5555550123/);
  });

  it("reads yesterday in the ad account time zone", () => {
    const late = Date.parse("2026-11-27T23:30:00Z");
    expect(yesterdayIn("Europe/Paris", late)).toBe("2026-11-27");
    expect(yesterdayIn(undefined, late)).toBe("2026-11-26");
  });
});
