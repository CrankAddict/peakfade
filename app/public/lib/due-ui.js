import { renderDoseNotes } from './coach-notes.js';
import { dueOccurrences, earlyMatches, isDue, isUpcoming, nextDueDelay, matchingJab } from './due.js';
import { medicationRoute, medicationUnit } from './catalog.js';
import { pairedDose } from './composition.js';
import { preferredVial, preferredOtherSupplies } from './logs.js';
import { mg, keepMg, escapeHTML as e } from './chart.js';
import { formatDay, formatClock, localInput } from './time.js';
import { entrySettings, shortZone } from './entry-time.js';
import { plannedWhen } from './jab-controller.js';
import { wallInstant } from './planner.js';
import { toggleText } from './list-disclosure.js';
import { i18nOf, occurrenceLabel } from './i18n/labels.js';
import { errorText } from './session.js';

const name=(data,o)=>data.choices.find(m=>m.id===o.medication_id)?.name??o.medication_id;
// overview-zone-1: the day and time of a logged dose on the clock of the plan of o, beside the planned time. By the rule of
// plannedWhen, at the logged dose's own moment: the time names the plan's zone when the dose's own zone shows another time.
// A dose without a saved zone has the account's, as in its own row (entrySettings).
const loggedWhen=(data,o,at,now,jab,account)=>plannedWhen(data,{at,timezone:o.timezone},now,jab&&entrySettings(jab,data.settings).timezone,account);
// overview-zone-2: the time in the line after answering. A logged dose has its time as it is in the data now, so a change in
// Edit dose shows; until the data has the dose it is the time of the answer.
// plan-zone-1: it names the plan's zone when the account's clock or the dose's own shows another time, after each of the
// answers. The question before "Yes, that was it" goes by the dose's own zone alone: the planned time above it names the zone.
const answeredWhen=(data,r,now)=>{
  const jab=data.jabs?.find(j=>j.id===r.jabId);
  return loggedWhen(data,r.o,jab?Date.parse(jab.occurred_at):r.loggedAt??r.o.at,now,jab,data.settings.timezone);
};
// early-dose-1: a logged dose that matches a dose planned for later has its own section and heading, first, since it
// was just logged. `early` says that the last action was there, so its error shows there.
export function renderDueCard(data,{now=Date.now(),expanded=false,busy=false,receipts=[],error='',early=false}={}) {
  const open=o=>!receipts.some(r=>r.o.id===o.id),rows=dueOccurrences(data,now).filter(open),shown=expanded?rows:rows.slice(0,3);
  const questions=earlyMatches(data,now).filter(({o})=>open(o));
  const disabled=busy?' disabled':'',i18n=i18nOf(data),{th}=i18n;
  const button=(o,action,key,match=null,primary=false)=>`<button type="button"${primary?' class="primary"':''} data-due-id="${e(o.id)}" data-due-action="${action}"${match?` data-due-jab="${e(match.id)}"`:''}${disabled}>${th(key)}</button>`;
  const row=(o,match,actions)=>{
    const settings={...data.settings,timezone:o.timezone},logged=match&&loggedWhen(data,o,Date.parse(match.occurred_at),now,match);
    return `<article class="due-row"><div><h3>${e(keepMg(name(data,o)))} <span class="muted">· ${pairedDose(data,o,mg(e(o.dose),medicationUnit(data,o)))}</span></h3><p class="entry-date">${e(formatDay(o.at,settings,now,true))} · ${e(formatClock(o.at,settings))} · ${e(shortZone(o.at,o.timezone))}</p>${match?`<p class="due-match">${th('overview.due.match',{},{day:logged.day,time:logged.time})}</p>`:''}${renderDoseNotes(data,o,{add:false})}</div><div class="row-actions">${actions}</div></article>`;
  };
  const end=ofEarly=>`${receipts.filter(r=>!!r.early===ofEarly).map(r=>`<div class="due-confirmation"><p role="status">${e(keepMg(name(data,r.o)))} · ${e(r.kind==='skipped'?i18n.t('overview.due.notTaken'):occurrenceLabel('Logged',i18n))} · ${e(answeredWhen(data,r,now).time)}</p><button type="button" data-due-undo="${e(r.o.id)}"${disabled}>${th('overview.due.undo')}</button></div>`).join('')}${error&&early===ofEarly?`<p class="form-error" role="alert">${e(error)}</p>`:''}</section>`;
  const shows=(list,ofEarly)=>list.length||receipts.some(r=>!!r.early===ofEarly)||error&&early===ofEarly;
  return `${shows(questions,true)?`<section class="panel due-card" aria-labelledby="early-title"><h2 id="early-title">${th('overview.due.earlyTitle')}</h2><div class="due-rows">${questions.map(({o,jab})=>row(o,jab,button(o,'link','overview.due.yes',jab,true)+button(o,'keep','overview.due.keep',jab))).join('')}</div>${end(true)}`:''}${shows(rows,false)?`<section class="panel due-card" aria-labelledby="due-title"><h2 id="due-title">${th('overview.due.title')}</h2><div class="due-rows" id="due-rows">${shown.map(o=>{
    const match=matchingJab(data,o,now);
    return row(o,match,button(o,match?'link':'taken',match?'overview.due.yes':'overview.due.taken',match,true)+button(o,'skip','overview.due.notTaken')+button(o,'other','overview.due.otherTime'));
  }).join('')}</div>${rows.length>3?`<button type="button" class="disclosure-toggle" data-due-more aria-controls="due-rows" aria-expanded="${expanded}"${disabled}>${toggleText(expanded,rows.length,i18n)}</button>`:''}${end(false)}`:''}`;
}

// These are the same shared defaults used by the existing Mark as taken form.
export function oralLogPayload(data,o,now=Date.now()) {
  return {jab:{occurred_at:o.scheduled_at,timezone:o.timezone,medication_id:o.medication_id,...(medicationUnit(data,o)==='IU'?{dose_unit:'IU'}:{}),dose:o.dose,
    site_id:null,notes:o.notes??'',vial_id:preferredVial(data,o.medication_id,now),
    used_supply_ids:preferredOtherSupplies(data,o.medication_id,now)}};
}
export function restoreSkipped(o) {
  if(!o.moved)return {action:'reset'};
  const input=localInput(o.at,{timezone:o.timezone,time_format:'24'});
  return {action:'move',...input,fold:wallInstant(input.date,input.time,o.timezone,'earlier')===o.at?'earlier':'later'};
}
export function createDueController({getData,api,refresh,openJab,changed,canSubmit=()=>true,now=()=>Date.now()}) {
  const state={expanded:false,busy:false,receipts:[],error:'',early:false};
  async function run(work) {
    if(state.busy||!canSubmit())return;
    state.busy=true;state.error='';changed();
    // i18n-4-2b: the server's refusal by its code, in the loaded data's translator (session.js errorText).
    try{await work();}
    catch(error){state.error=errorText(error,i18nOf(getData()));}
    finally{state.busy=false;changed();}
  }
  return {state,
    expand(){state.expanded=!state.expanded;changed();},
    reconcile(){
      const data=getData();
      state.receipts=state.receipts.filter(r=>r.kind==='linked'?(data.occurrence_overrides??[]).some(o=>`${o.plan_id}:${o.original_date}`===r.o.id&&o.status==='done'&&o.logged_jab_id===r.jabId):r.kind==='logged'?data.jabs.some(j=>j.id===r.jabId):
        (data.occurrence_overrides??[]).some(o=>`${o.plan_id}:${o.original_date}`===r.o.id&&o.status==='skipped'&&(o.scheduled_at??null)===(r.o.moved?r.o.scheduled_at:null)));
    },
    answer(id,action,jabId){return run(async()=>{
      if(!['taken','link','skip','other','keep'].includes(action)||state.receipts.some(r=>r.o.id===id))return;
      const match=['link','keep'].includes(action)?earlyMatches(getData(),now()).find(m=>m.o.id===id):null;state.early=!!match;
      if(action==='keep'&&!match)return;
      const expected=match?.o??dueOccurrences(getData(),now()).find(o=>o.id===id);if(!expected)return;
      const o=await api(`occurrences/${id}`);
      if(!isDue(o,now())&&!(match&&isUpcoming(o,now()))||['scheduled_at','dose','medication_id'].some(k=>o[k]!==expected[k])){
        await refresh();state.error=i18nOf(getData()).t('overview.due.planChanged');return;
      }
      if(action==='other'||action==='taken'&&medicationRoute(getData(),o.medication_id)!=='By mouth'){openJab(null,o);return;}
      if(action==='link'){
        const result=await api(`occurrences/${id}`,'PUT',{action:'link',jab_id:jabId,scheduled_at:o.scheduled_at});
        state.receipts.push({kind:'linked',o,jabId:result.logged_jab_id,loggedAt:Date.parse(result.occurred_at),...(match?{early:true}:{})});
      }else if(action==='keep'){
        // "No, keep the planned dose": the account remembers the answer (0042); the plan and the dose stay as they are.
        await api(`occurrences/${id}`,'PUT',{action:'keep',jab_id:jabId,scheduled_at:o.scheduled_at});
      }else if(action==='taken'){
        const result=await api(`occurrences/${id}`,'POST',oralLogPayload(getData(),o,now()));
        state.receipts.push({kind:'logged',o,jabId:result.logged_jab_id});
      }else{
        await api(`occurrences/${id}`,'PUT',{action:'skip'});state.receipts.push({kind:'skipped',o});
      }
      changed();await refresh();
    });},
    undo(id){return run(async()=>{
      const r=state.receipts.find(r=>r.o.id===id);if(!r)return;
      state.early=!!r.early;
      const current=await api(`occurrences/${id}`);
      if(r.kind==='linked'&&current.status==='done'&&current.logged_jab_id===r.jabId&&current.scheduled_at===r.o.scheduled_at)await api(`occurrences/${id}`,'PUT',{action:'unlink',jab_id:r.jabId,scheduled_at:r.o.scheduled_at});
      else if(r.kind==='logged'&&current.status==='done'&&current.logged_jab_id===r.jabId)await api(`jabs/${r.jabId}`,'DELETE');
      else if(r.kind==='skipped'&&current.status==='skipped'&&current.scheduled_at===r.o.scheduled_at)await api(`occurrences/${id}`,'PUT',restoreSkipped(r.o));
      else{await refresh();state.error=i18nOf(getData()).t('overview.due.entryChanged');return;}
      state.receipts=state.receipts.filter(item=>item!==r);await refresh();
    });},
  };
}

// Only the card is repainted by the clock. Focus/visibility and a data-free
// cross-tab signal refresh server state. No write is ever retried or queued.
export function watchDue({window,document,getData,active,paint,refresh,now=()=>Date.now(),setTimer=setTimeout,clearTimer=clearTimeout,channel=null}) {
  let timer,loading=false,again=false,stopped=false;
  function schedule(){
    clearTimer(timer);
    if(stopped||!active()||document.visibilityState==='hidden')return;
    timer=setTimer(()=>{paint();schedule();},nextDueDelay(getData(),now()));
  }
  async function sync(){
    if(stopped||!active()||document.visibilityState==='hidden')return;
    if(loading){again=true;return;}
    loading=true;
    try{await refresh();}catch{/* The existing API client owns session/offline state. */}
    finally{loading=false;paint();schedule();if(again){again=false;void sync();}}
  }
  const visible=()=>{if(document.visibilityState!=='hidden')void sync();else clearTimer(timer);};
  window.addEventListener('focus',sync);document.addEventListener('visibilitychange',visible);
  if(channel)channel.onmessage=event=>{if(event.data==='changed')void sync();};
  return {schedule,sync,stop(){stopped=true;clearTimer(timer);window.removeEventListener('focus',sync);document.removeEventListener('visibilitychange',visible);channel?.close();}};
}
