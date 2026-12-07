import { medicationUnit, customDoseUnit } from '../public/lib/catalog.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { formatChartTooltip, keepAmountUnits } from '../public/lib/chart.js';
import * as recapUI from '../public/lib/recap-ui.js';
import * as dayView from '../public/lib/day-view.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as coachUI from '../public/lib/coach-ui.js';
import * as coachContext from '../public/lib/coach-context.js';
import * as coachView from '../public/lib/coach-view.js';
import * as viewMode from '../public/lib/view-mode.js';
import * as coachNotes from '../public/lib/coach-notes.js';
import * as coachHistory from '../public/lib/coach-history.js';
import * as remindersUI from '../public/lib/reminders-ui.js';
import { bindAccountEmail } from '../public/lib/account-email-ui.js';
import { bindKeys, keyUIState, clearKeySecret } from '../public/lib/api-keys-ui.js';
import { renderConsent,bindConsent } from '../public/lib/consent.js';
import { bindAmounts } from '../public/lib/amount-field.js';
import { i18nOf, viewerTranslator } from '../public/lib/i18n/labels.js';
import { browserLanguages, rememberLanguage } from '../public/lib/language.js';

// Existing VM tests strip import declarations. Supply the real new module and
// empty actor-scoped read responses without changing their health/API fakes.
export function installCoachHarness(context) {
  context.clearInterval??=()=>{};
  Object.assign(context,dueUI,{formatChartTooltip,keepAmountUnits,medicationUnit,customDoseUnit,updateDoseLabels});
  context.coachUI=coachUI;context.recapUI=recapUI;
  // 410a: the shared day view (public/lib/day-view.js).
  context.dayView=dayView;
  // Pass each VM's clock/timers into the real lifecycle module. No real timer
  // or browser API is hidden in this import-stripping test adapter.
  context.coachContext={...coachContext,createViewContext:options=>coachContext.createViewContext({timer:context.setTimeout??setTimeout,cancel:context.clearTimeout??clearTimeout,...options})};
  context.coachView=coachView;context.viewMode=viewMode;
  context.coachHistory=coachHistory;context.coachNotes=coachNotes;
  context.bindAccountEmail=bindAccountEmail;
  Object.assign(context,{bindKeys,keyUIState,clearKeySecret});
  Object.assign(context,{renderConsent,bindConsent,bindAmounts});
  // i18n-4-1: app.js's translator (the data's, English without one).
  context.i18nOf=i18nOf;
  // i18n-4-3: the viewer's language (the saved one, this device's, the browser's, then English).
  Object.assign(context,{viewerTranslator,browserLanguages,rememberLanguage});
  context.remindersUI={...remindersUI,readPushDevice:state=>remindersUI.readPushDevice(state,context),clearLocalPush:()=>remindersUI.clearLocalPush(context)};
  const fetch=context.fetch;
  context.fetch=(path,options)=>{
    if(path==='/api/coaches')return Promise.resolve(Response.json({invites:[],links:[],last_shared_name:''}));
    if(path==='/api/coach-inbox')return Promise.resolve(Response.json({invitations:[]}));
    if(path==='/api/following')return Promise.resolve(Response.json({following:[]}));
    if(path==='/api/coach-changes?limit=10')return Promise.resolve(Response.json({events:[],next_cursor:null}));
    if(path==='/api/reminders')return Promise.resolve(Response.json({preferences:{},plans:[],devices:[],email_capped:false}));
    if(path==='/api/account-email')return Promise.resolve(Response.json({email:'alex@example.test',backup_email:null,pending:[],backup_login:false,cooldown_until:0}));
    if(path==='/api/access-grants')return Promise.resolve(Response.json({keys:[],people:[],access_changes:[],usage:{available:false}}));
    return fetch(path,options);
  };
  const root=context.document.querySelector('#app');
  root.querySelectorAll??=()=>[];root.querySelector??=()=>null;
  const dialogs=context.document.querySelector('#dialog-root');
  if(dialogs)dialogs.querySelector??=()=>null;
}
