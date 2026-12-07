import { unitColumn, presentAmount } from './dose-units.js';
import { HttpError } from './auth.js';
import { CONSENT_TABLES } from './consent.js';
import { localParts } from '../public/lib/time.js';
import { attributeEffect, SEVERITIES } from '../public/lib/logs.js';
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
// Shared inventory for export and deletion. Metadata coverage is tested against
// the complete migrated schema; keep the export order and format stable.
export const APP_NOTE_TABLES=Object.freeze(['coach_notes']);
export const OWNED_TABLES=Object.freeze(['users','settings','pk_overrides','custom_medications','sites','jabs','plans','plan_weekdays','plan_steps','plan_dates','planned_jabs','occurrence_overrides','phase_text_overrides','weights','side_effects','effect_types','vials','feelings','plan_jab_details','jab_supply_uses','support_messages','daily_appetite','check_ins','check_in_saves',...METRIC_TABLES,...REMINDER_TABLES,...ACCOUNT_EMAIL_TABLES,...RETENTION_TABLES,...APP_NOTE_TABLES,...CONSENT_TABLES]);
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
export async function exportData({request,db,uid,id,now,garminEnabled=false,intervalsEnabled=false}) {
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
  const read=()=>db.batch([...exportStatements(db,uid,id,now(),{notes:true}),
    ...(id==='data.json'?[db.prepare('SELECT policy_version,terms_version,accepted_at,language FROM account_consent WHERE user_id=?').bind(uid)]:[]),...garmin,...intervals]);
  // Before migration 0031 (deploy-order mistake) the download works as with the switch off.
  const result=await read().catch(error=>{if(!intervals.length||!missingTables(error))throw error;intervals=[];return read();});
  const intervalsResults=intervals.length?result.splice(result.length-intervals.length):[];
  const garminResults=garmin.length?result.splice(result.length-garmin.length):[];
  const consent=id==='data.json'?result.pop().results:undefined;
  return renderExport({id,result,now,notes:true,consent,language:true,garmin:garmin.length?garminExportSection(garminResults):null,intervals:intervals.length?intervalsExportSection(intervalsResults[0]):null});
}
export function exportStatements(db,uid,id,at=Date.now(),{notes=false}={}) {
  return [...EXPORTED_TABLES.map(table=>db.prepare(`SELECT *${unitColumn(table)} FROM ${table} WHERE user_id=?${metricTableFilter(table)}`).bind(uid)),
    db.prepare('SELECT * FROM substances'),db.prepare('SELECT * FROM brands'),
    ...(id==='data.json'?[...coachExportStatements(db,uid,at,{notes}),...apiExportStatements(db,uid)]:[]),
    ...(notes?[db.prepare(`SELECT n.*,e.actor_kind,e.actor_label,e.actor_ref,e.occurred_at FROM coach_notes n
      JOIN coach_change_events e ON e.user_id=n.user_id AND e.id=n.event_id WHERE n.user_id=? ORDER BY n.plan_id,n.original_date`).bind(uid)]:[])];
}
// The existing app download and bounded API pages use the identical formatter.
// Queries, authorization and paging are the caller's responsibility.
export function renderExport({id,result,now,notes=false,supplyPrices=true,consent,language=false,garmin=null,intervals=null}) {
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
    tables.vials=tables.vials.map(presentAmount);
    const catalog={substances:result[EXPORTED_TABLES.length].results,brands:result[EXPORTED_TABLES.length+1].results};
    const coaching=coachExport(result.slice(EXPORTED_TABLES.length+2,EXPORTED_TABLES.length+7));
    const api_access=apiExport(result.slice(EXPORTED_TABLES.length+7,notes?-1:undefined));
    if(notes)tables.coach_notes=result.at(-1).results;
    if(consent!==undefined)tables.account_consent=consent;
    body=JSON.stringify({format:'peakfade',format_version:9,exported_at:stamp,timezone:zone,tables,catalog,coaching,reminders,api_access,...(garmin?{garmin}:{}),...(intervals?{intervals}:{})},null,2)+'\n';type='application/json';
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
      columns=['id','occurred_at_utc','occurred_at_local','timezone','medication_id','substance_id',...(mixed?['dose','dose_unit']:['dose_mg']),'site_id','site_name','pain','notes','source','vial_id'];
      values=tables.jabs.map(j=>[j.id,j.occurred_at,localISO(j.occurred_at,j.timezone??zone),j.timezone??zone,j.brand_id??j.custom_id,j.substance_id??j.custom_id,j.dose,...(mixed?[j.dose_unit??'mg']:[]),j.site_id,tables.sites.find(s=>s.id===j.site_id)?.name,j.pain,j.notes,j.source,j.vial_id]);
    }
    if(id==='weights.csv') {
      columns=['id','occurred_at_utc','occurred_at_local','timezone','entry_date','entry_timezone','date_only','weight_kg','source','source_id','notes'];
      values=tables.weights.map(w=>[w.id,w.date_only?'':w.occurred_at,w.date_only?w.entry_date:localISO(w.occurred_at,w.timezone??w.entry_timezone??zone),w.timezone??w.entry_timezone??zone,w.entry_date,w.entry_timezone,w.date_only,w.kg,w.source,w.source_id,w.notes]);
    }
    if(id==='side-effects.csv') {
      columns=['id','occurred_at_utc','occurred_at_local','timezone','effect_id','effect','severity','notes','attributions_json'];
      values=tables.side_effects.map(s=>[s.id,s.occurred_at,localISO(s.occurred_at,s.timezone??zone),s.timezone??zone,s.effect_id,tables.effect_types.find(e=>e.id===s.effect_id)?.name??s.type,SEVERITIES[s.severity-1]??String(s.severity),s.notes,JSON.stringify(attributeEffect(s,tables.jabs,zone))]);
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
      columns=['id','type','brand_id','custom_id','medicine','product','name',...(mixed?['total_medicine','dose_unit']:['total_mg']),'total_ml','tablets_per_pack','mg_per_tablet','first_used_override','active','pieces',...(supplyPrices?['price','currency','price_order']:[])];
      const brands=result[EXPORTED_TABLES.length+1].results,substances=result[EXPORTED_TABLES.length].results;
      values=tables.vials.map(v=>{
        const brand=brands.find(b=>b.id===v.brand_id),custom=tables.custom_medications.find(m=>m.id===v.custom_id);
        const substance=substances.find(s=>s.id===brand?.substance_id);
        return [v.id,v.type,v.brand_id,v.custom_id,substance?.name??custom?.name,brand?.name??custom?.name,v.name,v.total_iu??v.total_mg,...(mixed?[v.type==='Other'?null:v.dose_unit??custom?.dose_unit??'mg']:[]),v.total_ml,v.tablets_per_pack,v.mg_per_tablet,v.first_used_override,v.active,v.pieces,...(supplyPrices?[v.price,v.currency,v.price_order]:[])];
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
