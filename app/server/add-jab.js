import { HttpError } from './auth.js';
import { feedStatements } from './api-feed.js';
import { jabFlow, currentPlans, repeatSettings, repeatCarry } from '../public/lib/jab-flow.js';
import { occurrence } from '../public/lib/planner.js';
import { plannerState, planMedication, planInserts, replacementStart, overrideRows, overrideSnapshotSQL, removedOverride } from './planner-api.js';
import { check } from './change-history.js';
import { supplyUseStatements, saveWithSupplyUses } from './supply-uses.js';
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
// 438a: the app's Log dose (POST /api/add-jab) only logs, up to one hour after
// now (jab-flow.js). Only the API and MCP plan dose action passes intent 'plan'
// (api-writes.js), which plans a time after now as before.
export async function addJab({request,db,uid,body,now,jabValues,changes,intent=null,combinationEnabled}) {
  if(request.method!=='POST')fail(405,'Method not allowed.','method_not_allowed');
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['jab','repeat_days','replace_plan_id'].includes(k)))fail(400,'Unknown or invalid fields.','unknown_fields');
  const settings=await stmt(db,'SELECT timezone,time_format FROM settings WHERE user_id=?',uid).first(),time=now();
  const flowIn=settings=>{try{return jabFlow(body.jab??{},body.repeat_days,settings,time,{plan:intent==='plan'});}catch(error){fail(400,error.message,error.code);}};
  let flow=flowIn(settings);
  // Reuse every normal jab field/ownership check. jabFlow has applied the time
  // rule; the planned branch forbids fields that belong to actual injections.
  if(flow.planned&&(body.jab.pain!=null||body.jab.vial_id!=null))fail(400,'Pain and supplies can only be added to a logged dose, not a planned one.','planned_fields');
  if(flow.planned&&body.jab.used_supply_ids!==undefined)fail(400,'Other supplies apply only to logged doses.','planned_supplies');
  const {values,guards}=await jabValues(db,uid,body.jab,()=>flow.at),jabId=flow.planned?null:crypto.randomUUID();
  const state=flow.repeat?await plannerState(db,uid):null;
  const candidates=flow.repeat?currentPlans(state.plans,body.jab.medication_id):[];
  if(body.replace_plan_id!=null&&(typeof body.replace_plan_id!=='string'||!flow.repeat))fail(400,'A replacement requires a repeating plan.','replacement_needs_repeat');
  let old=null;
  if(body.replace_plan_id) {
    old=candidates.find(p=>p.id===body.replace_plan_id);if(!old)fail(409,'Current plan changed. Reload before saving.','current_plan_changed');
  }else if(candidates.length===1)old=candidates[0];
  else if(candidates.length>1)fail(400,'Choose the current plan to replace.','choose_plan_to_replace');
  // repeat-zone-1: the plan to replace is known only here, after the checks above; the new plan is read again in its zone.
  if(old)flow=flowIn(repeatSettings(settings,old));
  const from=old?replacementStart(old,flow.startDate,time):null;
  const planId=flow.plan?crypto.randomUUID():null,statements=[...guards];
  // 391a item 3: the same carry rule as Edit plan and Replace from date (390a), in this batch.
  const carry=old?repeatCarry(old,flow,planId,state.occurrence_overrides,Date.parse(from)):{carried:[],removed:[]};
  if(old)statements.push(check(db,overrideSnapshotSQL,[uid,old.id,overrideRows(state.occurrence_overrides,old.id)]));
  if(old)statements.push(stmt(db,'UPDATE plans SET valid_until_at=? WHERE user_id=? AND id=? AND active=1 AND valid_until_at IS NULL',from,uid,old.id));
  if(jabId)statements.push(stmt(db,'INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,custom_id,dose,site_id,pain,notes,vial_id,timezone) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',uid,jabId,...values));
  if(jabId)statements.push(...await supplyUseStatements(db,uid,jabId,body.jab.used_supply_ids));
  if(planId){
    const med=await planMedication(db,uid,body.jab.medication_id,combinationEnabled);
    statements.push(...planInserts(db,uid,planId,{...flow.plan,jab_site_id:values[5],jab_notes:body.jab.notes??''},med,old?.id??null,from,!!old));
    statements.push(...carry.carried.map(o=>stmt(db,"INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES(?,?,?,?,?,NULL)",uid,planId,o.original_date,o.scheduled_at??null,o.status)));
    // Preserve an exact initial UTC instant (including a repeated hour) even
    // though recurrence definitions store a minute-precision local clock.
    if(flow.planned){
      const p={...flow.plan,id:planId,...med},o=occurrence(p,flow.startDate);
      if(o.at!==flow.at)statements.push(stmt(db,"INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status) VALUES(?,?,?,?,'planned')",uid,planId,flow.startDate,new Date(flow.at).toISOString()));
    }
  }
  if(jabId)statements.push(...feedStatements(db,uid,{kind:'doses',id:jabId,action:'upsert',at:time,invalidate:['levels','period','supplies','waiting_doses']}));
  if(planId&&!changes)statements.push(...feedStatements(db,uid,{kind:'plans',id:planId,at:time,invalidate:['plans','levels','waiting_doses']}));
  try {await saveWithSupplyUses(planId&&changes?{batch:items=>changes.save(items,{kind:'plan',id:planId,action:old?'edited':'created',before:old,after:{...flow.plan,id:planId,replaces_id:old?.id??null,valid_from_at:from,jab_site_id:values[5],jab_notes:body.jab.notes??''},...(old?{removed_overrides:carry.removed.map(removedOverride)}:{})})}:db,statements);}catch(error){if(/UNIQUE/.test(error.message)||old&&/FOREIGN KEY/.test(error.message))fail(409,'Plan changed. Reload before saving.','plan_changed_saving');throw error;}
  return new Response(JSON.stringify({kind:flow.planned?'planned':'logged',logged_jab_id:jabId,plan_id:planId}),{status:201,headers:{'Content-Type':'application/json; charset=utf-8'}});
}
