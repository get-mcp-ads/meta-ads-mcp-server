/**
 * meta-ads-mcp-server: an open-source MCP server for the Facebook (Meta) Ads API.
 * Copyright 2026 GetMCPAds. https://www.getmcpads.com
 * SPDX-License-Identifier: Apache-2.0
 */
export type GraphGet = (path: string, params: Record<string, string | number | undefined>) => Promise<Record<string, unknown>>;

export type ProductEligibility = "eligible" | "issues" | "not_approved" | "pending";

export interface ProductIssue {
  title: string;
  description?: string;
  severity: "error" | "warning";
}

export interface ProductRow {
  id: string;
  retailer_id?: string;
  name?: string;
  brand?: string;
  price?: string;
  sale_price?: string;
  currency?: string;
  availability?: string;
  image_url?: string;
  thumbnail?: string;
  url?: string;
  eligibility: ProductEligibility;
  issues: ProductIssue[];
  image_fetch_status?: string;
}

export const PRODUCT_ROW_FIELDS = "id,retailer_id,name,brand,price,sale_price,currency,availability,image_url,image_cdn_urls,url,review_status,visibility,errors,image_fetch_status";
export const PRODUCT_ROW_FALLBACK_FIELDS = "id,retailer_id,name,brand,price,sale_price,currency,availability,image_url,image_cdn_urls,url,review_status,visibility";

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : typeof v === "number" ? String(v) : undefined);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(x => x && typeof x === "object") as Record<string, unknown>[] : Array.isArray(rec(v).data) ? list(rec(v).data) : []);

const FAILED_IMAGE = new Set(["failed", "fetch_failed", "no_image", "not_found"]);

export function productIssues(product: Record<string, unknown>): ProductIssue[] {
  const issues: ProductIssue[] = list(product.errors).map(e => ({
    title: str(e.title) ?? str(e.description) ?? "Issue reported by Meta",
    ...(str(e.description) && str(e.title) ? { description: str(e.description) } : {}),
    severity: /fatal|error|critical/i.test(String(e.severity ?? "")) ? "error" : "warning",
  }));
  const image = str(product.image_fetch_status)?.toLowerCase();
  if (image && FAILED_IMAGE.has(image) && !issues.some(i => /image/i.test(i.title))) issues.push({ title: "Image could not be downloaded", severity: "error" });
  if (str(product.visibility)?.toLowerCase() === "staging") issues.push({ title: "Hidden from ads (staging)", severity: "error" });
  return issues;
}

export function productEligibility(product: Record<string, unknown>, issues = productIssues(product)): ProductEligibility {
  const review = str(product.review_status)?.toLowerCase();
  if (review === "rejected" || issues.some(i => i.severity === "error")) return "not_approved";
  if (review === "pending") return "pending";
  return issues.length ? "issues" : "eligible";
}

export function productRow(product: Record<string, unknown>): ProductRow {
  const issues = productIssues(product);
  const row: ProductRow = { id: String(product.id), eligibility: productEligibility(product, issues), issues };
  for (const key of ["retailer_id", "name", "brand", "price", "sale_price", "currency", "availability", "image_url", "url", "image_fetch_status"] as const) {
    const value = str(product[key]);
    if (value !== undefined) row[key] = value;
  }
  const cdn = Object.values(rec(product.image_cdn_urls)).map(str).filter((u): u is string => !!u && /^https:\/\/[^/]*\.fbcdn\.net\//.test(u));
  if (cdn.length) row.thumbnail = cdn[0];
  return row;
}

export interface ProductSetPageArgs {
  adAccountId: string;
  productSetId?: string;
  catalogId?: string;
  limit: number;
  after?: string;
  before?: string;
}

async function accessibleCatalog(get: GraphGet, catalogId: string, business: string | undefined): Promise<boolean> {
  if (!business) return false;
  let after: string | undefined;
  for (let page = 0; page < 5; page++) {
    const shared = await get(`/${business}/client_product_catalogs`, { fields: "id", limit: 100, after });
    if (list(shared).some(c => String(c.id) === catalogId)) return true;
    const next = str(rec(rec(shared.paging).cursors).after);
    if (!rec(shared.paging).next || !next || next === after) return false;
    after = next;
  }
  return false;
}

export async function readProductSetPage(get: GraphGet, args: ProductSetPageArgs, fallback = false) {
  if (Boolean(args.productSetId) === Boolean(args.catalogId)) throw new Error("Pass exactly one of productSetId or catalogId.");
  const account = args.adAccountId.startsWith("act_") ? args.adAccountId : `act_${args.adAccountId}`;
  const [owner, set] = await Promise.all([
    get(`/${account}`, { fields: "id,business{id,name}" }),
    args.productSetId ? get(`/${args.productSetId}`, { fields: "id,name,product_count,filter,product_catalog{id}" }) : Promise.resolve(undefined),
  ]);
  const catalogId = args.catalogId ?? str(rec(set?.product_catalog).id);
  if (!catalogId) throw new Error("Meta did not return the catalog of this product set.");
  const catalog = await get(`/${catalogId}`, { fields: "id,name,vertical,product_count,business{id,name}" });
  const business = str(rec(owner.business).id);
  const owned = Boolean(business) && business === str(rec(catalog.business).id);
  if (!owned && !(await accessibleCatalog(get, catalogId, business))) {
    throw new Error("This catalog is neither owned by nor shared with the Business of the selected ad account.");
  }
  const node = args.productSetId ?? catalogId;
  const page = await get(`/${node}/products`, {
    fields: fallback ? PRODUCT_ROW_FALLBACK_FIELDS : PRODUCT_ROW_FIELDS,
    limit: args.limit,
    after: args.before ? undefined : args.after,
    before: args.before,
  });
  const paging = rec(page.paging);
  const cursors = rec(paging.cursors);
  const products = list(page).map(productRow);
  return {
    catalog: {
      id: catalogId,
      name: str(catalog.name),
      vertical: str(catalog.vertical),
      product_count: typeof catalog.product_count === "number" ? catalog.product_count : undefined,
      business: str(rec(catalog.business).name),
      access: owned ? "owned" : "shared",
    },
    product_set: set ? { id: String(set.id), name: str(set.name), product_count: typeof set.product_count === "number" ? set.product_count : undefined, filter: str(set.filter) } : null,
    total: typeof set?.product_count === "number" ? set.product_count : typeof catalog.product_count === "number" ? catalog.product_count : undefined,
    products,
    paging: {
      after: paging.next ? str(cursors.after) : undefined,
      before: paging.previous ? str(cursors.before) : undefined,
      has_next: Boolean(paging.next),
      has_previous: Boolean(paging.previous) && Boolean(args.after || args.before),
    },
    eligibility: (["eligible", "issues", "not_approved", "pending"] as const).reduce((acc, k) => ({ ...acc, [k]: products.filter(p => p.eligibility === k).length }), {} as Record<ProductEligibility, number>),
    eligibility_scope: "returned_page",
    fields: fallback ? "minimal" : "full",
  };
}
