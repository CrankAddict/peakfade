import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import worker, { createApp } from '../server/worker.js';
import { SUBSTANCES, MEDICATIONS } from '../public/lib/catalog.js';
import { components, released } from '../server/combination.js';
const NOW=Date.parse('2030-06-01T12:00:00Z');
function harness(t){
  const DB=database();t.after(()=>DB.close());
  // Identity is injected in code. No HTTP header selects a test user.
  const clients=Object.fromEntries(['a','b'].map(user=>[user,createApp({authenticate:async()=>({email:`${user}@example.test`,verified:true}),now:()=>NOW})]));
  async function call(user,path,method='GET',body,headers={}){
    const response=await clients[user].fetch(new Request(`https://journal.test/api/${path}`,{method,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)}),{DB});
    return {status:response.status,data:await response.json(),headers:response.headers};
  }
  return {DB,call};
}
const valid={occurred_at:'2030-05-29T08:00:00.000Z',medication_id:'ozempic',dose:.8,site_id:'site-1',pain:'Mild',notes:'Synthetic note'};
test('strength removal migration preserves PK and history; catalog APIs expose no dose lists',async t=>{
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  for(const migration of ['0001_init.sql','0002_theme.sql'])sql.exec(readFileSync(new URL('../migrations/'+migration,import.meta.url),'utf8'));
  sql.exec("INSERT INTO users(user_id,email) VALUES('existing','existing@example.test'); INSERT INTO settings(user_id,theme) VALUES('existing','dark'); INSERT INTO sites(user_id,id,name,position) VALUES('existing','site-1','Existing site',0)");
  sql.prepare('INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,notes) VALUES(?,?,?,?,?,?,?,?)').run('existing','existing-jab',valid.occurred_at,'semaglutide','ozempic',.8,'site-1',valid.notes);
  const preserved=['substances','users','settings','sites','jabs'];
  const before=Object.fromEntries(preserved.map(table=>[table,sql.prepare('SELECT * FROM '+table).all()]));
  const brands=sql.prepare('SELECT id,substance_id,name FROM brands ORDER BY id').all();
  assert.ok(sql.prepare('PRAGMA table_info(brands)').all().some(c=>c.name==='strengths'));
  sql.exec(readFileSync(new URL('../migrations/0003_remove_dose_strengths.sql',import.meta.url),'utf8'));
  assert.deepEqual(sql.prepare('SELECT * FROM brands ORDER BY id').all(),brands);
  for(const table of preserved)assert.deepEqual(sql.prepare('SELECT * FROM '+table).all(),before[table]);
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  const {call}=harness(t);
  assert.equal((await call('a','medications','POST',{name:'Custom model',halfLife:30,tmax:4,F:1})).status,201);
  for(const path of ['medications','bootstrap']){
    const response=await call('a',path);assert.equal(response.status,200);
    for(const choice of response.data.choices){
      // dose-enable-1: with the switch on, CagriSema and Glemway also list their substances (components), never a dose.
      assert.deepEqual(Object.keys(choice).sort(),choice.custom?['custom','dose_unit','id','name','route','substance_id']:[...(['cagrisema','glemway'].includes(choice.id)?['components']:[]),'dose_unit','id','name','route','substance_id']);
    }
    const reta=response.data.substances.find(s=>s.id==='retatrutide');
    assert.equal(reta.halfLife,144);assert.equal(reta.tmax,24);assert.equal(reta.F,1);
    assert.match(reta.warning,/unverified assumptions/);assert.ok(reta.source);assert.ok(reta.url);
  }
});
test('theme migration preserves existing settings and history with a System default',t=>{
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  sql.exec(readFileSync(new URL('../migrations/0001_init.sql',import.meta.url),'utf8'));
  sql.exec("INSERT INTO users(user_id,email) VALUES('existing','existing@example.test'); INSERT INTO settings(user_id,timezone,time_format) VALUES('existing','Europe/Copenhagen','12'); INSERT INTO sites(user_id,id,name,position) VALUES('existing','site-1','Existing site',0)");
  sql.prepare('INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,notes) VALUES(?,?,?,?,?,?,?,?)').run('existing','existing-jab',valid.occurred_at,'semaglutide','ozempic',.8,'site-1',valid.notes);
  const before={...sql.prepare('SELECT * FROM settings').get()},jab={...sql.prepare('SELECT * FROM jabs').get()};
  sql.exec(readFileSync(new URL('../migrations/0002_theme.sql',import.meta.url),'utf8'));
  assert.deepEqual({...sql.prepare('SELECT * FROM settings').get()},{...before,theme:'system'});
  assert.deepEqual({...sql.prepare('SELECT * FROM jabs').get()},jab);
  assert.throws(()=>sql.exec("UPDATE settings SET theme='sepia'"),/CHECK/);
  assert.equal(sql.prepare('SELECT theme FROM settings').get().theme,'system');
});
test('theme choices persist per user, reject invalid values and preserve old client updates',async t=>{
  const {call}=harness(t);
  assert.equal((await call('a','settings')).data.theme,'system');
  for(const theme of ['dark','light','system','dark']){
    const result=await call('a','settings','PUT',{timezone:'Europe/Copenhagen',time_format:'12',theme});
    assert.equal(result.status,200);assert.equal(result.data.theme,theme);
    assert.equal((await call('a','bootstrap')).data.settings.theme,theme);
    assert.equal((await call('b','settings')).data.theme,'system');
  }
  const legacy=await call('a','settings','PUT',{timezone:'UTC',time_format:'24'});
  assert.equal(legacy.status,200);assert.deepEqual(legacy.data,{timezone:'UTC',time_format:'24',theme:'dark',level_average:'off',weight_unit:'kg',height_cm:null,goal_weight_kg:null,weight_change_start:null,setup_completed_at:null});
  for(const theme of ['sepia','Dark','',null,0,{}]){
    assert.equal((await call('a','settings','PUT',{timezone:'UTC',time_format:'24',theme})).status,400);
    assert.equal((await call('a','settings')).data.theme,'dark');
  }
});
test('7-day average migrates existing accounts, validates writes and survives settings updates and export',async t=>{
  const previous=database({levelAverage:false});t.after(()=>previous.close());const old=previous.sqlite;
  old.exec("INSERT INTO users(user_id,email) VALUES('existing','existing@example.test'); INSERT INTO settings(user_id,theme) VALUES('existing','dark')");
  const before=old.prepare('SELECT * FROM settings').get();
  old.exec(readFileSync(new URL('../migrations/0032_level_average.sql',import.meta.url),'utf8'));
  assert.deepEqual({...old.prepare('SELECT * FROM settings').get()},{...before,level_average:'off'});
  assert.throws(()=>old.exec("UPDATE settings SET level_average='yes'"),/CHECK/);
  const {call}=harness(t);
  assert.equal((await call('a','settings')).data.level_average,'off');
  const full={timezone:'Europe/Copenhagen',time_format:'12',theme:'dark'};
  await call('a','settings','PUT',full);
  const saved=await call('a','settings','PUT',{level_average:'on'});
  assert.equal(saved.status,200);assert.equal(saved.data.theme,'dark');assert.equal(saved.data.timezone,full.timezone);
  for(const level_average of [0,1,true,null,'yes','ON',{}])assert.equal((await call('a','settings','PUT',{level_average})).status,400);
  assert.equal((await call('a','settings','PUT',full)).data.level_average,'on');
  assert.equal((await call('a','bootstrap')).data.settings.level_average,'on');
  assert.equal((await call('a','export/data.json')).data.tables.settings[0].level_average,'on');
  assert.equal((await call('b','settings')).data.level_average,'off');
  assert.equal((await call('a','settings','PUT',{...full,level_average:'off'})).data.level_average,'off');
});
test('D1 uses real SQLite and defaults/brands match the shared catalog',async t=>{
  const {DB,call}=harness(t);console.log(`SQLite ${DB.sqlite.prepare('select sqlite_version() as v').get().v}; node:sqlite in-memory D1 adapter`);
  const a=await call('a','bootstrap');assert.equal(a.status,200);assert.equal(a.data.sites.length,14);assert.deepEqual(a.data.settings,{timezone:'UTC',time_format:'24',theme:'system',level_average:'off',weight_unit:'kg',height_cm:null,goal_weight_kg:null,weight_change_start:null,setup_completed_at:null});
  // dose-catalog-1 (Glemway/CagriSema step 11): with the switch off the three catalog entries of migration 0040 stay hidden,
  // and every other entry is as before. dose-enable-1: the switch is on, so they are listed, a combination with its components.
  for(const s of SUBSTANCES){const row=a.data.substances.find(x=>x.id===s.id);if(!released(s.id)){assert.equal(row,undefined,s.id);continue;}assert.equal(row.halfLife,s.halfLife);assert.equal(row.tmax,s.tmax);assert.equal(row.F,s.F);assert.ok(row.source);assert.equal(row.url,s.url);}
  for(const m of MEDICATIONS)assert.deepEqual(a.data.choices.find(x=>x.id===m.id),released(m.id)?{...m,dose_unit:'mg',...components(m.id)}:undefined,m.id);
  await call('a','bootstrap');assert.equal((await call('a','sites')).data.length,14);
});
// dose-catalog-1: with the switch on, D1's substances and brands, 0040's rows included, are catalog.js's: a combination's
// choice adds only its components (combination.js), and 0040's cagrilintide row is catalog.js's to the letter.
test('dose-catalog-1: with the switch on, D1 and the shared catalog match, CagriSema and Glemway included',async t=>{
  const DB=database();t.after(()=>DB.close());
  const app=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>NOW,combinationEnabled:true});
  for(const path of ['bootstrap','medications']){
    const data=await (await app.fetch(new Request('https://journal.test/api/'+path),{DB})).json();
    assert.deepEqual(data.substances.map(s=>s.id).sort(),SUBSTANCES.map(s=>s.id).sort(),path);assert.deepEqual(data.choices.map(m=>m.id).sort(),MEDICATIONS.map(m=>m.id).sort(),path);
    for(const s of SUBSTANCES){const row=data.substances.find(x=>x.id===s.id);for(const key of ['name','route','halfLife','tmax','F','url',...(s.id==='cagrilintide'?['source','warning']:[])])assert.equal(row[key],s[key],`${path} ${s.id} ${key}`);}
    for(const m of MEDICATIONS)assert.deepEqual(data.choices.find(x=>x.id===m.id),{...m,dose_unit:'mg',...components(m.id)},`${path} ${m.id}`);
    // The picker's order: CagriSema after Retatrutide, Glemway after Zepbound.
    assert.deepEqual(data.choices.filter(m=>m.route==='Injection').map(m=>m.id),['semaglutide','tirzepatide','retatrutide','cagrisema','ozempic','wegovy','mounjaro','zepbound','glemway'],path);
  }
});
test('jab create, read, replace, delete and brand-to-substance mapping',async t=>{
  const {call}=harness(t);const created=await call('a','jabs','POST',valid);assert.equal(created.status,201);const id=created.data.id;
  assert.equal(created.data.substance_id,'semaglutide');assert.equal(created.data.brand_id,'ozempic');assert.equal(created.data.pain,'Mild');
  assert.equal((await call('a',`jabs/${id}`)).data.notes,valid.notes);
  assert.equal((await call('a','jabs')).data.length,1);
  const edit=await call('a',`jabs/${id}`,'PUT',{...valid,medication_id:'wegovy',dose:1.1});assert.equal(edit.status,200);assert.equal(edit.data.substance_id,'semaglutide');assert.equal(edit.data.dose,1.1);
  assert.equal((await call('a',`jabs/${id}`,'DELETE')).status,200);assert.equal((await call('a',`jabs/${id}`)).status,404);
});
test('user B cannot read, replace or delete user A jab, including forged identity headers',async t=>{
  const {call}=harness(t);const {data:a}=await call('a','jabs','POST',valid);
  assert.deepEqual((await call('b','jabs')).data,[]);
  for(const method of ['GET','PUT','DELETE']){
    const r=await call('b',`jabs/${a.id}`,method,method==='PUT'?valid:undefined,{'Cf-Access-Authenticated-User-Email':'a@example.test','X-User-Id':a.user_id});assert.equal(r.status,404);
  }
  assert.equal((await call('a',`jabs/${a.id}`)).data.dose,valid.dose);
  assert.equal((await call('b','jabs','POST',{...valid,user_id:a.user_id})).status,400);
});
test('validation rejects malformed jabs and accepts nearby valid boundaries',async t=>{
  const {call}=harness(t);
  for(const change of [{dose:0},{dose:-1},{dose:'1'},{dose:null},{notes:'x'.repeat(501)},{pain:'Bad'},
    {occurred_at:'2030-06-02T00:00:00Z'},{occurred_at:'2030-02-30T00:00:00Z'},{occurred_at:'2030-05-29T08:00:00'},
    {medication_id:'missing'},{site_id:'missing'},{notes:42}])assert.equal((await call('a','jabs','POST',{...valid,...change})).status,400,JSON.stringify(change));
  assert.equal((await call('a','jabs','POST',{...valid,dose:.0001,notes:'x'.repeat(500),pain:null})).status,201);
});
test('settings preserve UTC instants and isolate timezone, format and PK override/reset',async t=>{
  const {call}=harness(t);const created=await call('a','jabs','POST',valid);
  assert.equal((await call('a','settings','PUT',{timezone:'Europe/Copenhagen',time_format:'12'})).status,200);
  assert.deepEqual((await call('b','settings')).data,{timezone:'UTC',time_format:'24',theme:'system',level_average:'off',weight_unit:'kg',height_cm:null,goal_weight_kg:null,weight_change_start:null,setup_completed_at:null});
  assert.equal((await call('a',`jabs/${created.data.id}`)).data.occurred_at,valid.occurred_at);
  for(const body of [{timezone:'Mars/City',time_format:'24'},{timezone:'UTC',time_format:'auto'}])assert.equal((await call('a','settings','PUT',body)).status,400);
  assert.equal((await call('a','medications/semaglutide','PUT',{halfLife:160,tmax:40,F:.88})).status,200);
  assert.equal((await call('a','medications')).data.substances.find(s=>s.id==='semaglutide').halfLife,160);
  assert.equal((await call('b','medications')).data.substances.find(s=>s.id==='semaglutide').halfLife,168);
  await call('a','medications/semaglutide','DELETE');assert.equal((await call('a','medications')).data.substances.find(s=>s.id==='semaglutide').halfLife,168);
  assert.equal((await call('a','medications/tirzepatide','PUT',{halfLife:120,tmax:200,F:1})).status,400);
});
test('custom PK is all or none, edits persist, and delete preserves used history',async t=>{
  const {call}=harness(t);
  assert.equal((await call('a','medications','POST',{name:'Usage C'})).status,201);
  assert.equal((await call('a','medications','POST',{name:'Partial C',halfLife:36,tmax:4})).status,400);
  const c=await call('a','medications','POST',{name:'Model C',halfLife:36,tmax:4,F:1});assert.equal(c.status,201);
  const id=c.data.id;assert.equal((await call('a','medications')).data.substances.find(s=>s.id===id).F,1);
  assert.equal((await call('a',`medications/${id}`,'PUT',{name:'Model C revised',halfLife:38,tmax:5,F:.9})).status,200);
  const j=await call('a','jabs','POST',{...valid,medication_id:id});assert.equal(j.status,201);assert.equal(j.data.custom_id,id);assert.equal(j.data.substance_id,null);
  assert.equal((await call('a',`medications/${id}`,'DELETE')).status,409);
  await call('a',`jabs/${j.data.id}`,'DELETE');assert.equal((await call('a',`medications/${id}`,'DELETE')).status,200);
});
test('custom medications and sites cannot be read through lists, changed, deleted or referenced across users',async t=>{
  const {call}=harness(t);const c=(await call('a','medications','POST',{name:'Private C',halfLife:24,tmax:3,F:1})).data;
  const site=(await call('a','sites','POST',{name:'Private site',position:20})).data;
  assert.ok(!(await call('b','medications')).data.substances.some(s=>s.id===c.id));assert.ok(!(await call('b','sites')).data.some(s=>s.id===site.id));
  for(const method of ['PUT','DELETE']){
    assert.equal((await call('b',`medications/${c.id}`,method,method==='PUT'?{name:'Hijack',halfLife:20,tmax:2,F:1}:undefined)).status,404);
    assert.equal((await call('b',`sites/${site.id}`,method,method==='PUT'?{name:'Hijack',position:0}:undefined)).status,404);
  }
  assert.equal((await call('b','jabs','POST',{...valid,medication_id:c.id})).status,400);
  assert.equal((await call('b','jabs','POST',{...valid,site_id:site.id})).status,400);
  assert.equal((await call('a','medications')).data.substances.find(s=>s.id===c.id).name,'Private C');
});
test('sites rename, reorder, archive and reactivate without losing jab history',async t=>{
  const {call}=harness(t);await call('a','jabs','POST',valid);
  assert.equal((await call('a','sites/site-1','PUT',{name:'Site renamed',position:19,active:1})).status,200);
  assert.equal((await call('a','sites/site-1','DELETE')).status,200);
  assert.equal((await call('a','bootstrap')).data.sites.find(s=>s.id==='site-1').active,0);
  assert.equal((await call('a','jabs')).data.length,1);
  assert.equal((await call('a','sites/site-1','PUT',{name:'Site renamed',position:0,active:1})).status,200);
  assert.equal((await call('b','sites')).data[0].name,'Abdomen Upper Left');
  assert.equal((await call('a','sites','POST',{name:'Bad order',position:-1})).status,400);
});
test('schema enforces tenant ownership even when bypassing API, including later checkpoint tables',async t=>{
  const {DB,call}=harness(t);const a=(await call('a','jabs','POST',valid)).data;
  const c=(await call('a','medications','POST',{name:'Private',halfLife:24,tmax:3,F:1})).data;
  const b=(await call('b','jabs','POST',valid)).data;
  assert.throws(()=>DB.sqlite.prepare('INSERT INTO jabs(user_id,id,occurred_at,custom_id,dose,site_id) VALUES(?,?,?,?,?,?)').run(b.user_id,'evil',valid.occurred_at,c.id,1,'site-1'),/FOREIGN KEY/);
  DB.sqlite.prepare("INSERT INTO plans(user_id,id,substance_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES(?,?,'semaglutide','interval',7,'08:30','UTC','2030-06-01',1)").run(a.user_id,'plan-a');
  assert.throws(()=>DB.sqlite.prepare("INSERT INTO plan_steps(user_id,plan_id,from_date,dose) VALUES(?,?,'2030-06-08',2)").run(b.user_id,'plan-a'),/FOREIGN KEY/);
  assert.throws(()=>DB.sqlite.prepare("INSERT INTO planned_jabs(user_id,id,plan_id,original_at,scheduled_at,substance_id,dose) VALUES(?,?,'plan-a',?,?,'semaglutide',1)").run(b.user_id,'p',valid.occurred_at,valid.occurred_at),/FOREIGN KEY/);
  const owned=['users','settings','pk_overrides','custom_medications','sites','jabs','plans','plan_weekdays','plan_steps','planned_jabs','weights','side_effects'];
  for(const table of owned)assert.ok(DB.sqlite.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name==='user_id'));
});
test('production auth fails closed and injected unverified identity is rejected',async t=>{
  const {DB}=harness(t);
  const request=new Request('https://journal.test/api/bootstrap',{headers:{'Cf-Access-Authenticated-User-Email':'a@example.test','X-User-Id':'admin','Authorization':'Bearer forged'}});
  const denied=await worker.fetch(request,{DB});assert.equal(denied.status,503);
  assert.equal(DB.sqlite.prepare('SELECT count(*) AS n FROM users').get().n,0);
  const unverified=createApp({authenticate:async()=>({email:'a@example.test',verified:false})});assert.equal((await unverified.fetch(request,{DB})).status,401);
});
test('same-origin writes, error handling, no-store responses and static asset binding',async t=>{
  const {call,DB}=harness(t);assert.equal((await call('a','jabs','POST',valid,{Origin:'https://elsewhere.test'})).status,403);
  assert.equal((await call('a','jabs','POST',valid,{Origin:'https://journal.test'})).status,201);
  assert.equal((await call('a','jabs','POST',valid,{'Content-Type':'text/plain'})).status,415);
  const r=await call('a','jabs');assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('content-security-policy'),/script-src 'self'/);
  const app=createApp({authenticate:async()=>({email:'a@example.test',verified:true})});
  const malformed=await app.fetch(new Request('https://journal.test/api/jabs',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'}),{DB});assert.equal(malformed.status,400);
  const staticResponse=await app.fetch(new Request('https://journal.test/'),{ASSETS:{fetch:async()=>new Response('<html>local asset</html>')}});assert.equal(await staticResponse.text(),'<html>local asset</html>');
});
test('exact security and indexing policy covers assets, JSON and error responses without HSTS',async t=>{
  const {call,DB}=harness(t);
  const expected={
    'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'none'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; manifest-src 'self'; worker-src 'self'",
    'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer',
    'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy':'same-origin', 'Cache-Control':'no-store', 'X-Robots-Tag':'noindex, nofollow',
  };
  const verify=headers=>{for(const [name,value] of Object.entries(expected))assert.equal(headers.get(name),value,name);assert.equal(headers.has('Strict-Transport-Security'),false);};
  const app=createApp({authenticate:async()=>({email:'a@example.test',verified:true})});
  const asset=await app.fetch(new Request('https://journal.test/'),{ASSETS:{fetch:async()=>new Response('<html>asset</html>',{headers:{'Cache-Control':'public','Content-Security-Policy':"default-src *",'Strict-Transport-Security':'max-age=123'}})}});
  assert.equal(asset.status,200);verify(asset.headers);
  const success=await call('a','jabs');assert.equal(success.status,200);verify(success.headers);
  const error=await call('a','jabs/missing');assert.equal(error.status,404);verify(error.headers);
  const closed=await worker.fetch(new Request('https://journal.test/api/jabs'),{DB});assert.equal(closed.status,503);verify(closed.headers);
  const failure=await app.fetch(new Request('https://journal.test/'),{ASSETS:{fetch:async()=>{throw new Error('Synthetic asset failure');}}});assert.equal(failure.status,500);verify(failure.headers);
  const missing=new Headers(success.headers);missing.delete('X-Robots-Tag');assert.throws(()=>verify(missing),/X-Robots-Tag/);
});

// dose-export-1 (Glemway/CagriSema step 9, PLAN CP10): the app's own downloads through its routes. With the switch on,
// data.json is format 10 with catalog.brand_components, and jabs.csv states a Glemway dose once, per ingredient; the same
// account with the switch off reads as before. A Wegovy-only account's CSV is the same either way.
test('dose-export-1: the app download routes follow the combination switch, and a single-product CSV does not change',async t=>{
  const DB=database();t.after(()=>DB.close());
  const app=enabled=>createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>NOW,combinationEnabled:enabled});
  // dose-enable-1: the app's own calls carry its capability header (session.js).
  const get=async(enabled,path)=>{const r=await app(enabled).fetch(new Request('https://journal.test/api/'+path,{headers:{'X-Peakfade-Capabilities':'combination-1'}}),{DB});assert.equal(r.status,200,path);return r.text();};
  const post=async body=>{const r=await app(true).fetch(new Request('https://journal.test/api/jabs',{method:'POST',headers:{'Content-Type':'application/json','X-Peakfade-Capabilities':'combination-1'},body:JSON.stringify(body)}),{DB});assert.equal(r.status,201,JSON.stringify(await r.json()));};
  await post({...valid,medication_id:'wegovy',occurred_at:'2030-05-20T08:00:00.000Z',dose:2.4});
  const plain={csv:await get(false,'export/jabs.csv'),data:JSON.parse(await get(false,'export/data.json'))};
  assert.equal(await get(true,'export/jabs.csv'),plain.csv,'a Wegovy-only account: the same bytes with the switch on');
  assert.equal(plain.data.format_version,9);assert.ok(!('brand_components' in plain.data.catalog));
  await post({...valid,medication_id:'glemway',occurred_at:'2030-05-27T08:00:00.000Z',dose:2.4});
  const data=JSON.parse(await get(true,'export/data.json'));
  assert.equal(data.format_version,10);assert.deepEqual(data.catalog.brand_components,DB.sqlite.prepare('SELECT brand_id,substance_id,position FROM brand_components ORDER BY brand_id,position').all().map(row=>({...row})));
  assert.deepEqual(data.tables.jabs.map(j=>[j.brand_id,j.substance_id,j.dose]).sort(),[['glemway','semaglutide',2.4],['wegovy','semaglutide',2.4]],'the backup keeps the stored rows');
  const [header,...lines]=(await get(true,'export/jabs.csv')).trim().split('\r\n');
  assert.match(header,/"substance_id","dose_mg","dose_basis","components","site_id"/);assert.equal(lines.length,2,'one row per injection');
  assert.ok(lines.some(line=>line.includes('"glemway","","2.4","per_component","semaglutide 2.4 mg; cagrilintide 2.4 mg"')));
  assert.ok(lines.some(line=>line.includes('"wegovy","semaglutide","2.4","per_component","semaglutide 2.4 mg"')));
  // Switched off again (a rollback): the download is as before the step, Glemway row included.
  const back=await get(false,'export/jabs.csv');assert.doesNotMatch(back,/dose_basis/);assert.match(back,/"glemway","semaglutide","2.4"/);
  assert.equal(JSON.parse(await get(false,'export/data.json')).format_version,9);
});
