import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { database } from './d1.mjs';
import { mcpFixture,intent } from './mcp-fixtures.mjs';
import { allRights,keyOK } from './mcp-key-fixtures.mjs';
import { weight } from './api-write-fixtures.mjs';
import { createApp } from '../server/worker.js';
import { manageKeys,keySettings,lookupKey,KEY_PATTERN } from '../server/api-keys.js';
import { admitKeyRequest } from '../server/api-core.js';
import { hash } from '../server/own-login.js';
import { classifyOperation,OPERATION_CLASSES } from '../server/operation-inventory.js';
import { historyQuery,historyProjection } from '../server/change-history.js';
import { keyController,renderKeySettings,replaceable } from '../public/lib/api-keys-ui.js';
import { apiKeysFixture,API_KEYS_NOW } from '../scripts/api-keys-fixtures.mjs';
import { REPLACE_KEY_VARIANTS,replaceKeyFixture } from '../scripts/replace-key-fixtures.mjs';
const replace=(f,uid,id,body)=>manageKeys({request:new Request('https://app.peakfade.com/api/access-grants/'+id,{method:'POST'}),db:f.db,uid,id,body,at:f.now()});
const rights=(f,uid,id,body)=>manageKeys({request:new Request('https://app.peakfade.com/api/access-grants/'+id,{method:'PUT'}),db:f.db,uid,id,body,at:f.now()});
const admit=(f,key)=>admitKeyRequest({db:f.db,request:new Request('https://offline.invalid/v1/contexts',{headers:{Authorization:'Bearer '+key}}),now:f.now});
const snapshot=f=>JSON.stringify(['api_grants','api_key_secrets','api_grant_subjects','api_access_events'].map(t=>f.db.sqlite.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
const events=f=>f.db.sqlite.prepare('SELECT * FROM api_access_events ORDER BY occurred_at,rowid').all();

test('Replace swaps the secret in one batch: the old key is refused at once and the new key keeps name, rights, expiry and usage',async t=>{
  const f=await mcpFixture(t),k=await f.key('owner',{name:'Morning Shortcut',can_read:true,can_write:true,can_delete:false,expiry_date:'2026-12-01'});
  assert.equal((await admit(f,k.key)).status,200);
  const before=f.db.sqlite.prepare('SELECT * FROM api_grants').get(),secret=f.db.sqlite.prepare('SELECT * FROM api_key_secrets').get();
  const batch=f.db.batch,batches=[];f.db.batch=statements=>{batches.push(statements.map(s=>s.sql));return batch(statements);};
  const result=await replace(f,'owner',k.id,{action:'replace',version:1});f.db.batch=batch;
  assert.equal(batches.length,1,'one atomic batch');assert.ok(batches[0].some(s=>s.startsWith('UPDATE api_key_secrets'))&&batches[0].some(s=>s.startsWith('INSERT INTO api_access_events')));
  assert.equal(result.id,k.id);assert.match(result.key,KEY_PATTERN);assert.notEqual(result.key,k.key);assert.deepEqual(result.dropped,[]);
  assert.equal(f.db.sqlite.prepare('SELECT last_used_at FROM api_grants').get().last_used_at,null,'Last used restarts with the new key');
  assert.equal((await admit(f,k.key)).status,401);assert.equal(await lookupKey(f.db,k.key,f.now()),null);
  assert.equal((await admit(f,result.key)).status,200);
  const grants=f.db.sqlite.prepare('SELECT * FROM api_grants').all(),after=grants[0],secrets=f.db.sqlite.prepare('SELECT * FROM api_key_secrets').all();
  assert.equal(grants.length,1,'same key record, no second record');
  for(const field of ['id','name','can_read','can_write','can_delete','created_at','expires_at','revoked_at'])assert.equal(after[field],before[field],field);
  assert.equal(after.version,before.version+1);assert.equal(after.last_used_at,f.now(),'the new key sets Last used');
  assert.equal(secrets.length,1);assert.equal(secrets[0].key_hash,await hash(result.key));assert.notEqual(secrets[0].public_id,secret.public_id);assert.equal(secrets[0].display_suffix,secrets[0].public_id.slice(-6));
  assert.equal(f.db.sqlite.prepare('SELECT sum(admitted) AS n FROM api_usage_daily WHERE grant_id=?').get(k.id).n,2,'usage stays on the same key');
  const event=events(f).at(-1);assert.equal(event.label,'Morning Shortcut');assert.equal(event.action,'created');assert.equal(event.grant_id,k.id);
  assert.deepEqual(JSON.parse(event.before_json),{key_ending:secret.display_suffix,last_used_at:before.last_used_at});
  assert.deepEqual(JSON.parse(event.after_json),{replaced:true,key_ending:secrets[0].display_suffix,can_read:true,can_write:true,can_delete:false,people:['self'],dropped:[],expires_at:before.expires_at});
  assert.ok(!snapshot(f).includes(result.key),'only the fingerprint is stored');
  const settings=await keySettings(f.db,'owner',f.now());assert.equal(settings.grants[0].display_suffix,secrets[0].display_suffix);
  assert.equal(settings.events.filter(v=>JSON.parse(v.after_json??'{}').replaced).length,1,'Recent access changes receive the replacement');
});
test('A paused key stays paused, allowed people carry over and a withdrawn client is dropped, named and not restored later',async t=>{
  const f=await mcpFixture(t),kept=f.link('owner'),gone=f.link('other');
  f.db.sqlite.prepare("UPDATE coach_links SET shared_name='Sam' WHERE id=?").run(gone);
  const k=await f.key('coach',{name:'Coach Shortcut',people:['self','coach:'+kept,'coach:'+gone]});
  await rights(f,'coach',k.id,{version:1,can_read:false,can_write:false,can_delete:false});
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(gone);
  const result=await replace(f,'coach',k.id,{action:'replace',version:2});
  assert.deepEqual(result.dropped,[{context:'coach:'+gone,label:'Sam'}]);
  assert.deepEqual(f.db.sqlite.prepare('SELECT context FROM api_grant_subjects WHERE grant_id=? ORDER BY context').all(k.id).map(r=>r.context),['coach:'+kept,'self'].sort());
  const grant=f.db.sqlite.prepare('SELECT can_read,can_write,can_delete FROM api_grants WHERE id=?').get(k.id);assert.deepEqual({...grant},{can_read:0,can_write:0,can_delete:0});
  const after=JSON.parse(events(f).at(-1).after_json);assert.deepEqual(after.people.sort(),['coach:'+kept,'self'].sort());assert.deepEqual(after.dropped,['coach:'+gone]);
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=1 WHERE link_id=?').run(gone);
  const people=(await keySettings(f.db,'coach',f.now())).grants[0].people.map(p=>p.context);assert.ok(!people.includes('coach:'+gone),'allowing again does not re-add the client');assert.ok(people.includes('coach:'+kept));
});
test('Replace is refused without changes for expired keys, AI connections, keys that reach no one, stale versions and other actions',async t=>{
  const f=await mcpFixture(t),link=f.link('owner');
  const fails=async(uid,id,body,status,message)=>{const before=snapshot(f);await assert.rejects(replace(f,uid,id,body),{status,message});assert.equal(snapshot(f),before);};
  const k=await f.key('owner',{name:'Morning Shortcut',expiry_date:'2026-11-16'});
  await fails('owner',k.id,{action:'replace',version:2},409,'Access changed. Reload and review it again.');
  await fails('owner',k.id,{version:1},400,'Unknown key action.');
  await fails('owner',k.id,{action:'replace',version:1,name:'x'},400,'Unknown or invalid key fields.');
  await fails('other',k.id,{action:'replace',version:1},404,'Key not found.');
  const lonely=await f.key('coach',{name:'Client only',people:['coach:'+link]});f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0').run();
  await fails('coach',lonely.id,{action:'replace',version:1},409,'No one this key could reach still allows access. Remove this key instead.');
  await f.connect();const connection=f.db.sqlite.prepare('SELECT grant_id FROM api_oauth_connections').get().grant_id;
  await fails('owner',connection,{action:'replace',version:1},400,'Only API keys can be replaced. AI connections reconnect in the AI service.');
  f.set(Date.parse('2026-11-16T23:00:00Z'));
  await fails('owner',k.id,{action:'replace',version:1},409,'This key has expired. Remove it and create a new one.');
});
test('A failure inside the batch leaves the old key working and nothing half replaced',async t=>{
  const f=await mcpFixture(t),link=f.link('owner'),k=await f.key('coach',{name:'Coach Shortcut',people:['self','coach:'+link]});
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0').run();
  f.db.sqlite.exec("CREATE TRIGGER deny_event BEFORE INSERT ON api_access_events BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
  const before=snapshot(f);await assert.rejects(replace(f,'coach',k.id,{action:'replace',version:1}),/synthetic failure/);
  assert.equal(snapshot(f),before,'secret, version and the withdrawn client row are unchanged');assert.equal((await admit(f,k.key)).status,200);
});
test('A request admitted with the old key fails closed when the key is replaced before its data batch; the new key writes under the same name',async t=>{
  const f=await mcpFixture(t),k=await f.key('owner',{...allRights,name:'Morning Shortcut'}),weights=f.rows('weights').length;
  const batch=f.db.batch;let replaced=null;
  f.db.batch=async statements=>{
    if(!replaced&&statements.some(s=>s.sql.startsWith('INSERT INTO api_write_receipts'))){replaced=true;replaced=await replace(f,'owner',k.id,{action:'replace',version:1});}
    return batch(statements);
  };
  const r=await f.tool(k.key,'save_record',{context:'self',type:'weights',action:'create',record:weight,idempotency_key:intent()});f.db.batch=batch;
  assert.ok(replaced?.key,'replacement ran between admission and the data batch');assert.equal(r.body.result?.isError,true,r.text);
  assert.equal(f.rows('weights').length,weights);assert.equal(f.rows('api_write_receipts').length,0);
  const old=await f.mcp(k.key);assert.equal(old.status,401);assert.equal(old.body.error,'invalid_token');
  keyOK(await f.tool(replaced.key,'save_record',{context:'self',type:'weights',action:'create',record:weight,idempotency_key:intent()}));
  assert.equal(f.rows('weights').length,weights+1);assert.equal(f.rows('api_health_audit')[0].grant_id,k.id);
  const history=(await historyQuery(f.db,{subject:'?',args:['owner']},new URL('https://app.peakfade.com/api/coach-changes'),f.now()).statement.all()).results;
  assert.match(JSON.stringify(historyProjection(history,50)),/via Morning Shortcut/);
});
test('Replace is owner session only: key and AI callers, coach mode and query strings are refused; the route is an account operation',async t=>{
  const db=database();t.after(()=>db.close());const at=API_KEYS_NOW;
  for(const uid of ['owner','coach'])db.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test'),db.sqlite.prepare("INSERT INTO settings(user_id,timezone) VALUES(?,'Europe/Copenhagen')").run(uid);
  const app=createApp({authenticate:async request=>({email:(request.headers.get('X-Test-Actor')??'owner')+'@example.test',verified:true}),now:()=>at});
  const call=async(path,method,body,headers={})=>{const r=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{'Content-Type':'application/json','X-Test-Actor':'owner',...headers},body:JSON.stringify(body)}),{DB:db});return {status:r.status,body:await r.json()};};
  const created=await call('access-grants','POST',{name:'Morning Shortcut',can_read:true,can_write:false,can_delete:false,people:['self']});assert.equal(created.status,200);
  const body={action:'replace',version:1},before=db.sqlite.prepare('SELECT key_hash FROM api_key_secrets').get().key_hash;
  assert.equal((await call('access-grants/'+created.body.id,'POST',body,{Authorization:'Bearer '+created.body.key})).status,403);
  // A planning coach of this owner, in coach mode, cannot replace the owner's key.
  const link=crypto.randomUUID();db.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,'owner','coach','Alex','Taylor',1,'ABCD','WXYZ',at);
  const coachMode=await call('access-grants/'+created.body.id,'POST',body,{'X-Test-Actor':'coach','X-Peakfade-Context':'coach:'+link});
  assert.equal(coachMode.status,403);assert.equal(coachMode.body.code,'COACH_ACTION_DENIED');
  assert.equal((await call('access-grants/'+created.body.id+'?replace=1','POST',body)).status,403);
  assert.equal((await call('access-grants/'+created.body.id,'POST',body,{'X-Test-Actor':'coach'})).status,404);
  assert.equal(db.sqlite.prepare('SELECT key_hash FROM api_key_secrets').get().key_hash,before);
  const ok=await call('access-grants/'+created.body.id,'POST',body);assert.equal(ok.status,200);assert.match(ok.body.key,KEY_PATTERN);
  const operation=classifyOperation({method:'POST',path:'/api/access-grants/'+created.body.id});
  assert.equal(operation.id,'access-grants.replace');assert.equal(operation.operationClass,'account');assert.deepEqual(OPERATION_CLASSES.account.key,[]);
});

// Settings key UI
const rowHTML=(html,id)=>html.match(new RegExp(`<article class="key-row" data-key-row="${id}">[\\s\\S]*?</article>`))[0];
test('Replace key appears on usable API key rows only, including paused keys',()=>{
  const data=replaceKeyFixture('list'),html=renderKeySettings(data.api_keys,data.settings,{now:API_KEYS_NOW});
  for(const id of ['example','reader','paused'])assert.match(rowHTML(html,id),new RegExp(`<div class="button-row key-row-actions"><button type="button" data-key-replace="${id}" aria-label="Replace [^"]+">Replace key</button><button type="button" data-key-remove="${id}"`));
  for(const id of ['old-shortcut','ai-example'])assert.doesNotMatch(rowHTML(html,id),/data-key-replace|Replace key/);
  assert.match(rowHTML(html,'paused'),/Paused: no permissions/);
  const none={kind:'key',expired:false,people:[]};assert.equal(replaceable(none),false);assert.equal(replaceable({...none,people:[{context:'self'}]}),true);
  data.api_keys.busy=true;assert.match(rowHTML(renderKeySettings(data.api_keys,data.settings,{now:API_KEYS_NOW}),'example'),/data-key-replace="example" aria-label="Replace Morning Shortcut" disabled>/);
});
test('Replace asks first in plain words; Go back and Remove close it without a request',async()=>{
  const data=apiKeysFixture('with-keys'),state=data.api_keys,calls=[];
  const controller=keyController({state,redraw:()=>{},api:async(...args)=>{calls.push(args);return state.model;}});
  controller.replace('example');let html=renderKeySettings(state,data.settings,{now:API_KEYS_NOW});
  assert.equal((html.match(/aria-label="Confirm key replacement"/g)??[]).length,1);
  assert.match(rowHTML(html,'example'),/<section class="notice key-replace-confirm" role="region" aria-label="Confirm key replacement"><p>Replace the key for Morning Shortcut\? Anything using the current key, ending 7c2a40, stops working now\.<\/p><p>The new key keeps the same name, permissions, expiry and whose data it can reach, except coaching clients who have since withdrawn API\/AI access\. Peakfade shows the new key once\.<\/p><div class="button-row"><button type="button" class="danger" data-key-action="confirm-replace">Replace key<\/button><button type="button" data-key-action="cancel-replace">Go back<\/button><\/div><\/section>/);
  await controller.action('cancel-replace');assert.equal(state.replace,null);
  controller.replace('example');controller.remove('example');assert.equal(state.replace,null);assert.equal(state.remove.id,'example');
  controller.replace('example');assert.equal(state.remove,null);
  await controller.action('cancel-replace');controller.replace('missing');assert.equal(state.replace,null);assert.equal(calls.length,0);
});
test('Confirming shows the new key once with its summary, the old ending and any client not carried over',async()=>{
  const data=apiKeysFixture('with-keys'),state=data.api_keys,calls=[],fresh={...state.model.grants[0],display_suffix:'3d9e51',version:2,last_used_at:null};
  const controller=keyController({state,redraw:()=>{},api:async(path,method,body)=>{calls.push([path,method,body]);
    if(method)return {id:'example',key:'pfk_DEMO_NOT_A_REAL_KEY',dropped:[{context:'coach:example',label:'Morgan'}]};
    return {...state.model,grants:[fresh,...state.model.grants.slice(1)],events:[{label:'Morning Shortcut',action:'created',after_json:'{"replaced":true}',occurred_at:API_KEYS_NOW}]};}});
  controller.replace('example');await controller.action('confirm-replace');
  assert.deepEqual(calls[0],['access-grants/example','POST',{action:'replace',version:1}]);assert.equal(state.mode,'once');assert.equal(state.replace,null);
  const html=renderKeySettings(state,data.settings,{now:API_KEYS_NOW});
  assert.match(html,/<h3>Save your key now<\/h3><p>This is the only time Peakfade will show the full key\.<\/p><p>The old key ending 7c2a40 has stopped working\. Update anything that used it\.<\/p><p class="notice" role="status">Not carried over: Morgan, who no longer allows API\/AI access for you as their coach\.<\/p><pre class="key-secret">pfk_DEMO_NOT_A_REAL_KEY<\/pre>/);
  assert.match(html,/<dt>Name<\/dt><dd>Morning Shortcut<\/dd><dt>Permissions<\/dt><dd>Write<\/dd><dt>Whose data<\/dt><dd>Your data<\/dd><dt>Expiry<\/dt><dd>1 Dec 2026, end of day<\/dd>/);
  assert.match(html,/16 Nov, 12:42 · Morning Shortcut · key replaced<\/p>/);
  await controller.action('done');assert.equal(state.once,null);assert.equal(state.onceReplaced,null);assert.equal(state.mode,'list');
  state.onceReplaced={ending:'7c2a40',dropped:['Morgan','Sam']};state.mode='once';state.once='x';
  assert.match(renderKeySettings(state,data.settings,{now:API_KEYS_NOW}),/Not carried over: Morgan and Sam, who no longer allow API\/AI access for you as their coach\./);
});
test('Refused or unconfirmed replacements stay on the row and never look like a failed new key',async()=>{
  for(const status of [409,undefined]){
    const data=apiKeysFixture('with-keys'),state=data.api_keys;
    const controller=keyController({state,redraw:()=>{},api:async(_,method)=>{if(method)throw Object.assign(new Error('Access changed. Reload and review it again.'),{status});if(!status)throw new Error('offline');return state.model;}});
    controller.replace('example');await controller.action('confirm-replace');
    assert.equal(state.mode,'list');assert.equal(state.once,null);assert.equal(state.replace,null);assert.equal(state.error,'');
    assert.equal(state.rowErrors.example,status?'This key changed. Review its confirmed permissions and try again.':'The replacement was not confirmed. If anything using this key has stopped working, replace it again.');
    assert.equal(state.uncertain,!status);assert.doesNotMatch(renderKeySettings(state,data.settings,{now:API_KEYS_NOW}),/Key creation was not confirmed/);
  }
});
test('Recent access changes name a replacement and keep other actions',()=>{
  const data=apiKeysFixture('with-keys');data.api_keys.model.events=[{label:'Morning Shortcut',action:'created',after_json:'{"replaced":true}',occurred_at:API_KEYS_NOW},{label:'Daily review',action:'created',after_json:'{"people":["self"]}',occurred_at:API_KEYS_NOW},{label:'Old Shortcut',action:'rights_changed',after_json:null,occurred_at:API_KEYS_NOW}];
  const html=renderKeySettings(data.api_keys,data.settings,{now:API_KEYS_NOW});
  assert.match(html,/Morning Shortcut · key replaced<\/p>/);assert.match(html,/Daily review · created<\/p>/);assert.match(html,/Old Shortcut · rights changed<\/p>/);
});
test('8 Replace previews cover 390 and 1440 in both themes with the confirmation and the new-key screen',()=>{
  assert.equal(REPLACE_KEY_VARIANTS.length,8);
  const directory=new URL('../../preview/',import.meta.url),names=new Set(readdirSync(directory));
  for(const v of REPLACE_KEY_VARIANTS){
    assert.ok(names.has(v.name+'.html'),v.name);const html=readFileSync(new URL(v.name+'.html',directory),'utf8');
    assert.match(html,new RegExp(`--preview-width:${v.width}px`));assert.match(html,new RegExp(`data-theme="${v.theme}"`));
    assert.doesNotMatch(html,/<script\b|<form\b|\shref="[#/]|undefined|NaN/);assert.equal((html.match(/<h1\b/g)??[]).length,1);
    assert.equal(/pfk_DEMO_NOT_A_REAL_KEY/.test(html),v.kind==='saved');
    if(v.kind==='confirm'){assert.match(html,/aria-label="Confirm key replacement"/);assert.equal((html.match(/data-key-replace=/g)??[]).length,3);}
    else {assert.match(html,/The old key ending 7c2a40 has stopped working/);assert.match(html,/Not carried over: Morgan/);assert.match(html,/key replaced/);}
  }
});
test('Laptop key rows share one fixed, right-aligned action column; the Replace confirmation keeps notice paragraph spacing on phones',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  // The base laptop row lets an auto track follow each row's buttons; the override keeps the other tracks and fixes the last one.
  const base=css.match(/\.api-keys \.key-row\{display:grid;grid-template-columns:([^;]+);/)[1],laptop=css.match(/@media\(min-width:1101px\)\{\n  \.page-settings \.api-keys \.key-row\{\/\*[^*]*\*\/grid-template-columns:([^;}]+)\}\n  \.page-settings \.api-keys \.key-row-actions\{justify-content:flex-end\}\n\}/);
  assert.ok(laptop,'laptop override');assert.equal(laptop[1],base.replace(/ auto$/,' 16em'));assert.doesNotMatch(laptop[1],/\bauto\b|max-content|min-content/);
  assert.match(css,/@media\(max-width:1100px\)\{\.api-keys \.key-row\{grid-template-columns:minmax\(0,1fr\)/,'phone and tablet rows stay one column');
  assert.match(css,/\.page-settings \.api-keys \.key-replace-confirm p\{margin:8px 0\}/);
  // Rows with and without Replace key have the same five grid children, so the fixed tracks line up.
  const data=replaceKeyFixture('confirm'),html=renderKeySettings(data.api_keys,data.settings,{now:API_KEYS_NOW});
  for(const id of ['example','reader','paused','old-shortcut','ai-example']){
    const row=rowHTML(html,id).replace(/<section class="notice key-replace-confirm"[\s\S]*?<\/section>/,'');
    const children=[...row.matchAll(/<(\/?)(div|p|section|article)\b[^>]*>/g)].reduce((s,m)=>{if(m[1])s.depth--;else{if(s.depth===1)s.tags.push(m[2]+(m[0].includes('key-row-actions')?'.actions':''));s.depth++;}return s;},{depth:0,tags:[]}).tags;
    assert.deepEqual(children,['div','div','p','p','div.actions'],id);
  }
});
