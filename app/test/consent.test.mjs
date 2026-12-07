import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { OPERATION_INVENTORY } from '../server/operation-inventory.js';
import { CONSENT_VERSIONS,consentCurrent,renderConsent,bindConsent,consentLine } from '../public/lib/consent.js';
import { createApiClient,guardSessionEvent } from '../public/lib/session.js';
import { hash } from '../server/own-login.js';
import { CONSENT_VARIANTS } from '../scripts/consent-fixtures.mjs';
const NOW=Date.parse('2030-03-14T12:00:00Z');
const accepted={...CONSENT_VERSIONS,terms_accepted:true,health_consent:true};
const snapshot=db=>Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>[name,db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()]));
function fixture(t,{existing=false,own=false}={}) {
  const DB=database({consented:false});t.after(()=>DB.close());let at=NOW;
  if(existing)DB.sqlite.exec("INSERT INTO users(user_id,email) VALUES('owner','owner@example.test'); INSERT INTO settings(user_id) VALUES('owner'); INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('owner','weight','2030-03-01T12:00:00Z',80)");
  const app=createApp({authenticate:async()=>({email:'owner@example.test',verified:true}),now:()=>at,supportFetch:async()=>Response.json({data:{succeeded:1,failed:0,failures:[]}})});
  const env={DB,AUTH_MODE:own?'own':'access',SMTP2GO_API_KEY:'synthetic-test'};
  const call=(path,method='GET',body,headers={})=>app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:{'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
  return {DB,env,call,set:value=>at=value};
}
for(const existing of [false,true])test(`${existing?'existing':'new'} account: every inventoried app data route requires consent before reading or writing`,async t=>{
  const h=fixture(t,{existing});
  const cases=OPERATION_INVENTORY.filter(r=>r.path.startsWith('/api/')&&!r.path.startsWith('/api/auth/')&&!['/api/account-undo','/api/consent','/api/delete-account','/api/support','/api/support/:id'].includes(r.path));
  const before=snapshot(h.DB.sqlite);
  for(const row of cases){
    const response=await h.call(row.path.slice(5).replace(':id','item'),row.method,row.method==='GET'?undefined:{});
    assert.equal(response.status,403,row.id);assert.equal((await response.json()).code,'CONSENT_REQUIRED',row.id);
  }
  const after=snapshot(h.DB.sqlite);
  for(const table of Object.keys(before).filter(k=>!['users','coach_subject_versions'].includes(k)))assert.deepEqual(after[table],before[table],table);
  const state=await (await h.call('consent')).json();assert.equal(state.consent_required,true);assert.equal(state.consent,null);
  // i18n-4-3: the consent read carries the saved language (none yet for a new account; an existing one reads 'en').
  assert.deepEqual(Object.keys(state).sort(),['auth_mode','consent','consent_required','consent_versions','language']);assert.equal(state.language,existing?'en':null);
});
test('both independent true booleans and the displayed versions are required; acceptance alone writes no health defaults',async t=>{
  const h=fixture(t);await h.call('consent');await h.call('consent');
  const before=snapshot(h.DB.sqlite);
  for(const terms_accepted of [false,undefined,1,'true',true])for(const health_consent of [false,undefined,1,'true',true]){
    if(terms_accepted===true&&health_consent===true)continue;
    assert.equal((await h.call('consent','POST',{...accepted,terms_accepted,health_consent})).status,400);
  }
  for(const version of ['policy_version','terms_version'])assert.equal((await h.call('consent','POST',{...accepted,[version]:'old'})).status,409);
  assert.equal((await h.call('consent','POST',{...accepted,accepted_at:'forged'})).status,400);
  assert.deepEqual(snapshot(h.DB.sqlite),before);
  const result=await (await h.call('consent','POST',accepted)).json();
  assert.equal(result.consent_required,false);assert.deepEqual(result.consent,{...CONSENT_VERSIONS,accepted_at:new Date(NOW).toISOString()});
  const after=snapshot(h.DB.sqlite);for(const table of Object.keys(before).filter(k=>k!=='account_consent'))assert.deepEqual(after[table],before[table]);
  h.set(NOW+60000);assert.deepEqual((await (await h.call('consent','POST',accepted)).json()).consent,result.consent);
  const bootstrap=await h.call('bootstrap');assert.equal(bootstrap.status,200);assert.equal((await bootstrap.json()).sites.length,14);
});
for(const version of ['policy_version','terms_version'])test(`${version} change re-asks and blocks health routes`,async t=>{
  const h=fixture(t,{existing:true});await h.call('consent','POST',accepted);
  assert.equal((await h.call('weights')).status,200);
  h.DB.sqlite.exec(`UPDATE account_consent SET ${version}='previous'`);
  assert.equal((await h.call('bootstrap')).status,403);assert.equal((await h.call('weights','POST',{kg:81})).status,403);
  assert.equal((await (await h.call('consent')).json()).consent_required,true);
  assert.equal(consentCurrent({...CONSENT_VERSIONS},{...CONSENT_VERSIONS,[version]:'next'}),false);
  assert.equal((await h.call('consent','POST',accepted)).status,200);assert.equal((await h.call('bootstrap')).status,200);
});
test('a coach must consent for their own account before any shared read or write',async t=>{
  const h=fixture(t,{existing:true});
  h.DB.sqlite.exec("INSERT INTO users(user_id,email) VALUES('person','person@example.test'); INSERT INTO settings(user_id) VALUES('person'); INSERT INTO coach_links(id,owner_id,coach_id,shared_name,can_plan,picker_code,actor_ref,created_at) VALUES('11111111-1111-4111-8111-111111111111','person','owner','Person',1,'1234','5678',0)");
  const context={'X-Peakfade-Context':'coach:11111111-1111-4111-8111-111111111111'};
  for(const row of OPERATION_INVENTORY.filter(r=>r.path.startsWith('/api/')&&!r.path.startsWith('/api/auth/')&&r.path!=='/api/account-undo')){
    const r=await h.call(row.path.slice(5).replace(':id','item'),row.method,row.method==='GET'?undefined:{},context);
    assert.equal(r.status,403,row.id);assert.equal((await r.json()).code,'CONSENT_REQUIRED',row.id);
  }
  assert.equal((await h.call('consent','POST',accepted)).status,200);
  assert.equal((await h.call('bootstrap','GET',undefined,context)).status,200);
});
test('support and account deletion stay available, without health defaults or prior consent',async t=>{
  const h=fixture(t);
  const r=await h.call('support','POST',{id:crypto.randomUUID(),topic:'privacy',message:'Please help me delete my data.',include_app_details:false});
  assert.equal(r.status,200,await r.clone().text());
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM settings').get().n,0);
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM support_messages').get().n,1);
  assert.equal((await h.call('delete-account','POST',{confirmation:'DELETE'})).status,200);
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM users').get().n,0);
});
test('own sign-in session can read consent and sign out without agreeing',async t=>{
  const h=fixture(t,{existing:true,own:true}),token='a'.repeat(64);
  h.DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(token),'owner',NOW+86400000);
  const headers={Cookie:'__Host-peakfade='+token};
  assert.equal((await h.call('bootstrap','GET',undefined,headers)).status,403);
  const state=await (await h.call('consent','GET',undefined,headers)).json();assert.equal(state.auth_mode,'own');
  assert.equal((await h.call('auth/sign-out','POST',{},headers)).status,200);
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM login_sessions').get().n,0);
});
test('JSON includes consent, entry deletion keeps it and account deletion cascades it',async t=>{
  const h=fixture(t,{existing:true});await h.call('consent','POST',accepted);
  const before=h.DB.sqlite.prepare('SELECT * FROM account_consent').get();
  const backup=await (await h.call('export/data.json')).json();
  // i18n-4-3: with the language shown, which this request did not name (NULL, as an older record reads).
  assert.deepEqual(backup.tables.account_consent,[{...CONSENT_VERSIONS,accepted_at:new Date(NOW).toISOString(),language:null}]);
  assert.equal((await h.call('delete-entries','POST',{confirmation:'DELETE'})).status,200);
  assert.deepEqual(h.DB.sqlite.prepare('SELECT * FROM account_consent').get(),before);
  assert.equal((await h.call('bootstrap')).status,200);
  assert.equal((await h.call('delete-account','POST',{confirmation:'DELETE'})).status,200);
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM account_consent').get().n,0);
});
test('deletion after the consent read cannot recreate an Access account or write health defaults',async t=>{
  const h=fixture(t,{existing:true});await h.call('consent','POST',accepted);
  const prepare=h.DB.prepare;let deleted=false;
  h.DB.prepare=sql=>{
    const statement=prepare(sql);
    if(sql.startsWith('SELECT policy_version,terms_version,accepted_at FROM account_consent')){
      const first=statement.first;
      statement.first=async()=>{const consent=await first();h.DB.sqlite.exec("DELETE FROM users WHERE user_id='owner'");deleted=true;return consent;};
    }
    return statement;
  };
  assert.equal((await h.call('bootstrap')).status,401);assert.equal(deleted,true);
  for(const table of ['users','account_consent','settings','sites','effect_types','weights'])assert.equal(h.DB.sqlite.prepare(`SELECT count(*) n FROM ${table}`).get().n,0,table);
});
test('0029 is additive, preserves all old rows/schema, rolls back and enforces account FK/cascade',t=>{
  const DB=database({consent:false});t.after(()=>DB.close());const db=DB.sqlite;
  db.exec("INSERT INTO users(user_id,email) VALUES('one','one@example.test'),('two','two@example.test'); INSERT INTO settings(user_id,timezone) VALUES('one','Europe/Copenhagen'); INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('one','w','2030-03-01T12:00:00Z',80)");
  const before=snapshot(db),schema=db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),sql=readFileSync(new URL('../migrations/0029_account_consent.sql',import.meta.url),'utf8');
  db.exec('BEGIN');db.exec(sql);db.exec('ROLLBACK');assert.deepEqual(snapshot(db),before);assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),schema);
  db.exec(sql);for(const [table,rows] of Object.entries(before))assert.deepEqual(db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),rows,table);
  for(const object of schema)assert.deepEqual(db.prepare('SELECT * FROM sqlite_master WHERE name=?').get(object.name),object);
  assert.equal(db.prepare('SELECT count(*) n FROM account_consent').get().n,0);
  assert.throws(()=>db.exec("INSERT INTO account_consent VALUES('absent','p','t','2030-01-01T00:00:00Z')"),/FOREIGN KEY/);
  db.exec("INSERT INTO account_consent VALUES('two','p','t','2030-01-01T00:00:00Z'); DELETE FROM users WHERE user_id='two'");
  assert.equal(db.prepare('SELECT count(*) n FROM account_consent').get().n,0);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('screen, policy links and UTC acceptance date use separate unticked controls',()=>{
  const html=renderConsent();assert.equal((html.match(/type="checkbox"/g)||[]).length,2);assert.doesNotMatch(html,/ checked|<nav|<script/);assert.match(html,/type="submit" disabled/);
  assert.match(html,/data-consent-sign-out/);assert.match(html,/data-consent-delete/);assert.match(html,/mailto:support@peakfade.com/);
  assert.match(renderConsent({consent:{policy_version:'old'}}),/Please review and agree/);
  assert.match(consentLine({accepted_at:'2026-11-18T23:59:59Z'}),/18 November 2026/);
});
test('checkbox controller enables Continue only for both and submits independent acceptance booleans',async()=>{
  const listeners={},button={},error={},elements={terms:{checked:false},health:{checked:false}};
  const form={elements,querySelector:s=>s.includes('submit')?button:error,addEventListener:(name,fn)=>listeners[name]=fn};
  const root={querySelector:s=>s==='#consent-form'?form:{addEventListener(){}}};
  const sent=[];let continued=0;bindConsent(root,{versions:CONSENT_VERSIONS,api:async(...args)=>sent.push(args),accepted:()=>continued++,signOut(){},deleteAccount(){}});
  for(const [terms,health] of [[false,false],[true,false],[false,true],[true,true]]){
    elements.terms.checked=terms;elements.health.checked=health;listeners.change();assert.equal(button.disabled,!(terms&&health));
    await listeners.submit({preventDefault(){}});
  }
  assert.deepEqual(sent,[['consent','POST',accepted]]);assert.equal(continued,1);
});
test('client recognizes consent 403, refuses further health calls, permits recovery and never labels it signed out',async()=>{
  const states=[],calls=[];const client=createApiClient({onState:s=>states.push(s),fetch:async(path)=>{calls.push(path);return path==='/api/consent'?Response.json({consent_required:true,consent_versions:CONSENT_VERSIONS}):Response.json({error:'Please agree.',code:'CONSENT_REQUIRED'},{status:403});}});
  await assert.rejects(client.api('bootstrap'),e=>e.code==='CONSENT_REQUIRED');
  assert.deepEqual(states,['consent-required']);await client.api('consent');await assert.rejects(client.api('weights','POST',{kg:80}));assert.equal(calls.length,2);
  let blocked=false;guardSessionEvent({type:'submit',target:{closest:s=>s.includes('data-consent-screen')},preventDefault(){blocked=true;},stopImmediatePropagation(){}},client.status,()=>{});assert.equal(blocked,false);
});
test('downloads use the consent-aware client for JSON and CSV, including a late consent requirement',async()=>{
  let response=new Response('a,b\r\n1,2\r\n',{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="peakfade-weights.csv"'}});
  const states=[],client=createApiClient({fetch:async()=>response,onState:s=>states.push(s)});
  const file=await client.api('export/weights.csv','GET',undefined,{download:true});assert.equal(file.filename,'peakfade-weights.csv');assert.equal(await file.blob.text(),'a,b\r\n1,2\r\n');
  response=Response.json({tables:{}});assert.equal(await (await client.api('export/data.json','GET',undefined,{download:true})).blob.text(),'{"tables":{}}');
  response=Response.json({error:'Please agree.',code:'CONSENT_REQUIRED'},{status:403});
  await assert.rejects(client.api('export/data.json','GET',undefined,{download:true}),e=>e.code==='CONSENT_REQUIRED');assert.deepEqual(states,['consent-required']);
});
test('sixteen consent, login and Your data previews cover both widths/themes with inline styles and inert controls',()=>{
  assert.equal(CONSENT_VARIANTS.length,16);
  for(const {name,scene,width,theme} of CONSENT_VARIANTS){
    const html=readFileSync(new URL('../../preview/'+name+'.html',import.meta.url),'utf8');
    assert.ok(html.includes(`data-theme="${theme}"`));assert.ok(html.includes(`--preview-width:${width}px`));
    assert.match(html,/<style>/);assert.doesNotMatch(html,/<script\b|<link[^>]+rel="stylesheet"|NaN|Invalid Date|undefined/);
    assert.equal((html.match(/<h1\b/g)||[]).length,1);
    assert.match(html,/https:\/\/peakfade.com\/privacy/);assert.match(html,/https:\/\/peakfade.com\/terms/);
    if(scene==='consent-new'||scene==='consent-existing'){
      assert.equal((html.match(/type="checkbox"/g)||[]).length,2);assert.doesNotMatch(html,/ checked/);assert.match(html,/type="submit" disabled/);
    }
    if(scene==='consent-your-data')assert.match(html,/18 November 2026/);
  }
});
