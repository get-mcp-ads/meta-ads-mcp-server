# Source synchronization

Reviewed on 2026-12-10 against getmcpads source revision `c1b22d03`. The previous review used revision `3e1c2c8`.

## Synchronized in 2.2.0

- `meta_get_product_set_products` pages through a product set or a whole catalog with ad eligibility and Meta's issue labels, after checking that the catalog is owned by or shared with the ad account's Business.
- `meta_get_ad_preview` renders an ad or an ad creative in up to four placements and returns each signed preview URL. The gateway also returns a drawable copy of the ad for its hosted card; that part is not ported.
- `meta_get_insights` runs sub-queries three at a time, reads ads of every status at ad level, reports metadata read from the objects themselves, and explains the value field under explicit attribution windows.
- `meta_get_pixels` asks only plain fields, pages, resolves the ad account's Business, names each pixel's source and reports coverage. The removed offline conversion dataset edge is no longer read.
- `meta_get_ad_activity` pages by 100, includes a `YYYY-MM-DD` end day and returns object type, account time and application.
- Audience and catalog product reads by ID use one node read each, as Graph v26 refuses `ids`. `meta_get_audiences` keeps its default limit.
- Lift study results are decoded per cell and read on the objective when the study edge omits them, without `custom_attributes`.
- Delivery diagnostics, campaign, ad set, ad and creative reads return the new fields listed in the changelog. Creative assets resolve more historical ads and video covers in order.
- The `video_views_2s_continuous` metric, the corrected `messaging_conversations_started` description, six requests per second and the reserving rate limiter.
- The gateway's Meta write layer (`meta-writes.ts`) and its catalog, dataset and recommendation tools (`meta-native.ts`), ported into `extended-writes.ts`, `meta-native.ts` and `writes.ts`: 32 write tools and 17 read tools, dates in the ad account time zone, delivery hours, campaign dates set on its ad sets, spending limits, regional regulation, WhatsApp destinations, retired placements, partnership ads, conclusive and rate-limit refusals, readback retries, copy fallback, deletions, archiving and rename readback.

## Synchronized in 2.1.0

- `meta_rename_ad_account` renames an ad account after reading it, and previews unless `confirm` is true.
- `meta_get_promotable_apps` lists the apps an ad account can advertise, with their store URLs.
- New creatives accept `applink_treatment` and `omnichannel_link_spec`. Website and app promoted objects are validated before any request, and `meta_get_adset_configuration` returns the creative requirements of a website and app ad set from its own ads. `meta_get_entity_configuration` can read both fields back.
- A security checkpoint or a missing creative destination on a confirmed ad creation is reported as a conclusive refusal with its trace ID. A server error, an ambiguous receipt or an unclear validation result stays an unknown outcome.
- `meta_get_insights` accepts campaign, ad set, effective status, dimension and action breakdown filters, adds the action arrays that `conversions` and `conversion_values` need, and computes spend and revenue shares on unsegmented reports.
- Quality rankings are text fields at ad level. Website purchase ratios and order values no longer fall back to purchases from other channels, an app order value is added, and ROAS variants stay missing when revenue is missing.
- `meta_health_check` and `meta_debug_token` read `/me` and `/me/permissions` when token inspection is refused, and report unavailable checks as unknown. Graph reads send the token in the Authorization header, redact it from provider errors, and report transport and parsing failures without echoing request values.

## Kept standalone

- `meta_get_product_insights` is not ported in 2.2.0. The gateway reads it from Meta's asynchronous CSV exports, which download from www.facebook.com and Meta CDN hosts with the token in the query string and follow redirects; this server only calls graph.facebook.com and never follows a redirect. Its transport was also still changing at this revision. It will be reviewed again once it settles.
- `meta_get_ad_preview` keeps its standalone `adId` and `adFormat` parameters and its `preview` field. Ownership is checked only when `adAccountId` is passed, as this server has no stored account selection.
- The six-per-second Meta budget is shared by every tool call of this process, where the gateway applies it per call.
- The gateway inspects tokens with its own app credentials. This server has none, so it asks Meta to inspect the token with itself first, which works for System User tokens and for users who develop the app, and falls back to the unprivileged checks above.
- `meta_get_entity_configuration` is the standalone name of the gateway's `meta_inspect_launcher_entity`, which serves the hosted Launcher and is not exposed here.
- Five tools have no gateway counterpart and remain: `meta_get_node_fields`, `meta_list_edge_raw`, `meta_get_insights_raw`, `meta_search_targeting_options` and `meta_get_entity_configuration`. `meta_get_ad_preview` now has a gateway counterpart and follows it as described above.
- Write tools keep the standalone wrapper: strict parameters, a preview unless `confirm: true`, the ownership read before any change, refused redirects and bounded responses. Rate-limit refusals carry the same `_meta.providerNotApplied` and `providerRetryAt` fields as the gateway, so any MCP client can wait on them.
- `meta_archive_ad` and the delete tools are exposed as plain writes. In the gateway, archiving is driven by the hosted ad rotation, which is not ported.
- Customer-list members are hashed with Meta's normalization only; the gateway's shared helper also covers other platforms.
- Error receipts keep `outcome: "rejected"` without the gateway's Launcher `recovery` objects and without the Launcher sentences of its `nextAction` texts. The WhatsApp linking steps no longer cite a Meta help URL, since this server names no host other than graph.facebook.com.
- Existing standalone protections are retained: preview before every write, ownership checks before mutations, the Graph host and version guard, refused redirects, and the 25 MB response bound added in this release.

## Hosted only

Alerts and their hourly checks, Google Sheets exports, the Launcher (proposals, media import, recovery receipts and revisions), media plans, weekly ad rotation, dashboards, billing, workspaces, stored account selection, client memory, creative galleries and MCP Apps UI are outside this synchronization. This includes the product set card (`open_product_set`) and its thumbnail relay, and the drawable ad (`render`) the gateway adds to previews for its cards.

Validation uses synthetic data. No live advertising write is required by the test suite. The generated server-card.json is the source of truth for this revision's tool schemas.

Maintainer: the getmcpads team. Contact: hello@getmcpads.com.
