import { entryInstant, entrySettings, readableZone, nativeInput } from './entry-time.js';
import { jabTiming, jabFlow, currentPlans, repeatSettings, repeatCarry, tooFarAhead, unlinksPlanned, otherPlannedMedicine } from './jab-flow.js';
import { localDate, occurrence, withLinkedHistory } from './planner.js';
export { FUTURE_LOG_ERROR, tooFarAhead, EDIT_TIME_ERROR, tooLateForEdit } from './jab-flow.js';
import { planCarry, carryKey, showSaveNotice, clearSaveNotice, renderSaveNotice, decimalMark, decimalText, zoneName } from './planner-ui.js';
import { calendarLabel, formVialUnits } from './logs-ui.js';
import { medicationOf } from './logs.js';
import { mg, keepMg, escapeHTML as e } from './chart.js';
import { medicationRoute, customDoseUnit, medicationUnit } from './catalog.js';
import { pairedDose, sameProduct } from './composition.js';
// dose-entry-1: the dialog's medicine change relabels the dose field by these (app.js).
export { doseComponents } from './composition.js';
import { refreshDosePreviews } from './medication-ui.js';
import { parseDecimal, fillAmount } from './decimal.js';
import { amountText } from './amount-field.js';
import { dueOccurrences, matchLimit, upcomingSlot, earlyMatches, isUpcoming, linkableJab } from './due.js';
import { formatDay, formatClock } from './time.js';
import { english } from './i18n/translator.js';
import { i18nOf } from './i18n/labels.js';
import { errorText } from './session.js';

// i18n-3-3: each question is one whole sentence (logbook.leave.*); the caller passes its translator.
export function bindSiteManagement(dialog,{navigate,confirmLeave=message=>confirm(message),i18n=english}={}) {
  bindManagement(dialog,'[data-manage-sites]',i18n.t('logbook.leave.sites'),navigate,confirmLeave);
}
export function bindSupplyManagement(dialog,{navigate,confirmLeave=message=>confirm(message),i18n=english}={}) {
  bindManagement(dialog,'[data-manage-supplies]',i18n.t('logbook.leave.supplies'),navigate,confirmLeave);
}
export function bindEffectManagement(dialog,{navigate,confirmLeave=message=>confirm(message),i18n=english}={}) {
  bindManagement(dialog,'[data-manage-effects]',i18n.t('logbook.leave.effects'),navigate,confirmLeave);
}
// site-guide-1: the site guide opens over Log dose as a sibling dialog (site-guide.js openSiteGuide), so its Facts and
// sources link is not inside this dialog. The returned function is that link's action: once anything was entered (as
// bindManagement counts it) it asks first; it closes this dialog and navigates unless the person stays, and says which.
export function siteGuideSources(dialog,{navigate,confirmLeave=message=>confirm(message),i18n=english}={}) {
  const form=dialog.querySelector('form');let entered=false;
  for(const type of ['input','change'])form.addEventListener(type,()=>{entered=true;});
  return ()=>{
    if(entered&&!confirmLeave(i18n.t('logbook.leave.sources')))return false;
    dialog.close();navigate();return true;
  };
}
function bindManagement(dialog,selector,question,navigate,confirmLeave) {
  const form=dialog.querySelector('form');let entered=false;
  // Initial saved/default values do not count as new entry in this dialog.
  // Keep the flag after a change is reverted, including incomplete native input.
  for(const type of ['input','change'])form.addEventListener(type,()=>{entered=true;});
  dialog.addEventListener('click',event=>{
    if(!event.target.closest(selector))return;
    event.preventDefault();
    if(entered&&!confirmLeave(question))return;
    dialog.close();navigate();
  });
}

// The current plan that a repeat replaces, as Log dose shows it: the chosen one, and the first until one is chosen.
const replacedPlan=(plans,fields)=>plans.find(p=>p.id===fields.replace_plan_id)??plans[0];
// repeat-zone-1: Log dose's time rule, with the start of a repeat on the clock of the plan it replaces, as the server saves it.
export function repeatTiming(data,fields,jab,repeat_days,now) {
  const old=repeat_days?replacedPlan(currentPlans(data.plans??[],fields.medication_id),fields):null;
  return jabTiming(jab,repeat_days,repeatSettings(data.settings,old),now,{i18n:i18nOf(data)});
}
export function addition(fields,data,now) {
  const settings={...data.settings,timezone:fields.timezone??data.settings.timezone},occurred_at=entryInstant(undefined,fields,settings,settings.timezone,i18nOf(data).t);
  const repeat_days=fields.repeat_days===''||fields.repeat_days==null?null:Number(fields.repeat_days);
  // 438a: Log dose only logs; a time more than an hour ahead throws FUTURE_LOG_ERROR.
  const timing=repeatTiming(data,fields,{occurred_at},repeat_days,now);
  const jab={occurred_at,timezone:settings.timezone,medication_id:fields.medication_id,...customDoseUnit(data,fields.medication_id),dose:parseDecimal(fields.dose,{min:.000001}),site_id:medicationRoute(data,fields.medication_id)==='By mouth'?null:fields.site_id,
    notes:fields.notes??'',...(medicationRoute(data,fields.medication_id)==='By mouth'?{}:{pain:fields.pain||null}),vial_id:fields.vial_id||null,
    ...(fields.used_supply_ids!==undefined?{used_supply_ids:fields.used_supply_ids}:{})};
  return {timing,body:{jab,repeat_days,...(repeat_days&&fields.replace_plan_id?{replace_plan_id:fields.replace_plan_id}:{})}};
}
// 391a item 3: the moves and skips a Log dose with Repeat would remove from the
// plan it replaces, computed as the server saves them (repeatCarry, planCarry's cutoff).
export function repeatRemoved(data,body,now) {
  if(!body?.repeat_days)return [];
  const plans=currentPlans(data.plans??[],body.jab.medication_id);
  const old=body.replace_plan_id?plans.find(p=>p.id===body.replace_plan_id):plans.length===1?plans[0]:null;
  const flow=jabFlow(body.jab,body.repeat_days,repeatSettings(data.settings,old),now,{i18n:i18nOf(data)});
  if(!old||!flow.plan)return [];
  const {from}=planCarry(data,flow.plan,{now,oldId:old.id,fromDate:flow.startDate});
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
// dose-prefill-1 (456b): a new Log dose starts from the person's own last amount for the
// chosen medicine, shown as Edit plan shows saved amounts (375a); empty before their first
// dose of it. Their own value, never a suggestion. The dose is chosen as Used supplies'
// (preferredOtherSupplies in logs.js): the latest dose of this exact brand or custom
// medicine at or before now, ties by id.
// dose-entry-1 (Glemway/CagriSema step 3): for a combination product, a dose of either of its
// entries (CagriSema or Glemway) counts, as one product; a product of one substance never
// fills a combination's amount, nor the reverse (composition.js sameProduct). Used supplies
// still follows the exact entry.
export const lastJab=(data,medication,now)=>data.jabs.filter(j=>sameProduct(data,medicationOf(j),medication)&&Date.parse(j.occurred_at)<=now)
  .sort((a,b)=>Date.parse(a.occurred_at)-Date.parse(b.occurred_at)||a.id.localeCompare(b.id)).at(-1)??null;
export const lastAmount=(data,medication,now,locale)=>decimalText(lastJab(data,medication,now)?.dose,decimalMark(locale));
// Until the person types an amount, a changed medicine brings its own last amount (or
// empty). Once they have typed one, it is never overwritten. root: the dialog or its form.
export function followLastAmount(root,data,{now=()=>Date.now(),locale,current=()=>true}={}) {
  const dose=root.querySelector('[name="dose"]'),medicine=root.querySelector('[name="medication_id"]');let typed=false;
  dose.addEventListener('input',()=>{typed=true;});
  medicine.addEventListener('change',event=>{if(!typed&&current())fillAmount(dose,lastAmount(data,event.target.value,now(),locale));});
}
// dose-entry-1: a combination product's dose preview (medication-ui.js) follows the field as it
// is typed, filled or emptied, after the dialog's own handlers. Nothing for other medicines.
export function followDosePreview(form) {
  for(const type of ['input','change'])form.addEventListener(type,()=>refreshDosePreviews(form));
}
export function refreshVialUnits(form,data,original=null) {
  const output=form.querySelector('[data-vial-units]');
  if (!output) return;
  const select=form.querySelector('[name="vial_id"]');
  const label=select && !select.disabled ? formVialUnits(data,amountText(form.querySelector('[name="dose"]')),select.value,original) : '';
  if (output.textContent!==label) output.textContent=label;
  output.hidden=!label;
}
export function refreshAddition(form,data,now) {
  const fields=Object.fromEntries(new FormData(form));
  try {
    const {timing}=addition(fields,data,now);
    const host=form.querySelector('#repeat-plan'),plans=currentPlans(data.plans??[],fields.medication_id);
    const from=timing.repeat&&plans.length?timing.startDate:null;
    const key=JSON.stringify([timing.startDate,timing.repeat,from,fields.replace_plan_id,plans.map(p=>p.id)]);
    if(host.dataset.key!==key){
      host.dataset.key=key;
      host.innerHTML=repeatPlanHTML(data,fields,timing,now);
    }
  } catch {
    // Incomplete date/time input, and a time Log dose refuses, are validated on submit. Never infer a dose.
    form.querySelector('#repeat-plan').innerHTML='';
    delete form.querySelector('#repeat-plan').dataset.key;
  }
  refreshPlannedDose(form,data,now);
}
// due-match-1 (404a item 2): Log dose shows one checkbox when the chosen medicine
// has exactly one due, unlinked slot, the slot the "Did you take it?" card shows
// for it. It starts ticked when the entered time is within the matching limit of
// that slot (matchLimit), and unticked otherwise, also while the date or time is
// incomplete. There is none when Repeat is filled or for a time Log dose refuses
// (more than an hour ahead, 438a), as there was none for a planned dose before.
// early-dose-1: when the entered time matches an upcoming slot, the checkbox is for
// that slot, ticked. The match is strict (upcomingSlot), so an entered time never fits
// a due slot as well. While an earlier slot of the medicine is still due, the person
// says which one it was instead: the latest due slot, the matching one or neither.
// Neither is the default: a late dose is then not saved as the next one unseen.
export function plannedDose(data,fields,now) {
  if(fields.repeat_days!=null&&fields.repeat_days!=='')return null;
  let at=null;
  try{
    // The same entered instant and time rule as addition(), without needing a dose.
    const zone=fields.timezone??data.settings.timezone;
    at=jabTiming({occurred_at:entryInstant(undefined,fields,{...data.settings,timezone:zone},zone,i18nOf(data).t)},null,data.settings,now,{i18n:i18nOf(data)}).at;
  }catch(error){
    if(timeErrorCode(error)==='future_log')return null;
    /* Incomplete date or time: shown unticked. */
  }
  const early=at==null?null:upcomingSlot(data,fields.medication_id,at,now),waiting=dueOccurrences(data,now).filter(o=>o.medication_id===fields.medication_id);
  if(early&&waiting.length){
    // The entered time is not in the key: another time that offers the same two doses keeps the person's choice.
    const choices=[waiting.at(-1),early];return {choices,key:JSON.stringify(choices.map(o=>[o.id,o.scheduled_at]))};
  }
  const due=early?[early]:waiting;
  if(due.length!==1)return null;
  const o=due[0];
  return {o,checked:!!early||at!=null&&Math.abs(at-o.at)<matchLimit(data,o),key:JSON.stringify([o.id,o.scheduled_at,at])};
}
// A planned dose's day and time, in its plan's zone. A coach's dose details (coach-view.js) say it with this too.
// link-details-1: zones are those of the times shown beside it, first of all the logged dose's own. The time names the plan's
// zone when one of their clocks shows another time at that very moment. So Oslo beside Copenhagen is not named, and a zone
// without daylight saving time only in the part of the year that it differs. Without zones the time is as it always was.
// zone-short-1: the name is the short one of the rest of the app at that moment, "17:00 EST".
// overview-zone-1: Overview's question writes the logged dose's own moment on the plan's clock with it (due-ui.js loggedWhen).
// overview-zone-2: the comparison is zoneName of planner-ui.js, which the other dose times on Overview use too.
export function plannedWhen(data,o,now,...zones) {
  const settings={...data.settings,timezone:o.timezone};
  return {day:formatDay(o.at,settings,now,true),time:formatClock(o.at,settings)+zoneName(o.at,o.timezone,...zones)};
}
// What the checkbox or each choice says, in the order drawn. zone is the one chosen for the dose in this window.
function plannedDoseTexts(data,dose,now,zone) {
  const {t}=i18nOf(data);
  if(dose.choices)return [...dose.choices.map(o=>{const {day,time}=plannedWhen(data,o,now,zone);return `${day} · ${time}`;}),t('logbook.dose.nonePlanned')];
  const {day,time}=plannedWhen(data,dose.o,now,zone);
  return [t('logbook.dose.plannedDose',{day,time})];
}
export function plannedDoseHTML(data,dose,now,zone) {
  const texts=plannedDoseTexts(data,dose,now,zone).map(e);
  if(dose.choices){
    const option=(attributes,text)=>`<label class="supply-jab-choice"><input type="radio" name="planned_dose" ${attributes}><span>${text}</span></label>`;
    return `<fieldset id="planned-dose-field" data-planned-key="${e(dose.key)}"><legend>${i18nOf(data).th('logbook.dose.whichPlanned')}</legend>${dose.choices.map((o,i)=>option(`value="${e(o.id)}" data-scheduled-at="${e(o.scheduled_at)}"`,texts[i])).join('')}${option('value="" checked',texts.at(-1))}</fieldset>`;
  }
  const {o}=dose;
  return `<label class="supply-jab-choice" id="planned-dose-field" data-planned-key="${e(dose.key)}"><input type="checkbox" name="planned_dose" value="${e(o.id)}" data-scheduled-at="${e(o.scheduled_at)}"${dose.checked?' checked':''}><span>${texts[0]}</span></label>`;
}
// Added before Repeat (where the planned-dose note was until 438a) and removed again
// as the state changes. A new medicine, time or slot sets the default again (for the
// choice of two doses: other doses); otherwise the choice stays.
// zone-short-1: another zone can keep the same dose or doses, and then only their words are written again.
export function refreshPlannedDose(form,data,now) {
  const fields=Object.fromEntries(new FormData(form)),dose=plannedDose(data,fields,now),field=form.querySelector('#planned-dose-field'),zone=fields.timezone??data.settings.timezone;
  if(!dose){field?.remove();return;}
  if(field?.dataset.plannedKey===dose.key){
    const texts=plannedDoseTexts(data,dose,now,zone);
    field.querySelectorAll('span').forEach((span,i)=>{span.textContent=texts[i];});
    return;
  }
  const html=plannedDoseHTML(data,dose,now,zone);
  if(field)field.outerHTML=html;
  else form.querySelector('.repeat-jab').insertAdjacentHTML('beforebegin',html);
}
// The ticked checkbox or chosen dose of a logged dose without Repeat: the slot and planned time it showed.
export function plannedDoseLink(form,fields,next) {
  const box=fields.planned_dose&&!next.body.repeat_days?form.querySelector('[name="planned_dose"]:checked'):null;
  return box?{id:box.value,scheduled_at:box.dataset.scheduledAt}:null;
}
// dose-link-1: the planned dose a logged dose counts as, however it was linked (Log dose, Overview, Taken, the API or
// an AI app), or null. A link of the old planned list (legacy_jab_links) reaches the app without its planned dose: null.
export function plannedLink(data,jab) {
  const overrides=data.occurrence_overrides??[],link=jab&&overrides.find(v=>v.status==='done'&&v.logged_jab_id===jab.id);
  const plan=link&&(data.plans??[]).find(p=>p.id===link.plan_id),o=plan?occurrence(plan,link.original_date,overrides):null;
  return o?.at==null?null:o;
}
// The data once the link of that planned dose is removed, as the server writes it: the planned dose keeps its moved time.
export const withoutLink=(data,o)=>({...data,occurrence_overrides:data.occurrence_overrides.map(v=>v.plan_id===o.plan_id&&v.original_date===o.original_date?{...v,status:'planned',logged_jab_id:null}:v)});
// The server's own check (occurrence-link.js): the planned dose must be there again, at the same time, once the link is
// gone. It is not when its plan was changed or ended after the link and before that time: the changed plan has the date.
export function canRemoveLink(data,o) {
  const plan=withLinkedHistory(data.plans??[],data.occurrence_overrides).find(p=>p.id===o.plan_id);
  return !!plan&&occurrence(plan,o.original_date,withoutLink(data,o).occurrence_overrides)?.scheduled_at===o.scheduled_at;
}
// What Overview does with the pair once the link is gone, by its own rules: it asks now ('now'); it asks at the planned
// time ('later': the answer "No, keep the planned dose" was given before and still counts); or it never offers this dose
// for that planned dose ('never'). null while the dose's own time is still ahead: Overview asks once that has come.
export function linkAgain(data,o,jab,now) {
  const next=withoutLink(data,o),open={...o,status:'planned',logged_jab_id:null},at=Date.parse(next.jabs.find(j=>j.id===jab.id)?.occurred_at);
  if(linkableJab(next,open,Math.max(now,at))?.id!==jab.id)return 'never';
  if(at>now)return null;
  return isUpcoming(open,now)&&!earlyMatches(next,now).some(m=>m.o.id===o.id)?'later':'now';
}
// dose-medicine-1: whether saving Edit dose with this medicine removes that link, by the server's own rule. Without a
// medicine ("Choose medicine") there is nothing to save.
export const medicineUnlinks=(data,o,jab,medication)=>!!medication&&unlinksPlanned({from:savedMedicine(data,jab),to:medication,planned:o.medication_id});
const savedMedicine=(data,jab)=>medicationOf(data.jabs.find(j=>j.id===jab.id)??jab);
// What is open once that link is gone: the planned dose itself, or the dose of that date in the plan that replaced its
// plan since. null when the plan has none (ended, or changed to other days) or when that time does not exist that day.
// data may still have the link or be read after it was removed.
export function openedDose(data,o) {
  const overrides=withoutLink(data,o).occurrence_overrides,plans=withLinkedHistory(data.plans??[],overrides);
  let plan=plans.find(p=>p.id===o.plan_id);
  for(let left=plans.length;plan&&left;left--){
    const slot=occurrence(plan,o.original_date,overrides),id=plan.id;
    if(slot?.status==='planned'&&slot.at!=null)return slot;
    plan=plans.find(p=>p.replaces_id===id);
  }
  return null;
}
// One sentence for each of the three: planned again, shown as Not logged, or gone from the plan. o has its time.
// link-details-1: zone is the logged dose's (here and below). A changed plan can have a zone of its own: its time then names
// that zone beside the line's time in the zone of o, also when it is the logged dose's.
const openedText=(data,o,now,zone,ahead,past,gone)=>{const slot=openedDose(data,o),{day,time}=plannedWhen(data,slot??o,now,zone,o.timezone);return i18nOf(data).t(!slot?gone:slot.at>now?ahead:past,{day,time});};
// Before saving, under the line, while the chosen medicine will remove the link.
export const medicineLinkText=(data,o,now,zone)=>openedText(data,o,now,zone,'logbook.plannedLink.medicineAhead','logbook.plannedLink.medicinePast','logbook.plannedLink.medicineGone');
// After saving. id: the planned dose the server says lost its link ("plan:date"), also when that link was made on another
// device while the window was open; without one it is the message it always was. data: read again after the save.
export function savedDoseText(data,id,now,zone) {
  const {t}=i18nOf(data),saved=t('logbook.message.doseSaved');if(!id)return saved;
  const original_date=id.slice(-10),plan_id=id.slice(0,-11),plan=(data.plans??[]).find(p=>p.id===plan_id);
  // The planned dose as it was linked, whatever became of its plan: its time names it when the plan no longer has it.
  const o=plan&&occurrence({...plan,valid_from_at:null,valid_until_at:null},original_date,data.occurrence_overrides??[]);
  return `${saved} ${o?.at==null?t('logbook.plannedLink.removedOther'):openedText(data,o,now,zone,'logbook.plannedLink.removedAhead','logbook.plannedLink.removedPast','logbook.plannedLink.removedGone')}`;
}
// link-details-1: what the window shows the dose with: the zone of its date and time, and its medicine. Its fields can change both.
const shownWith=(data,jab)=>({zone:entrySettings(jab,data.settings).timezone,medicine:medicationOf(jab)});
// The line's words. The planned medicine is named while the dose has another one, until the planned one is chosen for it. When
// the dose has the planned medicine and another one is chosen, the line stays as it is: medicineLinkText below it says that.
function plannedLinkText(data,o,jab,now,{zone,medicine}) {
  const {t}=i18nOf(data),{day,time}=plannedWhen(data,o,now,zone),named=own=>otherPlannedMedicine(data.choices,o.medication_id,own),saved=savedMedicine(data,jab);
  const name=named(saved)&&named(medicine||saved);
  return name?t('logbook.plannedLink.lineOther',{day,time,medicine:keepMg(name)}):t('logbook.plannedLink.line',{day,time});
}
// The empty place for medicineLinkText is there from the start, so a screen reader reads out what comes into it.
const plannedLinkLine=(data,o,jab,now,shown)=>`<div class="planned-link"><p class="fine">${e(plannedLinkText(data,o,jab,now,shown))}</p><button type="button" class="text-action" data-remove-link>${i18nOf(data).th('logbook.plannedLink.remove')}</button></div><div role="status" data-medicine-link></div>`;
export const medicineLinkNote=text=>text?`<p class="fine">${e(text)}</p>`:'';
// Edit dose shows this under the date and time; nothing for a dose without a link.
export function plannedLinkHTML(data,jab,now) {
  const o=plannedLink(data,jab);
  return o?`<div id="planned-link">${plannedLinkLine(data,o,jab,now,shownWith(data,jab))}</div>`:'';
}
export const plannedLinkDone=text=>`<p class="fine" role="status" tabindex="-1">${e(text)}</p>`;
export const plannedLinkError=text=>`<p class="form-error" role="alert">${e(text)}</p>`;
// The question, the result and the refusals, each of whole sentences.
export function removeLinkQuestion(data,o,jab,now,zone=shownWith(data,jab).zone) {
  const {t}=i18nOf(data),{day,time}=plannedWhen(data,o,now,zone);
  return [t('logbook.plannedLink.confirm',{day,time}),linkAgain(data,o,jab,now)==='never'?t('logbook.plannedLink.notAgain'):''].filter(Boolean).join(' ');
}
// data is still the data with the link. edited: the window has changes that aren't saved. They may change the dose's
// time or medicine, so what Overview will ask is then not said.
export function removedLinkText(data,o,jab,now,edited=false,zone=shownWith(data,jab).zone) {
  const {t}=i18nOf(data),{day,time}=plannedWhen(data,o,now,zone),again=edited?null:linkAgain(data,o,jab,now);
  return [o.at>now?t('logbook.plannedLink.removedAhead',{day,time}):t('logbook.plannedLink.removedPast',{day,time}),
    again==='now'?t('logbook.plannedLink.askNow'):again==='later'?t('logbook.plannedLink.askLater'):'',edited?t('logbook.plannedLink.unsaved'):''].filter(Boolean).join(' ');
}
// Remove link acts at once, not with Save: it is a write of its own, and the dose stays as it is. The window stays open
// and only this line is drawn again, so everything typed in the form stays. While it runs Save waits, and the other way
// round. api: the app's request; read: the account's plans, links and doses as they are now, joined to the app's data;
// changed: takes the data after a removal or such a read; notify: says the result when the window was closed meanwhile;
// current: false once the app shows other data; ready: whether a request may start.
export function bindPlannedLink(dialog,{jab,getData,api,read,changed,notify,confirmRemoval=message=>confirm(message),current=()=>true,ready=current,now=()=>Date.now()}) {
  const host=dialog.querySelector('#planned-link');if(!host)return;
  const form=dialog.querySelector('form'),save=form.querySelector('[type="submit"]'),edited=()=>form.dataset.sessionEdited!==undefined;
  const fields=()=>({zone:form.querySelector('[name="timezone"]').value,medicine:form.querySelector('[name="medication_id"]').value});
  let shown=plannedLink(getData(),jab);if(!shown)return;
  const same=link=>link?.id===shown.id&&link.scheduled_at===shown.scheduled_at;
  const done=text=>{if(!dialog.open){notify(text);return;}host.innerHTML=plannedLinkDone(text);host.querySelector('[role="status"]').focus();};
  const refuse=text=>{
    if(!dialog.open){notify(text);return;}
    host.querySelector('[role="alert"]')?.remove();host.insertAdjacentHTML('beforeend',plannedLinkError(text));
    const button=host.querySelector('[data-remove-link]');button.disabled=false;button.focus();
  };
  // The dose, its link or the planned dose is not as shown (any more), by this data: say which it is. A planned dose that
  // its changed or ended plan no longer has never comes back, so the button cannot help there.
  function explain(data) {
    const i18n=i18nOf(data),{t}=i18n,link=plannedLink(data,jab);
    if(!data.jabs.some(j=>j.id===jab.id)){refuse(errorText({code:'dose_not_found'},i18n));return;}
    if(!link){done([t('logbook.plannedLink.removedBefore'),edited()?t('logbook.plannedLink.unsaved'):''].filter(Boolean).join(' '));return;}
    const refused=same(link)&&!canRemoveLink(data,link);
    if(dialog.open&&!same(link))host.innerHTML=plannedLinkLine(data,link,jab,now(),fields());
    shown=link;refuse(t(refused?'logbook.plannedLink.refused':'logbook.plannedLink.changed'));
  }
  // dose-medicine-1: while the chosen medicine will remove the link, the window says so under the line and leaves Remove
  // link out: Save removes it then, also where the button cannot. With the medicine changed back the line is as before.
  // Once the link is gone there is no place for it. While Remove link runs its own result comes first.
  // link-details-1: the line's words follow the chosen medicine too, and both follow the zone chosen for the dose's time.
  let removing=false;
  function follow() {
    const note=host.querySelector('[data-medicine-link]');if(!note||removing||!current())return;
    const data=getData(),link=plannedLink(data,jab),{zone,medicine}=fields(),html=link&&medicineUnlinks(data,link,jab,medicine)?medicineLinkNote(medicineLinkText(data,link,now(),zone)):'';
    host.querySelector('.planned-link p').textContent=plannedLinkText(data,shown,jab,now(),{zone,medicine});
    host.querySelector('[data-remove-link]').hidden=!!html;
    if(html)host.querySelector('[role="alert"]')?.remove();
    if(note.innerHTML!==html)note.innerHTML=html;
  }
  form.addEventListener('change',event=>{if(['medication_id','timezone'].includes(event.target.name))follow();});
  host.addEventListener('click',async event=>{
    const button=event.target.closest('[data-remove-link]');
    if(!button||button.disabled||save.disabled||!ready())return;
    const data=getData();
    if(!same(plannedLink(data,jab))||!canRemoveLink(data,shown)){explain(data);return;}
    if(!confirmRemoval(removeLinkQuestion(data,shown,jab,now(),fields().zone)))return;
    button.disabled=save.disabled=removing=true;
    try{
      await api(`occurrences/${shown.id}`,'PUT',{action:'unlink',jab_id:jab.id,scheduled_at:shown.scheduled_at});
      if(!current())return;
      const before=getData(),text=removedLinkText(before,shown,jab,now(),edited(),fields().zone);
      changed(withoutLink(before,shown));done(text);
    }catch(error){
      if(error.stale||!current())return;
      // Refused: read the plan, the links and the doses again. Without that read the server's own words are shown.
      let next=null;
      if([404,409].includes(error.status))try{next=await read();}catch{/* The refusal itself is shown. */}
      if(!current())return;
      if(next){changed(next);explain(next);}else refuse(errorText(error,i18nOf(getData())));
    }finally{button.disabled=save.disabled=removing=false;follow();}
  });
}
// 438a: the inline error on the time field when a dose is more than an hour
// ahead. "Plan" opens the Plan page (app.js closes the dialog first).
export const TIME_ERROR_ID='jab-time-error';
// Two refusals belong on the time field. What is shown comes from the catalog by code. Since
// i18n-4-2 the server sends their codes (future_log, edit_time) with the two sentences of
// jab-flow.js, and the app's own checks (jab-flow.js, app.js) throw them with the same codes; no sentence is read (3b).
const TIME_ERRORS=['future_log','edit_time'];
export const timeErrorCode=error=>TIME_ERRORS.includes(error?.code)?error.code:null;
// The catalog's apostrophes are written as this message always was.
export const futureErrorHTML=(i18n=english)=>`<p class="form-error" id="${TIME_ERROR_ID}" role="alert">${i18n.th('errors.futureLog',{plan:text=>`<a href="#plan" data-plan-link>${text}</a>`}).replaceAll("'",'&#39;')}</p>`;
// 451a: Edit dose's own time error, in the same place, without the Plan link.
export const editTimeErrorHTML=({t}=english)=>`<p class="form-error" id="${TIME_ERROR_ID}" role="alert">${e(t('errors.editTime'))}</p>`;
export const isTimeError=error=>timeErrorCode(error)!==null;
const visibleTime=form=>form.querySelector('.time-input input');
// Nothing to do unless the error is shown (an element with remove()).
export function clearTimeError(form) {
  const shown=form.querySelector('#'+TIME_ERROR_ID);if(!shown?.remove)return;
  shown.remove();
  const input=visibleTime(form);if(!input)return;
  input.removeAttribute('aria-invalid');
  const ids=(input.getAttribute('aria-describedby')??'').split(' ').filter(id=>id&&id!==TIME_ERROR_ID);
  if(ids.length)input.setAttribute('aria-describedby',ids.join(' '));else input.removeAttribute('aria-describedby');
}
// Shown under the date and time, before the planned-time line, and announced.
export function showTimeError(form,error={code:'future_log'},i18n=english) {
  clearTimeError(form);
  form.querySelector('[data-clock-question]').insertAdjacentHTML('afterend',timeErrorCode(error)==='edit_time'?editTimeErrorHTML(i18n):futureErrorHTML(i18n));
  const input=visibleTime(form);if(!input)return;
  input.setAttribute('aria-invalid','true');
  input.setAttribute('aria-describedby',[...(input.getAttribute('aria-describedby')??'').split(' ').filter(Boolean),TIME_ERROR_ID].join(' '));
}
// 438a item 2: Log dose opened from a planned dose (Log as done, Mark as taken,
// Taken or Other time on the card). Planned for today in the form's zone, or for
// a later day: now. Planned for an earlier day (catching up): the planned time.
export const plannedFill=(o,zone,now)=>o.at!=null&&localDate(o.at,zone)<localDate(now,zone)?o.at:now;
// edit-dose-1 (451a item 2): the dialog's first line says which time plannedFill filled in.
export const plannedFillLine=(filled,now,{th}=english)=>th(filled===now?'logbook.dose.filledNow':'logbook.dose.filledPlanned');
// Whenever the entered date and time differ from the planned time, one line names
// it ("Planned for 17:00" on the entered day, "Planned for Fri 27 Nov at 17:00"
// otherwise), with "Use planned time" while that time is not more than an hour ahead.
export function plannedTime(data,o,fields,now) {
  if(o.at==null)return null; // A clock-gap slot has no planned instant (and offers no Log as done).
  const original=o.timezone??data.settings.timezone,zone=fields.timezone??original,settings={...data.settings,timezone:zone},{t}=i18nOf(data);
  let at=null;
  try{at=Date.parse(entryInstant(o.scheduled_at,fields,settings,original,t));}catch{/* Incomplete: it differs. */}
  if(at===o.at)return null;
  const time=formatClock(o.at,settings);
  return {text:localDate(o.at,zone)===fields.date?t('logbook.dose.plannedAt',{time}):t('logbook.dose.plannedOn',{day:formatDay(o.at,settings,now,true),time}),use:!tooFarAhead(o.at,now)};
}
export function plannedTimeLine(data,o,fields,now) {
  const line=plannedTime(data,o,fields,now);
  return line?`${e(line.text)}${line.use?` · <button type="button" class="text-action" data-use-planned>${i18nOf(data).th('logbook.dose.usePlanned')}</button>`:''}`:'';
}
export const plannedTimeHTML=(data,o,fields,now)=>{
  const line=plannedTimeLine(data,o,fields,now);
  return `<p class="fine" id="planned-time"${line?'':' hidden'}>${line}</p>`;
};
// The timed refresh rewrites the line only when it changes, so a focused or
// pressed Use planned time button is never replaced under the pointer.
export function refreshPlannedTime(form,data,o,now) {
  const host=form.querySelector('#planned-time');if(!host)return;
  const line=plannedTimeLine(data,o,Object.fromEntries(new FormData(form)),now);
  if(host.dataset.line===line)return;
  host.dataset.line=line;host.innerHTML=line;host.hidden=!line;
}
// Fills the planned date and time in the form's zone, as Now fills the current
// one; bindTimeFields then sets the fold of the saved planned instant.
export function usePlannedTime(form,data,o) {
  const zone=form.querySelector('[name="timezone"]')?.value||o.timezone||data.settings.timezone,input=nativeInput(o.at,zone);
  form.querySelector('[name="date"]').value=input.date;form.querySelector('[name="time"]').value=input.time;
  form.dispatchEvent(new Event('input',{bubbles:true}));
  form.querySelector('[data-time-now]')?.focus?.();
}
export function repeatPlanHTML(data,fields,timing,now) {
  const plans=currentPlans(data.plans??[],fields.medication_id),old=replacedPlan(plans,fields),from=timing.startDate,{th}=i18nOf(data);
  return timing.repeat&&plans.length?`${plans.length>1?`<label>${th('logbook.dose.replacePlan')}<select name="replace_plan_id" required><option value="">${th('logbook.dose.choosePlan')}</option>${plans.map(p=>`<option value="${e(p.id)}"${p.id===fields.replace_plan_id?' selected':''}>${e(calendarLabel(p.start_date,data.settings,now))} · ${e(p.local_time)} · ${pairedDose(data,p,mg(p.dose,medicationUnit(data,p)))}</option>`).join('')}</select></label>`:''}<p class="fine">${old.timezone!==data.settings.timezone?th('logbook.dose.replacesIn',{},{date:calendarLabel(from,data.settings,now),zone:readableZone(old.timezone)}):th('logbook.dose.replaces',{},{date:calendarLabel(from,data.settings,now)})}</p>`:'';
}
