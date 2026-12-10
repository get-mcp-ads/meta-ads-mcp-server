/**
 * meta-ads-mcp-server: an open-source MCP server for the Facebook (Meta) Ads API.
 * Copyright 2026 GetMCPAds. https://www.getmcpads.com
 * SPDX-License-Identifier: Apache-2.0
 */
import {z} from 'zod';
import type {ToolShape} from '../../tool-quality.js';

type Row=Record<string,any>;
type Method='GET'|'POST'|'DELETE';
type Plan={path:string,payload:Row,method?:'POST'|'DELETE',scope?:()=>Promise<unknown>,checkInPreview?:boolean,readback?:string,readbackPath?:string,validate?:boolean,async?:boolean};
export type MetaNativeHelpers={
 graph:(path:string,method:Method,data?:Row)=>Promise<Row>,
 read:(name:string,description:string,shape:ToolShape,fn:(a:Row)=>Promise<unknown>)=>void,
 register:(name:string,description:string,shape:ToolShape,build:(a:Row)=>Plan|Promise<Plan>)=>void,
 account:(adAccountId:string,includeBusiness?:boolean)=>Promise<Row>,
 catalog:(catalogId:string,adAccountId:string)=>Promise<void>,
};

export const META_NATIVE_WRITES=[
 'meta_apply_recommendation',
 'meta_create_catalog','meta_update_catalog','meta_delete_catalog','meta_delete_catalog_items','meta_delete_product_set',
 'meta_create_product_feed','meta_update_product_feed','meta_delete_product_feed','meta_upload_product_feed',
 'meta_create_feed_rule','meta_connect_catalog_event_sources',
 'meta_update_dataset_settings','meta_create_custom_conversion',
] as const;

const id=z.string().regex(/^\d+$/,'Use a numeric Meta ID');
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/,'Use YYYY-MM-DD');
const json=z.record(z.string(), z.unknown());
const name=z.string().trim().min(1).max(400);
const act=(v:string)=>v.replace(/^act_/,'');
const obj=(v:unknown):Row=>v&&typeof v==='object'&&!Array.isArray(v)?v as Row:{};
const list=(v:unknown):Row[]=>Array.isArray(obj(v).data)?obj(v).data:[];
const num=(v:unknown)=>{const n=Number(v);return Number.isFinite(n)?n:0;};
const clean=(v:Row):Row=>Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined));
const ratio=(a:number,b:number,scale=1)=>b>0?Math.round(a/b*scale*10000)/10000:null;
const DAY_MS=86_400_000;
const iso=(t:number)=>new Date(t).toISOString().slice(0,10);

export const SPEND_RAISING_RECOMMENDATIONS=new Set(['BUDGET_LIMITED','SCALE_GOOD_CAMPAIGN']);
export const RANKING_FOCUS:Record<string,string>={
 quality_ranking:'Perceived quality of the creative compared with ads competing for the same audience.',
 engagement_rate_ranking:'Expected engagement rate compared with ads competing for the same audience.',
 conversion_rate_ranking:'Expected conversion rate compared with ads with the same optimization goal competing for the same audience.',
};
const RANKS=['ABOVE_AVERAGE','AVERAGE','BELOW_AVERAGE_35','BELOW_AVERAGE_20','BELOW_AVERAGE_10','UNKNOWN'];
export const FUNNEL_STEPS:[string,string[]][]=[
 ['link_click',['link_click']],
 ['landing_page_view',['landing_page_view','omni_landing_page_view']],
 ['view_content',['omni_view_content','offsite_conversion.fb_pixel_view_content']],
 ['add_to_cart',['omni_add_to_cart','offsite_conversion.fb_pixel_add_to_cart']],
 ['initiate_checkout',['omni_initiated_checkout','offsite_conversion.fb_pixel_initiate_checkout']],
 ['purchase',['omni_purchase','offsite_conversion.fb_pixel_purchase']],
 ['lead',['lead','offsite_conversion.fb_pixel_lead']],
];
const LEARNING_EVENTS_PER_WEEK=50;

export function actionValue(rows:unknown,type:string):number{
 return (Array.isArray(rows)?rows:[]).filter((r:Row)=>r?.action_type===type).reduce((s:number,r:Row)=>s+num(r.value),0);
}
export function firstAction(rows:unknown,types:string[]):{type:string|null,value:number}{
 for(const t of types){const v=actionValue(rows,t);if(v>0)return {type:t,value:v};}
 return {type:null,value:0};
}
export function metrics(r:Row,resultType:string):Row{
 const spend=num(r.spend),impressions=num(r.impressions),linkClicks=num(r.inline_link_clicks),results=actionValue(r.actions,resultType),value=actionValue(r.action_values,resultType);
 return {spend,impressions,linkClicks,results,value,
  cpc:ratio(spend,linkClicks),cpm:ratio(spend,impressions,1000),ctr:ratio(linkClicks,impressions,100),
  costPerResult:ratio(spend,results),roas:ratio(value,spend),conversionRate:ratio(results,linkClicks,100)};
}
export function sumRows(rows:Row[]):Row{
 const acc:Row={spend:0,impressions:0,inline_link_clicks:0,actions:[],action_values:[]};
 for(const r of rows){acc.spend+=num(r.spend);acc.impressions+=num(r.impressions);acc.inline_link_clicks+=num(r.inline_link_clicks);
  acc.actions.push(...(Array.isArray(r.actions)?r.actions:[]));acc.action_values.push(...(Array.isArray(r.action_values)?r.action_values:[]));}
 return acc;
}
export const LOWER_IS_BETTER=new Set(['cpc','cpm','costPerResult']);
const TREND_METRICS=['spend','results','cpc','cpm','ctr','costPerResult','roas','conversionRate'];
export function change(current:number|null,previous:number|null):number|null{
 if(current===null||previous===null||previous===0)return null;
 return Math.round((current-previous)/Math.abs(previous)*10000)/10000;
}
/** Yesterday in the ad account time zone, the last complete day of its reports. Falls back to UTC when the zone is unknown. */
export function yesterdayIn(zone?:string,now=Date.now()):string{
 if(!zone)return iso(now-DAY_MS);
 try{return iso(Date.parse(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)))-DAY_MS);}
 catch{return iso(now-DAY_MS);}
}
/** Actions counted as the result when none is given, first one the period has. Never added together. */
export const RESULT_CANDIDATES=['omni_purchase','lead','omni_complete_registration'];
export function resultTypeOf(rows:Row[],given?:string):{type:string,source:'given'|'auto',note?:string}{
 if(given)return {type:given,source:'given'};
 for(const t of RESULT_CANDIDATES)if(rows.some(r=>actionValue(r.actions,t)>0))return {type:t,source:'auto'};
 return {type:'omni_purchase',source:'auto',note:'No purchase, lead or registration over this period, so results are 0. Pass resultActionType to count another action.'};
}
export function window(a:Row,defaultDays:number,now=Date.now(),zone?:string):{since:string,until:string,days:number,previous:{since:string,until:string}}{
 const until=a.until??yesterdayIn(zone,now),since=a.since??iso(Date.parse(until)-(defaultDays-1)*DAY_MS);
 const days=Math.round((Date.parse(until)-Date.parse(since))/DAY_MS)+1;
 if(!(days>=1))throw new Error('until must be on or after since.');
 if(days>90)throw new Error('Use a period of 90 days or less.');
 const prevUntil=iso(Date.parse(since)-DAY_MS);
 return {since,until,days,previous:{since:iso(Date.parse(prevUntil)-(days-1)*DAY_MS),until:prevUntil}};
}
export function detectAnomalies(series:Row[],o:{recentDays:number,minSpend:number,threshold:number,minChange:number}):Row[]{
 const out:Row[]=[];
 const byEntity=new Map<string,Row[]>();
 for(const r of series){const k=String(r.entityId);if(!byEntity.has(k))byEntity.set(k,[]);byEntity.get(k)!.push(r);}
 for(const [entityId,rows] of byEntity){
  rows.sort((x,y)=>String(x.date).localeCompare(String(y.date)));
  const recent=rows.slice(-o.recentDays),baseline=rows.slice(0,-o.recentDays);
  if(baseline.length<7||!recent.length)continue;
  const baseSpend=baseline.reduce((s,r)=>s+num(r.spend),0)/baseline.length;
  if(baseSpend<o.minSpend)continue;
  for(const m of ['spend','results','cpm','ctr','cpc','costPerResult','roas']){
   const b=baseline.map(r=>r[m]).filter((v:unknown)=>typeof v==='number') as number[];
   const c=recent.map(r=>r[m]).filter((v:unknown)=>typeof v==='number') as number[];
   if(b.length<7||!c.length)continue;
   const mean=b.reduce((s,v)=>s+v,0)/b.length,sd=Math.sqrt(b.reduce((s,v)=>s+(v-mean)**2,0)/(b.length-1));
   const cur=c.reduce((s,v)=>s+v,0)/c.length,rel=change(cur,mean);
   const z=sd>0?(cur-mean)/sd:null;
   if(z===null||Math.abs(z)<o.threshold||rel===null||Math.abs(rel)<o.minChange)continue;
   const worse=LOWER_IS_BETTER.has(m)?cur>mean:m==='spend'?null:cur<mean;
   out.push({entityId,entityName:rows[rows.length-1].entityName,metric:m,baselineMean:Math.round(mean*10000)/10000,recentMean:Math.round(cur*10000)/10000,change:rel,zScore:Math.round(z*100)/100,
    direction:cur>mean?'up':'down',assessment:worse===null?'neutral':worse?'worse':'better'});
  }
 }
 return out.sort((x,y)=>Math.abs(y.zScore)-Math.abs(x.zScore));
}

export function registerMetaNativeReads(h:MetaNativeHelpers):void{
 const {graph,read,account}=h;
 async function pages(path:string,params:Row,max=10):Promise<{rows:Row[],complete:boolean}>{
  const rows:Row[]=[];let after:string|undefined;
  for(let i=0;i<max;i++){
   const r=await graph(path,'GET',clean({...params,after}));rows.push(...list(r));
   const p=obj(r.paging),next=obj(p.cursors).after;
   if(!p.next||typeof next!=='string'||next===after)return {rows,complete:true};
   after=next;
  }
  return {rows,complete:false};
 }
 async function attempt(path:string,fieldSets:string[],extra:Row={}):Promise<{value?:Row,error?:string}>{
  let error:string|undefined;
  for(const fields of fieldSets){try{return {value:await graph(path,'GET',{...extra,fields})};}catch(e){error=(e as Error).message.slice(0,300);}}
  return {error};
 }
 async function businessOf(adAccountId:string):Promise<string|undefined>{
  const a=await account(adAccountId,true);return obj(a.business).id?String(obj(a.business).id):undefined;
 }
 async function catalogReadable(catalogId:string,adAccountId:string):Promise<Row>{
  const [business,cat]=await Promise.all([businessOf(adAccountId),graph(catalogId,'GET',{fields:'id,name,vertical,product_count,feed_count,business{id,name}'})]);
  if(!business)throw new Error('This ad account is not in a Business Manager, so no catalog can be tied to it.');
  if(String(obj(cat.business).id)===business)return cat;
  const shared=await pages(`${business}/client_product_catalogs`,{fields:'id',limit:100},5);
  if(shared.rows.some(r=>String(r.id)===catalogId))return cat;
  throw new Error('This catalog is neither owned by nor shared with the Business of the selected ad account.');
 }
 async function pixelReadable(pixelId:string,adAccountId:string):Promise<void>{
  const own=await pages(`act_${act(adAccountId)}/adspixels`,{fields:'id',limit:100},5);
  if(own.rows.some(r=>String(r.id)===pixelId))return;
  const [business,pixel]=await Promise.all([businessOf(adAccountId),graph(pixelId,'GET',{fields:'id,owner_business{id}'}).catch(()=>({} as Row))]);
  if(business&&String(obj(pixel.owner_business).id??'')===business)return;
  throw new Error('This pixel is not connected to the selected ad account nor owned by its Business.');
 }
 async function insights(adAccountId:string,params:Row,max=10){
  return pages(`act_${act(adAccountId)}/insights`,{limit:500,...params},max);
 }
 const zoneOf=(adAccountId:string)=>graph(`act_${act(adAccountId)}`,'GET',{fields:'timezone_name'}).then(r=>typeof r.timezone_name==='string'?r.timezone_name:undefined).catch(()=>undefined);
 const period={since:day.optional().describe('First day, YYYY-MM-DD, in the ad account time zone.'),until:day.optional().describe('Last day, YYYY-MM-DD. Defaults to yesterday in the ad account time zone.')};
 const resultType=z.string().min(1).max(120).optional().describe('Exact action_type counted as a result, for example omni_purchase, lead or offsite_conversion.fb_pixel_purchase. Default: the first of omni_purchase, lead, omni_complete_registration the period has. Never several overlapping purchase types.');

 read('meta_get_opportunity_score','Read the opportunity score (0 to 100) of the ad account and the recommendations Meta generated for it: type, level, objects concerned, estimated lift, points gained and the Ads Manager link. Meta may return fewer recommendations through the API than Ads Manager shows. Apply one with meta_apply_recommendation.',{
  stages:z.array(z.enum(['mfr','pcr'])).max(2).optional().describe('mfr: mid-flight recommendations on running objects; pcr: pre-create guidance.'),
  names:z.array(z.string().regex(/^[a-z0-9_]+$/)).max(20).optional().describe('Recommendation names in lowercase snake case, for example fragmentation.'),
 },async a=>{
  const [score,recs]=await Promise.all([
   attempt(`act_${act(a.adAccountId)}`,['opportunity_score']),
   graph(`act_${act(a.adAccountId)}/recommendations`,'GET',clean({recommendation_stages:a.stages,recommendation_names:a.names})),
  ]);
  const items=list(recs).flatMap(r=>Array.isArray(r.recommendations)?r.recommendations:[r]).map((r:Row)=>{
   const content=obj(r.recommendation_content);
   const type=r.type??r.recommendation_name;
   return clean({signature:r.recommendation_signature,type,stage:r.recommendation_stage,level:r.level,objectIds:r.object_ids,
    liftEstimate:content.lift_estimate??r.lift_estimate,body:content.body??r.body,opportunityScoreLift:num(content.opportunity_score_lift??r.opportunity_score_lift)||undefined,
    url:r.url,time:r.recommendation_time,raisesSpend:SPEND_RAISING_RECOMMENDATIONS.has(String(type).toUpperCase())||undefined});
  }).sort((x,y)=>num(y.opportunityScoreLift)-num(x.opportunityScoreLift));
  return {adAccountId:`act_${act(a.adAccountId)}`,opportunityScore:score.value&&score.value.opportunity_score!==undefined?num(score.value.opportunity_score):null,
   ...(score.error?{scoreUnavailable:score.error}:{}),recommendations:items,count:items.length,
   note:'Points are Meta estimates of the score gained by applying each recommendation, not a promise of results.'};
 });

 read('meta_get_auction_rankings','Rank the ads of the ad account on Meta\'s three auction diagnostics (quality, engagement rate, conversion rate) against ads competing for the same audience, with their spend, and say where the account loses: creative quality, expected engagement or expected conversion. Meta only ranks ads with about 500 impressions or more over the period; the others are UNKNOWN.',{
  ...period,limit:z.number().int().min(1).max(200).optional().describe('Ads returned, by spend. Default 50.'),
  campaignIds:z.array(id).max(50).optional().describe('Restrict to these campaigns.'),
 },async a=>{
  const w=window(a,28,Date.now(),a.until?undefined:await zoneOf(a.adAccountId));
  const filtering=a.campaignIds?[{field:'campaign.id',operator:'IN',value:a.campaignIds}]:undefined;
  const {rows,complete}=await insights(a.adAccountId,clean({level:'ad',time_range:{since:w.since,until:w.until},fields:'ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,quality_ranking,engagement_rate_ranking,conversion_rate_ranking',filtering}),6);
  rows.sort((x,y)=>num(y.spend)-num(x.spend));
  const totalSpend=rows.reduce((s,r)=>s+num(r.spend),0);
  const summary:Row={};
  for(const k of Object.keys(RANKING_FOCUS)){
   const counts:Row=Object.fromEntries(RANKS.map(r=>[r,0])),spend:Row=Object.fromEntries(RANKS.map(r=>[r,0]));
   for(const r of rows){const v=RANKS.includes(r[k])?r[k]:'UNKNOWN';counts[v]++;spend[v]+=num(r.spend);}
   const below=['BELOW_AVERAGE_35','BELOW_AVERAGE_20','BELOW_AVERAGE_10'].reduce((s,v)=>s+spend[v],0);
   summary[k]={meaning:RANKING_FOCUS[k],ads:counts,spendShareBelowAverage:ratio(below,totalSpend)};
  }
  const weakest=Object.entries(summary).sort((x,y)=>num(y[1].spendShareBelowAverage)-num(x[1].spendShareBelowAverage))[0];
  const ads=rows.slice(0,a.limit??50).map(r=>({adId:r.ad_id,adName:r.ad_name,adSetName:r.adset_name,campaignName:r.campaign_name,spend:num(r.spend),impressions:num(r.impressions),
   quality:r.quality_ranking??'UNKNOWN',engagement:r.engagement_rate_ranking??'UNKNOWN',conversion:r.conversion_rate_ranking??'UNKNOWN',
   belowAverage:Object.keys(RANKING_FOCUS).filter(k=>String(r[k]??'').startsWith('BELOW_AVERAGE'))}));
  return {period:{since:w.since,until:w.until},adsRead:rows.length,complete,summary,
   weakestDiagnostic:weakest&&num(weakest[1].spendShareBelowAverage)>0?{diagnostic:weakest[0],spendShareBelowAverage:weakest[1].spendShareBelowAverage}:null,ads,
   note:'Rankings compare an ad with others competing for the same audience. They are diagnostics, not auction inputs.'};
 });

 read('meta_get_performance_trend','Track how CPC, CPM, cost per result, ROAS, CTR and conversion rate move over a period, day by day or week by week, at account, campaign or ad set level, with totals compared with the previous period of the same length. Ratios are recomputed from sums, never averaged.',{
  ...period,level:z.enum(['account','campaign','adset']).optional().describe('Default account.'),ids:z.array(id).max(20).optional().describe('Campaign or ad set IDs for those levels.'),
  granularity:z.enum(['day','week']).optional().describe('Default day.'),resultActionType:resultType,
 },async a=>{
  const w=window(a,28,Date.now(),a.until?undefined:await zoneOf(a.adAccountId)),level=a.level??'account';
  if(level!=='account'&&!a.ids?.length)throw new Error('Pass ids for campaign or ad set level.');
  const filtering=level==='account'?undefined:[{field:`${level==='campaign'?'campaign':'adset'}.id`,operator:'IN',value:a.ids}];
  const fields=`${level==='account'?'':`${level}_id,${level}_name,`}spend,impressions,inline_link_clicks,actions,action_values`;
  const [cur,prev]=await Promise.all([
   insights(a.adAccountId,clean({level,time_range:{since:w.since,until:w.until},time_increment:1,fields,filtering})),
   insights(a.adAccountId,clean({level,time_range:w.previous,fields,filtering}),3),
  ]);
  const picked=resultTypeOf(cur.rows,a.resultActionType),type=picked.type;
  const bucket=(d:string)=>a.granularity==='week'?iso(Date.parse(w.since)+Math.floor((Date.parse(d)-Date.parse(w.since))/(7*DAY_MS))*7*DAY_MS):d;
  const entities=new Map<string,{name:unknown,buckets:Map<string,Row[]>,all:Row[]}>();
  for(const r of cur.rows){
   const key=level==='account'?'account':String(r[`${level}_id`]);
   if(!entities.has(key))entities.set(key,{name:level==='account'?undefined:r[`${level}_name`],buckets:new Map(),all:[]});
   const e=entities.get(key)!,b=bucket(String(r.date_start));
   if(!e.buckets.has(b))e.buckets.set(b,[]);e.buckets.get(b)!.push(r);e.all.push(r);
  }
  const prevBy=new Map<string,Row[]>();
  for(const r of prev.rows){const key=level==='account'?'account':String(r[`${level}_id`]);if(!prevBy.has(key))prevBy.set(key,[]);prevBy.get(key)!.push(r);}
  const result=[...entities.entries()].map(([key,e])=>{
   const current=metrics(sumRows(e.all),type),previous=prevBy.has(key)?metrics(sumRows(prevBy.get(key)!),type):null;
   return clean({id:level==='account'?undefined:key,name:e.name,current,previous,
    change:Object.fromEntries(TREND_METRICS.map(m=>[m,previous?change(current[m],previous[m]):null])),
    better:Object.fromEntries(TREND_METRICS.filter(m=>m!=='spend'&&m!=='results').map(m=>{const c=previous?change(current[m],previous[m]):null;return [m,c===null||c===0?null:LOWER_IS_BETTER.has(m)?c<0:c>0];})),
    series:[...e.buckets.entries()].sort(([x],[y])=>x.localeCompare(y)).map(([d,rows])=>({start:d,...metrics(sumRows(rows),type)}))});
  });
  return {period:{since:w.since,until:w.until,days:w.days},previousPeriod:w.previous,level,granularity:a.granularity??'day',resultActionType:type,resultActionTypeSource:picked.source,
   entities:result,complete:cur.complete&&prev.complete,note:[picked.note,'Missing days had no delivery. Days are in the ad account time zone.'].filter(Boolean).join(' ')};
 });

 read('meta_detect_anomalies','Detect unusual moves in Meta performance: compares the last days of each campaign (or the whole account) with its own daily baseline and lists the metrics that moved far beyond their usual variation (spend, results, CPM, CTR, CPC, cost per result, ROAS), most unusual first. A statistical deviation, not a cause: check the change history and delivery before acting.',{
  baselineDays:z.number().int().min(7).max(60).optional().describe('Days of baseline before the recent window. Default 28.'),
  recentDays:z.number().int().min(1).max(7).optional().describe('Recent days compared with the baseline. Default 3.'),
  level:z.enum(['account','campaign']).optional().describe('Default campaign.'),
  minDailySpend:z.number().min(0).optional().describe('Ignore entities whose baseline daily spend is below this, in account currency. Default 0.'),
  threshold:z.number().min(1).max(5).optional().describe('Standard deviations from the baseline mean. Default 2.'),
  resultActionType:resultType,
 },async a=>{
  const recent=a.recentDays??3,baseline=a.baselineDays??28,level=a.level??'campaign';
  const until=yesterdayIn(await zoneOf(a.adAccountId)),since=iso(Date.parse(until)-(recent+baseline-1)*DAY_MS);
  const {rows,complete}=await insights(a.adAccountId,{level,time_range:{since,until},time_increment:1,fields:`${level==='account'?'':'campaign_id,campaign_name,'}spend,impressions,inline_link_clicks,actions,action_values`},12);
  const picked=resultTypeOf(rows,a.resultActionType),type=picked.type;
  const series=rows.map(r=>({entityId:level==='account'?`act_${act(a.adAccountId)}`:r.campaign_id,entityName:level==='account'?undefined:r.campaign_name,date:r.date_start,...metrics(r,type)}));
  const anomalies=detectAnomalies(series,{recentDays:recent,minSpend:a.minDailySpend??0,threshold:a.threshold??2,minChange:0.25});
  return {window:{baseline:{since,until:iso(Date.parse(until)-recent*DAY_MS)},recent:{since:iso(Date.parse(until)-(recent-1)*DAY_MS),until}},level,resultActionType:type,resultActionTypeSource:picked.source,
   entitiesRead:new Set(series.map(s=>s.entityId)).size,complete,anomalies,count:anomalies.length,
   note:(picked.note?picked.note+' ':'')+'assessment says whether the move is good or bad for the advertiser; spend moves are neutral. Low-volume entities swing more: read zScore with the volumes.'};
 });

 read('meta_get_advertiser_context','Summarize the business context of the ad account to choose the right optimization goal: Business and currency, where the last 30 days of spend went by objective, what running ad sets optimize for, the conversion funnel from link clicks to purchases or leads, pixels and catalogs, and whether each optimization event has enough weekly volume for Meta\'s learning phase.',{},async a=>{
  const acc=`act_${act(a.adAccountId)}`;
  const info=await graph(acc,'GET',{fields:'id,name,currency,timezone_name,account_status,business{id,name}'});
  const until=yesterdayIn(typeof info.timezone_name==='string'?info.timezone_name:undefined),since=iso(Date.parse(until)-29*DAY_MS);
  const [byCampaign,total,adsets,pixels]=await Promise.all([
   insights(a.adAccountId,{level:'campaign',time_range:{since,until},fields:'campaign_id,objective,spend'},4),
   insights(a.adAccountId,{level:'account',time_range:{since,until},fields:'spend,impressions,inline_link_clicks,actions,action_values'},1),
   pages(`${acc}/adsets`,{fields:'id,optimization_goal,promoted_object,campaign{objective}',effective_status:['ACTIVE'],limit:200},3).catch(()=>({rows:[] as Row[],complete:false})),
   pages(`${acc}/adspixels`,{fields:'id,name,last_fired_time',limit:100},2).catch(()=>({rows:[] as Row[],complete:false})),
  ]);
  const business=obj(info.business).id?String(obj(info.business).id):undefined;
  const catalogs=business?await pages(`${business}/owned_product_catalogs`,{fields:'id,name,vertical,product_count',limit:25},1).catch(()=>({rows:[] as Row[],complete:false})):{rows:[] as Row[],complete:true};
  const spend=byCampaign.rows.reduce((s,r)=>s+num(r.spend),0);
  const objectives:Row={};for(const r of byCampaign.rows){const k=String(r.objective??'UNKNOWN');objectives[k]=(objectives[k]??0)+num(r.spend);}
  const t=total.rows[0]??{};
  const funnel=FUNNEL_STEPS.map(([step,types])=>{const f=firstAction(t.actions,types);return {step,actionType:f.type,count:f.value};}).filter(s=>s.count>0);
  const goals:Row={};
  for(const s of adsets.rows){const event=obj(s.promoted_object).custom_event_type;const k=[s.optimization_goal,event].filter(Boolean).join(':');goals[k]=(goals[k]??0)+1;}
  const volume=(event:string)=>{const step=FUNNEL_STEPS.find(([k])=>k===event);return step?firstAction(t.actions,step[1]).value:0;};
  const learning=Object.entries(goals).map(([goal,count])=>{
   const event=String(goal.split(':')[1]??'').toLowerCase();
   const map:Row={purchase:'purchase',add_to_cart:'add_to_cart',initiated_checkout:'initiate_checkout',lead:'lead',content_view:'view_content'};
   if(!map[event])return {goal,adSets:count};
   const weekly=Math.round(volume(map[event])/30*7*10)/10,perAdSet=Math.round(weekly/Number(count)*10)/10;
   return {goal,adSets:count,weeklyEvents:weekly,weeklyEventsPerAdSet:perAdSet,enoughForLearning:perAdSet>=LEARNING_EVENTS_PER_WEEK};
  });
  return {account:{id:info.id,name:info.name,currency:info.currency,timezone:info.timezone_name,status:info.account_status,business:info.business??null},
   last30Days:{since,until,spend,objectiveMix:Object.entries(objectives).map(([objective,s])=>({objective,spend:s,share:ratio(s,spend)})).sort((x,y)=>y.spend-x.spend)},
   funnel:funnel.map((s,i)=>({...s,rateFromPrevious:i?ratio(s.count,funnel[i-1].count,100):null})),
   runningOptimizationGoals:learning,
   signals:{pixels:pixels.rows.map(p=>({id:p.id,name:p.name,lastFired:p.last_fired_time??null})),catalogs:catalogs.rows},
   note:`Meta's learning phase needs about ${LEARNING_EVENTS_PER_WEEK} optimization events per ad set per week. Below that, consolidating ad sets or optimizing for an earlier funnel event usually stabilizes delivery.`};
 });

 read('meta_get_catalogs','List the product catalogs of the Business of the ad account (owned and shared), with vertical, product and feed counts, connected event sources, and which ones are ready for Advantage+ catalog (dynamic) ads, ranked.',{},async a=>{
  const business=await businessOf(a.adAccountId);
  if(!business)return {catalogs:[],note:'This ad account is not in a Business Manager: it has no catalog.'};
  const fields='id,name,vertical,product_count,feed_count,business{id,name},is_catalog_segment';
  const [owned,shared]=await Promise.all([pages(`${business}/owned_product_catalogs`,{fields,limit:100},3),pages(`${business}/client_product_catalogs`,{fields,limit:100},3).catch(()=>({rows:[] as Row[],complete:false}))]);
  const all:Row[]=[...owned.rows.map(c=>({...c,access:'owned'})),...shared.rows.filter(c=>!owned.rows.some(o=>o.id===c.id)).map(c=>({...c,access:'shared'}))];
  const ranked=await Promise.all(all.slice(0,25).map(async c=>{
   const sources=await graph(`${c.id}/external_event_sources`,'GET',{fields:'id,name',summary:'total_count'}).catch(()=>undefined);
   const eventSources=sources?list(sources).map(s=>({id:s.id,name:s.name})):null;
   const reasons=[c.vertical&&c.vertical!=='commerce'?`vertical ${c.vertical}`:null,num(c.product_count)>0?null:'no product',eventSources===null?'event sources unreadable':eventSources.length?null:'no connected pixel or app'].filter(Boolean);
   return {id:c.id,name:c.name,access:c.access,vertical:c.vertical,productCount:num(c.product_count),feedCount:num(c.feed_count),isSegment:c.is_catalog_segment===true,eventSources,
    dynamicAdsReady:reasons.length===0,blockers:reasons};
  }));
  ranked.sort((x,y)=>Number(y.dynamicAdsReady)-Number(x.dynamicAdsReady)||y.productCount-x.productCount);
  return {business,catalogs:ranked,count:all.length,complete:owned.complete&&all.length<=25,recommended:ranked.find(c=>c.dynamicAdsReady)?.id??null};
 });


 // Meta's catalog diagnostics nest one entry per event and source with up to 20 sample content IDs, and
 // its event stats one row per day, event and source: 226 000 characters on a real retail catalog.
 // Both are kept whole in substance: every issue and count, five samples, one total per event and source.
 const plain=(v:unknown)=>typeof v==='string'?v.replace(/<[^>]*>/g,' ').replace(/&#0?39;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ').trim():v;
 function compactDiagnostic(d:Row):Row{
  const sub=Array.isArray(d.diagnostics)?d.diagnostics as Row[]:[];
  return clean({type:d.type,severity:d.severity,title:plain(d.title),subtitle:plain(d.subtitle),affectedItems:num(d.number_of_affected_items),affectedChannels:d.affected_channels,
   issues:sub.map(x=>clean({type:x.type,description:plain(x.description),eventSource:x.event_source_id?clean({id:x.event_source_id,type:x.event_source_type}):undefined,event:x.event_name,
    affectedItems:x.number_of_affected_items===undefined?undefined:num(x.number_of_affected_items),samples:Array.isArray(x.sample_affected_items)?(x.sample_affected_items as unknown[]).slice(0,5):undefined,link:x.action_uri}))});
 }
 function eventTotals(rows:Row[]):Row{
  const by=new Map<string,Row>();let first='',last='';
  for(const r of rows){
   const src=obj(r.event_source),key=`${r.event}|${src.id}`;
   const t=by.get(key)??{event:r.event,eventSource:clean({id:src.id,type:src.source_type}),matchedContentIds:0,unmatchedContentIds:0,matchedOtherCatalogs:0};
   t.matchedContentIds=num(t.matchedContentIds)+num(r.total_matched_content_ids);t.unmatchedContentIds=num(t.unmatchedContentIds)+num(r.total_unmatched_content_ids);
   t.matchedOtherCatalogs=num(t.matchedOtherCatalogs)+num(r.total_content_ids_matched_other_catalogs);by.set(key,t);
   const d=String(r.date_start??'');if(d&&(!first||d<first))first=d;const e=String(r.date_stop??'');if(e>last)last=e;
  }
  const totals:Row[]=[...by.values()].map((t):Row=>({...t,matchRate:num(t.matchedContentIds)+num(t.unmatchedContentIds)>0?Math.round(10000*num(t.matchedContentIds)/(num(t.matchedContentIds)+num(t.unmatchedContentIds)))/10000:null}))
   .sort((x,y)=>num(y.unmatchedContentIds)-num(x.unmatchedContentIds));
  return {period:first?{since:first,until:last}:null,daysRead:new Set(rows.map(r=>r.date_start)).size,byEventAndSource:totals};
 }
 // Feed upload errors and warnings (invalid or too long values) are not in /diagnostics: they come from each feed's latest upload.
 async function feedUploadIssues(catalogId:string):Promise<{issues:Row[],error?:string}>{
  try{
   const feeds=list(await graph(`${catalogId}/product_feeds`,'GET',{fields:'id,name,latest_upload{id,end_time,error_count,warning_count}',limit:25}));
   const issues:Row[]=[];
   await Promise.all(feeds.map(async f=>{
    const up=obj(f.latest_upload);
    if(!up.id||num(up.error_count)+num(up.warning_count)===0)return;
    const errs=await attempt(`${up.id}/errors`,['summary,description,severity,total_count,error_type,affected_surfaces','summary,description,severity,total_count','summary,description,severity'],{limit:50});
    for(const e of list(errs.value))issues.push(clean({feedId:f.id,feedName:f.name,uploadId:up.id,uploadEnded:up.end_time,severity:e.severity,summary:plain(e.summary),description:plain(e.description),
     type:e.error_type,affectedItems:e.total_count===undefined?undefined:num(e.total_count),affectedSurfaces:e.affected_surfaces}));
   }));
   return {issues};
  }catch(e){return {issues:[],error:(e as Error).message.slice(0,300)};}
 }
 read('meta_get_catalog_diagnostics','Read the issues that limit a catalog\'s delivery: errors to fix, warnings and opportunities (missing or invalid attributes, image quality, policy, event source matching), with affected item counts and samples, plus the event match statistics that drive Advantage+ catalog ads health.',{
  catalogId:id,severities:z.array(z.enum(['MUST_FIX','OPPORTUNITY'])).optional().describe('MUST_FIX blocks delivery; OPPORTUNITY can improve it. Default both.'),
  types:z.array(z.enum(['AR_VISIBILITY_ISSUES','ATTRIBUTES_INVALID','ATTRIBUTES_MISSING','CATEGORY','CHECKOUT','DA_VISIBILITY_ISSUES','EVENT_SOURCE_ISSUES','IMAGE_QUALITY','LOW_QUALITY_TITLE_AND_DESCRIPTION','POLICY_VIOLATION','SHOPS_VISIBILITY_ISSUES'])).optional().describe('Issue types to keep. Default all.'),
 },async a=>{
  const cat=await catalogReadable(a.catalogId,a.adAccountId);
  const [diagnostics,stats,feedIssues]=await Promise.all([
   pages(`${a.catalogId}/diagnostics`,clean({severities:a.severities,types:a.types,limit:100}),3),
   graph(`${a.catalogId}/event_stats`,'GET',{}).then(r=>eventTotals(list(r))).catch(e=>({error:(e as Error).message.slice(0,300)})),
   a.severities||a.types?Promise.resolve(undefined):feedUploadIssues(a.catalogId),
  ]);
  const issues=diagnostics.rows.map(compactDiagnostic);
  return {catalog:{id:cat.id,name:cat.name,productCount:num(cat.product_count)},diagnostics:issues,count:issues.length,complete:diagnostics.complete,
   ...(feedIssues?{feedUploadIssues:feedIssues.issues,...(feedIssues.error?{feedUploadIssuesUnavailable:feedIssues.error}:{})}:{}),eventStats:stats,
   note:'Affected item counts are product variants. Never add counts across issues.'};
 });

 read('meta_get_catalog_feeds','List the data sources and feeds of a catalog (schedule, product count, latest upload), or read one feed with its recent uploads, their errors and its transformation rules.',{
  catalogId:id,feedId:id.optional().describe('Read this feed in detail.'),
 },async a=>{
  await catalogReadable(a.catalogId,a.adAccountId);
  const feedFields=['id,name,product_count,schedule,update_schedule,latest_upload,ingestion_source_type,deletion_enabled,country,default_currency,created_time','id,name,product_count,schedule,latest_upload','id,name'];
  const feeds=await graph(`${a.catalogId}/product_feeds`,'GET',{fields:feedFields[0],limit:100}).catch(()=>graph(`${a.catalogId}/product_feeds`,'GET',{fields:feedFields[2],limit:100}));
  if(!a.feedId){
   const sources=await graph(`${a.catalogId}/data_sources`,'GET',{ingestion_source_type:'ALL'}).then(list).catch(()=>null);
   return {catalogId:a.catalogId,feeds:list(feeds),dataSources:sources};
  }
  if(!list(feeds).some(f=>String(f.id)===a.feedId))throw new Error('This feed does not belong to this catalog.');
  const feed=await attempt(a.feedId,feedFields);
  const [uploads,rules]=await Promise.all([
   attempt(`${a.feedId}/uploads`,['id,start_time,end_time,url,input_method,error_count,warning_count,num_detected_items,num_deleted_items,num_invalid_items,num_persisted_items','id,start_time,end_time,url,error_count,warning_count','id,start_time,end_time'],{limit:10}),
   attempt(`${a.feedId}/rules`,['id,attribute,rule_type,params','id,attribute,rule_type']),
  ]);
  const latest=list(uploads.value)[0];
  const errors=latest&&num(latest.error_count)>0?await attempt(`${latest.id}/errors`,['summary,description,severity,samples','summary,description,severity'],{limit:25}):undefined;
  return {catalogId:a.catalogId,feed:feed.value??null,uploads:list(uploads.value),latestUploadErrors:errors?list(errors.value):[],rules:list(rules.value)};
 });

 read('meta_get_catalog_event_sources','Read the pixels and apps connected to a catalog and how well their events match its products (matched and unmatched content IDs by event and source), the signal Advantage+ catalog ads depend on.',{
  catalogId:id,byDevice:z.boolean().optional().describe('Break the statistics down by device type.'),
 },async a=>{
  await catalogReadable(a.catalogId,a.adAccountId);
  const [sources,stats]=await Promise.all([
   graph(`${a.catalogId}/external_event_sources`,'GET',{fields:'id,name',summary:'total_count'}),
   graph(`${a.catalogId}/event_stats`,'GET',clean({breakdowns:a.byDevice?['DEVICE_TYPE']:undefined})).catch(e=>({error:(e as Error).message.slice(0,300)})),
  ]);
  return {catalogId:a.catalogId,eventSources:list(sources),total:obj(sources.summary).total_count??list(sources).length,eventStats:Array.isArray(obj(stats).data)?eventTotals(list(stats)):stats};
 });

 read('meta_get_dataset_details','Read the configuration of a pixel (dataset): automatic advanced matching and its fields, first-party cookie, data use setting, availability, last event, owning Business, Conversions API usage, and Meta\'s dynamic ads checks on its events.',{
  pixelId:id.describe('Pixel (dataset) ID connected to the ad account or owned by its Business.'),
 },async a=>{
  await pixelReadable(a.pixelId,a.adAccountId);
  const [details,checks]=await Promise.all([
   attempt(a.pixelId,['id,name,owner_business{id,name},creation_time,last_fired_time,is_unavailable,enable_automatic_matching,automatic_matching_fields,first_party_cookie_status,data_use_setting,can_proxy,is_consolidated_container,event_time_max,event_time_min,match_rate_approx,last_upload_app,config','id,name,owner_business{id,name},creation_time,last_fired_time,is_unavailable,enable_automatic_matching,automatic_matching_fields,first_party_cookie_status,data_use_setting','id,name,last_fired_time']),
   attempt(`${a.pixelId}/da_checks`,['key,title,description,result,user_note,action_uri']),
  ]);
  return {pixel:details.value??null,...(details.error&&!details.value?{error:details.error}:{}),dynamicAdsChecks:list(checks.value),...(checks.error&&!checks.value?{dynamicAdsChecksUnavailable:checks.error}:{})};
 });

 read('meta_get_dataset_stats','Read the event volume a pixel received, aggregated by event, device type, browser, host, URL, match keys, detection method or event source (browser or server), over a recent window.',{
  pixelId:id.describe('Pixel (dataset) ID connected to the ad account or owned by its Business.'),
  aggregation:z.enum(['event','device_type','device_os','browser_type','host','url','match_keys','had_pii','pixel_fire','event_detection_method','event_source','custom_data_field','event_total_counts']).optional().describe('Default event.'),
  startTime:z.string().datetime({offset:true}).optional(),endTime:z.string().datetime({offset:true}).optional(),
  eventSource:z.enum(['WEB_ONLY','SERVER_ONLY']).optional().describe('Browser pixel events only, or Conversions API events only. Default both.'),event:z.string().max(100).optional().describe('Event name, required with custom_data_field.'),
 },async a=>{
  await pixelReadable(a.pixelId,a.adAccountId);
  if(a.aggregation==='custom_data_field'&&!a.event)throw new Error('custom_data_field needs event.');
  const r=await graph(`${a.pixelId}/stats`,'GET',clean({aggregation:a.aggregation??'event',start_time:a.startTime,end_time:a.endTime,event_source:a.eventSource,event:a.event}));
  return {pixelId:a.pixelId,aggregation:a.aggregation??'event',data:list(r)};
 });

 read('meta_get_dataset_quality','Read the quality of the events a pixel receives through the Conversions API, event by event: Event Match Quality score and the customer information keys that would raise it, event coverage versus the pixel, deduplication keys, data freshness, delay, value and currency issues, the additional conversions the Conversions API reports, and the ad sets that depend on each event.',{
  pixelId:id.describe('Pixel (dataset) ID connected to the ad account or owned by its Business.'),agentName:z.string().max(100).optional().describe('Restrict to events sent with this partner_agent.'),
 },async a=>{
  await pixelReadable(a.pixelId,a.adAccountId);
  const r=await attempt('dataset_quality',[
   'web{event_name,event_match_quality{composite_score,match_key_feedback,diagnostics},event_potential_aly_acr_increase,acr,event_coverage{percentage,goal_percentage,description},dedup_key_feedback,data_freshness,event_spend,event_ad_sets,value_diagnostics,event_delay}',
   'web{event_name,event_match_quality,acr,event_coverage,dedup_key_feedback,data_freshness}',
   'web{event_match_quality,event_name}',
  ],clean({dataset_id:a.pixelId,agent_name:a.agentName}));
  if(!r.value)throw new Error(r.error??'Meta returned no dataset quality.');
  const web=Array.isArray(r.value.web)?r.value.web:list(r.value);
  return {pixelId:a.pixelId,events:web,count:web.length,note:'Event Match Quality is scored from 0 to 10 for server events. Meta computes it on recent events; an event sent only by the browser pixel has no score.'};
 });

 read('meta_get_custom_conversions','List the custom conversions of the ad account: rule, event type, pixel, default value, archive state and last time they fired.',{
  includeArchived:z.boolean().optional().describe('Also list archived custom conversions.'),
 },async a=>{
  const {rows,complete}=await pages(`act_${act(a.adAccountId)}/customconversions`,{fields:'id,name,description,custom_event_type,rule,pixel{id,name},event_source_type,default_conversion_value,is_archived,is_unavailable,last_fired_time,creation_time',limit:100},5);
  const kept=a.includeArchived?rows:rows.filter(r=>r.is_archived!==true);
  return {customConversions:kept,count:kept.length,complete};
 });
}

export function registerMetaNativeWrites(h:MetaNativeHelpers):void{
 const {graph,register,account,catalog}=h;
 async function businessOf(adAccountId:string):Promise<string>{
  const b=obj((await account(adAccountId,true)).business).id;
  if(!b)throw new Error('This ad account is not in a Business Manager. Nothing was changed.');
  return String(b);
 }
 async function feedOf(catalogId:string,feedId:string):Promise<void>{
  const feeds=await graph(`${catalogId}/product_feeds`,'GET',{fields:'id',limit:100});
  if(!list(feeds).some(f=>String(f.id)===feedId))throw new Error('This feed does not belong to this catalog. Nothing was changed.');
 }
 async function pixelOwned(pixelId:string,adAccountId:string):Promise<void>{
  const own=await graph(`act_${act(adAccountId)}/adspixels`,'GET',{fields:'id',limit:100});
  if(list(own).some(p=>String(p.id)===pixelId))return;
  const [business,pixel]=await Promise.all([businessOf(adAccountId),graph(pixelId,'GET',{fields:'id,owner_business{id}'})]);
  if(String(obj(pixel.owner_business).id??'')!==business)throw new Error('This pixel is not connected to the selected ad account nor owned by its Business. Nothing was changed.');
 }
 async function eventSourceOwned(sourceId:string,adAccountId:string):Promise<'pixel'|'app'>{
  const own=await graph(`act_${act(adAccountId)}/adspixels`,'GET',{fields:'id',limit:100});
  if(list(own).some(p=>String(p.id)===sourceId))return 'pixel';
  const business=obj((await account(adAccountId,true)).business).id;
  const type=String(obj((await graph(sourceId,'GET',{fields:'id',metadata:1}).catch(()=>({} as Row))).metadata).type??'').toLowerCase();
  if(!type.includes('application')){
   const pixel=await graph(sourceId,'GET',{fields:'id,owner_business{id}'}).catch(()=>undefined);
   if(pixel){
    if(business&&String(obj(pixel.owner_business).id??'')===String(business))return 'pixel';
    throw new Error(`Pixel ${sourceId} is not connected to the selected ad account nor owned by its Business. Nothing was changed.`);
   }
  }
  const edges=[`act_${act(adAccountId)}/advertisable_applications`,...(business?[`${business}/owned_apps`,`${business}/client_apps`]:[])];
  const apps=await Promise.all(edges.map(e=>graph(e,'GET',{fields:'id',limit:200}).catch(()=>({} as Row))));
  if(apps.some(r=>list(r).some(a=>String(a.id)===sourceId)))return 'app';
  if(type.includes('application'))throw new Error(`App ${sourceId} is neither advertisable by the selected ad account nor owned by or shared with its Business. Nothing was changed.`);
  throw new Error(`Event source ${sourceId} is neither a pixel nor an app that the selected ad account or its Business can use. Nothing was changed.`);
 }
 const schedule=z.object({
  url:z.string().url().refine(u=>u.startsWith('https://')||u.startsWith('http://')||u.startsWith('ftp://')||u.startsWith('sftp://'),'Use an http(s) or (s)ftp feed URL').describe('Location of the feed file Meta fetches.'),
  interval:z.enum(['HOURLY','DAILY','WEEKLY','MONTHLY']),hour:z.number().int().min(0).max(23).optional(),minute:z.number().int().min(0).max(59).optional(),
  dayOfWeek:z.enum(['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY']).optional(),dayOfMonth:z.number().int().min(1).max(31).optional(),
  timezone:z.string().max(64).optional().describe('IANA time zone, for example Europe/Paris. Meta defaults to America/Los_Angeles.'),
 }).strict().describe('Recurring fetch. Feeds that need a login are configured in Commerce Manager: no credential is accepted here.');
 const nativeSchedule=(s?:Row)=>s?clean({url:s.url,interval:s.interval,hour:s.hour,minute:s.minute,day_of_week:s.dayOfWeek,day_of_month:s.dayOfMonth,timezone:s.timezone}):undefined;
 const checkSchedule=(s?:Row)=>{if(s&&s.interval!=='HOURLY'&&s.hour===undefined)throw new Error(`A ${s.interval.toLowerCase()} schedule needs hour.`);if(s?.interval==='WEEKLY'&&!s.dayOfWeek)throw new Error('A weekly schedule needs dayOfWeek.');};

 register('meta_apply_recommendation','Apply one Meta performance recommendation to the ad account, by its signature from meta_get_opportunity_score. Recommendations that raise spend (budget limited, scale a good campaign) are refused here: change the budget with the budget tools so the increase is explicit.',{
  recommendationSignature:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),objectSelection:id.optional().describe('Object the recommendation applies to, when it lists several.'),
 },async a=>{
  const current=await graph(`act_${act(a.adAccountId)}/recommendations`,'GET',{});
  const rec=list(current).flatMap(r=>Array.isArray(r.recommendations)?r.recommendations:[r]).find((r:Row)=>String(r.recommendation_signature)===a.recommendationSignature);
  if(!rec)throw new Error('This recommendation is no longer offered for this ad account (recommendations expire). Read meta_get_opportunity_score again. Nothing was changed.');
  const type=String(rec.type??rec.recommendation_name??'').toUpperCase();
  if(SPEND_RAISING_RECOMMENDATIONS.has(type))throw new Error(`${type} raises spend. Change the budget with meta_update_campaign_budget or meta_update_adset_budget instead. Nothing was changed.`);
  if(a.objectSelection&&!(rec.object_ids??[]).map(String).includes(a.objectSelection))throw new Error('objectSelection is not one of the objects of this recommendation. Nothing was changed.');
  return {path:`act_${act(a.adAccountId)}/recommendations`,payload:clean({recommendation_signature:a.recommendationSignature,extra_data:a.objectSelection?{object_selection:a.objectSelection}:undefined})};
 });

 register('meta_create_catalog','Create an empty product catalog owned by the Business of the selected ad account. Add products with meta_create_product_feed or meta_batch_catalog_items.',{
  name,vertical:z.enum(['commerce','destinations','flights','home_listings','hotels','vehicles','local_service_businesses']).optional().describe('Default commerce.'),
 },async a=>{
  const business=await businessOf(a.adAccountId);
  return {path:`${business}/owned_product_catalogs`,payload:{name:a.name,vertical:a.vertical??'commerce'},readback:'id,name,vertical,business{id}'};
 });
 register('meta_update_catalog','Rename a catalog or change its default and fallback images. Catalog ownership is checked before writing.',{
  catalogId:id,name:name.optional(),defaultImageUrl:z.string().url().optional(),fallbackImageUrl:z.string().url().optional(),
 },a=>{
  const payload=clean({name:a.name,default_image_url:a.defaultImageUrl,fallback_image_url:a.fallbackImageUrl});
  if(!Object.keys(payload).length)throw new Error('No catalog change supplied.');
  return {path:a.catalogId,payload,scope:()=>catalog(a.catalogId,a.adAccountId),readback:'id,name,default_image_url'};
 });
 register('meta_delete_catalog','Delete a catalog and its products. Irreversible. Meta refuses it while a product set of the catalog is used by a running ad.',{catalogId:id},a=>({
  path:a.catalogId,method:'DELETE',payload:{},scope:()=>catalog(a.catalogId,a.adAccountId),
 }));
 register('meta_delete_catalog_items','Delete up to 50 products from a catalog by retailer_id. Asynchronous: read the handle with meta_get_catalog_batch_status. A feed with deletion disabled can add them back at its next fetch.',{
  catalogId:id,retailerIds:z.array(z.string().min(1).max(100)).min(1).max(50),
 },a=>({path:`${a.catalogId}/batch`,payload:{requests:[...new Set(a.retailerIds as string[])].map(r=>({method:'DELETE',retailer_id:r}))},scope:()=>catalog(a.catalogId,a.adAccountId),async:true}));
 register('meta_delete_product_set','Delete a product set. Its products stay in the catalog. Meta refuses it while a running ad uses the set.',{catalogId:id,productSetId:id},a=>({
  path:a.productSetId,method:'DELETE',payload:{},scope:async()=>{
   await catalog(a.catalogId,a.adAccountId);
   const set=await graph(a.productSetId,'GET',{fields:'id,product_catalog{id}'});
   if(String(obj(set.product_catalog).id)!==a.catalogId)throw new Error('This product set does not belong to this catalog. Nothing was changed.');
  },
 }));

 register('meta_create_product_feed','Create a feed in a catalog: a scheduled fetch of a file (CSV, TSV, XML or compressed), or an empty feed to upload to with meta_upload_product_feed. A supplementary feed only adds or overrides fields of its primary feeds.',{
  catalogId:id,name,schedule:schedule.optional(),updateSchedule:schedule.optional().describe('Recurring fetch that only updates or adds items, never deletes.'),
  country:z.string().regex(/^[A-Z]{2}$/).optional(),defaultCurrency:z.string().regex(/^[A-Z]{3}$/).optional(),
  deletionEnabled:z.boolean().optional().describe('true removes products missing from a new file. Meta defaults to true and never lets it be turned off later.'),
  supplementaryOf:z.array(id).min(1).max(10).optional().describe('Primary feed IDs: makes this a supplementary feed.'),
 },a=>{
  checkSchedule(a.schedule);checkSchedule(a.updateSchedule);
  return {path:`${a.catalogId}/product_feeds`,payload:clean({name:a.name,schedule:nativeSchedule(a.schedule),update_schedule:nativeSchedule(a.updateSchedule),country:a.country,default_currency:a.defaultCurrency,deletion_enabled:a.deletionEnabled,
   ingestion_source_type:a.supplementaryOf?'SUPPLEMENTARY_FEED':undefined,primary_feed_ids:a.supplementaryOf}),
   scope:async()=>{await catalog(a.catalogId,a.adAccountId);if(a.supplementaryOf)for(const f of a.supplementaryOf)await feedOf(a.catalogId,f);},readback:'id,name,schedule,ingestion_source_type'};
 });
 register('meta_update_product_feed','Rename a feed, change its schedules, default currency or deletion behaviour.',{
  catalogId:id,feedId:id,name:name.optional(),schedule:schedule.optional(),updateSchedule:schedule.optional(),defaultCurrency:z.string().regex(/^[A-Z]{3}$/).optional(),deletionEnabled:z.literal(true).optional().describe('true removes products missing from a new file. Meta refuses to turn it off once on.'),
 },a=>{
  checkSchedule(a.schedule);checkSchedule(a.updateSchedule);
  const payload=clean({name:a.name,schedule:nativeSchedule(a.schedule),update_schedule:nativeSchedule(a.updateSchedule),default_currency:a.defaultCurrency,deletion_enabled:a.deletionEnabled});
  if(!Object.keys(payload).length)throw new Error('No feed change supplied.');
  return {path:a.feedId,payload,scope:async()=>{await catalog(a.catalogId,a.adAccountId);await feedOf(a.catalogId,a.feedId);},readback:'id,name,schedule,update_schedule,deletion_enabled'};
 });
 register('meta_delete_product_feed','Delete a feed. The products it created are removed from the catalog asynchronously. Irreversible.',{catalogId:id,feedId:id},a=>({
  path:a.feedId,method:'DELETE',payload:{},scope:async()=>{await catalog(a.catalogId,a.adAccountId);await feedOf(a.catalogId,a.feedId);},
 }));
 register('meta_upload_product_feed','Ask Meta to fetch a feed file now, once. updateOnly:true creates and updates items without deleting those missing from the file. Asynchronous: follow it with meta_get_catalog_feeds.',{
  catalogId:id,feedId:id,url:z.string().url(),updateOnly:z.boolean().optional(),
 },a=>({path:`${a.feedId}/uploads`,payload:clean({url:a.url,update_only:a.updateOnly}),scope:async()=>{await catalog(a.catalogId,a.adAccountId);await feedOf(a.catalogId,a.feedId);},async:true}));
 register('meta_create_feed_rule','Add a transformation rule to a feed: map a column to a Meta field, map values, change letter case, set a fallback or replace with a regular expression. A feed has one rule per attribute and rule type.',{
  catalogId:id,feedId:id,attribute:z.string().min(1).max(100),ruleType:z.enum(['mapping_rule','value_mapping_rule','letter_case_rule','fallback_rule','regex_replace_rule']),
  params:z.record(z.string(), z.string()).describe('Native rule parameters, for example {"map_from":"product_name"} for a mapping_rule.'),
 },a=>({path:`${a.feedId}/rules`,payload:{attribute:a.attribute,rule_type:a.ruleType,params:a.params},scope:async()=>{await catalog(a.catalogId,a.adAccountId);await feedOf(a.catalogId,a.feedId);}}));
 // No feed rule delete: the Graph API documents none, DELETE /{rule} is deprecated and DELETE /{feed}/rules is unsupported (100/33).
 register('meta_connect_catalog_event_sources','Connect pixels or apps to a catalog so their events match its products, as Advantage+ catalog ads require. Each pixel must be connected to the selected ad account or owned by its Business; each app must be advertisable by the ad account or owned by or shared with its Business. The preview already checks this.',{
  catalogId:id,eventSourceIds:z.array(id).min(1).max(10),
 },a=>({path:`${a.catalogId}/external_event_sources`,payload:{external_event_sources:a.eventSourceIds},checkInPreview:true,scope:async()=>{
  await catalog(a.catalogId,a.adAccountId);for(const s of a.eventSourceIds)await eventSourceOwned(s,a.adAccountId);
 },readbackPath:`${a.catalogId}/external_event_sources`,readback:'id,name'}));

 register('meta_update_dataset_settings','Change the settings of a pixel (dataset): automatic advanced matching and its fields, first-party cookie, data use setting, or its name. Sends no event and installs no code.',{
  pixelId:id.describe('Pixel (dataset) ID connected to the ad account or owned by its Business.'),name:name.optional(),enableAutomaticMatching:z.boolean().optional(),
  automaticMatchingFields:z.array(z.enum(['em','fn','ln','ph','ge','zp','ct','st','country','db','external_id'])).max(11).optional(),
  firstPartyCookieStatus:z.enum(['FIRST_PARTY_COOKIE_ENABLED','FIRST_PARTY_COOKIE_DISABLED']).optional(),
  dataUseSetting:z.enum(['ADVERTISING_AND_ANALYTICS','ANALYTICS_ONLY']).optional(),
 },a=>{
  const payload=clean({name:a.name,enable_automatic_matching:a.enableAutomaticMatching,automatic_matching_fields:a.automaticMatchingFields,first_party_cookie_status:a.firstPartyCookieStatus,data_use_setting:a.dataUseSetting});
  if(!Object.keys(payload).length)throw new Error('No pixel setting supplied.');
  return {path:a.pixelId,payload,scope:()=>pixelOwned(a.pixelId,a.adAccountId),readback:'id,name,enable_automatic_matching,automatic_matching_fields,first_party_cookie_status,data_use_setting'};
 });
 register('meta_create_custom_conversion','Create a custom conversion on a pixel of the selected ad account: an event that only counts when it meets a rule (URL or event parameters), usable as an optimization event and in reports.',{
  pixelId:id.describe('Pixel (dataset) ID connected to the ad account or owned by its Business.'),name,customEventType:z.enum(['ADD_PAYMENT_INFO','ADD_TO_CART','ADD_TO_WISHLIST','COMPLETE_REGISTRATION','CONTENT_VIEW','INITIATED_CHECKOUT','LEAD','PURCHASE','SEARCH','CONTACT','CUSTOMIZE_PRODUCT','DONATE','FIND_LOCATION','SCHEDULE','START_TRIAL','SUBMIT_APPLICATION','SUBSCRIBE','OTHER']),
  rule:json.describe('Native rule, for example {"and":[{"event":{"eq":"Purchase"}},{"URL":{"i_contains":"/checkout/thanks"}}]}.'),
  defaultConversionValue:z.number().min(0).max(1_000_000).optional(),description:z.string().max(500).optional(),
 },a=>({path:`act_${act(a.adAccountId)}/customconversions`,payload:clean({name:a.name,event_source_id:a.pixelId,custom_event_type:a.customEventType,rule:a.rule,default_conversion_value:a.defaultConversionValue,description:a.description}),
  scope:()=>pixelOwned(a.pixelId,a.adAccountId),readback:'id,name,custom_event_type,rule'}));
}
