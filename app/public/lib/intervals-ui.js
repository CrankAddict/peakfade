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
import { errorText } from './session.js';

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
const dateText=(d,locale)=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},locale).format(new Date(d+'T12:00:00Z'));
const dayOf=(at,zone,locale)=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:zone},locale).format(new Date(at));
function when(at,settings,now,t){
  const zone=settings.timezone??'UTC';
  return `${localDate(at,zone)===localDate(now,zone)?t('values.today'):dayOf(at,zone,settings.locale)}, ${formatClock(at,settings)}`;
}
function facts(rows){return `<dl class="garmin-facts">${rows.map(([k,v])=>`<dt>${e(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;}
// i18n-3-8: Settings > Intervals.icu, its disconnect question and delete dialog and the results of the redirect
// back say their words through the catalog (settings.intervals.*, and settings.connection.* shared with Garmin).
// The attribution lines stay as they are (partner wording check). i18n-4-1: the connect consent is the catalog's too
// (settings.intervals.consent), in unchanged words.
const METRIC_KEYS={sleep_hours:'settings.connection.metric.sleep',hrv:'settings.connection.metric.hrv',resting_hr:'settings.connection.metric.restingHr',weight:'settings.connection.metric.weight'};
const lastValues=(g,settings,{t,th})=>g.last_day?`${e(dateText(g.last_day,settings.locale))}${g.last_received?.length?' · '+['sleep_hours','hrv','resting_hr','weight'].filter(m=>g.last_received.includes(m)).map(m=>t(METRIC_KEYS[m])).join(', '):''}`:th('settings.connection.nothingYet');

// One explicit consent at connect (GDPR Art. 9(2)(a)), as for Garmin.
const consentBox=(checked,{th})=>`<label class="consent-choice"><input type="checkbox" name="intervals_consent"${checked?' checked':''}><span>${th('settings.intervals.consent',{link:html=>`<a href="${PRIVACY}" target="_blank" rel="noreferrer">${html}</a>`})}</span></label>`;
// 514a/517a/520a/521a: which devices reach Intervals.icu (official direct list; companion app for the rest): settings.intervals.worksText.
// 524a (wording Daniel 59952): once connected, one short line links to the homepage device list instead of the full Works with row.
const DEVICES='https://peakfade.com/#devices';
// 193a: Intervals.icu tells Peakfade about changes (webhooks); the daily check is a backup (settings.intervals.fromText).
const RECONNECT={token:'settings.intervals.reconnect.token',scope:'settings.intervals.reconnect.scope'};

// Settings > Intervals.icu. ui: {mode:'connecting'|'disconnect'|null, consent, error, notice, connectError}.
export function renderIntervalsSettings(data,{now=Date.now(),ui={},i18n=i18nOf(data)}={}){
  if(!intervalsOn(data)||data.view_context)return '';
  const g=data.intervals??{state:'none'},settings=data.settings,{t,th,tn}=i18n;
  const head='<section class="panel garmin-settings intervals-settings" id="intervals" aria-labelledby="intervals-title"><h2 id="intervals-title">Intervals.icu</h2>';
  const intro=`<p>${th('settings.intervals.intro')}</p>`;
  const actions=({disconnect=true,del=true,connect=false,again=false}={})=>`<div class="button-row">${connect?`<button class="primary" type="submit"${connect==='disabled'?' disabled':''}>${th('settings.intervals.connect')}</button>`:''}${again?`<button class="primary" type="button" data-intervals-again>${th('settings.intervals.connectAgain')}</button>`:''}${disconnect?`<button type="button" data-intervals-disconnect>${th('settings.intervals.disconnect')}</button>`:''}${del?`<button type="button" class="danger" data-intervals-delete>${th('settings.intervals.delete')}</button>`:''}</div>`;
  // 50a: "1 day", "1 weight".
  const received=`${tn('counts.dayOfValues',g.days)} · ${tn('counts.weight',g.weights)}`;
  const error=ui.error?`<p class="form-error" role="alert">${e(ui.error)}</p>`:'';
  // The note's words come from the constant only (via intervals_note).
  const shownAs=[t('settings.connection.shownAs'),intervalsNote(data)?th('settings.intervals.shownAsNote',{q:html=>`&ldquo;${html}&rdquo;`},{note:intervalsNote(data)}):'Intervals.icu'];
  const signIn=`<p class="fine">${th('settings.intervals.signIn')}</p>`,source=[t('settings.connection.source'),'Intervals.icu'];
  const reads=[t('settings.intervals.reads'),th('settings.intervals.readsText')];
  const keys=[t('settings.keys.title'),`${th('settings.intervals.keysIncluded')} · <a href="#settings/api-keys">${th('settings.keys.title')}</a>`];
  const lastChecked=[t('settings.intervals.lastChecked'),e(g.last_sync_at?when(g.last_sync_at,settings,now,t):t('settings.intervals.notYet'))];
  const notConnected=ui.connectError?`<p class="notice" role="alert"><strong>${th('settings.intervals.notConnected')}</strong> ${e(ui.connectError)}</p>`:'';
  const connectForm=(busy=false)=>`<form data-form="intervals-connect">${consentBox(busy||!!ui.consent,i18n)}${busy?`<div class="button-row"><button class="primary" type="submit" disabled>${th('settings.intervals.opening')}</button></div>`:actions({disconnect:false,del:false,connect:ui.consent?true:'disabled'})}</form>`;
  const confirm=ui.mode==='disconnect'?disconnectConfirm(i18n):actions();
  // 190a: switched on while any of the four secrets is missing (or before migration
  // 0031), the server reports configured false: one calm line, no Connect button.
  const notYet=g.configured===false,NOT_YET=`<p>${th('settings.intervals.notAvailable')}</p>`;
  // Soft launch: outside INTERVALS_TESTERS the server reports coming_soon, which comes before
  // "not available yet": the name, a Coming soon tag and one line, with no consent box or
  // Connect button. A connection made earlier keeps its card, without Connect again.
  const soon=g.coming_soon===true,SOON_LINE=`<p>${th('settings.intervals.soonLine')}</p>`;
  const soonHead=head.replace(/<\/h2>$/,()=>` <span class="pill">${th('settings.intervals.comingSoon')}</span></h2>`);
  const kept=facts([[t('settings.connection.disconnected'),e(g.disconnected_at?when(g.disconnected_at,settings,now,t):t('settings.connection.notRecorded'))+(g.disconnected_by==='delete_entries'?' · '+th('settings.intervals.withDeleteAll'):'')],[t('settings.connection.kept'),th('settings.intervals.kept',{},{received})]]);
  const notice=ui.notice?`<p role="status">${e(ui.notice)}</p>`:'',stays=th('settings.connection.staysYours');
  if(g.state==='none'&&soon)return `${soonHead}${SOON_LINE}</section>`;
  if(g.state==='disconnected'&&soon)return `${soonHead}${SOON_LINE}${notice}${kept}<p class="fine">${stays}</p>${actions({disconnect:false})}${error}</section>`;
  if(g.state==='none'&&notYet)return `${head}${NOT_YET}</section>`;
  if(g.state==='disconnected'&&notYet)return `${head}<p class="garmin-state">${th('settings.connection.notConnected')}</p>${notice}${kept}<p class="fine">${stays}</p>${NOT_YET}${actions({disconnect:false})}${error}</section>`;
  if(['none','disconnected'].includes(g.state)&&ui.mode==='connecting')return `${head}${intro}${connectForm(true)}<p role="status">${th('settings.intervals.openingStatus')}</p>${signIn}</section>`;
  if(g.state==='none')return `${head}${notConnected}${intro}${facts([[t('settings.intervals.works'),th('settings.intervals.worksText')],reads,[t('settings.connection.from'),th('settings.intervals.fromText')],shownAs])}<p class="fine">${th('settings.connection.oneValue')}</p>${connectForm(false)}${error}${signIn}<p class="fine">${th('settings.intervals.aiLine')}</p></section>`;
  if(g.state==='disconnected')return `${head}<p class="garmin-state">${th('settings.connection.notConnected')}</p>${notice}${notConnected}${kept}<p class="fine">${stays} ${th('settings.intervals.connectAgainHint')}</p><form data-form="intervals-connect">${consentBox(!!ui.consent,i18n)}${actions({disconnect:false,del:true,connect:ui.consent?true:'disabled'})}</form>${error}</section>`;
  if(g.state==='needs_reconnect')return `${head}<p class="garmin-state">${th('settings.connection.connectAgain')}</p><div class="notice" role="status"><p>${e(t(RECONNECT[g.reconnect_reason]??RECONNECT.token))}</p><p>${soon?'':`${th(notYet?'settings.intervals.notAvailable':'settings.intervals.continue')} `}${th('settings.intervals.importedStay')}</p></div>${facts([source,[t('settings.connection.connected'),e(dayOf(g.connected_at,settings.timezone??'UTC',settings.locale))],lastChecked,[t('settings.intervals.importedSoFar'),received]])}${ui.mode==='disconnect'?disconnectConfirm(i18n):actions({again:!notYet&&!soon})}${error}</section>`;
  if(g.state==='importing')return `${head}<p class="garmin-state">${th('settings.intervals.importing')}</p><p role="status">${th('settings.intervals.importingStatus')}</p>${facts([source,[t('settings.connection.connected'),e(when(g.connected_at,settings,now,t))],[t('settings.intervals.importing'),g.import_from?th('settings.intervals.importFrom',{},{date:dateText(g.import_from,settings.locale)}):th('settings.intervals.last90')],reads,keys])}${confirm}${error}</section>`;
  const floor=g.import_floor?`<p class="fine">${th('settings.intervals.floor',{},{date:dateText(g.import_floor,settings.locale)})}</p>`:'';
  const devices=[t('settings.intervals.devices'),`<a href="${DEVICES}" target="_blank" rel="noreferrer">${th('settings.intervals.devicesLink')}</a>`];
  return `${head}<p class="garmin-state">${th('settings.connection.connected')}</p>${notice}${facts([source,[t('settings.connection.connected'),e(dayOf(g.connected_at,settings.timezone??'UTC',settings.locale))],lastChecked,[t('settings.intervals.latest'),lastValues(g,settings,i18n)],[t('settings.intervals.importedSoFar'),received],devices,keys])}<p class="fine">${th('settings.intervals.connectedNote')}</p>${floor}${confirm}${error}</section>`;
}
const disconnectConfirm=({th})=>`<section class="notice garmin-confirm" role="region" aria-label="${th('settings.intervals.confirmLabel')}"><p><strong>${th('settings.intervals.confirmTitle')}</strong></p><p>${th('settings.intervals.confirmText')}</p><p>${th('settings.intervals.confirmDelete')}</p><div class="button-row"><button type="button" class="danger" data-intervals-confirm-disconnect>${th('settings.intervals.disconnect')}</button><button type="button" data-intervals-cancel>${th('common.goBack')}</button></div></section>`;

export function renderIntervalsDeleteDialog(g,{staticOpen=false,connected=true,i18n=i18nOf()}={}){
  const {th,tn}=i18n;
  return `<dialog id="intervals-delete-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="intervals-delete-title" aria-describedby="intervals-delete-description"><form>
    <div class="dialog-heading"><h2 id="intervals-delete-title">${th('settings.intervals.delete')}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div>
    <p id="intervals-delete-description">${th('settings.intervals.deleteText',{},{days:tn('counts.dayOfValues',g.days),weights:tn('counts.weight',g.weights)})}</p>
    <p>${th('settings.connection.othersStay')} ${th('settings.intervals.deleteUnchanged')}</p>
    ${connected?`<p>${th('settings.intervals.deleteConnected')}</p>`:''}
    <p><a href="/api/export/data.json" download>${th('settings.connection.download')}</a></p>
    <p class="fine">${th('settings.connection.recovery')}</p>
    <p>${th('settings.connection.undone')}</p><label>${th('settings.connection.typeDelete',{},{word:'DELETE'})}<input name="confirmation" autocomplete="off" autocapitalize="off" spellcheck="false" required pattern="DELETE"></label>
    <p class="form-error" role="alert"></p><div class="button-row"><button type="button" data-action="close">${th('common.cancel')}</button><button type="submit" class="danger" disabled>${th('settings.intervals.delete')}</button></div>
  </form></dialog>`;
}

// Settings controller: connect, disconnect, Delete my Intervals.icu data.
// i18n-4-2b: the server's refusals are said by their codes (session.js errorText).
export function bindIntervals(root,{data,api,reload,current=()=>true,state}){
  const host=()=>root.querySelector('#intervals');if(!host())return;
  const redraw=()=>{const h=host();if(!h||!current())return;h.outerHTML=renderIntervalsSettings(data,{ui:state});bind();};
  const {t}=i18nOf(data),fail=error=>{state.error=errorText(error,i18nOf(data))||t('settings.intervals.failed');state.mode=null;redraw();};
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
      try{data.intervals=await api('intervals/disconnect','POST',{version:data.intervals.version});state.mode=null;state.notice=t('settings.intervals.disconnectedNotice');await reload();}catch(error){fail(error);}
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
      try{await api('intervals/delete-data','POST',{confirmation:'DELETE'});dialog.close();await reload();}catch(e2){error.textContent=errorText(e2,i18nOf(data));submit.disabled=false;}
    };
    dialog.showModal();
  }
  bind();
}
// Results of Intervals.icu's redirect back (hash route), shown on the Settings section.
export function callbackMessage(hash,{t}=i18nOf()){
  if(hash==='#settings/intervals-error')return t('settings.intervals.callbackError');
  if(hash==='#settings/intervals-scope')return t('settings.intervals.callbackScope');
  if(hash==='#settings/intervals-linked')return t('settings.intervals.callbackLinked');
  return '';
}
