import { unitColumn } from './dose-units.js';
import { HttpError } from './auth.js';
import { feedBatch } from './api-feed.js';
import { validateVialLink } from './logs-api.js';
import { vialFacts } from '../public/lib/logs.js';
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>stmt(db,sql,...args).first();
// Round 4 part 2b: each refusal keeps its English and gains a stable code, which the app says from its catalog.
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};

export async function linkJabs({db,uid,body,now}) {
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['vial_id','jab_ids'].includes(k)))fail(400,'Unknown or invalid fields.','unknown_fields');
  const validId=id=>typeof id==='string'&&id.length>0&&id.length<=100&&id.trim()===id;
  if(!validId(body.vial_id)||!Array.isArray(body.jab_ids)||body.jab_ids.length<1||body.jab_ids.length>50||!body.jab_ids.every(validId)||new Set(body.jab_ids).size!==body.jab_ids.length)fail(400,'Choose 1 to 50 distinct doses and a supply.','link_choose');
  const supply=await first(db,'SELECT * FROM vials WHERE user_id=? AND id=?',uid,body.vial_id);
  if(!supply)fail(404,'Supply not found.','supply_not_found');
  const marks=body.jab_ids.map(()=>'?').join(',');
  const selected=(await stmt(db,`SELECT * FROM jabs WHERE user_id=? AND id IN (${marks})`,uid,...body.jab_ids).all()).results;
  if(selected.length!==body.jab_ids.length)fail(404,'Dose not found.','dose_not_found');
  if(selected.some(j=>j.vial_id!==null))fail(409,'A selected dose is already linked. Reload before saving.','dose_already_linked');
  // All selected jabs are unlinked, so one normal new-link validation per
  // distinct medicine is equivalent to validating it again for every jab.
  const checked=new Set();
  for(const jab of selected){
    const medication=jab.brand_id??jab.custom_id;if(checked.has(medication))continue;
    const med=jab.brand_id?await first(db,'SELECT route FROM brands WHERE id=?',jab.brand_id):await first(db,'SELECT route,dose_unit FROM custom_medications WHERE user_id=? AND id=?',uid,jab.custom_id);
    await validateVialLink(db,uid,supply.id,medication,null,med?.route??'Injection',med?.dose_unit);checked.add(medication);
  }
  // Recheck every selection inside the one transaction. SQLite's built-in
  // integer-overflow error is a read-only assertion: a false guard aborts the
  // D1 batch, even if a jab/supply disappeared after the friendly preflight.
  // No trigger, schema or sentinel record is added, disabled or altered.
  const guard=stmt(db,`SELECT CASE WHEN (
    SELECT count(*) FROM jabs j JOIN vials v ON v.user_id=j.user_id AND v.id=?
    LEFT JOIN brands b ON b.id=j.brand_id
    LEFT JOIN custom_medications c ON c.user_id=j.user_id AND c.id=j.custom_id
    WHERE j.user_id=? AND j.id IN (${marks}) AND j.vial_id IS NULL AND v.active=1
      AND j.brand_id IS v.brand_id AND j.custom_id IS v.custom_id
      AND ((COALESCE(b.route,c.route)='By mouth' AND c.dose_unit IS NOT 'IU' AND v.type='Pack')
        OR ((COALESCE(b.route,c.route)='Injection' OR c.dose_unit='IU') AND v.type IN ('Pen','Vial')))
  )=? THEN 1 ELSE abs(-9223372036854775808) END AS eligible`,supply.id,uid,...body.jab_ids,body.jab_ids.length);
  let results;
  try{
    results=await feedBatch(db,uid,[
      guard,
      stmt(db,`UPDATE jabs SET vial_id=? WHERE user_id=? AND id IN (${marks})`,supply.id,uid,...body.jab_ids),
      stmt(db,`SELECT *${unitColumn('vials')} FROM vials WHERE user_id=? AND id=?`,uid,supply.id),
      stmt(db,'SELECT * FROM jabs WHERE user_id=?',uid),
      stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid),
    ],{kind:'doses',at:now,invalidate:['doses','supplies']});
  }catch(error){if(/integer overflow/i.test(error.message))fail(409,'Selected doses or supply changed. Reload before saving.','link_changed');throw error;}
  const current=results.at(-3).results[0],jabs=results.at(-2).results,settings=results.at(-1).results[0];
  const facts=vialFacts(current,{jabs,settings,plans:[],occurrence_overrides:[]},now);
  return {linked:body.jab_ids.length,vial_id:current.id,remaining:{[current.dose_unit==='IU'?'iu':'mg']:facts.mg,ml:facts.ml,tablets:facts.tablets}};
}
