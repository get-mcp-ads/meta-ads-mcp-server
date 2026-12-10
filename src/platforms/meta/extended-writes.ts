/** Copyright 2026 getmcpads. SPDX-License-Identifier: Apache-2.0 */
import {z} from 'zod';
import type {ToolShape} from '../../tool-quality.js';
import {toMinorUnits} from '../../core/money.js';
import {readBoundedJson} from '../../core/http.js';
import {contactMember,e164,normalizeEmail,sha256Hex} from './audience-hash.js';
import {META_NATIVE_WRITES,registerMetaNativeReads,registerMetaNativeWrites} from './meta-native.js';
type Row=Record<string,any>;
function descriptionOf(schema:z.ZodTypeAny):string|undefined{
 for(let current:any=schema;current;current=current._zod?.def?.innerType??current._zod?.def?.in){if(current.description)return current.description;}
 return undefined;
}
type Collector={tool:(name:string,description:string,shape:ToolShape,handler:(args:Row)=>Promise<unknown>)=>void};
// Discover larger write schemas on demand; keep tools/list compact for every host.
export const DEFERRED_META_WRITES = new Set([
 'meta_create_campaign','meta_update_campaign_schedule',
 'meta_create_adset','meta_update_adset_configuration','meta_duplicate_adset','meta_copy_campaign','meta_copy_ad',
 'meta_create_adcreative','meta_create_ad','meta_create_flexible_ad','meta_update_flexible_ad','meta_update_ad_creative',
 'meta_archive_ad','meta_create_ad_study',
 'meta_delete_campaign','meta_delete_adset','meta_delete_ad','meta_delete_ad_creative',
 'meta_upload_ad_image','meta_upload_ad_video','meta_create_custom_audience',
 'meta_update_custom_audience','meta_add_custom_audience_users','meta_create_product_set','meta_update_product_set','meta_batch_catalog_items',
 'meta_create_lead_form','meta_create_instant_experience_element','meta_create_instant_experience',
 'meta_create_page_backed_instagram_account','meta_upload_page_photo','meta_create_pixel',
 ...META_NATIVE_WRITES,
]);
/** Pause before the second and third readback of a created object (tests set it to 0). */
export let READBACK_WAIT_MS=1500;
export const setReadbackWait=(ms:number)=>{READBACK_WAIT_MS=ms;};
const parameterDescriptions:Record<string,string>={
 adAccountId:'Ad account ID (with or without act_) that owns every referenced object.',
 adSetId:'ID of an ad set of this ad account.',
 campaignId:'Numeric ID of the parent campaign in the selected account. Its budget model and objective determine compatible ad set settings.',
 creativeId:'Numeric ID of an existing ad creative in the selected account; not an image hash or video ID.',
 adId:'Numeric ID of the existing ad to modify in the selected account.',
 name:'Exact business name to give this object. Do not derive it from an uploaded filename.',
 title:'Optional title for the uploaded video.',
 configuration:'Explicit native Meta ad set settings. First read meta_get_adset_configuration for edits. A supplied targeting object replaces the entire targeting spec.',
 dailyBudget:'Daily budget in major account-currency units, e.g. 10 means EUR 10. Cannot be combined with lifetimeBudget or a campaign-owned budget.',
 lifetimeBudget:'Total lifetime budget in major account-currency units. Requires an end time; mutually exclusive with dailyBudget.',
 bidAmount:'Bid amount in major account-currency units. Only use with a compatible capped bidding strategy.',
 spec:'Native Meta creative specification: exactly one existing post ID, an object_story_spec with page_id, or an Instagram media with object_id. Put image/video/carousel content in that spec; asset_feed_spec is optional. Partnership ads add the other partner (facebook_branded_content / instagram_branded_content).',
 trackingSpecs:'Optional native Meta tracking specifications. Do not supply credentials.',
 bytesBase64:'Base64 media bytes without a data-URL prefix. Maximum decoded size 5 MiB; omitted from preview output.',
 fileUrl:'Publicly reachable HTTPS video file URL. Must point to the media file, not a landing page or a logged-in player.',
 subtype:'Audience type. CUSTOM creates an empty customer-list container (fill it with meta_add_custom_audience_users); WEBSITE (pixel) and ENGAGEMENT (Page, Instagram, video) are defined by their rule alone; LOOKALIKE requires an origin and lookalikeSpec.',
 description:'Description of the audience purpose.',rule:'Complete native Meta audience rule. Replaces the existing rule on update.',
 retentionDays:'Audience retention in days, from 1 to 180; Meta enforces eligibility for the selected subtype.',
 pixelId:'Numeric ID of the pixel used by a website audience rule.',originAudienceId:'Numeric ID of the source audience in this same ad account.',
 lookalikeSpec:'Native lookalike specification, including explicit geography and size. Subject to Meta eligibility.',
 customerFileSource:'Actual provenance of future customer-list data. Creating the container does not upload customer data.',
 audienceId:'Numeric ID of the existing custom audience in this selected ad account.',
 catalogId:'Numeric catalog ID. Writes require the catalog and selected ad account to have the same owning Business.',
 productSetId:'Numeric product set ID belonging to catalogId.',filter:'Complete native product-set filter. Updates replace the existing filter.',
 requests:'One to 50 product CREATE or UPDATE requests with retailer_id and native product data. No DELETE; inspect the asynchronous batch result.',
 startTime:'YYYY-MM-DD or YYYY-MM-DDTHH:mm (account time zone), or ISO 8601 with offset.',endTime:'Same formats; an end day is included.',
};
const id=z.string().regex(/^\d+$/,'Use a numeric Meta ID');
const accountId=z.string().regex(/^(act_)?\d+$/);
const json=z.record(z.string(), z.unknown());
const name=z.string().trim().min(1).max(400);
const DAY=/^\d{4}-\d{2}-\d{2}$/,LOCAL_TIME=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const withOffset=z.string().datetime({offset:true});
// A day or a local time is read in the ad account's time zone, as Ads Manager does; an explicit offset is kept.
const date=z.string().refine(v=>DAY.test(v)||LOCAL_TIME.test(v)||withOffset.safeParse(v).success,'Use YYYY-MM-DD, a local time YYYY-MM-DDTHH:mm in the ad account time zone, or ISO 8601 with an offset.');
/** The UTC offset, in minutes, of a time zone at an instant. */
function zoneOffset(timeZone:string,at:number):number{
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(new Date(at)).map(x=>[x.type,x.value]));
 return Math.round((Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour,+parts.minute,+parts.second)-Math.floor(at/1000)*1000)/60000);
}
/** A day or local time of the ad account turned into ISO 8601 with that zone's offset on that date. A day alone starts at
 * 00:00:00, or ends at 23:59:59 for an end, so "until the 15th" includes the 15th. A value with an offset is returned as is. */
export function zonedIso(value:string,timeZone:string,end=false):string{
 if(!DAY.test(value)&&!LOCAL_TIME.test(value))return value;
 const local=DAY.test(value)?`${value}T${end?'23:59:59':'00:00:00'}`:value.length===16?`${value}:00`:value;
 const [d,t]=local.split('T'),[y,mo,da]=d.split('-').map(Number),[h,mi,se]=t.split(':').map(Number);
 const wall=Date.UTC(y,mo-1,da,h,mi,se);
 let offset=zoneOffset(timeZone,wall);offset=zoneOffset(timeZone,wall-offset*60000);
 const abs=Math.abs(offset);
 return `${local}${offset<0?'-':'+'}${String(Math.floor(abs/60)).padStart(2,'0')}:${String(abs%60).padStart(2,'0')}`;
}
/** Day-parting windows given in hours ({days,startHour,endHour}) turned into Meta's adset_schedule. */
export function adsetHours(hours:Row[]):Row[]{
 return hours.map(w=>{
  if(!(w.endHour>w.startHour))throw new Error('Each delivery window must end after it starts (endHour after startHour, 24 for midnight).');
  return {days:[...new Set(w.days as number[])].sort(),start_minute:w.startHour*60,end_minute:w.endHour*60,timezone_type:'ADVERTISER'};
 });
}
/** A native adset_schedule must use whole hours, last at least an hour and name its days (0 is Sunday). */
function validateDayParting(schedule:unknown):void{
 for(const w of Array.isArray(schedule)?schedule as Row[]:[]){
  const start=Number(w.start_minute),end=Number(w.end_minute),days=Array.isArray(w.days)?w.days:[];
  if(!Number.isInteger(start)||!Number.isInteger(end)||start%60||end%60||start<0||end>1440||end-start<60)throw new Error('adset_schedule windows use whole hours: start_minute and end_minute are multiples of 60 between 0 and 1440, at least 60 apart.');
  if(!days.length||days.some((x:unknown)=>!Number.isInteger(x)||Number(x)<0||Number(x)>6))throw new Error('adset_schedule days are integers from 0 (Sunday) to 6 (Saturday).');
 }
}
const amount=z.number().positive().max(1_000_000);
const currency=z.string().regex(/^[A-Z]{3}$/);
const mode={confirm:z.boolean().optional().describe('true applies. Default: a local preview, nothing changed.'),validateOnly:z.boolean().optional().describe('Meta validates only; nothing changes. Not with confirm.')};
/** Writes whose endpoint takes execution_options=validate_only. Only these declare validateOnly. */
export const META_VALIDATING_WRITES=new Set(['meta_create_campaign','meta_update_campaign_budget','meta_create_adset','meta_update_adset_budget','meta_update_adset_schedule',
 'meta_update_adset_configuration','meta_create_adcreative','meta_create_ad','meta_create_flexible_ad','meta_update_flexible_ad','meta_update_ad_creative']);
const money={currency:currency.optional().describe('Required with any monetary amount. Must match the actual account currency; never assume EUR.'),dailyBudget:amount.optional(),lifetimeBudget:amount.optional(),bidAmount:amount.optional(),
 ...Object.fromEntries((['dailyMinSpendTarget','dailySpendCap','lifetimeMinSpendTarget','lifetimeSpendCap'] as const).map(k=>[k,amount.optional().describe(`Ad set ${k.startsWith('daily')?'daily':'lifetime'} ${k.includes('Min')?'minimum spend target':'spend cap'} in major account-currency units, under a ${k.startsWith('daily')?'daily':'lifetime'} campaign budget. A target is best effort, not a guarantee.`)]))};
/** Ad set spending limits under a campaign budget (native minor units). */
const SPEND_LIMITS=[['dailyMinSpendTarget','daily_min_spend_target'],['dailySpendCap','daily_spend_cap'],['lifetimeMinSpendTarget','lifetime_min_spend_target'],['lifetimeSpendCap','lifetime_spend_cap']] as const;
/** Spending limits need the matching campaign budget, and a target cannot exceed its cap. */
export function validateSpendLimits(p:Row,campaign:Row):void{
 for(const period of ['daily','lifetime']){
  const target=p[`${period}_min_spend_target`],cap=p[`${period}_spend_cap`];
  if((has(target)||has(cap))&&!(Number(campaign[`${period}_budget`])>0))throw new Error(`${period} spending limits require a ${period} campaign budget.`);
  if(has(target)&&has(cap)&&Number(target)>Number(cap))throw new Error(`The ${period} minimum spend target exceeds its spend cap.`);
 }
}
/** Regional regulations an ad set declares (ad set reference, Graph v26.0), and the identity
 * pair each one needs. Categories without their own keys use universal_beneficiary/payer. */
export const REGIONAL_REGULATED_CATEGORIES=['TAIWAN_FINSERV','AUSTRALIA_FINSERV','INDIA_FINSERV','TAIWAN_UNIVERSAL','SINGAPORE_UNIVERSAL','THAILAND_UNIVERSAL','AUSTRALIA_UNIVERSAL','MALAYSIA_UNIVERSAL','BRAZIL_REGULATION','US_SECURITIES_LICENSING'] as const;
const REGIONAL_IDENTITY_PREFIX:Record<string,string>={TAIWAN_FINSERV:'taiwan_finserv',AUSTRALIA_FINSERV:'australia_finserv',INDIA_FINSERV:'india_finserv',TAIWAN_UNIVERSAL:'taiwan_universal',SINGAPORE_UNIVERSAL:'singapore_universal'};
const regionalPrefix=(category:string)=>REGIONAL_IDENTITY_PREFIX[category]??'universal';
const regionalIdentity=z.string().regex(/^[A-Za-z0-9_-]{1,64}$/,'Use the verified identity ID from Business settings').describe('Verified beneficiary or payer identity ID (Business settings > Regional regulations), not a Page or Business ID.');
const regionalIdentities=z.object(Object.fromEntries([...new Set(REGIONAL_REGULATED_CATEGORIES.map(regionalPrefix))].flatMap(p=>[`${p}_beneficiary`,`${p}_payer`]).map(k=>[k,regionalIdentity.optional()]))).strict();
/** Every declared regulation names its beneficiary and payer; Meta reads both fields together. */
export function validateRegionalRegulation(p:Row):void{
 const categories=p.regional_regulated_categories as string[]|undefined,identities=obj(p.regional_regulation_identities);
 if(p.regional_regulation_identities!==undefined&&!categories?.length)throw new Error('regional_regulation_identities needs regional_regulated_categories in the same request.');
 if(!categories?.length)return;
 if(categories.includes('TAIWAN_FINSERV')&&!categories.includes('TAIWAN_UNIVERSAL'))throw new Error('A Taiwan financial services ad set declares both TAIWAN_FINSERV and TAIWAN_UNIVERSAL.');
 const missing=[...new Set(categories.map(regionalPrefix))].flatMap(prefix=>[`${prefix}_beneficiary`,`${prefix}_payer`]).filter(k=>!identities[k]);
 if(missing.length)throw new Error(`regional_regulated_categories ${categories.join(', ')} need regional_regulation_identities ${missing.join(', ')} (verified identities from Business settings; beneficiary and payer may be the same identity).`);
}
/** Placements Meta has retired: it refuses an ad set (or a placement rule) that names them, but only at publish.
 * Marketing API changelogs: Facebook video feeds (v24.0), Instagram Explore feed (v26.0; explore_home stays),
 * Instagram Shop tab (2023), Messenger Stories (dropped from every version on 27 October 2026). */
export const RETIRED_META_POSITIONS:Record<string,Record<string,string>>={
 facebook_positions:{video_feeds:'Facebook video feeds (removed in Marketing API v24.0; facebook_reels or feed take its delivery)'},
 instagram_positions:{explore:'Instagram Explore feed (removed in v26.0; explore_home is still available)',shop:'Instagram Shop tab (no longer available for new campaigns)'},
 messenger_positions:{story:'Messenger Stories (removed on 27 October 2026)'},
};
/** Every retired position named anywhere in a native Meta payload (targeting, asset customization rules). */
export function retiredMetaPlacements(value:unknown,path=''):{path:string,position:string,label:string}[]{
 if(!value||typeof value!=='object')return [];
 if(Array.isArray(value))return value.flatMap((v,i)=>retiredMetaPlacements(v,`${path}[${i}]`));
 return Object.entries(value as Row).flatMap(([k,v])=>{
  const at=path?`${path}.${k}`:k,retired=RETIRED_META_POSITIONS[k];
  if(retired&&Array.isArray(v))return v.filter((p):p is string=>typeof p==='string'&&p in retired).map(position=>({path:at,position,label:retired[position]}));
  return retiredMetaPlacements(v,at);
 });
}
export function retiredPlacementMessage(found:{path:string,position:string,label:string}[]):string{
 return `Meta no longer serves ${[...new Set(found.map(f=>f.label))].join('; ')}, and refuses an ad set or creative that names it. Remove ${found.map(f=>`"${f.position}" from ${f.path}`).join(', ')}, or use Advantage+ placements (no publisher_platforms).`;
}
/** Retired positions dropped from a copied targeting spec (Meta may still return them on an old ad set). */
export function withoutRetiredPositions(targeting:Row):{targeting:Row,omitted:string[]}{
 const out={...targeting},omitted:string[]=[];
 for(const [key,retired] of Object.entries(RETIRED_META_POSITIONS)){
  if(!Array.isArray(out[key]))continue;
  const kept=(out[key] as unknown[]).filter(p=>!(typeof p==='string'&&p in retired));
  for(const p of out[key] as unknown[])if(typeof p==='string'&&p in retired)omitted.push(`targeting.${key}.${p}`);
  if(kept.length===(out[key] as unknown[]).length)continue;
  if(kept.length)out[key]=kept;else{delete out[key];const pub=key.replace(/_positions$/,'');if(Array.isArray(out.publisher_platforms))out.publisher_platforms=out.publisher_platforms.filter((x:unknown)=>x!==pub);}
 }
 return {targeting:out,omitted};
}
const adsetConfig=z.object({
 optimization_goal:z.string().min(1).optional(),billing_event:z.string().min(1).optional(),
 targeting:json.optional().describe('Complete Meta targeting spec: geography, demographics, custom audiences, exclusions, placements and targeting_automation. Updates replace the entire targeting spec. Detailed targeting goes in flexible_spec:[{interests:[{id,name}],behaviors:[{id,name}],...}] with the IDs meta_search_targeting returns; never guess an ID. Retired placements (Facebook video_feeds, Instagram explore and shop, Messenger story) are refused.'),
 promoted_object:json.optional().describe('Native promoted object. Website and app (cross-channel) conversion: {omnichannel_object:{pixel:[{pixel_id,custom_event_type}],app:[{application_id,custom_event_type,object_store_urls:[...]}]}} with the same custom_event_type everywhere; app IDs and store URLs come from meta_get_promotable_apps. Ads in such an ad set need creative applink_treatment and pixel plus app tracking (meta_get_adset_configuration creativeRequirements). Click to WhatsApp (destination_type WHATSAPP): {page_id} is required, and that Facebook Page must have a WhatsApp Business number linked; whatsapp_phone_number is optional and, when set, must be that linked number.'),
 destination_type:z.string().optional().describe('Native destination of the ad set\'s ads, for example WEBSITE, APP, MESSENGER, INSTAGRAM_DIRECT or WHATSAPP. WHATSAPP (click to WhatsApp) needs promoted_object.page_id, a Facebook Page with a WhatsApp Business number linked, billing_event IMPRESSIONS and a campaign objective among OUTCOME_ENGAGEMENT, OUTCOME_LEADS, OUTCOME_SALES and OUTCOME_TRAFFIC. The Page is checked before the ad set is sent.'),
 bid_strategy:z.enum(['LOWEST_COST_WITHOUT_CAP','LOWEST_COST_WITH_BID_CAP','COST_CAP','LOWEST_COST_WITH_MIN_ROAS']).optional(),
 bid_constraints:json.optional(),start_time:date.optional(),end_time:date.optional(),
 attribution_spec:z.array(json).max(10).optional(),attribution_count_type:z.string().optional(),
 dsa_beneficiary:name.optional(),dsa_payor:name.optional(),
 regional_regulated_categories:z.array(z.enum(REGIONAL_REGULATED_CATEGORIES)).max(REGIONAL_REGULATED_CATEGORIES.length).optional().describe('Regional regulations the ad set falls under, required by Meta for the regions it reaches: SINGAPORE_UNIVERSAL for any ad set reaching Singapore, TAIWAN_UNIVERSAL (plus TAIWAN_FINSERV for financial services) for Taiwan, THAILAND_UNIVERSAL, MALAYSIA_UNIVERSAL, AUSTRALIA_UNIVERSAL, AUSTRALIA_FINSERV, INDIA_FINSERV, BRAZIL_REGULATION, US_SECURITIES_LICENSING. When Meta refuses an ad set and names one of these, add it here with regional_regulation_identities.'),
 regional_regulation_identities:regionalIdentities.optional().describe('Verified beneficiary and payer of the ad set, one pair per declared regulation: <taiwan_finserv|australia_finserv|india_finserv|taiwan_universal|singapore_universal>_beneficiary and _payer; universal_beneficiary and universal_payer for THAILAND_UNIVERSAL, MALAYSIA_UNIVERSAL, AUSTRALIA_UNIVERSAL, BRAZIL_REGULATION and US_SECURITIES_LICENSING. IDs come from the advertiser\'s Business settings (verified identities); Meta does not copy ad account defaults to API-created ad sets. Sent together with regional_regulated_categories.'),
 is_dynamic_creative:z.boolean().optional(),pacing_type:z.array(z.string()).optional(),
 adset_schedule:z.array(json).optional().describe('Day-parting: delivery windows [{days:[0-6, 0 is Sunday],start_minute,end_minute}] in whole hours (multiples of 60 from 0 to 1440). Needs pacing_type ["day_parting"] (set for you) and a lifetime budget on the ad set or its campaign. Simpler: meta_update_adset_schedule with hours.'),frequency_control_specs:z.array(json).optional(),
 optimization_sub_event:z.string().optional(),is_incremental_attribution_enabled:z.boolean().optional(),
 // An ad set of an iOS 14+ campaign names its attribution (Meta 3955009 without it): SKADNETWORK for an iOS app.
 campaign_attribution:z.enum(['SKADNETWORK','AEM']).optional(),
}).strict();
/** Ad-level destination order for web and app (cross-channel) ad sets. Meta
 * refuses an ad in such an ad set when its creative has none (subcode 2446455).
 * Advantage+ shopping campaigns do not support `automatic`. */
/** web_only is refused for website and app ads since Marketing API v26.0 (all versions from 27 Oct 2026). */
export const APPLINK_TREATMENTS=['deeplink_with_web_fallback','deeplink_with_appstore_fallback','automatic'] as const;
// The app on one platform: a deep link, and the store identity web and app ads carry (app_name, app_store_id on iOS,
// package_name on Android).
const deepLink=z.object({url:z.string().trim().min(1).max(2000).optional().describe('App deep link opened on this platform.'),app_name:z.string().trim().min(1).max(200).optional(),
 app_store_id:z.string().regex(/^\d{1,20}$/).optional().describe('App Store ID (iOS).'),package_name:z.string().regex(/^[A-Za-z][\w.]{1,200}$/).optional().describe('Package name (Android).')}).strict()
 .refine(v=>Object.keys(v).length>0,'A platform spec needs a deep link or the app\'s store identity.');
export const omnichannelLinkSpec=z.object({
 web:z.object({url:z.string().url().startsWith('https://').max(2000).describe('Website URL. Must equal the creative link (object_story_spec link_data.link).')}).strict().optional(),
 app:z.object({
  application_id:id.describe('App ID promoted by the ad set (promoted_object.omnichannel_object.app[].application_id).'),
  platform_specs:z.object({android:deepLink.optional(),ios:deepLink.optional(),ipad:deepLink.optional(),iphone:deepLink.optional()}).strict().optional(),
 }).strict().optional(),
}).strict().refine(v=>Boolean(v.web||v.app),'omnichannel_link_spec needs web and/or app.')
 .refine(v=>[v.app?.platform_specs?.ios,v.app?.platform_specs?.ipad,v.app?.platform_specs?.iphone].filter(Boolean).length<=1,'Use only one of ios, ipad or iphone in omnichannel_link_spec.app.platform_specs.');
/** Partnership ads: the other partner's identity (creator or brand) and, to run
 * an Instagram media, its ID or the partnership ad code the creator shared. */
const partnership={
 facebook_branded_content:z.object({sponsor_page_id:id.describe('Facebook Page ID of the other partner.')}).strict().optional().describe('Partnership ad: the other partner on Facebook (the creator when the brand Page is the primary identity, or the reverse).'),
 instagram_branded_content:z.object({sponsor_id:id.describe('Instagram account ID of the other partner.')}).strict().optional().describe('Partnership ad: the other partner on Instagram. With only one sponsor field, Meta links the matching account.'),
 branded_content:z.object({
  ad_format:z.union([z.literal(1),z.literal(2),z.literal(3)]).optional().describe('1 shows both identities (default), 2 only the primary one, 3 lets Meta choose.'),
  instagram_boost_post_access_token:z.string().trim().min(1).max(500).optional().describe('Partnership ad code the creator shared for their Instagram media.'),
  facebook_boost_post_access_token:z.string().trim().min(1).max(500).optional().describe('Partnership ad code the creator shared for their Facebook post. It is the creative source: no object_story_id or object_id.'),
 }).strict().optional().describe('Partnership ad settings. Requires facebook_branded_content or instagram_branded_content.'),
 source_instagram_media_id:id.optional().describe('Existing Instagram media to run as this ad: owned, or a creator media the brand may boost (permission or ad code). Requires object_id.'),
 object_id:id.optional().describe('Page ID behind source_instagram_media_id or a partnership ad code: the brand Page, or the creator Page when the creator is the primary identity.'),
};
const creativeSpec=z.object({
 ...partnership,
 object_story_id:z.string().regex(/^\d+_\d+$/).optional(),object_story_spec:json.optional(),
 asset_feed_spec:json.optional(),instagram_user_id:id.optional(),product_set_id:id.optional(),
 degrees_of_freedom_spec:json.optional(),url_tags:z.string().max(4000).optional(),
 contextual_multi_ads:json.optional(),dynamic_ad_voice:z.string().optional(),
 image_crops:json.optional(),template_url:z.string().url().optional(),template_url_spec:json.optional(),
 applink_treatment:z.enum(APPLINK_TREATMENTS).optional().describe('Required when the ad set optimizes for website and app (promoted_object.omnichannel_object with app). Copy the value used by the ad set\'s existing ads (meta_get_adset_configuration creativeRequirements); deeplink_with_web_fallback opens the app when installed with a deep link, else the website. Advantage+ shopping campaigns do not support automatic.'),
 omnichannel_link_spec:omnichannelLinkSpec.optional().describe('Optional web and app destinations for a web and app ad: web.url equal to the creative link, app.application_id from the ad set promoted_object and per-platform deep links. Requires applink_treatment.'),
}).strict();
/** The creative's own website link, wherever the native spec carries it. */
export function creativeLink(spec:Row):string|undefined{
 const story=obj(spec.object_story_spec),link=obj(story.link_data).link??obj(obj(obj(story.video_data).call_to_action).value).link;
 return typeof link==='string'?link:undefined;
}
/** Ad-level tracking that counts both website (pixel) and app events, as Meta
 * documents it for web and app ads. IDs must match the ad set promoted_object. */
export function webAndAppTrackingSpecs(pixelIds:string[],applicationIds:string[]):Row[]{
 return [
  ...(pixelIds.length?[{'action.type':['offsite_conversion'],fb_pixel:pixelIds}]:[]),
  ...(applicationIds.length?[{'action.type':['mobile_app_install'],application:applicationIds},{'action.type':['app_custom_event'],application:applicationIds}]:[]),
 ];
}
/** Pixel and app IDs of a web and app (omnichannel) promoted_object. */
export function omnichannelIds(promoted:unknown):{pixelIds:string[];applicationIds:string[];events:string[]}{
 const omni=obj(obj(promoted).omnichannel_object),list=(v:unknown)=>Array.isArray(v)?v.map(obj):[];
 const pixels=list(omni.pixel),apps=list(omni.app);
 return {pixelIds:pixels.map(p=>String(p.pixel_id??'')).filter(Boolean),applicationIds:apps.map(a=>String(a.application_id??'')).filter(Boolean),
  events:[...pixels,...apps].map(e=>e.custom_event_type).filter((e):e is string=>typeof e==='string')};
}
/** Documented rules for a web and app ad set promoted_object. */
export function validateOmnichannel(promoted:unknown):void{
 const omni=obj(promoted).omnichannel_object;
 if(omni===undefined)return;
 const o=obj(omni),{pixelIds,applicationIds,events}=omnichannelIds(promoted);
 for(const key of ['pixel','app'])if(o[key]!==undefined&&(!Array.isArray(o[key])||!o[key].length))throw new Error(`promoted_object.omnichannel_object.${key} must be a non-empty list.`);
 if(Array.isArray(o.pixel)&&pixelIds.length!==o.pixel.length)throw new Error('Each omnichannel_object.pixel entry needs pixel_id.');
 if(Array.isArray(o.app)){
  if(applicationIds.length!==o.app.length)throw new Error('Each omnichannel_object.app entry needs application_id.');
  for(const app of o.app as Row[])if(app.object_store_urls!==undefined&&(!Array.isArray(app.object_store_urls)||!app.object_store_urls.length||app.object_store_urls.some((u:unknown)=>typeof u!=='string'||!/^https?:\/\//.test(u))))throw new Error('omnichannel_object.app object_store_urls must list the store URLs of that app (see meta_get_promotable_apps).');
 }
 const count=(Array.isArray(o.pixel)?o.pixel.length:0)+(Array.isArray(o.app)?o.app.length:0);
 if(events.length!==count)throw new Error('Each omnichannel_object entry needs custom_event_type.');
 if(new Set(events).size>1)throw new Error('All custom_event_type values in omnichannel_object (app and pixel) must be the same event.');
}
/** One creative source, and partnership settings that name the other partner. */
export function validatePartnership(spec:Row):void{
 const branded=obj(spec.branded_content),instagram=Boolean(spec.source_instagram_media_id||branded.instagram_boost_post_access_token),facebookCode=Boolean(branded.facebook_boost_post_access_token);
 if(Number(!!spec.object_story_id)+Number(!!spec.object_story_spec)+Number(instagram)+Number(facebookCode)!==1)throw new Error('Supply exactly one source: object_story_id, object_story_spec, an Instagram media (source_instagram_media_id or branded_content.instagram_boost_post_access_token), or a Facebook post ad code (branded_content.facebook_boost_post_access_token).');
 if(instagram!==Boolean(spec.object_id))throw new Error(instagram?'An Instagram media or partnership ad code requires object_id, the Page ID of the primary identity.':'object_id is only used with source_instagram_media_id or a partnership ad code.');
 if(spec.branded_content&&!spec.facebook_branded_content&&!spec.instagram_branded_content)throw new Error('branded_content requires the other partner: facebook_branded_content.sponsor_page_id and/or instagram_branded_content.sponsor_id.');
}
export function validateCreativeDestination(spec:Row):void{
 const omni=spec.omnichannel_link_spec as Row|undefined;
 if(omni&&!spec.applink_treatment)throw new Error('omnichannel_link_spec requires applink_treatment in the same creative.');
 const web=obj(omni?.web).url,link=creativeLink(spec);
 if(typeof web==='string'&&link&&web!==link)throw new Error(`omnichannel_link_spec.web.url must equal the creative link (${link}).`);
}
/** Meta: "When creating cross channel optimization ads, applink_treatment is required in ad's creative". */
export const CREATIVE_DESTINATION_SUBCODE=2446455;
export const CREATIVE_DESTINATION_ACTION='This ad set optimizes for website and app (cross-channel), so the ad\'s creative must carry spec.applink_treatment. Read meta_get_adset_configuration for this adSetId: creativeRequirements.applinkTreatment gives the value used by the ad set\'s own ads (and omnichannelLinkSpec when they use deep links). A Meta creative cannot be edited: create a new creative with these fields, then create the ad with it.';
/** Meta refuses a campaign bid strategy when the campaign has no budget (100/1885737): with ad set budgets it belongs on each ad set. */
export const CAMPAIGN_BID_STRATEGY_SUBCODE=1885737;
export const CAMPAIGN_BID_STRATEGY_MESSAGE='bidStrategy needs a campaign budget (dailyBudget or lifetimeBudget). With ad set budgets, set configuration.bid_strategy on each ad set instead.';
const CAMPAIGN_BID_STRATEGY_ACTION='Meta keeps a campaign bid strategy only on a campaign that owns its budget (Advantage campaign budget). Either give the campaign dailyBudget or lifetimeBudget with bidStrategy, or create it without bidStrategy and set configuration.bid_strategy on each ad set (meta_create_adset). Nothing was created by this refusal.';
/** Click to WhatsApp refusals, both seen in validate_only: a Page with no
 * WhatsApp account linked (100/2446886), and a WhatsApp number that is not the one linked (100/1487246). */
export const WHATSAPP_NO_ACCOUNT_SUBCODE=2446886;
export const WHATSAPP_NOT_LINKED_SUBCODE=1487246;
export const WHATSAPP_LINK_STEPS='Link a WhatsApp Business number to this Facebook Page first: an admin of the Page opens the Page settings, then Linked accounts, then WhatsApp, and connects the number. Then create the ad set again.';
const WHATSAPP_NO_ACCOUNT_ACTION=`Meta says no WhatsApp account is linked to the Facebook Page of this ad set (promoted_object.page_id). ${WHATSAPP_LINK_STEPS} Repeating the same request before that will be refused again.`;
const WHATSAPP_NOT_LINKED_ACTION='Meta says the WhatsApp number of this ad set is not linked to your account. promoted_object.whatsapp_phone_number is optional: when it is set, it must be the WhatsApp Business number linked to the Page in promoted_object.page_id, otherwise omit it. Check that number in the Page settings, then Linked accounts, then WhatsApp, and link it there if it is missing. Then create the ad set again. Repeating the same request unchanged will be refused again.';
/** Destination types that send people to WhatsApp, alone or with other messaging apps. */
export const whatsappDestination=(v:unknown):boolean=>typeof v==='string'&&v.toUpperCase().includes('WHATSAPP');
/** Meta refuses Instagram placements in a creative without an Instagram identity (100/1772103). */
export const INSTAGRAM_IDENTITY_SUBCODE=1772103;
const INSTAGRAM_IDENTITY_ACTION='Instagram placements need an Instagram identity in the creative: spec.instagram_user_id with the same Page as page_id. Without an Instagram account, get the Page-backed one with meta_create_page_backed_instagram_account (pageId of this creative), then create a new creative with its ID.';
const out=(data:unknown,isError=false)=>({...(isError?{isError:true}:{}),content:[{type:'text' as const,text:JSON.stringify(data,null,2)}]});
const act=(v:string)=>v.replace(/^act_/,'');
const obj=(v:unknown):Row=>v&&typeof v==='object'&&!Array.isArray(v)?v as Row:{};
const has=(v:unknown)=>v!==undefined&&v!==null;
function clean(v:Row):Row{return Object.fromEntries(Object.entries(v).filter(([,value])=>value!==undefined));}
const acknowledgedBy=(b:Row)=>has(b.id)||has(b.copied_adset_id)||has(b.copied_campaign_id)||has(b.copied_ad_id)||b.success===true;
/** Meta's rate limits (Marketing API): app 4, user 17, Page 32, API 613, business use case 80000-80014. */
const META_RATE_CODES=[4,17,32,613];
/** 613/1487225: the account's daily spending limit caps the ads it may create. A business block, not a wait. */
export const META_SPEND_LIMIT_SUBCODE=1487225;
export const META_SPEND_LIMIT_ACTION='Meta refused to create this ad: the account\'s daily spending limit caps how many ads it may create, and that cap is reached. Nothing was created. Raise the account spending limit in Ads Manager (Billing and payments), or wait until Meta allows new ads on this account, then retry this step; sent unchanged before then, it is refused again.';
/** Seconds until Meta takes calls again: the longest estimated_time_to_regain_access (minutes) in its usage headers, else 5 minutes; never under 60 s or over a day. */
export function metaRetrySeconds(headers?:Headers|null):number{
 const minutes:number[]=[];
 const scan=(v:unknown,depth:number):void=>{
  if(depth>4||!v||typeof v!=='object')return;
  for(const [k,x] of Object.entries(v)){const n=typeof x==='string'&&x.trim()?Number(x):x;if(k==='estimated_time_to_regain_access'&&typeof n==='number'&&Number.isFinite(n))minutes.push(n);else scan(x,depth+1);}
 };
 for(const name of ['x-business-use-case-usage','x-ad-account-usage']){try{scan(JSON.parse(headers?.get(name)??''),0);}catch{/* Absent or unreadable: the default wait applies. */}}
 return Math.min(86_400,Math.max(60,Math.ceil(minutes.length?Math.max(...minutes)*60:300)));
}
/**
 * Meta's rate limiter refuses a request before applying any of it: an HTTP 4xx carrying one of
 * its rate codes and no object ID created and changed nothing, and the same request can be sent
 * again later. The tool result says so, also in `_meta`, so a client can wait instead of
 * treating the write as uncertain. A 5xx, a lost reply or an acknowledged
 * object stays uncertain; 613/1487225 is a conclusive refusal, not a wait.
 */
export function metaRateLimited(status:number,body:unknown,headers?:Headers|null){
 const b=obj(body),e=obj(b.error),code=e.code,subcode=typeof e.error_subcode==='number'?e.error_subcode:undefined;
 if(status<400||status>=500||acknowledgedBy(b)||typeof code!=='number'||!((META_RATE_CODES.includes(code)&&!(code===613&&subcode===META_SPEND_LIMIT_SUBCODE))||(code>=80000&&code<=80014)))return undefined;
 const retryAt=new Date(Date.now()+metaRetrySeconds(headers)*1000).toISOString();
 return {isError:true as const,content:[{type:'text' as const,text:JSON.stringify({applied:false,outcome:'rate_limited',retryAt,code,...(subcode!==undefined?{subcode}:{}),httpStatus:status,
  error:`Meta refused this request for its rate limit (code ${code}${subcode!==undefined?`/${subcode}`:''}); nothing was created or changed. Send the same request again after ${retryAt}.`},null,2)}],
  _meta:{providerNotApplied:'rate_limited',providerRetryAt:retryAt}};
}
/** Meta appends ` <date>-<hash>` to the name of some creatives (asset feed,
 * Instant Experience, lead ads): the approved name stays the exact prefix. */
export function metaSuffixedName(requested:unknown,returned:unknown):boolean{
 return typeof requested==='string'&&typeof returned==='string'&&returned.startsWith(requested+' ')&&/^\d{4}-\d{2}-\d{2}-[0-9a-f]{32}$/.test(returned.slice(requested.length+1));
}
/** Instagram account IDs of a Page edge reply: a listing ({data:[{id}]}), one object, or empty. */
export function instagramAccountIds(reply:Row):string[]{
 const rows=Array.isArray(reply.data)?reply.data.map(obj):[reply];
 return rows.map(r=>String(r.id??'')).filter(v=>id.safeParse(v).success);
}
// Meta can silently replace collection media with the linked Instant Experience's
// hero. Preserve the successful write ID, but stop dependent ads on any mismatch.
function mediaDifferences(requested:unknown,returned:unknown,path=''):Row[]{
 if(!requested||typeof requested!=='object')return [];
 return Object.entries(requested).flatMap(([key,value])=>{
  const field=path?`${path}.${key}`:key,actual=(returned as Row|undefined)?.[key];
  if((['image_hash','video_id','photo_id'].includes(key)||(key==='hash'&&path.startsWith('asset_feed_spec.images.')))&&value!==actual)return [{field,requested:value,returned:actual??null}];
  return mediaDifferences(value,actual,field);
 });
}
/** Meta keeps an asset feed as a set: it may return its images and videos in
 * another order, normalizes link URLs, and re-hosts a placement-labelled video
 * under a new ID. Align the requested feed on the readback where the same media
 * (with the same labels) is present, so a check compares content, not order or
 * hosting. Missing or different media still differ. */
export function alignAssetFeed(requested:unknown,returned:unknown):{feed:Row,normalized:Row[]}{
 const want=obj(requested),got=obj(returned),feed:Row={...want},normalized:Row[]=[];
 const labels=(v:Row)=>JSON.stringify((Array.isArray(v.adlabels)?v.adlabels:[]).map((l:unknown)=>obj(l).name).sort());
 for(const [kind,key] of [['images','hash'],['videos','video_id']] as const){
  const asked=Array.isArray(want[kind])?(want[kind] as unknown[]).map(obj):undefined,back=Array.isArray(got[kind])?(got[kind] as unknown[]).map(obj):undefined;
  if(!asked||!back||asked.length!==back.length)continue;
  const used=new Set<number>(),aligned:Row[]=new Array(back.length),moved:Row[]=[];
  const fits=(i:number,item:Row,sameId:boolean)=>!used.has(i)&&labels(back[i])===labels(item)&&(sameId?back[i][key]===item[key]:typeof back[i][key]==='string'&&kind==='videos'&&labels(item)!=='[]');
  if(asked.every(item=>{
   let i=back.findIndex((_,j)=>fits(j,item,true));
   if(i<0)i=back.findIndex((_,j)=>fits(j,item,false));
   if(i<0)return false;
   used.add(i);aligned[i]={...item,[key]:back[i][key]};
   if(back[i][key]!==item[key])moved.push({field:`asset_feed_spec.${kind}.${i}.${key}`,requested:item[key],returned:back[i][key],note:'Meta re-hosted this placement-labelled video under a new ID.'});
   return true;
  })){feed[kind]=aligned;normalized.push(...moved);}
 }
 const urls=Array.isArray(want.link_urls)?(want.link_urls as unknown[]).map(obj):undefined,urlsBack=Array.isArray(got.link_urls)?(got.link_urls as unknown[]).map(obj):undefined;
 const same=(a:unknown,b:unknown)=>{try{return typeof a==='string'&&typeof b==='string'&&new URL(a).href===new URL(b).href;}catch{return false;}};
 if(urls&&urlsBack&&urls.length===urlsBack.length)feed.link_urls=urls.map((u,i)=>Object.fromEntries(Object.entries(u).map(([k,v])=>[k,/_url$/.test(k)&&same(v,urlsBack[i][k])?urlsBack[i][k]:v])));
 return {feed,normalized};
}
function safeJson(value:unknown,depth=0):void {
 if(depth>15)throw new Error('Specification is too deeply nested.');
 if(value&&typeof value==='object')for(const [k,v] of Object.entries(value)){
  if(['access_token','appsecret_proof','__proto__','constructor','prototype'].includes(k))throw new Error(`Forbidden specification key: ${k}`);
  safeJson(v,depth+1);
 }
}
const CAMPAIGN_DATES_NOTE='Meta takes a campaign\'s dates from its ad sets: give the same dates to each ad set (or change them later with meta_update_campaign_schedule). Dates sent on the campaign alone are not kept.';
const DAYPARTING_BUDGET='Delivery hours (day-parting) need a lifetime budget with an end date, on the ad set or on its campaign. Meta refuses them with a daily budget. Nothing was changed.';
function validateAdsetState(p:Row):void {
 if(p.start_time&&p.end_time&&Date.parse(p.end_time)<=Date.parse(p.start_time))throw new Error('end_time must be after start_time.');
 if(Number(p.lifetime_budget)>0&&!p.end_time)throw new Error('A lifetime budget requires end_time.');
 if(Array.isArray(p.adset_schedule)&&p.adset_schedule.length&&Number(p.daily_budget)>0)throw new Error(DAYPARTING_BUDGET);
 if(p.bid_strategy==='LOWEST_COST_WITHOUT_CAP'&&Number(p.bid_amount)>0)throw new Error('Automatic lowest-cost bidding cannot include a bid cap.');
 if(['COST_CAP','LOWEST_COST_WITH_BID_CAP'].includes(p.bid_strategy)&&!(Number(p.bid_amount)>0))throw new Error('This bidding strategy requires bidAmount.');
 if(p.bid_strategy==='LOWEST_COST_WITH_MIN_ROAS'&&!(Number(obj(p.bid_constraints).roas_average_floor)>0))throw new Error('Minimum ROAS bidding requires bid_constraints.roas_average_floor.');
}
export function buildAdsetPayload(a:Row,creating:boolean):Row {
 const config=adsetConfig.parse(a.configuration??{});safeJson(config);
 if(has(a.dailyBudget)&&has(a.lifetimeBudget))throw new Error('Choose dailyBudget OR lifetimeBudget, not both.');
 if([a.dailyBudget,a.lifetimeBudget,a.bidAmount,...SPEND_LIMITS.map(([k])=>a[k])].some(has)&&!a.currency)throw new Error('Supply the account currency for monetary amounts.');
 const p:Row={...config};
 if(p.adset_schedule){validateDayParting(p.adset_schedule);if(p.adset_schedule.length&&!p.pacing_type)p.pacing_type=['day_parting'];}
 for(const [from,to] of [['dailyBudget','daily_budget'],['lifetimeBudget','lifetime_budget'],['bidAmount','bid_amount'],...SPEND_LIMITS])if(has(a[from])){
  p[to]=toMinorUnits(Number(a[from]),String(a.currency));if(p[to]<1)throw new Error(`${from} rounds to zero in ${a.currency}.`);
 }
 if(creating){p.campaign_id=a.campaignId;p.name=a.name;p.status='PAUSED';
  for(const field of ['optimization_goal','billing_event','targeting'])if(!p[field])throw new Error(`${field} is required to create an ad set.`);
  if(whatsappDestination(p.destination_type)&&!obj(p.promoted_object).page_id)throw new Error('A WhatsApp destination needs promoted_object.page_id: the ID of the Facebook Page that has the WhatsApp Business number linked, for example promoted_object:{page_id:"<Page ID>"}.');
 }
 if(p.start_time&&p.end_time&&Date.parse(p.end_time)<=Date.parse(p.start_time))throw new Error('end_time must be after start_time.');
 if(creating&&p.lifetime_budget&&!p.end_time)throw new Error('A lifetime budget requires end_time.');
 if(Array.isArray(p.adset_schedule)&&p.adset_schedule.length&&p.daily_budget)throw new Error(DAYPARTING_BUDGET);
 const targeting=obj(p.targeting);
 validateOmnichannel(p.promoted_object);
 validateRegionalRegulation(p);
 const retired=retiredMetaPlacements(targeting,'targeting');
 if(retired.length)throw new Error(retiredPlacementMessage(retired));
 if(obj(p.promoted_object).custom_conversion_id&&obj(p.promoted_object).pixel_id)throw new Error('For a custom conversion use custom_conversion_id without pixel_id. Meta resolves the pixel through the conversion.');
 if(p.targeting){
  for(const key of ['age_min','age_max'])if(has(targeting[key])&&(!Number.isInteger(targeting[key])||Number(targeting[key])<13||Number(targeting[key])>65))throw new Error(`${key} must be an integer from 13 to 65 (65 means 65+).`);
  if(targeting.locales&&(!Array.isArray(targeting.locales)||targeting.locales.some((v:unknown)=>!Number.isInteger(v)||Number(v)<=0)))throw new Error('Use native numeric locale IDs.');
  const geo=obj(targeting.geo_locations);
  if(geo.countries&&(!Array.isArray(geo.countries)||!geo.countries.length||geo.countries.some((v:unknown)=>typeof v!=='string'||!/^([A-Z]{2})$/.test(v))))throw new Error('countries must contain explicit two-letter uppercase country codes.');
  if(!Object.entries(geo).some(([key,v])=>key!=='location_types'&&Array.isArray(v)&&v.length))throw new Error('Specify nonempty geo_locations explicitly.');
  if(obj(targeting.exclusions).custom_audiences)throw new Error('Use targeting.excluded_custom_audiences for audience exclusions; exclusions.custom_audiences is not supported by Meta.');
  const excluded=new Set((targeting.excluded_custom_audiences??[]).map((v:Row)=>v.id));
  if((targeting.custom_audiences??[]).some((v:Row)=>excluded.has(v.id)))throw new Error('The same custom audience cannot be included and excluded.');
 }
 if(targeting.age_min&&targeting.age_max&&Number(targeting.age_min)>Number(targeting.age_max))throw new Error('Targeting age_min exceeds age_max.');
 if(targeting.exclusions&&(obj(targeting.exclusions).interests||obj(targeting.exclusions).behaviors||obj(targeting.exclusions).demographics))throw new Error('Meta no longer supports detailed-targeting exclusions. Use supported audience or geographic exclusions.');
 if(creating&&!Object.keys(obj(targeting.geo_locations)).length)throw new Error('Specify geo_locations explicitly; no country is assumed.');
 if(p.bid_strategy==='LOWEST_COST_WITHOUT_CAP'&&p.bid_amount)throw new Error('Automatic lowest-cost bidding cannot include a bid cap.');
 if(creating&&['COST_CAP','LOWEST_COST_WITH_BID_CAP'].includes(p.bid_strategy)&&!p.bid_amount)throw new Error('This bidding strategy requires bidAmount.');
 if(creating&&p.bid_strategy==='LOWEST_COST_WITH_MIN_ROAS'&&!obj(p.bid_constraints).roas_average_floor)throw new Error('Minimum ROAS bidding requires bid_constraints.roas_average_floor.');
 if(creating)validateAdsetState(p);
 if(!creating&&!Object.keys(p).length)throw new Error('No ad set change was supplied.');
 return p;
}

/** One detailed targeting option as an ad set takes it: {id,name} under targeting.flexible_spec[].<targetingField>. */
export function targetingRow(x:Row,field?:string):Row{
 const bound=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:undefined;
 return clean({id:has(x.id)?String(x.id):undefined,name:typeof x.name==='string'?x.name:undefined,targetingField:typeof x.type==='string'&&x.type?x.type:field,
  path:Array.isArray(x.path)?x.path:undefined,audienceSizeLowerBound:bound(x.audience_size_lower_bound),audienceSizeUpperBound:bound(x.audience_size_upper_bound),audienceSize:bound(x.audience_size),
  description:typeof x.description==='string'&&x.description?x.description:undefined,topic:typeof x.topic==='string'?x.topic:undefined,valid:typeof x.valid==='boolean'?x.valid:undefined});
}
/** Ad set fields read to recreate an ad set when Meta refuses its native copy;
 * the spending limits are read only where this Graph version exposes them. */
const ADSET_SOURCE_FIELDS='id,account_id,name,campaign_id,optimization_goal,billing_event,targeting,promoted_object,destination_type,bid_strategy,bid_amount,bid_constraints,daily_budget,lifetime_budget,start_time,end_time,attribution_spec,dsa_beneficiary,dsa_payor,is_dynamic_creative,pacing_type,adset_schedule,frequency_control_specs,optimization_sub_event';
const ADSET_SPEND_LIMIT_FIELDS='daily_min_spend_target,daily_spend_cap,lifetime_min_spend_target,lifetime_spend_cap';
const ADSET_REGIONAL_FIELDS='regional_regulated_categories,regional_regulation_identities';
/** Targeting keys Meta returns but refuses on creation (100/1870197 for targeting_optimization). */
export const REFUSED_TARGETING_KEYS=['targeting_optimization'];
/** A paused ad set with the source's native settings, for the target campaign. */
export function adsetRecreation(source:Row,o:{campaignId?:string,startTime?:string,endTime?:string,keepName?:boolean},now=Date.now()):Row{
 const {targeting}=withoutRetiredPositions(obj(source.targeting));for(const key of REFUSED_TARGETING_KEYS)delete targeting[key];
 const positive=(v:unknown)=>Number(v)>0?v:undefined,future=(v:unknown)=>typeof v==='string'&&Date.parse(v)>now?v:undefined;
 const list=(v:unknown)=>Array.isArray(v)&&v.length?v:undefined;
 return clean({name:o.keepName?source.name:`${source.name} - Copy`,campaign_id:o.campaignId??source.campaign_id,status:'PAUSED',
  optimization_goal:source.optimization_goal,billing_event:source.billing_event,targeting,promoted_object:source.promoted_object,destination_type:source.destination_type,
  bid_strategy:source.bid_strategy,bid_amount:positive(source.bid_amount),bid_constraints:source.bid_constraints,
  daily_budget:positive(source.daily_budget),lifetime_budget:positive(source.lifetime_budget),
  start_time:o.startTime??future(source.start_time),end_time:o.endTime??future(source.end_time),
  attribution_spec:list(source.attribution_spec),dsa_beneficiary:source.dsa_beneficiary,dsa_payor:source.dsa_payor,
  regional_regulated_categories:list(source.regional_regulated_categories),regional_regulation_identities:list(source.regional_regulated_categories)?source.regional_regulation_identities:undefined,
  is_dynamic_creative:source.is_dynamic_creative===true?true:undefined,pacing_type:list(source.pacing_type),adset_schedule:list(source.adset_schedule),
  frequency_control_specs:list(source.frequency_control_specs),optimization_sub_event:source.optimization_sub_event&&source.optimization_sub_event!=='NONE'?source.optimization_sub_event:undefined,
  daily_min_spend_target:positive(source.daily_min_spend_target),daily_spend_cap:positive(source.daily_spend_cap),
  lifetime_min_spend_target:positive(source.lifetime_min_spend_target),lifetime_spend_cap:positive(source.lifetime_spend_cap)});
}

/** One account-bound native mutation per call. Never accepts arbitrary Graph paths. */
const IMAGE_JOIN_MS=400,IMAGE_JOIN_MAX=20;
type JoinedImage={base64:string,name:string,resolve:(r:Row)=>void,reject:(e:unknown)=>void};
const imageJoins=new Map<string,{items:JoinedImage[],send:(items:JoinedImage[])=>Promise<void>}>();
function imageType(base64:string){return base64.startsWith('iVBOR')?['image/png','png']:base64.startsWith('/9j/')?['image/jpeg','jpg']:base64.startsWith('R0lGOD')?['image/gif','gif']:base64.startsWith('UklGR')?['image/webp','webp']:['application/octet-stream','bin'];}
function flushImages(key:string,queue:{items:JoinedImage[],send:(items:JoinedImage[])=>Promise<void>}){
 if(imageJoins.get(key)!==queue)return;
 imageJoins.delete(key);
 queue.send(queue.items).catch(e=>queue.items.forEach(i=>i.reject(e)));
}
export function joinImageUpload(key:string,base64:string,send:(items:JoinedImage[])=>Promise<void>):Promise<Row>{
 return new Promise((resolve,reject)=>{
  let queue=imageJoins.get(key);
  if(!queue){const created={items:[] as JoinedImage[],send};queue=created;imageJoins.set(key,created);setTimeout(()=>flushImages(key,created),IMAGE_JOIN_MS);}
  queue.items.push({base64,name:`image_${crypto.randomUUID().replace(/-/g,'')}.${imageType(base64)[1]}`,resolve,reject});
  if(queue.items.length>=IMAGE_JOIN_MAX)flushImages(key,queue);
 });
}
export function registerMetaExtendedWrites(c:Collector,config:Record<string,string>,readOnly=false):void {
 const base=`https://graph.facebook.com/${config.apiVersion||'v26.0'}`;
 async function graph(path:string,method:'GET'|'POST'|'DELETE',data:Row={},file?:{base64:string,name:string,type?:string,field?:string}|{base64:string,name:string,type?:string,field?:string}[],token=config.accessToken):Promise<Row>{
  const headers={authorization:`Bearer ${token}`};
  const query=new URLSearchParams();for(const [k,v] of Object.entries(clean(data)))query.set(k,typeof v==='object'?JSON.stringify(v):String(v));
  let upload:FormData|undefined;
  if(file){upload=new FormData();for(const [k,v] of query)upload.set(k,v);for(const f of Array.isArray(file)?file:[file])upload.append(f.field??'source',new Blob([Uint8Array.from(atob(f.base64),ch=>ch.charCodeAt(0))],{type:f.type??'video/mp4'}),f.name);}
  let response:Response;
  try{response=await fetch(`${base}/${path}${method!=='POST'?'?'+query:''}`,{method,headers:method!=='POST'||file?headers:{...headers,'content-type':'application/x-www-form-urlencoded'},...(method==='POST'?{body:upload??query}:{}),signal:AbortSignal.timeout(45000),redirect:"error"});}
  catch{throw Object.assign(new Error(method!=='GET'?'Meta did not confirm the mutation. Check the account before retrying; a duplicate may otherwise be created.':'Meta could not be reached.'),{outcome:method!=='GET'?'unknown':'not_applied'});}
  let dataOut:Row;try{const parsed:unknown=await readBoundedJson(response);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('Invalid Graph response');dataOut=parsed as Row;}catch{throw Object.assign(new Error('Meta returned an unreadable response. Check the object before retrying.'),{httpStatus:response.status,outcome:method!=='GET'?'unknown':'not_applied'});}
  if(!response.ok||dataOut.error){
   const e=obj(dataOut.error),code=typeof e.code==='number'?e.code:undefined,subcode=typeof e.error_subcode==='number'?e.error_subcode:undefined;
   // Keep native trace evidence, but never infer that a server failure or an
   // ambiguous/mixed receipt proves a mutation was rejected before application.
   const clientRejection=response.status>=400&&response.status<500&&e.is_transient!==true;
   const acknowledged=acknowledgedBy(dataOut);
   const checkpointRejected=method!=='GET'&&(clientRejection||response.status===200&&e.is_transient!==true)&&!acknowledged&&code===31&&subcode===3858385;
   // A rate refusal is waited on, never recreated through a fallback; the spending-limit cap
   // refuses the ad itself, whatever is_transient says.
   const rateLimited=metaRateLimited(response.status,dataOut,response.headers);
   const spendLimited=method!=='GET'&&response.status>=400&&response.status<500&&!acknowledged&&code===613&&subcode===META_SPEND_LIMIT_SUBCODE;
   const native=String(e.error_user_msg||e.message||`Meta HTTP ${response.status}`);
   const trace=typeof e.fbtrace_id==='string'&&![config.accessToken,token].some(secret=>secret&&e.fbtrace_id.includes(secret))&&/^[A-Za-z0-9_-]{1,200}$/.test(e.fbtrace_id)?e.fbtrace_id:undefined;
   throw Object.assign(new Error((spendLimited?`${META_SPEND_LIMIT_ACTION} Meta: ${native}`:native).replaceAll(config.accessToken,'[redacted]').replaceAll(token,'[redacted]').slice(0,700)),{
    code,subcode,httpStatus:response.status,fbtrace_id:trace,checkpointRejected,
    postRejected:method!=='GET'&&(clientRejection||spendLimited||checkpointRejected)&&!acknowledged&&!rateLimited,
    creativeRequirementRejected:method!=='GET'&&clientRejection&&!acknowledged&&subcode===CREATIVE_DESTINATION_SUBCODE,
    outcome:method==='GET'||(clientRejection||spendLimited)&&!acknowledged?'not_applied':'unknown',
    ...(rateLimited?{rateLimited}:{}),
   });
  }
  return dataOut;
 }
 async function owned(nodeId:string,account:string,fields='id,account_id'):Promise<Row>{
  const value=await graph(nodeId,'GET',{fields});
  if(String(value.account_id)!==act(account))throw new Error('The target does not belong to the selected ad account. Nothing was changed.');
  return value;
 }
 async function account(account:string,includeBusiness=false){return graph(`act_${act(account)}`,'GET',{fields:includeBusiness?'id,currency,business{id}':'id,currency'});}
 /** A Page token for Page-owned objects (lead forms, Instant Experiences). It
  * is used for that one request and never returned. */
 async function pageToken(pageId:string):Promise<string>{
  const page=await graph(pageId,'GET',{fields:'id,access_token'});
  if(String(page.id)!==pageId||typeof page.access_token!=='string'||!page.access_token)throw new Error('Meta did not return a Page token for this Page: the connected user needs a task on it (ADVERTISE) and pages_show_list. Nothing was created.');
  return page.access_token;
 }
 /** The video an Instant Experience shows first, read with its Page's token. */
 async function canvasVideo(canvasId:string,pageId:string):Promise<string|undefined>{
  const token=await pageToken(pageId);
  const doc=await graph(canvasId,'GET',{fields:'id,owner,body_elements'},undefined,token);
  if(String(obj(doc.owner).id??'')!==pageId)return undefined;
  for(const e of (Array.isArray(doc.body_elements)?doc.body_elements:[]).slice(0,3)){
   const el=await graph(String(obj(e).id),'GET',{fields:'id,element_type'},undefined,token);
   if(el.element_type!=='VIDEO')continue;
   const v=await graph(String(obj(e).id),'GET',{fields:'id,video{id}'},undefined,token);
   return typeof obj(v.video).id==='string'?String(obj(v.video).id):undefined;
  }
  return undefined;
 }
 /** The Page must be one the selected ad account can advertise for. */
 async function promotable(pageId:string,adAccountId:string):Promise<void>{
  let after:string|undefined;
  for(let n=0;n<5;n++){
   const list=await graph(`act_${act(adAccountId)}/promote_pages`,'GET',clean({fields:'id',limit:100,after}));
   if(Array.isArray(list.data)&&list.data.some((p:Row)=>String(p.id)===pageId))return;
   const next=obj(obj(list.paging).cursors).after;if(!obj(list.paging).next||typeof next!=='string'||next===after)break;after=next;
  }
  // A new ad account lists no Page there until it has run one, and Meta's Business settings no longer connect a Page to
  // an ad account: a Page owned by the account's own Business is its Page.
  const [acc,page]=await Promise.all([account(adAccountId,true),graph(pageId,'GET',{fields:'id,business{id}'}).catch(()=>({} as Row))]);
  const business=obj(acc.business).id;
  if(business&&String(obj(page.business).id??'')===String(business))return;
  throw new Error('This Page is not promotable by the selected ad account, nor owned by its Business. Nothing was created.');
 }
 async function catalog(catalogId:string,adAccountId:string){
  const [a,p]=await Promise.all([account(adAccountId,true),graph(catalogId,'GET',{fields:'id,business{id}'})]);
  if(!a.business?.id||String(a.business.id)!==String(p.business?.id))throw new Error('Catalog writes require a catalog owned by the same Business as this selected ad account. Shared catalogs are not writable through this tool.');
 }
 if(readOnly){
  const read=(n:string,d:string,shape:ToolShape,fn:(a:Row)=>Promise<unknown>)=>{const schema=z.object({adAccountId:accountId,...shape}).strict();c.tool(n,d,schema.shape,async raw=>{try{return out(await fn(schema.parse(raw)));}catch(e){return out({error:(e as Error).message},true);}});};
  read('meta_get_entity_configuration','Read a specific entity in its ad account for reconciliation. Read-only; never creates, changes or retries the entity. Missing or normalized fields must be inspected before claiming an exact match.',{
   entityId:id.describe('Exact entity ID saved in the acknowledged creation receipt.'),
   fields:z.array(z.enum(['name','status','objective','daily_budget','lifetime_budget','special_ad_categories','special_ad_category_country','bid_strategy','campaign_id','optimization_goal','billing_event','targeting','promoted_object','bid_amount','bid_constraints','start_time','end_time','attribution_spec','destination_type','is_dynamic_creative','dsa_beneficiary','dsa_payor','regional_regulated_categories','regional_regulation_identities','adset_id','creative','tracking_specs','conversion_domain','object_story_spec','asset_feed_spec','object_story_id','instagram_actor_id','instagram_user_id','url_tags','degrees_of_freedom_spec','is_adset_budget_sharing_enabled','spend_cap','daily_min_spend_target','daily_spend_cap','lifetime_min_spend_target','lifetime_spend_cap','applink_treatment','omnichannel_link_spec','object_id','source_instagram_media_id','facebook_branded_content','instagram_branded_content','branded_content'])).min(1).max(40).describe('Exact fields to re-read from the reviewed native creation payload. IDs and account ownership are always checked.'),
  },async a=>({entity:await owned(a.entityId,a.adAccountId,['id','account_id',...a.fields].join(','))}));
  read('meta_get_uploaded_video','Check video processing and membership in the selected account library. If the first page misses the ID, use the video title to narrow the account-scoped lookup. A direct video read alone never proves membership or readiness. Bounded pagination; not_found is not success.',{videoId:id.describe('Exact uploaded video ID returned by Meta in this account.')},async a=>{
   let after:string|undefined,title:string|undefined;
   for(let page=0;page<6;page++){
    const result=await graph(`act_${act(a.adAccountId)}/advideos`,'GET',clean({fields:'id,status,picture',limit:100,after,title}));
    const video=Array.isArray(result.data)?result.data.find((v:Row)=>String(v.id)===a.videoId):undefined;
    if(video)return {videoId:a.videoId,state:video.status?.video_status??'unknown',ready:video.status?.video_status==='ready',thumbnailUrl:typeof video.picture==='string'?video.picture:undefined};
    if(page===0){
     try{const node=await graph(a.videoId,'GET',{fields:'id,title'});if(String(node.id)===a.videoId&&typeof node.title==='string'&&node.title.trim()){title=node.title;after=undefined;continue;}}catch{/* Keep the account-scoped lookup; metadata failure is not readiness. */}
    }
    const next=result.paging?.cursors?.after;if(!result.paging?.next||!next||next===after)break;after=next;
   }
   return {videoId:a.videoId,state:'not_found_in_recent_library',ready:false};
  });
  // Optional reads: a field this Graph version lacks must not break the ad set read.
  async function optional(path:string,attempts:string[],extra:Row={}):Promise<Row|undefined>{
   for(const fields of attempts){try{return await graph(path,'GET',{...extra,fields});}catch{/* try the next, shorter field list */}}
   return undefined;
  }
  /** What a creative must carry to run in this ad set, read from the ad set and
   * its own ads. Web and app ad sets need applink_treatment (Meta 2446455). */
  async function destinationRequirements(adset:Row):Promise<Row|undefined>{
   const omni=obj(obj(adset.promoted_object).omnichannel_object),apps=Array.isArray(omni.app)?omni.app.filter((a:unknown)=>obj(a).application_id):[];
   const extra=await optional(String(adset.campaign_id),['id,smart_promotion_type,advantage_state_info','id,smart_promotion_type']);
   const shopping=extra?extra.smart_promotion_type==='AUTOMATED_SHOPPING_ADS'||/SHOPPING|SALES/.test(String(obj(extra.advantage_state_info).advantage_state??'')):undefined;
   const page=await optional(`${adset.id}/ads`,['id,name,effective_status,tracking_specs,creative{id,applink_treatment,object_story_spec,omnichannel_link_spec}','id,name,effective_status,tracking_specs,creative{id,applink_treatment,object_story_spec}','id,name,effective_status,creative{id,applink_treatment,object_story_spec}'],{limit:25});
   const ads=(Array.isArray(page?.data)?page!.data:[]).map((ad:Row)=>({adId:String(ad.id),effectiveStatus:ad.effective_status,creativeId:obj(ad.creative).id?String(obj(ad.creative).id):undefined,
    applinkTreatment:typeof obj(ad.creative).applink_treatment==='string'?obj(ad.creative).applink_treatment:undefined,
    omnichannelLinkSpec:obj(ad.creative).omnichannel_link_spec&&typeof obj(ad.creative).omnichannel_link_spec==='object'?obj(ad.creative).omnichannel_link_spec:undefined,link:creativeLink(obj(ad.creative)),
    trackingSpecs:Array.isArray(ad.tracking_specs)?ad.tracking_specs:undefined}));
   const withValue=ads.filter((a:Row)=>APPLINK_TREATMENTS.includes(a.applinkTreatment));
   if(!apps.length&&!withValue.length)return undefined;
   // Prefer delivering ads, then the most frequent value among the ad set's own ads.
   const pool=withValue.some((a:Row)=>a.effectiveStatus==='ACTIVE')?withValue.filter((a:Row)=>a.effectiveStatus==='ACTIVE'):withValue;
   const counts=new Map<string,number>();for(const a of pool)counts.set(a.applinkTreatment,(counts.get(a.applinkTreatment)??0)+1);
   const value=[...counts.entries()].sort((x,y)=>y[1]-x[1])[0]?.[0];
   const reference=pool.find((a:Row)=>a.applinkTreatment===value);
   const linked=pool.find((a:Row)=>a.omnichannelLinkSpec);
   const ids=omnichannelIds(adset.promoted_object);
   // Reference tracking must count both the pixel and the app; otherwise use the documented specs.
   const covers=(specs:Row[])=>specs.some(t=>Array.isArray(t.fb_pixel)&&t.fb_pixel.length)&&specs.some(t=>Array.isArray(t.application)&&t.application.length);
   const tracked=(ads.some((a:Row)=>a.effectiveStatus==='ACTIVE'&&a.trackingSpecs&&covers(a.trackingSpecs))?ads.filter((a:Row)=>a.effectiveStatus==='ACTIVE'):ads).find((a:Row)=>a.trackingSpecs&&covers(a.trackingSpecs));
   const trackingSpecs=tracked?{value:tracked.trackingSpecs,source:'reference_ad',adId:tracked.adId}:ids.pixelIds.length&&ids.applicationIds.length?{value:webAndAppTrackingSpecs(ids.pixelIds,ids.applicationIds),source:'promoted_object'}:undefined;
   return {crossChannel:apps.length>0,applicationIds:apps.map((a:Row)=>String(a.application_id)),pixelIds:ids.pixelIds,advantageShopping:shopping??'unknown',
    ...(trackingSpecs?{trackingSpecs}:{}),
    applinkTreatment:value&&reference?{value,source:'reference_ad',adId:reference.adId,creativeId:reference.creativeId}:{value:'deeplink_with_web_fallback',source:'default',note:'No ad in this ad set exposes applink_treatment. deeplink_with_web_fallback opens the app when it is installed and a deep link exists, otherwise the creative website link.'},
    ...(linked?{omnichannelLinkSpec:{value:linked.omnichannelLinkSpec,adId:linked.adId,creativeId:linked.creativeId,link:linked.link}}:{}),
    referenceAds:ads.slice(0,10),
    note:'Every new creative used in this ad set must carry spec.applink_treatment'+(shopping===true?' (automatic is not supported by Advantage+ shopping campaigns)':'')+'. Copy omnichannel_link_spec only for the same website link, with web.url equal to the creative link. Give each ad trackingSpecs counting the pixel and the app (trackingSpecs).'};
  }
  read('meta_get_adset_configuration','Read an existing ad set, its parent campaign budget/objective and account currency before preparing an edit or adding ads. For a web and app (cross-channel) ad set, creativeRequirements gives the applink_treatment (and omnichannel_link_spec) used by its own ads. Returns native settings; no mutation.',{adSetId:id},async a=>{
   const adset=await owned(a.adSetId,a.adAccountId,'id,name,account_id,campaign_id,status,targeting,promoted_object,optimization_goal,billing_event,bid_strategy,bid_amount,bid_constraints,daily_budget,lifetime_budget,start_time,end_time,pacing_type,adset_schedule,attribution_spec,destination_type,is_dynamic_creative,dsa_beneficiary,dsa_payor');
   const [info,campaign]=await Promise.all([account(a.adAccountId),owned(adset.campaign_id,a.adAccountId,'id,name,account_id,objective,status,daily_budget,lifetime_budget,special_ad_categories')]);
   const creativeRequirements=await destinationRequirements(adset);
   return {account:info,campaign,adset,budgetLevel:Number(campaign.daily_budget)>0||Number(campaign.lifetime_budget)>0?'campaign':'adset',
    ...(creativeRequirements?{creativeRequirements}:{}),
    note:'Native money fields are minor units. Targeting updates replace the complete spec. Duplicate an existing ad set to preserve complex settings.'};
  });
  read('meta_get_promotable_apps','List the apps this ad account can advertise, with their store URLs, to set up a website and app (cross-channel) ad set: promoted_object.omnichannel_object.app[] takes application_id and object_store_urls. Read-only.',{},async a=>{
   const page=await optional(`act_${act(a.adAccountId)}/advertisable_applications`,['id,name,object_store_urls','id,name'],{limit:50});
   const apps=(Array.isArray(page?.data)?page!.data:[]).map((app:Row)=>({applicationId:String(app.id),name:typeof app.name==='string'?app.name:undefined,
    objectStoreUrls:[...new Set(Object.values(obj(app.object_store_urls)).filter((u):u is string=>typeof u==='string'&&/^https?:\/\//.test(u)))]}));
   return {apps,...(page?{}:{note:'Meta did not return the advertisable apps of this account. Check that the app is linked to the ad account in Business settings.'})};
  });
  // Page-owned objects are read with a Page token resolved here and never returned.
  async function pageRead(path:string,attempts:string[],pageId:string,adAccountId:string,extra:Row={}):Promise<Row>{
   await promotable(pageId,adAccountId);const token=await pageToken(pageId);
   let last:unknown;for(const fields of attempts){try{return await graph(path,'GET',{...extra,fields},undefined,token);}catch(e){last=e;}}
   throw last;
  }
  const pageList=(r:Row,key:string)=>({[key]:Array.isArray(r.data)?r.data:[],...(obj(r.paging).next&&typeof obj(obj(r.paging).cursors).after==='string'?{nextCursor:obj(obj(r.paging).cursors).after}:{})});
  const ownPage=(node:Row,pageId:string,label:string)=>{if(String(obj(node.owner).id||obj(node.page).id||node.page_id||'')!==pageId)throw new Error(`This ${label} does not belong to that Page.`);return node;};
  const readPage={pageId:id.describe('Numeric ID of a Facebook Page the selected ad account promotes.'),limit:z.number().int().min(1).max(100).optional(),cursor:z.string().max(500).optional()};
  // What each element holds, by its type: enough to build the same experience again (an element belongs to one
  // experience only, 2131015), for instance one pointing to the app (store_url) for an app ad (100/1815421).
  const ELEMENT_FIELDS:Record<string,string>={PHOTO:'photo{id},style,action',VIDEO:'video{id},style',BUTTON:'rich_text,action,button_style',TEXT:'rich_text,text_alignment',
   FOOTER:'child_elements',HEADER:'child_elements',CAROUSEL:'child_elements',PRODUCT_SET:'product_set_id,item_headline,item_description,max_products,retailer_item_ids,show_in_feed',ELEMENT_GROUP:'elements'};
  async function elementDetail(elementId:string,pageId:string,adAccountId:string,depth=0):Promise<Row>{
   const base=await pageRead(elementId,['id,name,element_type'],pageId,adAccountId);
   const more=ELEMENT_FIELDS[String(base.element_type)];
   const node=more?await pageRead(elementId,[`id,name,element_type,${more}`,'id,name,element_type'],pageId,adAccountId):base;
   // One level of children (a footer's button, a group's product set), bounded.
   const kids=[...(Array.isArray(node.child_elements)?node.child_elements:[]),...(Array.isArray(obj(node.elements).data)?obj(node.elements).data as unknown[]:Array.isArray(node.elements)?node.elements:[])]
    .map(k=>String(obj(k).id??k)).filter(k=>/^\d+$/.test(k)).slice(0,10);
   return {...node,...(depth<1&&kids.length?{children:await Promise.all(kids.map(k=>elementDetail(k,pageId,adAccountId,depth+1)))}:{})};
  }
  read('meta_get_instant_experiences','List the Instant Experiences (canvases) of a Page the selected ad account promotes, or read one with its elements and canvas_link. details:true also reads what each element holds (photo, video, button link, product set) and the app store URL the experience points to, to build it again. Read-only; the Page token is never returned.',{...readPage,canvasId:id.optional().describe('One Instant Experience of this Page.'),details:z.boolean().optional().describe('With canvasId: read each element (at most 30) and its children.')},async a=>{
   if(a.canvasId&&a.details){
    const x=ownPage(await pageRead(a.canvasId,['id,name,is_published,is_hidden,canvas_link,store_url,update_time,owner,body_elements','id,name,is_published,canvas_link,owner,body_elements'],a.pageId,a.adAccountId),a.pageId,'Instant Experience');
    const ids=(Array.isArray(x.body_elements)?x.body_elements:[]).map((e:Row)=>String(e.id)).filter((k:string)=>/^\d+$/.test(k)).slice(0,30);
    return {experience:{...x,body_elements:await Promise.all(ids.map((k:string)=>elementDetail(k,a.pageId,a.adAccountId)))}};
   }
   if(a.canvasId)return {experience:ownPage(await pageRead(a.canvasId,['id,name,is_published,is_hidden,canvas_link,update_time,owner,body_elements','id,name,is_published,canvas_link,owner'],a.pageId,a.adAccountId),a.pageId,'Instant Experience')};
   return pageList(await pageRead(`${a.pageId}/canvases`,['id,name,is_published,canvas_link,update_time','id,name,is_published,canvas_link'],a.pageId,a.adAccountId,clean({limit:a.limit??25,after:a.cursor})),'experiences');
  });
  // Form configuration only: no leads edge or lead field is ever requested.
  read('meta_get_lead_forms','List the instant forms (lead forms) of a Page the selected ad account promotes, or read one form configuration (questions, privacy policy, thank-you page). Leads are never read. Read-only; the Page token is never returned.',{...readPage,formId:id.optional().describe('One instant form of this Page.')},async a=>{
   if(a.formId)return {form:ownPage(await pageRead(a.formId,['id,name,status,locale,created_time,questions,privacy_policy_url,follow_up_action_url,thank_you_page,context_card,is_optimized_for_quality,block_display_for_non_targeted_viewer,page','id,name,status,locale,created_time,questions,page'],a.pageId,a.adAccountId),a.pageId,'form')};
   return pageList(await pageRead(`${a.pageId}/leadgen_forms`,['id,name,status,locale,created_time'],a.pageId,a.adAccountId,clean({limit:a.limit??25,after:a.cursor})),'forms');
  });
  read('meta_get_catalog_batch_status','Read the completion and per-item errors for a catalog batch handle. Acceptance of a batch is not proof that every product succeeded.',{catalogId:id,handle:z.string().min(1).max(1000)},async a=>{await catalog(a.catalogId,a.adAccountId);return graph(`${a.catalogId}/check_batch_request_status`,'GET',{handle:a.handle,load_ids_of_invalid_requests:true});});
  // Targeting search: the keys Meta gives places (geo_locations) and languages (locales), never built locally.
  read('meta_search_locations','Find Meta targeting keys: places with type adgeolocation (countries, regions, cities, zips, for geo_locations) or languages with type adlocale (keys for locales). Up to 50 searches in one call, each answered with Meta\'s own rows (key, name, type, country_code, region...). Read-only.',{
   type:z.enum(['adgeolocation','adlocale']).describe('adgeolocation for places, adlocale for languages.'),
   queries:z.array(z.string().trim().min(1).max(100)).min(1).max(50).describe('Names or codes to search (Paris, Île-de-France, 75011, French), one Graph search each.'),
   locationTypes:z.array(z.enum(['country','region','city','zip'])).min(1).max(4).optional().describe('adgeolocation only: the kinds of place returned.'),
   countryCode:z.string().regex(/^[A-Z]{2}$/).optional().describe('adgeolocation only: ISO country the places are searched in.'),
   limit:z.number().int().min(1).max(100).optional().describe('Rows per search, 25 by default.'),
  },async a=>{
   if(a.type==='adlocale'&&(a.locationTypes||a.countryCode))throw new Error('locationTypes and countryCode apply to adgeolocation only.');
   await account(a.adAccountId);
   const queries=a.queries as string[],results:Row[]=new Array(queries.length);let next=0;
   // Five searches at a time: one call stays bounded however many places it carries.
   await Promise.all(Array.from({length:Math.min(5,queries.length)},async()=>{
    for(let i=next++;i<queries.length;i=next++){
     try{const r=await graph('search','GET',clean({type:a.type,q:queries[i],location_types:a.locationTypes,country_code:a.countryCode,limit:a.limit??25}));results[i]={query:queries[i],data:Array.isArray(r.data)?r.data:[]};}
     catch(e){results[i]={query:queries[i],error:(e as Error).message.slice(0,300)};}
    }
   }));
   return {type:a.type,results};
  });
  // Detailed targeting: interest, behaviour and demographic IDs as Meta names them, for targeting.flexible_spec.
  read('meta_search_targeting','Find Meta detailed targeting IDs for targeting.flexible_spec: interests by name (mode interests, Graph search type=adinterest), interests, behaviours and demographics by name (mode detailed, the ad account targeting search), every option of one category (mode browse: behaviors, demographics, life_events, industries, income, family_statuses, interests), suggestions next to known interests (mode suggestions), or whether interest IDs still exist (mode validate). Each row gives id, name, targetingField (the flexible_spec key it goes under), path, audience size bounds and description. Use only IDs returned here; Meta retires options over time. Read-only.',{
   mode:z.enum(['interests','detailed','browse','suggestions','validate']).describe('interests and detailed search queries; browse lists a category; suggestions and validate take interests.'),
   queries:z.array(z.string().trim().min(1).max(100)).min(1).max(25).optional().describe('interests and detailed: names to search (running shoes, frequent travelers, parents), one search each.'),
   category:z.enum(['behaviors','demographics','life_events','industries','income','family_statuses','interests']).optional().describe('browse only: the targeting category to list.'),
   interests:z.array(z.string().trim().min(1).max(100)).min(1).max(50).optional().describe('suggestions: interest names; validate: interest IDs (digits) or names.'),
   locale:z.string().regex(/^[a-z]{2}_[A-Z]{2}$/).optional().describe('Language of the names returned, as fr_FR or en_US.'),
   limit:z.number().int().min(1).max(100).optional().describe('Rows per search, 25 by default.'),
  },async a=>{
   const searched=a.mode==='interests'||a.mode==='detailed',listed=a.mode==='suggestions'||a.mode==='validate';
   if(searched!==Boolean(a.queries))throw new Error('queries is required for modes interests and detailed, and only used there.');
   if((a.mode==='browse')!==Boolean(a.category))throw new Error('category is required for mode browse, and only used there.');
   if(listed!==Boolean(a.interests))throw new Error('interests is required for modes suggestions and validate, and only used there.');
   await account(a.adAccountId);
   const limit=a.limit??25,rows=(r:Row,field?:string)=>(Array.isArray(r.data)?r.data:[]).map((x:Row)=>targetingRow(x,field));
   if(a.mode==='browse')return {mode:a.mode,category:a.category,data:rows(await graph('search','GET',clean({type:'adTargetingCategory',class:a.category,locale:a.locale,limit:500})),a.category==='demographics'?undefined:a.category)};
   if(listed){
    const items=a.interests as string[],ids=items.every(v=>/^\d+$/.test(v));
    const data=rows(await graph('search','GET',clean({type:a.mode==='suggestions'?'adinterestsuggestion':'adinterestvalid',...(a.mode==='validate'&&ids?{interest_fbid_list:items}:{interest_list:items}),locale:a.locale,limit})),'interests');
    return {mode:a.mode,data};
   }
   const queries=a.queries as string[],results:Row[]=new Array(queries.length);let next=0;
   // Five searches at a time, as for places.
   await Promise.all(Array.from({length:Math.min(5,queries.length)},async()=>{
    for(let i=next++;i<queries.length;i=next++){
     try{
      const r=a.mode==='interests'?await graph('search','GET',clean({type:'adinterest',q:queries[i],locale:a.locale,limit})):await graph(`act_${act(a.adAccountId)}/targetingsearch`,'GET',clean({q:queries[i],locale:a.locale,limit}));
      results[i]={query:queries[i],data:rows(r,a.mode==='interests'?'interests':undefined)};
     }catch(e){results[i]={query:queries[i],error:(e as Error).message.slice(0,300)};}
    }
   }));
   return {mode:a.mode,results};
  });
  registerMetaNativeReads({graph,read,register:()=>undefined,account,catalog});
  return;
 }
 type Plan={path:string,payload:Row,method?:'POST'|'DELETE',checkInPreview?:boolean,image?:string,token?:()=>Promise<string>,fallback?:(refusal:Error&Row)=>Promise<{path:string,payload:Row,omitted?:string[]}>,scope?:()=>Promise<unknown>,readback?:string,validate?:boolean,redact?:Row,async?:boolean,idKey?:string,file?:{base64:string,name:string,type?:string},
  /** A one-per-owner object read before writing: when it exists it is returned unchanged and nothing is posted. */
  existing?:(token?:string)=>Promise<Row|undefined>,
  /** Read the readback fields on this path (an edge listing) instead of the returned ID. */
  readbackPath?:string,
  /** Several writes in one confirmed call (each checked by its own read); returns the result with its verification. */
  run?:()=>Promise<{result:Row,verification:Row}>,
  /** A fact the person must know about this write, shown in the preview and the result. */
  note?:string};
 async function sendImages(path:string,items:JoinedImage[],token?:string){
  const alone=(i:JoinedImage)=>graph(path,'POST',{bytes:i.base64},undefined,token).then(i.resolve,i.reject);
  if(items.length===1)return alone(items[0]);
  let joined:Row|undefined;
  try{joined=await graph(path,'POST',{},items.map(i=>({base64:i.base64,name:i.name,field:i.name,type:imageType(i.base64)[0]})),token);}
  catch(e){if((e as Row).rateLimited){items.forEach(i=>i.reject(e));return;}}
  const images=obj(joined?.images),missing=items.filter(i=>!has(obj(images[i.name]).hash));
  for(const i of items)if(!missing.includes(i))i.resolve({images:{bytes:images[i.name]}});
  await Promise.all(missing.map(alone));
 }
 /** Dates given as a day or a local time are read in the ad account's time zone, read once from Meta, and sent with
  * that zone's offset: what the person said is what Meta stores. Returns what was converted, for the preview. */
 async function accountTimes(a:Row):Promise<Row|undefined>{
  const slots:[Row,string,boolean][]=[];
  const add=(o:unknown,start:string,end:string)=>{if(o&&typeof o==='object'){slots.push([o as Row,start,false],[o as Row,end,true]);}};
  add(a,'startTime','endTime');add(a.configuration,'start_time','end_time');
  for(const b of Array.isArray(a.budgetSchedules)?a.budgetSchedules:[])add(b,'startTime','endTime');
  const local=slots.filter(([o,k])=>typeof o[k]==='string'&&!withOffset.safeParse(o[k]).success);
  if(!local.length)return undefined;
  const zone=String((await graph(`act_${act(a.adAccountId)}`,'GET',{fields:'timezone_name'})).timezone_name??'');
  if(!zone)throw new Error('The ad account time zone could not be read, so a date without an offset cannot be placed. Give the time with its offset, for example 2026-12-01T00:00:00+01:00.');
  const converted:Row[]=[];
  for(const [o,k,end] of local){const to=zonedIso(String(o[k]),zone,end);converted.push({field:k,given:o[k],sent:to});o[k]=to;}
  return {accountTimeZone:zone,converted};
 }
 function register(n:string,description:string,shape:ToolShape,build:(a:Row)=>Plan|Promise<Plan>){
  const described=Object.fromEntries(Object.entries({adAccountId:accountId,...shape,...(META_VALIDATING_WRITES.has(n)?mode:{confirm:mode.confirm})}).map(([key,value])=>[key,descriptionOf(value)?value:value.describe(parameterDescriptions[key]||key)]));
  const schema=z.object(described).strict();
  c.tool(n,description+' Preview by default; no automatic retry; ownership checked before any write.',schema.shape,async raw=>{
   try{
    const input:Row={...raw};
    if(!META_VALIDATING_WRITES.has(n)&&'validateOnly' in input){if(input.validateOnly===true)throw new Error('This endpoint does not expose validate_only. Use the local preview, then confirm.');delete input.validateOnly;}
    const a:Row=schema.parse(input);if(a.confirm&&a.validateOnly)throw new Error('confirm and validateOnly cannot both be true.');
    const times=await accountTimes(a);
    const p=await build(a);safeJson(p.payload);
    if(a.validateOnly&&!p.validate)throw new Error('This endpoint does not expose validate_only. Use the local preview, then confirm.');
    if(!a.confirm&&!a.validateOnly){
     if(p.checkInPreview)await p.scope?.();
     return out({applied:false,action:n,adAccountId:`act_${act(a.adAccountId)}`,endpoint:p.path,payload:p.redact??p.payload,...(times?{times}:{}),...(p.note?{note:p.note}:{}),validation:{local:true,meta:false,ownershipChecked:p.checkInPreview===true&&!!p.scope},nextAction:META_VALIDATING_WRITES.has(n)?'Review these exact parameters. Use validateOnly to have Meta check them, or repeat with confirm:true to apply.':'Review these exact parameters, then repeat with confirm:true to apply.'});
    }
    await p.scope?.();
    const token=await p.token?.();
    if(a.confirm&&p.existing){
     const found=await p.existing(token);
     if(found)return out({applied:false,unchanged:true,action:n,result:found,verification:{confirmed:true,mode:'existing'},message:'It already exists: it is returned for reuse and nothing was created.'});
    }
    let result:Row;
    if(p.run){const done=await p.run();return out({applied:true,action:n,...(times?{times}:{}),result:done.result,verification:done.verification});}
    try{result=p.image&&!a.validateOnly?await joinImageUpload(`${p.path}\u0000${token??config.accessToken}`,p.image,items=>sendImages(p.path,items,token)):await graph(p.path,p.method??'POST',{...p.payload,...(a.validateOnly?{execution_options:['validate_only']}: {})},p.file,token);}
    catch(error){
     // Only a confirmed write that Meta conclusively refused (nothing created) may
     // fall back to its documented alternative, once, in the same call.
     const refusal=error as Error&Row;
     if(!a.confirm||!p.fallback||refusal.postRejected!==true)throw error;
     const next=await p.fallback(refusal);safeJson(next.payload);
     const refused={code:refusal.code,subcode:refusal.subcode,message:refusal.message};
     let created:Row;
     try{created=await graph(next.path,'POST',next.payload);}
     catch(second){const e=second as Error;e.message=`Meta refused the native copy (${refused.code}/${refused.subcode}) and then the recreation: ${e.message}`.slice(0,900);throw e;}
     result={...created,...(p.idKey&&has(created.id)?{[p.idKey]:created.id}:{}),recreated:{reason:'native_copy_refused',...refused,omitted:next.omitted??[]}};
    }
    if(a.validateOnly){
     if((n==='meta_create_ad'||n==='meta_create_flexible_ad')&&(result.success!==true||has(result.id)||has(result.copied_adset_id)))return out({validatedByMeta:false,action:n,result,outcome:'unknown',retrySafe:false,error:'Meta did not return an unambiguous validation success. Inspect any returned object ID before retrying; this response does not authorize a new write.'},true);
     return out({applied:false,validatedByMeta:true,action:n,result});
    }
    let verification:unknown;
    // A read is safe to repeat, the write never is: an object just created can fail its first read and be found
    // intact a minute later, so the readback is tried 3 times.
    if(p.readback){let last:unknown;for(let i=0;i<3&&!verification;i++){if(i)await new Promise(r=>setTimeout(r,READBACK_WAIT_MS*i));try{verification=await graph(p.readbackPath||result[p.idKey||'id']||p.path,'GET',{fields:p.readback},undefined,token);}catch(e){last=e;}}
     if(!verification)verification={confirmed:false,message:`Mutation returned success, but readback failed 3 times (${String((last as Error)?.message??last).slice(0,200)}). Read the returned ID; do not recreate it.`};}
    if(p.readback&&obj(verification).confirmed!==false){
     // Meta can answer success and keep another value (a campaign's dates follow its ad sets): what was sent must read back.
     const kept:Row[]=[];
     for(const k of ['start_time','end_time']){const sent=p.payload[k],back=obj(verification)[k];if(typeof sent==='string'&&back!==undefined&&Date.parse(String(back))!==Date.parse(sent))kept.push({field:k,sent,stored:back??null});}
     if(Array.isArray(p.payload.adset_schedule)){const back=obj(verification).adset_schedule;if((Array.isArray(back)?back.length:0)!==p.payload.adset_schedule.length)kept.push({field:'adset_schedule',sent:p.payload.adset_schedule,stored:back??null});}
     if(kept.length)verification={...obj(verification),confirmed:false,notStoredAsSent:kept,message:'Meta answered success but stores other values. Read the object before any retry.'};
    }
    if(['meta_create_campaign','meta_create_adset','meta_create_ad','meta_create_flexible_ad','meta_copy_campaign','meta_duplicate_adset','meta_copy_ad'].includes(n)&&obj(verification).confirmed!==false){
     // Spending limits set at creation must read back as sent (native minor units).
     const limits=['spend_cap',...SPEND_LIMITS.map(([,k])=>k)].filter(k=>has(p.payload[k]));
     verification={...obj(verification),confirmed:obj(verification).status==='PAUSED'&&String(obj(verification).account_id)===act(a.adAccountId)&&limits.every(k=>String(obj(verification)[k])===String(p.payload[k]))};
    }
    if(n==='meta_create_pixel'&&obj(verification).confirmed!==false){
     verification={...obj(verification),confirmed:String(obj(verification).id)===String(result.id)&&obj(verification).name===a.name};
    }
    if(n==='meta_create_page_backed_instagram_account'&&obj(verification).confirmed!==false){
     verification={...obj(verification),confirmed:id.safeParse(String(result.id)).success&&instagramAccountIds(obj(verification)).includes(String(result.id))};
    }
    const differences:Row[]=[],normalizedMedia:Row[]=[];
    if(n==='meta_create_adcreative'&&obj(verification).confirmed!==false){
     const media=mediaDifferences(a.spec.object_story_spec,obj(verification).object_story_spec,'object_story_spec');
     const feed=alignAssetFeed(a.spec.asset_feed_spec,obj(verification).asset_feed_spec);
     media.push(...mediaDifferences(a.spec.asset_feed_spec&&feed.feed,obj(verification).asset_feed_spec,'asset_feed_spec'));
     // A collection video comes back as the video of the Instant Experience it opens (Meta hosts it for the post):
     // that one is the media chosen, not a substitution by another experience's cover.
     const story=obj(a.spec.object_story_spec),video=obj(story.video_data),canvas=String(obj(obj(video.call_to_action).value).link??'').match(/canvas_doc\/(\d+)/)?.[1];
     const hosted=media.findIndex(d=>d.field==='object_story_spec.video_data.video_id');
     if(hosted>=0&&canvas&&typeof story.page_id==='string'&&await canvasVideo(canvas,story.page_id).catch(()=>undefined)===media[hosted].returned){
      normalizedMedia.push({...media[hosted],note:`Meta hosts the video of Instant Experience ${canvas} for this collection.`});media.splice(hosted,1);
     }
     differences.push(...media);normalizedMedia.push(...feed.normalized);
     verification={...obj(verification),confirmed:media.length===0&&String(obj(verification).account_id)===act(a.adAccountId),...(media.length?{message:'Meta returned different or missing media. For collections, check the linked Instant Experience cover. Inspect this existing creative before continuing; do not automatically recreate it.'}:{})};
    }
    if(n==='meta_create_adcreative'&&typeof obj(verification).name==='string'&&obj(verification).name!==a.name&&!metaSuffixedName(a.name,obj(verification).name)){
     differences.push({field:'name',requested:a.name,returned:obj(verification).name,
      note:'The submitted name and Meta readback differ. The cause is not established by this response; do not recreate the creative to force a match.'});
    }
    return out({applied:true,action:n,...(times?{times}:{}),...(p.note?{note:p.note}:{}),...(p.async?{processing:'accepted',message:'Accepted for asynchronous processing; this is not confirmation that every item or video is ready.'}:{}),result,verification,...(differences.length?{differences}:{}),...(normalizedMedia.length?{normalizedMedia}:{})});
   }catch(error){
    const e=error as Error&{code?:number;subcode?:number;outcome?:string;httpStatus?:number;fbtrace_id?:string;checkpointRejected?:boolean;postRejected?:boolean;creativeRequirementRejected?:boolean;existingPixels?:Row[];rateLimited?:unknown};
    // Refused for rate before anything was written: the POST itself, a read before it, or the
    // fallback of a conclusively refused copy. A validation keeps its own receipt.
    if(raw.validateOnly!==true&&e.rateLimited)return e.rateLimited;
    // A confirmed write Meta refused with a non-transient client error and no ID
    // created nothing: it is reported as rejected instead of an uncertain outcome.
    const refused=raw.confirm===true&&raw.validateOnly!==true&&e.postRejected===true;
    // A validation request or a failed ownership GET is not an attempted write.
    // Only an exact, conclusive refusal of a confirmed ad creation is reported as rejected:
    // a security checkpoint, or a creative without the web and app destination order
    // (the creative itself cannot be edited; a new one is needed).
    const rejected=n==='meta_create_ad'&&raw.confirm===true&&raw.validateOnly!==true&&(e.checkpointRejected===true||e.creativeRequirementRejected===true);
    return out({error:e.message,code:e.code,subcode:e.subcode,httpStatus:e.httpStatus,fbtrace_id:e.fbtrace_id,outcome:e.outcome||'not_applied',retrySafe:false,
     ...(refused||rejected?{applied:false,outcome:'rejected'}:{}),
     ...(e.existingPixels?{applied:false,existingPixels:e.existingPixels}:{}),
     ...(e.subcode===CREATIVE_DESTINATION_SUBCODE?{missingCreativeFields:['applink_treatment'],nextAction:CREATIVE_DESTINATION_ACTION}:{}),
     ...(e.code===31&&e.subcode===3858385?{nextAction:'Meta requires security authentication for this account. Check Ads Manager and Business Support Home with the connecting profile; if no authentication action is visible, contact Meta support with this fbtrace_id. Reconnecting alone does not prove the restriction is cleared.'}:e.subcode===1341012?{nextAction:'Meta refused access to the Page/profile used by this creative. Verify the selected Page, its asset assignments and the token permissions. Repeating the same request will not repair this access.'}:e.subcode===INSTAGRAM_IDENTITY_SUBCODE?{nextAction:INSTAGRAM_IDENTITY_ACTION}:e.code===613&&e.subcode===META_SPEND_LIMIT_SUBCODE?{nextAction:META_SPEND_LIMIT_ACTION}:e.subcode===CAMPAIGN_BID_STRATEGY_SUBCODE?{nextAction:CAMPAIGN_BID_STRATEGY_ACTION}:e.subcode===WHATSAPP_NO_ACCOUNT_SUBCODE?{nextAction:WHATSAPP_NO_ACCOUNT_ACTION}:e.subcode===WHATSAPP_NOT_LINKED_SUBCODE?{nextAction:WHATSAPP_NOT_LINKED_ACTION}:{}),
    },true);
   }
  });
 }
 const checkCurrency=async(a:Row)=>{const info=await account(a.adAccountId);if(a.currency&&info.currency!==a.currency)throw new Error(`Account currency is ${info.currency}, not ${a.currency}. Nothing was changed.`);};
 const budgets={currency:money.currency,dailyBudget:money.dailyBudget.describe('Daily budget in major account-currency units. Mutually exclusive with lifetimeBudget.'),lifetimeBudget:money.lifetimeBudget.describe('Total lifetime budget in major account-currency units. Requires bounded ad set schedules; mutually exclusive with dailyBudget.')};
 const budgetPayload=(a:Row,required=false):Row=>{
  if(has(a.dailyBudget)&&has(a.lifetimeBudget))throw new Error('Choose dailyBudget OR lifetimeBudget, not both.');
  if(required&&!has(a.dailyBudget)&&!has(a.lifetimeBudget))throw new Error('Provide dailyBudget or lifetimeBudget.');
  if((has(a.dailyBudget)||has(a.lifetimeBudget))&&!a.currency)throw new Error('Supply the account currency for monetary amounts.');
  const p:Row={};for(const [from,to]of [['dailyBudget','daily_budget'],['lifetimeBudget','lifetime_budget']])if(has(a[from])){p[to]=toMinorUnits(Number(a[from]),String(a.currency));if(p[to]<1)throw new Error('Budget rounds to zero in the account currency.');}return p;
 };
 register('meta_create_campaign','Create a PAUSED Meta campaign with either ad set budgets (omit campaign budget), a daily campaign budget, or a lifetime campaign budget. Supports native validate_only.',{
  name,objective:z.enum(['OUTCOME_TRAFFIC','OUTCOME_SALES','OUTCOME_LEADS','OUTCOME_AWARENESS','OUTCOME_ENGAGEMENT','OUTCOME_APP_PROMOTION']),
  specialAdCategories:z.array(z.enum(['NONE','HOUSING','EMPLOYMENT','CREDIT','ISSUES_ELECTIONS_POLITICS','FINANCIAL_PRODUCTS_SERVICES','ONLINE_GAMBLING_AND_GAMING'])).optional().describe('Required special categories; omit for none.'),
  specialAdCategoryCountry:z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(250).optional().describe('Countries where the special ad category applies (two-letter codes). Only with a special category.'),
  spendCap:amount.optional().describe('Campaign spending limit in major account-currency units. Meta requires at least about 100 USD equivalent.'),
  budgetSchedules:z.array(z.object({startTime:date,endTime:date,budgetValueType:z.enum(['ABSOLUTE','MULTIPLIER']).describe('ABSOLUTE adds budgetValue (major units) to the budget, MULTIPLIER multiplies it.'),budgetValue:z.number().positive().max(1_000_000)}).strict()).min(1).max(50).optional().describe('High-demand periods that raise the campaign budget. Requires a campaign budget.'),
  adsetBudgetSharing:z.boolean().prefault(false).describe('Explicit ad set budget sharing choice; only with ad set budgets.'),
  ...budgets,bidStrategy:adsetConfig.shape.bid_strategy.describe('Campaign bid strategy, only with a campaign budget (dailyBudget or lifetimeBudget). With ad set budgets, omit it here and set configuration.bid_strategy on each ad set.'),startTime:date.optional(),endTime:date.optional(),
  // Ads for an iOS app reach iOS 14.5 and later only in an iOS 14+ campaign (SKAdNetwork). Without it Meta narrows an
  // app ad set to iOS 2.0-14.4, and hides a sales campaign whose only ad set is an iOS app.
  iosSkadnetwork:z.boolean().optional().describe('true makes this an iOS 14+ campaign (SKAdNetwork attribution), required for ad sets promoting an iOS app to iOS 14.5+.'),
 },a=>{
  const budget=budgetPayload(a);
  if(a.bidStrategy&&!Object.keys(budget).length)throw new Error(CAMPAIGN_BID_STRATEGY_MESSAGE);
  if(Object.keys(budget).length&&a.adsetBudgetSharing)throw new Error('Ad set budget sharing cannot be combined with a campaign budget.');
  const special=(a.specialAdCategories??[]).filter((c:string)=>c!=='NONE');
  if(a.specialAdCategoryCountry&&!special.length)throw new Error('specialAdCategoryCountry requires a special ad category.');
  if((has(a.spendCap)||a.budgetSchedules)&&!a.currency)throw new Error('Supply the account currency for monetary amounts.');
  if(a.budgetSchedules&&!Object.keys(budget).length)throw new Error('Budget schedules require a campaign daily or lifetime budget.');
  for(const b of a.budgetSchedules??[])if(Date.parse(b.endTime)<=Date.parse(b.startTime))throw new Error('Each budget schedule must end after it starts.');
  const minor=(v:number)=>{const m=toMinorUnits(v,String(a.currency));if(m<1)throw new Error('An amount rounds to zero in the account currency.');return m;};
  const extra=clean({special_ad_category_country:a.specialAdCategoryCountry,spend_cap:has(a.spendCap)?minor(Number(a.spendCap)):undefined,
   budget_schedule_specs:a.budgetSchedules?.map((b:Row)=>({time_start:b.startTime,time_end:b.endTime,budget_value_type:b.budgetValueType,budget_value:b.budgetValueType==='ABSOLUTE'?minor(b.budgetValue):b.budgetValue}))});
  if(a.startTime&&a.endTime&&Date.parse(a.endTime)<=Date.parse(a.startTime))throw new Error('endTime must follow startTime.');
  return {path:`act_${act(a.adAccountId)}/campaigns`,payload:clean({name:a.name,objective:a.objective,special_ad_categories:a.specialAdCategories??[],is_adset_budget_sharing_enabled:a.adsetBudgetSharing,status:'PAUSED',...budget,...extra,bid_strategy:a.bidStrategy,start_time:a.startTime,stop_time:a.endTime,is_skadnetwork_attribution:a.iosSkadnetwork===true?true:undefined}),validate:true,scope:()=>checkCurrency(a),...(a.startTime||a.endTime?{note:CAMPAIGN_DATES_NOTE}:{}),readback:`id,name,account_id,status,daily_budget,lifetime_budget${a.iosSkadnetwork?',is_skadnetwork_attribution':''}`+(has(extra.spend_cap)?',spend_cap':'')};
 });
 const adsetUpdate=(a:Row,payload:Row):Plan=>({path:a.adSetId,payload,validate:true,readback:'id,account_id,status,targeting,optimization_goal,billing_event,start_time,end_time,daily_budget,lifetime_budget,bid_strategy,bid_amount,pacing_type,adset_schedule',scope:async()=>{
  await checkCurrency(a);const current=await owned(a.adSetId,a.adAccountId,'id,account_id,campaign_id,start_time,end_time,targeting,optimization_goal,billing_event,bid_strategy,bid_amount,bid_constraints,daily_budget,lifetime_budget');
  validateAdsetState({...current,...payload});
  if(SPEND_LIMITS.some(([,k])=>has(payload[k])))validateSpendLimits(payload,await owned(current.campaign_id,a.adAccountId,'id,account_id,daily_budget,lifetime_budget'));
  if(payload.daily_budget||payload.lifetime_budget){const parent=await owned(current.campaign_id,a.adAccountId,'id,account_id,daily_budget,lifetime_budget');if(Number(parent.daily_budget)>0||Number(parent.lifetime_budget)>0)throw new Error('This campaign owns its budget; change it at campaign level.');}
  if(Array.isArray(payload.adset_schedule)&&payload.adset_schedule.length){const parent=await owned(current.campaign_id,a.adAccountId,'id,account_id,daily_budget,lifetime_budget');if(Number(parent.daily_budget)>0)throw new Error(DAYPARTING_BUDGET);}
 }});
 register('meta_update_adset_budget','Change an ad set daily or lifetime budget after checking its parent budget and existing schedule. Status stays unchanged.',{adSetId:id,...budgets},a=>adsetUpdate(a,budgetPayload(a,true)));
 const hoursSchema=z.array(z.object({
  days:z.array(z.number().int().min(0).max(6)).min(1),
  startHour:z.number().int().min(0).max(23),endHour:z.number().int().min(1).max(24),
 }).strict());
 register('meta_update_adset_schedule','Change an ad set\'s start or end date and its delivery hours (day-parting, needs a lifetime budget). Campaign dates: meta_update_campaign_schedule.',{adSetId:id,startTime:date.optional(),endTime:date.optional(),
  hours:hoursSchema.optional().describe('Account time zone; days 0=Sunday; endHour 24=midnight. E.g. [{days:[1,2,3,4,5],startHour:9,endHour:18}]. [] = all day.')},a=>{
  if(!a.startTime&&!a.endTime&&!a.hours)throw new Error('Provide startTime, endTime or hours.');
  const p:Row=clean({start_time:a.startTime,end_time:a.endTime});if(a.startTime&&a.endTime&&Date.parse(a.endTime)<=Date.parse(a.startTime))throw new Error('endTime must follow startTime.');
  if(a.hours){if(a.hours.length){p.adset_schedule=adsetHours(a.hours);p.pacing_type=['day_parting'];}else{p.adset_schedule=[];p.pacing_type=['standard'];}}
  return adsetUpdate(a,p);
 });
 register('meta_update_campaign_schedule','Change a campaign\'s start and/or end date. Meta takes a campaign\'s dates from its ad sets, so they are set on each of its ad sets; the preview lists them. Dates take a day (YYYY-MM-DD, the end day is included) or a local time in the ad account time zone, or ISO 8601 with an offset.',{campaignId:id,startTime:date.optional(),endTime:date.optional()},async a=>{
  if(!a.startTime&&!a.endTime)throw new Error('Provide startTime or endTime.');
  if(a.startTime&&a.endTime&&Date.parse(a.endTime)<=Date.parse(a.startTime))throw new Error('endTime must follow startTime.');
  await owned(a.campaignId,a.adAccountId,'id,account_id');
  const listed=await graph(`${a.campaignId}/adsets`,'GET',{fields:'id,name,start_time,end_time,effective_status',limit:200});
  const sets=(Array.isArray(listed.data)?listed.data as Row[]:[]).filter(x=>!['DELETED','ARCHIVED'].includes(String(x.effective_status)));
  if(!sets.length)throw new Error('This campaign has no ad set, and Meta takes a campaign\'s dates from its ad sets. Give the dates when creating its ad sets. Nothing was changed.');
  const payload=clean({start_time:a.startTime,end_time:a.endTime});
  const adSets=sets.map(x=>{
   const from={start:x.start_time??null,end:x.end_time??null},to={start:payload.start_time??x.start_time??null,end:payload.end_time??x.end_time??null};
   if(to.start&&to.end&&Date.parse(String(to.end))<=Date.parse(String(to.start)))throw new Error(`Ad set ${x.name} (${x.id}) would end before it starts (${to.start} to ${to.end}). Nothing was changed.`);
   return {adSetId:String(x.id),name:x.name,from,to};
  });
  return {path:a.campaignId,payload,redact:{campaignId:a.campaignId,sentToEachAdSet:payload,adSets},run:async()=>{
   const done:Row[]=[];
   for(const x of adSets){
    try{await graph(x.adSetId,'POST',payload);}catch(e){done.push({...x,applied:false,error:(e as Error).message});continue;}
    const back=await graph(x.adSetId,'GET',{fields:'id,start_time,end_time'}).catch(()=>({} as Row));
    const stored={start:back.start_time??null,end:back.end_time??null};
    const ok=(['start','end'] as const).every(k=>!(k==='start'?payload.start_time:payload.end_time)||Date.parse(String(stored[k]))===Date.parse(String(k==='start'?payload.start_time:payload.end_time)));
    done.push({...x,applied:true,stored,storedAsSent:ok});
   }
   const all=done.every(x=>x.applied&&x.storedAsSent);
   return {result:{campaignId:a.campaignId,adSets:done},verification:{confirmed:all,...(all?{}:{message:'Some ad sets were not changed or read back differently: see adSets. Read them before any retry.'})}};
  }};
 });
 register('meta_update_campaign_budget','Change an existing campaign-owned budget after verifying currency and ownership. Does not convert an ad-set-budget campaign or change status.',{campaignId:id,...budgets},a=>({path:a.campaignId,payload:budgetPayload(a,true),validate:true,readback:'id,account_id,status,daily_budget,lifetime_budget',scope:async()=>{
  await checkCurrency(a);const parent=await owned(a.campaignId,a.adAccountId,'id,account_id,daily_budget,lifetime_budget');if(!(Number(parent.daily_budget)>0||Number(parent.lifetime_budget)>0))throw new Error('This campaign has no campaign budget; update its ad set budget.');
 }}));
 /** Refuses a click to WhatsApp ad set only when Meta itself says the Page has no WhatsApp number.
  * These Page fields need Page Public Metadata Access or a Page role, so they are read with the user
  * token, then with the Page token. When neither returns them, the ad set is sent and a refusal by
  * Meta (2446886) carries the same steps. */
 async function checkWhatsappPage(pageId:string):Promise<void>{
  const fields={fields:'id,has_whatsapp_number,has_whatsapp_business_number,whatsapp_number'};
  const read=async(token?:string):Promise<Row|undefined>=>{
   try{const page=await graph(pageId,'GET',fields,undefined,token);return String(page.id)===pageId&&[page.has_whatsapp_number,page.has_whatsapp_business_number].some(v=>typeof v==='boolean')?page:undefined;}
   catch(e){if((e as Row).rateLimited)throw e;return undefined;}
  };
  let page=await read();
  if(!page){
   const token=await pageToken(pageId).catch(e=>{if((e as Row).rateLimited)throw e;return undefined;});
   if(token)page=await read(token);
  }
  if(!page)return;
  const number=typeof page.whatsapp_number==='string'&&page.whatsapp_number.trim();
  if(page.has_whatsapp_number===false&&page.has_whatsapp_business_number===false&&!number)throw new Error(`The Facebook Page ${pageId} has no WhatsApp Business number linked, so Meta would refuse this ad set (100/${WHATSAPP_NO_ACCOUNT_SUBCODE}). ${WHATSAPP_LINK_STEPS} Nothing was created.`);
 }
 register('meta_create_adset','Create a PAUSED Meta ad set with explicit targeting, optimization, placements, attribution, bidding and schedule. Amounts use major account-currency units.',{campaignId:id,name,configuration:adsetConfig,...money},a=>{
  const payload=buildAdsetPayload(a,true);
  return {path:`act_${act(a.adAccountId)}/adsets`,payload,validate:true,readback:['id,name,status,effective_status,account_id,campaign_id,targeting,daily_budget,lifetime_budget',...SPEND_LIMITS.map(([,k])=>k).filter(k=>has(payload[k]))].join(','),scope:async()=>{
   await checkCurrency(a);const campaign=await owned(a.campaignId,a.adAccountId,'id,account_id,objective,daily_budget,lifetime_budget,special_ad_categories');
   const cbo=Number(campaign.daily_budget)>0||Number(campaign.lifetime_budget)>0;
   if(cbo&&(payload.daily_budget||payload.lifetime_budget))throw new Error('This campaign owns its budget. Omit the ad set budget.');
   if(Array.isArray(payload.adset_schedule)&&payload.adset_schedule.length&&Number(campaign.daily_budget)>0)throw new Error(DAYPARTING_BUDGET);
   validateSpendLimits(payload,campaign);
   if(!cbo&&!payload.daily_budget&&!payload.lifetime_budget)throw new Error('This campaign has no campaign budget. Supply an ad set budget.');
   if(payload.destination_type==='WHATSAPP')await checkWhatsappPage(String(obj(payload.promoted_object).page_id));
  }};
 });
 register('meta_update_adset_configuration','Update targeting, optimization, placements, attribution, bidding, budget or schedule. Targeting is a COMPLETE replacement, not a partial merge. Status is unchanged.',{adSetId:id,configuration:adsetConfig,...money},a=>{
  const payload=buildAdsetPayload(a,false);
  return adsetUpdate(a,payload);
 });
 const keepName=z.boolean().optional().describe('True keeps the source name unchanged; omitted lets Meta append its localized copy suffix.');
 const renameOptions=(keep?:boolean)=>keep?{rename_options:{rename_strategy:'NO_RENAME'}}:{};
 async function sourceAdset(adSetId:string,adAccountId:string):Promise<Row>{
  for(const fields of [`${ADSET_SOURCE_FIELDS},${ADSET_SPEND_LIMIT_FIELDS},${ADSET_REGIONAL_FIELDS}`,`${ADSET_SOURCE_FIELDS},${ADSET_SPEND_LIMIT_FIELDS}`,ADSET_SOURCE_FIELDS]){try{return await owned(adSetId,adAccountId,fields);}catch(e){if(/does not belong/.test((e as Error).message)||(e as {rateLimited?:unknown}).rateLimited)throw e;}}
  throw new Error('Meta refused the native copy and the source ad set could not be read to recreate it. Nothing was created.');
 }
 register('meta_duplicate_adset','Duplicate a known-good ad set within the selected account, preserving complex native configuration. Always PAUSED and WITHOUT copying ads (copy each ad with meta_copy_ad). Rename it afterwards with meta_rename_adset.',{adSetId:id,campaignId:id.optional(),startTime:date.optional(),endTime:date.optional(),keepName,recreateIfRefused:z.boolean().optional().describe('If Meta refuses the native copy, create the same ad set from its readback instead (fields Meta no longer accepts, such as targeting_optimization, are left out).')},a=>{
  if(a.startTime&&a.endTime&&Date.parse(a.endTime)<=Date.parse(a.startTime))throw new Error('endTime must be after startTime.');
  return {path:`${a.adSetId}/copies`,payload:clean({campaign_id:a.campaignId,start_time:a.startTime,end_time:a.endTime,status_option:'PAUSED',deep_copy:false,...renameOptions(a.keepName)}),scope:async()=>{await owned(a.adSetId,a.adAccountId);if(a.campaignId)await owned(a.campaignId,a.adAccountId);},idKey:'copied_adset_id',readback:'id,name,status,account_id,campaign_id',
   fallback:a.recreateIfRefused?async()=>{const source=await sourceAdset(a.adSetId,a.adAccountId);
    return {path:`act_${act(a.adAccountId)}/adsets`,payload:adsetRecreation(source,{campaignId:a.campaignId,startTime:a.startTime,endTime:a.endTime,keepName:a.keepName}),omitted:[...REFUSED_TARGETING_KEYS.filter(k=>has(obj(source.targeting)[k])).map(k=>`targeting.${k}`),...withoutRetiredPositions(obj(source.targeting)).omitted]};}:undefined};
 });
 // Meta deep-copies at most 3 children per synchronous call: copy the campaign
 // alone, then each ad set and each ad, so any campaign size works one object at a time.
 register('meta_copy_campaign','Copy an existing campaign within the selected account, with its native objective, budget and bidding settings. Always PAUSED and WITHOUT its ad sets: copy each with meta_duplicate_adset into the returned copied_campaign_id. Rename it with meta_rename_campaign.',{campaignId:id,keepName},a=>
  ({path:`${a.campaignId}/copies`,payload:{status_option:'PAUSED',deep_copy:false,...renameOptions(a.keepName)},scope:async()=>{await owned(a.campaignId,a.adAccountId);},idKey:'copied_campaign_id',readback:'id,name,status,account_id,objective'}));
 register('meta_copy_ad','Copy an existing ad into an ad set of the selected account. Always PAUSED. Meta\'s copy may give the copy a new creative and can change its call to action: the result reads back the copy\'s creative and call to action, so compare them with the source ad.',{adId:id,adSetId:id.describe('Numeric ID of the destination ad set in the selected account, for example the copied_adset_id of meta_duplicate_adset.'),keepName},a=>
  ({path:`${a.adId}/copies`,payload:{adset_id:a.adSetId,status_option:'PAUSED',...renameOptions(a.keepName)},scope:async()=>{await owned(a.adId,a.adAccountId);await owned(a.adSetId,a.adAccountId);},idKey:'copied_ad_id',readback:'id,name,status,account_id,adset_id,creative{id,call_to_action_type}'}));
 register('meta_create_adcreative','Create an ad creative from an existing post or an explicit object_story_spec and optional asset_feed_spec. Supports image, video, carousel, collection and flexible specs. Does not launch an ad.',{name,spec:creativeSpec},a=>{
  const spec=creativeSpec.parse(a.spec);
  validatePartnership(spec);
  validateCreativeDestination(spec);
  if(spec.object_story_spec&&!id.safeParse(spec.object_story_spec.page_id).success)throw new Error('object_story_spec requires an explicit numeric page_id.');
  return {path:`act_${act(a.adAccountId)}/adcreatives`,payload:{name:a.name,...spec},validate:true,scope:()=>account(a.adAccountId),readback:'id,name,account_id,object_story_id,effective_object_story_id,object_story_spec,asset_feed_spec,product_set_id'};
 });
 register('meta_create_ad','Create a PAUSED ad using an existing ad set and creative from the selected account.',{adSetId:id,creativeId:id,name,trackingSpecs:z.array(json).optional()},a=>({path:`act_${act(a.adAccountId)}/ads`,payload:clean({name:a.name,adset_id:a.adSetId,creative:{creative_id:a.creativeId},status:'PAUSED',tracking_specs:a.trackingSpecs}),validate:true,scope:async()=>{await owned(a.adSetId,a.adAccountId);await owned(a.creativeId,a.adAccountId);},readback:'id,name,account_id,status,effective_status,adset_id,creative{id}'}));
 const flexText=z.string().trim().min(1).max(2200);
 const flexGroup=z.object({
  imageHashes:z.array(z.string().regex(/^[A-Za-z0-9_:-]{8,80}$/)).max(10).optional().describe('Image hashes from meta_upload_ad_image or meta_list_ad_images.'),
  videoIds:z.array(id).max(10).optional().describe('Video IDs of the selected account (meta_upload_ad_video or meta_list_ad_videos).'),
  primaryTexts:z.array(flexText).max(5).optional(),
  headlines:z.array(z.string().trim().min(1).max(255)).max(5).optional(),
  descriptions:z.array(z.string().trim().min(1).max(255)).max(5).optional(),
  callToAction:z.object({type:z.string().regex(/^[A-Z_]{2,40}$/).describe('Meta call to action type, such as SHOP_NOW or LEARN_MORE. The same type in every group.'),link:z.string().url().startsWith('https://').max(2000)}).strict(),
 }).strict();
 const flexGroups=z.array(flexGroup).min(1).max(3).describe('Creative groups of the flexible ad format. Each group has at least one image or video, up to 5 texts of each kind, and its call to action. Meta chooses per placement and person how to show the assets.');
 function flexibleSpec(groups:Row[]):Row{
  if(groups.some(g=>!(g.imageHashes?.length||g.videoIds?.length)))throw new Error('Each group needs at least one image or video. Nothing was created.');
  if(new Set(groups.map(g=>g.callToAction.type)).size>1)throw new Error('Every group must use the same call to action type. Nothing was created.');
  return {groups:groups.map(g=>clean({
   images:g.imageHashes?.length?g.imageHashes.map((hash:string)=>({hash})):undefined,
   videos:g.videoIds?.length?g.videoIds.map((video_id:string)=>({video_id})):undefined,
   texts:[...(g.primaryTexts??[]).map((text:string)=>({text,text_type:'primary_text'})),...(g.headlines??[]).map((text:string)=>({text,text_type:'headline'})),...(g.descriptions??[]).map((text:string)=>({text,text_type:'description'}))],
   call_to_action:{type:g.callToAction.type,value:{link:g.callToAction.link}},
  }))};
 }
 /** Meta wants the inline creative to show the first group's first media (3858355) with a link (2061015). */
 function flexibleLead(g:Row):Row{
  const cta={type:g.callToAction.type,value:{link:g.callToAction.link}};
  if(g.imageHashes?.length)return {link_data:clean({link:g.callToAction.link,image_hash:g.imageHashes[0],message:g.primaryTexts?.[0],name:g.headlines?.[0],description:g.descriptions?.[0],call_to_action:cta})};
  return {video_data:clean({video_id:g.videoIds[0],message:g.primaryTexts?.[0],title:g.headlines?.[0],link_description:g.descriptions?.[0],call_to_action:cta})};
 }
 async function flexibleObjective(adSetId:string,adAccountId:string){
  const set=await owned(adSetId,adAccountId,'id,account_id,campaign{objective}');
  const objective=String(obj(set.campaign).objective??'');
  if(!['OUTCOME_SALES','OUTCOME_APP_PROMOTION'].includes(objective))throw new Error(`The flexible ad format needs a Sales or App promotion campaign; this ad set's campaign is ${objective||'unknown'}. Nothing was created.`);
 }
 register('meta_create_flexible_ad','Create a PAUSED ad in Meta\'s flexible ad format: up to 10 images and videos per group with several primary texts, headlines and descriptions, and Meta picks the format (single image, video or carousel) per placement and person. Sales and App promotion campaigns only.',{
  adSetId:id,name,
  pageId:id.describe('Numeric ID of the Facebook Page the ad runs as.'),
  instagramUserId:id.optional().describe('Instagram account the ad runs as, when it should run on Instagram as that account.'),
  groups:flexGroups,
  urlTags:z.string().max(4000).optional().describe('URL parameters appended to every link, without the leading question mark.'),
  trackingSpecs:z.array(json).optional(),
 },a=>{
  const spec=flexibleSpec(a.groups);
  return {path:`act_${act(a.adAccountId)}/ads`,payload:clean({name:a.name,adset_id:a.adSetId,status:'PAUSED',
   creative:clean({name:a.name,object_story_spec:clean({page_id:a.pageId,instagram_user_id:a.instagramUserId,...flexibleLead(a.groups[0])}),url_tags:a.urlTags}),
   creative_asset_groups_spec:spec,tracking_specs:a.trackingSpecs}),
   validate:true,scope:()=>flexibleObjective(a.adSetId,a.adAccountId),
   readback:'id,name,account_id,status,effective_status,adset_id,creative{id},creative_asset_groups_spec'};
 });
 register('meta_update_flexible_ad','Replace the creative groups of an existing ad in the flexible ad format (images, videos, texts and call to action). The ad status is unchanged.',{adId:id,groups:flexGroups},a=>({
  path:a.adId,payload:{creative_asset_groups_spec:flexibleSpec(a.groups)},validate:true,
  scope:async()=>{await owned(a.adId,a.adAccountId);},
  readback:'id,account_id,status,creative{id},creative_asset_groups_spec'}));
 register('meta_update_ad_creative','Replace an ad’s creative with another existing creative from the same account. The ad status is unchanged.',{adId:id,creativeId:id},a=>({path:a.adId,payload:{creative:{creative_id:a.creativeId}},validate:true,scope:async()=>{await owned(a.adId,a.adAccountId);await owned(a.creativeId,a.adAccountId);},readback:'id,account_id,status,creative{id}'}));
 register('meta_upload_ad_image','Upload an image into the selected ad account using base64 bytes (up to 5 MiB decoded). Preview reports size only, never the file body.',{bytesBase64:z.string().min(4).max(7_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/)},a=>{
  let bytes:string;try{bytes=atob(a.bytesBase64);}catch{throw new Error('Invalid base64 image.');}if(bytes.length>5*1024*1024)throw new Error('Image exceeds 5 MiB.');
  return {path:`act_${act(a.adAccountId)}/adimages`,payload:{bytes:a.bytesBase64},image:a.bytesBase64,redact:{decodedBytes:bytes.length},scope:()=>account(a.adAccountId)};
 });
 register('meta_upload_ad_video','Import a video from a publicly reachable HTTPS URL or base64 MP4 bytes (up to 5 MiB decoded). Meta processes it asynchronously. No campaign is launched.',{fileUrl:z.string().url().startsWith('https://').optional(),bytesBase64:z.string().min(4).max(7_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional(),title:name.optional()},a=>{
  if(Number(!!a.fileUrl)+Number(!!a.bytesBase64)!==1)throw new Error('Supply exactly one of fileUrl or bytesBase64.');
  let decodedBytes:number|undefined;if(a.bytesBase64){try{decodedBytes=atob(a.bytesBase64).length;}catch{throw new Error('Invalid base64 video.');}if(decodedBytes>5*1024*1024)throw new Error('Video exceeds 5 MiB. Use a public media URL for larger files.');}
  return {path:`act_${act(a.adAccountId)}/advideos`,payload:clean({file_url:a.fileUrl,title:a.title}),redact:clean({fileUrl:a.fileUrl,title:a.title,decodedBytes}),...(a.bytesBase64?{file:{base64:a.bytesBase64,name:'video.mp4'}}:{}),scope:()=>account(a.adAccountId),async:true};
 });
 const https=z.string().url().startsWith('https://').max(2000);
 const pageId=id.describe('Numeric ID of the Facebook Page that owns this object. The selected ad account must be able to promote it.');
 register('meta_create_lead_form','Create an instant form (lead form) on a Page the selected ad account promotes, with a Page token from the connected user. The Page must have accepted the Lead Ads terms. Forms cannot be edited; leads are never read. Use the returned ID as call_to_action.value.lead_gen_form_id.',{
  pageId,name,
  questions:z.array(z.object({
   type:z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/).describe('Native question type, e.g. FULL_NAME, EMAIL, PHONE, COMPANY_NAME, JOB_TITLE or CUSTOM.'),
   key:z.string().regex(/^[A-Za-z0-9_]{1,100}$/).optional(),label:z.string().trim().min(1).max(300).optional().describe('Required for CUSTOM questions.'),
   inline_context:z.string().max(300).optional(),
   options:z.array(z.object({key:z.string().regex(/^[A-Za-z0-9_]{1,100}$/),value:z.string().trim().min(1).max(300)}).strict()).min(2).max(100).optional().describe('Multiple-choice answers of a CUSTOM question.'),
  }).strict()).min(1).max(15),
  privacyPolicy:z.object({url:https,linkText:z.string().trim().min(1).max(70).optional()}).strict().describe('The advertiser privacy policy shown in the form (required by Meta).'),
  locale:z.string().regex(/^[A-Z]{2}_[A-Z]{2}$/).optional().describe('Form language, e.g. FR_FR.'),
  followUpActionUrl:https.describe('Website opened after submission. Meta requires it (error 1892085 without it).'),
  thankYouPage:z.object({title:z.string().trim().min(1).max(60),body:z.string().max(500).optional(),button_type:z.string().regex(/^[A-Z_]{2,40}$/).describe('e.g. VIEW_WEBSITE.'),button_text:z.string().max(60).optional(),website_url:https.optional()}).strict().optional(),
  contextCard:z.object({title:z.string().max(60).optional(),style:z.enum(['LIST_STYLE','PARAGRAPH_STYLE']).optional(),content:z.array(z.string().trim().min(1).max(300)).max(5).optional(),button_text:z.string().max(60).optional()}).strict().optional().describe('Optional intro screen.'),
  isOptimizedForQuality:z.boolean().optional().describe('Adds a review step for higher-intent leads.'),
  blockDisplayForNonTargetedViewer:z.boolean().optional().describe('True keeps the form out of organic sharing.'),
 },a=>{
  for(const q of a.questions as Row[])if(q.type==='CUSTOM'&&!q.label)throw new Error('A CUSTOM question needs a label.');
  const keys=(a.questions as Row[]).map(q=>q.key).filter(Boolean);if(new Set(keys).size!==keys.length)throw new Error('Question keys must be unique.');
  return {path:`${a.pageId}/leadgen_forms`,payload:clean({name:a.name,questions:a.questions,privacy_policy:clean({url:a.privacyPolicy.url,link_text:a.privacyPolicy.linkText}),locale:a.locale,
   follow_up_action_url:a.followUpActionUrl,thank_you_page:a.thankYouPage,context_card:a.contextCard,is_optimized_for_quality:a.isOptimizedForQuality,block_display_for_non_targeted_viewer:a.blockDisplayForNonTargetedViewer}),
   scope:()=>promotable(a.pageId,a.adAccountId),token:()=>pageToken(a.pageId),readback:'id,name,status,locale'};
 });
 // Meta builds Instant Experience photos and Collection thumbnails from Page
 // photos only. Unpublished: no Page post, no feed story.
 register('meta_upload_page_photo','Upload an unpublished photo to a Page the selected ad account promotes, from an HTTPS image URL or base64 bytes (up to 5 MiB), with a Page token from the connected user. Needs the Meta connection to include pages_manage_posts. Returns the photo_id used by canvas_photo in an Instant Experience; nothing is published on the Page.',{
  pageId,url:https.optional().describe('Publicly reachable HTTPS image file URL.'),
  bytesBase64:z.string().min(4).max(7_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional().describe('Base64 JPEG or PNG bytes without a data-URL prefix. Maximum decoded size 5 MiB; omitted from preview output.'),
 },a=>{
  if(Number(!!a.url)+Number(!!a.bytesBase64)!==1)throw new Error('Supply exactly one of url or bytesBase64.');
  let decodedBytes:number|undefined,type='image/jpeg';
  if(a.bytesBase64){let bytes:string;try{bytes=atob(a.bytesBase64);}catch{throw new Error('Invalid base64 image.');}if(bytes.length>5*1024*1024)throw new Error('Image exceeds 5 MiB.');decodedBytes=bytes.length;if(bytes.startsWith('\x89PNG'))type='image/png';}
  return {path:`${a.pageId}/photos`,payload:clean({published:false,url:a.url}),redact:clean({pageId:a.pageId,published:false,url:a.url,decodedBytes}),...(a.bytesBase64?{file:{base64:a.bytesBase64,name:type==='image/png'?'photo.png':'photo.jpg',type}}:{}),
   scope:()=>promotable(a.pageId,a.adAccountId),token:()=>pageToken(a.pageId),readback:'id'};
 });
 // An Instant Experience is built bottom-up: each element is one write, then the
 // experience lists them. Publishing is explicit and makes it usable in ads.
 const element=z.object({
  canvas_button:z.object({rich_text:z.object({plain_text:z.string().trim().min(1).max(100)}).strict(),open_url_action:z.object({url:https}).strict().optional(),button_style:z.enum(['BUTTON_FILLED','BUTTON_OUTLINE']).optional()}).strict().optional(),
  canvas_text:z.object({rich_text:z.object({plain_text:z.string().trim().min(1).max(2000)}).strict(),text_alignment:z.enum(['LEFT','CENTER','RIGHT']).optional()}).strict().optional(),
  // Meta builds a photo element from a Page photo only: a URL is refused (100/1443186).
  canvas_photo:z.object({photo_id:id.describe('ID of a photo of this Page (meta_upload_page_photo), not an ad image hash or a URL.'),style:z.enum(['FIT_TO_WIDTH','FIT_TO_WIDTH_EXPANDABLE','FIT_TO_HEIGHT']).optional(),open_url_action:z.object({url:https}).strict().optional()}).strict().optional(),
  canvas_video:z.object({video_id:id,style:z.enum(['FIT_TO_WIDTH','FIT_TO_HEIGHT']).optional()}).strict().optional(),
  canvas_header:z.object({child_elements:z.array(id).min(1).max(1)}).strict().optional(),
  canvas_footer:z.object({child_elements:z.array(id).min(1).max(1)}).strict().optional(),
  canvas_carousel:z.object({child_elements:z.array(id).min(2).max(10)}).strict().optional(),
  // The products of a collection, from a product set of a catalog the ad account can use.
  canvas_product_set:z.object({product_set_id:id,item_headline:z.string().max(100).optional().describe('Product field token, e.g. {{product.name}}.'),item_description:z.string().max(100).optional().describe('Product field token, e.g. {{product.current_price}}.'),
   max_products:z.number().int().min(1).max(50).optional(),retailer_item_ids:z.array(z.string().max(100)).max(50).optional().describe('Products shown first.'),show_in_feed:z.boolean().optional().describe('Show the products under the cover in the feed (collection).')}).strict().optional(),
 }).strict().refine(v=>Object.keys(v).length===1,'Supply exactly one element type.');
 register('meta_create_instant_experience_element','Create one Instant Experience element (button, text, Page photo, account or Page video, product set, header, footer or carousel of earlier elements) on a Page the selected ad account promotes. Then list the element IDs in meta_create_instant_experience.',{pageId,element},a=>{
  const e=element.parse(a.element);
  return {path:`${a.pageId}/canvas_elements`,payload:e,scope:()=>promotable(a.pageId,a.adAccountId),token:()=>pageToken(a.pageId),readback:'id'};
 });
 register('meta_create_instant_experience','Create an Instant Experience (canvas) from existing element IDs, in order, on a Page the selected ad account promotes. publish:true publishes it so ads can use its canvas_link; a published experience can no longer be edited.',{
  pageId,name,bodyElementIds:z.array(id).min(1).max(30).describe('Element IDs from meta_create_instant_experience_element, in display order.'),
  backgroundColor:z.string().regex(/^[0-9A-Fa-f]{6}$/).optional().describe('Hex colour without #.'),publish:z.boolean().optional(),
 },a=>({path:`${a.pageId}/canvases`,payload:clean({name:a.name,body_element_ids:a.bodyElementIds,background_color:a.backgroundColor,is_published:a.publish===true?true:undefined}),
  scope:()=>promotable(a.pageId,a.adAccountId),token:()=>pageToken(a.pageId),readback:'id,name,is_published,canvas_link'}));
 // A Page has at most one Page-backed Instagram account, which Meta keeps in sync
 // with the Page name and picture. Reading first reuses it without a write.
 const pageBacked=(pageId:string)=>`${pageId}/page_backed_instagram_accounts`;
 register('meta_create_page_backed_instagram_account','Get or create the Page-backed Instagram account of a Page the selected ad account promotes, to run Instagram placements under that Page identity without an Instagram account. Uses a Page token from the connected user. An existing account is returned and nothing is created. Use the ID as creative spec.instagram_user_id with the same Page as page_id.',{pageId},a=>({
  path:pageBacked(a.pageId),payload:{},redact:{pageId:a.pageId,edge:'page_backed_instagram_accounts'},
  scope:()=>promotable(a.pageId,a.adAccountId),token:()=>pageToken(a.pageId),
  existing:async token=>{const found=instagramAccountIds(await graph(pageBacked(a.pageId),'GET',{fields:'id'},undefined,token));return found.length?{id:found[0]}:undefined;},
  readbackPath:pageBacked(a.pageId),readback:'id'}));
 register('meta_create_custom_audience','Create a website, engagement, customer-list container or lookalike audience. Does not upload customer data. Terms and eligibility are enforced by Meta.',{name,subtype:z.enum(['CUSTOM','WEBSITE','ENGAGEMENT','LOOKALIKE']),description:z.string().max(2000).optional(),rule:json.optional(),retentionDays:z.number().int().min(1).max(180).optional(),pixelId:id.optional(),originAudienceId:id.optional(),lookalikeSpec:json.optional(),customerFileSource:z.enum(['USER_PROVIDED_ONLY','PARTNER_PROVIDED_ONLY','BOTH_USER_AND_PARTNER_PROVIDED']).optional()},a=>{
  if(a.subtype==='LOOKALIKE'&&(!a.originAudienceId||!a.lookalikeSpec))throw new Error('A lookalike requires originAudienceId and lookalikeSpec.');
  if(a.subtype==='CUSTOM'&&!a.customerFileSource)throw new Error('Declare customerFileSource explicitly.');
  if(['WEBSITE','ENGAGEMENT'].includes(a.subtype)&&!a.rule)throw new Error('This audience requires a native rule.');
  return {path:`act_${act(a.adAccountId)}/customaudiences`,payload:clean({name:a.name,subtype:['CUSTOM','LOOKALIKE'].includes(a.subtype)?a.subtype:undefined,description:a.description,rule:a.rule,retention_days:a.retentionDays,pixel_id:a.pixelId,origin_audience_id:a.originAudienceId,lookalike_spec:a.lookalikeSpec,customer_file_source:a.customerFileSource}),scope:async()=>{await account(a.adAccountId);if(a.originAudienceId)await owned(a.originAudienceId,a.adAccountId);},readback:'id,name,account_id,subtype'};
 });
 register('meta_update_custom_audience','Update an existing custom audience name, description, retention or complete rule. Does not change audience membership directly.',{audienceId:id,name:name.optional(),description:z.string().max(2000).optional(),retentionDays:z.number().int().min(1).max(180).optional(),rule:json.optional()},a=>{
  const payload=clean({name:a.name,description:a.description,retention_days:a.retentionDays,rule:a.rule});if(!Object.keys(payload).length)throw new Error('No audience change supplied.');
  return {path:a.audienceId,payload,scope:()=>owned(a.audienceId,a.adAccountId),readback:'id,name,account_id,subtype'};
 });
 // Customer-list members are hashed here, as Meta documents (trimmed lowercase
 // email; phone digits with country code), and never echoed in a preview or answer.
 register('meta_add_custom_audience_users','Add people to a customer-list (CUSTOM) audience of the selected account. Emails and international phones are normalized and SHA-256 hashed by the server, as Meta requires; the preview and the answer carry counts, never the values. The ad account must belong to a Business and have accepted the Custom Audience terms (Meta refuses otherwise). Matching takes up to 24 hours, and a list serves only once Meta finds enough people.',{audienceId:id,members:z.array(contactMember).min(1).max(1000).describe('People who agreed to it: an email and/or an international phone each. Hashed by the server; raw values are never sent to Meta, returned or logged.')},async a=>{
  const members=a.members as {email?:string;phone?:string}[];
  const data=await Promise.all(members.map(async m=>[m.email===undefined?'':await sha256Hex(normalizeEmail(m.email)),m.phone===undefined?'':await sha256Hex(e164(m.phone).slice(1))]));
  const counts={members:members.length,emails:members.filter(m=>m.email!==undefined).length,phones:members.filter(m=>m.phone!==undefined).length};
  return {path:`${a.audienceId}/users`,payload:{payload:{schema:['EMAIL','PHONE'],data},session:{session_id:Math.floor(Math.random()*2**52)+1,batch_seq:1,last_batch_flag:true,estimated_num_total:members.length}},
   redact:{audienceId:a.audienceId,schema:['EMAIL','PHONE'],...counts,hashing:'SHA-256 of the trimmed lowercase email and of the phone digits with country code'},idKey:'audience_id',readback:'id,name,subtype,operation_status',
   scope:async()=>{const audience=await owned(a.audienceId,a.adAccountId,'id,account_id,subtype');if(audience.subtype!=='CUSTOM')throw new Error('Only a customer-list (CUSTOM) audience takes uploaded people. Nothing was uploaded.');}};
 });
 // One pixel per ad account through this edge: Meta answers 6200 when one
 // exists. Reading first avoids a refused POST and points to the one to reuse.
 register('meta_create_pixel','Create the Meta Pixel (dataset) of the selected ad account, to measure website conversions. Meta allows one pixel created per ad account through this edge: when one exists, it is returned for reuse and nothing is created. Installs no website code and sends no event; the returned pixel ID is public.',{name:name.describe('Exact pixel name, for example the website it measures.')},a=>({path:`act_${act(a.adAccountId)}/adspixels`,payload:{name:a.name},scope:async()=>{
  await account(a.adAccountId);
  const existing=await graph(`act_${act(a.adAccountId)}/adspixels`,'GET',{fields:'id,name',limit:5});
  const pixels=Array.isArray(existing.data)?existing.data.filter((p:Row)=>has(p?.id)):[];
  if(pixels.length)throw Object.assign(new Error(`This ad account already has a pixel (${pixels.map((p:Row)=>`${p.id}${p.name?` "${p.name}"`:''}`).join(', ')}). Reuse it; nothing was created.`),{outcome:'not_applied',existingPixels:pixels.map((p:Row)=>({id:String(p.id),name:p.name}))});
 },readback:'id,name,creation_time,is_created_by_business,owner_business{id}'}));
 // A/B test of campaigns or ad sets of this account (Marketing API split testing): created on the account's Business.
 // The campaigns keep their own status: a study of paused campaigns spends nothing. A Lift study is set up with Meta.
 register('meta_create_ad_study','Create a Meta A/B test (split test) comparing 2 to 10 cells of campaigns or ad sets of this ad account, with each cell\'s share of the audience summing to 100. Created on the ad account\'s Business; the campaigns keep their own status and budgets, so paused campaigns spend nothing. Conversion Lift studies are set up with Meta and are not created here.',{
  name,description:z.string().trim().max(1000).optional().describe('What the test compares.'),
  level:z.enum(['campaigns','adsets']).describe('What each cell holds: campaigns or ad sets of this ad account.'),
  startTime:date.describe('Start of the test, ISO 8601 with UTC offset, in the future.'),endTime:date.describe('End of the test, ISO 8601 with UTC offset, after the start.'),
  cells:z.array(z.object({name:name.describe('Cell name.'),treatmentPercentage:z.number().int().min(1).max(99).describe('Share of the audience in this cell.'),ids:z.array(id).min(1).max(100).describe('Campaign or ad set IDs of the cell.')}).strict()).min(2).max(10).describe('The cells; their shares sum to 100 and no entity is in two cells.'),
 },async a=>{
  const cells=a.cells as {name:string;treatmentPercentage:number;ids:string[]}[];
  if(cells.reduce((n,c)=>n+c.treatmentPercentage,0)!==100)throw new Error('The cells\' treatmentPercentage must sum to 100. Nothing was created.');
  const ids=cells.flatMap(c=>c.ids);if(new Set(ids).size!==ids.length)throw new Error('An entity is in two cells. Nothing was created.');
  const start=Date.parse(String(a.startTime)),end=Date.parse(String(a.endTime));
  if(!(end>start))throw new Error('endTime must be after startTime. Nothing was created.');
  if(start<Date.now())throw new Error('startTime must be in the future. Nothing was created.');
  // The preview stays local: the account's Business is read only to apply.
  const business=a.confirm||a.validateOnly?obj((await account(String(a.adAccountId),true)).business).id as string|undefined:`<Business of act_${act(String(a.adAccountId))}>`;
  // Meta creates studies on a Business only: the ad account's own edge refuses it (100/33).
  if(!business)throw new Error('This ad account is not in a Business Manager, and Meta creates A/B tests only on a Business. Add the ad account to a Business in Meta Business Suite, then retry. Nothing was created.');
  return {path:`${business}/ad_studies`,payload:clean({name:a.name,description:a.description,type:'SPLIT_TEST',start_time:Math.floor(start/1000),end_time:Math.floor(end/1000),
   cells:cells.map(c=>({name:c.name,treatment_percentage:c.treatmentPercentage,[String(a.level)]:c.ids}))}),
   scope:async()=>{for(const entity of ids)await owned(entity,String(a.adAccountId));},readback:'id,name,type,start_time,end_time'};
 });
 register('meta_create_product_set','Create a filtered product set in a catalog owned by the same Business as the selected ad account. Never publishes to Shops.',{catalogId:id,name,filter:json},a=>({path:`${a.catalogId}/product_sets`,payload:{name:a.name,filter:a.filter},scope:()=>catalog(a.catalogId,a.adAccountId),readback:'id,name,filter'}));
 register('meta_update_product_set','Replace a product set filter or rename it. Catalog ownership and set membership are checked before writing.',{catalogId:id,productSetId:id,name:name.optional(),filter:json.optional()},a=>{
  const payload=clean({name:a.name,filter:a.filter});if(!Object.keys(payload).length)throw new Error('No product set change supplied.');
  return {path:a.productSetId,payload,scope:async()=>{await catalog(a.catalogId,a.adAccountId);const set=await graph(a.productSetId,'GET',{fields:'id,product_catalog{id}'});if(String(set.product_catalog?.id)!==a.catalogId)throw new Error('Product set does not belong to the declared catalog.');},readback:'id,name,filter'};
 });
 register('meta_batch_catalog_items','Create or update up to 50 catalog products by retailer_id. Returns asynchronous batch handles; acceptance is not completion. No deletion or automatic upsert.',{catalogId:id,requests:z.array(z.object({method:z.enum(['CREATE','UPDATE']),retailer_id:z.string().min(1).max(100),data:json}).strict()).min(1).max(50)},a=>({path:`${a.catalogId}/batch`,payload:{requests:a.requests,allow_upsert:false},scope:()=>catalog(a.catalogId,a.adAccountId),async:true}));
 registerMetaNativeWrites({graph,read:()=>undefined,register,account,catalog});
}

/** Legacy mutations also need an account/object ownership check: an account
 * parameter alone must not authorize a node owned by a different client. */
export async function verifyMetaWriteScope(config:Record<string,string>,a:Row):Promise<void>{
 accountId.parse(a.adAccountId);
 const get=async(node:string,fields:string)=>{
  const response=await fetch(`https://graph.facebook.com/${config.apiVersion||'v26.0'}/${node}?fields=${encodeURIComponent(fields)}`,{headers:{authorization:`Bearer ${config.accessToken}`},signal:AbortSignal.timeout(30000),redirect:"error"});
  let data:Row;try{data=await readBoundedJson<Row>(response);}catch{throw new Error('Cannot verify the Meta target scope. Nothing was changed.');}
  if(!response.ok||!data||data.error){const rateLimited=metaRateLimited(response.status,data,response.headers);throw Object.assign(new Error('Cannot verify the Meta target scope. Nothing was changed.'),rateLimited?{rateLimited}:{});}
  return data;
 };
 const info=await get(`act_${act(a.adAccountId)}`,'id,currency');
 if(a.currency&&info.currency!==a.currency)throw new Error(`Account currency is ${info.currency}, not ${a.currency}. Nothing was changed.`);
 const target=a.adId||a.adSetId||a.campaignId||a.creativeId;
 if(target){id.parse(target);const entity=await get(target,'id,account_id');if(String(entity.account_id)!==act(a.adAccountId))throw new Error('The target belongs to a different ad account. Nothing was changed.');}
}
