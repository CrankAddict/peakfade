import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { pushServiceKind,pushEndpoint } from '../server/web-push.js';
import { PUSH_DEVICE_LABELS,pushDeviceLabel,REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { renderReminders,bindReminders,readPushDevice,REMINDER_UNCONFIRMED } from '../public/lib/reminders-ui.js';
import { renderSettings } from '../public/lib/render.js';
import { reminderFixture,REMINDER_VARIANTS } from '../scripts/reminders-fixtures.mjs';
import { FIXTURE_NOW } from '../scripts/fixtures.mjs';
// Push devices 101a: Settings lists the account's other push devices by browser
// family and date added, each with Remove. Everything here is synthetic.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const BIND={timeout:10000};
const rowsOf=html=>[...html.matchAll(/data-push-device="([^"]+)"/g)].map(m=>m[1]);
const fixture=(kind,ids)=>{
  const data=reminderFixture(kind);
  if(ids){data.reminders.device_list=data.reminders.device_list.filter(d=>ids.includes(d.id));data.reminders.devices=data.reminders.device_list.map(d=>d.id);}
  return data;
};
// A small element tree built from the real rendered markup: selectors, text,
// focus, removal and innerHTML replacement, enough to tell an in-place update
// from a redraw. It models no layout and no browser events.
const VOID=new Set(['area','br','col','embed','hr','img','input','link','meta','source','track','wbr']);
const TOKEN=/<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*"[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
function createDom() {
  const doc={activeElement:null};
  const serialize=n=>n.tag?`<${n.tag}${[...n.attrs].map(([k,v])=>v===''?` ${k}`:` ${k}="${v}"`).join('')}>${VOID.has(n.tag)?'':n.children.map(serialize).join('')+`</${n.tag}>`}`:n.text;
  const compound=(el,selector)=>{
    const m=/^([a-z][\w-]*)?((?:[#.][\w-]+|\[[^\]]+\])*)$/i.exec(selector);if(!m)throw new Error('Unsupported selector: '+selector);
    if(m[1]&&el.tag!==m[1].toLowerCase())return false;
    return (m[2].match(/[#.][\w-]+|\[[^\]]+\]/g)??[]).every(part=>{
      if(part[0]==='#')return el.attrs.get('id')===part.slice(1);
      if(part[0]==='.')return (el.attrs.get('class')??'').split(/\s+/).includes(part.slice(1));
      const a=/^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);if(!a)throw new Error('Unsupported selector: '+selector);
      return el.attrs.has(a[1])&&(a[2]===undefined||el.attrs.get(a[1])===a[2]);
    });
  };
  const matches=(el,selector)=>selector.split(',').some(one=>{
    const parts=one.split('>').map(p=>p.trim());let node=el;
    if(!compound(node,parts.at(-1)))return false;
    for(const part of parts.slice(0,-1).reverse()){node=node.parent;if(!node?.tag||!compound(node,part))return false;}
    return true;
  });
  function parse(html,parent) {
    const top={children:[]},stack=[top];
    for(const m of html.matchAll(TOKEN)){
      const host=stack.at(-1);
      if(m[5]!==undefined)host.children.push({text:m[5]});
      else if(m[1]){const at=stack.findLastIndex(n=>n.tag===m[1].toLowerCase());if(at>0)stack.length=at;}
      else if(m[2]){
        const el=make(m[2].toLowerCase(),new Map([...m[3].matchAll(/([^\s=]+)(?:\s*=\s*"([^"]*)")?/g)].map(a=>[a[1].toLowerCase(),a[2]??''])));
        host.children.push(el);if(!m[4]&&!VOID.has(el.tag))stack.push(el);
      }
    }
    const adopt=(node,owner)=>{node.parent=owner;for(const child of node.children??[])adopt(child,node);};
    for(const node of top.children)adopt(node,parent);
    return top.children;
  }
  function make(tag,attrs=new Map()) {
    const el={tag,attrs,children:[],parent:null,listeners:{},disabled:false,
      get dataset(){return Object.fromEntries([...this.attrs].filter(([k])=>k.startsWith('data-')).map(([k,v])=>[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase()),v]));},
      get hidden(){return this.attrs.has('hidden');},set hidden(value){if(value)this.attrs.set('hidden','');else this.attrs.delete('hidden');},
      get innerHTML(){return this.children.map(serialize).join('');},
      set innerHTML(html){for(const child of this.children)child.parent=null;this.children=parse(String(html),this);},
      get textContent(){return this.children.map(c=>c.tag?c.textContent:c.text).join('');},
      set textContent(value){for(const child of this.children)child.parent=null;this.children=value===''?[]:[{text:String(value),parent:this}];},
      querySelectorAll(selector){const out=[],walk=node=>{for(const child of node.children)if(child.tag){if(matches(child,selector))out.push(child);walk(child);}};walk(this);return out;},
      querySelector(selector){return this.querySelectorAll(selector)[0]??null;},
      contains(node){for(let at=node;at;at=at.parent)if(at===this)return true;return false;},
      remove(){if(this.parent){this.parent.children=this.parent.children.filter(child=>child!==this);this.parent=null;}},
      addEventListener(name,listener){this.listeners[name]=listener;},
      focus(){doc.activeElement=this;},
    };
    if(tag==='input'||tag==='select')Object.defineProperties(el,{
      type:{get(){return tag==='select'?'select-one':this.attrs.get('type')??'text';}},
      name:{get(){return this.attrs.get('name')??'';}},
      checked:{get(){return this._checked??this.attrs.has('checked');},set(value){this._checked=Boolean(value);}},
      value:{get(){const options=this.querySelectorAll('option');return tag==='select'?(options.find(o=>o.attrs.has('selected'))??options[0])?.attrs.get('value')??'':this.attrs.get('value')??'';},
        set(value){for(const o of this.querySelectorAll('option'))if(o.attrs.get('value')===String(value))o.attrs.set('selected','');else o.attrs.delete('selected');}},
    });
    return el;
  }
  return {doc,make};
}
function mountPanel(data,{api=async()=>({deleted:true}),current=()=>true,now=FIXTURE_NOW}={}) {
  const dom=createDom(),root=dom.make('div');root.innerHTML=renderReminders(data,{now});
  bindReminders(root,{data,api,current,now:()=>now,scope:{document:dom.doc},reload:()=>assert.fail('Remove and autosave never redraw the page')});
  const panel=root.querySelector('#reminders'),all=selector=>panel.querySelectorAll(selector);
  return {dom,panel,one:selector=>panel.querySelector(selector),all,rows:()=>all('[data-push-device]').map(r=>r.dataset.pushDevice),
    row:id=>all('[data-push-device]').find(r=>r.dataset.pushDevice===id),remove:id=>all('[data-reminder-remove]').find(b=>b.dataset.reminderRemove===id),
    field:name=>panel.querySelector(`[data-reminder-field="${name}"]`),message:()=>panel.querySelector('.reminder-device>p')?.textContent??''};
}
// Answers are held until released; every test opens it in a finally block so
// the shared save queue can never stay waiting after a failed assertion.
function held(answer) {
  const calls=[],waiting=[];let open=false;
  const api=(path,method,body)=>{calls.push({path,method,body});return new Promise((resolve,reject)=>{const settle=()=>{try{resolve(answer(path,method,body));}catch(error){reject(error);}};if(open)settle();else waiting.push(settle);});};
  return {api,calls,next:()=>waiting.shift()?.(),open:()=>{open=true;while(waiting.length)waiting.shift()();}};
}
test('browser family comes from the push service host alone; any other host is Another browser',()=>{
  const cases=[['https://fcm.googleapis.com/fcm/send/synthetic','google'],['https://updates.push.services.mozilla.com/wpush/v2/synthetic','mozilla'],['https://eu-west.push.services.mozilla.com/synthetic','mozilla'],
    ['https://web.push.apple.com/synthetic','apple'],['https://wns2-par02p.notify.windows.com/w/?token=synthetic','microsoft'],
    ['https://push.example.test/synthetic','other'],['https://fcm.googleapis.com.example.test/synthetic','other'],['https://evilweb.push.apple.com/synthetic','other'],
    ['https://notify.windows.com.example.test/synthetic','other'],['not a url','other'],['','other'],[null,'other']];
  for(const [endpoint,kind] of cases){
    assert.equal(pushServiceKind(endpoint),kind,String(endpoint));
    // The same hosts pushEndpoint accepts for a new subscription; any other kind can only be an older row.
    if(kind==='other')assert.throws(()=>pushEndpoint(endpoint),String(endpoint));else assert.doesNotThrow(()=>pushEndpoint(endpoint),endpoint);
  }
  assert.deepEqual(PUSH_DEVICE_LABELS,{google:'Chrome or Android',mozilla:'Firefox',apple:'Safari, iPhone or iPad',microsoft:'Edge',other:'Another browser'});
  for(const kind of Object.keys(PUSH_DEVICE_LABELS))assert.equal(pushDeviceLabel(kind),PUSH_DEVICE_LABELS[kind]);
  for(const kind of ['future-service','',undefined,null,'toString','__proto__'])assert.equal(pushDeviceLabel(kind),'Another browser',String(kind));
});
const BASE=Date.parse('2030-03-14T12:00:00Z');
const pub='BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const priv='yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const keys={p256dh:'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',auth:'BTBZMqHH6r4Tts7J_aSIgg'};
async function server(t) {
  const DB=database();t.after(()=>DB.close());let time=BASE;
  const env={DB,SMTP2GO_API_KEY:'synthetic-test',COACH_APP_ROOT:'https://app.peakfade.com/',VAPID_PUBLIC_KEY:pub,VAPID_PRIVATE_KEY:priv,VAPID_SUBJECT:'mailto:support@peakfade.com'};
  const app=createApp({authenticate:async()=>({email:'owner@example.test',verified:true}),now:()=>time,reminderFetch:async()=>assert.fail('Nothing is sent here')});
  const api=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
    const raw=await response.text();return {status:response.status,raw,data:JSON.parse(raw)};
  };
  assert.equal((await api('bootstrap')).status,200);
  return {DB,api,uid:DB.sqlite.prepare('SELECT user_id FROM users').get().user_id,later:ms=>{time+=ms;}};
}
test('reminder state adds device_list (id, family, date added), never an endpoint or key; devices and export stay as they were',async t=>{
  const h=await server(t);
  const apple=await h.api('push-subscriptions','POST',{endpoint:'https://web.push.apple.com/synthetic-apple',keys});assert.equal(apple.status,200,apple.raw);
  h.later(60000);
  const firefox=await h.api('push-subscriptions','POST',{endpoint:'https://updates.push.services.mozilla.com/wpush/v2/synthetic-firefox',keys});assert.equal(firefox.status,200,firefox.raw);
  // An older row from a service no longer accepted still lists, as Another browser.
  h.DB.sqlite.prepare('INSERT INTO push_subscriptions VALUES(?,?,?,?,?,?,?)').run(h.uid,'legacy','https://push.example.test/synthetic-legacy',keys.p256dh,keys.auth,null,BASE-86400000);
  const expected=[{id:'legacy',kind:'other',created_at:BASE-86400000},{id:apple.data.id,kind:'apple',created_at:BASE},{id:firefox.data.id,kind:'mozilla',created_at:BASE+60000}];
  for(const reply of [await h.api('reminders'),await h.api('reminders','PUT',{...REMINDER_DEFAULTS,channel:'push'})]){
    assert.equal(reply.status,200,reply.raw);
    assert.deepEqual(reply.data.device_list,expected);assert.deepEqual(reply.data.devices,expected.map(d=>d.id));
    assert.deepEqual(Object.keys(reply.data).sort(),['device_list','devices','email_capped','plans','preferences','vapid_public_key']);
    for(const d of reply.data.device_list)assert.deepEqual(Object.keys(d).sort(),['created_at','id','kind']);
    assert.doesNotMatch(reply.raw,/synthetic-(?:apple|firefox|legacy)|push\.example|web\.push\.apple|mozilla\.com|endpoint|p256dh|"auth"|BCVxsr7N|BTBZMqHH|session_hash/);
  }
  assert.equal((await h.api('push-subscriptions/'+apple.data.id,'DELETE')).status,200);
  const after=await h.api('reminders');
  assert.deepEqual(after.data.device_list,expected.filter(d=>d.id!==apple.data.id));assert.deepEqual(after.data.devices,['legacy',firefox.data.id]);
  const exported=await h.api('export/data.json');assert.equal(exported.status,200);
  assert.doesNotMatch(exported.raw,/device_list|synthetic-(?:apple|firefox|legacy)|push\.example|mozilla\.com|p256dh|session_hash/);
});
test('API, MCP and export code never reaches device details: only the owner reminders route builds them',()=>{
  const files=[],walk=dir=>{for(const entry of readdirSync(dir,{withFileTypes:true})){const url=new URL(entry.name+(entry.isDirectory()?'/':''),dir);if(entry.isDirectory())walk(url);else if(entry.name.endsWith('.js'))files.push(url);}};
  walk(new URL('../server/',import.meta.url));assert.ok(files.length>40);
  for(const url of files){
    const name=url.pathname.split('/server/').at(-1),source=readFileSync(url,'utf8');
    if(!['reminders.js','web-push.js'].includes(name))assert.doesNotMatch(source,/device_list|pushServiceKind/,name);
    if(!['reminders.js','reminders-api.js'].includes(name))assert.doesNotMatch(source,/\breminderState\b/,name);
  }
});
test('this device, while on, carries its id so the list can leave it out',async()=>{
  const storage=new Map([['peakfade.push-device','device-1']]),registration={active:true,pushManager:{getSubscription:async()=>({})}};
  const scope={isSecureContext:true,PushManager:{},navigator:{userAgent:'Desktop',serviceWorker:{getRegistration:async()=>registration}},Notification:{permission:'granted'},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}};
  assert.deepEqual(await readPushDevice({devices:['device-1','device-2']},scope),{state:'on',message:'Push is on for this device.',id:'device-1'});
  assert.equal((await readPushDevice({devices:['device-2']},scope)).state,'off');
});
test('the list names other devices by family and date added, leaves this device out and shows while this device is on',()=>{
  const html=renderReminders(fixture('devices-on-one'),{now:FIXTURE_NOW});
  assert.match(html,/<strong>This device:<\/strong> push is on\.<\/p><button type="button" data-reminder-device="off">Turn off push on this device<\/button>/);
  assert.match(html,/<div data-reminder-slot="device">[\s\S]*?<\/div><\/div><div data-reminder-slot="devices"><div class="reminder-others"><h4>Other devices with push<\/h4><ul class="reminder-other-list"><li class="reminder-other" data-push-device="synthetic-firefox"><div class="reminder-other-row"><span>Firefox · added 3 Mar 2030<\/span><button type="button" data-reminder-remove="synthetic-firefox" aria-label="Remove Firefox, added 3 Mar 2030">Remove<\/button><\/div><p class="reminder-saved" role="status" aria-live="polite"><\/p><p class="form-error" role="alert"><\/p><\/li><\/ul><p class="fine">Remove stops push to that device until push is turned on there again\.<\/p><\/div><\/div><p class="reminder-saved" role="status" aria-live="polite" data-reminder-saved="devices"><\/p><div data-reminder-slot="limit">/);
  assert.deepEqual(rowsOf(html),['synthetic-firefox']);assert.doesNotMatch(html,/="this-device"/);
  // With this device off, every subscription counts as another device, as the sentence counts them.
  const off=fixture('devices-on-one');off.reminder_device={state:'off',message:'Push is off on this device.'};
  assert.deepEqual(rowsOf(renderReminders(off)),['this-device','synthetic-firefox']);assert.match(renderReminders(off),/Your other devices still get push\./);
  // Only this device, or push not set up: no list (and no slot without another device), as before.
  assert.doesNotMatch(renderReminders(fixture('devices-on-one',['this-device'])),/data-reminder-slot="devices"|reminder-others|data-reminder-saved="devices"/);
  const unset=fixture('devices-on-one');unset.reminders.vapid_public_key=null;assert.deepEqual(rowsOf(renderReminders(unset)),[]);
  // The date follows the Settings time zone; an unknown family code reads as another browser.
  const zone=fixture('devices-on-one');zone.settings.timezone='Pacific/Auckland';zone.reminders.device_list[1]={id:'synthetic-firefox',kind:'future-service',created_at:Date.parse('2030-03-03T12:00:00Z')};
  assert.match(renderReminders(zone,{now:FIXTURE_NOW}),/<span>Another browser · added 4 Mar 2030<\/span><button type="button" data-reminder-remove="synthetic-firefox" aria-label="Remove Another browser, added 4 Mar 2030">/);
  assert.deepEqual([...renderReminders(fixture('devices-off-several'),{now:FIXTURE_NOW}).matchAll(/<div class="reminder-other-row"><span>([^<]+)<\/span>/g)].map(m=>m[1]),
    ['Safari, iPhone or iPad · added 3 Nov 2029','Edge · added 20 Feb 2030','Firefox · added 3 Mar 2030','Another browser · added 10 Mar 2030']);
  for(const kind of ['devices-on-one','devices-off-several'])for(const b of renderReminders(fixture(kind)).matchAll(/<button\b[^>]*>/g))assert.match(b[0],/type="button"/);
});
test('wording with one and with two or more other devices, also when this browser is blocked or unsupported',()=>{
  const one=renderReminders(fixture('devices-removed'),{now:FIXTURE_NOW}),two=renderReminders(fixture('devices-off-several',['synthetic-apple','synthetic-firefox']),{now:FIXTURE_NOW}),four=renderReminders(fixture('devices-off-several'),{now:FIXTURE_NOW});
  assert.match(one,/<strong>Push is not on for this device\.<\/strong> Your other device still gets push\.<\/p>/);assert.deepEqual(rowsOf(one),['synthetic-firefox']);
  assert.match(two,/<strong>Push is not on for this device\.<\/strong> Your other devices still get push\.<\/p>/);assert.equal(rowsOf(two).length,2);
  assert.match(four,/Your other devices still get push\./);assert.equal(rowsOf(four).length,4);
  for(const html of [one,two,four])assert.match(html,/<h4>Other devices with push<\/h4>[\s\S]*<p class="fine">Remove stops push to that device until push is turned on there again\.<\/p>/);
  for(const state of [{state:'denied',message:'Blocked'},{state:'unavailable',reason:'browser',message:'Unavailable'}]){
    for(const [ids,text] of [[['synthetic-firefox'],'Your other device still gets push.'],[['synthetic-apple','synthetic-firefox'],'Your other devices still get push.']]){
      const d=fixture('devices-off-several',ids);d.reminder_device=state;const html=renderReminders(d);
      assert.ok(html.includes(text),state.state);assert.deepEqual(rowsOf(html),ids);
    }
  }
});
test('coach view shows nothing; with Email only the list stays hidden, and autosave hides and shows it in place',BIND,async()=>{
  for(const role of ['watch','planning']){
    const d={...fixture('devices-on-one'),view_context:{role}};assert.equal(renderReminders(d),'');
    assert.doesNotMatch(renderSettings(d),/reminder-others|data-reminder-remove|data-push-device|Other devices with push/);
    bindReminders({querySelector:()=>assert.fail('Coach view binds nothing')},{data:d,api:()=>assert.fail('Coach view sends nothing')});
  }
  const email=fixture('devices-off-several');email.reminders.preferences.channel='email';const html=renderReminders(email,{now:FIXTURE_NOW});
  assert.match(html,/<div data-reminder-slot="device"><\/div><div data-reminder-slot="devices"><\/div>/);assert.doesNotMatch(html,/reminder-others|data-reminder-remove|data-push-device/);
  const data=fixture('devices-on-one'),calls=[];
  const m=mountPanel(data,{api:async(path,method,body)=>{calls.push(path);return path==='reminders'?{...data.reminders,preferences:{...body}}:{deleted:true};}});
  const channel=m.field('channel');channel.value='email';await channel.listeners.change();
  assert.equal(m.one('[data-reminder-slot="device"]').innerHTML,'');assert.equal(m.one('[data-reminder-slot="devices"]').innerHTML,'');assert.deepEqual(m.rows(),[]);
  channel.value='both';await channel.listeners.change();assert.deepEqual(m.rows(),['synthetic-firefox']);assert.equal(m.field('channel'),channel);
  // The list drawn again by autosave is bound again.
  await m.remove('synthetic-firefox').onclick();
  assert.deepEqual(calls,['reminders','reminders','push-subscriptions/synthetic-firefox']);assert.deepEqual(m.rows(),[]);
});
test('Remove: one DELETE behind earlier saves in the shared queue, then Saved; only its row leaves and the sentence updates in place',BIND,async()=>{
  const data=fixture('devices-off-several',['synthetic-apple','synthetic-firefox']);
  const h=held((path,method,body)=>path==='reminders'?{...data.reminders,preferences:{...body}}:{deleted:true});
  try{
    const m=mountPanel(data,{api:h.api});
    assert.deepEqual(m.rows(),['synthetic-apple','synthetic-firefox']);assert.equal(m.message(),'Push is not on for this device. Your other devices still get push.');
    const kept={device:m.one('[data-reminder-device]'),message:m.one('.reminder-device>p'),list:m.one('.reminder-other-list'),firefox:m.remove('synthetic-firefox'),
      fields:m.all('[data-reminder-field]'),plans:m.all('[data-plan-id]').map(r=>r.querySelector('input')),preview:m.one('[data-reminder-slot="preview"]').children[0]};
    // A preference save already waiting keeps Remove behind it in the shared queue.
    const supply=m.field('supply_low');supply.checked=true;const save=supply.listeners.change();
    m.remove('synthetic-apple').focus();const removal=m.remove('synthetic-apple').onclick();
    assert.equal(m.row('synthetic-apple').querySelector('[role="status"]').textContent,'Saving…');
    await tick();assert.deepEqual(h.calls.map(c=>[c.path,c.method]),[['reminders','PUT']]);
    h.next();await save;await tick();
    assert.deepEqual(h.calls.map(c=>[c.path,c.method]),[['reminders','PUT'],['push-subscriptions/synthetic-apple','DELETE']]);assert.equal(h.calls[1].body,undefined);
    // Nothing changes before the answer.
    assert.deepEqual(m.rows(),['synthetic-apple','synthetic-firefox']);assert.equal(m.one('[data-reminder-saved="devices"]').textContent,'');
    h.next();await removal;
    assert.deepEqual(m.rows(),['synthetic-firefox']);assert.equal(m.message(),'Push is not on for this device. Your other device still gets push.');
    assert.equal(m.one('[data-reminder-saved="devices"]').textContent,'Saved');assert.equal(m.one('[data-reminder-saved="supply_low"]').textContent,'');
    assert.deepEqual(data.reminders.devices,['synthetic-firefox']);assert.deepEqual(data.reminders.device_list.map(d=>d.id),['synthetic-firefox']);
    // Nothing else is redrawn: the same elements stay, and focus moves to the next Remove.
    assert.equal(m.one('[data-reminder-device]'),kept.device);assert.equal(m.one('.reminder-device>p'),kept.message);
    assert.equal(m.one('.reminder-other-list'),kept.list);assert.equal(m.remove('synthetic-firefox'),kept.firefox);
    assert.ok(kept.plans.length>0);assert.ok(m.all('[data-reminder-field]').every((f,i)=>f===kept.fields[i]));assert.ok(m.all('[data-plan-id]').every((r,i)=>r.querySelector('input')===kept.plans[i]));
    assert.equal(m.one('[data-reminder-slot="preview"]').children[0],kept.preview);
    assert.equal(m.dom.doc.activeElement,kept.firefox);
    // The last other device: the list leaves, Saved stays, this device's button stays and takes focus.
    h.open();await kept.firefox.onclick();
    assert.deepEqual(m.rows(),[]);assert.equal(m.one('[data-reminder-slot="devices"]').innerHTML,'');assert.equal(m.one('[data-reminder-saved="devices"]').textContent,'Saved');
    assert.equal(m.message(),'Push is not on for this device. No device gets push yet, so nothing will reach you. Turn it on here, or choose Email.');
    assert.equal(m.one('[data-reminder-device]'),kept.device);assert.equal(m.one('.reminder-device>p'),kept.message);assert.equal(m.dom.doc.activeElement,kept.device);
    assert.deepEqual(h.calls.map(c=>c.path),['reminders','push-subscriptions/synthetic-apple','push-subscriptions/synthetic-firefox']);
  }finally{h.open();}
  // While this device is on, its box is untouched when the only other device goes.
  const on=fixture('devices-on-one'),m=mountPanel(on),box=m.one('.reminder-device'),button=m.one('[data-reminder-device]');
  await m.remove('synthetic-firefox').onclick();
  assert.deepEqual(m.rows(),[]);assert.equal(m.one('.reminder-device'),box);assert.equal(m.one('[data-reminder-device]'),button);assert.equal(m.message(),'This device: push is on.');
  assert.deepEqual(on.reminders.devices,['this-device']);
});
test('Remove refused shows the reason next to its button and can be tried again; an unknown outcome says Change not confirmed and sends nothing more',BIND,async()=>{
  for(const [failure,text,again] of [[Object.assign(new Error('Synthetic refusal.'),{status:409}),'Synthetic refusal.',true],[new Error('Offline'),REMINDER_UNCONFIRMED,false],[Object.assign(new Error('Server error'),{status:503}),REMINDER_UNCONFIRMED,false]]){
    const data=fixture('devices-unconfirmed'),calls=[];
    const m=mountPanel(data,{api:async(path,method)=>{calls.push([path,method]);if(path.endsWith('/synthetic-apple'))throw failure;return {deleted:true};}});
    const list=m.one('.reminder-other-list'),firefox=m.remove('synthetic-firefox');
    await m.remove('synthetic-apple').onclick();
    const row=m.row('synthetic-apple');
    assert.equal(row.querySelector('[role="alert"]').textContent,text,text);assert.equal(row.querySelector('[role="status"]').textContent,'');
    assert.equal(m.one('[data-reminder-saved="devices"]').textContent,'');assert.deepEqual(m.rows(),['synthetic-apple','synthetic-firefox']);
    assert.equal(m.one('.reminder-other-list'),list);assert.equal(m.remove('synthetic-firefox'),firefox);
    assert.deepEqual(data.reminders.devices,['synthetic-apple','this-device','synthetic-firefox']);assert.equal(data.reminders.device_list.length,3);
    // Refused: nothing was removed, so it may be tried again. Unknown: nothing more is sent for it.
    await m.remove('synthetic-apple').onclick();assert.equal(calls.length,again?2:1,text);assert.equal(m.row('synthetic-apple').querySelector('[role="alert"]').textContent,text);
    // Another device's Remove still works.
    await m.remove('synthetic-firefox').onclick();assert.deepEqual(m.rows(),['synthetic-apple']);assert.equal(m.one('[data-reminder-saved="devices"]').textContent,'Saved');
  }
  // A stale view sends nothing, and a removal answered into a stale view claims nothing.
  let live=false;const data=fixture('devices-on-one'),calls=[];
  const m=mountPanel(data,{api:async path=>{calls.push(path);live=false;return {deleted:true};},current:()=>live});
  await m.remove('synthetic-firefox').onclick();assert.equal(calls.length,0);
  live=true;await m.remove('synthetic-firefox').onclick();assert.equal(calls.length,1);
  assert.deepEqual(m.rows(),['synthetic-firefox']);assert.equal(m.one('[data-reminder-saved="devices"]').textContent,'');assert.deepEqual(data.reminders.devices,['this-device','synthetic-firefox']);
});
test('device-list previews: light and dark at phone and laptop widths; only those pages carry the push devices CSS',()=>{
  const kinds=['devices-on-one','devices-off-several','devices-unconfirmed','devices-removed'],variants=REMINDER_VARIANTS.filter(v=>kinds.includes(v.kind));
  assert.deepEqual(variants.map(v=>`${v.kind}-${v.width}-${v.theme}`),kinds.flatMap(kind=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>`${kind}-${width}-${theme}`))));
  const page=name=>read(`../../preview/reminders-${name}.html`);
  for(const v of variants){
    const html=page(`${v.kind}-${v.width}-${v.theme}`);
    assert.match(html,new RegExp(`--preview-width:${v.width}px`));assert.match(html,new RegExp(`data-theme="${v.theme}"`));
    assert.match(html,/<div class="reminder-others"><h4>Other devices with push<\/h4>/);assert.match(html,/\.reminders-panel \.reminder-other-row\{display:flex/);
    assert.doesNotMatch(html,/<script\b|<form\b|undefined|NaN|="this-device"/);
  }
  assert.match(page('devices-on-one-390-light'),/<strong>This device:<\/strong> push is on\.[\s\S]*<span>Firefox · added 3 Mar 2030<\/span>/);
  const several=page('devices-off-several-1280-dark');
  assert.match(several,/Your other devices still get push\./);assert.equal(rowsOf(several).length,4);
  for(const label of ['Safari, iPhone or iPad · added 3 Nov 2029','Edge · added 20 Feb 2030','Firefox · added 3 Mar 2030','Another browser · added 10 Mar 2030'])assert.ok(several.includes(`<span>${label}</span>`),label);
  assert.match(page('devices-unconfirmed-360-dark'),new RegExp(`data-push-device="synthetic-apple">[\\s\\S]*?<p class="form-error" role="alert">${REMINDER_UNCONFIRMED.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}</p></li>`));
  assert.match(page('devices-removed-1440-light'),/Your other device still gets push\.[\s\S]*data-reminder-saved="devices">Saved<\/p>/);
  for(const name of readdirSync(new URL('../../preview/',import.meta.url))){const html=read('../../preview/'+name);assert.equal(html.includes('/* Push devices: '),html.includes('class="reminder-others"'),name);}
});
