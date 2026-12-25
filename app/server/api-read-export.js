import { unitColumn, presentAmount } from './dose-units.js';
import { EXPORTED_TABLES,exportStatements,renderExport,csv,SHARED_FORMAT_VERSION,COMBINATION_SHARED_FORMAT_VERSION } from './export.js';
import { COMBINATION_ENABLED,brandComponents,penTotal } from './combination.js';
import { apiDoses } from './api-doses.js';
import { readBatch } from './api-read-auth.js';
import { stmt } from './api-access-db.js';
import { apiFail } from './api-errors.js';
import { READ_LIMITS } from './api-read-data.js';
import { COACH_COLUMNS } from './subject-reads.js';
import { compactExport,compactBytes } from './mcp-compact.js';
import { validDate } from '../public/lib/planner.js';
import { dayBoundary,nextDate } from './api-days.js';
import { metricTableFilter } from './metric-data.js';

const keys={metric_preferences:['metric'],users:['user_id'],settings:['user_id'],pk_overrides:['substance_id'],plan_weekdays:['plan_id','weekday'],plan_steps:['plan_id','from_date'],plan_dates:['plan_id','local_date'],
  occurrence_overrides:['plan_id','original_date'],phase_text_overrides:['substance_key','phase'],feelings:['local_date'],daily_appetite:['local_date'],
  plan_jab_details:['plan_id'],jab_supply_uses:['jab_id','supply_id'],reminder_preferences:['user_id'],reminder_plan_settings:['plan_id'],account_backup_emails:['user_id'],kept_doses:['jab_id','plan_id','original_date']};
const extraKeys=[['id'],['id'],['id'],['last_shared_name'],['occurred_at','id'],['created_at','id'],['grant_id','context'],['grant_id','day_start'],['link_id'],['occurred_at','id']];
const exportKinds={'daily-metrics.csv':'daily_metric_values','jabs.csv':'jabs','weights.csv':'weights','side-effects.csv':'side_effects','feelings.csv':'feelings','supplies.csv':'vials','appetite.csv':'daily_appetite','check-ins.csv':'check_ins'};
// Capture the existing finite export inventory as ordinary query descriptors.
// No SQL from a caller reaches this recorder or any query identifier below.
const recorder={prepare(sql){return {sql,args:[],bind(...args){return {sql,args};}};}};
// dose-export-1 (Glemway/CagriSema step 9): with the switch on, the rows that name a medicine and a dose read as the step 8
// records do (api-doses.js): dose_basis, components and, for CagriSema and Glemway, substance_id null. The app's own
// data.json keeps the stored rows; plan_steps rows carry no medicine of their own (their plan states its basis).
const DOSE_TABLES=['jabs','plans','planned_jabs'];
function shapeDoses(content,enabled){
  if(enabled)for(const table of DOSE_TABLES)if(content.tables?.[table])content.tables[table]=apiDoses(content.tables[table],true);
  return content;
}
function keyset(query,columns,after,limit){
  const sql=query.sql.replace(/\s+ORDER BY[A-Za-z0-9_.,\s]+$/i,'');
  const where=after?` WHERE (${columns.join(',')}) > (${columns.map(()=>'?').join(',')})`:'';
  return {sql:`SELECT * FROM (${sql}) q${where} ORDER BY ${columns.join(',')} LIMIT ?`,args:[...query.args,...(after??[]),limit+1]};
}
export async function readApiExport({db,scope,guards,metadata,format,continuation,at,pageBytes=null,compact=null,combinationEnabled=COMBINATION_ENABLED}){
  const id=format==='json'?'data.json':format,owner=metadata.context==='self';
  if(compact&&(compact.from&&!validDate(compact.from)||compact.to&&!validDate(compact.to)||compact.from&&compact.to&&compact.from>compact.to))apiFail(400,'invalid_range');
  const descriptors=exportStatements(recorder,metadata.user_id,id,at,{combinationEnabled}),base=EXPORTED_TABLES.length;
  const sectionKeys=[...EXPORTED_TABLES.map(t=>keys[t]??['id']),['id'],['id'],...(id==='data.json'?extraKeys:[])];
  const sourceKeys=[...EXPORTED_TABLES,'substances','brands','outgoing_invites','active_coaches','following','last_shared_name','changes','keys','people','usage','coach_permissions','access_changes'];
  const repeated=new Set(['settings','substances','brands']);
  // The v6 formatter nests people under keys; these must travel together on
  // every fragment. A page boundary must never discard selected people.
  if(id==='data.json'&&owner)for(const name of ['keys','people','last_shared_name','reminder_preferences'])repeated.add(name);
  if(id!=='data.json')for(const table of ['sites','effect_types','custom_medications',...(id==='side-effects.csv'?['jabs']:[])])repeated.add(table);
  // dose-export-1: with the switch on, the last descriptor is the account's one-row combination fact (export.js). Every
  // page of every format, the person's own or a coach's, reads it, so a CSV's columns never change between pages.
  const presence=combinationEnabled?descriptors.length-1:-1,keysOf=i=>i===presence?['present']:sectionKeys[i];
  const selected=[];
  for(let i=0;i<descriptors.length;i++){
    const name=i===presence?'combination_records':sourceKeys[i],repeat=i===presence||repeated.has(name);
    if(!owner&&i<base&&!Object.hasOwn(COACH_COLUMNS,name)&&!['feelings','daily_appetite'].includes(name))continue;
    if(!owner&&i>=base+2&&i!==presence)continue;
    if(id!=='data.json'&&!repeat&&name!==exportKinds[id])continue;
    if(continuation?.export_section>i&&!repeat)continue;
    let query=descriptors[i];
    // Drive these joins from actor/id order. Sorting a join over every usage
    // day before LIMIT would otherwise hide an unbounded historical scan.
    if(name==='people')query={sql:`SELECT g.id AS grant_id,s.context,l.shared_name
      FROM api_grants g INDEXED BY api_grants_export
      CROSS JOIN api_grant_subjects s ON s.grant_id=g.id AND s.context IN
        (SELECT x.context FROM api_grant_subjects x WHERE x.grant_id=g.id ORDER BY x.context LIMIT 4097)
      LEFT JOIN coach_links l ON l.id=s.coach_link_id
      WHERE g.actor_id=? AND g.id IN (SELECT id FROM api_grants WHERE actor_id=? ORDER BY id LIMIT 2001)`,args:[metadata.user_id,metadata.user_id]};
    if(name==='usage'){
      const key=continuation?.export_section===i?continuation.export_after:null;
      query={sql:`SELECT g.id AS grant_id,d.day_start,d.day_reset_at,d.day_timezone,d.attempted,d.admitted,d.limited
        FROM api_grants g INDEXED BY api_grants_export
        CROSS JOIN api_usage_daily d ON d.grant_id=g.id AND d.day_start IN
          (SELECT x.day_start FROM api_usage_daily x WHERE x.grant_id=g.id
            ${key?'AND x.day_start>CASE WHEN g.id=? THEN ? ELSE -9223372036854775808 END':''} ORDER BY x.day_start LIMIT 2001)
        WHERE g.actor_id=? AND g.id IN (SELECT id FROM api_grants WHERE actor_id=?${key?' AND id>=?':''} ORDER BY id LIMIT 2001)`,
        args:[...(key?[key[0],key[1]]:[]),metadata.user_id,metadata.user_id,...(key?[key[0]]:[])]};
    }
    if(!owner&&i<base){
      // dose-pens-1 (step 10): with the switch on, format 2's supplies also state their pens and strength per pen (0041).
      const columns=(COACH_COLUMNS[name]??(name==='feelings'?'local_date,feeling,timezone,updated_at':'local_date,hunger,cravings,timezone,updated_at'))+(name==='vials'&&combinationEnabled?',pens,mg_per_pen':'');
      query={sql:`SELECT ${columns}${unitColumn(name)} FROM ${name} WHERE user_id=?${metricTableFilter(name)}`,args:[metadata.user_id]};
    }
    if(compact&&(compact.from||compact.to)){
      const dates={daily_metric_values:'local_date',check_ins:'local_date',feelings:'local_date',daily_appetite:'local_date',jabs:'occurred_at',side_effects:'occurred_at',weights:"CASE WHEN date_only=1 THEN entry_date ELSE occurred_at END"};
      const column=dates[name];if(column){
        const clauses=[],args=[];for(const [bound,op] of [['from','>='],['to','<']])if(compact[bound]){
          const day=bound==='to'?nextDate(compact[bound]):compact[bound],instant=new Date(dayBoundary(day,metadata.timezone)).toISOString();
          clauses.push(column+op+(name==='weights'?"CASE WHEN date_only=1 THEN ? ELSE ? END":'?'));
          args.push(...(name==='weights'?[day,instant]:[column==='occurred_at'?instant:day]));
        }
        query={sql:`SELECT * FROM (${query.sql}) ranged WHERE ${clauses.join(' AND ')}`,args:[...query.args,...args]};
      }
    }
    // Garmin rows (and their history copies) only for a key or connection that shares Garmin data.
    if(scope.hideGarmin){
      if(name==='daily_metric_values')query={sql:`SELECT * FROM (${query.sql}) garmin_hidden WHERE source_id<>'garmin'`,args:query.args};
      if(name==='metric_sources')query={sql:`SELECT * FROM (${query.sql}) garmin_hidden WHERE id<>'garmin'`,args:query.args};
      if(name==='changes')query={sql:`SELECT * FROM (${query.sql}) garmin_hidden WHERE NOT (actor_kind='api_key' AND actor_label='Garmin')
        AND COALESCE(json_extract(before_json,'$.source_id'),'')<>'garmin' AND COALESCE(json_extract(after_json,'$.source_id'),'')<>'garmin'`,args:query.args};
    }
    const after=continuation?.export_section===i?continuation.export_after:null;
    const spec=keyset(query,!owner&&name==='settings'?['timezone']:keysOf(i),repeat?null:after,repeat?READ_LIMITS.history:READ_LIMITS.records);
    selected.push({i,name,repeat,statement:stmt(db,spec.sql,...spec.args)});
  }
  const batch=await readBatch(db,[...guards,...selected.map(q=>q.statement)]),result=descriptors.map(()=>({results:[]}));
  let count=0,bytes=0,next=null;
  for(let j=0;j<selected.length;j++)if(selected[j].repeat){
    const rows=batch[guards.length+j].results;
    if(rows.length>READ_LIMITS.history)apiFail(503,'computation_limit',{section:selected[j].name});
    count+=rows.length;bytes+=new TextEncoder().encode(JSON.stringify(rows)).length;result[selected[j].i].results=rows;
  }
  if(count>=READ_LIMITS.records||bytes>READ_LIMITS.bytes/2)apiFail(503,'computation_limit',{section:'export_references'});
  const render=async()=>{
    if(!owner&&id==='data.json'){
      // dose-enable-1: a pen supply's total_mg is rounded, as in data.json (combination.js penTotal).
      const tables=Object.fromEntries(EXPORTED_TABLES.map((name,i)=>[name,name==='vials'?result[i].results.map(v=>presentAmount(penTotal(v))):result[i].results]).filter(([name])=>Object.hasOwn(COACH_COLUMNS,name)||['feelings','daily_appetite'].includes(name)));
      // dose-export-1: with the switch on, format 2 adds catalog.brand_components (export.js).
      const brands=result[base+1].results;
      const content={format:'peakfade-shared',format_version:combinationEnabled?COMBINATION_SHARED_FORMAT_VERSION:SHARED_FORMAT_VERSION,exported_at:new Date(at).toISOString(),timezone:metadata.timezone,tables,
        catalog:{substances:result[base].results,brands,...(combinationEnabled?{brand_components:brandComponents(brands)}:{})}};
      shapeDoses(content,combinationEnabled);
      return {data:compact?compactExport(content,compact):{format:'json',page_records:count,content}};
    }
    const rendered=renderExport({id,result,now:()=>at,supplyPrices:owner,combinationEnabled}),content=await rendered.text();
    if(compact&&id==='data.json')return {data:compactExport(shapeDoses(JSON.parse(content),combinationEnabled),compact)};
    return {data:{format:format==='json'?'json':'csv',page_records:count,metadata_as_of:new Date(at).toISOString(),content:format==='json'?shapeDoses(JSON.parse(content),combinationEnabled):content}};
  };
  if(pageBytes){
    // Budget the existing formatter's actual output, including JSON escaping
    // in TextContent. CSV lookup rows do not consume returned data space.
    const references=count,candidates=selected.flatMap((q,j)=>q.repeat?[]:batch[guards.length+j].results.map(row=>({q,row})));
    const fill=n=>{
      for(const q of selected)if(!q.repeat)result[q.i].results=[];
      for(const {q,row} of candidates.slice(0,n))result[q.i].results.push(row);
      count=references+n;
    };
    const size=payload=>{const text=JSON.stringify(payload);return compact?compactBytes(payload):new TextEncoder().encode(text).length+new TextEncoder().encode(JSON.stringify(text)).length;};
    const budget=compact?pageBytes:pageBytes*2;
    let low=0,high=Math.min(candidates.length,READ_LIMITS.records-references);
    while(low<high){const mid=Math.ceil((low+high)/2);fill(mid);if(size(await render())<=budget)low=mid;else high=mid-1;}
    const kept=Math.max(low,candidates.length?1:0);fill(kept);const payload=await render();
    if(size(payload)>budget){
      const item=candidates[0];payload.oversized_items=[{section:item?.q.name??'export_references',...(compact?{record_key:item?Object.fromEntries(sectionKeys[item.q.i].map(k=>[k,item.row[k]])):null}:{id:item?sectionKeys[item.q.i].map(k=>item.row[k]):null}),
        bytes:new TextEncoder().encode(JSON.stringify(payload.data)).length,reason:'indivisible_item_with_required_references'}];
    }
    if(kept<candidates.length){
      const {q}=candidates[kept],last=result[q.i].results.at(-1);
      next={export_section:q.i,export_after:last?sectionKeys[q.i].map(k=>last[k]):continuation?.export_section===q.i?continuation.export_after:null};
    }
    return [payload,next];
  }
  for(let j=0;j<selected.length;j++){
    const q=selected[j],rows=batch[guards.length+j].results;
    if(q.repeat)continue;
    if(next)continue;
    for(const row of rows){
      const size=new TextEncoder().encode(JSON.stringify(row)).length;
      if(count===READ_LIMITS.records||bytes+size>READ_LIMITS.bytes/2){
        const last=result[q.i].results.at(-1);
        next={export_section:q.i,export_after:last?sectionKeys[q.i].map(k=>last[k]):continuation?.export_section===q.i?continuation.export_after:null};break;
      }
      result[q.i].results.push(row);count++;bytes+=size;
    }
  }
  if(next&&!selected.some(q=>!q.repeat&&result[q.i].results.length))apiFail(503,'computation_limit');
  return [await render(),next];
}
