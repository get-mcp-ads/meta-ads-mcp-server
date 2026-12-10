# Changelog

## 2.2.0 - 2026-12-10 - Gateway sync: writes, catalogs, signals and product sets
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

## 2.1.2 - 2026-11-08 - Maintainer metadata update
- List the getmcpads team as maintainer in `package.json`, the README and `SOURCE_SYNC.md`.
- No change to tools, parameters, descriptions or runtime behaviour.

## 2.1.1 - 2026-10-26 - Zod 4 security update
- Update `zod` to 4.6.7. Every Zod release before 4.6.6 is covered by the high-severity advisory GHSA-mrhx-c7xc-m3w5: validating an oversized constrained collection can exhaust memory, and no Zod 3 release carries the fix. `npm audit --omit=dev` reports no vulnerability again.
- Keep the Zod 3 validation behaviour. A parameter default is still validated and completed before use, so an omitted object must still supply its required fields.
- Keep each parameter's own description when the parameter is optional or has a default. Zod 4 stores a description on the wrapped schema only, so the shared fallback description could otherwise replace it.
- Tool names, parameters and descriptions published over MCP are unchanged. `server-card.json` is regenerated with Zod 4's JSON Schema output, which spells some constraints differently.

## 2.1.0 - 2026-10-23 - Gateway sync and runtime security update
- Add `meta_rename_ad_account` (write) and `meta_get_promotable_apps` (read), synchronized from getmcpads revision 3e1c2c8. The server exposes 42 read tools and 24 write tools.
- Accept `applink_treatment` and `omnichannel_link_spec` on new creatives, validate website and app promoted objects, and return the creative requirements of a website and app ad set from `meta_get_adset_configuration`.
- Add `campaignIds`, `adsetIds`, `effectiveStatus`, `dimensions` and `actionBreakdowns` to `meta_get_insights`. A request for `conversions` or `conversion_values` also reads the action arrays that carry purchases, leads and revenue, and the response lists the metrics it added.
- Return quality rankings as text at ad level, keep missing revenue distinct from zero revenue, and compute website and app order values from their own purchase events.
- Report a security checkpoint or a missing creative destination on a confirmed ad creation as a conclusive refusal. A server error, an ambiguous receipt or an unclear validation result is reported as an unknown outcome. No write is retried.
- Fall back to `/me` and `/me/permissions` in `meta_health_check` and `meta_debug_token` when Meta refuses token inspection. A check that could not run is reported as unknown, not as a missing permission.
- Send the access token in the Authorization header on every request, redact it from provider errors and logs, and stop reading a response after 25 MB.
- Require Node.js 22.23.4 or newer on the 22 line, 24.22.1 or newer on the 24 line, or 26.12.1 or newer. An older runtime starts with a warning on stderr, and `npm run doctor` reports the same check.
- Update `@modelcontextprotocol/sdk` to 1.32.1 and regenerate the lockfile. `npm audit --omit=dev` reports no vulnerabilities.
- Run CI on Node 22, 24 and 26 every week and on every change, with a runtime dependency audit. Publish from version tags with `release.yml`, which replaces `publish-mcp.yml`.

## 2.0.1 - 2026-09-23 - Public repository restored

- Restore public source hosting under the get-mcp-ads GitHub organization.
- Update repository and support links while preserving npm package and MCP registry names.
- No changes to platform tools or credential requirements.

## 2.0.0 - 2026-09-20 - Gateway sync and security fixes
- Use account-scoped creative reads compatible with Graph v26, including bounded historical fallback and ownership verification.
- Add exact entity configuration and uploaded-video readiness reads.
- Update campaign creation, budget ownership, schedule validation and post-write verification.
- Require Node.js 22.12 or newer and check Node 22/24 in CI.
- Update vulnerable dependencies and regenerate the MCP catalog.
- No hosted creative UI or MCP Apps integrations.


## 1.1.0 - 2026-09-13 - Platform capability sync and quality contracts
- Synchronize applicable platform features with GetMCPAds commit b1471be while retaining local read-only exploration tools and credential configuration.
- Expose 39 read tools and 23 explicitly enabled write tools.
- Add MCP annotations, parameter descriptions, structured results, server identity and an offline-generated discovery card.
- Preserve preview/confirmation boundaries; test provider request construction and errors with mocked APIs.
- Refuse credential-bearing redirects and document provider-specific limitations.

No live advertiser mutation is performed by the release tests.

## 1.0.2 - 2026-08-30

- Announce the package version over MCP. Version 1.0.1 still reported 1.0.0 in the handshake.

## 1.0.1 - 2026-08-30

- Add `server.json` and `mcpName` for the official MCP Registry, under `com.getmcpads/meta-ads`.
- Skip registry publication when a version is already listed.

## 1.0.0 - 2026-08-29 - First open-source release

- Publish the server as open source under the Apache-2.0 license.
