// Intervals.icu round 1 in the app (177b): the Settings > Connections section,
// its delete dialog and the 179 line. Shown only while the server says
// intervals_enabled; nothing here renders otherwise. The section shares the
// Garmin section's styles (garmin-settings, garmin-facts, garmin-state), so the
// stylesheet is unchanged.
import { escapeHTML as e } from './chart.js';
import { formatClock, dateFormat, listFormat } from './time.js';
import { i18nOf, sourceLabel } from './i18n/labels.js';
import { localDate } from './planner.js';
import { attr, isGarmin, garminValue } from './garmin-ui.js';

export const INTERVALS_SOURCES=Object.freeze(['intervals','intervals-sdnn']);
export const INTERVALS_LABEL='Intervals.icu';
export const isIntervals=row=>INTERVALS_SOURCES.includes(row?.source_id);
export const intervalsOn=data=>data?.intervals_enabled===true;
export const intervalsValue=(data,row)=>intervalsOn(data)&&isIntervals(row);
// Settings states with a live Intervals.icu connection.
export const CONNECTED_STATES=Object.freeze(['importing','active','needs_reconnect']);
export const intervalsConnected=data=>intervalsOn(data)&&CONNECTED_STATES.includes(data.intervals?.state);
// 179a: the server's INTERVALS_GARMIN_NOTE (bootstrap intervals_note), or nothing
// when it is switched off. One line directly under the title of each screen or
// dialog that shows an Intervals.icu value, placed as Garmin's line (116c).
export const intervalsNote=data=>intervalsOn(data)&&typeof data.intervals_note==='string'&&data.intervals_note?data.intervals_note:'';
export const noteLine=data=>{const note=intervalsNote(data);return note?`<p class="source-attribution">${e(note)}</p>`:'';};
// Older manual weigh-ins have no source_id or source_label.
export function entrySource(row){
  if(isGarmin(row))return 'Garmin';
  if(isIntervals(row))return INTERVALS_LABEL;
  return row?.source_label||(row?.source&&row.source!=='manual'?row.source:'Manual');
}
export function valueSources(data,rows){
  const labels=new Set();
  for(const row of rows){
    if(!row||isGarmin(row)||isIntervals(row)||row.source_id==='manual'||row.source_kind==='manual')continue;
    const label=entrySource(row);
    // Adapted weights carry their key in source_id and omit source_kind.
    if(label!=='Manual'||row.source_kind==='api_key'||row.source_id?.startsWith('key:'))labels.add(label);
  }
  return {garmin:rows.some(row=>garminValue(data,row)),intervals:rows.some(row=>intervalsValue(data,row)),labels:[...labels]};
}
// A saved entry opened on its own, including an editor prefilled from that entry.
export const detailSource=(data,row)=>row?titleLines(data,valueSources(data,[row]))+`<p class="fine">${i18nOf(data).th('logbook.form.source',{},{source:sourceLabel(entrySource(row),row,i18nOf(data))})}</p>`:'';
export function mergeSources(...groups){
  return {garmin:groups.some(g=>g.garmin),intervals:groups.some(g=>g.intervals),labels:[...new Set(groups.flatMap(g=>g.labels??[]))]};
}
const list=listFormat({style:'long',type:'conjunction'});
export function titleLines(data,...groups){
  const {garmin,intervals,labels}=mergeSources(...groups);
  return (garmin?attr():'')+(intervals&&intervalsOn(data)?attr('Includes data from Intervals.icu')+(garmin?'':noteLine(data)):'')+(labels.length?attr(`Includes data from ${list.format(labels)}`):'');
}
export const intervalsIn=(data,rows)=>rows.some(row=>intervalsValue(data,row));

const PRIVACY='https://peakfade.com/privacy#intervals';
const dateText=d=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
const dayOf=(at,zone)=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:zone}).format(new Date(at));
function when(at,settings,now){
  const zone=settings.timezone??'UTC';
  return `${localDate(at,zone)===localDate(now,zone)?'Today':dayOf(at,zone)}, ${formatClock(at,settings)}`;
}
function facts(rows){return `<dl class="garmin-facts">${rows.map(([k,v])=>`<dt>${e(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;}
const METRIC_WORDS={sleep_hours:'sleep',hrv:'HRV',resting_hr:'resting heart rate',weight:'weight'};
const lastValues=(g,settings)=>g.last_day?`${e(dateText(g.last_day))}${g.last_received?.length?' · '+['sleep_hours','hrv','resting_hr','weight'].filter(m=>g.last_received.includes(m)).map(m=>METRIC_WORDS[m]).join(', '):''}`:'Nothing yet';

// One explicit consent at connect (GDPR Art. 9(2)(a)), as for Garmin.
const CONSENT='I consent to Peakfade reading and storing my health data from Intervals.icu: weight, resting heart rate, HRV and sleep time from my wellness records, as described in the';
const consentBox=checked=>`<label class="consent-choice"><input type="checkbox" name="intervals_consent"${checked?' checked':''}><span>${e(CONSENT)} <a href="${PRIVACY}" target="_blank" rel="noreferrer">privacy policy</a>. I can disconnect at any time.</span></label>`;
// 514a/517a/520a/521a: which devices reach Intervals.icu (official direct list; companion app for the rest).
const WORKS=['Works with','Anything that reaches your Intervals.icu wellness records. Garmin, Polar, Suunto, COROS, Huawei, Amazfit, Oura and WHOOP sync there directly. Companion apps cover the rest: IntervalsWellnessSync or HealthFit for Apple Health, Health Sync for Samsung Health or Fitbit, and SmartScaleSync for smart scales such as Withings, Renpho, Eufy and Xiaomi. These apps are not made by Peakfade. Which values arrive depends on the device.'];
// 524a (wording Daniel 59952): once connected, one short line links to the homepage device list instead of the full Works with row.
const OTHER=['Devices','<a href="https://peakfade.com/#devices" target="_blank" rel="noreferrer">See what works via Intervals.icu</a>'];
const READS=['What Peakfade reads','Weight, resting heart rate, HRV and sleep time from your Intervals.icu wellness records. HRV keeps its type: rMSSD and SDNN are never mixed. No activities, sleep score or sleep stages.'];
// 193a: Intervals.icu tells Peakfade about changes (webhooks); the daily check is a backup.
const FROM=['From','The last 90 days when you connect. After that, new values arrive within minutes, and Peakfade checks once a day as a backup.'];
const SIGN_IN='<p class="fine">You sign in at Intervals.icu and choose what to share there. Peakfade asks only to read your wellness data and never sees your Intervals.icu password.</p>';
const AI_LINE='<p class="fine">Your keys and AI connections receive Intervals.icu values like your other values, within the permissions you gave each one.</p>';
const KEYS=['Keys and AI connections','Included like your other values, within each one\'s permissions · <a href="#settings/api-keys">Keys and AI connections</a>'];
const RECONNECT={token:'Peakfade can no longer read your Intervals.icu account, so new values are not arriving. The access may have been ended in Intervals.icu.',
  scope:'Intervals.icu no longer lets Peakfade read your wellness data, so new values are not arriving.'};

// Settings > Intervals.icu. ui: {mode:'connecting'|'disconnect'|null, consent, error, notice, connectError}.
export function renderIntervalsSettings(data,{now=Date.now(),ui={}}={}){
  if(!intervalsOn(data)||data.view_context)return '';
  const g=data.intervals??{state:'none'},settings=data.settings;
  const head='<section class="panel garmin-settings intervals-settings" id="intervals" aria-labelledby="intervals-title"><h2 id="intervals-title">Intervals.icu</h2>';
  const intro='<p>Connect your Intervals.icu account once. Peakfade then imports your daily wellness values, starting with the last 90 days.</p>';
  const actions=({disconnect=true,del=true,connect=false,again=false}={})=>`<div class="button-row">${connect?`<button class="primary" type="submit"${connect==='disabled'?' disabled':''}>Connect Intervals.icu</button>`:''}${again?'<button class="primary" type="button" data-intervals-again>Connect Intervals.icu again</button>':''}${disconnect?'<button type="button" data-intervals-disconnect>Disconnect Intervals.icu</button>':''}${del?'<button type="button" class="danger" data-intervals-delete>Delete my Intervals.icu data</button>':''}</div>`;
  // 50a: "1 day", "1 weight".
  const {tn}=i18nOf(data),received=`${tn('counts.dayOfValues',g.days)} · ${tn('counts.weight',g.weights)}`;
  const error=ui.error?`<p class="form-error" role="alert">${e(ui.error)}</p>`:'';
  // The note's words come from the constant only (via intervals_note).
  const shownAs=['Shown as',intervalsNote(data)?`Intervals.icu, with &ldquo;${e(intervalsNote(data))}&rdquo; once under the title of each screen with Intervals.icu values`:'Intervals.icu'];
  const connectForm=(busy=false)=>`<form data-form="intervals-connect">${consentBox(busy||!!ui.consent)}${busy?'<div class="button-row"><button class="primary" type="submit" disabled>Opening Intervals.icu…</button></div>':actions({disconnect:false,del:false,connect:ui.consent?true:'disabled'})}</form>`;
  const confirm=ui.mode==='disconnect'?disconnectConfirm():actions();
  // 190a: switched on while any of the four secrets is missing (or before migration
  // 0031), the server reports configured false: one calm line, no Connect button.
  const notYet=g.configured===false,NOT_YET='<p>Intervals.icu is not available yet.</p>';
  // Soft launch: outside INTERVALS_TESTERS the server reports coming_soon, which comes before
  // "not available yet": the name, a Coming soon tag and one line, with no consent box or
  // Connect button. A connection made earlier keeps its card, without Connect again.
  const soon=g.coming_soon===true,SOON_LINE='<p>Import weight, resting HR, HRV and sleep from Intervals.icu.</p>';
  const soonHead=head.replace(/<\/h2>$/,' <span class="pill">Coming soon</span></h2>');
  if(g.state==='none'&&soon)return `${soonHead}${SOON_LINE}</section>`;
  if(g.state==='disconnected'&&soon)return `${soonHead}${SOON_LINE}${ui.notice?`<p role="status">${e(ui.notice)}</p>`:''}${facts([['Disconnected',e(g.disconnected_at?when(g.disconnected_at,settings,now):'Not recorded')+(g.disconnected_by==='delete_entries'?' · with Delete all entries':'')],['Kept in Peakfade',`${received}, all marked Intervals.icu`]])}<p class="fine">These values stay your data until you delete them.</p>${actions({disconnect:false})}${error}</section>`;
  if(g.state==='none'&&notYet)return `${head}${NOT_YET}</section>`;
  if(g.state==='disconnected'&&notYet)return `${head}<p class="garmin-state">Not connected</p>${ui.notice?`<p role="status">${e(ui.notice)}</p>`:''}${facts([['Disconnected',e(g.disconnected_at?when(g.disconnected_at,settings,now):'Not recorded')+(g.disconnected_by==='delete_entries'?' · with Delete all entries':'')],['Kept in Peakfade',`${received}, all marked Intervals.icu`]])}<p class="fine">These values stay your data until you delete them.</p>${NOT_YET}${actions({disconnect:false})}${error}</section>`;
  if(['none','disconnected'].includes(g.state)&&ui.mode==='connecting')return `${head}${intro}${connectForm(true)}<p role="status">Opening Intervals.icu. Sign in there and allow Peakfade to read your wellness data. You come back to this page when you are done.</p>${SIGN_IN}</section>`;
  if(g.state==='none')return `${head}${ui.connectError?`<p class="notice" role="alert"><strong>Intervals.icu was not connected.</strong> ${e(ui.connectError)}</p>`:''}${intro}${facts([WORKS,READS,FROM,shownAs])}<p class="fine">Peakfade keeps one value per day for each measurement. Your own entries always count first.</p>${connectForm(false)}${error}${SIGN_IN}${AI_LINE}</section>`;
  if(g.state==='disconnected')return `${head}<p class="garmin-state">Not connected</p>${ui.notice?`<p role="status">${e(ui.notice)}</p>`:''}${ui.connectError?`<p class="notice" role="alert"><strong>Intervals.icu was not connected.</strong> ${e(ui.connectError)}</p>`:''}${facts([['Disconnected',e(g.disconnected_at?when(g.disconnected_at,settings,now):'Not recorded')+(g.disconnected_by==='delete_entries'?' · with Delete all entries':'')],['Kept in Peakfade',`${received}, all marked Intervals.icu`]])}<p class="fine">These values stay your data until you delete them. To connect again, tick the box and choose Connect Intervals.icu.</p><form data-form="intervals-connect">${consentBox(!!ui.consent)}${actions({disconnect:false,del:true,connect:ui.consent?true:'disabled'})}</form>${error}</section>`;
  if(g.state==='needs_reconnect')return `${head}<p class="garmin-state">Connect again</p><div class="notice" role="status"><p>${e(RECONNECT[g.reconnect_reason]??RECONNECT.token)}</p><p>${soon?'':`${notYet?'Intervals.icu is not available yet.':'Connect again to continue.'} `}Values already imported stay.</p></div>${facts([['Source','Intervals.icu'],['Connected',e(dayOf(g.connected_at,settings.timezone??'UTC'))],['Last checked',e(g.last_sync_at?when(g.last_sync_at,settings,now):'Not yet')],['Imported so far',received]])}${ui.mode==='disconnect'?disconnectConfirm():actions({again:!notYet&&!soon})}${error}</section>`;
  if(g.state==='importing')return `${head}<p class="garmin-state">Importing</p><p role="status">Intervals.icu connected. Peakfade is importing the last 90 days, which usually takes a minute. Reload to see them.</p>${facts([['Source','Intervals.icu'],['Connected',e(when(g.connected_at,settings,now))],['Importing',g.import_from?`${e(dateText(g.import_from))} to today`:'The last 90 days'],READS,KEYS])}${confirm}${error}</section>`;
  const floor=g.import_floor?`<p class="fine">Days before ${e(dateText(g.import_floor))} are not imported again, since you deleted your Intervals.icu data.</p>`:'';
  return `${head}<p class="garmin-state">Connected</p>${ui.notice?`<p role="status">${e(ui.notice)}</p>`:''}${facts([['Source','Intervals.icu'],['Connected',e(dayOf(g.connected_at,settings.timezone??'UTC'))],['Last checked',e(g.last_sync_at?when(g.last_sync_at,settings,now):'Not yet')],['Latest values',lastValues(g,settings)],['Imported so far',received],OTHER,KEYS])}<p class="fine">New values arrive within minutes, and Peakfade checks Intervals.icu once a day as a backup. A value you change in Intervals.icu changes here too.</p>${floor}${confirm}${error}</section>`;
}
const disconnectConfirm=()=>'<section class="notice garmin-confirm" role="region" aria-label="Confirm disconnecting Intervals.icu"><p><strong>Disconnect Intervals.icu?</strong></p><p>Peakfade stops importing and ends its access at Intervals.icu. Values already imported stay in Peakfade as your data, still marked Intervals.icu.</p><p>To remove them too, use Delete my Intervals.icu data.</p><div class="button-row"><button type="button" class="danger" data-intervals-confirm-disconnect>Disconnect Intervals.icu</button><button type="button" data-intervals-cancel>Go back</button></div></section>';

export function renderIntervalsDeleteDialog(g,{staticOpen=false,connected=true,i18n=i18nOf()}={}){
  const {tn}=i18n;
  return `<dialog id="intervals-delete-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="intervals-delete-title" aria-describedby="intervals-delete-description"><form>
    <div class="dialog-heading"><h2 id="intervals-delete-title">Delete my Intervals.icu data</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>
    <p id="intervals-delete-description">This removes every value Peakfade imported from Intervals.icu: ${tn('counts.dayOfValues',g.days)} and ${tn('counts.weight',g.weights)}. Copies of them in your change history are removed too.</p>
    <p>Your own entries and values from other sources stay. Your values in Intervals.icu are not changed.</p>
    ${connected?'<p>Your Intervals.icu connection stays. Peakfade imports new days from tomorrow; earlier days are not imported again. To stop new days, disconnect Intervals.icu.</p>':''}
    <p><a href="/api/export/data.json" download>Download your data first</a></p>
    <p class="fine">Cloudflare keeps a recovery history of the database for up to 30 days, so deleted values can remain there until it expires. Copies you have downloaded or that another service has received cannot be recalled.</p>
    <p>This cannot be undone.</p><label>Type DELETE to confirm<input name="confirmation" autocomplete="off" autocapitalize="off" spellcheck="false" required pattern="DELETE"></label>
    <p class="form-error" role="alert"></p><div class="button-row"><button type="button" data-action="close">Cancel</button><button type="submit" class="danger" disabled>Delete my Intervals.icu data</button></div>
  </form></dialog>`;
}

// Settings controller: connect, disconnect, Delete my Intervals.icu data.
export function bindIntervals(root,{data,api,reload,current=()=>true,state}){
  const host=()=>root.querySelector('#intervals');if(!host())return;
  const redraw=()=>{const h=host();if(!h||!current())return;h.outerHTML=renderIntervalsSettings(data,{ui:state});bind();};
  const fail=error=>{state.error=error.message||'Intervals.icu could not be changed. Reload and try again.';state.mode=null;redraw();};
  const connect=async()=>{try{const result=await api('intervals/connect','POST',{consent:true});if(current())location.assign(result.authorize_url);}catch(error){fail(error);}};
  function bind(){
    const h=host();if(!h)return;
    const form=h.querySelector('[data-form="intervals-connect"]'),box=form?.querySelector('[name="intervals_consent"]');
    if(box)box.onchange=()=>{state.consent=box.checked;state.error='';redraw();};
    if(form)form.onsubmit=async event=>{
      event.preventDefault();if(!state.consent||state.mode==='connecting')return;
      state.mode='connecting';redraw();await connect();
    };
    h.querySelector('[data-intervals-again]')?.addEventListener('click',connect);
    h.querySelector('[data-intervals-disconnect]')?.addEventListener('click',()=>{state.mode='disconnect';state.error='';redraw();});
    h.querySelector('[data-intervals-cancel]')?.addEventListener('click',()=>{state.mode=null;redraw();});
    h.querySelector('[data-intervals-confirm-disconnect]')?.addEventListener('click',async()=>{
      try{data.intervals=await api('intervals/disconnect','POST',{version:data.intervals.version});state.mode=null;state.notice='Intervals.icu disconnected. Peakfade no longer imports values or has access at Intervals.icu.';await reload();}catch(error){fail(error);}
    });
    h.querySelector('[data-intervals-delete]')?.addEventListener('click',()=>openDelete());
  }
  function openDelete(){
    const holder=document.createElement('div');holder.innerHTML=renderIntervalsDeleteDialog(data.intervals,{connected:CONNECTED_STATES.includes(data.intervals.state),i18n:i18nOf(data)});
    const dialog=holder.firstElementChild;document.body.append(dialog);
    const input=dialog.querySelector('[name="confirmation"]'),submit=dialog.querySelector('[type="submit"]'),error=dialog.querySelector('[role="alert"]');
    input.oninput=()=>{submit.disabled=input.value!=='DELETE';};
    for(const b of dialog.querySelectorAll('[data-action="close"]'))b.onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.querySelector('form').onsubmit=async event=>{
      event.preventDefault();if(input.value!=='DELETE')return;submit.disabled=true;
      try{await api('intervals/delete-data','POST',{confirmation:'DELETE'});dialog.close();await reload();}catch(e2){error.textContent=e2.message;submit.disabled=false;}
    };
    dialog.showModal();
  }
  bind();
}
// Results of Intervals.icu's redirect back (hash route), shown on the Settings section.
export function callbackMessage(hash){
  if(hash==='#settings/intervals-error')return 'Sharing was not allowed at Intervals.icu, or the request expired. Nothing was saved. You can try again.';
  if(hash==='#settings/intervals-scope')return 'Intervals.icu was connected without permission to read wellness data, so Peakfade could not use it. Nothing was saved and the access was ended. Connect again and allow Wellness when Intervals.icu asks.';
  if(hash==='#settings/intervals-linked')return 'This Intervals.icu account is already connected to another Peakfade account. Nothing was saved.';
  return '';
}
