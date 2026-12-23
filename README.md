<div align="center">

# Meta Ads MCP server

### Ask better questions about your Meta campaigns.

Compare campaign performance, inspect delivery and prepare changes from your MCP client.

[![Release](https://img.shields.io/github/v/release/get-mcp-ads/meta-ads-mcp-server?color=2448e5)](https://github.com/get-mcp-ads/meta-ads-mcp-server/releases/latest)
[![CI](https://github.com/get-mcp-ads/meta-ads-mcp-server/actions/workflows/ci.yml/badge.svg)](https://github.com/get-mcp-ads/meta-ads-mcp-server/actions/workflows/ci.yml)
[![Smithery](https://smithery.ai/badge/getmcpads/getmcpads-meta-ads)](https://smithery.ai/servers/getmcpads/getmcpads-meta-ads)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-22.23.4%2B%20%7C%2024.22.1%2B%20%7C%2026.12.1%2B-brightgreen.svg)](package.json)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-get-mcp-ads-meta-ads-mcp-server-99628c24/badge.svg)](https://www.tensorblock.co/mcp/servers/github-get-mcp-ads-meta-ads-mcp-server-99628c24)


[Watch the film](https://www.getmcpads.com/home/film/get-mcp-ads-brand-film-1080p.mp4) · [What's new](#whats-new) · [Install](#install-this-release) · [Tool reference](#tools) · [Try hosted getmcpads](https://www.getmcpads.com/tools/meta-ads?utm_source=github&utm_medium=readme&utm_campaign=meta-ads)

[![Watch the getmcpads film: every ad account in one conversation with your AI assistant](https://www.getmcpads.com/home/film/brand-film-poster-promise.webp)](https://www.getmcpads.com/home/film/get-mcp-ads-brand-film-1080p.mp4)

**[Play the 45-second film](https://www.getmcpads.com/home/film/get-mcp-ads-brand-film-1080p.mp4)**

</div>

The film shows hosted getmcpads with sample data. Its MCP Apps, from creative galleries and alerts to Google Sheets exports and bulk launches, belong to the hosted product. This repository provides the standalone native API tools.

**60 read tools** · **56 write tools**, disabled by default.

Run locally with your own platform credentials and a client that supports stdio MCP, such as Claude Desktop, Claude Code or Cursor. Your requests go directly to the platform. For managed connections, including supported ChatGPT setups, use the hosted option.

## What's new

<!-- release-history:start -->
**[v2.2.0: Gateway sync: writes, catalogs, signals and product sets](https://github.com/get-mcp-ads/meta-ads-mcp-server/releases/tag/v2.2.0) · December 10, 2026**

- Add `meta_get_product_set_products` (read): pages through the products of a product set or a whole catalog with price, sale price, availability and ad eligibility with Meta's issue labels, after checking that the catalog is owned by or shared with the ad account's Business. The server exposes 60 read tools and 56 write tools.
- `meta_get_ad_preview` previews an ad or an ad creative (`creativeId`) in one to four placements (`formats`), returns each placement's signed preview URL and size, and checks the owning ad account when `adAccountId` is given. `adId`, `adFormat` and the `preview` field work as before.
- `meta_get_insights` runs its sub-queries three at a time, asks for ads of every status at ad level when the request sets no status filter (and says so when Meta refuses that filter), names the fields read from the objects themselves in `limitations` and `evidence.metadata_sources`, and explains the value field under explicit attribution windows. A story spec dimension also returns the asset feed of a flexible creative.
- `meta_get_pixels` asks only plain pixel fields, since owner fields made Meta drop pixels, reads up to five pages, finds the ad account's Business to list the pixels it owns or shares, names where each pixel was found and reports coverage. The offline conversion dataset edge Meta removed is no longer read and the separate `datasets` list is gone: on Meta a dataset is a pixel.
- `meta_get_ad_activity` reads pages of 100 up to `limit`, includes a `YYYY-MM-DD` end day, and returns the object type, the time in the account time zone and the application name.
- `meta_get_audience_details` with `audienceIds` and `meta_get_catalog_products` with `productIds` read each object on its own node, since Graph v26 refuses the `ids` parameter. `meta_get_audiences` lists audiences when `limit` is omitted.
- Lift results that Meta sends as one JSON string per cell are decoded into `results_by_cell` by `meta_get_study_results` and `meta_interpret_experiment_results`, which reads each cell's incremental conversions, lift, confidence, cost per incremental conversion and incremental ROAS. Objective results are read without `custom_attributes`, and on the objective itself when the study edge leaves them out.
- `meta_get_delivery_diagnostics` returns `ad_review_feedback` at ad level and the field set that answered each level. `meta_get_campaigns` returns `advantage_state_info`, `meta_get_adsets` returns the bid strategy and constraints and accepts `compact`, `meta_get_ads` returns `created_time` and `meta_get_creatives` returns `url_tags`.
- `meta_get_creative_assets` resolves up to 24 historical ads and 30 video covers in the requested ad order, reads a flexible video's cover from its `thumbnail_hash`, and uses Meta's own preview for a single-media creative whose media could not be resolved.
- Add the `video_views_2s_continuous` metric. `messaging_conversations_started` now reads as conversations on Messenger, Instagram Direct or WhatsApp started after at least 7 days without messages.
- Allow six Meta requests per second, with the per-minute cap unchanged, and reserve each request's start time so concurrent requests stay within the budget.
- Add 32 write tools, each one a preview until `confirm: true`, with ownership read before any change: `meta_update_campaign_schedule`, `meta_copy_campaign`, `meta_copy_ad`, `meta_create_flexible_ad`, `meta_update_flexible_ad`, `meta_create_ad_study`, `meta_add_custom_audience_users`, `meta_create_pixel`, `meta_create_lead_form`, `meta_upload_page_photo`, `meta_create_instant_experience_element`, `meta_create_instant_experience`, `meta_create_page_backed_instagram_account`, `meta_archive_ad`, `meta_delete_campaign`, `meta_delete_adset`, `meta_delete_ad`, `meta_delete_ad_creative`, the catalog tools (`meta_create_catalog`, `meta_update_catalog`, `meta_delete_catalog`, `meta_delete_catalog_items`, `meta_delete_product_set`, `meta_create_product_feed`, `meta_update_product_feed`, `meta_delete_product_feed`, `meta_upload_product_feed`, `meta_create_feed_rule`, `meta_connect_catalog_event_sources`), `meta_update_dataset_settings`, `meta_create_custom_conversion` and `meta_apply_recommendation`, which refuses recommendations that raise spend.
- Add 17 read tools: `meta_get_instant_experiences`, `meta_get_lead_forms` (never reads leads), `meta_search_locations`, `meta_search_targeting`, `meta_get_opportunity_score`, `meta_get_auction_rankings`, `meta_get_performance_trend`, `meta_detect_anomalies`, `meta_get_advertiser_context`, `meta_get_catalogs`, `meta_get_catalog_diagnostics`, `meta_get_catalog_feeds`, `meta_get_catalog_event_sources`, `meta_get_dataset_details`, `meta_get_dataset_stats`, `meta_get_dataset_quality` and `meta_get_custom_conversions`. Tools that need a Page token resolve it from the connected user and never return it.
- Write dates take a day (`YYYY-MM-DD`, an end day is included) or a local time, read in the ad account time zone, or ISO 8601 with an offset; the preview shows each converted value. `meta_update_adset_schedule` sets delivery hours (`hours`, day-parting), refused with a daily budget, and `meta_update_campaign_schedule` sets a campaign's dates on each of its ad sets, since Meta derives them from there. Dates and hours that Meta does not store as sent are reported in `verification.notStoredAsSent`.
- `meta_create_campaign` accepts the financial products and online gambling special ad categories with their countries, `spendCap`, `budgetSchedules` for high-demand periods and `iosSkadnetwork`, and refuses a campaign bid strategy without a campaign budget before any request. Ad sets accept spending limits, regional regulation identities, `campaign_attribution`, and Click to WhatsApp destinations checked against the Page's linked number; retired placements (Facebook video feeds, Instagram Explore and Shop, Messenger Stories) are refused with the field to remove.
- Website and app creatives no longer accept `applink_treatment: "web_only"`, which Marketing API v26.0 refuses, and a deep link can carry the app's store identity. Partnership ad fields are validated before any request. A creative refused for a missing Instagram identity points to `meta_create_page_backed_instagram_account`.
- A confirmed write that Meta refuses with a non-transient client error and no object ID is reported as `outcome: "rejected"`, including a security checkpoint answered with HTTP 200. A rate-limit refusal (codes 4, 17, 32, 613 and 80000 to 80014) returns `outcome: "rate_limited"` with `retryAt`, read from Meta's usage headers, and is never retried or recreated; the daily spending-limit refusal stays a conclusive refusal.
- `meta_duplicate_adset` can recreate the ad set from its source in the same call when Meta conclusively refuses the native copy (`recreateIfRefused`). A created object is read back up to three times before the result is called uncertain, renames read the name back, and deletions read the status back. Image uploads made at the same moment to one account are sent in one request.
- Update the lockfile to `hono` 4.13.24, `@hono/node-server` 2.1.11 and `cross-spawn` 7.1.2, which fix the advisories GHSA-ghv9-86vm-4v8m, GHSA-jpvv-r467-5p4w and GHSA-4m76-xfj5-7975 among others. `npm audit --omit=dev` reports no vulnerability again.

**Earlier releases**

| Version | Date | Highlights |
| --- | --- | --- |
| 2.1.2 | November 8, 2026 | Maintainer metadata update |
| 2.1.1 | October 26, 2026 | Zod 4 security update |
| 2.1.0 | October 23, 2026 | Gateway sync and runtime security update |
| 2.0.1 | September 23, 2026 | Public repository restored |
| 2.0.0 | September 20, 2026 | Gateway sync and security fixes |
| 1.1.0 | September 13, 2026 | Platform capability sync and quality contracts |
| 1.0.2 | August 30, 2026 | Announce the package version over MCP. |
| 1.0.1 | August 30, 2026 | Add `server.json` and `mcpName` for the official MCP Registry, under `com.getmcpads/meta-ads`. |
| 1.0.0 | August 29, 2026 | First open-source release |

[Full changelog](CHANGELOG.md) · [All releases](https://github.com/get-mcp-ads/meta-ads-mcp-server/releases)
<!-- release-history:end -->

Source synchronization: [SOURCE_SYNC.md](SOURCE_SYNC.md).

### Upgrade notes

Requires **Node.js 22.23.4 or newer on the 22 line, 24.22.1 or newer on the 24 line, or 26.12.1 or newer**. These releases carry the October 2026 security fixes. On an older runtime the server still starts and writes a warning to stderr. CI covers Node 22, 24 and 26. `meta_health_check` now reports a check it could not run as unknown, not as missing. Read the current tool schemas before reusing saved arguments. Writes remain optional and require explicit confirmation. Hosted creative integrations and MCP Apps UI are outside this release.

## Install this release

This is a GitHub source release. npm and MCP Registry versions are published separately. The commands below select this exact version; unpinned `npx` examples later in this document select the version currently available on npm.

```bash
git clone --branch v2.2.0 --depth 1 https://github.com/get-mcp-ads/meta-ads-mcp-server.git
cd meta-ads-mcp-server
npm ci
npm run build
```

Configure your MCP client to run `node` with the absolute path to `dist/cli.js` and the platform credentials documented below.

> **Prefer a managed connection?** [Use Meta Ads with hosted getmcpads](https://www.getmcpads.com/tools/meta-ads?utm_source=github&utm_medium=readme&utm_campaign=meta-ads). Connect your account, select the data your assistant may access and use the hosted MCP connection. See the site for current features and plans.

## What you get

| | |
|---|---|
| **60 read tools** | Campaigns, ad sets, ads, creatives, audiences, pixels, catalogs, Pages, Instagram, activity logs, A/B tests and lift studies |
| **56 write tools** | Off by default. Status, budgets, schedules, renames, campaign and ad creation, copies, deletions, catalogs, pixels. Each one **previews before it applies** |
| **190 metrics** | Including derived ones computed client-side (ROAS, CPA, frequency, hook rate, attribution-window views) |
| **56 breakdowns · 90 dimensions** | With a compatibility matrix that catches invalid combinations *before* they hit the API |
| **7 resources** | Live catalogues the model can read: metrics, breakdowns, compatibility rules, 11 workflow recipes |
| **Forward-compatible reads** | `meta_get_node_fields`, `meta_list_edge_raw`, `meta_get_insights_raw` reach Graph fields this server doesn't model yet |

### The query planner

Meta rejects many metric/breakdown combinations, and the error messages rarely say why.
This server encodes the compatibility matrix, so it **splits an impossible request into
several valid API calls and merges the results** instead of failing.

`meta_validate_query` lets the model check a combination before spending a call on it.
That is the difference between an assistant that reports "the API returned error 100" and
one that returns your numbers.

---

## Getting a token

This is the one step that takes real effort, and it's worth doing properly.

You need a Meta access token with **`ads_read`**. There are three ways to get one; the
second is the one we recommend.

### Recommended: System User token (does not expire)

A System User belongs to your Business, not to a person. Its token survives password
changes and staff departures, and **needs no App Review** to access ad accounts your
Business already owns.

1. Go to [Business Settings](https://business.facebook.com/settings) → **Users → System Users**
2. **Add** a system user. Give it the *Employee* role unless you need more.
3. **Assign Assets** → select your ad accounts → grant **View performance** (add
   *Manage campaigns* only if you plan to enable writes).
4. **Generate New Token** → pick your app → select scope **`ads_read`**
   (add `ads_management` only for writes).
5. Set the expiry to **Never**.
6. Copy the token. Meta shows it once.

📖 [Meta's System User documentation](https://developers.facebook.com/docs/marketing-api/system-users)

### Quick test: Graph API Explorer (expires in ~1 hour)

Fine for trying the server out, useless for daily work.
[Graph API Explorer](https://developers.facebook.com/tools/explorer/) → select your app →
add `ads_read` → **Generate Access Token**.

### Long-lived user token (~60 days)

Exchange a short-lived token for a 60-day one. You will have to redo this every two months.
📖 [Long-lived tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived)

### Which permissions?

| Permission | When you need it |
|---|---|
| `ads_read` | **Always.** Campaigns, insights, everything read-only |
| `ads_management` | Only if you set `META_ENABLE_WRITES=1` |
| `business_management` | Optional. Business Manager asset discovery |
| `pages_show_list`, `pages_read_engagement` | Optional. Page posts and organic enrichment |
| `instagram_basic` | Optional. Linked Instagram accounts |
| `catalog_management` | Optional. Product catalog reads |

Run **`meta_health_check`** as your first call: it reports which scopes you actually have
and which ones are missing for the tools you tried to use, without printing your token.

---

## Setup

### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS)
or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "meta-ads": {
      "command": "npx",
      "args": ["-y", "@getmcpads/meta-ads-mcp-server"],
      "env": {
        "META_ACCESS_TOKEN": "your-token-here"
      }
    }
  }
}
```

Restart Claude Desktop. Ask it: *"list my Meta ad accounts"*.

### Claude Code

```bash
claude mcp add meta-ads --env META_ACCESS_TOKEN=your-token-here -- npx -y @getmcpads/meta-ads-mcp-server
```

### Cursor

`.cursor/mcp.json` in your project, same shape as the Claude Desktop config above.

### From source

```bash
git clone https://github.com/get-mcp-ads/meta-ads-mcp-server.git
cd meta-ads-mcp-server
npm install && npm run build
cp .env.example .env   # then fill in META_ACCESS_TOKEN
npm start
```

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `META_ACCESS_TOKEN` | none | **Required.** Your Meta access token |
| `META_ENABLE_WRITES` | *unset* | Set to `1` to register the 56 write tools |
| `META_API_VERSION` | `v26.0` | Graph API version. Override to pin another |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

Check your setup at any time:

```bash
npm run doctor
```

---

## Writes, and why they preview first

Write tools are **disabled by default**. Enable them with `META_ENABLE_WRITES=1`.

When enabled, every write tool returns a preview and changes nothing:

```jsonc
// meta_update_adset_budget { adSetId: "123", currency: "EUR", dailyBudget: 50 }
{
  "applied": false,
  "action": "meta_update_adset_budget",
  "change": { "adSet": "123", "field": "daily_budget", "amount": 50,
              "currency": "EUR", "inMinorUnits": 5000 },
  "message": "Preview only, nothing was changed. Repeat the same call with confirm: true to apply this change to the live account."
}
```

Only a second call carrying `confirm: true` touches the live account.

This is deliberate. An assistant composes these calls, and it can pick the wrong account,
the wrong campaign, or the wrong order of magnitude on a budget. A mandatory preview makes
the mistake visible before it costs money, and gives a human the stopping point the
protocol does not guarantee on its own.

Two further guardrails:

- **`meta_create_campaign` always creates the campaign `PAUSED`.** There is no option to
  create it active.
- **Budgets are converted to minor units per currency.** The yen, the won and the CFA franc
  have no subunit, so sending 1250 for ¥12.50 would multiply the spend by a hundred. The
  server knows the zero-decimal currencies.

| Tool | What it changes |
|---|---|
| `meta_update_campaign_status` / `_adset_status` / `_ad_status` | Pause or reactivate |
| `meta_update_campaign_budget` / `_adset_budget` | Daily or lifetime budget |
| `meta_update_adset_schedule` | Start and end time |
| `meta_update_campaign_schedule` | Start and end dates, set on each of the campaign's ad sets |
| `meta_rename_campaign` / `_adset` / `_ad` / `_ad_account` | Name only |
| `meta_create_campaign` | Creates a campaign, always `PAUSED` |
| `meta_archive_ad` | Archives an ad; Meta cannot switch it back on |
| `meta_delete_campaign` / `_adset` / `_ad` / `_ad_creative` | Deletes one object; Meta cannot restore it |

---

## Tools

Every tool is listed below. See [server-card.json](server-card.json) for complete parameter and output schemas.

<details>
<summary><b>60 read tools</b></summary>

| Tool | Purpose |
| --- | --- |
| `meta_health_check` | Read-only connection diagnostic: inspects token identity and granted permissions, and lists accessible ad accounts without exposing the access token. |
| `meta_get_business_assets` | Discover accessible Meta Business assets read-only: businesses, pages, Instagram accounts, pixels, and datasets when permissions allow. |
| `meta_get_pages` | List accessible Facebook Pages with id, name, category, tasks, picture, and linked Instagram account references when available. |
| `meta_get_instagram_accounts` | List Instagram accounts linked to accessible Pages, Business Manager assets, or an ad account when permissions allow. |
| `meta_get_pixels` | List pixels (Meta datasets) from an ad account and from the Business that owns or shares them, with where each was found and whether each list is complete. |
| `meta_get_ad_activity` | Read ad account activity logs from /{ad_account_id}/activities with object, object type, event, actor, application, timestamp in the account time zone, and extra_data fields. |
| `meta_get_delivery_diagnostics` | Aggregate read-only delivery diagnostics across campaigns, ad sets, and ads using status/effective_status/issues_info where available plus simple delivery insights. |
| `meta_get_creative_assets` | Return ad-linked creative media with actual ad names, collection covers, all carousel/flexible components, resolved image hashes and video URLs. |
| `meta_get_audience_details` | Read detailed custom, saved, and lookalike audiences with pagination and rich fields where permissions allow. |
| `meta_get_catalog_products` | Read Product Catalogs and Product Items when catalog access is available. |
| `meta_get_product_set_products` | Page through the products of a product set or a whole catalog with price, sale price, availability and ad eligibility with Meta's issue labels. |
| `meta_join_product_insights` | Query product-breakdown insights and enrich rows with Product Catalog metadata when catalog access is available. |
| `meta_get_brand_safety_controls` | Read brand safety, suitability, placement, and context-control signals from ad account/ad set targeting and optional block-list edges. |
| `meta_interpret_experiment_results` | Read and interpret A/B test or conversion lift study results with confidence guardrails, cells, objectives, and optional cell entities. |
| `meta_get_organic_content_enrichment` | Read Facebook Page posts and Instagram media with URLs, native periods and optional insights. |
| `meta_list_ad_accounts` | List all Meta ad accounts accessible with the current token. |
| `meta_get_account_details` | Get detailed information for a specific Meta ad account: name, currency, timezone, spend cap, status, business info. |
| `meta_get_campaigns` | List campaigns for a Meta ad account. |
| `meta_get_adsets` | List ad sets for a Meta ad account, optionally filtered by campaign. |
| `meta_get_ads` | List ads for a Meta ad account, optionally filtered by ad set. |
| `meta_get_insights` | Query Meta Ads performance insights. |
| `meta_get_campaign_structure` | Get hierarchical campaign structure: campaigns -> ad sets -> ads. |
| `meta_get_creatives` | Get ad creative content: text, images, videos, links, call-to-action. |
| `meta_get_audiences` | List custom, saved, and lookalike audiences for a Meta ad account. |
| `meta_get_ad_studies` | List conversion lift studies and A/B tests (Ad Studies) for an ad account. |
| `meta_get_study_results` | Get detailed results for a conversion lift or A/B test study. |
| `meta_validate_query` | Validate a metric/breakdown combination BEFORE executing. |
| `meta_get_page_posts` | Read published Facebook Page posts using a Page token resolved from the connected user. |
| `meta_debug_token` | Inspect token identity, validity, expiry and scopes. |
| `meta_search_entities` | Search campaigns, ad sets, or ads by name within an ad account. |
| `meta_get_node_fields` | Read arbitrary flat fields from one Meta Graph node. |
| `meta_list_edge_raw` | List an allowlisted read-only Meta Graph edge with caller-selected flat fields, filters, and cursor pagination. |
| `meta_get_insights_raw` | Query the Meta Insights edge with validated native field names, breakdowns, action breakdowns, attribution windows, filters, sort, summary, and pagination. |
| `meta_search_targeting_options` | Search Meta's read-only targeting metadata for interests, validated interests, geographies, locales, countries, cities, regions, markets, or postal codes. |
| `meta_get_ad_preview` | Preview an existing ad, or an ad creative, in one to four placements, with the iframe markup and the signed preview URL of each. |
| `meta_list_ad_images` | List the ad account image library (/adimages): hash, name, dimensions, status, a permanent publicly served display URL (permalink_url), short-lived CDN URLs, and optionally the creatives using each image. |
| `meta_list_ad_videos` | List the ad account video library (/advideos): title, duration, processing status, and publicly served thumbnails (preferred and largest sizes). |
| `meta_get_video_sources` | Resolve fresh download URLs (source) and thumbnails for specific ad videos. |
| `meta_get_entity_configuration` | Read a specific entity in its ad account for reconciliation. |
| `meta_get_uploaded_video` | Check video processing and membership in the selected account library. |
| `meta_get_adset_configuration` | Read an existing ad set, its parent campaign budget/objective and account currency before preparing an edit or adding ads. |
| `meta_get_promotable_apps` | List the apps this ad account can advertise, with their store URLs, to set up a website and app (cross-channel) ad set. |
| `meta_get_catalog_batch_status` | Read the completion and per-item errors for a catalog batch handle. |
| `meta_get_instant_experiences` | List the Instant Experiences (canvases) of a Page the selected ad account promotes, or read one with its elements and canvas_link. |
| `meta_get_lead_forms` | List the instant forms (lead forms) of a Page the selected ad account promotes, or read one form configuration (questions, privacy policy, thank-you page). |
| `meta_search_locations` | Find Meta targeting keys: places with type adgeolocation (countries, regions, cities, zips, for geo_locations) or languages with type adlocale (keys for locales). |
| `meta_search_targeting` | Find Meta detailed targeting IDs for targeting.flexible_spec: interests by name (mode interests, Graph search type=adinterest), interests, behaviours and demographics by name (mode detailed, the ad account targeting search), every option of one category (mode browse: behaviors, demographics, life_events, industries, income, family_statuses, interests), suggestions next to known interests (mode sug. |
| `meta_get_opportunity_score` | Read the opportunity score (0 to 100) of the ad account and the recommendations Meta generated for it: type, level, objects concerned, estimated lift, points gained and the Ads Manager link. |
| `meta_get_auction_rankings` | Rank the ads of the ad account on Meta's three auction diagnostics (quality, engagement rate, conversion rate) against ads competing for the same audience, with their spend, and say where the account loses: creative quality, expected engagement or expected conversion. |
| `meta_get_performance_trend` | Track how CPC, CPM, cost per result, ROAS, CTR and conversion rate move over a period, day by day or week by week, at account, campaign or ad set level, with totals compared with the previous period of the same length. |
| `meta_detect_anomalies` | Detect unusual moves in Meta performance: compares the last days of each campaign (or the whole account) with its own daily baseline and lists the metrics that moved far beyond their usual variation (spend, results, CPM, CTR, CPC, cost per result, ROAS), most unusual first. |
| `meta_get_advertiser_context` | Summarize the business context of the ad account to choose the right optimization goal: Business and currency, where the last 30 days of spend went by objective, what running ad sets optimize for, the conversion funnel from link clicks to purchases or leads, pixels and catalogs, and whether each optimization event has enough weekly volume for Meta's learning phase. |
| `meta_get_catalogs` | List the product catalogs of the Business of the ad account (owned and shared), with vertical, product and feed counts, connected event sources, and which ones are ready for Advantage+ catalog (dynamic) ads, ranked. |
| `meta_get_catalog_diagnostics` | Read the issues that limit a catalog's delivery: errors to fix, warnings and opportunities (missing or invalid attributes, image quality, policy, event source matching), with affected item counts and samples, plus the event match statistics that drive Advantage+ catalog ads health. |
| `meta_get_catalog_feeds` | List the data sources and feeds of a catalog (schedule, product count, latest upload), or read one feed with its recent uploads, their errors and its transformation rules. |
| `meta_get_catalog_event_sources` | Read the pixels and apps connected to a catalog and how well their events match its products (matched and unmatched content IDs by event and source), the signal Advantage+ catalog ads depend on. |
| `meta_get_dataset_details` | Read the configuration of a pixel (dataset): automatic advanced matching and its fields, first-party cookie, data use setting, availability, last event, owning Business, Conversions API usage, and Meta's dynamic ads checks on its events. |
| `meta_get_dataset_stats` | Read the event volume a pixel received, aggregated by event, device type, browser, host, URL, match keys, detection method or event source (browser or server), over a recent window. |
| `meta_get_dataset_quality` | Read the quality of the events a pixel receives through the Conversions API, event by event: Event Match Quality score and the customer information keys that would raise it, event coverage versus the pixel, deduplication keys, data freshness, delay, value and currency issues, the additional conversions the Conversions API reports, and the ad sets that depend on each event. |
| `meta_get_custom_conversions` | List the custom conversions of the ad account: rule, event type, pixel, default value, archive state and last time they fired. |

</details>

<details>
<summary><b>56 write tools</b></summary>

Disabled by default. Calls preview unless explicitly confirmed. Check the configuration and exact schema before use.

| Tool | Purpose |
| --- | --- |
| `meta_create_campaign` | Create a PAUSED Meta campaign with either ad set budgets (omit campaign budget), a daily campaign budget, or a lifetime campaign budget. |
| `meta_update_adset_budget` | Change an ad set daily or lifetime budget after checking its parent budget and existing schedule. |
| `meta_update_adset_schedule` | Change start and/or end time using ISO 8601 with an explicit offset. |
| `meta_update_campaign_budget` | Change an existing campaign-owned budget after verifying currency and ownership. |
| `meta_create_adset` | Create a PAUSED Meta ad set with explicit targeting, optimization, placements, attribution, bidding and schedule. |
| `meta_update_adset_configuration` | Update targeting, optimization, placements, attribution, bidding, budget or schedule. |
| `meta_duplicate_adset` | Duplicate a known-good ad set within the selected account, preserving complex native configuration. |
| `meta_create_adcreative` | Create an ad creative from an existing post or an explicit object_story_spec and optional asset_feed_spec. |
| `meta_create_ad` | Create a PAUSED ad using an existing ad set and creative from the selected account. |
| `meta_update_ad_creative` | Replace an ad’s creative with another existing creative from the same account. |
| `meta_upload_ad_image` | Upload an image into the selected ad account using base64 bytes (up to 5 MiB decoded). |
| `meta_upload_ad_video` | Import a video from a publicly reachable HTTPS URL or base64 MP4 bytes (up to 5 MiB decoded). |
| `meta_create_custom_audience` | Create a website, engagement, customer-list container or lookalike audience. |
| `meta_update_custom_audience` | Update an existing custom audience name, description, retention or complete rule. |
| `meta_create_product_set` | Create a filtered product set in a catalog owned by the same Business as the selected ad account. |
| `meta_update_product_set` | Replace a product set filter or rename it. |
| `meta_batch_catalog_items` | Create or update up to 50 catalog products by retailer_id. |
| `meta_update_campaign_status` | Pause or reactivate a Meta campaign. |
| `meta_update_adset_status` | Pause or reactivate a Meta ad set. |
| `meta_update_ad_status` | Pause or reactivate a Meta ad. |
| `meta_rename_campaign` | Rename a Meta campaign. |
| `meta_rename_adset` | Rename a Meta ad set. |
| `meta_rename_ad` | Rename a Meta ad. |
| `meta_rename_ad_account` | Rename a Meta ad account. |
| `meta_update_campaign_schedule` | Change a campaign's start and/or end date. |
| `meta_copy_campaign` | Copy an existing campaign within the selected account, with its native objective, budget and bidding settings. |
| `meta_copy_ad` | Copy an existing ad into an ad set of the selected account. |
| `meta_create_flexible_ad` | Create a PAUSED ad in Meta's flexible ad format: up to 10 images and videos per group with several primary texts, headlines and descriptions, and Meta picks the format (single image, video or carousel) per placement and person. |
| `meta_update_flexible_ad` | Replace the creative groups of an existing ad in the flexible ad format (images, videos, texts and call to action). |
| `meta_create_lead_form` | Create an instant form (lead form) on a Page the selected ad account promotes, with a Page token from the connected user. |
| `meta_upload_page_photo` | Upload an unpublished photo to a Page the selected ad account promotes, from an HTTPS image URL or base64 bytes (up to 5 MiB), with a Page token from the connected user. |
| `meta_create_instant_experience_element` | Create one Instant Experience element (button, text, Page photo, account or Page video, product set, header, footer or carousel of earlier elements) on a Page the selected ad account promotes. |
| `meta_create_instant_experience` | Create an Instant Experience (canvas) from existing element IDs, in order, on a Page the selected ad account promotes. |
| `meta_create_page_backed_instagram_account` | Get or create the Page-backed Instagram account of a Page the selected ad account promotes, to run Instagram placements under that Page identity without an Instagram account. |
| `meta_add_custom_audience_users` | Add people to a customer-list (CUSTOM) audience of the selected account. |
| `meta_create_pixel` | Create the Meta Pixel (dataset) of the selected ad account, to measure website conversions. |
| `meta_create_ad_study` | Create a Meta A/B test (split test) comparing 2 to 10 cells of campaigns or ad sets of this ad account, with each cell's share of the audience summing to 100. |
| `meta_apply_recommendation` | Apply one Meta performance recommendation to the ad account, by its signature from meta_get_opportunity_score. |
| `meta_create_catalog` | Create an empty product catalog owned by the Business of the selected ad account. |
| `meta_update_catalog` | Rename a catalog or change its default and fallback images. |
| `meta_delete_catalog` | Delete a catalog and its products. |
| `meta_delete_catalog_items` | Delete up to 50 products from a catalog by retailer_id. |
| `meta_delete_product_set` | Delete a product set. |
| `meta_create_product_feed` | Create a feed in a catalog: a scheduled fetch of a file (CSV, TSV, XML or compressed), or an empty feed to upload to with meta_upload_product_feed. |
| `meta_update_product_feed` | Rename a feed, change its schedules, default currency or deletion behaviour. |
| `meta_delete_product_feed` | Delete a feed. |
| `meta_upload_product_feed` | Ask Meta to fetch a feed file now, once. |
| `meta_create_feed_rule` | Add a transformation rule to a feed: map a column to a Meta field, map values, change letter case, set a fallback or replace with a regular expression. |
| `meta_connect_catalog_event_sources` | Connect pixels or apps to a catalog so their events match its products, as Advantage+ catalog ads require. |
| `meta_update_dataset_settings` | Change the settings of a pixel (dataset): automatic advanced matching and its fields, first-party cookie, data use setting, or its name. |
| `meta_create_custom_conversion` | Create a custom conversion on a pixel of the selected ad account: an event that only counts when it meets a rule (URL or event parameters), usable as an optimization event and in reports. |
| `meta_archive_ad` | Archive a Meta ad: it stops counting against its ad set's 50 ads and stays readable, but Meta cannot switch it back on. |
| `meta_delete_campaign` | Delete exactly one Meta campaign of this ad account (status DELETED). |
| `meta_delete_adset` | Delete exactly one Meta ad set of this ad account (status DELETED). |
| `meta_delete_ad` | Delete exactly one Meta ad of this ad account (status DELETED). |
| `meta_delete_ad_creative` | Delete exactly one Meta ad creative of this ad account that no ad uses, for example one made for a draft. |

</details>

<details>
<summary><b>7 resources</b></summary>

| URI | Contents |
|---|---|
| `meta://manifest` | What this server exposes, and which tool to run first |
| `meta://metrics` | All 190 metrics with categories and formats |
| `meta://breakdowns` | All 56 breakdowns and where they are valid |
| `meta://compatibility` | The compatibility matrix, 90 dimensions |
| `meta://recipes` | 11 step-by-step workflows |
| `meta://p2-readonly` | Read-only scope guidance |
| `meta://app-review` | Scope positioning for a Meta App Review submission |

</details>

---

## Security

The server holds a credential that can read live ad accounts, and modify them when writes
are enabled.
Concretely:

- **The token is never logged**, at any log level, and never written to disk.
- **Requests go only to `graph.facebook.com`** on the pinned version. Any other host is
  refused rather than called. *Covered by tests.*
- **Redirects are refused once a token is attached**, so a redirect cannot forward your
  credential elsewhere. *Covered by tests.*
- **No telemetry.** The server makes no network call other than to the Graph API. There is
  no analytics, no phone-home, and no usage reporting. You can verify this by grepping
  the source for `fetch`.

Full policy and reporting instructions: [SECURITY.md](SECURITY.md).

---

## Looking for a managed, multi-platform version?

[Try hosted Meta Ads](https://www.getmcpads.com/tools/meta-ads?utm_source=github&utm_medium=readme&utm_campaign=meta_ads_hosted) if you want to use this source without operating a local server.
getmcpads also connects advertising, Search Console and GA4 through one MCP URL.
Source availability and plan limits are listed on the site; connecting an account is still required.

1. Follow the [Meta Ads connection guide](https://www.getmcpads.com/guides/sources/meta-ads).
2. Select the account or property your assistant may read.
3. Connect [Claude](https://www.getmcpads.com/guides/setup/claude),
   [ChatGPT](https://www.getmcpads.com/guides/setup/chatgpt) or
   [Codex](https://www.getmcpads.com/guides/setup/codex).
4. Try a read-only review: “Compare campaign results and investigate frequency alongside CTR. State missing data and do not change anything.”

See the [current hosted tool catalogue](https://www.getmcpads.com/tools/meta-ads)
and [pricing](https://www.getmcpads.com/pricing) before choosing a paid plan.
This Apache 2.0 adapter remains independently useful with your own credentials.

---

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).
Please read [SECURITY.md](SECURITY.md) before reporting anything security-related.

## Licence

[Apache License 2.0](LICENSE). See also [NOTICE](NOTICE).

Facebook, Meta, Instagram and the Meta Marketing API are trademarks of Meta Platforms, Inc.
**This project is not affiliated with, endorsed by, or sponsored by Meta Platforms, Inc.**
It is an independent client of a public API.

## MCP contracts and desktop bundle

Every tool declares read/write annotations, parameter descriptions and a structured output schema. Successful calls expose the payload as `structuredContent.result`; errors retain `isError: true`. The generated [server card](server-card.json) contains definitions only.

Run `npm run bundle -- /path/to/output` to build a `.mcpb` desktop bundle from the current catalog. Credentials are entered locally during installation. Write tools remain disabled unless explicitly enabled.

## More from getmcpads

[Google Ads](https://github.com/get-mcp-ads/google-ads-mcp-server) · [Google Analytics 4](https://github.com/get-mcp-ads/google-analytics-mcp-server) · [Google Search Console](https://github.com/get-mcp-ads/google-search-console-mcp-server) · [TikTok Ads](https://github.com/get-mcp-ads/tiktok-ads-mcp-server) · [Pinterest Ads](https://github.com/get-mcp-ads/pinterest-ads-mcp-server) · [X Ads](https://github.com/get-mcp-ads/x-ads-mcp-server)

Maintained by **the getmcpads team** at [getmcpads](https://www.getmcpads.com). Questions: [hello@getmcpads.com](mailto:hello@getmcpads.com).
