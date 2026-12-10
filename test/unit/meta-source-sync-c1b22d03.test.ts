/**
 * Behaviour synchronized from getmcpads revision c1b22d03: product set pages,
 * reads by node where Graph v26 refuses ids=, activity paging and inclusive
 * end day, pixel sources, lift results per cell, multi-placement previews,
 * every ad status in ad-level insights and the rate limiter reservation.
 * Every provider call is a mocked fetch with synthetic data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collect } from "./catalogue";
import { RateLimiter } from "../../src/core/rate-limiter";
import { adPreviewFrame } from "../../src/platforms/meta/ad-preview";
import { productEligibility, productIssues } from "../../src/platforms/meta/product-set";

const config = { accessToken: "PRIVATE_TOKEN", apiVersion: "v26.0" };
const tools = () => collect("meta_ads", config);
const run = async (name: string, args: Record<string, unknown>) => {
  const result = await tools().find(t => t.name === name)!.handler(args) as { content: { text: string }[] };
  try { return JSON.parse(result.content[0].text); } catch { return result.content[0].text; }
};

let requests: URL[];
let reply: (url: URL) => unknown;
beforeEach(() => {
  requests = [];
  reply = (url) => ({ id: url.pathname.split("/").pop() });
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: RequestInit = {}) => {
    expect(init.redirect).toBe("error");
    const url = new URL(String(input));
    requests.push(url);
    const value = reply(url) as Record<string, unknown>;
    return new Response(JSON.stringify(value), { status: value?.error ? 400 : 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("meta_get_product_set_products", () => {
  it("pages a product set of an owned catalog with eligibility and issues", async () => {
    reply = (url) => {
      const path = url.pathname.replace("/v26.0", "");
      if (path === "/act_111") return { id: "act_111", business: { id: "500", name: "Example Business" } };
      if (path === "/700") return { id: "700", name: "Shoes", product_count: 3, product_catalog: { id: "600" } };
      if (path === "/600") return { id: "600", name: "Main catalog", product_count: 40, business: { id: "500" } };
      if (path === "/700/products") return {
        data: [
          { id: "1", name: "Runner", price: "50.00 EUR", review_status: "approved" },
          { id: "2", name: "Trail", review_status: "pending" },
          { id: "3", name: "Boot", errors: [{ title: "Missing image", severity: "fatal" }] },
        ],
        paging: { cursors: { after: "next-cursor" }, next: "https://graph.facebook.com/next" },
      };
      return {};
    };
    const body = await run("meta_get_product_set_products", { adAccountId: "act_111", productSetId: "700", limit: 25 });
    expect(body.catalog).toMatchObject({ id: "600", access: "owned" });
    expect(body.products.map((p: { eligibility: string }) => p.eligibility)).toEqual(["eligible", "pending", "not_approved"]);
    expect(body.eligibility).toEqual({ eligible: 1, issues: 0, not_approved: 1, pending: 1 });
    expect(body.paging).toMatchObject({ after: "next-cursor", has_next: true });
    expect(JSON.stringify(body)).not.toContain("PRIVATE_TOKEN");
  });

  it("refuses a catalog neither owned by nor shared with the ad account's Business", async () => {
    reply = (url) => {
      const path = url.pathname.replace("/v26.0", "");
      if (path === "/act_111") return { id: "act_111", business: { id: "500" } };
      if (path === "/600") return { id: "600", business: { id: "999" } };
      if (path === "/500/client_product_catalogs") return { data: [{ id: "601" }] };
      return {};
    };
    const body = await run("meta_get_product_set_products", { adAccountId: "111", catalogId: "600", limit: 25 });
    expect(JSON.stringify(body)).toContain("neither owned by nor shared");
    expect(requests.some(u => u.pathname.endsWith("/600/products"))).toBe(false);
  });

  it("derives eligibility from review status, errors, image fetch and visibility", () => {
    expect(productEligibility({ review_status: "rejected" })).toBe("not_approved");
    expect(productEligibility({ errors: [{ title: "Low quality", severity: "warning" }] })).toBe("issues");
    expect(productIssues({ image_fetch_status: "FAILED" })[0].title).toBe("Image could not be downloaded");
    expect(productEligibility({ visibility: "staging" })).toBe("not_approved");
  });
});

describe("reads by node", () => {
  it("reads each audience on its own node, without the ids parameter", async () => {
    await run("meta_get_audience_details", { audienceIds: ["801", "802", "801"], type: "custom", limit: 100 });
    expect(requests.map(u => u.pathname)).toEqual(["/v26.0/801", "/v26.0/802"]);
    expect(requests.every(u => !u.searchParams.has("ids"))).toBe(true);
  });

  it("reads each catalog product on its own node", async () => {
    await run("meta_get_catalog_products", { productIds: ["901", "902"], includeProducts: true, includeProductSets: false, limit: 100 });
    const productReads = requests.filter(u => /\/v26\.0\/90[12]$/.test(u.pathname));
    expect(productReads).toHaveLength(2);
    expect(requests.every(u => !u.searchParams.has("ids"))).toBe(true);
  });
});

describe("meta_get_ad_activity", () => {
  it("includes a YYYY-MM-DD end day and reads pages of 100 up to the limit", async () => {
    let page = 0;
    reply = (url) => {
      page++;
      const data = Array.from({ length: Number(url.searchParams.get("limit")) }, (_, i) => ({ event_type: "update_ad_run_status", object_id: `${page}${i}` }));
      return { data, paging: { cursors: { after: `cursor-${page}` }, next: "https://graph.facebook.com/next" } };
    };
    const body = await run("meta_get_ad_activity", { adAccountId: "act_111", since: "2026-11-01", until: "2026-11-26", limit: 250 });
    expect(requests.map(u => u.searchParams.get("limit"))).toEqual(["100", "100", "50"]);
    expect(requests.every(u => u.searchParams.get("until") === "2026-11-27")).toBe(true);
    expect(body.count).toBe(250);
    expect(body.range).toMatchObject({ until: "2026-11-26", until_included: true, until_sent: "2026-11-27" });
  });
});

describe("meta_get_pixels", () => {
  it("names where each pixel was found and no longer reads the removed dataset edge", async () => {
    reply = (url) => {
      const path = url.pathname.replace("/v26.0", "");
      if (path === "/act_111/adspixels") return { data: [{ id: "41", name: "Site" }] };
      if (path === "/act_111") return { business: { id: "500", name: "Example Business" } };
      if (path === "/500/owned_pixels") return { data: [{ id: "41", name: "Site" }, { id: "42", name: "Shop" }] };
      if (path === "/500/client_pixels") return { data: [] };
      return {};
    };
    const body = await run("meta_get_pixels", { adAccountId: "act_111", includeDatasets: true, limit: 100 });
    expect(requests.some(u => u.pathname.includes("offline_conversion_data_sets"))).toBe(false);
    expect(body.pixels).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "41", sources: ["ad_account", "business_owned"] }),
      expect.objectContaining({ id: "42", sources: ["business_owned"] }),
    ]));
    expect(body.coverage).toMatchObject({ ad_account_pixels: { complete: true }, business: { id: "500", resolved_from: "ad_account" }, business_pixels: { complete: true } });
  });
});

describe("meta_get_study_results", () => {
  it("decodes lift results sent as one JSON string per cell", async () => {
    reply = (url) => {
      const path = url.pathname.replace("/v26.0", "");
      if (path === "/321/cells") return { data: [{ id: "c1", name: "Test cell" }] };
      if (path === "/321/objectives") return { data: [{ id: "o1", name: "Purchases", results: [JSON.stringify({ cell_id: "c1", conversions_test: 120, conversions_incremental: 20 })] }] };
      return {};
    };
    const body = await run("meta_get_study_results", { studyId: "321" });
    expect(body.objectives[0].results).toBeUndefined();
    expect(body.objectives[0].results_by_cell).toEqual([{ cell_id: "c1", conversions_test: 120, conversions_incremental: 20 }]);
    expect(body.objectives[0].results_source).toBe("study_objectives");
  });
});

describe("meta_get_ad_preview", () => {
  const frame = '<iframe src="https://www.facebook.com/ads/api/preview_iframe.php?d=signed&amp;t=1" width="540" height="690"></iframe>';

  it("renders up to four placements with their signed preview URL", async () => {
    reply = (url) => url.pathname.endsWith("/previews") ? { data: [{ body: frame }] } : {};
    const body = await run("meta_get_ad_preview", { adId: "555", adFormat: "DESKTOP_FEED_STANDARD", formats: ["MOBILE_FEED_STANDARD", "INSTAGRAM_STORY"] });
    expect(requests.map(u => u.searchParams.get("ad_format"))).toEqual(["MOBILE_FEED_STANDARD", "INSTAGRAM_STORY"]);
    expect(body.previews[1]).toMatchObject({ format: "INSTAGRAM_STORY", label: "Instagram Stories", url: "https://www.facebook.com/ads/api/preview_iframe.php?d=signed&t=1", width: 540, height: 690 });
    expect(body.preview.body).toBe(frame);
  });

  it("previews a creative and checks its ad account when one is given", async () => {
    reply = (url) => url.pathname.endsWith("/previews") ? { data: [{ body: frame }] } : { id: "777", account_id: "222" };
    const refused = await run("meta_get_ad_preview", { creativeId: "777", adAccountId: "act_111", adFormat: "DESKTOP_FEED_STANDARD" });
    expect(JSON.stringify(refused)).toContain("does not belong to act_111");
    expect(requests.some(u => u.pathname.endsWith("/previews"))).toBe(false);
    const accepted = await run("meta_get_ad_preview", { creativeId: "777", adAccountId: "222", adFormat: "DESKTOP_FEED_STANDARD" });
    expect(accepted).toMatchObject({ creativeId: "777", count: 1 });
  });

  it("only returns preview URLs served by Facebook over https", () => {
    expect(adPreviewFrame('<iframe src="https://example.com/x"></iframe>')).toBeNull();
    expect(adPreviewFrame('<iframe src="http://www.facebook.com/x"></iframe>')).toBeNull();
    expect(adPreviewFrame("no frame")).toBeNull();
  });
});

describe("meta_get_insights at ad level", () => {
  it("asks for ads of every status when the caller sets no status filter", async () => {
    reply = () => ({ data: [] });
    await run("meta_get_insights", { adAccountId: "act_111", level: "ad", metrics: ["spend"], datePreset: "last_7d", attributionMode: "account", actionReportTime: "impression", includeAccountTotals: false, limit: 500 });
    const insights = requests.find(u => u.pathname.endsWith("/insights"))!;
    const filtering = JSON.parse(insights.searchParams.get("filtering")!);
    expect(filtering).toEqual([expect.objectContaining({ field: "ad.effective_status", operator: "IN", value: expect.arrayContaining(["ARCHIVED", "DELETED", "PAUSED"]) })]);
  });
});

describe("RateLimiter", () => {
  it("reserves a start time for each concurrent request within the per-second budget", async () => {
    vi.useFakeTimers();
    try {
      const limiter = new RateLimiter("meta");
      const started: number[] = [];
      const t0 = Date.now();
      const all = Promise.all(Array.from({ length: 8 }, () => limiter.execute(async () => { started.push(Date.now() - t0); })));
      await vi.advanceTimersByTimeAsync(3000);
      await all;
      expect(started.filter(t => t < 1000)).toHaveLength(6);
      expect(started.filter(t => t >= 1000)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
