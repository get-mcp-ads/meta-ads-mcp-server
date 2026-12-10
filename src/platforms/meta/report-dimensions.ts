/**
 * meta-ads-mcp-server: an open-source MCP server for the Facebook (Meta) Ads API.
 * Copyright 2026 GetMCPAds. https://www.getmcpads.com
 * SPDX-License-Identifier: Apache-2.0
 */
import { DIMENSION_CATALOG } from "./dimension-catalog.js";
import type { InsightsLevel } from "./types.js";

const accountMetadata = new Set([
  "account_timezone_name",
  "business_id",
  "business_name",
]);
export function metaDimensions(keys: string[], level: InsightsLevel) {
  return keys.map((key) => {
    const field = DIMENSION_CATALOG.find((f) => f.key === key);
    if (!field || !field.level.includes(level))
      throw new Error(`Dimension ${key} is unavailable at ${level} level.`);
    return field;
  });
}
export function insightDimensionKeys(keys: string[], level: InsightsLevel) {
  return metaDimensions(keys, level)
    .filter((f) => f.isInsightsField !== false && !accountMetadata.has(f.key))
    .map((f) => f.key);
}
type Row = Record<string, any>;
type Read = (
  path: string,
  params: Record<string, string | number>,
) => Promise<Row>;
function fieldExpansion(paths: string[]): string {
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    const [first, ...rest] = path.split(".");
    const existing = groups.get(first) ?? [];
    if (rest.length) existing.push(rest.join("."));
    groups.set(first, existing);
  }
  return [...groups]
    .map(([key, children]) =>
      children.length ? `${key}{${fieldExpansion(children)}}` : key,
    )
    .join(",");
}
/** Where enriched fields came from: a second read of the objects themselves, as they are now (not the period). */
export type MetadataSource = {
  fields: string[]; source: string; basis: "current_configuration"; read_at: string;
  entities_asked: number; entities_returned: number;
  /** Per entity id: the requested fields the returned object did not carry (Meta leaves empty fields out). */
  absent: Record<string, string[]>; returned: Set<string>; id_field: string;
};
/** A creative story spec that names only its page and Instagram account: an Advantage+ (flexible) creative, its content in asset_feed_spec. */
const STORY_CONTENT = ["link_data", "video_data", "photo_data", "template_data", "text_data"];
export const storyHasContent = (spec: unknown) => Boolean(spec && typeof spec === "object" && STORY_CONTENT.some((k) => k in (spec as Row)));

/** Enrich only entities actually returned by account-scoped Insights. One
 * batched, account-scoped edge read per entity group, never one call per row.
 * `sources` (optional) receives where each group's fields came from. */
export async function enrichMetaDimensions(
  rows: Row[],
  keys: string[],
  level: InsightsLevel,
  accountId: string,
  read: Read,
  sources?: MetadataSource[],
) {
  const fields = metaDimensions(keys, level).filter(
    (f) => f.isInsightsField === false || accountMetadata.has(f.key),
  );
  if (!fields.length || !rows.length) return rows;
  const output = rows.map((row) => ({ ...row }));
  const groups = new Map<string, typeof fields>();
  for (const field of fields) {
    if (field.key === "action_attribution_windows") {
      // Account attribution is not resolved into explicit windows by Insights.
      for (const row of output) row[field.key] = null;
      continue;
    }
    const group =
      field.category === "account"
        ? "account"
        : field.category === "campaign" || field.key === "campaign_labels"
          ? "campaign"
          : field.category === "adset" ||
              field.key === "adset_labels" ||
              field.key === "attribution_setting"
            ? "adset"
            : field.category === "creative"
              ? "ad"
              : level;
    groups.set(group, [...(groups.get(group) ?? []), field]);
  }
  for (const [group, selected] of groups) {
    const paths = selected.map((f) =>
      f.apiField === "labels" || f.apiField === "ad_labels"
        ? "adlabels"
        : f.apiField,
    );
    // A story spec asked: its asset feed too, the content of Advantage+ (flexible) creatives whose story spec holds only the page.
    const story = selected.some((f) => f.key === "creative_object_story_spec");
    const feedAsked = selected.some((f) => f.key === "creative_asset_feed_spec");
    const fieldsParam = fieldExpansion(["id", ...paths, ...(story && !feedAsked ? ["creative.asset_feed_spec"] : [])]);
    const source: MetadataSource = { fields: selected.map((f) => f.key), source: "", basis: "current_configuration", read_at: new Date().toISOString(), entities_asked: 0, entities_returned: 0, absent: {}, returned: new Set(), id_field: `${group}_id` };
    sources?.push(source);
    if (group === "account") {
      const account = await read(`/${accountId}`, { fields: fieldsParam });
      Object.assign(source, { source: `/${accountId}`, entities_asked: 1, entities_returned: 1 });
      for (const row of output)
        for (const [i, f] of selected.entries())
          row[f.key] =
            paths[i].split(".").reduce((value, key) => value?.[key], account) ??
            null;
      continue;
    }
    const idField = `${group}_id`;
    const ids = [...new Set(rows.map((row) => String(row[idField] ?? "")))];
    if (ids.some((id) => !/^\d+$/.test(id)))
      throw new Error(`Missing ${group} identifier for metadata enrichment.`);
    const byId = new Map<string, Row>();
    const edge = `/${accountId}/${group === "adset" ? "adsets" : group + "s"}`;
    Object.assign(source, { source: edge, entities_asked: ids.length });
    for (let offset = 0; offset < ids.length; offset += 100) {
      const response = await read(
        `/${accountId}/${group === "adset" ? "adsets" : group + "s"}`,
        {
          fields: fieldsParam,
          limit: 500,
          filtering: JSON.stringify([
            {
              field: "id",
              operator: "IN",
              value: ids.slice(offset, offset + 100),
            },
          ]),
        },
      );
      if (!Array.isArray(response.data) || response.paging?.next)
        throw new Error(
          "Incomplete Meta entity metadata; narrow the selection and retry.",
        );
      for (const row of response.data) byId.set(String(row.id), row);
    }
    source.entities_returned = byId.size;
    source.returned = new Set(byId.keys());
    for (const row of output) {
      const object = byId.get(String(row[idField]));
      for (const [i, f] of selected.entries()) {
        const value = paths[i].split(".").reduce((v, key) => v?.[key], object);
        row[f.key] = value ?? null;
        // Once per object: several rows (days, breakdowns) share it.
        const absent = object && (value === undefined || value === null) ? (source.absent[String(row[idField])] ??= []) : null;
        if (absent && !absent.includes(f.key)) absent.push(f.key);
      }
      if (story && object && !storyHasContent(object.creative?.object_story_spec) && object.creative?.asset_feed_spec) {
        row.creative_content_source = "asset_feed_spec";
        if (!feedAsked) row.creative_asset_feed_spec = object.creative.asset_feed_spec;
      }
    }
  }
  return output;
}
