import { customDoseUnit, medicationUnit } from './lib/catalog.js';
import { BRAND } from './lib/brand.js';
import { parseDecimal } from './lib/decimal.js';
import { pageTitle, shell, renderHome, renderJabs, renderJabForm, renderJabSite, renderJabPain, engineJabs, installBody, settingsView, settingsNavigation, settingsRoute, showSettingsTab } from './lib/render.js';
import { bindAmounts } from './lib/amount-field.js';
import { updateDoseLabels, medicationPayload, openMedicationDialog } from './lib/medication-ui.js';
import { openSiteGuide } from './lib/site-guide.js';
import { bindReferenceAdd } from './lib/reference-ui.js';
import { keepAmountUnits, formatChartTooltip, hitTest, renderChart, renderReadout, rangeFor, escapeHTML, bindLevelInspection } from './lib/chart.js';
import { DAY } from './lib/engine.js';
import { editedInstant } from './lib/time.js';
import * as plannerUI from './lib/planner-ui.js';
import * as planner from './lib/planner.js';
import * as logsUI from './lib/logs-ui.js';
import * as recapUI from './lib/recap-ui.js';
import * as dayView from './lib/day-view.js';
import * as logsController from './lib/logs-controller.js';
import * as jabController from './lib/jab-controller.js';
import * as sourcesUI from './lib/sources.js';
import * as sessionUI from './lib/session.js';
import { renderConsent,bindConsent } from './lib/consent.js';
import * as entryTime from './lib/entry-time.js';
import * as setupUI from './lib/setup.js';
import * as supportUI from './lib/support-ui.js';
import * as reportUI from './lib/report-ui.js';
import * as remindersUI from './lib/reminders-ui.js';
import { bindAccountEmail } from './lib/account-email-ui.js';
import { bindKeys,keyUIState,clearKeySecret } from './lib/api-keys-ui.js';
import { bindGarmin,bindCycleDelete,callbackMessage } from './lib/garmin-ui.js';
import { bindIntervals,callbackMessage as intervalsCallbackMessage } from './lib/intervals-ui.js';

import { renderDueCard, createDueController, watchDue } from './lib/due-ui.js';
import * as coachUI from './lib/coach-ui.js';
import * as coachContext from './lib/coach-context.js';
import * as coachView from './lib/coach-view.js';
import * as viewMode from './lib/view-mode.js';
import * as coachNotes from './lib/coach-notes.js';
import * as coachHistory from './lib/coach-history.js';
import { renderWellness,loadWellness } from './lib/wellness.js';
import { hasAppMeasurements } from './lib/metric-ui.js';
import { i18nOf, viewerTranslator, storedSiteName } from './lib/i18n/labels.js';
import { browserLanguages, rememberLanguage } from './lib/language.js';

document.title = BRAND.name;
const root = document.querySelector('#app'), dialogRoot = document.querySelector('#dialog-root');
document.addEventListener('pointerover',formatChartTooltip);
// First of the document's listeners: it sees every typed amount, and stops a form whose amount is unanswered.
bindAmounts(document);
let consentShown=false;
let data, tab, range, label = '1m', crosshair = null, now = Date.now(), dragged = false, resizeTimer, chartObserver;
let editor = null, month = null, previewTimer, planHash=null;
let feelingDate, logFilter='all', logSearch='', logLimit=40, logsMonth=null, searchTimer, clearScrollRows=()=>{};
let focusLogs=false,recapPeriod='week',recapAnchor='';
let measurementRequest=0,measurementPending=null;
let clearOverviewMenu=()=>{};
let weightCrosshair=null,clearWeightChart=()=>{};
let dataGeneration=0, deletionComplete=false;
let supportDraft=null,quickCheckInDraft={};
// The report's choices, with the name and note typed for it: this window's memory only. reportHash is
// the address it was opened with, so a redraw never applies Recap's period a second time.
let reportState=null,reportHash=null;
let dataRequest=0;
// i18n-4-1: app.js says its own words through the catalog, and gives the modules it calls the translator the other
// screens use: the loaded data's (i18nOf(data): data.i18n).
// i18n-4-3: that is the viewer's translator (labels.js viewerTranslator, 42a's order): the saved preference once the
// account is read (bootstrap, or the consent read before it), this device's remembered choice, the browser's languages,
// then English. Each load sets it on the data. Before any data (the session client, the shared view, the consent
// screen and the load states) app.js passes viewerSay, which always speaks the current choice.
let deviceStorage;try{deviceStorage=globalThis.localStorage;}catch{/* The browser's languages and English still apply. */}
let savedLanguage=null,viewerI18n=viewerTranslator({storage:deviceStorage,browser:browserLanguages()});
const viewerSay=Object.freeze({get lang(){return viewerI18n.lang;},get locale(){return viewerI18n.locale;},
  t:(...args)=>viewerI18n.t(...args),th:(...args)=>viewerI18n.th(...args),tn:(...args)=>viewerI18n.tn(...args)});
// The account's saved language (null: nothing chosen yet). A saved one is this device's remembered choice from then on,
// as the theme is, and sw.js says its push fallback in it.
function chooseViewerLanguage(saved){
  savedLanguage=typeof saved==='string'?saved:null;
  if(savedLanguage)rememberLanguage(deviceStorage,savedLanguage);
  viewerI18n=viewerTranslator({saved:savedLanguage,storage:deviceStorage,browser:browserLanguages()});
  shareLanguage(savedLanguage);
}
// sw.js reads the saved language from this one Cache Storage entry for its push fallback; sign-out and deletion clear it.
let sharedLanguage;
function shareLanguage(lang){
  if(lang===sharedLanguage)return;sharedLanguage=lang;
  try{const store=globalThis.caches;if(store)void store.open('peakfade-language').then(cache=>lang?cache.put('/language',new Response(lang)):cache.delete('/language')).catch(()=>{});}
  catch{/* The push fallback stays English. */}
}
let averageSave=null, averageRevision=0, lastAverage='off';
const STALE_VIEW_MS=30*60*1000;
let loadedAt=null,refreshWanted=false,wakeReading=false,draftObserver=null,lastWakeRead=-Infinity;
let shellRegistrationStarted=false;
let submittingForm=null,editRevision=0;
let following=[],actorTheme='system',actorOwn=false,contextCover=null,switchPrompt=null,dirty=false;
let selectedLogDate='',selectedPlanDate='',viewTimer;
let incomingInvitations=[],actorCoaching=coachUI.newCoachState(),actorDisplaySettings,invitationSwitch=false;
let invitationPage=logsUI.canonicalLogHash(location.hash);
let landingStorage;try{landingStorage=globalThis.sessionStorage;}catch{/* No automatic selector when storage is unavailable. */}
const modeLanding=viewMode.createLanding(landingStorage);
const monotonic=()=>globalThis.performance?.now?.()??NaN;
const ACCOUNT_LOGOUT_PATH='/cdn-cgi/access/logout';
// A data-free signal clears other open Peakfade windows where supported.
let deletionChannel=null;
try{if(typeof BroadcastChannel==='function')deletionChannel=new BroadcastChannel('peakfade-deletion');}catch{/* Optional across-window notification. */}
function finishDeletion(kind,broadcast=true,own=data?.auth_mode==='own'||actorOwn) {
  if(deletionComplete)return;
  clearWakeRefresh();
  const logoutPath=own?'/login':ACCOUNT_LOGOUT_PATH;
  deletionComplete=true;dataGeneration++;
  void remindersUI.clearLocalPush();
  viewer.dispose();clearInterval(viewTimer);
  dueWatch.stop();dueController.state.receipts=[];dueController.state.error='';
  if(broadcast)try{deletionChannel?.postMessage(own?{kind,own:true}:kind);}catch{/* Local clearing must still finish. */}
  chartObserver?.disconnect();clearScrollRows();clearOverviewMenu();clearWeightChart();weightCrosshair=null;
  clearTimeout(resizeTimer);clearTimeout(previewTimer);clearTimeout(message.timer);
  data=null;editor=null;range=null;crosshair=null;month=null;planHash=null;
  supportDraft=null;quickCheckInDraft={};reportState=null;
  feelingDate=null;selectedPlanDate='';logsMonth=null;logFilter='all';logSearch='';clearTimeout(searchTimer);logLimit=40;focusLogs=false;dragged=false;
  planner.clearWallCache();
  for(const dialog of dialogRoot.querySelectorAll('dialog[open]'))dialog.close();
  dialogRoot.innerHTML='';root.innerHTML='';
  if(kind==='account'||kind==='sign-out'){
    try{localStorage.removeItem('peakfade.theme');}catch{/* Storage may be unavailable. */}
    window.PeakfadeTheme.apply('system',false);
    // i18n-4-3: this device forgets the language with the theme, and sw.js's copy of it.
    rememberLanguage(deviceStorage,null);shareLanguage(null);
  }
  // A fresh document also releases controller closures and detached drafts.
  if(kind==='account'||kind==='sign-out')location.replace(logoutPath);
  else{history.replaceState(null,'','/#entries-deleted');location.reload();}
}
if(deletionChannel)deletionChannel.onmessage=event=>{
  const kind=typeof event.data==='string'?event.data:event.data?.kind;
  if(['entries','account','sign-out'].includes(kind))finishDeletion(kind,false,event.data?.own===true||data?.auth_mode==='own');
  if(kind==='relationships')viewer.invalidate();
};
let installPrompt=null,installDone=false;
const runningInstalled=()=>Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches||globalThis.navigator?.standalone);
const installState=()=>installDone||runningInstalled()?'installed':installPrompt?'ready':'hint';
function refreshInstall(){const host=document.querySelector('#install-app');if(host)host.innerHTML=installBody(installState(),i18nOf(data));}
function logsDate() {
  if(viewer.followed)return selectedLogDate;
  const date=location.hash.split('/')[1]??'';
  return planner.validDate(date)?date:'';
}
function openLogs(date='',resetFilter=false) {
  document.querySelector('#day-view')?.close();if(resetFilter){logFilter='all';logSearch='';}logLimit=40;focusLogs=!!date;logsMonth=(date||planner.localDate(Date.now(),data.settings.timezone)).slice(0,7);
  if(viewer.followed)selectedLogDate=date;
  const hash=`#all-entries${date&&!viewer.followed?'/'+date:''}`;
  if(location.hash===hash)draw();else location.hash=hash;
}
// 488: a search covers all entries, so it leaves the day the list started from. Its results
// are redrawn around the field: the field itself is never replaced while someone types in it.
function searchLogs(value) {
  clearTimeout(searchTimer);
  logSearch=value;logLimit=40;logsMonth=null;
  if(value.trim()&&logsDate()){if(viewer.followed)selectedLogDate='';else history.replaceState(null,'','#all-entries');}
  paintLogs();
}
function paintLogs() {
  if(tab!=='all-entries'||!data||!viewer.interactive||session.status!=='ready')return;
  const content=pageContent(data),html=viewer.followed?coachView.followedShell(content,data.view_context,following,viewer.busy,null,incomingInvitations,i18nOf(data)):content;
  const replace=(selector,markup)=>{const el=root.querySelector(selector);if(el&&markup)el.outerHTML=markup;};
  replace('.page-heading',/<header class="page-heading[^"]*">[\s\S]*?<\/header>/.exec(html)?.[0]);
  for(const id of ['logs-calendar','logs-list'])replace('#'+id,sectionMarkup(html,id));
  root.querySelector('.all-logs-layout')?.toggleAttribute?.('data-searching',/<div class="all-logs-layout" data-searching>/.test(html));
  const count=root.querySelector('#log-search-count'),clear=root.querySelector('[data-logs-clear]');
  if(count)count.textContent=/ id="log-search-count"[^>]*>([^<]*)</.exec(html)?.[1]??'';
  if(clear)clear.hidden=!logSearch;
}
function sessionState() {
  if(session.status==='consent-required'){void showConsent();return;}
  if(viewer.followed){viewer.unavailable();return;}
  if (session.status === 'ready') return;
  if (!data) root.innerHTML = shell(`<section class="empty"><h1>Peakfade</h1>${sessionUI.renderAppState(session.status,false,i18nOf(data,viewerSay))}</section>`,'home',{signedIn:false,i18n:i18nOf(data,viewerSay)});
  sessionUI.lockSessionView({ document, root, dialogRoot, status: session.status, loaded: !!data, i18n: i18nOf(data,viewerSay) });
}
async function showConsent() {
  if(consentShown||deletionComplete)return;
  const banner=document.querySelector('#connection-state');
  if(banner){banner.hidden=true;banner.innerHTML='';}
  consentShown=true;clearViewedData();following=[];incomingInvitations=[];actorCoaching=coachUI.newCoachState();actorDisplaySettings=null;
  dueWatch.stop();root.innerHTML=`<main class="login-page" data-consent-screen><p role="status">${i18nOf(data,viewerSay).th('shell.consent.loading')}</p></main>`;
  try{
    const state=await session.api('consent');actorOwn=state.auth_mode==='own';
    // i18n-4-3: the consent read carries the saved language; the record keeps the language the screen is shown in.
    if(Object.hasOwn(state,'language'))chooseViewerLanguage(state.language);
    root.innerHTML=renderConsent({...state,i18n:i18nOf(data,viewerSay)});
    bindConsent(root,{versions:state.consent_versions,api:(...args)=>session.api(...args),accepted:()=>location.reload(),errorText:error=>sessionUI.errorText(error,i18nOf(data,viewerSay)),language:viewerI18n.lang,
      signOut:async event=>{
        const button=event.currentTarget;if(button.disabled)return;button.disabled=true;
        try{if(actorOwn)await session.api('auth/sign-out','POST',{});finishDeletion('sign-out');}
        catch(error){root.querySelector('[data-consent-error]').textContent=sessionUI.errorText(error,i18nOf(data,viewerSay));button.disabled=false;}
      },deleteAccount:()=>{
        dialogRoot.innerHTML=logsUI.renderDeleteDialog('account',{i18n:i18nOf(data,viewerSay)});
        const dialog=dialogRoot.querySelector('dialog');dialog.dataset.consentDialog='';
        dialog.querySelector('a[download]')?.closest('p')?.remove();
        dialog.querySelector('[data-action="close"]').addEventListener('click',()=>dialog.close());
        logsController.bindDeleteDialog(dialog,{kind:'account',api:(...args)=>session.api(...args),onDeleted:finishDeletion,canSubmit:()=>!deletionComplete,i18n:i18nOf(data,viewerSay)});
        dialog.showModal();
      }});
  }catch(error){
    const {th}=i18nOf(data,viewerSay);
    root.innerHTML=`<main class="login-page" data-consent-screen><p role="alert">${escapeHTML(sessionUI.errorText(error,i18nOf(data,viewerSay)))}</p><a href="/">${th('shell.session.reload')}</a> · <a href="mailto:support@peakfade.com">${th('shell.footer.support')}</a></main>`;
  }
}
const session = sessionUI.createApiClient({ fetch: (...args) => fetch(...args), now:()=>Date.now(), i18n:viewerSay, onState: status => {
  if(status==='ready'){sessionUI.unlockSessionView(document);return;}
  if(status==='signed-out'||status==='consent-required')clearWakeRefresh();
  const generation=dataGeneration;sessionState();setTimeout(()=>{if(generation===dataGeneration)sessionState();},0);
} });
function clearViewedData(){
  clearWakeRefresh();loadedAt=null;
  dataGeneration++;chartObserver?.disconnect();clearScrollRows();clearOverviewMenu();clearWeightChart();weightCrosshair=null;
  quickCheckInDraft={};dueController.state.receipts=[];dueController.state.error='';dueController.state.expanded=false;
  clearInterval(viewTimer);
  clearTimeout(resizeTimer);clearTimeout(previewTimer);clearTimeout(message.timer);
  data=null;editor=null;range=null;crosshair=null;month=null;planHash=null;supportDraft=null;reportState=null;dirty=false;
  feelingDate=undefined;logsMonth=null;logFilter='all';logSearch='';clearTimeout(searchTimer);logLimit=40;focusLogs=false;dragged=false;label='1m';
  recapPeriod='week';recapAnchor='';measurementRequest++;measurementPending=null;selectedLogDate='';selectedPlanDate='';history.replaceState(null,'','#home');
  planner.clearWallCache();for(const dialog of dialogRoot.querySelectorAll('dialog[open]'))dialog.close();
  switchPrompt?.querySelector('dialog')?.close();switchPrompt?.remove();switchPrompt=null;
  dialogRoot.innerHTML='';root.innerHTML='';root.hidden=false;dialogRoot.hidden=false;contextCover?.querySelector('dialog')?.close();contextCover?.remove();contextCover=null;
  const notice=document.querySelector('#message');if(notice){notice.textContent='';notice.hidden=true;}
  document.title=BRAND.name;
}
function coverViewedData(checking=false){
  if(contextCover){contextCover.querySelector('dialog').innerHTML=coachView.coverView(checking,i18nOf(data,viewerSay));return;}
  root.hidden=true;dialogRoot.hidden=true;for(const dialog of dialogRoot.querySelectorAll('dialog[open]'))dialog.hidden=true;
  if(switchPrompt)switchPrompt.hidden=true;
  chartObserver?.disconnect();clearTimeout(resizeTimer);clearTimeout(previewTimer);clearTimeout(message.timer);
  const notice=document.querySelector('#message');if(notice){notice.textContent='';notice.hidden=true;}
  // A top-layer cover keeps its recovery control usable even when an existing
  // modal editor/detail makes the rest of the document inert. The old modal
  // stays hidden and intact until a fresh access check permits uncovering.
  contextCover=document.createElement('div');contextCover.id='coach-cover';contextCover.innerHTML=coachView.coverDialog(false,checking,i18nOf(data,viewerSay));
  contextCover.addEventListener('click',event=>{if(event.target.closest('[data-view-self]'))viewer.select('self');});
  root.parentNode.insertBefore(contextCover,root);const dialog=contextCover.querySelector('dialog');
  dialog.addEventListener('cancel',event=>event.preventDefault());dialog.showModal();document.title=BRAND.name;
}
function uncoverViewedData(){
  root.hidden=false;dialogRoot.hidden=false;for(const dialog of dialogRoot.querySelectorAll('dialog[open]'))dialog.hidden=false;
  if(switchPrompt)switchPrompt.hidden=false;
  const {t}=i18nOf(data);
  contextCover?.querySelector('dialog')?.close();contextCover?.remove();contextCover=null;document.title=pageTitle(t('coach.view.title',{page:root.querySelector?.('h1')?.textContent??tab??t('shell.menu.overview'),name:coachView.viewedName(data.view_context)}),'',i18nOf(data));
  const chart=document.querySelector(tab==='wellness'?'#weight-chart':'#chart');if(chart)chartObserver?.observe(chart);
}
function viewState(){
  if(deletionComplete||consentShown)return;
  if(['loading','connect','unavailable','unknown'].includes(viewer.state)){
    root.innerHTML=coachView.neutral(viewer.state,i18nOf(data,viewerSay));document.title=BRAND.name;
  }
  for(const button of root.querySelectorAll('[data-view-select], [data-view-self], [data-mode-open]'))button.disabled=viewer.busy;
  const bar=root.querySelector('.mode-bar');if(bar&&data)bar.outerHTML=viewMode.modeBar({links:following,invitations:incomingInvitations,context:data.view_context,busy:viewer.busy,i18n:i18nOf(data)});
}
function ownPicker(){root.querySelector('.app-shell')?.insertAdjacentHTML('afterbegin',viewMode.modeBar({links:following,invitations:incomingInvitations,busy:viewer.busy,i18n:i18nOf(data)}));}
async function chooseMode(next,destination='') {
  if(next!=='self'&&!following.some(r=>'coach:'+r.id===next))return;
  const switched=await viewer.select(next);
  if(!switched||!data||!viewer.interactive)return;
  if(destination){history.replaceState(null,'','#'+destination);draw();}
  const heading=root.querySelector(destination==='settings/coaching'?'#coaching-title':'h1');
  if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});if(destination)heading.scrollIntoView({block:'start'});}
  const {t}=i18nOf(data);
  message(viewer.followed?t('coach.mode.switched',{name:coachView.viewedName(data.view_context),role:coachView.viewedRole(data.view_context,i18nOf(data))}):t('coach.state.myData'));
}
function openModeSelector(){
  if(dialogRoot.querySelector('dialog[open]')||!viewer.interactive)return;
  const generation=dataGeneration;
  return viewMode.openSelector({root,host:dialogRoot,choose:chooseMode,invitationAction:selectorInvitation,onClose:()=>{
      const section=root.querySelector('.incoming-invitations');
      if(section){section.outerHTML=coachUI.renderInvitations(actorCoaching,actorDisplaySettings,{feedback:actorCoaching.incomingFeedback||actorCoaching.loadFailed,empty:tab==='invitations',i18n:i18nOf(data)});bindCoachView();}
    },
    getState:()=>({links:following,invitations:incomingInvitations,coaching:actorCoaching,settings:actorDisplaySettings,selected:viewer.selected,busy:viewer.busy||actorCoaching.busy}),
    current:()=>generation===dataGeneration&&viewer.interactive,i18n:i18nOf(data)});
}
async function selectorInvitation(action,id) {
  if(invitationSwitch||viewer.busy||actorCoaching.busy||!viewer.interactive||!['accept','decline','refresh'].includes(action))return;
  const version=actorCoaching.invitations.find(row=>row.id===id)?.version;
  if(viewer.followed){
    invitationSwitch=true;
    try{await chooseMode('self');}finally{invitationSwitch=false;}
    if(viewer.followed||!viewer.interactive)return;
    openModeSelector();
    if(action!=='refresh'&&data.coaching.invitations.find(row=>row.id===id)?.version!==version){
      data.coaching.incomingFeedback=true;data.coaching.error=i18nOf(data).t('settings.coaching.changed');
      dialogRoot.querySelector('#mode-selector')?.refreshMode?.();return;
    }
  }
  const generation=dataGeneration;
  await coachUI.coachController({state:data.coaching,api:boundApi(generation),
    canSubmit:()=>!viewer.followed&&viewer.interactive&&session.status==='ready'&&!deletionComplete&&generation===dataGeneration,
    redraw:()=>{if(generation!==dataGeneration)return;following=data.coaching.following;incomingInvitations=data.coaching.invitations;draw();dialogRoot.querySelector('#mode-selector')?.refreshMode?.();},
    i18n:i18nOf(data)
  }).action(action,id);
}
const viewer=coachContext.createViewContext({api:(...args)=>session.api(...args),clock:monotonic,clear:clearViewedData,cover:coverViewedData,uncover:uncoverViewedData,changed:viewState,load:()=>load().catch(error=>{if(!error.stale)viewer.unavailable(error);}),
  hasDraft:()=>dirty||!!editor||!!supportDraft?.message||!!data?.coaching?.draft,i18n:viewerSay,
  confirmDiscard:async next=>{
    if(switchPrompt)return false;
    const {t}=i18nOf(data),person=(name,role)=>t('coach.switch.person',{name,role});
    const old=viewer.followed?(viewer.interactive?person(coachView.viewedName(data.view_context),coachView.viewedRole(data.view_context,i18nOf(data))):t('coach.switch.covered')):t('coach.state.myData'),row=following.find(r=>'coach:'+r.id===next),name=row?person(coachView.viewedName(row),t(row.can_plan?'coach.role.planning':'coach.role.watch')):t('coach.state.myData');
    const generation=dataGeneration,host=document.createElement('div');switchPrompt=host;host.innerHTML=coachView.switchConfirmation(old,name,i18nOf(data));root.parentNode.append(host);
    const dialog=host.querySelector('dialog');dialog.showModal();
    return new Promise(resolve=>{
      let settled=false;const finish=value=>{if(settled)return;settled=true;dialog.close();host.remove();if(switchPrompt===host)switchPrompt=null;resolve(value&&generation===dataGeneration);};
      dialog.querySelector('[data-view-confirm]').onclick=()=>finish(true);
      dialog.querySelector('[data-view-cancel]').onclick=()=>finish(false);
      dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false);});
      dialog.addEventListener('close',()=>finish(false));
    });
  }});
let dueChannel=null;
try{if(typeof BroadcastChannel==='function')dueChannel=new BroadcastChannel('peakfade-plan-changed');}catch{/* Focus still refreshes server state. */}
const api = async (...args) => {
  const write=args[1]&&args[1]!=='GET';
  const form=write?submittingForm:null,revision=form?.dataset.sessionEdited;
  if(write)pendingWrites++;
  try{
    const result=await viewer.request(...args);
    if(write){
      dataRequest++;
      if(revision!==undefined&&form.dataset.sessionEdited===revision)delete form.dataset.sessionEdited;
      if(/^(?:occurrences|plans|jabs)(?:\/|$)|^add-jab$/.test(args[0]))try{dueChannel?.postMessage('changed');}catch{/* Focus still refreshes. */}
    }
    if(write&&/^(?:coach-|following(?:\/|$))/.test(args[0]))try{deletionChannel?.postMessage({kind:'relationships'});}catch{/* Optional, data-free hint only. */}
    return result;
  }finally{if(write&&!--pendingWrites){
    for(const resolve of writesSettled.splice(0))resolve();
    if(refreshWanted)setTimeout(flushWakeRefresh,0);
  }}
};
const dueApi=(path,method='GET',body)=>api(path,method,body,{source:'due-card'});
const dueController=createDueController({getData:()=>data,api:dueApi,refresh:load,openJab:(id,o)=>openJab(id,o,null,false,true),changed:paintDue,canSubmit:()=>!viewer.followed&&viewer.interactive&&session.status==='ready'&&!deletionComplete,now:()=>Date.now()});
const dueWatch=watchDue({window,document,getData:()=>data,active:()=>!viewer.followed&&!!data&&tab==='home'&&session.status==='ready'&&!deletionComplete,paint:paintDue,refresh:refreshDue,channel:dueChannel,now:()=>Date.now(),setTimer:setTimeout,clearTimer:clearTimeout});
function paintDue(){
  const host=document.querySelector('#due-card-slot');if(viewer.followed||!host||!data||session.status!=='ready')return;
  const focused=document.activeElement,focusKey=host.contains(focused)?['dueId','dueAction','dueUndo'].map(k=>focused.dataset[k]):null;
  host.innerHTML=renderDueCard(data,{now:Date.now(),...dueController.state});
  if(focusKey)for(const button of host.querySelectorAll('button'))if(['dueId','dueAction','dueUndo'].every((k,i)=>button.dataset[k]===focusKey[i])){button.focus({preventScroll:true});break;}
}
async function refreshDue(){
  if(viewer.followed||wakeReading||refreshWanted||Date.now()-lastWakeRead<5000)return;
  if(loadedAt!==null&&Date.now()-loadedAt>=STALE_VIEW_MS)return wakeSession(true);
  const displayRevision=averageRevision,request=++dataRequest,generation=dataGeneration;let next=await api('bootstrap');
  // The pages are read with the translator; only their rows and cursors join the bootstrap, as in load().
  if(next.metric_weights_cursor){const read=await logsUI.loadMetricWeights({...next,i18n:i18nOf(data)},api,()=>generation===dataGeneration&&request===dataRequest&&!deletionComplete);next={...next,daily_metric_values:read.daily_metric_values,metric_weights_cursor:read.metric_weights_cursor};}
    if(next.wellness_cursor){const read=await loadWellness({...next,i18n:i18nOf(data)},api,()=>generation===dataGeneration&&request===dataRequest&&!deletionComplete);next={...next,wellness_values:read.wellness_values,wellness_cursor:read.wellness_cursor};}
  if(request!==dataRequest||generation!==dataGeneration||deletionComplete)return;
  measurementRequest++;measurementPending=null;
  const previous=data.settings.level_average;
  data=logsUI.withEffectiveWeights({...data,...next,raw_weights:next.weights,metric_period:null,recap_metric_values:[]});dueController.reconcile();
  if(averageSave||displayRevision!==averageRevision)data.settings.level_average=averageSave??lastAverage;
  if(data.settings.level_average!==previous)paintAverage();
}
const boundApi=generation=>(...args)=>{if(generation!==dataGeneration)return Promise.reject(coachContext.staleError());return api(...args);};
const canPlan=()=>viewer.followed&&viewer.interactive&&data?.view_context?.role==='planning';
function message(text) { const el = document.querySelector('#message');if(!el||!viewer.interactive)return;el.textContent = keepAmountUnits(text); el.hidden = false; clearTimeout(message.timer);const generation=dataGeneration;message.timer = setTimeout(()=>{if(generation===dataGeneration)el.hidden=true;},7000); }
function graphData() { return plannerUI.graphData(data,now,range.end); }
function paintGraph() {
  const host = document.querySelector('#chart'); if (!host) return;
  if (host.clientWidth <= 60) return;
  // dose-graph-1 (step 5): a redraw says the viewer's words, as the first drawing does (render.js renderHome).
  const say=i18nOf(data).t;
  host.innerHTML = renderChart({ ...graphData(), now, ...range, width: host.clientWidth, settings: data.settings, crosshair, say, doseTime: plannerUI.doseTime(data.settings) });
  const g=graphData();document.querySelector('#readout').innerHTML = renderReadout(crosshair ?? now,g.jabs,g.substances,data.settings,g.planned,say);
}
function paintWeightChart() {
  const host=document.querySelector('#weight-chart');if(!host||host.clientWidth<=60)return;
  const height=window.matchMedia?.('(min-width:1000px)').matches?Math.max(202,host.clientHeight):202;
  if(!data.weights?.some(w=>w.id===weightCrosshair))weightCrosshair=null;
  host.innerHTML=logsUI.renderWeightChart(data,{now,width:Math.min(600,host.clientWidth),height,crosshair:weightCrosshair});
  const readout=document.querySelector('#weight-readout'),text=logsUI.renderWeightReadout(data,weightCrosshair);
  if(readout&&readout.innerHTML!==text)readout.innerHTML=text;
}
function scheduleGraphResize() { clearTimeout(resizeTimer);const generation=dataGeneration;resizeTimer=setTimeout(()=>{if(data&&generation===dataGeneration&&viewer.interactive){paintGraph();paintWeightChart();}},150); }
function inspect(event) {
  const host = document.querySelector('#chart'), rect = host.getBoundingClientRect();
  const g = graphData(); crosshair = hitTest(event.clientX-rect.left,rect.width,range.start,range.end,g.jabs,g.substances).time; paintGraph();
}
// Body status 3: the Overview line loads the week of its day; Recap keeps its own period.
function ensureRecapMeasurements(period=recapPeriod,anchor=recapAnchor,clock=Date.now()){
  if(!data||!hasAppMeasurements(data))return;
  const p=recapUI.recapNavigation(data,{period,anchor,now:clock}),state=data.metric_period;
  if(state?.from===p.start&&state.to===p.end)return measurementPending;
  const generation=dataGeneration,request=++measurementRequest,version=data.metric_version,context=data.view_context;
  const current=()=>generation===dataGeneration&&request===measurementRequest&&!deletionComplete&&data?.metric_version===version;
  data={...data,recap_metric_values:[],metric_period:{from:p.start,to:p.end,status:'loading'}};
  const redraw=()=>{
    if(!['recap','wellness'].includes(tab)||dialogRoot.querySelector('dialog[open]'))return;
    const active=document.activeElement,cell=active?.dataset?.recapCell,period=active?.dataset?.recapPeriod,step=active?.dataset?.recapStep,picker=active?.hasAttribute?.('data-recap-picker');
    draw();
    const selector=cell?`[data-recap-cell="${cell}"]`:period?`[data-recap-period="${period}"]`:step?`[data-recap-step="${step}"]`:picker?'[data-recap-picker]':null;
    if(selector)root.querySelector(selector)?.focus({preventScroll:true});
  };
  measurementPending=api(`measurements?from=${p.start}&to=${p.end}&version=${encodeURIComponent(version)}`,'GET',undefined,{valid:current}).then(result=>{
    if(!current())return;
    if(context&&['id','link_version','subject_revision','role','shared_name','coach_rename','picker_code'].some(k=>result.view_context?.[k]!==context[k])){viewer.unavailable();return;}
    data={...data,...result};redraw();
  }).catch(error=>{
    if(!current()||error.stale)return;
    data={...data,recap_metric_values:[],metric_period:{from:p.start,to:p.end,status:'error',reload:error.status===409}};redraw();
  });
  return measurementPending;
}
function draw() {
  if(deletionComplete)return;
  // A full redraw renders from data and rebinds; a held fill waits for the next load.
  heldFills.clear();
  // #settings/report was the Report tab's address; the tab now opens the report itself.
  const canonical=logsUI.canonicalLogHash(location.hash).replace(/^#settings\/report$/,'#report');
  if(canonical!==location.hash)history.replaceState(null,'',canonical);
  if(invitationPage!==canonical){coachUI.clearInvitationNotice(actorCoaching);invitationPage=canonical;dialogRoot.querySelector('#mode-selector')?.refreshMode?.();}
  if(!data||viewer.followed&&!viewer.interactive){viewState();return;}
  const generation=dataGeneration,current=()=>generation===dataGeneration&&viewer.interactive;
  if (session.status !== 'ready') { sessionState(); return; }
  const restoreLogFocus=document.activeElement?.id==='overview-log-toggle',searching=document.activeElement?.id==='log-search'?document.activeElement:null,caret=searching?.selectionStart;
  chartObserver?.disconnect();clearScrollRows();clearOverviewMenu();clearWeightChart();weightCrosshair=null;
  const words=i18nOf(data);
  if(!viewer.followed&&setupUI.needsSetup(data.settings)&&!following.length&&!location.hash.startsWith('#invitations')){tab='setup';root.innerHTML=shell(setupUI.renderSetup(undefined,{i18n:words}),'setup',{i18n:words});document.title=pageTitle(root.querySelector?.('h1')?.textContent,'setup',words);ownPicker();return;}
  let page=logsUI.logTab(canonical.slice(1).split('/')[0]);
  if(viewer.followed&&!coachView.readPage(page))page='home';
  if(page==='invitations'){
    tab='invitations';root.innerHTML=shell(coachUI.renderIncoming(data.coaching,data.settings,words),'settings',{i18n:words});document.title=pageTitle(words.t('coach.invitations.title'),'',words);ownPicker();bindCoachView();return;
  }
  if(tab==='settings'&&page!=='settings')clearKeySecret(data.api_keys);
  tab = ['home','plan','all-entries','jabs','settings','wellness','recap','vials','sources','support','report'].includes(page) ? page : 'home';
  if(tab!=='report')reportHash=null;
  // Wellness shows Recap's day grid and shares its period selection. Without the
  // bootstrap measurement summary its grid reads the loaded rows directly.
  const clock=Date.now();
  if(tab==='recap'||tab==='wellness'&&data.metric_summary)ensureRecapMeasurements(recapPeriod,recapAnchor,clock);
  if(tab==='support'){
    supportDraft??=supportUI.newSupportDraft();
    if(!supportDraft.request&&!supportDraft.saved&&!supportDraft.busy)supportDraft.details=supportUI.collectAppDetails({userAgent:navigator.userAgent,screen:window.screen,installed:runningInstalled(),theme:document.documentElement.dataset.theme,timezone:data.settings.timezone});
    root.innerHTML=shell(supportUI.renderSupport(data.account_email,supportDraft,{i18n:words}),'support',{i18n:words});document.title=pageTitle(words.t('settings.support.title'),'',words);ownPicker();
    supportUI.bindSupport(root,{state:supportDraft,api:boundApi(generation),redraw:()=>{if(current())draw();},canSubmit:()=>current()&&session.status==='ready'&&!deletionComplete,i18n:words});return;
  }
  if(tab==='report'){
    // A redraw (a refresh after a long pause) keeps the field in use and what was typed.
    const typing=document.activeElement?.dataset?.reportField,caret=document.activeElement?.selectionStart;
    if(!reportState||reportHash!==location.hash){reportState??=reportUI.newReportState();reportHash=location.hash;reportUI.openReport(reportState,reportHash,data.settings,clock);}
    const at=Date.now(),model=reportUI.reportModel(data,reportState,at);
    // From Settings the report stands under the Settings menu, Report open (Daniel 60776).
    const subnav=reportState.origin==='settings'?settingsNavigation('report',settingsView(data,{now:at,tab:'report'}).tabs,words):'';
    root.innerHTML=shell(reportUI.renderReport(data,reportState,{now:at,model}),'report',{subnav,i18n:words});document.title=pageTitle(reportUI.reportTitle(model),'',words);ownPicker();
    clearScrollRows=logsUI.bindScrollRows(root);
    reportUI.bindReport(root,{data,state:reportState,now:()=>Date.now(),current,print:()=>{if(typeof window.print==='function')window.print();else message(words.t('report.options.cannotPrint'));},retitle:text=>{document.title=pageTitle(text,'',words);}});
    if(typing){const field=root.querySelector(`[data-report-field="${typing}"]`);field?.focus?.({preventScroll:true});if(['name','note'].includes(typing))field?.setSelectionRange?.(caret,caret);}
    return;
  }
  month??=planner.localDate(now,data.settings.timezone).slice(0,7);
  let planDay=null;
  if(tab==='plan'&&planHash!==location.hash){
    planHash=location.hash;const target=plannerUI.planRoute(planHash);
    if(target.month)month=target.month;
    if(target.create&&!viewer.followed)editor={id:null,replace:false};
    planDay=target.date;
  }
  const content=pageContent(data,clock);
  root.innerHTML=viewer.followed?coachView.followedShell(content,data.view_context,following,viewer.busy,null,incomingInvitations,words):content;
  paintDue();dueWatch.schedule();
  document.title=pageTitle(root.querySelector?.('h1')?.textContent,'',words);
  if(viewer.followed){
    document.title=pageTitle(words.t('coach.view.title',{page:root.querySelector?.('h1')?.textContent??tab,name:coachView.viewedName(data.view_context)}),'',words);
  }else ownPicker();
  if(tab==='settings'&&!viewer.followed)bindSettings(generation,current);
  clearScrollRows=logsUI.bindScrollRows(root);
  if(tab==='wellness'&&data.garmin_enabled===true&&!viewer.followed)bindCycleDelete(root,{api:boundApi(generation),reload:load,current:()=>current()&&session.status==='ready'&&!deletionComplete});
  if(tab==='wellness'){
    paintWeightChart();const host=document.querySelector('#weight-chart');
    clearWeightChart=logsUI.bindWeightChart(host,{data,getSelection:()=>weightCrosshair,canInspect:()=>current()&&session.status==='ready'&&!deletionComplete,onInspect:id=>{weightCrosshair=id;paintWeightChart();}});
    if(host&&typeof ResizeObserver!=='undefined'){
      let lastWidth=host.clientWidth,lastHeight=host.clientHeight;
      chartObserver=new ResizeObserver(()=>{if(current()&&(host.clientWidth!==lastWidth||host.clientHeight!==lastHeight)){lastWidth=host.clientWidth;lastHeight=host.clientHeight;paintWeightChart();}});
      chartObserver.observe(host);
    }
  }
  if(tab==='settings'&&!wakeReading)landSettings(settingsFromMenu);
  if(tab==='sources'&&!wakeReading){const heading=document.getElementById(sourcesUI.sourceTarget(location.hash,data));heading?.scrollIntoView({block:'start'});heading?.focus({preventScroll:true});}
  if(tab==='all-entries'&&searching){const field=root.querySelector('#log-search');field?.focus?.({preventScroll:true});field?.setSelectionRange?.(caret,caret);}
  if(tab==='all-entries'&&focusLogs){const day=root.querySelector('.log-day');day?.scrollIntoView({block:'start'});day?.focus({preventScroll:true});focusLogs=false;}
  if(tab==='plan'&&editor){
    if(canPlan()){
      showPlanningDialog(coachView.planDialog(data,editor,{now}),true);
    }
    const planForm=document.querySelector('#plan-form');
    entryTime.bindTimeFields(planForm,{settings:planSettings(planForm),timeName:'local_time',dateName:'start_date',planDates:true,say:words.t,zoneOf:planForm?.querySelector('[name="account_zone"]')?()=>planSettings(planForm).timezone:null});
    // A prefilled Edit plan is complete, so its curve shows at once; Replace from date shows its waiting line until a date is chosen (398a item 4).
    if(editor.id)previewPlan();
  }
  if(tab==='plan'&&planDay){const day=root.querySelector(`[data-calendar-day="${planDay}"]`);day?.scrollIntoView({block:'center'});day?.focus({preventScroll:true});void openDayView(planDay,{trigger:day,current});}
  if(tab==='home') {
    if(!viewer.followed)clearOverviewMenu=logsController.bindOverviewLogMenu(root,{document,canOpen:()=>session.status==='ready'});
    if(restoreLogFocus)document.querySelector('#overview-log-toggle')?.focus();
    paintGraph(); const host=document.querySelector('#chart');
    if(!host)return;
    if (typeof ResizeObserver !== 'undefined') {
      let lastWidth=host.clientWidth;
      chartObserver=new ResizeObserver(()=>{
        if(current()&&host.clientWidth!==lastWidth){lastWidth=host.clientWidth;scheduleGraphResize();}
      });
      chartObserver.observe(host);
    }
    host.addEventListener('pointerdown',event=>{if(!current())return;dragged=true;host.setPointerCapture(event.pointerId);inspect(event);});
    host.addEventListener('pointermove',event=>{if(current()&&(dragged||event.pointerType==='mouse'))inspect(event);});
    host.addEventListener('pointerup',()=>{if(current())dragged=false;}); host.addEventListener('pointercancel',()=>{if(current())dragged=false;});
    host.addEventListener('keydown',event=>{if(current()&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();crosshair=Math.min(range.end,Math.max(range.start,(crosshair??now)+(event.key==='ArrowRight'?1:-1)*(range.end-range.start)/100));paintGraph();}});
    const initial={...range}; document.querySelector('#pan').addEventListener('input',event=>{if(!current())return;const shift=+event.target.value/100*(initial.end-initial.start);range={start:initial.start+shift,end:initial.end+shift};crosshair=null;label='';paintGraph();document.querySelectorAll('[data-range]').forEach(b=>b.setAttribute('aria-pressed','false'));});
  }
}
// A Settings address opens its tab (drawn or shown already); a section address
// also brings its section into view. A tap on the Settings menu only switches tab.
function landSettings(fromMenu=false) {
  const hash=location.hash;
  if(['#settings/sites','#settings/effects'].includes(hash)){const section=document.querySelector(hash==='#settings/sites'?'#injection-sites':'#custom-effects');if(section)section.open=true;section?.scrollIntoView({block:'start'});section?.querySelector('summary')?.focus({preventScroll:true});}
  if(viewer.followed)return;
  const target=hash==='#settings/account'&&!fromMenu?'#account':hash==='#settings/api-keys'?'#api-keys':hash==='#settings/measurements'?'#measurements':null;
  if(target){const section=root.querySelector(target);section?.scrollIntoView({block:'start'});const heading=section?.querySelector('h2');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}}
  // Reconnect (CONNECT_GUIDE_ROUTE in api-keys-ui.js): show the connection guide once, then return to the Connections tab so later redraws stay put and the link works again.
  if(hash==='#settings/connect'){history.replaceState(null,'','#settings/connections');const guide=root.querySelector('#api-connect-guide');if(guide){guide.tabIndex=-1;guide.scrollIntoView({block:'start'});guide.focus({preventScroll:true});}}
}
// Another Settings tab opens in place: no redraw, so a form left on the tab before
// keeps what was typed (as on the single page before). False: draw() instead.
function switchSettingsTab() {
  const next=settingsRoute(location.hash);
  if(tab!=='settings'||!next||!data||!viewer.interactive||deletionComplete||!showSettingsTab(root,next))return false;
  clearScrollRows();clearScrollRows=logsUI.bindScrollRows(root);
  landSettings(settingsFromMenu);
  return true;
}
// 103a: own-view reads that only fill sections start together after bootstrap
// and fill in later (startOwnReads, fillRead). A fill waits for writes in flight.
let loadSerial=0,pendingWrites=0;const writesSettled=[],heldFills=new Set(),editedSections=new WeakSet();
// The page section each of those read fields fills.
const FILLS={api_keys:'api-keys',coaching:'coaching',reminders:'reminders',reminder_device:'reminders',account_email_state:'account',change_history:'change-history'};
const FILL_SELECTOR=[...new Set(Object.values(FILLS))].map(id=>'#'+id).join(', ');
const loadingState=value=>value?.loading===true&&!value.loaded;
// 432a: each phase card's All phases follows its rule (open without Watch or Tip, folded
// with either; planner-ui renderPhases). Once the person folds or unfolds one card, that
// choice holds for that card for this page load, so a redraw never undoes it; a reload
// applies the rule again. Nothing is stored.
let allPhasesChoice={};
const allPhasesOpen=()=>allPhasesChoice;
// Page markup for the current tab, exactly as draw() writes it. A fill compares
// one section of it before and after its read arrives.
function pageContent(data,clock=Date.now()) {
  const settings=['all-entries','sources','wellness','recap','vials','home','jabs','plan'].includes(tab)?null:settingsView(data,{now:clock,tab:settingsRoute(location.hash),sitesOpen:location.hash==='#settings/sites',effectsOpen:location.hash==='#settings/effects',install:installState(),extra:plannerUI.renderTextSettings(data)});
  const content=shell(tab==='all-entries'?logsUI.renderAllLogs(data,{now:clock,filter:logFilter,limit:logLimit,date:logsDate(),month:logsMonth,search:logSearch}):tab==='sources'?sourcesUI.renderSources(data):tab==='wellness'?renderWellness(data,{now,period:recapPeriod,anchor:recapAnchor,periodNow:clock}):tab==='recap'?recapUI.renderRecap(data,{period:recapPeriod,anchor:recapAnchor,now:clock}):tab==='vials'?logsUI.renderVials(data,{now}):tab==='home'?renderHome(data,{now,range,label,crosshair,choosePerson:!viewer.followed&&viewMode.coachLanding(data,following),phasesOpen:allPhasesOpen()}):tab==='jabs'?renderJabs(data,{now,feelingDate}):tab==='plan'?(editor&&!viewer.followed?plannerUI.renderPlanEditor(data,{plan:data.plans?.find(p=>p.id===editor.id),replace:editor.replace,date:editor.date,rule:editor.rule,now}):plannerUI.renderPlan(data,{now,month,selectedDay:plannerUI.planRoute(location.hash).date??selectedPlanDate})):settings.html,tab,{...settings?{subnav:settingsNavigation(settings.tab,settings.tabs,i18nOf(data))}:{},i18n:i18nOf(data)});
  return viewer.followed?content:coachHistory.ownerAttribution(content,data);
}
// Own Settings controls. A fill passes only the ids of the sections it replaced.
function bindSettings(generation,current,only=null) {
  const live=()=>current()&&!viewer.followed&&session.status==='ready'&&!deletionComplete,has=id=>!only||only.includes(id);
  const referenceAdd=!only&&root.querySelector('[data-reference-add]');
  if(referenceAdd)bindReferenceAdd(referenceAdd,live,undefined,i18nOf(data),data.choices);
  if(has('coaching'))bindCoachView();
  if(has('api-keys'))bindKeys(root,{state:data.api_keys,settings:data.settings,api:boundApi(generation),current:live,garmin:data.garmin_enabled===true,i18n:data.i18n});
  if(!only&&data.garmin_enabled===true)bindGarmin(root,{data,state:data.garmin_ui,api:boundApi(generation),reload:load,current:live,errorText:error=>sessionUI.errorText(error,i18nOf(data))});
  if(!only&&data.intervals_enabled===true)bindIntervals(root,{data,state:data.intervals_ui,api:boundApi(generation),reload:load,current:live});
  if(has('account'))bindAccountEmail(root,{api:boundApi(generation),current:live,i18n:i18nOf(data),reload:async(note='',focus='#account h2',group='change')=>{
    await load();if(generation!==dataGeneration||viewer.followed)return;
    const status=root.querySelector(`[data-account-status="${group}"]`);if(status)status.textContent=note;const target=root.querySelector(focus);if(target){if(focus==='#account h2')target.tabIndex=-1;target.focus();}
  }});
  if(has('reminders'))remindersUI.bindReminders(root,{data,api:boundApi(generation),reload:load,current:live});
}
// Own-view reads that only feed sections: Keys, Coaching and the mode bar,
// Reminders, Account and Change history. They start together once bootstrap has
// answered (it decides the key and own-login reads) and run beside any paging.
// Only a read that the opening page itself shows holds back the first draw.
function startOwnReads(next,run) {
  const page=logsUI.canonicalLogHash(location.hash).slice(1).split('/')[0],reads=[];
  // Before the first draw any finished write discards the whole load, as before.
  const live=()=>run.serial===loadSerial&&run.generation===dataGeneration&&!deletionComplete&&(run.drawn||dataRequest===run.request);
  const add=(read,placeholder,needed=false)=>{
    const entry={needed,placeholder,done:false,included:false,patch:null};
    entry.promise=(async()=>{
      for(;;){
        const token=dataRequest,patch=await read();
        if(pendingWrites)await new Promise(resolve=>writesSettled.push(resolve));
        if(!live())return;
        // A write finished while this was read: read again so the section shows it.
        if(token===dataRequest){entry.patch=patch;entry.done=true;return;}
      }
    })();
    reads.push(entry);
  };
  // A placeholder keeps what this view already loaded (a reload after a save)
  // and otherwise shows the section's loading state.
  if(next.api_enabled===true)add(async()=>{try{return {api_keys:keyUIState(await api('access-grants'))};}catch(error){return {api_keys:keyUIState({error:sessionUI.errorText(error,i18nOf(data))})};}},
    ()=>({api_keys:keyUIState(data?.api_keys&&!loadingState(data.api_keys.model)?data.api_keys.model:{loading:true})}),location.hash==='#settings/connect');
  add(async()=>{const coaching=coachUI.newCoachState();try{await coachUI.refreshCoaches(coaching,api);}catch(error){coaching.error=sessionUI.errorText(error,i18nOf(data));}return {coaching};},
    ()=>({coaching:data?.coaching&&!loadingState(data.coaching)?data.coaching:{...coachUI.newCoachState(),loading:true}}),
    // Setup, the coach landing on an empty account and Invitations depend on it.
    setupUI.needsSetup(next.settings)||!viewMode.hasOwnData(next)||page==='invitations');
  add(async()=>{try{const reminders=await api('reminders');return {reminders,reminder_device:await remindersUI.readPushDevice(reminders,globalThis,i18nOf(data))};}catch(error){return {reminders:{error:sessionUI.errorText(error,i18nOf(data))},reminder_device:undefined};}},
    ()=>data?.reminders&&!loadingState(data.reminders)?{reminders:data.reminders,reminder_device:data.reminder_device}:{reminders:{loading:true},reminder_device:undefined});
  if(next.auth_mode==='own')add(async()=>{try{return {account_email_state:await api('account-email')};}catch(error){return {account_email_state:{error:sessionUI.errorText(error,i18nOf(data))}};}},
    ()=>({account_email_state:data?.account_email_state&&!loadingState(data.account_email_state)?data.account_email_state:{loading:true}}),location.hash==='#settings/account');
  add(async()=>{try{return {change_history:await api(coachHistory.HISTORY_FIRST_PAGE)};}catch{return {change_history:{error:true}};}},
    ()=>({change_history:data?.change_history&&!loadingState(data.change_history)?data.change_history:{loading:true}}));
  return reads;
}
// One element's markup inside page markup, up to its matching closing tag.
function sectionMarkup(html,id) {
  const at=html.indexOf(` id="${id}"`);if(at<0)return '';
  const start=html.lastIndexOf('<',at),name=/^<([a-z][a-z0-9]*)/i.exec(html.slice(start))?.[1];if(!name)return '';
  const tag=new RegExp(`<(/?)${name}\\b[^>]*>`,'gi');tag.lastIndex=start;let depth=0;
  for(let match;(match=tag.exec(html));){depth+=match[1]?-1:1;if(!depth)return html.slice(start,match.index+match[0].length);}
  return '';
}
const inUse=el=>{const active=document.activeElement;return editedSections.has(el)||!!active&&active!==document.body&&!!el.contains?.(active);};
const isRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function refill(target,source){for(const key of Object.keys(target))if(!(key in source))delete target[key];Object.assign(target,source);}
// Keep what the reader looks at in place when content above it changes height.
function keepPlace(above,anchor,change) {
  const from=above?.getBoundingClientRect?.().top<0?anchor?.getBoundingClientRect?.().top:undefined;
  change();
  if(Number.isFinite(from)&&anchor.isConnected){const to=anchor.getBoundingClientRect().top;if(to!==from)window.scrollBy?.(0,to-from);}
}
function refreshModeBar(before) {
  const after=viewMode.modeBar({links:following,invitations:incomingInvitations,busy:viewer.busy,i18n:i18nOf(data)});
  if(after===before||viewer.followed)return;
  const bar=root.querySelector('.mode-bar'),shell=root.querySelector('.app-shell'),active=document.activeElement;
  const focus=active&&active!==document.body&&bar?.contains?.(active)?'[data-mode-open]':null;
  if(bar)keepPlace(bar,bar.nextElementSibling,()=>{if(after)bar.outerHTML=after;else bar.remove();});
  else if(shell&&after){const first=shell.firstElementChild;keepPlace(first,first,()=>shell.insertAdjacentHTML('afterbegin',after));}
  if(focus)root.querySelector(focus)?.focus({preventScroll:true});
}
// Fill one arrived read into the page without a redraw. Only sections whose
// markup changes are replaced and rebound, and never one that is focused or
// being edited: that read is held until focus leaves (or dropped by a redraw).
function fillRead(read,run) {
  if(!read.done||read.included||!run.drawn||run.serial!==loadSerial||run.generation!==dataGeneration||deletionComplete||!data||viewer.followed)return;
  const patch=read.patch,ids=['settings','all-entries'].includes(tab)?[...new Set(Object.keys(patch).map(key=>FILLS[key]))]:[];
  const clock=Date.now(),before=ids.length?pageContent(data,clock):'',after=ids.length?pageContent({...data,...patch},clock):'';
  const shown=ids.map(id=>({id,el:root.querySelector('#'+id),html:sectionMarkup(after,id),changed:sectionMarkup(before,id)!==sectionMarkup(after,id)})).filter(section=>section.el);
  const replace=shown.filter(section=>section.changed);
  if(replace.length&&(session.status!=='ready'||replace.some(section=>inUse(section.el)))){heldFills.add({read,run,token:dataRequest});return;}
  read.included=true;
  const bar=patch.coaching?viewMode.modeBar({links:following,invitations:incomingInvitations,busy:viewer.busy,i18n:i18nOf(data)}):null;
  for(const [key,value] of Object.entries(patch)){
    const section=shown.find(item=>item.id===FILLS[key]);
    // An unchanged section on the page keeps the state object its controls use.
    if(section&&!section.changed&&isRecord(data[key])&&isRecord(value))refill(data[key],value);else data[key]=value;
  }
  if(patch.coaching){
    following=data.coaching.following;incomingInvitations=data.coaching.invitations;actorCoaching=data.coaching;
    const landing=modeLanding.take(data,following,location.hash),active=document.activeElement;
    // Invitations is drawn from Coaching alone: someone who opened it meanwhile gets it now.
    if(tab==='invitations'&&!(active&&active!==document.body&&root.contains?.(active))){draw();return;}
    refreshModeBar(bar);
    if(landing&&tab==='home')openModeSelector();
  }
  for(const {el,html} of replace)keepPlace(el,el.nextElementSibling,()=>{if(html)el.outerHTML=html;else el.remove();});
  if(replace.length&&tab==='settings'){const generation=dataGeneration;bindSettings(generation,()=>generation===dataGeneration&&viewer.interactive,replace.map(section=>section.id));}
}
function clearWakeRefresh(){
  refreshWanted=false;draftObserver?.disconnect();draftObserver=null;
}
function hasWakeDraft(){
  return !!(editor||switchPrompt||document.querySelector('dialog[open]')||dialogRoot.querySelector('dialog[open]')||
    document.querySelector('[data-session-edited]:not(dialog:not([open]) *, details:not([open]) *)')||
    tab==='settings'&&(data?.api_keys?.once||data?.api_keys?.mode==='create'||data?.coaching?.draft)||
    tab==='support'&&(supportDraft?.message||supportDraft?.busy||supportDraft?.uncertain));
}
function deferWakeRefresh(){
  refreshWanted=true;
  // A save, cancel or close may replace just one form without redrawing the page.
  if(!draftObserver&&typeof MutationObserver!=='undefined'){
    draftObserver=new MutationObserver(flushWakeRefresh);
    draftObserver.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});
  }
}
async function flushWakeRefresh(){
  if(!refreshWanted||wakeReading||document.visibilityState==='hidden'||session.status!=='ready'||viewer.followed||deletionComplete||consentShown)return;
  if(hasWakeDraft()||pendingWrites){deferWakeRefresh();return;}
  clearWakeRefresh();wakeReading=true;lastWakeRead=Date.now();
  try{await load({automatic:true});}
  catch(error){
    if(!error.stale&&!data&&session.status==='ready'&&!deletionComplete)root.innerHTML=shell(sessionUI.renderLoadError(sessionUI.errorText(error,i18nOf(data,viewerSay)),i18nOf(data,viewerSay)),'home',{i18n:i18nOf(data,viewerSay)});
  }finally{
    wakeReading=false;
    if(refreshWanted)void flushWakeRefresh();
  }
}
async function wakeSession(visibleReturn=false){
  if(deletionComplete||consentShown||viewer.followed)return;
  if(session.status==='offline'){
    if(!await session.recover())return;
    refreshWanted=true;
  }else if(visibleReturn&&!wakeReading&&session.status==='ready'&&loadedAt!==null&&Date.now()-loadedAt>=STALE_VIEW_MS&&Date.now()-lastWakeRead>=5000){
    refreshWanted=true;
  }
  await flushWakeRefresh();
}
async function load({automatic=false}={}) {
  if(deletionComplete)return;
  const preserveDrafts=automatic||refreshWanted||wakeReading;
  // A save can supply the requested fresh read. If another live edit remains,
  // retain it as well and let its save or close release the pending refresh.
  if(!automatic&&preserveDrafts&&data&&hasWakeDraft()){
    deferWakeRefresh();return;
  }
  clearWakeRefresh();
  const request=++dataRequest,generation=dataGeneration,started=monotonic(),followed=viewer.followed;
  const displayRevision=averageRevision;
  const run={serial:++loadSerial,generation,request,drawn:false};let next,reads=[],historyRead=null;
  try{
    const bootstrap=api('bootstrap');
    // Coach view: coach-changes is read together with bootstrap. The subject-
    // revision check below still runs before anything of this load is shown.
    if(followed)historyRead=api(coachHistory.HISTORY_FIRST_PAGE).then(value=>({value}),error=>({error}));
    next=await bootstrap;
    // i18n-4-3: the own bootstrap carries the saved language; a shared view keeps the viewer's own. The data carries
    // the viewer's translator from here on.
    if(!followed&&Object.hasOwn(next,'language'))chooseViewerLanguage(next.language);
    next.i18n=viewerI18n;
    const current=()=>generation===dataGeneration&&request===dataRequest&&!deletionComplete;
    if(!followed)reads=startOwnReads(next,run);
    // Weight and wellness pages do not depend on each other: page both at once.
    const [weights,wellness]=await Promise.allSettled([next.metric_weights_cursor?logsUI.loadMetricWeights({...next,i18n:i18nOf(next)},api,current):null,next.wellness_cursor?loadWellness({...next,i18n:i18nOf(next)},api,current):null]);
    if(weights.status==='rejected')throw weights.reason;
    if(wellness.status==='rejected')throw wellness.reason;
    if(weights.value)next={...next,daily_metric_values:weights.value.daily_metric_values,metric_weights_cursor:weights.value.metric_weights_cursor};
    if(wellness.value)next={...next,wellness_values:wellness.value.wellness_values,wellness_cursor:wellness.value.wellness_cursor};
    await Promise.all(reads.filter(read=>read.needed).map(read=>read.promise));
  }catch(error){if(error.stale||generation!==dataGeneration)return;throw error;}
  if(preserveDrafts&&request!==dataRequest&&run.serial===loadSerial&&generation===dataGeneration&&!deletionComplete)deferWakeRefresh();
  if(deletionComplete||generation!==dataGeneration||request!==dataRequest)return;
  if(followed){
    const history=await historyRead;
    if(history.error)throw history.error;
    if(deletionComplete||generation!==dataGeneration||request!==dataRequest)return;
    if(['id','link_version','subject_revision','role','shared_name','coach_rename','picker_code'].some(k=>history.value.view_context?.[k]!==next.view_context?.[k])){viewer.unavailable();return;}
    next.change_history=history.value;
  }else for(const read of reads){Object.assign(next,read.done?read.patch:read.placeholder());read.included=read.done;}
  if(deletionComplete||generation!==dataGeneration||request!==dataRequest)return;
  if(preserveDrafts&&(session.status!=='ready'||document.visibilityState==='hidden'||hasWakeDraft()||pendingWrites)){
    deferWakeRefresh();return;
  }
  if(!viewer.accept(next,started))return;
  measurementRequest++;measurementPending=null;
  // Garmin Settings state survives reloads; Garmin's redirect back may carry an error.
  if(next.garmin_enabled===true){next.garmin_ui=data?.garmin_ui??{};const message=callbackMessage(location.hash,i18nOf(next));if(message){next.garmin_ui.connectError=message;history.replaceState(null,'','#settings/connections');}}
  // Intervals.icu likewise: its Settings state survives reloads; its redirect back may carry a message.
  if(next.intervals_enabled===true){next.intervals_ui=data?.intervals_ui??{};const message=intervalsCallbackMessage(location.hash,i18nOf(next));if(message){next.intervals_ui.connectError=message;history.replaceState(null,'','#settings/connections');}}
  data=logsUI.withEffectiveWeights(next);dueController.reconcile();
  if(averageSave||displayRevision!==averageRevision)data.settings.level_average=averageSave??lastAverage;
  // While Coaching is still loading the picker keeps its people until the read arrives.
  if(!viewer.followed){if(!loadingState(data.coaching)){following=data.coaching.following;incomingInvitations=data.coaching.invitations;actorCoaching=data.coaching;}actorDisplaySettings={timezone:data.settings.timezone,time_format:data.settings.time_format};actorTheme=data.settings.theme;actorOwn=data.auth_mode==='own';window.PeakfadeTheme.apply(actorTheme);}
  const openSelector=!viewer.followed&&modeLanding.take(data,following,location.hash);
  if(openSelector)history.replaceState(null,'','#home');
  dirty=false;now=Date.now();loadedAt=now;range??=rangeFor(label,now,engineJabs(data));draw();run.drawn=true;
  if(!shellRegistrationStarted&&session.status==='ready'&&typeof navigator!=='undefined'&&'serviceWorker' in navigator){
    shellRegistrationStarted=true;
    navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>{});
  }
  if(openSelector)openModeSelector();
  clearInterval(viewTimer);viewTimer=setInterval(()=>{
    if(generation!==dataGeneration||session.status!=='ready'||!data||!viewer.interactive)return;
    if(tab==='home'&&!dialogRoot.querySelector('dialog[open]')){now=Date.now();draw();}
    if(tab==='recap'&&!dialogRoot.querySelector('dialog[open]')){
      const focused=document.activeElement?.dataset?.recapCell,periodFocus=document.activeElement?.dataset?.recapPeriod,stepFocus=document.activeElement?.dataset?.recapStep,pickerFocus=document.activeElement?.hasAttribute?.('data-recap-picker'),currentFocus=document.activeElement?.hasAttribute?.('data-recap-current');draw();
      if(focused)root.querySelector(`[data-recap-cell="${focused}"]`)?.focus({preventScroll:true});
      else if(periodFocus)root.querySelector(`[data-recap-period="${periodFocus}"]`)?.focus({preventScroll:true});
      else if(stepFocus)root.querySelector(`[data-recap-step="${stepFocus}"]`)?.focus({preventScroll:true});
      else if(pickerFocus||currentFocus)root.querySelector(pickerFocus?'[data-recap-picker]':'[data-recap-current]')?.focus({preventScroll:true});
    }
    if(tab==='all-entries')logsUI.refreshLogHeadings(root,data.settings,Date.now(),data.i18n);
  },60000);
  if(location.hash==='#entries-deleted'){history.replaceState(null,'','#home');message(i18nOf(data).t('logbook.message.entriesDeleted'));}
  // The other reads fill in their sections as they arrive; load() settles after them.
  await Promise.all(reads.filter(read=>!read.included).map(read=>read.promise.then(()=>fillRead(read,run))));
}
function bindCoachView() {
  const generation=dataGeneration;
  coachUI.bindCoaches(root,{state:data.coaching,api:boundApi(generation),redraw:()=>{
    if(generation!==dataGeneration)return;
    const had=following.length;following=data.coaching.following;incomingInvitations=data.coaching.invitations;
    if(had&&!following.length&&!data.coaching.busy){viewer.select('self',{confirmed:true});return;}
    draw();
  },canSubmit:()=>session.status==='ready'&&!deletionComplete&&generation===dataGeneration,i18n:i18nOf(data)});
}
async function signOut(button) {
  if(deletionComplete||session.status!=='ready'||button.disabled)return;
  const generation=dataGeneration;
  button.disabled=true;
  try{await api('auth/sign-out','POST',{});if(generation===dataGeneration)finishDeletion('sign-out');}
  catch(error){if(generation===dataGeneration&&!error.stale){message(sessionUI.errorText(error,i18nOf(data)));button.disabled=session.status!=='ready';}}
}
function openDeleteData(kind) {
  if(viewer.followed||!viewer.interactive)return;
  const generation=dataGeneration;
  if(!['entries','account'].includes(kind))return;
  dialogRoot.innerHTML=logsUI.renderDeleteDialog(kind,{i18n:i18nOf(data)});
  const dialog=document.querySelector('#delete-data-dialog');
  dialog.addEventListener('close',()=>{if(dialogRoot.contains(dialog))dialogRoot.innerHTML='';});
  logsController.bindDeleteDialog(dialog,{kind,api:boundApi(generation),onDeleted:finishDeletion,canSubmit:()=>generation===dataGeneration&&session.status==='ready'&&!deletionComplete,i18n:i18nOf(data)});
  dialog.showModal();
}
function openJab(id, occurrence = null, date = null, showZone = false, due = false) {
  if(viewer.followed||!viewer.interactive)return;
  const generation=dataGeneration,current=()=>generation===dataGeneration;
  const original=data.jabs.find(j=>j.id===id);
  dialogRoot.innerHTML=renderJabForm(data,{jab:original,occurrence,date,now:Date.now()});
  const dialog=document.querySelector('#jab-dialog');dialog.showModal();
  let modeTimer;
  dialog.addEventListener('close',()=>{clearInterval(modeTimer);if(dialogRoot.contains(dialog))dialogRoot.innerHTML='';});
  dialog.querySelector('[data-action="close"]').onclick=()=>dialog.close();
  const timeSettings=entryTime.entrySettings(original??occurrence,data.settings),words=i18nOf(data);
  entryTime.bindTimeFields(dialog.querySelector('form'),{settings:timeSettings,original:original?.occurred_at??occurrence?.scheduled_at,say:words.t});
  jabController.bindSiteManagement(dialog,{i18n:data.i18n,confirmLeave:message=>current()&&confirm(message),navigate:()=>{if(!current())return;if(location.hash==='#settings/sites')draw();else location.hash='#settings/sites';}});
  jabController.bindSupplyManagement(dialog,{i18n:data.i18n,confirmLeave:message=>current()&&confirm(message),navigate:()=>{if(!current())return;if(location.hash==='#supplies')draw();else location.hash='#supplies';}});
  // site-guide-1: the guide's Facts and sources link over this dialog (pageClick, openSiteGuide) asks first, as Manage sites does.
  dialog.siteGuideSources=jabController.siteGuideSources(dialog,{i18n:data.i18n,confirmLeave:message=>current()&&confirm(message),navigate:()=>{if(!current())return;if(location.hash==='#sources/injection-sites')draw();else location.hash='#sources/injection-sites';}});
  // dose-link-1: "Counts as your planned dose for …" with Remove link, for a linked dose only. The page behind is read again
  // once this window is closed (flushWakeRefresh), so nothing typed here is lost.
  jabController.bindPlannedLink(dialog,{jab:original,current,ready:()=>current()&&session.status==='ready',getData:()=>data,api:(...args)=>api(...args),notify:text=>message(text),
    read:async()=>{const {plans,occurrence_overrides,jabs,legacy_jab_links,kept_doses}=await api('bootstrap');return {...data,plans,occurrence_overrides,jabs,legacy_jab_links,kept_doses};},
    changed:next=>{data=next;dueController.reconcile();refreshWanted=true;void flushWakeRefresh();}});
  // 438a: "Plan" in the time error opens the Plan page; Log dose cannot save that time.
  dialog.addEventListener('click',event=>{
    if(!current()||!event.target.closest('[data-plan-link]'))return;
    event.preventDefault();dialog.close();if(location.hash==='#plan')draw();else location.hash='#plan';
  });
  // A changed date, time or zone (also Now and Use planned time) clears the time error; saving checks again.
  const timeForm=dialog.querySelector('form'),timeChanged=event=>{const target=event?.target;if(target===timeForm||target?.closest?.('.date-time-grid,[data-zone-picker]'))jabController.clearTimeError(timeForm);};
  timeForm.addEventListener('input',timeChanged);timeForm.addEventListener('change',timeChanged);
  if(showZone){dialog.querySelector('[data-zone-picker]').hidden=false;dialog.querySelector('[data-zone-toggle]').setAttribute('aria-expanded','true');dialog.querySelector('[name="timezone"]').focus();}
  dialog.addEventListener('click',event=>{
    if(!current())return;
    if(!event.target.closest('[data-add-pen]'))return;
    event.preventDefault();if(confirm(words.t('logbook.leave.addSupply'))){dialog.close();location.hash='#supplies';}
  });
  let injectionSite=original?.site_id??occurrence?.site_id??'',injectionPain=original?.pain??null;
  dialog.querySelector('[name="medication_id"]').addEventListener('change',event=>{
    if(!current())return;
    const med=data.choices.find(m=>m.id===event.target.value),s=data.substances.find(s=>s.id===med?.substance_id);
    updateDoseLabels(dialog.querySelector('form'),medicationUnit(data,event.target.value),data.i18n,jabController.doseComponents(data,event.target.value));
    dialog.querySelector('#med-warning').textContent=s?.warning??'';
    injectionSite=dialog.querySelector('[name="site_id"]')?.value??injectionSite;
    dialog.querySelector('#jab-site-field').innerHTML=renderJabSite(data,event.target.value,injectionSite,Date.now());
    injectionPain=dialog.querySelector('[name="pain"]')?.value??injectionPain;
    dialog.querySelector('#jab-pain-field').innerHTML=renderJabPain(data,event.target.value,injectionPain);
    dialog.querySelector('#pen-field').innerHTML=logsUI.penField(data,event.target.value,original && (original.brand_id??original.custom_id)===event.target.value?original:null);
    const used=dialog.querySelector('#used-supplies');
    if(used&&!original)used.outerHTML=logsUI.usedSupplyField(data,event.target.value,null,false,Date.now());
  });
  // dose-entry-1: a combination product's "= 1.7 mg/1.7 mg" follows its dose field.
  jabController.followDosePreview(dialog.querySelector('form'));
  if(!original&&!occurrence){
    const form=dialog.querySelector('form'),refresh=()=>{
      if(!current()||session.status!=='ready')return;
      jabController.refreshAddition(form,data,Date.now());
      jabController.refreshVialUnits(form,data);
    };
    // 391a item 3: any change also closes the save notice; the timed refresh does not.
    const changed=()=>{jabController.closeRemovedNotice(form);refresh();};
    // 456b: until an amount is typed, it follows the chosen medicine's own last amount (or empty).
    jabController.followLastAmount(dialog,data,{current});
    form.addEventListener('input',changed);form.addEventListener('change',changed);refresh();modeTimer=setInterval(refresh,1000);
  }else{
    const form=dialog.querySelector('form'),refresh=()=>jabController.refreshVialUnits(form,data,original);
    form.addEventListener('input',refresh);form.addEventListener('change',refresh);refresh();
    // 438a item 2: the planned-time line follows the entered date and time, and the clock for Use planned time.
    if(occurrence){
      const line=()=>{if(current())jabController.refreshPlannedTime(form,data,occurrence,Date.now());};
      form.addEventListener('input',line);form.addEventListener('change',line);line();modeTimer=setInterval(line,1000);
      form.addEventListener('click',event=>{if(current()&&event.target.closest('[data-use-planned]')){event.preventDefault();jabController.usePlannedTime(form,data,occurrence);}});
    }
  }
  dialog.querySelector('form').addEventListener('submit',async event=>{
    if(!current())return;
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]');if(button.disabled||session.status!=='ready')return;button.disabled=true;
    let unlinked;
    try {
      jabController.clearTimeError(form);
      const formData=new FormData(form),f=Object.fromEntries(formData),occurred_at=entryTime.entryInstant(original?.occurred_at??occurrence?.scheduled_at,f,timeSettings,timeSettings.timezone,words.t);
      if(form.querySelector('#used-supplies'))f.used_supply_ids=formData.getAll('used_supply_ids');
      const payload={occurred_at,timezone:f.timezone??timeSettings.timezone,medication_id:f.medication_id,...customDoseUnit(data,f.medication_id),dose:parseDecimal(f.dose,{min:.000001}),site_id:f.site_id||null,...(data.choices.find(m=>m.id===f.medication_id)?.route==='By mouth'?{}:{pain:f.pain||null}),notes:f.notes,vial_id:f.vial_id||null,...(f.used_supply_ids!==undefined?{used_supply_ids:f.used_supply_ids}:{})};
      if(!id&&!occurrence){const next=jabController.addition(f,data,Date.now()),link=jabController.plannedDoseLink(form,f,next);
        // due-match-1 (404a item 2): ticked, one write logs the dose and links it to that slot, as Taken on the card does.
        if(link)await api(`occurrences/${link.id}`,'POST',{jab:next.body.jab,scheduled_at:link.scheduled_at});
        // 391a item 3: moves and skips the replaced plan cannot keep are named first, as in the plan editor.
        else if(jabController.holdForRemoved(form,data,next.body,Date.now())){button.disabled=false;return;}
        else await api('add-jab','POST',next.body);}
      else{
        // 438a: logging a planned dose follows Log dose's rule; Edit dose keeps its own.
        // i18n-4-2 (3b): both refusals carry their codes, which the time field reads (jab-controller.js timeErrorCode).
        if(occurrence&&jabController.tooFarAhead(Date.parse(occurred_at),Date.now()))throw Object.assign(new RangeError(jabController.FUTURE_LOG_ERROR),{code:'future_log'});
        // 451a: Edit dose saves a logged dose up to the later of now and its saved time.
        if(original&&!occurrence&&jabController.tooLateForEdit(Date.parse(occurred_at),Date.parse(original.occurred_at),Date.now()))throw Object.assign(new RangeError(jabController.EDIT_TIME_ERROR),{code:'edit_time'});
        unlinked=(await (due?dueApi:api)(occurrence?`occurrences/${occurrence.id}`:`jabs/${id}`,id?'PUT':'POST',occurrence?{jab:payload}:payload))?.unlinked_occurrence_id;
      }
      // dose-medicine-1: another medicine also removed the dose's planned-dose link; the message then says so.
      if(!current())return;dialog.close();await load();if(current())message(jabController.savedDoseText(data,unlinked,Date.now(),payload.timezone));
    } catch(error){if(current()&&!error.stale){
      // 438a: a time more than an hour ahead (here or from the server) is shown on the time field;
      // 451a: so is a time Edit dose refuses, in its own words.
      const timeError=jabController.isTimeError(error);
      form.querySelector('#jab-error').textContent=timeError?'':sessionUI.errorText(error,i18nOf(data));if(timeError)jabController.showTimeError(form,error,data.i18n);
      button.disabled=false;}}
  });
}
// plan-edit-zone-1: the settings with the zone the open plan editor works in: the edited plan's own, or the account's for a
// new plan and while the choice to move the plan there is on.
function planSettings(form) {
  const plan=data.plans?.find(p=>p.id===editor?.id),moved=!!form?.querySelector?.('[name="account_zone"]')?.checked;
  return {...data.settings,timezone:plannerUI.editorZone(data,plan,moved)};
}
function previewPlan(time=null) {
  const form=document.querySelector('#plan-form'),host=document.querySelector('#plan-preview');if(!form||!host)return;
  const next=document.querySelector('#plan-next-doses');
  try{
    const f=new FormData(form),options={now,oldId:editor?.id,fromDate:f.get('from_date')||null,replace:!!editor?.replace};
    // 398a item 4: Replace from date waits for its date in the list and the curve alike.
    if(plannerUI.replaceDatePending(data,options)){host.innerHTML=plannerUI.replaceCurvePending(i18nOf(data));if(next)next.innerHTML=plannerUI.nextDosesPending(i18nOf(data));return;}
    const p=plannerUI.readPlanFields(f,planSettings(form),data);
    // 391a: Next doses reads the same draft, cutoff and time as the curve below.
    if(next)next.innerHTML=plannerUI.renderNextDoses(data,p,options);
    const plot=plannerUI.draftPlot(data,p,{...options,chartWidth:Math.max(80,host.clientWidth)});
    host.innerHTML=plannerUI.draftPlotMarkup(plot,time);
    const graph=host.querySelector('[data-draft-graph]');
    if(graph)bindLevelInspection(graph,plot.start,plot.end,time??now+14*DAY,selected=>{
      if(!viewer.interactive||session.status!=='ready')return;
      graph.dataset.time=String(selected);
      // 459a: inspection repaints the current-plan line and both readout values with the draft.
      graph.innerHTML=plannerUI.draftChart(plot,selected);
      host.querySelector('[data-draft-readout]').innerHTML=plannerUI.draftReadout(plot,selected);
    });
    if(graph&&time!==null)graph.dataset.time=String(time);
  }
  catch(error){host.textContent=sessionUI.errorText(error,i18nOf(data));if(next)next.innerHTML=plannerUI.nextDosesPending(i18nOf(data));}
}
function paintAverage(){
  const draft=document.querySelector('[data-draft-graph]');
  if(draft){
    const focused=document.activeElement?.hasAttribute?.('data-level-average');
    previewPlan(draft.dataset.time===undefined?null:Number(draft.dataset.time));
    if(focused)document.querySelector('#plan-preview [data-level-average]')?.focus();
  }else paintGraph();
  const button=document.querySelector('[data-level-average]');
  if(!button)return;
  const on=data.settings.level_average==='on';
  button.setAttribute('aria-pressed',String(on));
  button.setAttribute('aria-busy',String(averageSave!==null));
  button.setAttribute('aria-disabled',String(averageSave!==null));
  button.lastElementChild.textContent=i18nOf(data).t(on?'overview.graph.on':'overview.graph.off');
  if(session.status!=='ready'){button.dataset.sessionLocked='';button.disabled=true;}
}
async function toggleLevelAverage(){
  if(averageSave||session.status!=='ready')return;
  const previous=data.settings.level_average??'off',value=previous==='on'?'off':'on';
  averageSave=value;data.settings.level_average=value;
  try{
    paintAverage();
    // This preference belongs to the signed-in viewer on every page.
    const saved=await session.api('settings','PUT',{level_average:value},{context:'self'});
    lastAverage=saved.level_average;
  }catch(error){
    lastAverage=previous;
    if(!error.stale)message(sessionUI.errorText(error,i18nOf(data)));
  }finally{
    averageRevision++;averageSave=null;
    if(data){data.settings.level_average=lastAverage;if(viewer.interactive)paintAverage();}
  }
}
function moveOccurrence(o) {
  if(viewer.followed&&!canPlan()||!viewer.interactive)return;
  const generation=dataGeneration,current=()=>generation===dataGeneration&&viewer.interactive;
  dialogRoot.innerHTML=viewer.followed?coachView.moveDialog(data,o):plannerUI.renderMoveForm(data,o);
  const dialog=document.querySelector('#move-dialog');dialog.showModal();dialog.addEventListener('close',()=>{if(dialogRoot.contains(dialog))dialogRoot.innerHTML='';});
  dialog.querySelector('[data-action="close"]').onclick=()=>dialog.close();
  const words=i18nOf(data);
  entryTime.bindTimeFields(dialog.querySelector('form'),{settings:{...data.settings,timezone:o.timezone},original:o.scheduled_at,say:words.t});
  dialog.querySelector('form').addEventListener('submit',async event=>{
    if(!current())return;
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]');if(button.disabled||session.status!=='ready')return;button.disabled=true;
    try{const f=Object.fromEntries(new FormData(form));entryTime.clockInstant(f.date,f.time,o.timezone,f.fold,words.t);
      await api(`occurrences/${o.id}`,'PUT',{action:'move',date:f.date,time:f.time,fold:f.fold==='later'?'later':'earlier',...(viewer.followed?{coach_note:f.coach_note}:{})});if(!current())return;dialog.close();await load();}
    catch(error){if(current()&&!error.stale){form.querySelector('[role="alert"]').textContent=sessionUI.errorText(error,i18nOf(data));button.disabled=false;}}
  });
}
function monthToday(){return planner.localDate(Date.now(),data.settings.timezone).slice(0,7);}
// 410a: one day view for every day cell (Plan calendar, Recap and Wellness cells, the
// Body status line, All entries, planned rows, Overview's Last 7 days). It opens where
// you are. With measurements paged by period, a cell outside Recap first loads the week
// of its day (Recap and Wellness cells load their shown period before calling this).
// Focus goes to the close button and returns to the cell, found again after a redraw.
const DAY_TRIGGERS=[['recapCell','data-recap-cell'],['calendarDay','data-calendar-day'],['logsDay','data-logs-day'],['logDay','data-log-day'],['dayView','data-day-view']];
async function openDayView(date,{trigger=null,load=true,current=()=>true}={}){
  if(!data||!planner.validDate(date))return;
  const clock=Date.now(),key=DAY_TRIGGERS.find(([name])=>trigger?.dataset?.[name]!=null),selector=key?`[${key[1]}="${trigger.dataset[key[0]]}"]`:null;
  if(load&&data.metric_summary&&date<=planner.localDate(clock,data.settings.timezone))await ensureRecapMeasurements('week',date,clock);
  if(!current()||!data)return;
  if(tab==='plan'){
    selectedPlanDate=date;
    for(const day of root.querySelectorAll('[data-calendar-day]')){const selected=day.dataset.calendarDay===date;day.setAttribute('aria-pressed',String(selected));day.classList?.toggle('selected',selected);}
  }
  const content=dayView.renderDayView(data,date,{now:clock});
  dialogRoot.innerHTML=viewer.followed?coachView.readOnlyMarkup(content,canPlan(),i18nOf(data)).replace('<div class="dialog-heading">',coachView.banner(data.view_context,i18nOf(data))+'<div class="dialog-heading">'):content;
  const dialog=document.querySelector('#day-view');if(!dialog)return;
  const close=dialog.querySelector('.dialog-heading [data-action="close"]');
  if(close)close.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    // A follow-on dialog (Log dose, Move, an edit) replaces the view and keeps the focus.
    if(!dialogRoot.contains(dialog))return;
    dialogRoot.innerHTML='';
    const target=(selector&&root.querySelector(selector))||trigger;
    if(current()&&target?.isConnected)target.focus({preventScroll:true});
  },{once:true});
  dialog.showModal();close?.focus?.();
}
// The plan editor lives on Plan: from another page the day view's plan buttons open it there.
function showPlanEditor(){
  if(tab!=='plan'){history.replaceState(null,'','#plan');planHash='#plan';}
  draw();
}
function openMonthPicker(title,year,focus){
  const heading=title.closest('.month-heading'),host=heading.parentElement;
  host.querySelector('.month-picker')?.remove();host.querySelector('.month-grid').hidden=true;title.setAttribute('aria-expanded','true');
  heading.insertAdjacentHTML('afterend',logsUI.renderMonthPicker(title.dataset.shownMonth,year,monthToday(),title.dataset.monthPicker,{i18n:i18nOf(data)}));
  const picker=heading.nextElementSibling;(focus&&picker.querySelector(focus+':not([disabled])')||picker.querySelector('[aria-current]')||picker.querySelector('[data-picker-month]')).focus();
}
function closeMonthPicker(title){
  const host=title.closest('.month-heading').parentElement;host.querySelector('.month-picker')?.remove();
  host.querySelector('.month-grid').hidden=false;title.setAttribute('aria-expanded','false');title.focus();
}
function openYearPicker(title,start,focus){
  const heading=title.closest('.month-heading'),host=heading.parentElement;
  host.querySelector('.month-picker')?.remove();host.querySelector('.month-grid').hidden=true;title.setAttribute('aria-expanded','true');
  heading.insertAdjacentHTML('afterend',logsUI.renderYearPicker(Number(title.dataset.shownMonth.slice(0,4)),start,monthToday(),title.dataset.monthPicker,{i18n:i18nOf(data)}));
  const picker=heading.nextElementSibling;(focus&&picker.querySelector(focus+':not([disabled])')||picker.querySelector('[aria-current]')||picker.querySelector('[data-picker-year]')).focus();
}
const pickerTitle=kind=>document.querySelector(`[data-month-picker="${kind}"]`);
function showPlanningDialog(html,plan=false){
  if(!canPlan())return;
  dialogRoot.innerHTML=html;const dialog=dialogRoot.querySelector('dialog'),generation=dataGeneration;
  dialog.showModal();dialog.addEventListener('close',()=>{if(generation===dataGeneration&&dialogRoot.contains(dialog)){dialogRoot.innerHTML='';if(plan)editor=null;dirty=false;}});
  return dialog;
}
// The Settings menu link last tapped. An address it opened only switches tab,
// on later redraws too, until the address changes again.
let settingsMenuHash=null,settingsFromMenu=false;
async function pageClick(event){
  settingsMenuHash=event.target?.closest?.('[data-settings-nav] a')?.getAttribute?.('href')??null;
  // A click on All phases' summary toggles it after this handler: remember the new state for that card.
  const phasesSummary=event.target?.closest?.('details.all-phases > summary'),phasesCard=phasesSummary?.parentElement?.dataset?.phases;
  if(phasesSummary&&phasesCard)allPhasesChoice={...allPhasesChoice,[phasesCard]:!phasesSummary.parentElement.open};
  const generation=dataGeneration,current=()=>generation===dataGeneration;
  const download=event.target.closest('a[download]');
  if(download?.hasAttribute?.('download')){
    event.preventDefault();if(viewer.followed||session.status!=='ready'||!data)return;
    const path=download.getAttribute('href');if(!path?.startsWith('/api/export/'))return;
    try{
      const result=await session.api(path.slice(5),'GET',undefined,{download:true,isCurrent:current});
      if(!current())return;
      const url=URL.createObjectURL(result.blob),link=document.createElement('a');link.href=url;link.download=result.filename;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(error){if(current()&&!error.stale)message(sessionUI.errorText(error,i18nOf(data)));}return;
  }
  const choice=event.target.closest('[data-view-select], [data-view-self], [data-view-retry]');
  if(choice&&(choice.dataset.viewSelect!==undefined||choice.hasAttribute?.('data-view-self')||choice.hasAttribute?.('data-view-retry'))){event.preventDefault();
    const next=choice.hasAttribute('data-view-self')?'self':choice.hasAttribute('data-view-retry')?viewer.selected:choice.dataset.viewSelect;
    if(next==='self'||next===viewer.selected||following.some(r=>'coach:'+r.id===next))await chooseMode(next);
    return;
  }
  if(!viewer.interactive)return;
  const modeChoice=event.target.closest('[data-mode-open]');
  if(modeChoice?.dataset.modeOpen!==undefined){event.preventDefault();openModeSelector();return;}
  const planned=event.target.closest('[data-view-plan]');
  if(viewer.followed&&planned?.dataset.viewPlan&&planner.validDate(planned.dataset.viewPlan)){event.preventDefault();month=planned.dataset.viewPlan.slice(0,7);history.replaceState(null,'','#plan');planHash='#plan';draw();await openDayView(planned.dataset.viewPlan,{current});return;}
  const entry=event.target.closest('[data-view-entry]');
  if(viewer.followed&&entry){dialogRoot.innerHTML=coachView.detail(data,entry.dataset.viewEntry,entry.dataset.id);const d=document.querySelector('#view-detail-dialog');d.showModal();d.querySelector('[data-action="close"]').onclick=()=>d.close();d.addEventListener('close',()=>{if(current())dialogRoot.innerHTML='';});return;}
  if(viewer.followed){const b=event.target.closest('button');if(b&&!coachView.viewAction(b)&&!b.hasAttribute('data-history-more')&&!(canPlan()&&coachView.planningAction(b)))return;}
  const addMedication=event.target.closest('[data-add-medication]');
  if(addMedication?.dataset.addMedication!==undefined&&data&&!viewer.followed){event.preventDefault();const select=addMedication.closest('form').querySelector('[name="medication_id"]');openMedicationDialog({data,select,dialogRoot,api:boundApi(generation),current:()=>current()&&!viewer.followed&&viewer.interactive&&session.status==='ready'});return;}
  // site-guide-1: "Where is this?" (Log dose, Edit dose) and "Where is each site?" (Settings, also a coach's) open the
  // site guide over the page, with the site chosen in the form when pressed. Its Facts and sources link closes it and
  // opens that section; over Log dose it goes through that dialog's question (jab-controller.js siteGuideSources).
  const siteGuide=event.target.closest('[data-site-guide]');
  if(siteGuide?.dataset.siteGuide!==undefined&&data){event.preventDefault();
    const dose=siteGuide.closest('#jab-dialog'),chosen=siteGuide.closest('form')?.querySelector('[name="site_id"]')?.value;
    openSiteGuide({data,site:data.sites.find(s=>s.id===chosen)??null,dialogRoot,opener:siteGuide,onSources:guide=>{
      if(!current())return;
      if(dose?.siteGuideSources){if(dose.siteGuideSources())guide.close();return;}
      guide.close();if(location.hash==='#sources/injection-sites')draw();else location.hash='#sources/injection-sites';
    }});
    return;}
  const link=event.target.closest('[data-see-logs]');
  // 410a: from All entries itself (its calendar opens the day view) the list keeps its filter; elsewhere it shows All.
  if(link?.dataset.seeLogs){event.preventDefault();openLogs(link.dataset.seeLogs,tab!=='all-entries');return;}
  const button=event.target.closest('button');if(!button||!data)return;
  try {
    if(button.hasAttribute('data-level-average')){await toggleLevelAverage();return;}
    if(button.hasAttribute('data-list-toggle')){event.preventDefault();logsController.toggleList(root,button,i18nOf(data));return;}
    if(!viewer.followed&&button.dataset.dueMore!==undefined){dueController.expand();logsController.focusListToggle(root.querySelector('[data-due-more]'));return;}
    if(!viewer.followed&&button.dataset.dueId){await dueController.answer(button.dataset.dueId,button.dataset.dueAction,button.dataset.dueJab);return;}
    if(!viewer.followed&&button.dataset.dueUndo){await dueController.undo(button.dataset.dueUndo);return;}
    if(button.dataset.action==='close'){button.closest('dialog')?.close();return;}
    if(button.hasAttribute('data-history-more')){event.preventDefault();const shown=data;
      await coachHistory.toggleHistory(root,button,{data:shown,api,draw,current:()=>current()&&data===shown,
        accept:history=>{if(viewer.followed&&history.view_context.subject_revision!==shown.view_context.subject_revision){viewer.unavailable();return false;}return true;}});return;}
    if(button.dataset.noteAction){
      const kind=button.dataset.noteKind,id=button.dataset.noteId;
      if(button.dataset.noteAction==='remove'){
        if(!confirm(i18nOf(data).t('overview.note.confirmRemove')))return;
        await api((kind==='plan'?'plans/':'occurrences/')+id,'PUT',{action:'note',coach_note:''});if(current())await load();
      }else if(canPlan())showPlanningDialog(coachView.planningDialog(data,coachNotes.noteDialog(data,kind,id)));
      return;
    }
    if(canPlan()&&button.hasAttribute('data-coach-medication')){
      const id=button.dataset.coachMedication,dialog=showPlanningDialog(coachView.medicationDialog(data,id));
      if(!id)bindReferenceAdd(dialog,()=>dialog.open&&current()&&canPlan()&&session.status==='ready',undefined,i18nOf(data),data.choices);
      return;
    }
    if(canPlan()&&button.hasAttribute('data-coach-taxonomy')){showPlanningDialog(coachView.taxonomyDialog(data,button.dataset.coachTaxonomy));return;}
    if(canPlan()&&button.dataset.planEnd){if(!confirm(i18nOf(data).t('coach.dialog.endPlan',{name:coachView.viewedName(data.view_context)})))return;await api('plans/'+button.dataset.planEnd,'PUT',{action:'end'});if(current())await load();return;}
    if(button.dataset.signOut!==undefined&&data.auth_mode==='own'){await signOut(button);return;}
    if(button.dataset.deleteData){openDeleteData(button.dataset.deleteData);return;}
    if(button.dataset.installApp){const prompt=installPrompt;installPrompt=null;refreshInstall();if(prompt){await prompt.prompt();const choice=await prompt.userChoice;if(choice?.outcome==='accepted')installDone=true;refreshInstall();}return;}
    if(button.dataset.recapPeriod||button.dataset.recapStep||button.hasAttribute('data-recap-current')){
      if(button.disabled)return;
      const action=button.dataset.recapPeriod?'mode':button.dataset.recapStep?'step':'current';
      ({period:recapPeriod,anchor:recapAnchor}=recapUI.changeRecap(data,{period:recapPeriod,anchor:recapAnchor,now:Date.now()},action,button.dataset.recapPeriod??button.dataset.recapStep));
      draw();const selector=action==='mode'?`[data-recap-period="${recapPeriod}"]`:action==='step'?`[data-recap-step="${button.dataset.recapStep}"]:not(:disabled)`:'[data-recap-picker]';
      (root.querySelector(selector)??root.querySelector('[data-recap-picker]'))?.focus({preventScroll:true});
      message(root.querySelector('#recap-period-title')?.textContent?.replace('▾','').trim()??i18nOf(data).t('logbook.recap.period.changed'));return;
    }
    if(button.hasAttribute('data-recap-picker')){
      recapUI.openRecapPicker({data,period:recapPeriod,anchor:recapAnchor,now:Date.now(),dialogRoot,trigger:button,current:()=>current()&&viewer.interactive,identity:viewer.followed?coachView.banner(data.view_context,i18nOf(data)):'',onSelect:day=>{
        if(!current()||!viewer.interactive)return;
        ({period:recapPeriod,anchor:recapAnchor}=recapUI.changeRecap(data,{period:recapPeriod,anchor:recapAnchor,now:Date.now()},'pick',day));
        draw();root.querySelector('[data-recap-picker]')?.focus({preventScroll:true});message(root.querySelector('#recap-period-title')?.textContent?.replace('▾','').trim()??i18nOf(data).t('logbook.recap.period.changed'));
      }});return;
    }
    if(button.hasAttribute('data-measurements-retry')){if(data.metric_period?.reload)await load();else{data={...data,metric_period:null};draw();}return;}
    if(button.dataset.recapDay){
      // Body status 3 (142a): Overview's line opens its day in that day's week, whatever Recap shows.
      const overview=button.hasAttribute('data-overview-body-status');
      const period=overview?'week':recapPeriod,anchor=overview?button.dataset.recapDay:recapAnchor,clock=Date.now();
      // A rolling cell can expire at local midnight before the next screen refresh.
      if(!anchor&&button.dataset.recapDay<recapUI.recapNavigation(data,{period,anchor,now:clock}).start){draw();return;}
      await ensureRecapMeasurements(period,anchor,clock);
      if(!current()||!overview&&(period!==recapPeriod||anchor!==recapAnchor))return;
      const trigger=root.querySelector(`[data-recap-cell="${button.dataset.recapCell}"]`)??button;
      await openDayView(button.dataset.recapDay,{trigger,load:false,current});return;
    }
    // 410a: the All entries calendar, planned rows, the Plan calendar and Overview's Last 7
    // days open the day view in place; See in All entries inside it jumps the list.
    if(button.dataset.logsDay||button.dataset.calendarDay||button.dataset.logDay||button.dataset.dayView){
      await openDayView(button.dataset.logsDay??button.dataset.calendarDay??button.dataset.logDay??button.dataset.dayView,{trigger:button,current});return;
    }
    if(button.dataset.monthPicker){if(button.getAttribute('aria-expanded')==='true')closeMonthPicker(button);else openMonthPicker(button,Number(button.dataset.shownMonth.slice(0,4)));return;}
    if(button.dataset.pickerYears){const title=pickerTitle(button.dataset.pickerFor),from=Number(button.dataset.pickerFrom);if(title)openYearPicker(title,Number(button.dataset.pickerYears),from?`[data-picker-year="${from}"]`:`[aria-label="${button.getAttribute('aria-label')}"]`);return;}
    if(button.dataset.pickerYear){const title=pickerTitle(button.dataset.pickerFor);if(title)openMonthPicker(title,Number(button.dataset.pickerYear),`[aria-label="${button.getAttribute('aria-label')}"]`);return;}
    if(button.dataset.pickerMonth){
      const kind=button.dataset.pickerFor,value=button.dataset.pickerMonth;
      if(!/^\d{4}-\d{2}$/.test(value)||value<'1900-01'||value>'2199-12')return;
      if(kind==='logs-month')logsMonth=value;else{month=value;}
      draw();pickerTitle(kind)?.focus({preventScroll:true});return;
    }
    if(button.dataset.logsMonth){
      const current=logsUI.shownLogsMonth(data,{now:Date.now(),filter:logFilter,date:logsDate(),search:logSearch,month:logsMonth}),d=new Date(`${current}-01`);
      d.setUTCMonth(d.getUTCMonth()+Number(button.dataset.logsMonth));
      const next=d.toISOString().slice(0,7);if(next>='1900-01'&&next<='2199-12'){logsMonth=next;draw();}return;
    }
    if(button.hasAttribute('data-logs-more')){const previous=root.querySelectorAll('.logs-list .log-entry').length;logLimit+=40;draw();logsController.focusAddedRows(root,'.logs-list .log-entry',previous);return;}
    if(button.hasAttribute('data-logs-newest')){openLogs();return;}
    if(button.hasAttribute('data-logs-clear')){const field=root.querySelector('#log-search');if(field)field.value='';searchLogs('');field?.focus?.();return;}
    
    if(button.hasAttribute('data-plans-all')){const expanded=button.getAttribute('aria-expanded')!=='true',{t}=i18nOf(data);button.setAttribute('aria-expanded',String(expanded));button.textContent=expanded?t('common.list.showFewer'):t('common.list.showAll',{count:button.dataset.plansAll});logsController.focusListToggle(button);return;}
    if(button.dataset.dayLog){document.querySelector('#day-view')?.close();openJab(null,null,button.dataset.dayLog);return;}
    if(button.dataset.dayPlan){document.querySelector('#day-view')?.close();editor={date:button.dataset.dayPlan,rule:button.dataset.dayRule};showPlanEditor();return;}
    if(button.dataset.entryZone){document.querySelector('#day-view')?.close();logsController.openEntryZone(button.dataset.entryZone,button.dataset.id,{data,dialogRoot,api:boundApi(generation),load:()=>current()?load():undefined,message:text=>{if(current())message(text);}});return;}
    if(button.dataset.logEdit)document.querySelector('#day-view')?.close();
    if(await logsController.logClick(button,{data,dialogRoot,quickCheckInDraft,manageEffects:{confirmLeave:message=>current()&&viewer.interactive&&confirm(message),navigate:()=>{if(!current()||!viewer.interactive)return;if(location.hash==='#settings/effects')draw();else location.hash='#settings/effects';}},onEffectSaved:effect=>{if(current())effectSaved(effect);},api:boundApi(generation),load:()=>current()?load():undefined,message:text=>{if(current())message(text);},canSubmit:()=>current()&&session.status==='ready'&&!deletionComplete}))return;
    if(!current())return;
    if(button.dataset.planEdit||button.dataset.planReplace){document.querySelector('#day-view')?.close();editor={id:button.dataset.planEdit??button.dataset.planReplace,replace:!!button.dataset.planReplace};showPlanEditor();return;}
    if(button.dataset.planDelete){if(!confirm(i18nOf(data).t('plan.confirm.delete')))return;await api(`plans/${button.dataset.planDelete}`,'DELETE');await load();return;}
    if(button.dataset.month){const d=new Date(`${month}-01`);d.setUTCMonth(d.getUTCMonth()+Number(button.dataset.month));month=d.toISOString().slice(0,7);draw();return;}
    if(button.dataset.occurrence){
      const id=button.dataset.occurrence,action=button.dataset.occAction;document.querySelector('#day-view')?.close();
      if(action==='taken'||action==='move'){const o=await api(`occurrences/${id}`);if(!current())return;if(action==='taken')openJab(null,o);else moveOccurrence(o);}
      else if(canPlan()&&action==='skip')showPlanningDialog(coachView.planningDialog(data,coachNotes.noteDialog(data,'occurrence',id,{action:'skip'})));
      else{await api(`occurrences/${id}`,'PUT',{action});await load();}return;
    }
    if(button.dataset.textReset){await api(`phase-texts/${button.dataset.textReset}?phase=${button.dataset.phase}`,'DELETE');await load();return;}
    if(button.dataset.planSave){const form=button.closest('form'),key=plannerUI.clearSaveNotice(form);if(button.dataset.planSave==='anyway'){form.dataset.saveAnyway=key;form.requestSubmit();}else{delete form.dataset.saveAnyway;form.querySelector('[type="submit"]')?.focus();}return;}
    if(button.dataset.editorAdd){const form=button.closest('form'),date=button.dataset.stepDate;plannerUI.clearSaveNotice(form);
      // 391a: Change dose from here presets that slot's date; a row already on that date is focused instead.
      const existing=date&&plannerUI.doseInputFor(form,date);if(existing){existing.focus();return;}
      document.querySelector(button.dataset.editorAdd==='step'?'#plan-doses':'#plan-dates').insertAdjacentHTML('beforeend',button.dataset.editorAdd==='step'?plannerUI.stepRow(date??'','',medicationUnit(data,form.elements.medication_id.value),{settings:planSettings(form),now:Date.now(),i18n:data.i18n,components:plannerUI.doseComponents(data,form.elements.medication_id.value)}):plannerUI.dateRow('',i18nOf(data)));previewPlan();
      if(date)document.querySelector('#plan-doses')?.lastElementChild?.querySelector('[name="step_dose"]')?.focus();return;}
    if(button.hasAttribute('data-editor-remove')){plannerUI.clearSaveNotice(button.closest('form'));button.closest('.editor-row,.dose-row').remove();previewPlan();return;}
    if(button.dataset.range){label=button.dataset.range;range=rangeFor(label,now,engineJabs(data));crosshair=null;draw();return;}
    if(button.dataset.edit){document.querySelector('#day-view')?.close();openJab(button.dataset.edit);return;}
    if(button.dataset.delete){if(!confirm(i18nOf(data).t('logbook.confirm.dose')))return;await api(`jabs/${button.dataset.delete}`,'DELETE');await load();message(i18nOf(data).t('logbook.message.doseDeleted'));return;}
    if(button.dataset.medDelete){const id=button.dataset.medDelete;if(!confirm(i18nOf(data).t('medicines.confirm.reset')))return;await api(`medications/${id}`,'DELETE');await load();message(i18nOf(data).t('medicines.message.updated'));return;}
    const action=button.dataset.action;
    if(action==='plan-new'){editor={id:null,replace:false};draw();return;}
    if(action==='plan-cancel'){editor=null;draw();return;}
    if(action==='log'){openJab();return;}
    if(['pan-left','pan-right','zoom-in','zoom-out'].includes(action)) {
      const span=range.end-range.start,center=(range.end+range.start)/2;
      if(action.startsWith('pan')){const delta=span*(action==='pan-left'?-.25:.25);range={start:range.start+delta,end:range.end+delta};}
      else {const next=Math.min(3650*DAY,Math.max(DAY,span*(action==='zoom-in'?.65:1.5)));range={start:center-next/2,end:center+next/2};}
      label='';crosshair=null;draw();
    }
  }catch(error){if(current()&&!error.stale)message(sessionUI.errorText(error,i18nOf(data)));}
}
function effectSaved(effect){logsController.rememberEffectType(data,effect);const open=root.querySelector('#custom-effects')?.open;draw();if(open){const section=root.querySelector('#custom-effects');if(section)section.open=true;root.querySelector(`[data-effect-type="${effect.id}"] [data-effect-rename]`)?.focus();}}
root.addEventListener('click',pageClick);
dialogRoot.addEventListener('click',pageClick);
for(const target of [root,dialogRoot])target.addEventListener('submit',async event=>{
  if(!viewer.interactive||viewer.followed&&(!canPlan()||event.target.id!=='plan-form'&&!event.target.dataset.coachForm)){event.preventDefault();return;}
  const generation=dataGeneration,current=()=>generation===dataGeneration;
  if(viewer.followed&&event.target.dataset.coachForm){
    event.preventDefault();const form=event.target,button=form.querySelector('[type="submit"]');if(button.disabled||session.status!=='ready')return;const label=button.textContent;button.disabled=true;button.textContent=i18nOf(data).t('common.saving');
    try{const f=Object.fromEntries(new FormData(form)),kind=form.dataset.coachForm,id=form.dataset.id;
      if(kind==='note')await api((form.dataset.noteKind==='plan'?'plans/':'occurrences/')+id,'PUT',{action:form.dataset.noteOperation,coach_note:f.coach_note});
      else await api(kind==='medication'?(id?'medications/'+id:'medications'):kind,id?'PUT':'POST',kind==='medication'?medicationPayload(f,i18nOf(data)):{name:f.name});
      if(!current())return;form.closest('dialog').close();await load();
    }catch(error){if(current()&&!error.stale){form.querySelector('[role="alert"]').textContent=sessionUI.errorText(error,i18nOf(data));button.disabled=false;button.textContent=label;}}return;
  }
  if(event.target.id==='plan-form'){
    event.preventDefault();const form=event.target,button=form.querySelector('[type="submit"]'),label=button.textContent;button.disabled=true;if(viewer.followed)button.textContent=i18nOf(data).t('common.saving');
    try{const f=new FormData(form),p=plannerUI.readPlanFields(f,planSettings(form),data),note=viewer.followed?String(f.get('coach_note')??''):'';
      // 375a: an untouched prefilled form saves nothing, so no revision ends and every move and skip stays.
      if(editor?.id&&!note.trim()&&plannerUI.samePlan(data.plans?.find(plan=>plan.id===editor.id),p)){
        if(viewer.followed)event.target.closest('dialog')?.close();editor=null;dirty=false;draw();message(i18nOf(data).t('plan.message.noChanges'));return;
      }
      const payload=editor?.id?{plan:editor.replace?plannerUI.replacementDoses(p,f.get('from_date')):p,...(editor.replace?{from_date:f.get('from_date')}:{})}:p;
      // 390a: moves and skips the new schedule cannot keep are named first; Save anyway or Cancel.
      if(editor?.id){
        const lost=plannerUI.planCarry(data,payload.plan,{now:Date.now(),oldId:editor.id,fromDate:f.get('from_date')||null}).removed,key=plannerUI.carryKey(lost);
        if(lost.length&&form.dataset.saveAnyway!==key){plannerUI.showSaveNotice(form,plannerUI.renderSaveNotice(data,lost,Date.now()),key);button.disabled=false;button.textContent=label;return;}
      }
      if(viewer.followed)payload.coach_note=note;
      await api(editor?.id?`plans/${editor.id}`:'plans',editor?.id?'PUT':'POST',payload);
      if(!current())return;if(viewer.followed)event.target.closest('dialog')?.close();editor=null;await load();if(current())message(i18nOf(data).t('plan.message.saved'));
    }catch(error){if(current()&&!error.stale){document.querySelector('#plan-error').textContent=sessionUI.errorText(error,i18nOf(data));button.disabled=false;button.textContent=label;}}return;
  }
  if(event.target.dataset?.form==='effect-rename'){event.preventDefault();await logsController.saveOwnEffect(event.target,{data,api:boundApi(generation),onEffectSaved:effect=>{if(current())effectSaved(effect);}});return;}
  const form=event.target.closest('[data-form]');if(!form)return;event.preventDefault();
  const f=Object.fromEntries(new FormData(form)),id=form.dataset.id,button=form.querySelector('button');button.disabled=true;
  try{
    if(form.dataset.form==='setup'){await api('setup','POST',setupUI.setupPayload(f,event.submitter?.name==='skip'));await load();return;}
    if(form.dataset.form==='settings')await api('settings','PUT',f);
    if(form.dataset.form==='main-source')await api('metric-preferences/main','PUT',{source_id:f.source_id||null});
    if(form.dataset.form==='profile'){const {setup_completed_at,...settings}=data.settings;await api('settings','PUT',{...settings,...logsController.profilePayload(f,data.settings,i18nOf(data))});}
    if(form.dataset.form==='effect-type'){const effect=await logsController.saveEffectType(api,{id,name:f.name,active:f.active===undefined?1:Number(f.active)},i18nOf(data));if(current()){effectSaved(effect);message(i18nOf(data).t('medicines.message.effectSaved'));}return;}
    if(form.dataset.form==='phase-text')await api(`phase-texts/${id}`,'PUT',plannerUI.phaseTextPayload(data,id,f));
    if(form.dataset.form==='medication')await api(id?`medications/${id}`:'medications',id?'PUT':'POST',medicationPayload(f,i18nOf(data)));
    if(form.dataset.form==='site')await api(id?`sites/${id}`:'sites',id?'PUT':'POST',{name:storedSiteName(id?data.sites.find(s=>s.id===id):null,f.name,i18nOf(data)),position:+f.position,active:f.active===undefined?1:+f.active});
    if(!current())return;await load();if(current())message(i18nOf(data).t('settings.message.saved'));
  }catch(error){if(current()&&!error.stale){message(sessionUI.errorText(error,i18nOf(data)));button.disabled=false;}}
});
for(const target of [root,dialogRoot])target.addEventListener('input',event=>{if(event.target.closest('form'))dirty=true;const section=event.target.closest?.(FILL_SELECTOR);if(section)editedSections.add(section);});
// 488: the search waits for a short pause in typing, so a long log is not redrawn at every key.
root.addEventListener('input',event=>{
  if(event.target.name!=='log_search')return;
  const generation=dataGeneration;logSearch=event.target.value;clearTimeout(searchTimer);
  searchTimer=setTimeout(()=>{if(generation===dataGeneration)searchLogs(logSearch);},150);
});
// Capture before a field handler can redraw its section. The marker lives only
// on this edit's DOM node, so replacing or closing a form releases the hold.
for(const type of ['input','change'])document.addEventListener(type,event=>{
  const form=event.target.closest?.('form');
  if(form)form.dataset.sessionEdited=String(++editRevision);
},true);
document.addEventListener('submit',event=>{
  const form=event.target.closest?.('form');
  if(!form)return;
  submittingForm=form;
  Promise.resolve().then(()=>{if(submittingForm===form)submittingForm=null;});
},true);
// A fill held for a focused section applies once focus leaves it, unless a write or redraw came first.
root.addEventListener('focusout',()=>{if(heldFills.size)setTimeout(()=>{for(const held of [...heldFills]){heldFills.delete(held);if(held.token===dataRequest)fillRead(held.read,held.run);}},0);});
const syncDoseRows=form=>plannerUI.syncDoseRows(form,{settings:planSettings(form),now:Date.now(),unit:medicationUnit(data,form.elements?.medication_id?.value),i18n:data.i18n});
for(const target of [root,dialogRoot])target.addEventListener('input',event=>{const form=event.target.closest('#plan-form');if(form){syncDoseRows(form);plannerUI.clearSaveNotice(form);clearTimeout(previewTimer);const generation=dataGeneration;previewTimer=setTimeout(()=>{if(generation===dataGeneration&&viewer.interactive)previewPlan();},180);}});
for(const target of [root,dialogRoot])target.addEventListener('change',event=>{plannerUI.clearSaveNotice(event.target.closest?.('#plan-form'));if(event.target.name==='medication_id'&&event.target.closest('#plan-form')){updateDoseLabels(event.target.form,medicationUnit(data,event.target.value),data.i18n,plannerUI.doseComponents(data,event.target.value));syncDoseRows(event.target.form);}if(event.target.name==='rule'&&event.target.closest('#plan-form')){document.querySelectorAll('[data-rule-section]').forEach(el=>el.hidden=el.dataset.ruleSection!==event.target.value);previewPlan();}if(event.target.name==='account_zone'&&event.target.closest('#plan-form'))previewPlan();});
root.addEventListener('change',event=>{
  if(event.target.name==='weight_start_rule'){
    const label=event.target.form.querySelector('[data-weight-start-date]'),input=label.querySelector('input');
    const chosen=event.target.value==='chosen_date';
    label.hidden=!chosen;input.disabled=!chosen;input.required=chosen;
  }
  if(event.target.name==='log_filter'){logFilter=event.target.value;logLimit=40;draw();root.querySelector?.('select[name="log_filter"]')?.focus?.();return;}
  if(event.target.name==='weight_unit'&&event.target.closest('[data-form="setup"]')){const form=event.target.closest('form');if([...form.querySelectorAll('[data-setup-profile] input')].some(input=>input.value)&&!confirm(i18nOf(data).t('shell.setup.changeUnits'))){event.target.value=event.target.value==='kg'?'lb':'kg';return;}form.querySelector('[data-setup-profile]').innerHTML=setupUI.setupProfileFields(event.target.value,i18nOf(data));}

  if(event.target.name==='feeling_date'){
    const date=event.target.value;
    if(!planner.validDate(date)||date>planner.localDate(Date.now(),data.settings.timezone)){event.target.value=feelingDate??planner.localDate(Date.now(),data.settings.timezone);message(i18nOf(data).t('logbook.message.pastDay'));return;}
    feelingDate=date;draw();
  }
});
document.addEventListener('keydown',event=>{if(event.key!=='Escape')return;const picker=event.target.closest?.('.month-picker');const title=picker&&pickerTitle(picker.dataset.pickerFor);if(!title)return;event.preventDefault();closeMonthPicker(title);});
window.addEventListener('hashchange',()=>{settingsFromMenu=settingsMenuHash===location.hash;settingsMenuHash=null;if(session.status!=='ready')return;document.querySelector('#day-view')?.close();document.querySelector('#recap-picker-dialog')?.close();editor=null;planHash=null;logLimit=40;focusLogs=logsUI.canonicalLogHash(location.hash).startsWith('#all-entries/');logsMonth=null;if(data){if(switchSettingsTab())return;draw();if(tab==='home'&&!viewer.followed)void dueWatch.sync();}});
// The browser keeps its own install banner (no preventDefault); Settings offers the same prompt.
window.addEventListener('beforeinstallprompt',event=>{installPrompt=event;refreshInstall();});
window.addEventListener('appinstalled',()=>{installPrompt=null;installDone=true;refreshInstall();});
window.addEventListener('resize',scheduleGraphResize);
window.addEventListener('orientationchange',scheduleGraphResize);
window.addEventListener('offline',()=>{if(viewer.followed)viewer.suspend();else session.offline();});
window.addEventListener('online',()=>void wakeSession());
document.addEventListener('visibilitychange',()=>{
  const hidden=document.visibilityState==='hidden';
  viewer.hidden(hidden);
  if(!hidden)void wakeSession(true);
},true);
window.addEventListener('focus',()=>{if(viewer.followed)viewer.recheck(true);});
window.addEventListener('pagehide',()=>{clearKeySecret(data?.api_keys);root.querySelector('.key-secret')?.replaceChildren();viewer.suspend();});
const reportActivity=sessionUI.createActivityReporter({fetch:(...args)=>fetch(...args),
  ready:()=>!deletionComplete&&!!data&&session.status==='ready',visible:()=>document.visibilityState!=='hidden'});
for(const type of ['pointerdown','keydown','input','scroll','visibilitychange'])document.addEventListener(type,event=>{if(event?.isTrusted)void reportActivity();},{capture:true,passive:true});
window.addEventListener('focus',event=>{if(event?.isTrusted)void reportActivity();});
window.addEventListener('pageshow',event=>{if(event.persisted){if(viewer.followed)viewer.suspend();else location.reload();}});
for(const type of ['click','submit','input','change'])document.addEventListener(type,event=>{
  if(session.status==='consent-required')return;
  if(viewer.followed&&!viewer.interactive&&!event.target.closest('[data-view-self], [data-view-retry]')){event.preventDefault();event.stopImmediatePropagation();}
},true);
for (const type of ['click','submit','input','change']) document.addEventListener(type,event=>{
  if(viewer.followed&&session.status!=='ready'&&event.target.closest('[data-view-self], [data-view-retry]')){event.preventDefault();event.stopImmediatePropagation();location.assign('/');return;}
  sessionUI.guardSessionEvent(event,session.status,()=>{
    if(session.status==='offline'&&!consentShown)void wakeSession();
    else location.assign('/');
  });
},true);
if (typeof navigator !== 'undefined' && navigator.onLine === false) session.offline();
// 104b: if the loading screen from index.html is still up about 8 s after the page
// started, show the load error with Reload instead (styles.css stops animating then).
// The first draw still replaces it if the data arrives later.
setTimeout(()=>{if(!data&&!deletionComplete&&!consentShown&&root.querySelector?.('.boot'))root.innerHTML=shell(sessionUI.renderLoadError(i18nOf(data,viewerSay).t('shell.session.slowStart'),i18nOf(data,viewerSay)),'home',{i18n:i18nOf(data,viewerSay)});},Math.max(0,8000-(Number.isFinite(monotonic())?monotonic():0)));
load().catch(error=>{
  if(error.stale)return;
  if(viewer.followed){viewer.unavailable(error);return;}
  if(session.status!=='ready'){sessionState();return;}
  root.innerHTML=shell(sessionUI.renderLoadError(sessionUI.errorText(error,i18nOf(data,viewerSay)),i18nOf(data,viewerSay)),'home',{i18n:i18nOf(data,viewerSay)});
});
