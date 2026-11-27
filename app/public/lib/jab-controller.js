import { entryInstant, readableZone } from './entry-time.js';
import { jabTiming, jabFlow, currentPlans, repeatReplacementDate, repeatCarry } from './jab-flow.js';
import { planCarry, carryKey, showSaveNotice, clearSaveNotice, renderSaveNotice } from './planner-ui.js';
import { calendarLabel, formVialUnits } from './logs-ui.js';
import { mg, escapeHTML as e } from './chart.js';
import { medicationRoute, customDoseUnit, medicationUnit, SUPPLIES_NAME } from './catalog.js';
import { parseDecimal } from './decimal.js';

export function bindSiteManagement(dialog,{navigate,confirmLeave=message=>confirm(message)}={}) {
  bindManagement(dialog,'[data-manage-sites]','sites',navigate,confirmLeave);
}
export function bindSupplyManagement(dialog,{navigate,confirmLeave=message=>confirm(message)}={}) {
  bindManagement(dialog,'[data-manage-supplies]',SUPPLIES_NAME.toLowerCase(),navigate,confirmLeave);
}
export function bindEffectManagement(dialog,{navigate,confirmLeave=message=>confirm(message)}={}) {
  bindManagement(dialog,'[data-manage-effects]','custom effects',navigate,confirmLeave,'side effect');
}
function bindManagement(dialog,selector,name,navigate,confirmLeave,entry='dose') {
  const form=dialog.querySelector('form');let entered=false;
  // Initial saved/default values do not count as new entry in this dialog.
  // Keep the flag after a change is reverted, including incomplete native input.
  for(const type of ['input','change'])form.addEventListener(type,()=>{entered=true;});
  dialog.addEventListener('click',event=>{
    if(!event.target.closest(selector))return;
    event.preventDefault();
    if(entered&&!confirmLeave(`Leave this unsaved ${entry} to manage ${name}?`))return;
    dialog.close();navigate();
  });
}

export function addition(fields,data,now) {
  const settings={...data.settings,timezone:fields.timezone??data.settings.timezone},occurred_at=entryInstant(undefined,fields,settings);
  const repeat_days=fields.repeat_days===''||fields.repeat_days==null?null:Number(fields.repeat_days);
  const timing=jabTiming({occurred_at},repeat_days,data.settings,now);
  const jab={occurred_at,timezone:settings.timezone,medication_id:fields.medication_id,...customDoseUnit(data,fields.medication_id),dose:parseDecimal(fields.dose,{min:.000001}),site_id:medicationRoute(data,fields.medication_id)==='By mouth'?null:fields.site_id,
    notes:fields.notes??'',...(medicationRoute(data,fields.medication_id)==='By mouth'?{}:{pain:timing.planned?null:fields.pain||null}),vial_id:timing.planned?null:fields.vial_id||null,
    ...(!timing.planned&&fields.used_supply_ids!==undefined?{used_supply_ids:fields.used_supply_ids}:{})};
  return {timing,body:{jab,repeat_days,...(repeat_days&&fields.replace_plan_id?{replace_plan_id:fields.replace_plan_id}:{})}};
}
// 391a item 3: the moves and skips a Log dose with Repeat would remove from the
// plan it replaces, computed as the server saves them (repeatCarry, planCarry's cutoff).
export function repeatRemoved(data,body,now) {
  if(!body?.repeat_days)return [];
  const flow=jabFlow(body.jab,body.repeat_days,data.settings,now),plans=currentPlans(data.plans??[],body.jab.medication_id);
  const old=body.replace_plan_id?plans.find(p=>p.id===body.replace_plan_id):plans.length===1?plans[0]:null;
  if(!old||!flow.plan)return [];
  const {from}=planCarry(data,flow.plan,{now,oldId:old.id,fromDate:repeatReplacementDate(flow,data.settings,old)});
  return repeatCarry(old,flow,'draft',data.occurrence_overrides??[],Date.parse(from)).removed;
}
// Shows the plan editor's in-page notice (Save anyway / Cancel) in place of the
// Log dose button when rows would be removed; true while it waits. Save anyway
// submits again with the notice's key, which then lets the save through.
export function holdForRemoved(form,data,body,now) {
  const lost=repeatRemoved(data,body,now),key=carryKey(lost);
  if(!lost.length||form.dataset.saveAnyway===key)return false;
  showSaveNotice(form,renderSaveNotice(data,lost,now),key);return true;
}
export const closeRemovedNotice=form=>clearSaveNotice(form);
export function refreshVialUnits(form,data,original=null) {
  const output=form.querySelector('[data-vial-units]');
  if (!output) return;
  const select=form.querySelector('[name="vial_id"]');
  const label=select && !select.disabled ? formVialUnits(data,form.querySelector('[name="dose"]').value,select.value,original) : '';
  if (output.textContent!==label) output.textContent=label;
  output.hidden=!label;
}
export function refreshAddition(form,data,now) {
  const fields=Object.fromEntries(new FormData(form));
  try {
    const {timing}=addition(fields,data,now);
    form.querySelector('[type="submit"]').textContent=timing.button;
    form.querySelector('#planned-jab-note').hidden=!timing.planned;
    for(const label of form.querySelectorAll('[data-actual-only]')) {
      label.hidden=timing.planned;const select=label.querySelector('select');if(select)select.disabled=timing.planned;
      if(label.id==='used-supplies')label.disabled=timing.planned;
    }
    const host=form.querySelector('#repeat-plan'),plans=currentPlans(data.plans??[],fields.medication_id);
    const old=plans.find(p=>p.id===fields.replace_plan_id)??plans[0];
    const from=timing.repeat&&old?repeatReplacementDate(timing,data.settings,old):null;
    const key=JSON.stringify([timing.startDate,timing.repeat,from,fields.replace_plan_id,plans.map(p=>p.id)]);
    if(host.dataset.key!==key){
      host.dataset.key=key;
      host.innerHTML=repeatPlanHTML(data,fields,timing,now);
    }
  } catch {
    // Incomplete date/time input is validated on submit. Never infer a dose.
    form.querySelector('#repeat-plan').innerHTML='';
    delete form.querySelector('#repeat-plan').dataset.key;
  }
}
export function repeatPlanHTML(data,fields,timing,now) {
  const plans=currentPlans(data.plans??[],fields.medication_id),old=plans.find(p=>p.id===fields.replace_plan_id)??plans[0];
  const from=timing.repeat&&old?repeatReplacementDate(timing,data.settings,old):null;
  return timing.repeat&&plans.length?`${plans.length>1?`<label>Current plan to replace<select name="replace_plan_id" required><option value="">Choose a plan</option>${plans.map(p=>`<option value="${e(p.id)}"${p.id===fields.replace_plan_id?' selected':''}>${e(calendarLabel(p.start_date,data.settings,now))} · ${e(p.local_time)} · ${mg(p.dose,medicationUnit(data,p))}</option>`).join('')}</select></label>`:''}<p class="fine">Replaces your current plan for this medication from ${e(calendarLabel(from,data.settings,now))}${old.timezone!==data.settings.timezone?` in ${e(readableZone(old.timezone))}`:''}</p>`:'';
}
