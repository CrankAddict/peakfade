import { unitColumn, presentAmount, unitGuards } from './dose-units.js';
import { supplyPrice } from '../public/lib/decimal.js';
import { HttpError } from './auth.js';
import { feedBatch } from './api-feed.js';
import { defaultEffects } from '../public/lib/logs.js';
import { validDate, localDate, wallInstant } from '../public/lib/planner.js';
import { entryZone } from './entry-zone.js';
import { COMBINATION_ENABLED, COMBINATION_PRODUCTS, released, sameProduct, PEN_ML, MAX_PENS, supplyRow, penTotal } from './combination.js';
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const rows=async(db,sql,...args)=>(await stmt(db,sql,...args).all()).results;
const first=(db,sql,...args)=>stmt(db,sql,...args).first();
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8'}});
const fields=(b,keys)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!keys.includes(k)))fail(400,'Unknown or invalid fields.','unknown_fields');};
function text(value,name,max,required=false,code) {
  if(typeof value!=='string'||value.length>max||(required&&!value.trim()))fail(400,`Invalid ${name}.`,code);
  return required?value.trim():value;
}
// Round 4 part 2b: every refusal here has its code too (the Logbook forms say it from the catalog).
function number(value,name,min,max,code) {
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)fail(400,`Invalid ${name}.`,code);
  return value;
}
// 87b: the weight field's own sentence (common.amount.weight in kg); the same values pass.
export const validateWeightKg=value=>{
  if(typeof value!=='number'||!Number.isFinite(value)||value<20||value>400)fail(400,'Enter a weight from 20 to 400 kg.','weight_range');
  return value;
};
export function instant(raw,now) {
  if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw)||!validDate(raw.slice(0,10)))fail(400,'Use a valid UTC instant from 1900 to 2199.','instant_range');
  const at=Date.parse(raw);
  if(!Number.isFinite(at)||at>now||new Date(at).toISOString().slice(0,19)!==raw.slice(0,19))fail(400,'Use a valid UTC instant at or before now.','instant_before_now');
  return new Date(at).toISOString();
}
export async function seedEffects(db,uid) {
  await db.batch(defaultEffects().map(e=>stmt(db,'INSERT INTO effect_types(user_id,id,name,builtin) VALUES(?,?,?,1) ON CONFLICT(user_id,id) DO NOTHING',uid,e.id,e.name)));
}
// dose-pens-1 (Glemway/CagriSema step 10): supplies without 0041's two keys while the switch is off (combination.js supplyRow).
// dose-enable-1b: a pen supply's total reads rounded here and in every supply answer below (combination.js penTotal); the
// rows the checks use (`old`, validateVialLink) stay as stored.
export async function logsState(db,uid,combinationEnabled=COMBINATION_ENABLED) {
  const [weights,side_effects,effect_types,vials,check_ins,jab_supply_uses]=await Promise.all([
    rows(db,'SELECT * FROM weights WHERE user_id=? ORDER BY occurred_at DESC,id',uid),
    rows(db,'SELECT * FROM side_effects WHERE user_id=? ORDER BY occurred_at DESC,id',uid),
    rows(db,'SELECT * FROM effect_types WHERE user_id=? ORDER BY builtin DESC,name,id',uid),
    rows(db,`SELECT *${unitColumn('vials')} FROM vials WHERE user_id=? ORDER BY active DESC,name,id`,uid),
    rows(db,'SELECT * FROM check_ins WHERE user_id=? ORDER BY local_date DESC,occurred_at DESC,id',uid),
    rows(db,'SELECT * FROM jab_supply_uses WHERE user_id=? ORDER BY jab_id,supply_id',uid),
  ]);
  return {weights,side_effects,effect_types,vials:vials.map(v=>supplyRow(presentAmount(penTotal(v)),combinationEnabled)),check_ins,jab_supply_uses};
}
// dose-pens-1: a CagriSema or Glemway pen is one injection of one strength. The dose's amount must be the pen's strength
// per ingredient, never split, and a pen already used by another dose cannot be used again (0041 repeats both checks).
export async function validateVialLink(db,uid,vialId,medicationId,existingId=null,route='Injection',unit='mg',dose=null) {
  if(vialId==null||vialId==='')return null;
  // Wording round (104e-h): plain sentences; the check is text()'s (a string of at most 100, not blank, trimmed).
  if(typeof vialId!=='string'||vialId.length>100||!vialId.trim())fail(400,'Check the supplies and try again.','invalid_supplies');
  const id=vialId.trim(),v=await first(db,'SELECT * FROM vials WHERE user_id=? AND id=?',uid,id);
  // A CagriSema-logged dose may use a Glemway-logged pen, and the reverse: one product (combination.js sameProduct).
  if(!v || !((v.brand_id??v.custom_id)===medicationId||sameProduct(v.brand_id,medicationId)))fail(400,'This supply is not available for this medicine.','supply_item_not_found');
  if(route==='By mouth'&&unit!=='IU'?v.type!=='Pack':!['Pen','Vial'].includes(v.type))fail(400,'Choose a pack for a medicine taken by mouth, or a pen or vial for an injection.','supply_item_kind');
  if(!v.active && (!existingId || !(await first(db,'SELECT id FROM jabs WHERE user_id=? AND id=? AND vial_id=?',uid,existingId,id))))fail(400,'Choose an active pen, vial or pack.','supply_item_active');
  if(v.pens!=null){
    if(dose!==null&&dose!==v.mg_per_pen)fail(400,'The dose and the pen are different strengths.','supply_strength_mismatch');
    const used=await first(db,'SELECT count(*) AS n FROM jabs WHERE user_id=? AND vial_id=? AND id IS NOT ?',uid,id,existingId);
    if(used.n>=v.pens)fail(409,'This supply does not have enough pens left.','supply_pens_exceeded');
  }
  return id;
}
export async function logsApi({request,db,uid,resource,id,body,now,changes,combinationEnabled=COMBINATION_ENABLED}) {
  if(resource==='feelings'||resource==='appetite')fail(410,'Daily check-ins have moved. Reload Peakfade to use timed check-ins.','check_ins_moved');
  const tables={weights:'weights','side-effects':'side_effects',effects:'effect_types',vials:'vials'},table=tables[resource];if(!table)return null;
  const method=request.method,old=id?await first(db,`SELECT *${unitColumn(table)} FROM ${table} WHERE user_id=? AND id=?`,uid,id):null;
  const feed={kind:resource==='vials'?'supplies':resource,id,at:now(),action:'upsert',invalidate:[resource==='weights'?'weight_trend':resource]};
  if(id&&!old)fail(404,'Entry not found.','entry_not_found');
  const shown=row=>resource==='vials'?supplyRow(presentAmount(penTotal(row)),combinationEnabled):presentAmount(row);
  if(method==='GET')return json(id?shown(old):(await rows(db,`SELECT *${unitColumn(table)} FROM ${table} WHERE user_id=?`,uid)).map(shown));
  if(method==='DELETE' && id) {
    if(resource==='vials')fail(405,'Mark empty instead of deleting.','supply_mark_empty');
    if(resource==='effects') {
      if(old.builtin)fail(400,'Built-in effects stay available.','builtin_effect_kept');
      await feedBatch(db,uid,[stmt(db,'UPDATE effect_types SET active=0 WHERE user_id=? AND id=?',uid,id)],feed);return json({archived:true});
    }
    await feedBatch(db,uid,[stmt(db,`DELETE FROM ${table} WHERE user_id=? AND id=?`,uid,id)],{...feed,action:'deleted'});return json({deleted:true});
  }
  if(!(method==='POST'&&!id||method==='PUT'&&id))fail(405,'Method not allowed.','method_not_allowed');
  const key=id??crypto.randomUUID(),settings=await first(db,'SELECT timezone FROM settings WHERE user_id=?',uid);
  let columns,values,guards=[];
  if(resource==='weights') {
    fields(body,['date','occurred_at','kg','notes','source','timezone']);
    settings.timezone=entryZone(body.timezone,old?.timezone??old?.entry_timezone??settings.timezone);
    if(!validDate(body.date)||body.date>localDate(now(),settings.timezone))fail(400,'Use a valid date at or before today.','date_not_future');
    const dateOnly=body.occurred_at==null;
    // A new date-only weight entered today uses save time as its ordering
    // anchor, not a reported measurement time. Keep that anchor on later edits.
    const retained=old?.date_only&&old.entry_date===body.date&&(old.timezone??old.entry_timezone)===settings.timezone;
    const at=dateOnly?(retained?Date.parse(old.occurred_at):body.date===localDate(now(),settings.timezone)?now():(wallInstant(body.date,'00:00',settings.timezone)??wallInstant(body.date,'12:00',settings.timezone))):Date.parse(instant(body.occurred_at,now()));
    if(at==null || (!dateOnly&&localDate(at,settings.timezone)!==body.date))fail(400,'Date and time must refer to the same local day.','same_local_day');
    if((body.source??'manual')!=='manual')fail(400,'Only manual weight entry is available.','manual_weight_only');
    columns=['occurred_at','kg','notes','source','date_only','entry_date','entry_timezone','timezone'];
    values=[new Date(at).toISOString(),validateWeightKg(body.kg),text(body.notes??'','notes',500,false,'invalid_notes'),'manual',dateOnly?1:0,body.date,settings.timezone,settings.timezone];
  }
  if(resource==='effects') {
    fields(body,['name','active']);if(old?.builtin)fail(400,'Built-in effects cannot be renamed or archived.','builtin_effect');
    if(![undefined,0,1].includes(body.active))fail(400,'Invalid active flag.','invalid_active');
    columns=['name','active'];values=[text(body.name,'effect name',80,true,'invalid_effect_name'),body.active??1];
  }
  if(resource==='side-effects') {
    fields(body,['occurred_at','effect_id','severity','notes','timezone']);
    const zone=entryZone(body.timezone,old?.timezone??settings.timezone);
    const effect=await first(db,'SELECT * FROM effect_types WHERE user_id=? AND id=?',uid,text(body.effect_id,'effect',100,true,'invalid_effect'));
    if(!effect||(!effect.active&&old?.effect_id!==effect.id))fail(400,'Choose an active effect.','choose_active_effect');
    if(!Number.isInteger(body.severity)||body.severity<1||body.severity>3)fail(400,'Choose Mild, Moderate or Severe.','choose_severity');
    columns=['occurred_at','effect_id','type','severity','notes','timezone'];values=[instant(body.occurred_at,now()),effect.id,effect.name,body.severity,text(body.notes??'','notes',500,false,'invalid_notes'),zone];
  }
  if(resource==='vials') {
    fields(body,['type','name','medication_id','total_mg','total_iu','total_ml','tablets_per_pack','mg_per_tablet','pieces','first_used_override','active','how_many','price','currency',...(combinationEnabled?['pens','mg_per_pen']:[])]);
    if(id&&body.how_many!==undefined)fail(400,'How many is only available when adding supplies.','how_many_adding');
    if(!id&&(!Number.isInteger(body.how_many??1)||(body.how_many??1)<1||(body.how_many??1)>50))fail(400,'Enter a whole number from 1 to 50.','how_many_range');
    if(!['Vial','Pen','Pack','Other'].includes(body.type))fail(400,'Choose a valid supply type.','invalid_supply_type');
    // 132b: an active flag other than 0 or 1 has its own code and sentence (it answered invalid_supply_type before).
    if(![undefined,0,1].includes(body.active))fail(400,'Choose whether the supply is active or empty.','invalid_supply_active');
    const other=body.type==='Other';
    if(other&&['medication_id','total_mg','total_iu','total_ml','tablets_per_pack','mg_per_tablet'].some(key=>body[key]!=null))fail(400,'Other supplies have pieces, not medicine or strength.','other_supply_pieces');
    if(!other&&body.pieces!=null)fail(400,'Pieces apply only to Other supplies.','pieces_other_only');
    if(old?.type==='Other'&&!other&&await first(db,'SELECT jab_id FROM jab_supply_uses WHERE user_id=? AND supply_id=? LIMIT 1',uid,id))fail(409,'Other supply is linked to logged doses.','other_supply_linked');
    // An unreleased combination product is refused as an unknown medicine is (combination.js).
    const med=other?null:text(body.medication_id,'medicine',100,true,'invalid_medication'),brand=other||!released(med,combinationEnabled)?null:await first(db,'SELECT id FROM brands WHERE id=?',med);
    const custom=brand?null:await first(db,'SELECT id,dose_unit FROM custom_medications WHERE user_id=? AND id=?',uid,med);
    const iu=custom?.dose_unit==='IU';
    guards=unitGuards(db,uid,custom?.id,iu?'IU':'mg');
    if(iu && body.type==='Pack')fail(400,'Choose a vial or pen for a medicine measured in IU.','iu_supply_kind');
    if(iu ? body.total_mg!=null : body.total_iu!=null)fail(400,'Supply total must match the medicine’s dose unit.','supply_unit_mismatch');
    if(!other&&!brand&&!custom)fail(400,'Medicine not found.','medication_not_found');
    if(old && (old.brand_id??old.custom_id)!==med && await first(db,'SELECT id FROM jabs WHERE user_id=? AND vial_id=? LIMIT 1',uid,id))fail(409,'Medicine is linked to logged doses.','medication_linked');
    const used=body.first_used_override??null;
    if(used!==null&&(!validDate(used)||used>localDate(now(),settings.timezone)))fail(400,'First used must be a valid date at or before today.','first_used_date');
    // dose-pens-1: a CagriSema or Glemway supply is a number of pens and the strength of each (mg of each ingredient);
    // the server works out its totals (0041). Every other supply keeps its fields and has neither.
    const pen=!!brand&&Object.hasOwn(COMBINATION_PRODUCTS,brand.id);
    if(!pen&&(body.pens!=null||body.mg_per_pen!=null))fail(400,'Pens and a strength per pen apply only to CagriSema and Glemway.','pens_combination_only');
    let mg=null,ml=null,tablets=null,perTablet=null,pieces=null,pens=null,perPen=null;
    if(pen){
      if(body.type!=='Pen')fail(400,'Choose Pen for CagriSema and Glemway.','combination_pen_type');
      if(body.total_mg!=null||body.total_iu!=null||body.total_ml!=null)fail(400,'Enter the number of pens and the strength per pen.','combination_pen_fields');
      if(!Number.isInteger(body.pens)||body.pens<1||body.pens>MAX_PENS)fail(400,'Enter a whole number of pens from 1 to 100.','pens_range');
      if(typeof body.mg_per_pen!=='number'||!Number.isFinite(body.mg_per_pen)||body.mg_per_pen<=0||body.mg_per_pen>1000)fail(400,'Enter a strength per pen above 0 and up to 1000 mg.','mg_per_pen_range');
      pens=body.pens;perPen=body.mg_per_pen;mg=pens*perPen;ml=pens*PEN_ML;
      // An edit keeps every linked dose: no fewer pens than doses, and the strength they were logged at.
      if(old){
        const linked=(await rows(db,'SELECT dose FROM jabs WHERE user_id=? AND vial_id=?',uid,id));
        if(linked.length>pens)fail(409,'More doses are already linked than that number of pens.','supply_pens_below_used');
        if(linked.some(j=>j.dose!==perPen))fail(409,'The dose and the pen are different strengths.','supply_strength_mismatch');
      }
    }else if(other){
      pieces=number(body.pieces,'pieces',0,100000,'invalid_pieces');
      if(!Number.isInteger(pieces))fail(400,'Pieces must be a whole number.','pieces_whole');
    }else if(body.type==='Pack'){
      if(body.total_ml!=null)fail(400,'Packs have tablets, not fluid.','pack_no_fluid');
      tablets=number(body.tablets_per_pack,'tablets per pack',1,100000,'invalid_tablets_per_pack');
      if(!Number.isInteger(tablets))fail(400,'Tablets per pack must be a whole number.','tablets_whole');
      perTablet=number(body.mg_per_tablet,'mg per tablet',Number.MIN_VALUE,100000,'invalid_mg_per_tablet');
      mg=number(tablets*perTablet,'total medicine',Number.MIN_VALUE,100000,'invalid_total_medication');
      if(body.total_mg!=null&&body.total_mg!==mg)fail(400,'Pack total must equal tablets times mg per tablet.','pack_total');
    }else{
      if(body.tablets_per_pack!=null||body.mg_per_tablet!=null)fail(400,'Tablet fields apply only to packs.','tablet_fields_packs');
      mg=number(iu?body.total_iu:body.total_mg,'total medicine',Number.MIN_VALUE,100000,'invalid_total_medication');ml=number(body.total_ml,'total fluid',Number.MIN_VALUE,1000,'invalid_total_fluid');
      if(!Number.isFinite(mg/ml)||mg/ml===0)fail(400,'Strength must be finite and positive.','strength_positive');
    }
    columns=['type','name','brand_id','custom_id','total_mg','total_ml','first_used_override','active','tablets_per_pack','mg_per_tablet','pieces'];
    values=[body.type,text(body.name??'','name',80,other,'invalid_name'),brand?.id??null,custom?.id??null,mg,ml,used,body.active??1,tablets,perTablet,pieces];
    // Off, the statement is the one before 0041 (the Worker is deployed first, DEPLOY.md).
    if(combinationEnabled){columns.push('pens','mg_per_pen');values.push(pens,perPen);}
    // A priced pen's post-image carries its pens, for the API's per-pen components (api-doses.js).
    if(combinationEnabled)feed.columns=',pens,mg_per_pen';
    if(other && (body.price!=null && body.price!=='' || body.currency!=null && body.currency!==''))fail(400,'Prices apply only to pens, vials and packs.','price_supplies_only');
    if(Object.hasOwn(body,'price') || Object.hasOwn(body,'currency') || (other && old?.type!=='Other' && id)){
      let pair;
      // The shared check's refusal (decimal.js) with its code (price_*).
      try { pair=supplyPrice(body.price,body.currency); } catch(error){fail(400,error.message,error.code);}
      columns.push('price','currency');values.push(pair.price,pair.currency);
    }
    // A priced edit requires a new scoped read. Shared feed post-images omit private fields.
    if(id && (old.price!=null || body.price!=null)){feed.action='invalidate';feed.invalidate=['supplies'];}
  }
  if(id)await feedBatch(db,uid,[...guards,stmt(db,`UPDATE ${table} SET ${columns.map(c=>`${c}=?`).join(',')} WHERE user_id=? AND id=?`,...values,uid,id)],feed);
  else {
    const insert=stmt(db,`INSERT INTO ${table}(user_id,id,${columns.join(',')}) VALUES(${Array(columns.length+2).fill('?').join(',')})`,uid,key,...values);
    if(resource==='effects'&&changes)await changes.save([insert],{kind:'effect',id:key,action:'added',before:null,after:{id:key,name:values[0]}});
    else if(resource==='vials')await feedBatch(db,uid,[...guards,insert,...Array.from({length:(body.how_many??1)-1},()=>stmt(db,`INSERT INTO ${table}(user_id,id,${columns.join(',')}) VALUES(${Array(columns.length+2).fill('?').join(',')})`,uid,crypto.randomUUID(),...values))],{...feed,id:key,action:'invalidate'});
    else await feedBatch(db,uid,[insert],{...feed,id:key});
  }
  return json(shown(await first(db,`SELECT *${unitColumn(table)} FROM ${table} WHERE user_id=? AND id=?`,uid,key)),id?200:201);
}
