import { unitColumn, presentAmount } from './dose-units.js';
import { HttpError } from './auth.js';
import { CONSENT_TABLES } from './consent.js';
import { localParts } from '../public/lib/time.js';
import { attributeEffect, productKeys, productName, productOf, SEVERITIES } from '../public/lib/logs.js';
import { componentsOf } from '../public/lib/composition.js';
import { COMBINATION_ENABLED, COMBINATION_PRODUCTS, catalogFilter, components, brandComponents, combinationRecords, supplyRow, penTotal } from './combination.js';
import { coachExportStatements, coachExport } from './coach-lifecycle.js';
import { REMINDER_TABLES,REMINDER_PRIVATE_TABLES } from './reminders.js';
import { reminderPreferences } from '../public/lib/reminders.js';
import { ACCOUNT_EMAIL_TABLES,ACCOUNT_EMAIL_PRIVATE_TABLES } from './account-email-data.js';
import { RETENTION_TABLES } from './activity.js';
import { apiExportStatements,apiExport } from './api-access-lifecycle.js';
import { metricTableFilter } from './metric-data.js';
import { garminExportStatements, garminExportSection } from './garmin/data.js';
import { intervalsExportStatement, intervalsExportSection, missingTables } from './intervals/data.js';
export const METRIC_TABLES=Object.freeze(['daily_metric_values','metric_sources','metric_preferences']);
// dose-export-1 (Glemway/CagriSema step 9, PLAN section 4): the download formats. data.json (also the person's own API
// export) and the shared export a coach reads move to 10 and 2 with the combination switch on, adding
// catalog.brand_components. The new numbers are served only while COMBINATION_ENABLED is on, so they stay open until the
// enable step (CP13): the supplies step (CP11) adds vials.pens and vials.mg_per_pen under these same numbers. Off, every
// download keeps 9 and 1, byte for byte.
export const DATA_FORMAT_VERSION=9,COMBINATION_DATA_FORMAT_VERSION=10,SHARED_FORMAT_VERSION=1,COMBINATION_SHARED_FORMAT_VERSION=2;
// The catalog entries whose doses are a combination's (composition.js componentsOf), for product keys (logs.js productOf).
const COMBINATION_CHOICES=Object.freeze({choices:Object.keys(COMBINATION_PRODUCTS).map(id=>({id,...components(id)}))});
// A dose's components as the CSV states them: each substance at the dose's own amount, "semaglutide 1.7 mg; cagrilintide
// 1.7 mg", never a sum. A medicine of one substance lists its one substance (or custom medicine).
const componentsText=j=>(COMBINATION_PRODUCTS[j.brand_id]??[componentsOf(null,j)[0]]).map(id=>`${id} ${j.dose} ${j.dose_unit??'mg'}`).join('; ');
// Shared inventory for export and deletion. Metadata coverage is tested against
// the complete migrated schema; keep the export order and format stable.
export const APP_NOTE_TABLES=Object.freeze(['coach_notes']);
export const OWNED_TABLES=Object.freeze(['users','settings','pk_overrides','custom_medications','sites','jabs','plans','plan_weekdays','plan_steps','plan_dates','planned_jabs','occurrence_overrides','phase_text_overrides','weights','side_effects','effect_types','vials','feelings','plan_jab_details','jab_supply_uses','support_messages','daily_appetite','check_ins','check_in_saves',...METRIC_TABLES,...REMINDER_TABLES,...ACCOUNT_EMAIL_TABLES,...RETENTION_TABLES,...APP_NOTE_TABLES,...CONSENT_TABLES,'kept_doses']);
// Guard text in every CSV download; keep numeric cells and raw JSON unchanged.
export const EXPORTED_TABLES=Object.freeze(OWNED_TABLES.filter(table=>![...CONSENT_TABLES,...APP_NOTE_TABLES,...REMINDER_PRIVATE_TABLES,...ACCOUNT_EMAIL_PRIVATE_TABLES,...RETENTION_TABLES].includes(table)));
// API/MCP use the existing inventory and default formatter unchanged.
const spreadsheetText=value=>typeof value==='string'&&/^(?: *[\t\r\n]|\s*[=+@-])/.test(value)?"'"+value:value;
export function csv(columns,values) {
  const cell=v=>`"${String(v??'').replaceAll('"','""')}"`;
  return [columns,...values].map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}
export function localISO(raw,zone) {
  if(!raw)return '';
  const at=Date.parse(raw),p=localParts(at,zone),naive=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
  const seconds=Math.round((naive-Math.floor(at/1000)*1000)/1000),abs=Math.abs(seconds);
  const offset=`${seconds<0?'-':'+'}${String(Math.floor(abs/3600)).padStart(2,'0')}:${String(Math.floor(abs%3600/60)).padStart(2,'0')}${abs%60?':'+String(abs%60).padStart(2,'0'):''}`;
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}.${String(new Date(at).getUTCMilliseconds()).padStart(3,'0')}${offset}`;
}
export async function exportData({request,db,uid,id,now,garminEnabled=false,intervalsEnabled=false,combinationEnabled=COMBINATION_ENABLED}) {
  if(request.method!=='GET')throw new HttpError(405,'Method not allowed.','method_not_allowed');
  if(!['data.json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv','coach-notes.csv'].includes(id))throw new HttpError(404,'Export not found.','export_not_found');
  // D1 batch is transactional: references and their target rows come from one
  // read snapshot even if another tab is editing this account during export.
  // Garmin rows join the same snapshot (one batch), only while GARMIN_ENABLED. The
  // section is present only for people with Garmin data or a connection, so other
  // downloads keep their bytes.
  const garmin=garminEnabled===true&&id==='data.json'?garminExportStatements(db,uid):[];
  // Intervals.icu likewise: a connection section only for people with a connection row.
  let intervals=intervalsEnabled===true&&id==='data.json'?[intervalsExportStatement(db,uid)]:[];
  // Round 4 part 3: a consent record names the language it was shown in (NULL: accepted before that was recorded).
  const read=()=>db.batch([...exportStatements(db,uid,id,now(),{notes:true,combinationEnabled}),
    ...(id==='data.json'?[db.prepare('SELECT policy_version,terms_version,accepted_at,language FROM account_consent WHERE user_id=?').bind(uid)]:[]),...garmin,...intervals]);
  // Before migration 0031 (deploy-order mistake) the download works as with the switch off.
  const result=await read().catch(error=>{if(!intervals.length||!missingTables(error))throw error;intervals=[];return read();});
  const intervalsResults=intervals.length?result.splice(result.length-intervals.length):[];
  const garminResults=garmin.length?result.splice(result.length-garmin.length):[];
  const consent=id==='data.json'?result.pop().results:undefined;
  return renderExport({id,result,now,notes:true,consent,language:true,garmin:garmin.length?garminExportSection(garminResults):null,intervals:intervals.length?intervalsExportSection(intervalsResults[0]):null,combinationEnabled});
}
export function exportStatements(db,uid,id,at=Date.now(),{notes=false,combinationEnabled=COMBINATION_ENABLED}={}) {
  // Glemway/CagriSema step 2: the combination rows stay out of downloads while the switch is off (combination.js).
  const substances=catalogFilter('substances','?',[uid],combinationEnabled),brands=catalogFilter('brands','?',[uid],combinationEnabled);
  return [...EXPORTED_TABLES.map(table=>db.prepare(`SELECT *${unitColumn(table)} FROM ${table} WHERE user_id=?${metricTableFilter(table)}`).bind(uid)),
    db.prepare(`SELECT * FROM substances${substances.where}`).bind(...substances.args),db.prepare(`SELECT * FROM brands${brands.where}`).bind(...brands.args),
    ...(id==='data.json'?[...coachExportStatements(db,uid,at,{notes}),...apiExportStatements(db,uid)]:[]),
    ...(notes?[db.prepare(`SELECT n.*,e.actor_kind,e.actor_label,e.actor_ref,e.occurred_at FROM coach_notes n
      JOIN coach_change_events e ON e.user_id=n.user_id AND e.id=n.event_id WHERE n.user_id=? ORDER BY n.plan_id,n.original_date`).bind(uid)]:[]),
    // dose-export-1: last, and only with the switch on, whether the account names a combination product (renderExport).
    ...(combinationEnabled?[combinationRecords(db,uid)]:[])];
}
// The existing app download and bounded API pages use the identical formatter.
// Queries, authorization and paging are the caller's responsibility.
export function renderExport({id,result:all,now,notes=false,supplyPrices=true,consent,language=false,garmin=null,intervals=null,combinationEnabled=COMBINATION_ENABLED}) {
  // dose-export-1: with the switch on, the last result says whether the account names a combination product. It is
  // read, never removed in place: the API pages call this formatter more than once with the same results.
  const result=combinationEnabled?all.slice(0,-1):all,combined=combinationEnabled&&!!all.at(-1)?.results?.[0]?.present;
  const tables=Object.fromEntries(EXPORTED_TABLES.map((table,i)=>[table,result[i].results]));
  // Daily activity is operational retention metadata, not an exact use log.
  tables.users=tables.users.map(({email_cooldown_until,last_active_at,inactive_after,retention_check_at,...user})=>user);
  // Round 4 part 3: the saved language joins the app's own download (exportData) like the other settings; the public
  // API's and MCP's export (api-read-export.js) keeps its settings as they were.
  if(!language)tables.settings=tables.settings.map(({language:saved,...settings})=>settings);
  const reminders=reminderPreferences(tables.reminder_preferences[0]);
  const zone=tables.settings[0].timezone,stamp=new Date(now()).toISOString();
  let body,type;
  if(id==='data.json') {
    // dose-pens-1 (step 10): format 10 lists each supply's pens and mg_per_pen (0041); format 9 never does.
    // dose-enable-1: a pen supply's total_mg is rounded (combination.js penTotal), with the switch on or off.
    tables.vials=tables.vials.map(v=>combinationEnabled?presentAmount(penTotal(v)):supplyRow(presentAmount(penTotal(v)),false));
    const brands=result[EXPORTED_TABLES.length+1].results;
    const catalog={substances:result[EXPORTED_TABLES.length].results,brands,...(combinationEnabled?{brand_components:brandComponents(brands)}:{})};
    const coaching=coachExport(result.slice(EXPORTED_TABLES.length+2,EXPORTED_TABLES.length+7));
    const api_access=apiExport(result.slice(EXPORTED_TABLES.length+7,notes?-1:undefined));
    if(notes)tables.coach_notes=result.at(-1).results;
    if(consent!==undefined)tables.account_consent=consent;
    body=JSON.stringify({format:'peakfade',format_version:combinationEnabled?COMBINATION_DATA_FORMAT_VERSION:DATA_FORMAT_VERSION,exported_at:stamp,timezone:zone,tables,catalog,coaching,reminders,api_access,...(garmin?{garmin}:{}),...(intervals?{intervals}:{})},null,2)+'\n';type='application/json';
  } else {
    let columns,values;
    if(id==='coach-notes.csv'){
      columns=['plan_id','original_date','text','coach','noted_at_utc'];
      values=result.at(-1).results.map(n=>[n.plan_id,n.original_date,n.text,n.actor_kind==='deleted_coach'?`Deleted coach ${n.actor_ref}`:n.actor_label||`Coach ${n.actor_ref}`,new Date(n.occurred_at).toISOString()]);
    }
    if(id==='daily-metrics.csv'){
      columns=['id','local_date','source_id','source_label','source_kind','metric','value','unit','original_value','original_unit','hrv_type','scale_max','observed_at','timezone','manual_override','provider_revision','provider_event_id'];
      values=tables.daily_metric_values.map(row=>columns.map(key=>row[key]));
    }
    if(id==='jabs.csv') {
      const mixed=tables.custom_medications.some(m=>m.dose_unit==='IU');
      // dose-export-1: one row per injection. When the account names a combination product, every row adds dose_basis
      // and its components, and a CagriSema or Glemway row leaves substance_id empty (the API's substance_id null).
      columns=['id','occurred_at_utc','occurred_at_local','timezone','medication_id','substance_id',...(mixed?['dose','dose_unit']:['dose_mg']),...(combined?['dose_basis','components']:[]),'site_id','site_name','pain','notes','source','vial_id'];
      // substance_id is the dose's stored substance (no catalog here), as before.
      values=tables.jabs.map(j=>[j.id,j.occurred_at,localISO(j.occurred_at,j.timezone??zone),j.timezone??zone,j.brand_id??j.custom_id,combined&&COMBINATION_PRODUCTS[j.brand_id]?null:componentsOf(null,j)[0],j.dose,...(mixed?[j.dose_unit??'mg']:[]),
        ...(combined?['per_component',componentsText(j)]:[]),j.site_id,tables.sites.find(s=>s.id===j.site_id)?.name,j.pain,j.notes,j.source,j.vial_id]);
    }
    if(id==='weights.csv') {
      columns=['id','occurred_at_utc','occurred_at_local','timezone','entry_date','entry_timezone','date_only','weight_kg','source','source_id','notes'];
      values=tables.weights.map(w=>[w.id,w.date_only?'':w.occurred_at,w.date_only?w.entry_date:localISO(w.occurred_at,w.timezone??w.entry_timezone??zone),w.timezone??w.entry_timezone??zone,w.entry_date,w.entry_timezone,w.date_only,w.kg,w.source,w.source_id,w.notes]);
    }
    if(id==='side-effects.csv') {
      columns=['id','occurred_at_utc','occurred_at_local','timezone','effect_id','effect','severity','notes','attributions_json'];
      // dose-export-1: with the switch on, attributions are keyed by product (logs.js productKeys), as the app and API are:
      // "semaglutide+cagrilintide" for CagriSema and Glemway, and a medicine of one substance keeps its substance.
      const keyOf=combinationEnabled?productKeys(COMBINATION_CHOICES,tables.jabs):undefined;
      values=tables.side_effects.map(s=>[s.id,s.occurred_at,localISO(s.occurred_at,s.timezone??zone),s.timezone??zone,s.effect_id,tables.effect_types.find(e=>e.id===s.effect_id)?.name??s.type,SEVERITIES[s.severity-1]??String(s.severity),s.notes,JSON.stringify(attributeEffect(s,tables.jabs,zone,keyOf))]);
    }
    if(id==='feelings.csv') {
      columns=['local_date','feeling','entry_timezone','updated_at_utc','updated_at_local','timezone'];
      values=tables.feelings.map(f=>[f.local_date,f.feeling,f.timezone,f.updated_at,localISO(f.updated_at,zone),zone]);
    }
    if(id==='appetite.csv') {
      columns=['local_date','hunger','cravings','entry_timezone','updated_at_utc','updated_at_local','timezone'];
      values=tables.daily_appetite.map(r=>[r.local_date,r.hunger,r.cravings,r.timezone,r.updated_at,localISO(r.updated_at,zone),zone]);
    }
    if(id==='supplies.csv') {
      const mixed=tables.custom_medications.some(m=>m.dose_unit==='IU');
      // dose-pens-1 (step 10): when the account names a combination product, every row adds pens and mg_per_pen (empty for
      // other supplies), and a CagriSema or Glemway pen's medicine is the product, "CagriSema" (never the anchor's
      // "Semaglutide"); its product stays the entry it was logged as. Without a combination record the file is unchanged.
      columns=['id','type','brand_id','custom_id','medicine','product','name',...(mixed?['total_medicine','dose_unit']:['total_mg']),'total_ml',...(combined?['pens','mg_per_pen']:[]),'tablets_per_pack','mg_per_tablet','first_used_override','active','pieces',...(supplyPrices?['price','currency','price_order']:[])];
      const brands=result[EXPORTED_TABLES.length+1].results,substances=result[EXPORTED_TABLES.length].results;
      // The product's name as the app names it (logs.js productName): the first of its catalog entries in the app's order.
      const products={choices:brands.map(b=>({...b,...components(b.id)}))};
      // dose-enable-1: a pen supply's total_mg is rounded, as in data.json (combination.js penTotal).
      values=tables.vials.map(penTotal).map(v=>{
        const brand=brands.find(b=>b.id===v.brand_id),custom=tables.custom_medications.find(m=>m.id===v.custom_id);
        const substance=substances.find(s=>s.id===brand?.substance_id);
        const medicine=combined&&COMBINATION_PRODUCTS[v.brand_id]?productName(products,productOf(products,{medication_id:v.brand_id})):substance?.name??custom?.name;
        return [v.id,v.type,v.brand_id,v.custom_id,medicine,brand?.name??custom?.name,v.name,v.total_iu??v.total_mg,...(mixed?[v.type==='Other'?null:v.dose_unit??custom?.dose_unit??'mg']:[]),v.total_ml,...(combined?[v.pens,v.mg_per_pen]:[]),v.tablets_per_pack,v.mg_per_tablet,v.first_used_override,v.active,v.pieces,...(supplyPrices?[v.price,v.currency,v.price_order]:[])];
      });
    }
    if(id==='check-ins.csv') {
      columns=['id','occurred_at_utc','occurred_at_local','timezone','local_date','time_not_set','feeling','hunger','cravings','readiness','first_saved_at_utc','created_at_utc','updated_at_utc'];
      values=tables.check_ins.map(row=>[row.id,row.occurred_at,row.time_not_set?'':localISO(row.occurred_at,row.timezone),row.timezone,row.local_date,row.time_not_set,row.feeling,row.hunger,row.cravings,row.readiness,row.first_saved_at,row.created_at,row.updated_at]);
    }
    body=csv(columns,values.map(row=>row.map(spreadsheetText)));type='text/csv';
  }
  return new Response(body,{headers:{'Content-Type':`${type}; charset=utf-8`,'Content-Disposition':`attachment; filename="peakfade-${id==='feelings.csv'?'feel.csv':id}"`,'Cache-Control':'no-store'}});
}
