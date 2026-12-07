import test from 'node:test';
import { renderWellness,loadWellness } from '../public/lib/wellness.js';
import { hasAppMeasurements } from '../public/lib/metric-ui.js';
test('C7: closing an ordinary selector preserves unrelated draft DOM',async()=>{
  const h=harness({hash:'#settings'});await settled();h.root.innerHTML+='<input name="untouched-draft" value="Unsubmitted">';
  const html=h.root.innerHTML;h.run('dirty=true;openModeSelector()');h.dialogRoot.dialog.close();
  assert.equal(h.root.innerHTML,html);assert.equal(h.run('dirty'),true);
});
test('C7: closing the selector clears its receipt from underlying Settings and reopening cannot restore it',async()=>{
  const h=harness({invitations:invitationRows().slice(0,1),hash:'#settings'});await settled();h.run('openModeSelector()');
  await h.run("selectorInvitation('accept','invite-one')");
  assert.match(h.root.innerHTML,/Invitation accepted:/);assert.match(h.dialogRoot.dialog.innerHTML,/Open coach mode/);
  h.root.innerHTML+='<input name="untouched-draft" value="Unsubmitted">';h.run('dirty=true');
  h.dialogRoot.dialog.close();
  assert.ok(h.root.innerHTML.includes('value="Unsubmitted"'));assert.equal(h.run('dirty'),true);
  assert.doesNotMatch(h.root.innerHTML,/Invitation accepted:|Open coach mode|incoming-invitations/);
  assert.equal(h.run('data.coaching.accepted'),null);h.run('openModeSelector()');
  assert.doesNotMatch(h.dialogRoot.dialog.innerHTML,/Invitation accepted:|Open coach mode|incoming-invitations/);
});
test('C7: a page change clears accept and decline receipts; returning shows only the dedicated empty state',async()=>{
  for(const action of ['accept','decline']){
    const h=harness({invitations:invitationRows().slice(0,1),hash:'#invitations'});await settled();
    await h.run("selectorInvitation('"+action+"','invite-one')");assert.match(h.root.innerHTML,/Invitation accepted:|Invitation declined\./);
    h.location.hash='#settings';h.windows.hashchange();assert.doesNotMatch(h.root.innerHTML,/Invitation accepted:|Invitation declined\.|Open coach mode|incoming-invitations/);
    h.location.hash='#invitations';h.windows.hashchange();
    assert.match(h.root.innerHTML,/No pending invitations\./);assert.doesNotMatch(h.root.innerHTML,/Invitation accepted:|Invitation declined\.|Open coach mode|Reload invitations/);
  }
  const h=harness({empty:true,invitations:invitationRows().slice(0,1),hash:'#invitations'});await settled();
  h.following.splice(0);h.run('following=[];data.coaching.following=[]');
  await h.run("selectorInvitation('decline','invite-one')");assert.match(h.root.innerHTML,/Invitation declined\./);
  h.location.hash='#settings';h.windows.hashchange();assert.equal(h.run('tab'),'setup');assert.equal(h.run('data.coaching.notice'),'');
  h.location.hash='#invitations';h.windows.hashchange();assert.match(h.root.innerHTML,/No pending invitations\./);assert.doesNotMatch(h.root.innerHTML,/Invitation declined\./);
});
test('C7: page changes expire the receipt while the selector is open without touching pending invitations',async()=>{
  const h=harness({invitations:invitationRows(),hash:'#doses'});await settled();h.run('openModeSelector()');
  await h.run("selectorInvitation('accept','invite-one')");
  assert.match(h.dialogRoot.dialog.innerHTML,/Invitation accepted:/);
  h.location.hash='#settings';h.windows.hashchange();
  assert.doesNotMatch(h.dialogRoot.dialog.innerHTML,/Invitation accepted:|Open coach mode/);
  assert.match(h.dialogRoot.dialog.innerHTML,/Pending invitations \(1\)/);assert.match(h.root.innerHTML,/Invitation \(1\)/);
});
const invitationRows=()=>[{id:'invite-one',shared_name:'New person',version:4,expires_at:Date.parse('2031-01-01'),can_plan:false},{id:'invite-two',shared_name:'Second person',version:2,expires_at:Date.parse('2031-01-01'),can_plan:true}];
test('round 2: selector acceptance stays in place and count persists until every invitation is resolved',async()=>{
  const h=harness({invitations:invitationRows()});await settled();
  assert.match(h.root.innerHTML,/Invitation \(2\)/);assert.doesNotMatch(h.dialogRoot.innerHTML,/mode-selector/);
  h.run('openModeSelector()');const dialog=h.dialogRoot.dialog;
  await h.run("selectorInvitation('accept','invite-one')");
  assert.equal(h.run('viewer.selected'),'self');assert.equal(dialog.open,true);assert.equal(h.dialogRoot.dialog,dialog);
  assert.match(dialog.innerHTML,/Invitation accepted/);assert.match(dialog.innerHTML,/Open coach mode/);assert.match(dialog.innerHTML,/N6T2/);
  assert.match(h.root.innerHTML,/Invitation \(1\)/);
  await h.run("selectorInvitation('decline','invite-two')");assert.doesNotMatch(h.root.innerHTML,/class="mode-invitation"/);
  const writes=h.calls.filter(c=>c.options.method==='POST');assert.equal(writes.length,2);
  assert.deepEqual(writes.map(c=>JSON.parse(c.options.body)),[{version:4},{version:2}]);
  assert.ok(writes.every(c=>c.options.headers['X-Peakfade-Context']==='self'));
});
test('round 2: invitation over coach data uses discard guard and fresh terms before a self-context write',async()=>{
  const h=harness({invitations:invitationRows()});await settled();await ready(h);h.run("openModeSelector();dirty=true");
  const cancelled=h.run("selectorInvitation('accept','invite-one')");
  h.parent.children.find(n=>n.innerHTML.includes('view-switch-dialog')).querySelector('dialog').querySelector('[data-view-cancel]').onclick();await cancelled;
  assert.equal(h.run('viewer.selected'),A);assert.equal(h.calls.filter(c=>c.options.method==='POST').length,0);
  h.run('dirty=false');h.invitations[0].version=5;
  await h.run("selectorInvitation('accept','invite-one')");
  assert.equal(h.run('viewer.selected'),'self');assert.match(h.dialogRoot.dialog.innerHTML,/Review the latest name and permission/);
  assert.equal(h.calls.filter(c=>c.options.method==='POST').length,0);
  await h.run("selectorInvitation('accept','invite-one')");
  assert.equal(h.run('viewer.selected'),'self');assert.match(h.dialogRoot.dialog.innerHTML,/Open coach mode/);
  assert.equal(JSON.parse(h.calls.find(c=>c.options.method==='POST').options.body).version,5);
});
test('round 2: acceptance failures remain visible without a receipt and busy coach writes prevent invitation switching',async()=>{
  const h=harness({invitations:invitationRows(),invitationError:{status:409,message:'Changed'}});await settled();h.run('openModeSelector()');
  await h.run("selectorInvitation('accept','invite-one')");
  assert.match(h.dialogRoot.dialog.innerHTML,/Review the latest name and permission/);assert.doesNotMatch(h.dialogRoot.dialog.innerHTML,/Open coach mode/);assert.match(h.root.innerHTML,/Invitation \(2\)/);
  await ready(h,B);const save=h.run("api('sites','POST',{name:'Synthetic'})"),request=h.pending.at(-1),before=h.calls.length;
  await h.run("selectorInvitation('accept','invite-one')");assert.equal(h.run('viewer.selected'),B);assert.equal(h.calls.length,before);
  request.resolve(Response.json({view_context:meta(B)}));await save;
});
test('round 2: Open coach mode is an explicit button using the existing discard and clear-before-load path',async()=>{
  const h=harness({invitations:invitationRows(),hash:'#invitations'});await settled();await h.run("selectorInvitation('accept','invite-one')");
  const target='coach:33333333-3333-4333-8333-333333333333';assert.equal(h.run('viewer.selected'),'self');assert.match(h.root.innerHTML,/Invitation accepted[\s\S]*Open coach mode/);
  h.run("dirty=true;globalThis.receiptButton={dataset:{viewSelect:'"+target+"'},hasAttribute(){return false;}}");
  const click=()=>h.run("pageClick({preventDefault(){},target:{closest:s=>s.includes('data-view-select')?receiptButton:null}})");
  const cancelled=click();h.parent.children.find(n=>n.innerHTML.includes('view-switch-dialog')).querySelector('dialog').querySelector('[data-view-cancel]').onclick();await cancelled;assert.equal(h.run('viewer.selected'),'self');
  h.run('dirty=false');const opened=click();assert.equal(h.run('data'),null);assert.match(h.root.innerHTML,/Loading selected data/);h.complete(target,{shared_name:'New person',picker_code:'N6T2'});await opened;
  assert.equal(h.run('viewer.selected'),target);assert.match(h.root.innerHTML,/Coach mode · New person · N6T2/);
});
import * as recapUI from '../public/lib/recap-ui.js';
import * as dayView from '../public/lib/day-view.js';

test('real login landing opens once on own Overview without fetching a person, while invitation links win',async()=>{
  const values=new Map(),storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const h=harness({empty:true,storage,hash:''});await settled();
  assert.equal(h.run('viewer.selected'),'self');assert.equal(h.location.hash,'#home');
  assert.match(h.root.innerHTML,/Choose a person in the bar above/);assert.equal(h.dialogRoot.dialog.open,true);
  assert.equal(h.modeTrigger['aria-expanded'],'true');assert.equal(h.pending.length,0);
  assert.ok(h.calls.every(c=>c.options.headers['X-Peakfade-Context']==='self'));
  h.dialogRoot.dialog.close();assert.equal(h.modeTrigger['aria-expanded'],'false');assert.ok(h.modeTrigger.focused);
  const reload=harness({empty:true,storage,hash:''});await settled();assert.doesNotMatch(reload.dialogRoot.innerHTML,/mode-selector/);
  const invite=harness({empty:true,storage:{getItem(){},setItem(){}},hash:'#invitations'});await settled();
  assert.equal(invite.location.hash,'#invitations');assert.doesNotMatch(invite.dialogRoot.innerHTML,/mode-selector/);assert.equal(invite.run('viewer.selected'),'self');
});
test('selector Manage link uses the guarded switch before own Coaching and keeps the existing discard/write guards',async()=>{
  const h=harness();await settled();await ready(h);h.run('dirty=true');
  const cancelled=h.run("chooseMode('self','settings/coaching')");
  const prompt=h.parent.children.find(n=>n.innerHTML.includes('view-switch-dialog'));
  prompt.querySelector('dialog').querySelector('[data-view-cancel]').onclick();await cancelled;
  assert.equal(h.run('viewer.selected'),A);assert.notEqual(h.location.hash,'#settings/coaching');
  h.run('dirty=false');await h.run("chooseMode('self','settings/coaching')");
  assert.equal(h.run('viewer.selected'),'self');assert.equal(h.location.hash,'#settings/coaching');assert.match(h.root.innerHTML,/id="coaching"/);
  await ready(h,B);const saving=h.run("api('sites','POST',{name:'Synthetic'})");const request=h.pending.at(-1);
  assert.equal(h.run('viewer.busy'),true);await h.run("chooseMode('self')");assert.equal(h.run('viewer.selected'),B);
  request.resolve(Response.json({view_context:meta(B)}));await saving;
});

import { openMedicationDialog } from '../public/lib/medication-ui.js';
import { bindAmounts } from '../public/lib/amount-field.js';
import { referenceForm } from './reference-form-fixture.mjs';
import { bindReferenceAdd, referenceSource } from '../public/lib/reference-ui.js';
import { searchReference } from '../public/lib/reference.js';
import * as dueUI from '../public/lib/due-ui.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import * as render from '../public/lib/render.js';
import * as chart from '../public/lib/chart.js';
import * as planner from '../public/lib/planner.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as sourcesUI from '../public/lib/sources.js';
import * as setupUI from '../public/lib/setup.js';
import * as sessionUI from '../public/lib/session.js';
import * as coachUI from '../public/lib/coach-ui.js';
import * as remindersUI from '../public/lib/reminders-ui.js';
import { bindAccountEmail } from '../public/lib/account-email-ui.js';
import { bindKeys, keyUIState, clearKeySecret } from '../public/lib/api-keys-ui.js';
import * as coachContext from '../public/lib/coach-context.js';
import * as coachView from '../public/lib/coach-view.js';
import * as viewMode from '../public/lib/view-mode.js';
import * as coachHistory from '../public/lib/coach-history.js';
import * as entryTime from '../public/lib/entry-time.js';
import { BRAND } from '../public/lib/brand.js';
import { DAY } from '../public/lib/engine.js';
import { appetiteFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { i18nOf, viewerTranslator } from '../public/lib/i18n/labels.js';
// i18n-4-3: app.js's language choice (the saved one, this device's, the browser's, then English).
import { browserLanguages, rememberLanguage } from '../public/lib/language.js';
const A='coach:11111111-1111-4111-8111-111111111111',B='coach:22222222-2222-4222-8222-222222222222';
const meta=(id=A,extra={})=>({id,shared_name:id===A?'Alex':id===B?'Sam':'New person',coach_rename:null,picker_code:id===A?'K4P8':id===B?'R9M3':'N6T2',role:id===B?'planning':'watch',link_version:1,subject_revision:0,checked_at:FIXTURE_NOW,...extra});
const settled=()=>new Promise(resolve=>setImmediate(resolve));
function harness({empty=false,storage,hash='#doses',invitations=[],invitationError=null,medicationResponse}={}){
  const windows={},captures={},timers=new Map(),calls=[],themes=[],hints=[],pending=[];let clock=0,timerId=0;
  function element(){return {innerHTML:'',textContent:'',hidden:false,disabled:false,dataset:{},listeners:{},children:[],
    focus(){this.focused=true;},setAttribute(name,value){this[name]=value;},scrollIntoView(){this.scrolled=true;},
    addEventListener(name,fn){(this.listeners[name]??=[]).push(fn);},
    querySelector(selector){if(['dialog','#mode-selector','dialog[open]'].includes(selector)&&this.innerHTML.includes('<dialog')&&(selector!=='dialog[open]'||this.dialog?.open)){const d=this.dialog??=dialog();if(d.source!==this.innerHTML){d.innerHTML=this.innerHTML;d.source=this.innerHTML;}return d;}return null;},
    querySelectorAll(selector){return selector==='dialog[open]'&&this.dialog?.open?[this.dialog]:[];},
    append(child){this.children.push(child);child.parentNode=this;},insertBefore(child){this.append(child);},
    insertAdjacentHTML(where,html){this.innerHTML=html+this.innerHTML;},
    remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(c=>c!==this);},contains(node){return node===this.dialog;}};}
  function dialog(){const d=element(),buttons={};return Object.assign(d,{open:false,showModal(){this.open=true;},close(){this.open=false;for(const fn of this.listeners.close??[])fn();},querySelector(s){if(s==='[data-mode-search]'&&!this.innerHTML.includes('data-mode-search'))return null;return buttons[s]??=element();}});}
  const root=element(),dialogRoot=element(),message=element(),connection=element(),parent=element();parent.append(root);parent.append(dialogRoot);
  const modeTrigger=element();
  root.querySelector=s=>s==='.incoming-invitations'?(root.innerHTML.includes('class="incoming-invitations"')?{set outerHTML(html){root.innerHTML=root.innerHTML.replace(/<section class="incoming-invitations"[^>]*>[\s\S]*?<\/section>/,html);}}:null):s==='[data-mode-open]'?modeTrigger:s==='.main-body'||s==='.app-shell'?root:s==='h1'?{focus(){},scrollIntoView(){},textContent:root.innerHTML.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1]??''}:null;
  const nodes={'#app':root,'#dialog-root':dialogRoot,'#message':message,'#connection-state':connection};
  const document={title:'',visibilityState:'visible',documentElement:{dataset:{theme:'dark'}},
    querySelector:s=>nodes[s]??null,querySelectorAll:()=>[],createElement:element,addEventListener(k,v){(captures[k]??=[]).push(v);}};
  const location={hash,assign(value){this.assigned=value;},replace(value){this.assigned=value;},reload(){this.reloaded=true;}};
  const history={calls:[],replaceState(state,title,value){this.calls.push([state,value]);location.hash=value.includes('#')?'#'+value.split('#')[1]:'';}};
  const own=appetiteFixture();own.account_email='actor@example.test';own.auth_mode='own';own.settings.theme='dark';
  if(empty){for(const key of ['jabs','weights','check_ins','side_effects','vials','plans','feelings','daily_appetite'])own[key]=[];own.substances=own.substances.filter(s=>!s.custom);own.settings.setup_completed_at=null;}
  const following=[{...meta(A),id:A.slice(6),can_plan:0},{...meta(B),id:B.slice(6),can_plan:1}];
  const context=createContext({renderWellness,loadWellness,hasAppMeasurements,bindAmounts,...render,...chart,...dueUI,bindReferenceAdd,openMedicationDialog,planner,plannerUI,logsUI,logsController,recapUI,dayView,sourcesUI,setupUI,sessionUI,coachUI,remindersUI,bindAccountEmail,bindKeys,keyUIState,clearKeySecret,coachView,viewMode,coachHistory,entryTime,BRAND,DAY,i18nOf,viewerTranslator,browserLanguages,rememberLanguage,document,location,history,sessionStorage:storage,
    Date:class extends Date{static now(){return FIXTURE_NOW;}},performance:{now:()=>clock},navigator:{onLine:true},
    window:{PeakfadeTheme:{apply(value){themes.push(value);}},addEventListener(k,v){windows[k]=v;}},
    setTimeout(fn,delay){timers.set(++timerId,{fn,at:clock+delay});return timerId;},clearTimeout(id){timers.delete(id);},setInterval(fn,delay){timers.set(++timerId,{fn,at:clock+delay,repeat:true});return timerId;},clearInterval(id){timers.delete(id);},
    BroadcastChannel:class{constructor(){hints.push(this);}postMessage(value){this.sent??=[];this.sent.push(value);}},
    fetch(url,options){calls.push({url,options});
      if(url==='/api/medications'&&medicationResponse)return Promise.resolve(Response.json(medicationResponse(options,own)));
      if(url==='/api/account-email')return Promise.resolve(Response.json({email:own.account_email,backup_email:null,pending:[],cooldown_until:0,backup_login:false}));
      if(url==='/api/access-grants')return Promise.resolve(Response.json({keys:[],people:[],access_changes:[],usage:{available:false}}));
      if(url==='/api/coaches')return Promise.resolve(Response.json({invites:[],links:[],last_shared_name:''}));
      if(url==='/api/coach-inbox')return Promise.resolve(Response.json({invitations}));
      if(/^\/api\/coach-(accept|decline)\//.test(url)){
        if(invitationError)return Promise.resolve(Response.json({error:invitationError.message},{status:invitationError.status}));
        invitations.splice(invitations.findIndex(row=>url.endsWith('/'+row.id)),1);
        const link={id:'33333333-3333-4333-8333-333333333333',shared_name:'New person',picker_code:'N6T2',can_plan:false};
        if(url.includes('coach-accept'))following.push(link);
        return Promise.resolve(Response.json(url.includes('coach-accept')?link:{}));
      }
      if(url==='/api/following')return Promise.resolve(Response.json({following}));
      if(url==='/api/coach-changes?limit=10')return Promise.resolve(Response.json({events:[],next_cursor:null,...(options.headers['X-Peakfade-Context']==='self'?{}:{view_context:meta(options.headers['X-Peakfade-Context'])})}));
      if(options.headers['X-Peakfade-Context']==='self')return Promise.resolve(Response.json(own));
      return new Promise((resolve,reject)=>pending.push({url,options,resolve,reject}));
    }});
  context.coachContext={...coachContext,createViewContext:options=>coachContext.createViewContext({timer:context.setTimeout,cancel:context.clearTimeout,...options})};
  runInContext(readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,''),context);
  const run=source=>runInContext(source,context),select=id=>run(`viewer.select(${JSON.stringify(id)})`);
  const complete=(id,extra={})=>{const d=appetiteFixture();d.view_context=meta(id,extra);d.settings.theme='light';d.settings.setup_completed_at=null;d.jabs[0].notes=id===A?'A complete note':'B complete note';pending.at(-1).resolve(Response.json(d));};
  const hide=value=>{document.visibilityState=value?'hidden':'visible';for(const fn of captures.visibilitychange)fn();};
  const tick=async ms=>{clock+=ms;for(const [id,t] of [...timers])if(t.at<=clock&&timers.has(id)){timers.delete(id);t.fn();}await settled();};
  return {run,root,dialogRoot,message,parent,document,location,history,windows,themes,hints,pending,calls,select,complete,hide,tick,following,modeTrigger,invitations};
}
async function ready(h,id=A){const p=h.select(id);h.complete(id);await p;h.location.hash='#doses';h.run('draw()');}
test('lists-1: both coach roles follow the month link in their own context without a write or date in the URL',async()=>{
  for(const [id,role] of [[A,'watch'],[B,'planning']]){
    const h=harness();await ready(h,id);const writes=h.calls.filter(c=>c.options.method!=='GET').length;
    h.run("var monthLink={dataset:{seeLogs:'2030-02-28'}}");
    await h.run("pageClick({preventDefault(){},target:{closest:s=>s==='[data-see-logs]'?monthLink:null}})");
    h.run('draw()');assert.equal(h.location.hash,'#all-entries');assert.equal(h.run('selectedLogDate'),'2030-02-28');
    assert.match(h.root.innerHTML,/data-shown-month="2030-02"/);assert.equal(h.run('data.view_context.role'),role);
    assert.equal(h.calls.filter(c=>c.options.method!=='GET').length,writes);
  }
});
test('lists-1: Settings effects deep link opens and focuses its summary; coach roles reach the same read-only disclosure',async()=>{
  const h=harness();await settled();let focus=0,scroll=0;
  const query=h.document.querySelector;h.document.querySelector=s=>s==='#custom-effects'?{scrollIntoView(){scroll++;},querySelector:()=>({focus(){focus++;}})}:query(s);
  h.location.hash='#settings/effects';h.run('draw()');
  assert.match(h.root.innerHTML,/<details id="custom-effects" open>/);assert.equal(focus,1);assert.equal(scroll,1);
  await ready(h);h.location.hash='#settings/effects';h.run('draw()');
  assert.match(h.root.innerHTML,/id="custom-effects"|<h1>Settings/);assert.doesNotMatch(h.root.innerHTML,/Manage custom effects|data-form=/);
});
test('real app commits identity and health together, ignores late requests/errors, preserves actor theme and blocks deep-link edits',async()=>{
  const h=harness();await settled();assert.match(h.root.innerHTML,/data-mode-open/);assert.deepEqual(h.themes,['dark']);
  const a=h.select(A),ar=h.pending.at(-1);assert.match(h.root.innerHTML,/Loading selected data/);assert.doesNotMatch(h.root.innerHTML,/Alex|actor@example|mg/);
  const b=h.select(B),br=h.pending.at(-1);h.complete(B);await b;h.location.hash='#doses';h.run('draw()');
  assert.match(h.root.innerHTML,/aria-label="Coach mode · Sam · R9M3"/);assert.match(h.root.innerHTML,/B complete note/);assert.doesNotMatch(h.root.innerHTML,/data-edit=|data-delete=/);
  ar.resolve(Response.json({view_context:meta(A),jabs:[{notes:'late Alex'}]}));await a;assert.doesNotMatch(h.root.innerHTML,/late Alex/);assert.equal(ar.options.signal.aborted,true);
  assert.deepEqual(h.themes,['dark']);assert.match(h.document.title,/Sam · R9M3/);assert.doesNotMatch(h.root.innerHTML,/Set up Peakfade/);
  for(const hash of ['#settings/sites','#support','#invitations','#plan/new']){h.location.hash=hash;h.run('draw()');assert.doesNotMatch(h.root.innerHTML,/data-form=|id="plan-form"|name="message"|data-delete-data/);assert.match(h.root.innerHTML,/Coach mode · Sam/);}
  const late=h.select(A),old=h.pending.at(-1);await h.select('self');const self=h.root.innerHTML;old.reject(new TypeError('late network'));await late;assert.equal(h.root.innerHTML,self);assert.equal(h.run('session.status'),'ready');assert.doesNotMatch(h.document.title,/K4P8|R9M3/);
  assert.ok(h.history.calls.every(([state,url])=>state===null&&!/coach:|Alex|Sam|K4P8|R9M3/.test(url)));
});
for(const minutes of [2,10])test(`real visibility cover preserves the exact DOM and edit for ${minutes} minutes until a fresh unchanged check`,async()=>{
  const h=harness();await settled();await ready(h);h.run("dirty=true;message('Private detail message')");const html=h.root.innerHTML;
  h.hide(true);assert.equal(h.root.hidden,true);assert.equal(h.dialogRoot.hidden,true);assert.equal(h.message.hidden,true);assert.equal(h.message.textContent,'');assert.equal(h.document.title,'Peakfade');assert.equal(h.run('dirty'),true);
  const cover=h.parent.children.find(n=>n.id==='coach-cover');assert.ok(cover);assert.doesNotMatch(cover.innerHTML,/Alex|K4P8|complete note/);
  assert.equal(cover.querySelector('dialog').open,true);let cancelled=false;cover.querySelector('dialog').listeners.cancel[0]({preventDefault(){cancelled=true;}});assert.equal(cancelled,true);assert.equal(h.root.hidden,true);
  assert.match(cover.innerHTML,/Shared view covered/);await h.tick(minutes*60000);assert.equal(h.root.innerHTML,html);assert.equal(h.run('dirty'),true);assert.equal(h.root.hidden,true);
  h.hide(false);assert.equal(h.root.hidden,true);assert.match(cover.querySelector('dialog').innerHTML,/Checking access…/);assert.doesNotMatch(cover.querySelector('dialog').innerHTML,/Connect to check access/);assert.equal(h.pending.at(-1).url,'/api/coach-context');h.pending.at(-1).resolve(Response.json({view_context:meta()}));await settled();
  assert.equal(h.root.hidden,false);assert.equal(cover.querySelector('dialog').open,false);assert.equal(h.root.innerHTML,html);assert.equal(h.run('dirty'),true);assert.match(h.document.title,/Alex · K4P8/);
  h.hide(true);h.hide(false);h.pending.at(-1).resolve(Response.json({view_context:meta(A,{subject_revision:1})}));await settled();assert.equal(h.run('data'),null);assert.equal(h.run('dirty'),false);assert.match(h.root.innerHTML,/Connect to check access/);assert.doesNotMatch(h.root.innerHTML,/complete note|Alex|K4P8/);
});
test('real confirmation cancels without replacing the view; confirmation clears it and does not migrate an edit',async()=>{
  const h=harness();await settled();await ready(h);h.run('dirty=true');const html=h.root.innerHTML;
  let switching=h.select(B),host=h.parent.children.find(n=>n.innerHTML.includes('view-switch-dialog'));
  assert.match(host.innerHTML,/Alex · K4P8 · Watch only/);assert.match(host.innerHTML,/Sam · R9M3 · Planning coach/);host.querySelector('dialog').querySelector('[data-view-cancel]').onclick();assert.equal(await switching,false);assert.equal(h.root.innerHTML,html);assert.equal(h.run('dirty'),true);
  switching=h.select(B);host=h.parent.children.find(n=>n.innerHTML.includes('view-switch-dialog'));host.querySelector('dialog').querySelector('[data-view-confirm]').onclick();await settled();assert.equal(h.run('data===null'),true);assert.equal(h.run('dirty'),false);assert.match(h.root.innerHTML,/Loading selected data/);h.complete(B);await switching;assert.match(h.document.title,/Sam · R9M3/);
});
test('covered modal recovery keeps an existing dialog hidden and does not expose identity in its discard prompt',async()=>{
  const h=harness();await settled();await ready(h);h.dialogRoot.innerHTML='<dialog>Existing private detail</dialog>';const old=h.dialogRoot.querySelector('dialog');old.showModal();h.run('dirty=true');h.hide(true);
  assert.equal(old.hidden,true);const cover=h.parent.children.find(n=>n.id==='coach-cover');assert.equal(cover.querySelector('dialog').open,true);
  const switching=h.select('self'),prompt=h.parent.children.find(n=>n.innerHTML.includes('view-switch-dialog'));
  assert.match(prompt.innerHTML,/the covered shared view/);assert.doesNotMatch(prompt.innerHTML,/Alex|K4P8/);prompt.querySelector('dialog').querySelector('[data-view-confirm]').onclick();await switching;
  assert.equal(old.open,false);assert.equal(cover.querySelector('dialog').open,false);assert.equal(h.run('viewer.selected'),'self');assert.equal(h.run('dirty'),false);assert.doesNotMatch(h.root.innerHTML,/Viewing Alex/);
});
test('real offline, pagehide, bfcache, expired lease and data-free invalidation clear followed views; self offline retains them',async()=>{
  for(const action of ['offline','pagehide','pageshow','lease','broadcast']){
    const h=harness();await settled();await ready(h);h.run('dirty=true');
    if(action==='lease')await h.tick(30000);else if(action==='broadcast')h.hints[0].onmessage({data:{kind:'relationships'}});else h.windows[action]({persisted:true});
    assert.equal(h.run('data'),null,action);assert.equal(h.run('dirty'),false,action);assert.match(h.root.innerHTML,/Connect to check access/,action);assert.doesNotMatch(h.root.innerHTML,/A complete note|K4P8/);
  }
  const h=harness();await settled();const html=h.root.innerHTML;h.run('dirty=true');h.windows.offline();assert.equal(h.root.innerHTML,html);assert.equal(h.run('dirty'),true);assert.equal(h.run('viewer.selected'),'self');
});
test('real removal of the last following link starts a cleared self load and late chart timers cannot restore old content',async()=>{
  const h=harness();await settled();await ready(h);const old=h.run('dataGeneration');await h.select('self');
  h.following.splice(0);h.run('data.coaching.following=[];following=[{id:"old"}];data.coaching.busy=false');
  // The actual Settings binding owns the last-link transition; drive its redraw.
  h.run('coachUI={...coachUI,bindCoaches:(root,value)=>{globalThis.coachOptions=value;}};bindCoachView();coachOptions.redraw()');
  assert.equal(h.run('data'),null);assert.match(h.root.innerHTML,/Loading selected data/);await settled();assert.equal(h.run('viewer.selected'),'self');assert.ok(h.run('dataGeneration')>old);
  await h.tick(60000);assert.doesNotMatch(h.root.innerHTML,/Viewing Alex|K4P8|A complete note/);
});
test('an actual unsaved planning dialog survives a hidden cover unchanged and is cleared on downgrade',async()=>{
  const h=harness();await settled();await ready(h,B);h.location.hash='#plan';
  h.run('editor={id:data.plans[0].id,replace:false};draw();dirty=true');
  const editor=h.run('editor'),html=h.dialogRoot.innerHTML,dialog=h.dialogRoot.querySelector('dialog');
  assert.match(html,/id="plan-form"/);assert.match(html,/Saving for Sam · R9M3 · Planning coach/);assert.equal(dialog.open,true);
  h.hide(true);assert.equal(dialog.hidden,true);await h.tick(600000);
  assert.equal(h.run('editor'),editor);assert.equal(h.dialogRoot.innerHTML,html);assert.equal(h.run('dirty'),true);
  h.hide(false);h.pending.at(-1).resolve(Response.json({view_context:meta(B)}));await settled();
  assert.equal(h.run('editor'),editor);assert.equal(h.dialogRoot.innerHTML,html);assert.equal(dialog.hidden,false);assert.equal(h.run('dirty'),true);
  h.hide(true);h.hide(false);h.pending.at(-1).resolve(Response.json({view_context:meta(B,{role:'watch',link_version:2})}));await settled();
  assert.equal(h.run('editor'),null);assert.equal(h.run('dirty'),false);assert.equal(h.dialogRoot.innerHTML,'');assert.equal(h.run('data'),null);
});

test('real app Recap arrows, picker, current shortcut and context clearing are view-only in all roles',async()=>{
  for(const id of ['self',A,B]){
    const h=harness();await settled();if(id!=='self')await ready(h,id);
    const original=h.root.querySelector,focus=[];
    h.root.querySelector=s=>{
      if(s==='#recap-period-title')return {textContent:(h.root.innerHTML.match(/id="recap-period-title"[\s\S]*?data-recap-picker[^>]*>([^<]+)/)?.[1]??'')+'▾'};
      if(s.startsWith('[data-recap-'))return {focus:()=>focus.push(s)};
      return original(s);
    };
    h.location.hash='#recap';h.run('draw()');
    h.run("data.weights.push({id:'recap-earliest',date_only:1,entry_date:'2029-01-03',occurred_at:'2029-01-03T12:00Z',kg:70})");
    const click=async(dataset,disabled=false)=>{
      const attrs=Object.keys(dataset).map(k=>'data-'+k.replace(/[A-Z]/g,l=>'-'+l.toLowerCase()));
      h.run('globalThis.recapButton={dataset:'+JSON.stringify(dataset)+',disabled:'+disabled+',hasAttribute:n=>'+JSON.stringify(attrs)+'.includes(n)}');
      await h.run("pageClick({target:{closest:s=>s==='button'?recapButton:null}})");
    };
    const before=h.calls.length;
    assert.match(h.root.innerHTML,/Last 7 days/);assert.doesNotMatch(h.root.innerHTML,/Not reached yet/);
    await click({recapStep:'-1'});assert.equal(h.run('recapAnchor'),'2030-03-04');assert.equal(h.message.textContent,'Previous week');
    assert.ok(focus.at(-1).includes('data-recap-step'));
    await click({recapPeriod:'month'});assert.equal(h.run('recapPeriod'),'month');assert.equal(h.run('recapAnchor'),'2030-03-01');
    await click({recapStep:'-1'});assert.equal(h.run('recapAnchor'),'2030-02-01');assert.equal(h.message.textContent,'Previous month');
    await click({recapCurrent:''});assert.equal(h.run('recapAnchor'),'');assert.equal(h.message.textContent,'Last 4 weeks');
    await click({recapStep:'1'});assert.equal(h.run('recapAnchor'),'','model rejects forged forward step at current limit');
    await click({recapStep:'-1'},true);assert.equal(h.run('recapAnchor'),'','disabled control cannot navigate');
    h.run('recapUI={...recapUI,openRecapPicker:options=>{globalThis.openedPicker=options;}}');
    await click({recapPicker:''});assert.equal(h.run('openedPicker.period'),'month');
    h.run("openedPicker.onSelect('2030-03-01')");assert.equal(h.run('recapAnchor'),'2030-03-01');
    assert.match(h.root.innerHTML,/Back to last 4 weeks/);assert.match(h.root.innerHTML,/This month/);
    await click({recapCurrent:''});assert.equal(h.message.textContent,'Last 4 weeks');
    await click({recapPicker:''});
    h.run("openedPicker.onSelect('2029-01-01')");assert.equal(h.run('recapAnchor'),'2029-01-01');
    assert.ok(focus.at(-1).includes('data-recap-picker'));
    await click({recapStep:'-1'});assert.equal(h.run('recapAnchor'),'2029-01-01','earliest limit');
    assert.equal(h.calls.length,before,'navigation and picker make no API calls');
    if(id!=='self'){
      assert.match(h.run('openedPicker.identity'),/Viewing/);
      await h.select('self');assert.equal(h.run('recapAnchor'),'');assert.equal(h.run('recapPeriod'),'week');
      assert.equal(h.run('openedPicker.current()'),false);
      h.run("openedPicker.onSelect('2029-01-01')");assert.equal(h.run('recapAnchor'),'');
    }
  }
});

test('real coach app accepts Plans disclosure but rejects forged owner effect controls in both roles',async()=>{
  for(const id of [A,B]){
    const h=harness();await settled();await ready(h,id);const before=h.calls.length;
    h.run("var mergeButton={focus(){},scrollIntoView(){},dataset:{plansAll:'5'},expanded:'false',hasAttribute:n=>n==='data-plans-all',getAttribute(){return this.expanded;},setAttribute(n,v){this.expanded=v;}}");
    await h.run("pageClick({target:{closest:s=>s==='button'?mergeButton:null}})");
    assert.equal(h.run('mergeButton.expanded'),'true');assert.equal(h.run('mergeButton.textContent'),'Show fewer');
    await h.run("pageClick({target:{closest:s=>s==='button'?mergeButton:null}})");assert.equal(h.run('mergeButton.expanded'),'false');
    for(const key of ['effectRename','effectStatus','effectAddSave','logNew']){
      h.run(`mergeButton={dataset:{${key}:'effect'},hasAttribute:()=>false}`);
      await h.run("pageClick({target:{closest:s=>s==='button'?mergeButton:null}})");
    }
    assert.equal(h.calls.length,before,'disclosure and denied controls make no API requests');
  }
});

test('real app accepts end-list toggles for owner and both coach roles without requests',async()=>{
  for(const id of ['self',A,B]){
    const h=harness();await settled();if(id!=='self')await ready(h,id);const before=h.calls.length;
    h.run("var listRest={hidden:true},listFocus=[],listButton={dataset:{listToggle:'7'},expanded:'false',hasAttribute:n=>n==='data-list-toggle',getAttribute(n){return n==='aria-controls'?'jab-entries-more':this.expanded;},setAttribute(n,v){this.expanded=v;},focus(o){listFocus.push('focus');},scrollIntoView(o){listFocus.push('scroll');}};root.querySelector=s=>s==='#jab-entries-more'?listRest:null;");
    await h.run("pageClick({target:{closest:s=>s==='button'?listButton:null},preventDefault(){}})");
    assert.equal(h.run('listRest.hidden'),false);assert.equal(h.run('listButton.textContent'),'Show fewer');
    await h.run("pageClick({target:{closest:s=>s==='button'?listButton:null},preventDefault(){}})");
    assert.equal(h.run('listRest.hidden'),true);assert.equal(h.run('listButton.textContent'),'Show all 7');
    assert.equal(h.run("listFocus.join(',')"),'focus,scroll,focus,scroll');assert.equal(h.calls.length,before);
  }
});



test('Log dose and Plan save a picked medicine into the still-open caller through the app click handler', async t => {
  const OriginalFormData = globalThis.FormData;
  t.after(() => { globalThis.FormData = OriginalFormData; });
  globalThis.FormData = class { constructor(form) { return new Map(form.entries()); } };
  for (const [hash, draft, query, id] of [
    ['#doses', {dose:'1.25', date:'2030-03-14', time:'10:05', notes:'Keep my note'}, 'cyp', 'testosterone-cypionate'],
    ['#plan/new', {dose:'', start_date:'2030-03-15', local_time:'09:15', interval_days:'6'}, 'hcg', 'hcg'],
  ]) {
    const entry = searchReference(query).find(row => row.id === id), savedId = 'custom-example';
    const writes = [];
    const h = harness({hash, medicationResponse(options, own) {
      if (options.method === 'POST') { writes.push(JSON.parse(options.body)); return {id:savedId}; }
      return {choices:[...own.choices, {...entry,id:savedId}], substances:[...own.substances, {...entry,id:savedId,custom:true}]};
    }});
    await settled();
    const fromDose = hash === '#doses';
    if (fromDose) h.dialogRoot.innerHTML = render.renderJabForm(h.run('data'), {now:FIXTURE_NOW});
    const parent = fromDose ? h.dialogRoot : h.root;
    const markup = parent.innerHTML;
    assert.match(markup, /data-add-medication/);
    const controls = Object.fromEntries(Object.entries(draft).map(([name,value]) => {
      assert.ok(markup.includes(`name="${name}"`), name);
      return [name, {value}];
    }));
    const changes = [];
    const select = {value:'', isConnected:true, focus(){}, dispatchEvent(event){ changes.push(event.type); }};
    const caller = {controls, querySelector:selector => selector === '[name="medication_id"]' ? select : null};
    const link = {dataset:{addMedication:''}, closest:selector => selector === 'form' ? caller : null};
    // A redraw of either existing DOM root destroys its entered values, even if
    // the replacement markup looks identical. Fail immediately on either setter.
    for (const root of [h.root, h.dialogRoot]) {
      const original = root.innerHTML;
      Object.defineProperty(root, 'innerHTML', {get:() => original, set(){ assert.fail('Caller was redrawn'); }});
    }
    let picker, attached = false;
    const previousQuery = h.dialogRoot.querySelector.bind(h.dialogRoot);
    h.dialogRoot.querySelector = selector => selector === '#medication-dialog'
      ? (attached ? picker.dialog : null) : previousQuery(selector);
    h.dialogRoot.insertAdjacentHTML = (position, html) => {
      assert.equal(position, 'beforeend');
      picker = referenceForm(html); attached = true;
      picker.dialog.remove = () => { attached = false; };
    };
    await parent.listeners.click[0]({preventDefault(){}, target:{closest:selector => selector === '[data-add-medication]' ? link : null}});
    assert.equal(picker.dialog.open, true);
    assert.deepEqual(picker.type('h'), []);
    assert.ok(picker.type(query).includes(id)); picker.pick(id);
    const {name, route, halfLife, tmax, F, dose_unit = 'mg'} = entry, shown = value => plannerUI.decimalText(value, plannerUI.decimalMark());
    assert.deepEqual(picker.values(), {name, route, dose_unit, halfLife:shown(halfLife), tmax:shown(tmax), F:shown(F)});
    assert.equal(picker.source.innerHTML, referenceSource(entry));
    assert.match(picker.status.textContent, /Reference values filled/);
    await picker.form.fire('submit', {preventDefault(){}, stopPropagation(){}});
    assert.deepEqual(writes, [{name, route, dose_unit, halfLife, tmax, F}]);
    assert.equal(attached, false); assert.equal(select.value, savedId);
    assert.deepEqual(changes, ['change','input']);
    for (const [key, value] of Object.entries(draft)) assert.equal(caller.controls[key].value, value);
  }
});

test('old Doses and Supplies bookmarks replace one history entry and retain the full suffix in all views', async () => {
  for (const viewer of ['self', A, B]) {
    const h = harness({hash:'#doses'});
    await settled();
    if (viewer !== 'self') await ready(h, viewer);
    for (const [legacy, canonical, title] of [['#jabs','#doses','Doses'], ['#vials','#supplies','Supplies']]) {
      for (const suffix of ['', '/', '?item=1', '/2030-03-14', '/2030-03-14/detail?item=1']) {
        h.location.hash = legacy + suffix;
        const count = h.history.calls.length;
        h.windows.hashchange();
        assert.equal(h.location.hash, canonical + suffix);
        assert.deepEqual(h.history.calls.slice(count), [[null, canonical + suffix]]);
        assert.match(h.root.innerHTML, new RegExp('<h1>' + title + '</h1>'));
        assert.match(h.root.innerHTML, new RegExp('href="' + canonical + '" aria-current="page">' + title));
        assert.doesNotMatch(h.root.innerHTML, /href="(?:\/)?#(?:jabs|vials)(?:[/"?])/);
        h.run('draw()');
        assert.equal(h.history.calls.length, count + 1);
      }
    }
  }
  for (const near of ['#jabsite', '#jabs-extra/1', '#vials2', '#plan/jabs']) assert.equal(logsUI.canonicalLogHash(near), near);
});

test('planning coach add binds the local reference picker while edit and watch keep their existing controls', async () => {
  const h = harness();
  await settled();
  await ready(h, B);
  const originalQuery = h.dialogRoot.querySelector.bind(h.dialogRoot);
  let picker;
  h.dialogRoot.querySelector = selector => {
    if (selector !== 'dialog') return originalQuery(selector);
    picker = referenceForm(h.dialogRoot.innerHTML);
    return picker.dialog;
  };
  const click = id => {
    const button = {dataset:{coachMedication:id}, hasAttribute:name => name === 'data-coach-medication'};
    return h.root.listeners.click[0]({target:{closest:selector => selector === 'button' ? button : null}});
  };
  await click('');
  assert.equal(picker.dialog.open, true);
  assert.ok(h.dialogRoot.innerHTML.indexOf('type="search"') < h.dialogRoot.innerHTML.indexOf('<form'));
  assert.match(h.dialogRoot.innerHTML, /Not listed\?/);
  const before = h.calls.length;
  assert.deepEqual(picker.type('h'), []);
  assert.ok(picker.type('hcg').includes('hcg'));
  picker.pick('hcg');
  const entry = searchReference('hcg')[0], shown = value => plannerUI.decimalText(value, plannerUI.decimalMark());
  assert.deepEqual(picker.values(), {name:entry.name, route:entry.route, dose_unit:'IU',
    halfLife:shown(entry.halfLife), tmax:shown(entry.tmax), F:shown(entry.F)});
  assert.equal(picker.source.innerHTML, referenceSource(entry));
  assert.match(picker.status.textContent, /Reference values filled/);
  assert.equal(h.calls.length, before);
  await click('custom-preview');
  assert.doesNotMatch(h.dialogRoot.innerHTML, /data-reference-search/);
  await ready(h, A);
  await click('');
  assert.doesNotMatch(h.dialogRoot.innerHTML, /data-reference-search|data-coach-form="medication"/);
});

test('real app redirects old Logbook URLs and opens Recap days without introducing coach writes',async()=>{
  for(const id of ['self',A,B]){
    const h=harness();await settled();if(id!=='self')await ready(h,id);
    h.location.hash='#effects';h.run('draw()');assert.equal(h.location.hash,'#recap');assert.match(h.root.innerHTML,/<h1>Recap<\/h1>/);
    assert.match(h.document.title,/Recap/);assert.equal(h.run('recapPeriod'),'week');
    // 410a: Recap cells open the shared day view through openDayView, after loading the shown period's measurements.
    h.run('globalThis.realOpenDayView=openDayView;openDayView=(day,options)=>{globalThis.openedRecap={day,...options};};globalThis.measured=[];globalThis.realEnsure=ensureRecapMeasurements;ensureRecapMeasurements=(period,anchor,clock)=>{measured.push(period);return realEnsure(period,anchor,clock);}');
    const before=h.calls.length;
    h.run("var recapButton={dataset:{recapPeriod:'month'},hasAttribute:n=>n==='data-recap-period'}");
    await h.run("pageClick({target:{closest:s=>s==='button'?recapButton:null}})");
    assert.equal(h.run('recapPeriod'),'month');assert.match(h.root.innerHTML,/Last 4 weeks/);
    h.run("recapButton={dataset:{recapDay:'2030-03-01'},hasAttribute:n=>n==='data-recap-day'}");
    await h.run("pageClick({target:{closest:s=>s==='button'?recapButton:null}})");
    assert.equal(h.run('openedRecap.day'),'2030-03-01');assert.equal(h.run('measured.at(-1)'),'month');assert.equal(h.run('openedRecap.load'),false,'the Recap period is loaded, not the day\'s week');
    assert.equal(h.run('openedRecap.current()'),true);assert.equal(h.calls.length,before);
    h.run("openedRecap=null;recapButton={dataset:{recapDay:'2030-02-01'},hasAttribute:n=>n==='data-recap-day'}");
    await h.run("pageClick({target:{closest:s=>s==='button'?recapButton:null}})");
    assert.equal(h.run('openedRecap'),null,'an expired rolling cell refreshes the page');
    h.run("recapButton={dataset:{recapDay:'2030-03-01'},hasAttribute:n=>n==='data-recap-day'}");
    await h.run("pageClick({target:{closest:s=>s==='button'?recapButton:null}})");
    if(id!=='self'){
      // The real day view carries the "Viewing ..." banner and stays read-only for the coach.
      h.run('openDayView=realOpenDayView');await h.run("pageClick({target:{closest:s=>s==='button'?recapButton:null}})");
      assert.match(h.run('dialogRoot.innerHTML'),/<dialog id="day-view"[^>]*><aside class="view-banner"[^]*Viewing /);assert.doesNotMatch(h.run('dialogRoot.innerHTML'),/data-day-log|data-log-new|<form/);
      h.run('openDayView=(day,options)=>{globalThis.openedRecap={day,...options};}');
      for(const hash of ['#doses','#recap']){
        h.location.hash=hash;h.run('draw()');
        for(const key of ['logNew','logEdit','logDelete','edit','delete','effectRename','effectStatus','effectAddSave']){
          h.run(`recapButton={dataset:{${key}:'effect'},hasAttribute:()=>false}`);
          await h.run("pageClick({target:{closest:s=>s==='button'?recapButton:null}})");
        }
      }
      assert.equal(h.calls.length,before,'moved owner controls remain denied on both pages');
    }
    h.location.hash='#all-logs/2026-11-01';h.run('draw()');
    assert.equal(h.location.hash,'#all-entries/2026-11-01');assert.match(h.root.innerHTML,/<h1>All entries<\/h1>/);
    if(id!=='self'){await h.select('self');assert.equal(h.run('recapPeriod'),'week');assert.equal(h.run('openedRecap.current()'),false);}
  }
});
test('history disclosure: a coach opens older Change history through the real click handler; a changed subject revision covers the view',async()=>{
  const event=i=>({id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,occurred_at:FIXTURE_NOW-i*1000,entity_kind:'doses',entity_id:'dose',action:'edited',actor_kind:'api_key',attribution:'via API key',purged:0,before_json:'{"notes":"A"}',after_json:'{"notes":"B"}'});
  const cursor=`${FIXTURE_NOW-49000}:${event(49).id}`,first=JSON.stringify({events:Array.from({length:50},(_,i)=>event(i)),next_cursor:cursor,total:60,view_context:meta(A)});
  for(const revision of [0,1]){
    const h=harness();await settled();await ready(h);h.location.hash='#all-entries';h.run(`data.change_history=${first};draw()`);
    assert.match(h.root.innerHTML,/<button type="button" class="disclosure-toggle" data-history-more="60" aria-controls="change-history" aria-expanded="false">Show all 60<\/button>/);
    h.run("var historyButton={disabled:false,dataset:{historyMore:'60'},attrs:{'aria-controls':'change-history','aria-expanded':'false'},hasAttribute:name=>name==='data-history-more',getAttribute(name){return this.attrs[name];},setAttribute(name,value){this.attrs[name]=value;},focus(){},scrollIntoView(){}}");
    const click=h.run("pageClick({preventDefault(){},target:{closest:s=>s==='button'?historyButton:null}})");await settled();
    const request=h.pending.at(-1);assert.equal(request.url,'/api/coach-changes?before='+encodeURIComponent(cursor));assert.equal(request.options.headers['X-Peakfade-Context'],A);assert.equal(h.run('historyButton.disabled'),true);
    request.resolve(Response.json({events:Array.from({length:10},(_,i)=>event(50+i)),next_cursor:null,view_context:meta(A,{subject_revision:revision})}));await click;
    assert.equal(h.calls.filter(c=>c.url.startsWith('/api/coach-changes?before=')).length,1);
    if(revision===0){
      assert.equal((h.root.innerHTML.match(/<article class="change-event"/g)??[]).length,60);assert.doesNotMatch(h.root.innerHTML,/data-history-rest hidden/);
      assert.match(h.root.innerHTML,/data-history-more="60" aria-controls="change-history" aria-expanded="true">Show fewer<\/button>/);
    }else{assert.equal(h.run('data'),null);assert.doesNotMatch(h.root.innerHTML,/Change history|Show fewer/);}
  }
});

import { formValues, amounts } from './plan-form-fixture.mjs';
test('375a: a planning coach Edit plan opens with the saved amounts; an untouched save sends nothing, a changed amount saves',async()=>{
  const h=harness();await settled();await ready(h,B);h.location.hash='#plan';
  // The browser FormData of the controller's own realm, reading the submitted values.
  h.run('FormData=class{constructor(form){this.values=Object.entries(form.values).flatMap(([k,v])=>v.map(x=>[k,String(x)]));}get(k){return this.values.find(v=>v[0]===k)?.[1]??null;}getAll(k){return this.values.filter(v=>v[0]===k).map(v=>v[1]);}}');
  h.run("data.plans[0].steps=[{from_date:'2030-03-22',dose:1.25}];data.plans[0].dose=0.5");
  const plan=h.run('data.plans[0]'),mark=plannerUI.decimalMark(),dialog=()=>h.dialogRoot.querySelector('dialog');
  const submit=values=>h.dialogRoot.listeners.submit[0]({target:{id:'plan-form',dataset:{},values,querySelector:()=>({disabled:false,textContent:'Save plan'}),closest:()=>dialog()},preventDefault(){}});
  const writes=()=>h.calls.filter(c=>c.options?.method&&c.options.method!=='GET');
  for(const replace of [false,true]){
    h.run(`editor={id:data.plans[0].id,replace:${replace}};draw()`);
    const html=h.dialogRoot.innerHTML,open=dialog();assert.match(html,/Saving for Sam · R9M3 · Planning coach/);assert.equal(open.open,true);
    assert.deepEqual(amounts(html),[['dose',plannerUI.decimalText(.5,mark)],['step_dose',plannerUI.decimalText(1.25,mark)]]);
    const values=formValues(html);if(replace)values.from_date=['2030-03-21'];
    // A coach request would stay pending in this harness, so wait for the handler's turn instead of the handler.
    submit(values);await settled();
    assert.deepEqual(writes().map(c=>[c.url,c.options.body,JSON.stringify(plan)]),[],'no request');assert.equal(h.message.textContent,'No changes to save.');
    assert.equal(open.open,false);assert.equal(h.run('editor'),null);assert.equal(h.dialogRoot.innerHTML,'');
  }
  assert.equal(h.run('data.plans[0]'),plan,'The shared plan is unchanged');
  h.run('editor={id:data.plans[0].id,replace:false};draw()');
  const changed=formValues(h.dialogRoot.innerHTML);changed.step_dose=[plannerUI.decimalText(1.5,mark)];
  submit(changed);await settled();
  const [save]=writes(),body=JSON.parse(save.options.body);
  assert.deepEqual([save.url,save.options.method,save.options.headers['X-Peakfade-Context']],[`/api/plans/${plan.id}`,'PUT',B]);
  assert.deepEqual([body.plan.dose,body.plan.steps,body.coach_note],[.5,[{from_date:'2030-03-22',dose:1.5}],'']);
});
