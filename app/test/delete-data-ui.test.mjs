import test from 'node:test';
import { renderWellness,loadWellness } from '../public/lib/wellness.js';
import { hasAppMeasurements } from '../public/lib/metric-ui.js';
import { installCoachHarness } from './coach-client-harness.mjs';
import { DELETED_DATA } from '../public/lib/sources.js';
import { escapeHTML } from '../public/lib/chart.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext,runInContext } from 'node:vm';
import * as render from '../public/lib/render.js';
import * as chart from '../public/lib/chart.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as sessionUI from '../public/lib/session.js';
import * as setupUI from '../public/lib/setup.js';
import * as dueUI from '../public/lib/due-ui.js';
import { oralFixture,FIXTURE_NOW } from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
function element(){return {value:'',innerHTML:'',textContent:'',disabled:false,listeners:{},dataset:{},
  addEventListener(name,fn){(this.listeners[name]??=[]).push(fn);},removeEventListener(){},
  async fire(name,event={}){for(const fn of this.listeners[name]??[])await fn(event);},
  querySelector(){return null;},querySelectorAll(){return [];},contains(){return true;},hasAttribute(){return false;}};}
function dialogHarness(kind='entries',options={}) {
  const input=element(),button=element(),error=element(),close=element(),calls=[],deleted=[];
  const form={...element(),querySelector:s=>({'[name="confirmation"]':input,'[type="submit"]':button,'[role="alert"]':error}[s]??null)};
  const dialog={...element(),open:true,querySelector:()=>form,querySelectorAll:()=>[close],close(){this.open=false;}};
  logsController.bindDeleteDialog(dialog,{kind,api:async(...args)=>calls.push(args),onDeleted:value=>deleted.push(value),...options});
  return {input,button,error,form,dialog,close,calls,deleted,type:async value=>{input.value=value;await input.fire('input');},submit:()=>form.fire('submit',{preventDefault(){}})};
}
test('Your data retains download attachments first, followed by the two deletion actions',()=>{
  const html=render.renderSettings(oralFixture()),data=html.slice(html.indexOf('<section class="panel your-data">'));
  const labels=['Your data','Download your data','Delete all entries','Delete account'];
  for(let i=1;i<labels.length;i++)assert.ok(data.indexOf(labels[i])>data.indexOf(labels[i-1]));
  assert.equal((data.match(/href="\/api\/export\//g)||[]).length,8);
  assert.match(data,/data-delete-data="entries"/);assert.match(data,/data-delete-data="account"/);
});
test('both accessible dialogs disclose removal, account sign-out, download and the shared D1 recovery-history sentence',()=>{
  for(const kind of ['entries','account']){
    const html=logsUI.renderDeleteDialog(kind);
    assert.match(html,/<dialog id="delete-data-dialog" aria-labelledby="delete-data-title" aria-describedby="delete-data-description">/);
    assert.match(html,/<a href="\/api\/export\/data.json" download>Download your data first<\/a>/);
    assert.match(html,/<input name="confirmation"[^>]*required pattern="DELETE"/);assert.doesNotMatch(html,/name="confirmation"[^>]*value=/);
    assert.match(html,/<button type="submit" class="danger" disabled>/);assert.match(html,/role="alert"/);
    assert.ok(html.includes(escapeHTML(DELETED_DATA)));
    assert.match(html,/This cannot be undone\./);assert.doesNotMatch(html,/occurrence overrides|model overrides|custom medications/);
    if(kind==='account'){assert.match(html,/<p>You will be signed out\.<\/p>/);assert.doesNotMatch(html,/Signing in is handled|Your next sign-in/);}
    // Round 5 part 2a: Mood and Energy (134c) and medicines (131a).
    else assert.ok(html.includes('This removes everything you have logged or planned: doses, weights, side effects, check-ins (Mood, Hunger, Cravings and Energy), supplies and plans, including moved or skipped doses. What you set up stays: your settings, injection sites, your own medicines, side effect names, phase texts and level settings, so you can start logging again.'));
    for(const term of ['your own medicines','side effect names','phase texts','level settings'])assert.ok(html.includes(term));
  }
});
for(const kind of ['entries','account'])test(`${kind} handler requires exact DELETE, blocks double submission and sends only confirmation`,async()=>{
  let resolve;const calls=[],done=[];
  const h=dialogHarness(kind,{api:(...args)=>{calls.push(args);return new Promise(r=>resolve=r);},onDeleted:k=>done.push(k)});
  assert.equal(h.button.disabled,true);
  for(const value of ['','delete','Delete',' DELETE','DELETE ','DELETEX']){await h.type(value);assert.equal(h.button.disabled,true);await h.submit();}assert.equal(calls.length,0);
  await h.type('DELETE');assert.equal(h.button.disabled,false);const pending=h.submit();assert.equal(h.button.disabled,true);
  await h.submit();h.close.onclick();assert.equal(h.dialog.open,true);let prevented=false;await h.dialog.fire('cancel',{preventDefault(){prevented=true;}});assert.equal(prevented,true);
  assert.deepEqual(calls,[[kind==='account'?'delete-account':'delete-entries','POST',{confirmation:'DELETE'}]]);
  resolve({});await pending;assert.deepEqual(done,[kind]);assert.equal(h.button.disabled,true);
});
test('cancel makes no request, reopening starts empty, and server failure retains the confirmation',async()=>{
  const first=dialogHarness();await first.type('DELETE');first.close.onclick();assert.equal(first.dialog.open,false);assert.deepEqual(first.calls,[]);
  let fail=true;const h=dialogHarness('entries',{api:async()=>{if(fail)throw new Error('Synthetic failure');}});
  assert.equal(h.input.value,'');assert.equal(h.button.disabled,true);await h.type('DELETE');await h.submit();
  assert.equal(h.error.textContent,'Synthetic failure');assert.equal(h.input.value,'DELETE');assert.equal(h.dialog.open,true);assert.equal(h.button.disabled,false);
  fail=false;await h.submit();assert.deepEqual(h.deleted,['entries']);
});
for(const state of ['signed-out','offline'])test(`${state} deletion failure never retries and leaves saving disabled`,async()=>{
  let ready=true,count=0;
  const h=dialogHarness('account',{canSubmit:()=>ready,api:async()=>{count++;ready=false;throw new Error(state);}});
  await h.type('DELETE');await h.submit();assert.equal(h.button.disabled,true);assert.equal(h.error.textContent,state);await h.submit();assert.equal(count,1);assert.deepEqual(h.deleted,[]);
  h.close.onclick();assert.equal(h.dialog.open,false);
});
function appHarness({hash='#settings',channel=true,source=read('../public/app.js'),bootstrapData=oralFixture()}={}) {
  const nodes={'#app':element(),'#dialog-root':element(),'#message':element()},windows={},navigations=[],removed=[],themes=[],sent=[],pending=[],historyUpdates=[],reloads=[];
  const document={...element(),querySelector:s=>nodes[s]??null};let cacheClears=0,channelInstance;
  const input=element(),submit=element(),error=element(),close=element(),requests=[];
  const form={...element(),querySelector:s=>({'[name="confirmation"]':input,'[type="submit"]':submit,'[role="alert"]':error}[s]??null)};
  const dialog={...element(),open:false,querySelector:()=>form,querySelectorAll:()=>[close],showModal(){this.open=true;},close(){this.open=false;this.fire('close');}};
  nodes['#dialog-root'].querySelectorAll=()=>dialog.open?[dialog]:[];
  document.querySelector=s=>s==='#delete-data-dialog'?dialog:nodes[s]??null;
  let url=new URL('https://peakfade.test/'+hash);
  const location={get href(){return url.href;},get hash(){return url.hash;},set hash(value){url.hash=value;},replace(value){navigations.push(value);url=new URL(value,url);},reload(){navigations.push('reload');reloads.push(url.href);}};
  const context=createContext({renderWellness,loadWellness,hasAppMeasurements,...render,...chart,...dueUI,logsUI,logsController,plannerUI,planner:{...planner,clearWallCache(){cacheClears++;planner.clearWallCache();}},sessionUI,setupUI,BRAND:{name:'Peakfade'},document,location,
    history:{replaceState(_s,_t,value){historyUpdates.push(value);url=new URL(value,url);}},localStorage:{removeItem:key=>removed.push(key)},
    BroadcastChannel:channel?class {constructor(name){this.name=name;if(name==='peakfade-deletion')channelInstance=this;}postMessage(value){sent.push(value);}close(){}}:undefined,
    window:{PeakfadeTheme:{apply:(...args)=>themes.push(args)},addEventListener(name,fn){windows[name]=fn;},removeEventListener(name){delete windows[name];}},
    setTimeout(){},clearTimeout(){},setInterval(){},clearInterval(){},fetch:async(path,options)=>{
      requests.push({path,...options});
      if(path==='/api/bootstrap'&&pending.length)return new Promise(r=>pending.shift()(r));
      return Response.json(path==='/api/bootstrap'?bootstrapData:{deleted:true});
    }});
  installCoachHarness(context);
  runInContext(source.replace(/^import .*;\n/gm,''),context);
  return {context,nodes,windows,navigations,removed,themes,sent,pending,historyUpdates,reloads,location,dialog,form,input,requests,channel:()=>channelInstance,cacheClears:()=>cacheClears,
    click:kind=>nodes['#app'].fire('click',{target:{closest:s=>s==='button'?{dataset:{deleteData:kind},hasAttribute:()=>false}:null}})};
}
for(const kind of ['entries','account'])test(`${kind} success clears live data, drafts and calendar cache before a fresh document`,async()=>{
  const h=appHarness();await new Promise(setImmediate);await h.click(kind);assert.equal(h.dialog.open,true);assert.match(h.nodes['#dialog-root'].innerHTML,/Type DELETE to confirm/);
  runInContext("editor={id:'personal-plan'};month='2030-04';crosshair=123;",h.context);
  h.input.value='DELETE';await h.input.fire('input');await h.form.fire('submit',{preventDefault(){}});
  const deletes=h.requests.filter(r=>r.method==='POST');assert.equal(deletes.length,1);assert.equal(deletes[0].path,kind==='account'?'/api/delete-account':'/api/delete-entries');assert.deepEqual(JSON.parse(deletes[0].body),{confirmation:'DELETE'});
  assert.equal(runInContext('data===null && editor===null && range===null && crosshair===null && month===null && logsMonth===null',h.context),true);
  assert.equal(h.cacheClears(),1);assert.equal(h.nodes['#app'].innerHTML,'');assert.equal(h.nodes['#dialog-root'].innerHTML,'');assert.equal(h.dialog.open,false);
  assert.deepEqual(h.sent,[kind]);assert.deepEqual(h.navigations,[kind==='account'?'/cdn-cgi/access/logout':'reload']);
  if(kind==='entries')assertEntriesReload(h);
  else{assert.deepEqual(h.historyUpdates,[]);assert.equal(h.location.href,'https://peakfade.test/cdn-cgi/access/logout');assert.deepEqual(h.reloads,[]);}
  // i18n-4-3: this device forgets its remembered language with the theme.
  assert.deepEqual(h.removed,kind==='account'?['peakfade.push-device','peakfade.theme','peakfade.language']:['peakfade.push-device']);
  if(kind==='account')assert.deepEqual(h.themes.at(-1),['system',false]);
  runInContext('draw()',h.context);assert.equal(h.nodes['#app'].innerHTML,'');
});
function assertEntriesReload(h){
  assert.deepEqual(h.historyUpdates,['/#entries-deleted']);
  assert.deepEqual(h.reloads,['https://peakfade.test/#entries-deleted'],'Must load a fresh document, not just navigate to a fragment');
  assert.equal(new URL(h.location.href).search,'','No query string may change the shell cache key');
}
test('own account deletion and device sign-out clear local or broadcast windows and reach own login',async()=>{
  for(const kind of ['account','sign-out'])for(const broadcast of [false,true]){
    const fixture=oralFixture();fixture.auth_mode='own';
    const h=appHarness({bootstrapData:fixture});await new Promise(setImmediate);
    runInContext("editor={id:'draft'};crosshair=123",h.context);
    if(broadcast)h.channel().onmessage({data:{kind,own:true}});else runInContext(`finishDeletion('${kind}')`,h.context);
    assert.deepEqual(h.navigations,['/login']);assert.equal(h.cacheClears(),1);assert.equal(h.nodes['#app'].innerHTML,'');
    assert.equal(runInContext('data===null && editor===null && crosshair===null',h.context),true);
    assert.deepEqual(h.removed,['peakfade.push-device','peakfade.theme','peakfade.language']);
    assert.deepEqual(JSON.parse(JSON.stringify(h.sent)),broadcast?[]:[{kind,own:true}]);
  }
});
test('own account broadcast routes a still-loading window to own login',async()=>{
  const h=appHarness();h.channel().onmessage({data:{kind:'account',own:true}});
  await new Promise(setImmediate);assert.deepEqual(h.navigations,['/login']);assert.equal(h.nodes['#app'].innerHTML,'');
});
test('Settings sign-out posts once, waits for success and retains the page after failure',async()=>{
  const fixture=oralFixture();fixture.auth_mode='own';
  const h=appHarness({bootstrapData:fixture});await new Promise(setImmediate);
  const button=element();h.context.signOutButton=button;
  await runInContext('signOut(signOutButton)',h.context);
  const posts=h.requests.filter(r=>r.method==='POST');assert.equal(posts.length,1);assert.equal(posts[0].path,'/api/auth/sign-out');assert.equal(posts[0].body,'{}');
  assert.deepEqual(h.navigations,['/login']);
  const failing=appHarness({bootstrapData:fixture});await new Promise(setImmediate);
  failing.context.fetch=async()=>Response.json({error:'Synthetic failure'},{status:503});failing.context.signOutButton=element();
  await runInContext('signOut(signOutButton)',failing.context);assert.deepEqual(failing.navigations,[]);assert.equal(failing.nodes['#message'].textContent,'Synthetic failure');
  assert.equal(failing.context.signOutButton.disabled,false);assert.equal(runInContext('deletionComplete',failing.context),false);
});
test('233a: account deletion uses one named logout path after clearing locally and by broadcast',async()=>{
  const source=read('../public/app.js');assert.equal((source.match(/\/cdn-cgi\/access\/logout/g)||[]).length,1);
  assert.match(source,/const ACCOUNT_LOGOUT_PATH='\/cdn-cgi\/access\/logout';/);
  assert.match(source,/const logoutPath=own\?'\/login':ACCOUNT_LOGOUT_PATH/);
  assert.match(source,/if\(kind==='account'\|\|kind==='sign-out'\)location\.replace\(logoutPath\)/);
  for(const hash of ['#settings','#home','#wellness'])for(const broadcast of [false,true]){
    const h=appHarness({hash});await new Promise(setImmediate);
    runInContext("editor={id:'draft'};month='2030-04';crosshair=123;",h.context);
    if(broadcast)h.channel().onmessage({data:'account'});else runInContext("finishDeletion('account')",h.context);
    assert.deepEqual(h.navigations,['/cdn-cgi/access/logout']);assert.deepEqual(h.reloads,[]);assert.deepEqual(h.historyUpdates,[]);
    assert.deepEqual(h.sent,broadcast?[]:['account']);assert.equal(h.cacheClears(),1);
    assert.equal(runInContext('data===null && editor===null && range===null && crosshair===null && month===null',h.context),true);
    assert.equal(h.nodes['#app'].innerHTML,'');assert.equal(h.nodes['#dialog-root'].innerHTML,'');
    assert.deepEqual(h.removed,['peakfade.push-device','peakfade.theme','peakfade.language']);assert.deepEqual(h.themes.at(-1),['system',false]);
  }
});
test('233a: changing the named logout constant changes both completion paths',async()=>{
  const source=read('../public/app.js'),changed=source.replace("const ACCOUNT_LOGOUT_PATH='/cdn-cgi/access/logout';","const ACCOUNT_LOGOUT_PATH='/synthetic-next-login/logout';");
  assert.notEqual(changed,source);
  for(const broadcast of [false,true]){
    const h=appHarness({source:changed});await new Promise(setImmediate);
    if(broadcast)h.channel().onmessage({data:'account'});else runInContext("finishDeletion('account')",h.context);
    assert.deepEqual(h.navigations,['/synthetic-next-login/logout']);
  }
});
test('entries completion actually reloads from Settings and other starting fragments, locally and by broadcast',async()=>{
  for(const hash of ['#settings','#home','#wellness'])for(const broadcast of [false,true]){
    const h=appHarness({hash});await new Promise(setImmediate);assert.equal(h.location.href,'https://peakfade.test/'+hash);
    if(broadcast)h.channel().onmessage({data:'entries'});else runInContext("finishDeletion('entries')",h.context);
    assertEntriesReload(h);assert.deepEqual(h.sent,broadcast?[]:['entries']);assert.equal(h.nodes['#app'].innerHTML,'');
  }
});
test('entries reload regression check rejects the former fragment-only navigation in both completion paths',async()=>{
  const source=read('../public/app.js'),regressed=source.replace("else{history.replaceState(null,'','/#entries-deleted');location.reload();}","else location.replace('/#entries-deleted');");
  assert.notEqual(regressed,source,'Negative control must replace the actual entries completion');
  for(const broadcast of [false,true]){
    const h=appHarness({source:regressed,hash:'#settings'});await new Promise(setImmediate);
    if(broadcast)h.channel().onmessage({data:'entries'});else runInContext("finishDeletion('entries')",h.context);
    assert.equal(h.location.hash,'#entries-deleted');assert.deepEqual(h.reloads,[]);assert.throws(()=>assertEntriesReload(h));
  }
});
test('stale bootstrap cannot restore data after deletion and another open window clears without rebroadcast',async()=>{
  const h=appHarness();await new Promise(setImmediate);let resolve;h.pending.push(r=>resolve=r);
  const pending=runInContext('load()',h.context);await new Promise(setImmediate);
  h.channel().onmessage({data:'account'});assert.deepEqual(h.sent,[]);assert.deepEqual(h.navigations,['/cdn-cgi/access/logout']);
  resolve(Response.json(oralFixture()));await pending;assert.equal(runInContext('data',h.context),null);assert.equal(h.nodes['#app'].innerHTML,'');
});
test('entries reload shows a short confirmation; unsupported broadcast still clears locally; bfcache resumes reload',async()=>{
  const empty=oralFixture();for(const key of ['jabs','plans','weights','side_effects','feelings','vials','occurrence_overrides'])empty[key]=[];
  const h=appHarness({hash:'#entries-deleted',channel:false,bootstrapData:empty});await new Promise(setImmediate);
  assert.equal(h.nodes['#message'].textContent,'All entries deleted.');assert.equal(h.location.hash,'#home');
  assert.match(h.nodes['#app'].innerHTML,/<h1>Overview<\/h1>/);assert.doesNotMatch(h.nodes['#app'].innerHTML,/class="last-jab-line"/);
  h.windows.pageshow({persisted:false});assert.deepEqual(h.navigations,[]);h.windows.pageshow({persisted:true});assert.deepEqual(h.navigations,['reload']);
  runInContext("finishDeletion('entries')",h.context);assert.equal(h.cacheClears(),1);assert.equal(h.nodes['#app'].innerHTML,'');
});
test('new static previews use the shared Your data and account-dialog markup',()=>{
  for(const name of ['settings-your-data-phone','settings-your-data-desktop']){
    const html=read(`../../preview/${name}.html`);assert.match(html,/class="panel your-data"/);assert.match(html,/<h2>Your data<\/h2>/);assert.match(html,/data-delete-data="entries"/);assert.match(html,/data-delete-data="account"/);
  }
  const html=read('../../preview/delete-account-dialog-phone.html');assert.match(html,/<dialog id="delete-data-dialog" open class="static-dialog"/);assert.match(html,/Type DELETE to confirm/);assert.match(html,/Download your data first/);assert.match(html,/type="submit" class="danger" disabled/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
