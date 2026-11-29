import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import vm from 'node:vm';
import { renderReminders,bindReminders,pushAvailability,enableDevicePush,readPushDevice,removeDevicePush,reminderPreview,REMINDER_UNCONFIRMED,PREVIEW_AGAIN_MS } from '../public/lib/reminders-ui.js';
import { renderSettings } from '../public/lib/render.js';
import { renderFollowing,renderInvitations } from '../public/lib/coach-ui.js';
import { renderLogForm } from '../public/lib/logs-ui.js';
import { logPayload } from '../public/lib/logs-controller.js';
import { reminderFixture,REMINDER_VARIANTS } from '../scripts/reminders-fixtures.mjs';
import { FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { SHELL_VERSION,SHELL_PATHS } from '../public/lib/shell-cache.js';
import { REMINDER_FIELDS,REMINDER_TEXTS,reminderPreferences,pushName } from '../public/lib/reminders.js';
import { pushMessage,AGAIN_MS } from '../server/reminders.js';
import { reminderEmail } from '../server/email.js';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const PREFERENCE_CONTROLS=['channel','enabled','lead_minutes','again','full_details','coach_changes','supply_low'];
// A small stand-in for the browser DOM, built from the real rendered markup:
// each control, its "Saved" and error lines, the slots and the plan rows.
function mount(data,{api=async(path,method,body)=>({...data.reminders,preferences:{...body}}),current=()=>true,reload=async()=>{},now=FIXTURE_NOW}={}) {
  const html=renderReminders(data,{now}),focus={at:null};
  const node=(extra={})=>({textContent:'',hidden:false,innerHTML:'',dataset:{},listeners:{},addEventListener(name,fn){this.listeners[name]=fn;},focus(){focus.at=this;},...extra});
  const fields=[...html.matchAll(/<(input|select)\b[^>]*data-reminder-field="([^"]+)"[^>]*>/g)].map(m=>m[1]==='input'
    ?node({type:'checkbox',name:m[2],checked:/\schecked[\s>]/.test(m[0]),dataset:{reminderField:m[2]}})
    :node({type:'select-one',name:m[2],value:html.slice(m.index,html.indexOf('</select>',m.index)).match(/<option value="([^"]*)" selected>/)[1],dataset:{reminderField:m[2]}}));
  const byAttr=attr=>Object.fromEntries([...html.matchAll(new RegExp(`${attr}="([^"]+)"`,'g'))].map(m=>[m[1],node()]));
  const saved=byAttr('data-reminder-saved'),errors=byAttr('data-reminder-error'),slots=byAttr('data-reminder-slot');
  const dose=node({hidden:/data-reminder-dose hidden/.test(html)}),details=node({hidden:/data-reminder-details hidden/.test(html)});
  const rows=[...html.matchAll(/<div class="reminder-plan" data-plan-id="([^"]+)">([\s\S]*?)<\/div>/g)].map(m=>{
    const input=node({type:'checkbox',checked:/\schecked[\s>]/.test(m[2])}),status=node(),alert=node();
    return {dataset:{planId:m[1]},input,status,alert,querySelector:s=>s==='input'?input:s==='[role="status"]'?status:alert};
  });
  const button=markup=>{const m=markup.match(/data-reminder-device="([^"]+)"/);return m?node({dataset:{reminderDevice:m[1]},disabled:false,primary:/<button class="primary"/.test(markup)}):null;};
  let device=button(html),deviceHTML=html.match(/<div data-reminder-slot="device">([\s\S]*?)<\/div><div data-reminder-slot="limit">/)[1];
  Object.defineProperty(slots.device,'innerHTML',{get:()=>deviceHTML,set:value=>{deviceHTML=value;device=button(value);errors.device=/data-reminder-error="device"/.test(value)?node():undefined;}});
  slots.device.querySelector=s=>s==='[data-reminder-device]'?device:null;slots.device.contains=element=>element===device;
  const one=s=>{const m=s.match(/^\[data-reminder-(saved|error|slot|field)="([^"]+)"\]$/);if(m)return m[1]==='field'?fields.find(f=>f.name===m[2]):{saved,error:errors,slot:slots}[m[1]][m[2]]??null;
    return {'[data-reminder-dose]':dose,'[data-reminder-details]':details,'[data-reminder-device]':device}[s]??null;};
  const panel={querySelector:one,querySelectorAll:s=>s==='[data-reminder-field]'?fields:s==='.reminder-saved'?[...Object.values(saved),...rows.map(r=>r.status)]:s==='[data-plan-id]'?rows:[]};
  bindReminders({querySelector:s=>s==='#reminders'?panel:s==='[data-reminder-device]'?device:null},{data,api,reload,current,now:()=>now,scope:{document:{get activeElement(){return focus.at;}}}});
  const field=key=>fields.find(f=>f.name===key);
  const change=(key,value)=>{const f=field(key);if(f.type==='checkbox')f.checked=Boolean(value);else f.value=String(value);return f.listeners.change();};
  return {html,fields,field,change,saved,errors,slots,dose,details,rows,focus,get device(){return device;}};
}
const shownSaved=m=>[...Object.values(m.saved),...m.rows.map(r=>r.status)].filter(s=>s.textContent==='Saved').length;
// An API whose answers are held until released. Every test opens it in a
// finally block, so a failed assertion cannot leave the shared save queue waiting.
function heldApi(data,fail=()=>null){
  const calls=[],waiting=[];let open=false;
  const api=(path,method,body)=>{calls.push({path,method,body});const failure=fail(calls.length),result=path==='reminders'?{...data.reminders,preferences:{...body}}:{saved:true};
    const settle=(resolve,reject)=>failure?reject(failure):resolve(result);
    return new Promise((resolve,reject)=>open?settle(resolve,reject):waiting.push(()=>settle(resolve,reject)));};
  return {api,calls,next:()=>waiting.shift()?.(),open:()=>{open=true;while(waiting.length)waiting.shift()();}};
}
const BIND={timeout:10000};
test('own Settings shows the three blocks with exact controls and all defaults off; coach Settings has none',()=>{
  const data=reminderFixture(),html=renderReminders(data);
  assert.deepEqual([...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map(m=>m[1]),["How you're notified",'Dose reminders','Other notifications']);
  assert.deepEqual([...html.matchAll(/data-reminder-field="([^"]+)"/g)].map(m=>m[1]),PREFERENCE_CONTROLS);
  assert.doesNotMatch(html,/<input[^>]+checked[^>]+data-reminder-field/);assert.match(html,/<option value="push" selected>Push<\/option><option value="email">Email<\/option><option value="both">Push and email<\/option>/);
  assert.doesNotMatch(html,/<form\b|<details\b|<fieldset\b|type="submit"|Save reminders|name="text_index"|Reminder text|Show full details|Reminders are off until|Each switch saves immediately/);
  assert.match(html,/These work whether dose reminders are on or off\./);assert.match(html,/Supplies running low<small>When you start your last supply of a medicine or item\.<\/small>/);
  for(const role of ['watch','planning']){const d={...data,view_context:{role}};assert.equal(renderReminders(d),'');assert.doesNotMatch(renderSettings(d),/reminders-panel|data-reminder|Show medicine, dose and time/);}
  assert.match(renderReminders(reminderFixture('settings-cap')),/<p class="notice" role="status">Today's email limit is reached\. Emails start again tomorrow, in your Settings time zone\. Push keeps working\.<\/p>/);
  assert.match(renderReminders(reminderFixture('settings-email')),/time zone\.<\/p>/);assert.doesNotMatch(renderReminders(reminderFixture('settings-email')),/Push keeps working/);
  assert.doesNotMatch(html,/type="text"|textarea/);assert.equal((html.match(/ id="reminder-plans"/g)??[]).length,1);
  // Every button is a plain button; there is no form to submit.
  for(const kind of ['settings-off','settings-on','settings-device-not-on','settings-no-push'])for(const b of renderReminders(reminderFixture(kind)).matchAll(/<button\b[^>]*>/g))assert.match(b[0],/type="button"/);
});
test('the load-error state keeps its alert and Reload button, without controls',async()=>{
  const data=reminderFixture();data.reminders={error:'Could not load reminder settings.'};
  const html=renderReminders(data);assert.match(html,/<p role="alert">Could not load reminder settings\.<\/p><button type="button" data-reminder-reload>Reload reminder settings<\/button>/);
  assert.doesNotMatch(html,/data-reminder-field|data-plan-id|reminder-group/);
  let reloads=0;const retry={};const panel={querySelector:s=>s==='[data-reminder-reload]'?retry:null,querySelectorAll:()=>[]};
  bindReminders({querySelector:()=>panel},{data,api:()=>assert.fail('No save from the error state'),reload:()=>{reloads++;}});retry.onclick();assert.equal(reloads,1);
});
test('iPhone requires Home Screen; unsupported and denied browsers get plain explanations without prompting',()=>{
  const mobile={navigator:{userAgent:'iPhone',serviceWorker:{}},isSecureContext:true,PushManager:{},Notification:{permission:'default'}};
  assert.match(pushAvailability(mobile).message,/Home Screen first/);
  assert.equal(pushAvailability({...mobile,navigator:{...mobile.navigator,standalone:true}}).state,'off');
  assert.equal(pushAvailability({}).state,'unavailable');
  assert.equal(pushAvailability({...mobile,navigator:{...mobile.navigator,userAgent:'Desktop'},Notification:{permission:'denied'}}).state,'denied');
});
test('per-plan controls include an old revision until its future cutoff and respect 12-hour display',()=>{
  const data=reminderFixture(),at=Date.parse('2030-03-14T12:00:00Z');
  data.settings.time_format='12';data.plans=[{...data.plans[0],id:'prior',active:0,valid_until_at:'2030-03-14T13:00:00Z',local_time:'17:00'}];
  const html=renderReminders(data,{now:at});assert.match(html,/data-plan-id="prior"/);assert.match(html,/5:00 pm/i);
  assert.doesNotMatch(renderReminders(data,{now:at+3600000}),/data-plan-id="prior"/);
});
test('device subscription is explicit, persisted to owner API and removed on disable',async()=>{
  const calls=[],storage=new Map();let subscription=null,permission='default',requested=0;
  const registration={active:true,pushManager:{getSubscription:async()=>subscription,subscribe:async options=>{assert.equal(options.userVisibleOnly,true);subscription={toJSON:()=>({endpoint:'synthetic',keys:{}}),unsubscribe:async()=>{subscription=null;return true;}};return subscription;}}};
  const scope={isSecureContext:true,PushManager:{},navigator:{userAgent:'Desktop',serviceWorker:{getRegistration:async()=>registration}},Notification:{get permission(){return permission;},requestPermission:async()=>{requested++;permission='granted';return permission;}},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}};
  const state={devices:[],vapid_public_key:'BA'};assert.equal((await readPushDevice(state,scope)).state,'off');assert.equal(requested,0);
  const api=async(...args)=>{calls.push(args);return {id:'device-1'};};await enableDevicePush(state,api,scope);assert.equal(requested,1);assert.equal(calls[0][0],'push-subscriptions');
  assert.equal((await readPushDevice({...state,devices:['device-1']},scope)).state,'on');await removeDevicePush(api,scope);assert.equal(calls[1][0],'push-subscriptions/device-1');assert.equal(subscription,null);
});
test('How many appears only when adding, defaults to one, and reaches both supply payload types',()=>{
  const data=reminderFixture(),form=renderLogForm('vial',data,{supplyType:'Other'});assert.match(form,/name="how_many"[^>]+value="1"/);
  assert.doesNotMatch(renderLogForm('vial',data,{item:{type:'Other',id:'x',name:'Needles',pieces:10}}),/how_many/);
  for(const type of ['Other','Pen','Pack']){
    const p=logPayload('vial',{type,name:'Test',medication_id:'ozempic',pieces:'10',total_mg:'10',total_ml:'1',tablets_per_pack:'10',mg_per_tablet:'1',how_many:'3'},data);assert.equal(p.how_many,3);
  }
});
test('Following rows use h4 and accepted invitation has spacing before remaining invitations',()=>{
  const state=reminderFixture('accepted-pending').coaching,html=renderFollowing(state);
  assert.match(html,/<h3>Following<\/h3>/);assert.match(html,/<article class="coach-row"><h4>/);assert.doesNotMatch(html,/<article class="coach-row"><h3>/);
  const incoming=renderInvitations(state);assert.ok(incoming.indexOf('Open coach mode')<incoming.indexOf('Pending invitations'));
  assert.match(read('../public/styles.css'),/\.invitation-accepted\{margin-bottom:24px\}/);assert.match(read('../public/styles.css'),/\.mode-selector\{inset:0;[^}]*max-width:100%\}/);
});
test('C2-C4 reminder plans are in view, use the app date convention, show a zone only when it differs and fit a Settings column',()=>{
  const data=reminderFixture('plan-switches'),html=renderReminders(data,{now:Date.parse('2030-03-14T12:00:00Z')});
  assert.doesNotMatch(html,/Save plan reminder|data-reminder-form="plan"|from 2030-03-|<summary/);
  assert.match(html,/<div id="reminder-plans"><h4>Plans<\/h4><div class="reminder-plan" data-plan-id="synthetic-plan"><label class="reminder-check"><input type="checkbox" name="enabled"> <span>[^<]+<small>17:00 · from 8 Mar 2030<\/small>/);
  assert.match(html,/<p class="fine">New plans are included automatically\.<\/p><\/div>/);
  data.plans[0].timezone='America/New_York';assert.match(renderReminders(data),/<small>17:00 · [^<]*New York[^<]* · from 8 Mar 2030<\/small>/);
  data.plans=[];assert.match(renderReminders(data),/No current plans\. New plans will be included automatically\./);
  const css=read('../public/styles.css');
  // Settings tabs: Reminders has its own tab and spans it; its forms keep their reading width.
  assert.match(css,/\.page-settings>\.settings-tab>\*\{grid-column:1\/-1;min-width:0\}/);assert.doesNotMatch(css,/\.reminders-panel[,{][^}]*grid-column/);
  assert.match(css,/\.reminders-panel \.reminder-form\{max-width:640px;min-width:0\}/);
  assert.match(css,/\.reminders-panel \.reminder-check span\{[^}]*min-width:0;[^}]*white-space:normal;overflow-wrap:anywhere/);
  assert.match(css,/\.reminders-panel \.reminder-check\{[^}]*min-height:44px/);
});
test('C2 a plan switch keeps its endpoint and saves on its own without redrawing; failures and stale views do not claim success',BIND,async()=>{
  for(const mode of ['success','failure','stale']){
    const data=reminderFixture('plan-switches'),h=heldApi(data,()=>mode==='failure'?new Error('Synthetic loss'):null);let current=true;
    try{
      const m=mount(data,{api:h.api,reload:()=>assert.fail('A switch must not redraw the page'),current:()=>current});
      const row=m.rows[0],id=row.dataset.planId;assert.equal(row.input.checked,false);
      row.input.checked=true;const work=row.input.listeners.change();assert.equal(row.status.textContent,'Saving…');assert.notEqual(row.input.disabled,true);
      await tick();assert.equal(h.calls.length,1);if(mode==='stale')current=false;h.next();await work;
      assert.deepEqual(h.calls[0],{path:'plan-reminders/'+encodeURIComponent(id),method:'PUT',body:{enabled:1}});
      if(mode==='success'){assert.equal(row.status.textContent,'Saved');assert.equal(row.alert.textContent,'');assert.equal(data.reminders.plans[0].enabled,1);}
      else assert.notEqual(row.status.textContent,'Saved');
      if(mode==='failure'){
        assert.equal(row.alert.textContent,REMINDER_UNCONFIRMED);assert.equal(data.reminders.plans[0].enabled,0);
        // An unknown outcome stops that switch from sending again until the page is reloaded.
        row.input.checked=false;await row.input.listeners.change();assert.equal(h.calls.length,1);assert.equal(row.alert.textContent,REMINDER_UNCONFIRMED);
      }
    }finally{h.open();}
  }
  // Coach view binds nothing.
  bindReminders({querySelector:()=>assert.fail('Coach view has no Reminders section')},{data:{...reminderFixture('plan-switches'),view_context:{role:'planning'}},api:()=>assert.fail()});
});
test('C5 How many is the final Add supply field, after Type and before Save, with its hint',()=>{
  for(const supplyType of ['Pen','Pack','Other']){
    const html=renderLogForm('vial',reminderFixture(),{supplyType});
    const count=html.indexOf('name="how_many"'),type=html.indexOf('name="type"'),save=html.indexOf('type="submit">Save');
    assert.ok(type>=0&&type<count&&count<save);assert.doesNotMatch(html.slice(count,save),/<(?:input|select|textarea)\b/);
    assert.match(html.slice(count,save),/Identical supplies, each started and marked empty separately/);
  }
});
test('service worker shows a notification and opens/focuses only the owner Overview; shell handlers remain',async()=>{
  const handlers={},shown=[],opened=[],navigated=[];let focused=0,closed=0,existing=true;
  const self={location:{origin:'https://app.peakfade.com'},caches:{},fetch:async()=>{throw new Error('Network forbidden');},addEventListener:(name,fn)=>{handlers[name]=fn;},
    registration:{showNotification:async(...args)=>shown.push(args)},clients:{matchAll:async()=>existing?[{url:'https://app.peakfade.com/#plan',navigate:async url=>navigated.push(url),focus:async()=>focused++}]:[],openWindow:async url=>opened.push(url)}};
  const context=vm.createContext({self,URL,Request,Date,globalThis:{PeakfadeShellCache:{}},importScripts:()=>{}});vm.runInContext(read('../public/sw.js'),context);
  for(const name of ['install','activate','fetch','push','notificationclick'])assert.equal(typeof handlers[name],'function');
  let work;handlers.push({data:{json:()=>({body:'Reminder from Peakfade',url:'https://evil.test',tag:'one'})},waitUntil:p=>{work=p;}});await work;assert.equal(shown[0][0],'Peakfade');assert.equal(shown[0][1].data.url,'/#overview');assert.equal(shown[0][1].actions,undefined);
  const click=()=>handlers.notificationclick({notification:{close:()=>closed++},waitUntil:p=>{work=p;}});
  click();await work;assert.equal(focused,1);assert.match(navigated[0],/^https:\/\/app\.peakfade\.com\/\?notification=\d+#overview$/);
  existing=false;click();await work;assert.equal(opened.length,1);assert.equal(closed,2);
});
test('2430 previews include every requested reminder family, including the mocked states, at all four widths in both themes',()=>{
  assert.equal(REMINDER_VARIANTS.length,168);assert.equal(readdirSync(new URL('../../preview/',import.meta.url)).length,2430);
  for(const v of REMINDER_VARIANTS){const html=read('../../preview/'+v.name+'.html');assert.match(html,new RegExp(`--preview-width:${v.width}px`));assert.match(html,new RegExp(`data-theme="${v.theme}"`));assert.doesNotMatch(html,/<script\b|<form\b|undefined|NaN/);}
  const page=kind=>read(`../../preview/reminders-${kind}-390-light.html`);
  assert.match(page('settings-off'),/<strong>This device:<\/strong> push is off\./);assert.match(page('settings-off'),/data-reminder-dose hidden/);
  assert.match(page('settings-on'),/<strong>This device:<\/strong> push is on\./);assert.match(page('settings-on'),/class="lock-note"/);
  assert.match(page('settings-device-not-on'),/<strong>Push is not on for this device\.<\/strong> No device gets push yet/);
  assert.match(page('settings-email'),/class="mail-note"/);assert.doesNotMatch(page('settings-email'),/class="reminder-device|class="lock-note"/);
  assert.match(page('settings-no-push'),/<strong>Push is blocked in this browser\.<\/strong> This device gets no push\. Email still reaches you\./);
  // Only pages that show the Reminders section carry its CSS block; the others keep their earlier stylesheet bytes.
  for(const name of readdirSync(new URL('../../preview/',import.meta.url))){const html=read('../../preview/'+name);assert.equal(html.includes('/* Reminders: '),html.includes('class="panel reminders-panel"'),name);}
  // Shell files changed, so the shell version moves on (public/lib/shell-cache-classic.js).
  assert.equal(SHELL_VERSION,'intervals-brands-1');for(const file of ['/lib/reminders.js','/lib/reminders-ui.js','/lib/planner.js','/lib/brand.js','/lib/time.js'])assert.ok(SHELL_PATHS.includes(file));
});
test('each preference autosaves alone with the complete set: confirmed values plus the one change, text_index included',BIND,async()=>{
  const values={channel:'email',enabled:0,lead_minutes:60,again:0,full_details:1,coach_changes:0,supply_low:0};
  for(const key of PREFERENCE_CONTROLS){
    const data=reminderFixture('settings-cap');data.reminders.preferences.text_index=2;const confirmed=reminderPreferences(data.reminders.preferences),calls=[];
    const m=mount(data,{api:async(path,method,body)=>{calls.push([path,method,body]);return {...data.reminders,preferences:{...body}};}});
    m.focus.at=m.field(key);const work=m.change(key,values[key]);assert.equal(m.saved[key].textContent,'Saving…');await work;
    assert.equal(calls.length,1,key);assert.deepEqual(calls[0],['reminders','PUT',{...confirmed,[key]:values[key]}],key);
    assert.deepEqual(Object.keys(calls[0][2]).sort(),[...REMINDER_FIELDS].sort());assert.equal(calls[0][2].text_index,2);
    assert.equal(m.saved[key].textContent,'Saved',key);assert.equal(m.errors[key].textContent,'');assert.equal(shownSaved(m),1);
    assert.equal(data.reminders.preferences[key],values[key]);
    // Focus stays on the control: nothing is disabled or redrawn during autosave.
    assert.equal(m.focus.at,m.field(key));assert.ok(m.fields.every(f=>f.disabled!==true));
  }
});
test('saves run one at a time; each later save starts from the newly confirmed values',BIND,async()=>{
  const data=reminderFixture('settings-on'),h=heldApi(data),body=i=>h.calls[i].body;
  try{
    const m=mount(data,{api:h.api});
    const first=m.change('lead_minutes',60),second=m.change('again',0),third=m.change('lead_minutes',0);
    await tick();assert.equal(h.calls.length,1);assert.equal(body(0).lead_minutes,60);assert.equal(body(0).again,1);
    h.next();await first;await tick();assert.equal(h.calls.length,2);assert.deepEqual(body(1),{...body(0),again:0});
    assert.equal(m.saved.lead_minutes.textContent,'Saving…');
    h.next();await second;await tick();assert.equal(h.calls.length,3);assert.deepEqual(body(2),{...body(1),lead_minutes:0});
    h.next();await third;
    assert.equal(m.saved.lead_minutes.textContent,'Saved');assert.equal(shownSaved(m),1);assert.equal(m.field('lead_minutes').value,'0');
    assert.deepEqual(reminderPreferences(data.reminders.preferences),body(2));
  }finally{h.open();}
  // A plan switch waits in the same queue behind a preference save.
  const data2=reminderFixture('settings-on'),h2=heldApi(data2);
  try{
    const m2=mount(data2,{api:h2.api}),paths=()=>h2.calls.map(c=>c.path);
    const save=m2.change('supply_low',1);m2.rows[0].input.checked=false;const switched=m2.rows[0].input.listeners.change();
    await tick();assert.deepEqual(paths(),['reminders']);h2.next();await save;await tick();
    assert.deepEqual(paths(),['reminders','plan-reminders/'+m2.rows[0].dataset.planId]);h2.next();await switched;
  }finally{h2.open();}
});
test('a refused change shows its error next to its control and returns to the confirmed value; later changes still save',BIND,async()=>{
  const data=reminderFixture('settings-on'),calls=[];
  const m=mount(data,{api:async(path,method,body)=>{calls.push(body);if(calls.length===1)throw Object.assign(new Error('Choose Push, Email or both.'),{status:400});return {...data.reminders,preferences:{...body}};}});
  await m.change('channel','both');
  assert.equal(m.errors.channel.textContent,'Choose Push, Email or both.');assert.equal(m.saved.channel.textContent,'');assert.equal(m.field('channel').value,'push');
  for(const key of PREFERENCE_CONTROLS.filter(k=>k!=='channel'))assert.equal(m.errors[key].textContent,'',key);
  await m.change('coach_changes',0);assert.equal(calls.length,2);assert.equal(calls[1].channel,'push');assert.equal(m.saved.coach_changes.textContent,'Saved');
});
test('an unknown outcome says Change not confirmed next to its control, keeps the choice shown and sends nothing more',BIND,async()=>{
  for(const failure of [new Error('Offline'),Object.assign(new Error('Server error'),{status:503})]){
    const data=reminderFixture('settings-on'),calls=[];
    const m=mount(data,{api:async(path,method,body)=>{calls.push(body);throw failure;}});
    await m.change('supply_low',1);
    assert.equal(m.errors.supply_low.textContent,REMINDER_UNCONFIRMED);assert.equal(m.saved.supply_low.textContent,'');assert.equal(m.field('supply_low').checked,true);
    assert.equal(data.reminders.preferences.supply_low,0);
    await m.change('coach_changes',0);assert.equal(calls.length,1);assert.equal(m.errors.coach_changes.textContent,REMINDER_UNCONFIRMED);
  }
  // A stale view saves nothing, and a save that returns into a stale view claims nothing.
  const data=reminderFixture('settings-on'),calls=[];let current=false;
  const m=mount(data,{api:async(path,method,body)=>{calls.push(body);current=false;return {...data.reminders,preferences:{...body}};},current:()=>current});
  await m.change('again',0);assert.equal(calls.length,0);
  current=true;await m.change('again',0);assert.equal(calls.length,1);assert.notEqual(m.saved.again.textContent,'Saved');
});
test('push warning states: no device on, another device on, Push and email, unavailable, iPhone, blocked and push not set up',()=>{
  const base=()=>reminderFixture('settings-device-not-on'),device=html=>html.match(/<div data-reminder-slot="device">([\s\S]*?)<\/div><div data-reminder-slot="limit">/)[1];
  const none=device(renderReminders(base()));
  assert.match(none,/^<div class="reminder-device reminder-warning"><p><strong>Push is not on for this device\.<\/strong> No device gets push yet, so nothing will reach you\. Turn it on here, or choose Email\.<\/p><button class="primary" type="button" data-reminder-device="on">Turn on push on this device<\/button><p class="form-error" role="alert" data-reminder-error="device"><\/p><p class="fine">Your browser will then ask to allow notifications\.<\/p><\/div>$/);
  const other=base();other.reminders.devices=['phone'];assert.match(device(renderReminders(other)),/Push is not on for this device\.<\/strong> Your other device still gets push\./);
  other.reminders.devices=['phone','tablet'];assert.match(device(renderReminders(other)),/Your other devices still get push\./);
  const both=base();both.reminders.preferences.channel='both';assert.match(device(renderReminders(both)),/Push is not on for this device\.<\/strong> Email still reaches you\.<\/p><button class="primary"/);
  // Nothing switched on: the plain device line, no warning.
  const quiet=base();Object.assign(quiet.reminders.preferences,{enabled:0,coach_changes:0,supply_low:0});
  assert.equal(device(renderReminders(quiet)),'<div class="reminder-device"><p><strong>This device:</strong> push is off.</p><button type="button" data-reminder-device="on">Turn on push on this device</button><p class="form-error" role="alert" data-reminder-error="device"></p></div>');
  for(const key of ['coach_changes','supply_low']){const one={...quiet,reminders:{...quiet.reminders,preferences:{...quiet.reminders.preferences,[key]:1}}};assert.match(device(renderReminders(one)),/reminder-warning/,key);}
  const as=(state,patch={})=>{const d=base();d.reminder_device=state;Object.assign(d.reminders.preferences,patch);return device(renderReminders(d));};
  assert.equal(as(pushAvailability({})),'<div class="reminder-device reminder-warning"><p><strong>Push does not work in this browser.</strong> This device gets no push. Choose Email, or turn on push on another device.</p></div>');
  assert.match(as(pushAvailability({}),{channel:'both'}),/Push does not work in this browser\.<\/strong> This device gets no push\. Email still reaches you\.<\/p>/);
  const iphone=pushAvailability({navigator:{userAgent:'iPhone',serviceWorker:{}},isSecureContext:true,PushManager:{},Notification:{permission:'default'}});
  assert.equal(as(iphone),"<div class=\"reminder-device reminder-warning\"><p><strong>This device can't get push yet.</strong> On iPhone or iPad, add Peakfade to the Home Screen first, then open it there to turn on push.</p></div>");
  const denied={state:'denied',message:'Blocked'};
  assert.equal(as(denied),"<div class=\"reminder-device reminder-warning\"><p><strong>Push is blocked in this browser.</strong> This device gets no push. Allow notifications for Peakfade in this browser's settings, or choose Email.</p></div>");
  assert.equal(as(denied,{channel:'both'}),"<div class=\"reminder-device reminder-warning\"><p><strong>Push is blocked in this browser.</strong> This device gets no push. Email still reaches you.</p><p class=\"fine\">To use push here, allow notifications for Peakfade in this browser's settings.</p></div>");
  const unset=base();unset.reminders.vapid_public_key=null;
  assert.equal(device(renderReminders(unset)),'<div class="reminder-device reminder-warning"><p><strong>Push is not set up yet.</strong> Nothing is sent by push for now. Choose Email to get reminders.</p></div>');
  // This device on: never a warning, and the button turns push off.
  assert.equal(device(renderReminders(reminderFixture('settings-on'))),'<div class="reminder-device"><p><strong>This device:</strong> push is on.</p><button type="button" data-reminder-device="off">Turn off push on this device</button><p class="form-error" role="alert" data-reminder-error="device"></p></div>');
  for(const state of [pushAvailability({}),iphone,denied])assert.doesNotMatch(as(state),/data-reminder-device=/);
});
test('blocks are hidden when they do not apply: dose details while off, push parts with Email only; autosave shows and hides them in place',BIND,async()=>{
  const off=renderReminders(reminderFixture('settings-off'));
  assert.match(off,/<div data-reminder-dose hidden>/);assert.match(off,/<div data-reminder-details>/);
  const email=renderReminders(reminderFixture('settings-email'),{now:FIXTURE_NOW});
  assert.match(email,/<div data-reminder-slot="device"><\/div>/);assert.match(email,/<div data-reminder-details hidden>/);assert.doesNotMatch(email,/lock-note|reminder-device/);
  assert.match(email,/<div class="mail-note"><p><strong>Peakfade reminder<\/strong><\/p><p>Something you planned is due<\/p><p><span class="mail-link">Open Peakfade<\/span><\/p><\/div><p class="fine">Emails always use this neutral text\. Next reminder: /);
  const data=reminderFixture('settings-off'),m=mount(data);
  assert.equal(m.dose.hidden,true);m.focus.at=m.field('enabled');await m.change('enabled',1);assert.equal(m.dose.hidden,false);assert.equal(m.focus.at,m.field('enabled'));
  assert.match(m.slots.device.innerHTML,/Push is not on for this device/);assert.equal(m.device.primary,true);
  await m.change('channel','email');assert.equal(m.slots.device.innerHTML,'');assert.equal(m.details.hidden,true);assert.equal(m.device,null);
  assert.match(m.slots.preview.innerHTML,/class="mail-note"/);assert.doesNotMatch(m.slots.preview.innerHTML,/lock-note/);
  await m.change('channel','both');assert.equal(m.details.hidden,false);assert.match(m.slots.preview.innerHTML,/<p class="preview-label">Push<\/p><div class="lock-note">[\s\S]*<p class="preview-label">Email<\/p><div class="mail-note">/);
  await m.change('enabled',0);assert.equal(m.dose.hidden,true);
  // 95a: Email only hides the push block, but an existing subscription stays.
  const on=reminderFixture('settings-on'),calls=[],m2=mount(on,{api:async(path,method,body)=>{calls.push(path);return {...on.reminders,preferences:{...body}};}});
  await m2.change('channel','email');assert.deepEqual(calls,['reminders']);assert.equal(m2.slots.device.innerHTML,'');
});
test('preview texts equal pushMessage and reminderEmail output, including the stored text_index and the details switch',()=>{
  for(const [kind,text_index,full_details] of [['settings-on',0,0],['settings-on',2,0],['settings-device-not-on',1,1],['settings-no-push',0,0],['settings-email',1,1]]){
    const data=reminderFixture(kind);Object.assign(data.reminders.preferences,{text_index,full_details});
    const prefs=reminderPreferences(data.reminders.preferences),v=reminderPreview(data,prefs,FIXTURE_NOW),n=v.next,plan=data.plans.find(p=>p.id===n.plan_id);
    const medicine=data.choices.find(c=>c.id===plan.medication_id).name,o={dose:plan.dose,scheduled_at:n.at,event_key:'preview'};
    for(const job of [{...o,kind:'reminder'},{...o,kind:'again'}])assert.equal(v.push,pushMessage(job,prefs,{medicine,time_format:data.settings.time_format,timezone:plan.timezone}).body,kind);
    assert.equal(v.push,full_details?`${pushName(medicine)} ${plan.dose} mg at 17:00. Did you take it?`:REMINDER_TEXTS[text_index]);
    for(const mailKind of ['reminder','again']){
      const mail=reminderEmail('alex@example.test',mailKind,prefs,'https://app.peakfade.com/');
      assert.equal(mail.subject,v.email.subject);assert.ok(mail.text_body.startsWith(v.email.body+'\n'));assert.ok(mail.html_body.startsWith(`<p>${v.email.body}</p>`));
    }
    assert.equal(v.email.body,REMINDER_TEXTS[text_index]);
    const html=renderReminders(data,{now:FIXTURE_NOW});
    if(prefs.channel!=='email')assert.match(html,new RegExp(`<p class="lock-head"><strong>Peakfade</strong><span>[^<]+</span></p><p>${v.push.replace(/(\d) mg\b/g,'$1\u00a0mg').replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}</p>`));
    if(prefs.channel!=='push')assert.match(html,new RegExp(`<p><strong>Peakfade reminder</strong></p><p>${v.email.body}</p>`));
  }
  assert.equal(PREVIEW_AGAIN_MS,AGAIN_MS);
  // The next reminder line: day, time, medicine, lead and the extra reminder.
  const data=reminderFixture('settings-on'),html=renderReminders(data,{now:FIXTURE_NOW}),v=reminderPreview(data,data.reminders.preferences,FIXTURE_NOW);
  assert.equal(v.next.due,v.next.at-15*60000);assert.equal(v.next.again,v.next.at+AGAIN_MS);
  assert.match(html,new RegExp(`Next reminder: Fri 15 Mar at 16:45 \\(${v.next.medicine.replace(' mg','\u00a0mg')}, 15 minutes before\\)\\. Again at 19:00 if you haven't answered\\. The words are exact; the look depends on your phone\\.`));
  // Switched-off plans are left out of the preview.
  const fewer=reminderFixture('settings-on');for(const p of fewer.reminders.plans)if(p.plan_id!=='usage-plan')p.enabled=0;assert.equal(reminderPreview(fewer,fewer.reminders.preferences,FIXTURE_NOW).next.plan_id,'usage-plan');
  for(const p of fewer.reminders.plans)p.enabled=0;assert.equal(reminderPreview(fewer,fewer.reminders.preferences,FIXTURE_NOW).next,null);
  assert.match(renderReminders(fewer,{now:FIXTURE_NOW}),/No dose is planned in the next 60 days\.<\/p>/);
});
test('text_index stays as stored: no choice is offered, the preview shows it and every save sends it back unchanged',BIND,async()=>{
  const data=reminderFixture('settings-on');data.reminders.preferences.text_index=1;
  const html=renderReminders(data,{now:FIXTURE_NOW});assert.doesNotMatch(html,/text_index|Reminder text/);assert.match(html,/<p>Reminder from Peakfade<\/p>/);
  const bodies=[],m=mount(data,{api:async(path,method,body)=>{bodies.push(body);return {...data.reminders,preferences:{...body}};}});
  await m.change('full_details',1);await m.change('channel','both');await m.change('full_details',0);
  assert.deepEqual(bodies.map(b=>b.text_index),[1,1,1]);assert.match(m.slots.preview.innerHTML,/<p>Reminder from Peakfade<\/p>/);
});
test('turning push on or off on this device keeps its endpoint and shows a failure next to the button',BIND,async()=>{
  const data=reminderFixture('settings-off'),calls=[],m=mount(data,{api:async(...args)=>{calls.push(args);return {};}});
  const button=m.device;assert.equal(button.dataset.reminderDevice,'on');await button.onclick();
  assert.equal(m.errors.device.textContent,'Push is not available in this browser on this device. You can use Email.');assert.equal(calls.length,0);assert.equal(button.disabled,false);
  assert.equal(pushAvailability({}).reason,'browser');assert.equal(pushAvailability({navigator:{userAgent:'iPhone',serviceWorker:{}},isSecureContext:true,PushManager:{},Notification:{permission:'default'}}).reason,'home-screen');
});
