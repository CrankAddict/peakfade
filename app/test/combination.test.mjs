import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp, mutateRecord } from '../server/worker.js';
import { createApiReader } from '../server/api-reads.js';
import { COMBINATION_ENABLED, COMBINATION_PRODUCTS, COMBINATION_SUBSTANCES, released } from '../server/combination.js';
import { APP_CAPABILITIES } from '../public/lib/session.js';
import { writeFixture, dose, planned, phase, NOW, SECRET } from './api-write-fixtures.mjs';

// Glemway/CagriSema step 2 (CP3): migration 0040 and the dark switch. Daniel's decisions: two catalog entries with one
// composition, "CagriSema" (drug name) and "Glemway" (brand); existing custom CagriSema or cagrilintide medicines stay
// untouched (P5). While COMBINATION_ENABLED is false nobody sees anything new.
const MIGRATION=readFileSync(new URL('../migrations/0040_combination_products.sql',import.meta.url),'utf8');
const NEW_BRANDS=['cagrisema','glemway'],NEW_SUBSTANCE='cagrilintide';
const tables=sql=>sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>row.name);
const snapshot=sql=>Object.fromEntries(tables(sql).map(name=>[name,sql.prepare(`SELECT * FROM "${name}"`).all()]));
const plain=rows=>rows.map(row=>({...row}));
// dose-enable-1: the app's calls carry its capability header (session.js); `capable: false` is a window from before it.
function appFor(DB,{combinationEnabled=false,email='owner@example.test',context,capable=true}={}){
  const app=createApp({authenticate:async()=>({email,verified:true}),now:()=>NOW,combinationEnabled});
  return async(path,method='GET',body)=>{
    const headers={...(body!==undefined?{'Content-Type':'application/json'}:{}),...(context?{'X-Peakfade-Context':context}:{}),...(capable?{'X-Peakfade-Capabilities':APP_CAPABILITIES}:{})};
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{})}),{DB});
    return {status:response.status,body:await response.json()};
  };
}
// The account a live database might hold: doses, a plan, supplies, a model override, a phase text, and custom medicines
// a person named CagriSema and Cagrilintide before the product existed (P5).
function seed(sql){
  sql.exec(`INSERT INTO users(user_id,email) VALUES('owner','owner@example.test');
    INSERT INTO settings(user_id,timezone) VALUES('owner','Europe/Copenhagen');
    INSERT INTO sites(user_id,id,name,position) VALUES('owner','site','Abdomen Upper Left',0);
    INSERT INTO custom_medications(user_id,id,name,half_life,tmax,bioavailability,route) VALUES('owner','custom-cagrisema','CagriSema',168,48,0.8,'Injection'),('owner','custom-cagrilintide','Cagrilintide',NULL,NULL,NULL,'Injection');
    INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,notes) VALUES('owner','dose','2026-11-16T08:00:00.000Z','semaglutide','wegovy',1.7,'site','Synthetic note');
    INSERT INTO jabs(user_id,id,occurred_at,custom_id,dose,site_id) VALUES('owner','custom-dose','2026-11-09T08:00:00.000Z','custom-cagrisema',1.7,'site');
    INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,total_ml) VALUES('owner','pen','Pen','Pen','wegovy',6.8,3);
    INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES('owner','plan','semaglutide','wegovy','interval',7,'09:00','Europe/Copenhagen','2026-11-16',1.7);
    INSERT INTO pk_overrides(user_id,substance_id,half_life,tmax,bioavailability) VALUES('owner','semaglutide',170,48,0.89);
    INSERT INTO phase_text_overrides VALUES('owner','semaglutide','Rising','Own text','Own watch','Own tip');`);
}

test('composition-2: migration 0040 only adds the combination rows; every other row and the app stay byte-identical',async t=>{
  const DB=database({combination:false});t.after(()=>DB.close());const sql=DB.sqlite;seed(sql);
  // The Worker that hides the rows is deployed before 0040 (DEPLOY.md), so it must answer on a database without them.
  const call=appFor(DB),reads=async()=>({bootstrap:await call('bootstrap'),medications:await call('medications'),data:await call('export/data.json')});
  const old=await reads();for(const value of Object.values(old))assert.equal(value.status,200,JSON.stringify(value.body));
  const before=snapshot(sql);
  sql.exec('BEGIN');sql.exec(MIGRATION);sql.exec('COMMIT');
  const after=snapshot(sql);
  assert.deepEqual(Object.keys(after),[...Object.keys(before),'brand_components'].sort());
  for(const name of Object.keys(before))if(!['substances','brands'].includes(name))assert.deepEqual(after[name],before[name],name);
  for(const name of ['substances','brands'])assert.deepEqual(after[name].slice(0,before[name].length),before[name],name);
  assert.deepEqual(plain(after.substances.slice(before.substances.length)).map(({source,...row})=>row),
    [{id:'cagrilintide',name:'Cagrilintide',half_life:168,tmax:48,bioavailability:0.82,source_url:'https://www.novo-pi.com/glemway.pdf',warning:'',route:'Injection'}]);
  assert.match(after.substances.at(-1).source,/^Glemway PI 12\.3 \(Dec 2026, ref\. 5923872\): .* Checked 18 Dec 2026\.$/);
  assert.deepEqual(plain(after.brands.slice(before.brands.length)),[{id:'cagrisema',substance_id:'semaglutide',name:'CagriSema',route:'Injection'},{id:'glemway',substance_id:'semaglutide',name:'Glemway',route:'Injection'}]);
  assert.deepEqual(plain(after.brand_components),[['cagrisema','semaglutide',1],['cagrisema','cagrilintide',2],['glemway','semaglutide',1],['glemway','cagrilintide',2]].map(([brand_id,substance_id,position])=>({brand_id,substance_id,position})));
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  // DEPLOY.md's read-back runs and returns what it says it returns.
  const part=readFileSync(new URL('../DEPLOY.md',import.meta.url),'utf8').split('<!-- 0040-readback-sql -->')[1],readback=/```sql\n([\s\S]*?)```/.exec(part)[1];
  const promised=/It must return one row: `cagrilintide` (\d+), `products` `([^`]+)`, `components` `([^`]+)`, `check_table` (\d+) and `foreign_key_errors` (\d+)\./.exec(part);
  assert.ok(promised);assert.deepEqual({...sql.prepare(readback).get()},{cagrilintide:Number(promised[1]),products:promised[2],components:promised[3],check_table:Number(promised[4]),foreign_key_errors:Number(promised[5])});
  // P5: the person's own CagriSema and Cagrilintide stay custom medicines, with their doses.
  assert.deepEqual(after.custom_medications.map(row=>row.name).sort(),['CagriSema','Cagrilintide']);
  // With the switch off, the bootstrap, the medicine list and the download are the same bytes as before the migration.
  const now=await reads();
  for(const key of Object.keys(old))assert.equal(JSON.stringify(now[key].body),JSON.stringify(old[key].body),key);
  // The file itself: inserts, one new table, and the assertion table it drops again. No UPDATE, DELETE or ALTER.
  const statements=MIGRATION.replace(/--[^\n]*/g,'').split(';').map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean);
  assert.deepEqual(statements.map(s=>s.split(' ').slice(0,3).join(' ')),['INSERT INTO substances(id,name,half_life,tmax,bioavailability,source,source_url,warning,route)','INSERT INTO brands(id,substance_id,name,route)','CREATE TABLE brand_components','INSERT INTO brand_components(brand_id,substance_id,position)','CREATE TABLE combination_products_check','INSERT INTO combination_products_check','DROP TABLE combination_products_check']);
  assert.doesNotMatch(MIGRATION.replace(/--[^\n]*/g,''),/\b(UPDATE|DELETE|ALTER|REPLACE)\b/i);
});

test('composition-2: migration 0040 refuses to run when an anchor or the component order is wrong, and keeps nothing',()=>{
  const variants=[
    ['a product stored on another substance',[["('glemway','semaglutide','Glemway','Injection')","('glemway','tirzepatide','Glemway','Injection')"]],/CHECK constraint failed: wrong_anchor/],
    ['a product anchored consistently on the wrong substance',[["('glemway','semaglutide','Glemway','Injection')","('glemway','tirzepatide','Glemway','Injection')"],["('glemway','semaglutide',1)","('glemway','tirzepatide',1)"]],/CHECK constraint failed: wrong_anchor/],
    ['a first component that is not the stored substance',[["('glemway','semaglutide',1),('glemway','cagrilintide',2)","('glemway','cagrilintide',1),('glemway','semaglutide',2)"]],/CHECK constraint failed: unanchored/],
    ['a gap in the positions',[["('cagrisema','cagrilintide',2)","('cagrisema','cagrilintide',3)"]],/CHECK constraint failed: broken_order/],
    ['a single component',[["('cagrisema','semaglutide',1),('cagrisema','cagrilintide',2),","('cagrisema','semaglutide',1),"]],/CHECK constraint failed: broken_order/],
    ['a component without a substance row',[["('glemway','cagrilintide',2)","('glemway','cagrilintidx',2)"]],/FOREIGN KEY constraint failed/],
  ];
  for(const [name,edits,error] of variants){
    const DB=database({combination:false}),sql=DB.sqlite;seed(sql);
    let text=MIGRATION;for(const [from,to] of edits){assert.ok(text.includes(from),name);text=text.replace(from,to);}
    const before=snapshot(sql);
    sql.exec('BEGIN');assert.throws(()=>sql.exec(text),error,name);sql.exec('ROLLBACK');
    assert.deepEqual(snapshot(sql),before,name);
    // The nearby valid case: the file as written then applies to the same database, once.
    sql.exec('BEGIN');sql.exec(MIGRATION);sql.exec('COMMIT');assert.equal(sql.prepare('SELECT count(*) AS n FROM brand_components').get().n,4,name);
    const applied=snapshot(sql);
    sql.exec('BEGIN');assert.throws(()=>sql.exec(MIGRATION),/UNIQUE|PRIMARY KEY|already exists/,name);sql.exec('ROLLBACK');
    assert.deepEqual(snapshot(sql),applied,name);DB.close();
  }
});

test('composition-2: the server constant mirrors the migration, and the switch is on (dose-enable-1)',()=>{
  const DB=database(),sql=DB.sqlite;
  try{
    const parts={};for(const row of sql.prepare('SELECT brand_id,substance_id FROM brand_components ORDER BY brand_id,position').all())(parts[row.brand_id]??=[]).push(row.substance_id);
    assert.deepEqual(parts,Object.fromEntries(Object.entries(COMBINATION_PRODUCTS).map(([id,list])=>[id,[...list]])));
    for(const [id,list] of Object.entries(COMBINATION_PRODUCTS))assert.equal(sql.prepare('SELECT substance_id FROM brands WHERE id=?').get(id).substance_id,list[0],id);
    const anchors=new Set(sql.prepare('SELECT substance_id FROM brands WHERE id NOT IN (SELECT brand_id FROM brand_components)').all().map(row=>row.substance_id));
    assert.deepEqual([...new Set(Object.values(parts).flat())].filter(id=>!anchors.has(id)),[...COMBINATION_SUBSTANCES]);
  }finally{DB.close();}
  // dose-enable-1 (PLAN CP13): on. Off (a rollback) still refuses the products, as below.
  assert.equal(COMBINATION_ENABLED,true);
  for(const id of [...NEW_BRANDS,NEW_SUBSTANCE]){assert.equal(released(id),true,id);assert.equal(released(id,false),false,id);}
  for(const id of ['wegovy','semaglutide','custom-cagrisema'])for(const enabled of [true,false])assert.equal(released(id,enabled),true,id);
});

test('composition-2: switch off, nothing new in the app, coach view, API or downloads, and every write naming the products answers as an unknown medicine does',async t=>{
  const f=writeFixture(t),sql=f.db.sqlite,key=(await f.key('owner',{can_write:true,can_delete:true})).key,UNKNOWN='not-a-medicine',UNKNOWN_SUBSTANCE='not-a-substance';
  const hidden=list=>list.filter(row=>[...NEW_BRANDS,NEW_SUBSTANCE].includes(row.id)).map(row=>row.id);
  for(const path of ['bootstrap','medications']){
    const {status,body}=await f.mutate(path,'GET');assert.equal(status,200);
    assert.deepEqual(hidden(body.choices),[],path);assert.deepEqual(hidden(body.substances),[],path);assert.ok(body.choices.every(choice=>!('components' in choice)),path);
  }
  const download=(await f.mutate('export/data.json','GET')).body.catalog;assert.deepEqual(hidden(download.brands),[]);assert.deepEqual(hidden(download.substances),[]);
  const read=(await f.call('/v1/subjects/self/records/medications',key)).body.data;assert.deepEqual(hidden(read.choices),[]);assert.deepEqual(hidden(read.substances),[]);
  const shared=(await f.call('/v1/subjects/self/exports/json',key)).body.data.content.catalog;assert.deepEqual(hidden(shared.brands),[]);assert.deepEqual(hidden(shared.substances),[]);
  const link=f.link(),coach=appFor(f.db,{email:'coach@example.test',context:'coach:'+link});
  const viewed=await coach('bootstrap');assert.equal(viewed.status,200,JSON.stringify(viewed.body));assert.deepEqual(hidden(viewed.body.choices),[]);assert.deepEqual(hidden(viewed.body.substances),[]);
  // The app's writes: each product id gets exactly the answer an unknown medicine gets.
  const app=async(make,unknown=UNKNOWN,ids=NEW_BRANDS)=>{
    const expected=await make(unknown);assert.ok(expected.status>=400,JSON.stringify(expected));
    for(const id of ids)assert.deepEqual(await make(id),expected,id);
  };
  await app(id=>f.mutate('jabs','POST',{...dose,medication_id:id}));
  await app(id=>f.mutate('jabs/dose','PUT',{...dose,medication_id:id}));
  await app(id=>f.mutate('plans','POST',{...planned,medication_id:id}));
  await app(id=>f.mutate('plans/plan','PUT',{plan:{...planned,medication_id:id}}));
  await app(id=>f.mutate('add-jab','POST',{jab:{...dose,medication_id:id}}));
  await app(id=>f.mutate('add-jab','POST',{jab:{...dose,medication_id:id},repeat_days:7}));
  await app(id=>f.mutate('vials','POST',{type:'Pen',medication_id:id,total_mg:6.8,total_ml:3}));
  for(const make of [id=>f.mutate('medications/'+id,'PUT',{halfLife:168,tmax:48,F:0.82}),id=>f.mutate('medications/'+id,'DELETE'),
    id=>f.mutate('phase-texts/'+id,'PUT',phase),id=>f.mutate('phase-texts/'+id,'GET')])await app(make,UNKNOWN_SUBSTANCE,[NEW_SUBSTANCE]);
  // The API's and MCP's writes (the same handlers): the same status and error code as an unknown medicine.
  const api=async(make,unknown=UNKNOWN,ids=NEW_BRANDS)=>{
    const answer=async id=>{const {status,body}=await make(id);return {status,code:body.error?.code};};
    const expected=await answer(unknown);assert.ok(expected.status>=400,JSON.stringify(expected));
    for(const id of ids)assert.deepEqual(await answer(id),expected,id);
  };
  await api(id=>f.save(key,'records/doses',{...dose,medication_id:id}));
  await api(async id=>f.save(key,'records/doses/dose',{...dose,medication_id:id},{method:'PUT',token:await f.version(key)}));
  await api(id=>f.save(key,'records/plans',{...planned,medication_id:id}));
  await api(id=>f.save(key,'dose-actions',{action:'log',jab:{...dose,medication_id:id}}));
  await api(id=>f.save(key,'dose-actions',{action:'log_and_plan',jab:{...dose,medication_id:id},repeat_days:7}));
  await api(id=>f.save(key,'records/supplies',{type:'Pen',medication_id:id,total_mg:6.8,total_ml:3}));
  await api(async id=>f.save(key,'records/medications/'+id,{halfLife:168,tmax:48,F:0.82},{method:'PUT',token:await f.version(key)}),UNKNOWN_SUBSTANCE,[NEW_SUBSTANCE]);
  await api(async id=>f.save(key,'records/phase-texts/'+id,phase,{method:'PUT',token:await f.version(key)}),UNKNOWN_SUBSTANCE,[NEW_SUBSTANCE]);
  await api(async id=>f.save(key,'archives/medication-model/'+id,{},{token:await f.version(key)}),UNKNOWN_SUBSTANCE,[NEW_SUBSTANCE]);
  // A coach with planning rights: the same refusal.
  await app(id=>coach('plans','POST',{...planned,medication_id:id}));
  // Nothing anywhere names the products.
  for(const [table,column] of [['jabs','brand_id'],['plans','brand_id'],['vials','brand_id'],['pk_overrides','substance_id'],['phase_text_overrides','substance_key'],['plans','substance_id'],['jabs','substance_id']])
    assert.equal(sql.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} IN ('cagrisema','glemway','cagrilintide')`).get().n,0,table);
});

test('composition-2: switch on, choices carry ordered components, writes work, and existing products stay byte-identical',async t=>{
  const f=writeFixture(t),on=appFor(f.db,{combinationEnabled:true});
  const off=(await f.mutate('bootstrap','GET')).body,boot=(await on('bootstrap')).body;
  const added=boot.choices.filter(choice=>NEW_BRANDS.includes(choice.id));
  assert.deepEqual(added.sort((a,b)=>a.id.localeCompare(b.id)),[
    {id:'cagrisema',name:'CagriSema',substance_id:'semaglutide',route:'Injection',dose_unit:'mg',components:['semaglutide','cagrilintide']},
    {id:'glemway',name:'Glemway',substance_id:'semaglutide',route:'Injection',dose_unit:'mg',components:['semaglutide','cagrilintide']}]);
  const model=boot.substances.find(s=>s.id===NEW_SUBSTANCE);
  assert.deepEqual([model.halfLife,model.tmax,model.F,model.route,model.overridden],[168,48,0.82,'Injection',false]);
  // Every existing product, and everything else in the bootstrap, is the same bytes with the switch on or off.
  const rest=value=>JSON.stringify({...value,choices:value.choices.filter(c=>!NEW_BRANDS.includes(c.id)),substances:value.substances.filter(s=>s.id!==NEW_SUBSTANCE)});
  assert.equal(rest(boot),rest(off));
  assert.equal(JSON.stringify((await on('medications')).body.choices.filter(c=>!NEW_BRANDS.includes(c.id))),JSON.stringify(off.choices));
  // The API reads the same catalog when its switch is on.
  const key=(await f.key('owner',{can_write:true})).key,reader=createApiReader({enabled:true,now:f.now,mutate:mutateRecord,combinationEnabled:true});
  const listed=await reader(new Request('https://api.peakfade.com/v1/subjects/self/records/medications',{headers:{Authorization:'Bearer '+key}}),{DB:f.db,API_CURSOR_SECRET:SECRET});
  assert.deepEqual((await listed.json()).data.choices.find(c=>c.id==='glemway').components,['semaglutide','cagrilintide']);
  // Writes: a dose stores its brand and the anchor, a plan the same, a model override for the new substance saves.
  const saved=await on('jabs','POST',{...dose,medication_id:'glemway'});assert.equal(saved.status,201,JSON.stringify(saved.body));
  assert.deepEqual([saved.body.brand_id,saved.body.substance_id,saved.body.custom_id,saved.body.dose],['glemway','semaglutide',null,dose.dose]);
  const plan=await on('plans','POST',{...planned,medication_id:'cagrisema'});assert.equal(plan.status,201,JSON.stringify(plan.body));
  assert.deepEqual([plan.body.brand_id,plan.body.substance_id,plan.body.medication_id],['cagrisema','semaglutide','cagrisema']);
  assert.equal((await on('medications/cagrilintide','PUT',{halfLife:160,tmax:48,F:0.82})).status,200);
  assert.deepEqual(f.db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);

  // Switched off again (a rollback): the account's saved entries keep their catalog rows and components; new ones are refused.
  const back=(await f.mutate('bootstrap','GET')).body;
  assert.deepEqual(back.choices.filter(c=>NEW_BRANDS.includes(c.id)).map(c=>[c.id,c.components]).sort(),[['cagrisema',['semaglutide','cagrilintide']],['glemway',['semaglutide','cagrilintide']]]);
  assert.equal(back.substances.find(s=>s.id===NEW_SUBSTANCE).halfLife,160);
  assert.equal(back.jabs.find(j=>j.id===saved.body.id).brand_id,'glemway');
  assert.deepEqual((await f.mutate('jabs','POST',{...dose,medication_id:'glemway'})).body,{error:'Medicine not found.',code:'medication_not_found'});
  assert.equal((await f.mutate('jabs/'+saved.body.id,'DELETE')).status,200);
  // Another account, with no combination records, still sees nothing new.
  const other=appFor(f.db,{email:'other@example.test'});
  assert.deepEqual((await other('bootstrap')).body.choices.filter(c=>NEW_BRANDS.includes(c.id)),[]);
});
