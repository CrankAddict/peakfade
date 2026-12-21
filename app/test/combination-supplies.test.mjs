// dose-pens-1 (Glemway/CagriSema step 10, PLAN CP11): a CagriSema or Glemway supply is a number of pens of one strength.
// Migration 0041 and its triggers, the shared supply handlers (app, /v1 and MCP), bulk links, the API's supply records and
// events, the downloads and the Supplies screen. Made-up accounts; the switcher moves from Wegovy 2.4 mg to Glemway
// 2.4 mg/2.4 mg (test/export-scenarios.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { exportData } from '../server/export.js';
import { seedAccounts,EXPORT_NOW } from './export-scenarios.mjs';
import { writeFixture } from './api-write-fixtures.mjs';
import { vialFacts,compatibleSupplies,preferredVial } from '../public/lib/logs.js';
import { renderVials,renderLogForm,renderSupplyLinkDialog,supplyLinkTotal,linkableJabs } from '../public/lib/logs-ui.js';
import { logPayload,vialBody } from '../public/lib/logs-controller.js';
import { errorText } from '../public/lib/session.js';
import { english } from '../public/lib/i18n/translator.js';

const MIGRATION=readFileSync(new URL('../migrations/0041_combination_supplies.sql',import.meta.url),'utf8');
const RECREATED=['combination_pens_insert','combination_pens_update','vial_jab_insert','vial_jab_update','vial_history_update','api_audit_vials_insert','api_audit_vials_update','api_audit_vials_delete','reminder_supply_jab','reminder_supply_jab_edit','reminder_supply_other'];
const plain=rows=>rows.map(row=>({...row}));
const tables=sql=>sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>row.name);
const snapshot=sql=>Object.fromEntries(tables(sql).map(name=>[name,plain(sql.prepare(`SELECT * FROM "${name}"`).all())]));
const schema=sql=>plain(sql.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all());
const ok=r=>{assert.ok(r.status<300,JSON.stringify(r.body));return r.body;};
const codeOf=r=>r.body?.error?.code??r.body?.code;
const CHOICES=[{id:'cagrisema',name:'CagriSema',substance_id:'semaglutide',route:'Injection',components:['semaglutide','cagrilintide']},
  {id:'glemway',name:'Glemway',substance_id:'semaglutide',route:'Injection',components:['semaglutide','cagrilintide']}];

function appFor(DB,{email,combinationEnabled=false,now=()=>EXPORT_NOW}){
  const app=createApp({authenticate:async()=>({email,verified:true}),now,combinationEnabled});
  return async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})}),{DB});
    return {status:response.status,text:await response.text()};
  };
}

test('dose-pens-1: 0041 adds two NULL columns and changes no existing row, index or other trigger; the switch-off Worker reads the same bytes',async t=>{
  const DB=database({combinationSupplies:false});t.after(()=>DB.close());const sql=DB.sqlite;seedAccounts(sql);
  // Supplies of every kind before 0041: a priced vial, a pack, an Other with a use and a linked pen (which starts a supply).
  sql.exec(`INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,total_ml,price,currency,price_order) VALUES('single','vial','Vial','Priced vial','ozempic',10,2,'250.10','DKK',1);
    INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,tablets_per_pack,mg_per_tablet) VALUES('single','pack','Pack','Tablets','rybelsus',210,30,7);
    INSERT INTO vials(user_id,id,type,name,pieces) VALUES('single','needles','Other','Needles',100);
    INSERT INTO jab_supply_uses(user_id,jab_id,supply_id) VALUES('single','s1','needles');
    UPDATE jabs SET vial_id='pen' WHERE user_id='single' AND id='s2';`);
  const call=appFor(DB,{email:'single@example.test'}),reads=()=>Promise.all(['bootstrap','vials','export/data.json','export/supplies.csv'].map(path=>call(path)));
  // DEPLOY.md: this Worker runs before 0041, so with the switch off its supply writes name neither new column.
  const added=await call('vials','POST',{type:'Pen',name:'Before 0041',medication_id:'wegovy',total_mg:2.4,total_ml:.75,first_used_override:null});assert.equal(added.status,201,added.text);
  const linked=await call('link-jabs','POST',{vial_id:'pen',jab_ids:['s1']});assert.equal(linked.status,200,linked.text);
  const old=await reads();for(const r of old)assert.equal(r.status,200,r.text);
  const before=snapshot(sql),shape=schema(sql);
  sql.exec('BEGIN');sql.exec(MIGRATION);sql.exec('COMMIT');
  const after=snapshot(sql);
  assert.deepEqual(Object.keys(after),Object.keys(before));
  for(const name of Object.keys(before))if(name!=='vials')assert.deepEqual(after[name],before[name],name);
  assert.ok(after.vials.length===before.vials.length&&after.vials.every(v=>v.pens===null&&v.mg_per_pen===null));
  assert.deepEqual(after.vials.map(({pens,mg_per_pen,...v})=>v),before.vials);
  // Only the vials table's definition and the eleven triggers changed; every index and other trigger is the same.
  const rest=rows=>rows.filter(row=>!RECREATED.includes(row.name)&&row.name!=='vials');
  assert.deepEqual(rest(schema(sql)),rest(shape));
  assert.deepEqual(schema(sql).filter(row=>row.type==='trigger'&&RECREATED.includes(row.name)).map(row=>row.name),[...RECREATED].sort());
  assert.deepEqual(plain(sql.prepare('PRAGMA foreign_key_check').all()),[]);
  // DEPLOY.md: this Worker comes first. With the switch off it answers the same bytes before and after 0041.
  assert.deepEqual(await reads(),old);
  // An existing supply still edits, links and empties as before.
  assert.equal((await call('vials/vial','PUT',{type:'Vial',name:'Priced vial',medication_id:'ozempic',total_mg:10,total_ml:2,active:0})).status,200);
  // DEPLOY.md's read-back runs and returns what it says it returns.
  const part=readFileSync(new URL('../DEPLOY.md',import.meta.url),'utf8').split('<!-- 0041-readback-sql -->')[1],readback=/```sql\n([\s\S]*?)```/.exec(part)[1];
  const promised=/It must return one row: `columns` (\d+), `set_rows` (\d+), `triggers` (\d+) and `foreign_key_errors` (\d+)\./.exec(part);
  assert.deepEqual({...sql.prepare(readback).get()},{columns:+promised[1],set_rows:+promised[2],triggers:+promised[3],foreign_key_errors:+promised[4]});
  assert.deepEqual(promised.slice(1).map(Number),[1,0,11,0]);
});

test('dose-pens-1: 0041\'s triggers hold the pen rules at the database, whatever writes them',t=>{
  const DB=database();t.after(()=>DB.close());const sql=DB.sqlite;seedAccounts(sql);
  const refused=(statement,message)=>assert.throws(()=>sql.exec(statement),new RegExp(message),statement);
  const supply=(id,values)=>`INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,total_ml,pens,mg_per_pen) VALUES('switcher','${id}',${values})`;
  sql.exec(supply('carton',"'Pen','Glemway carton','glemway',9.6,3,4,2.4"));
  // A combination supply: a Pen, whole pens from 1 to 100, a strength above 0, and its totals; anything else is refused.
  for(const values of ["'Vial','x','glemway',9.6,3,4,2.4","'Pen','x','glemway',9.6,3,NULL,NULL","'Pen','x','glemway',0,0,0,2.4","'Pen','x','glemway',242.4,75.75,101,2.4",
    "'Pen','x','glemway',6,1.875,2.5,2.4","'Pen','x','glemway',0,3,4,0","'Pen','x','glemway',9.5,3,4,2.4","'Pen','x','glemway',9.6,2,4,2.4","'Pen','x','cagrisema',9.6,3,4,NULL"])
    refused(supply('bad',values),'Combination pens need whole pens and a strength per pen');
  // Every other supply keeps both columns NULL.
  refused(supply('bad',"'Pen','x','wegovy',9.6,3,4,2.4"),'Combination pens need');refused(supply('bad',"'Pen','x','wegovy',9.6,3,NULL,2.4"),'Combination pens need');
  sql.exec(supply('spare',"'Pen','Wegovy spare','wegovy',9.6,3,NULL,NULL"));
  refused(`UPDATE vials SET pens=5 WHERE user_id='switcher' AND id='carton'`,'Combination pens need');
  refused(`UPDATE vials SET pens=4,mg_per_pen=2.4 WHERE user_id='switcher' AND id='spare'`,'Combination pens need');
  // One dose per pen, at the pen's strength. A CagriSema-logged dose may use a Glemway-logged pen; a Wegovy dose may not,
  // nor a Glemway dose a Wegovy pen.
  const jab=(id,brand,dose,vial)=>`INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,vial_id) VALUES('switcher','${id}','2026-11-30T08:00:00.000Z','semaglutide','${brand}',${dose},'site','${vial}')`;
  refused(jab('x1','glemway',1.7,'carton'),'Pen strength mismatch');
  refused(jab('x2','wegovy',2.4,'carton'),'Vial ownership or medication mismatch');
  refused(jab('x3','glemway',2.4,'pen'),'Vial ownership or medication mismatch');
  sql.exec(`UPDATE jabs SET vial_id='carton' WHERE user_id='switcher' AND id IN ('g1','g2','g3')`);
  sql.exec(jab('c4','cagrisema',2.4,'carton'));
  refused(jab('g5','glemway',2.4,'carton'),'Every pen is used');
  refused(`UPDATE jabs SET vial_id='carton' WHERE user_id='switcher' AND id='w1'`,'Vial ownership or medication mismatch');
  refused(`UPDATE jabs SET dose=1.7 WHERE user_id='switcher' AND id='g1'`,'Pen strength mismatch');
  // The supply keeps its linked doses: no fewer pens than doses, and their strength.
  refused(`UPDATE vials SET pens=3,total_mg=${3*2.4},total_ml=2.25 WHERE user_id='switcher' AND id='carton'`,'Every pen is used');
  refused(`UPDATE vials SET mg_per_pen=1.7,total_mg=${4*1.7} WHERE user_id='switcher' AND id='carton'`,'Pen strength mismatch');
  // Deleting or moving a dose frees its pen; the count is the linked doses, so nothing else needs updating.
  sql.exec(`DELETE FROM jabs WHERE user_id='switcher' AND id='c4'`);sql.exec(jab('g6','glemway',2.4,'carton'));
  sql.exec(`UPDATE jabs SET vial_id=NULL WHERE user_id='switcher' AND id='g6'`);sql.exec(`UPDATE vials SET active=0 WHERE user_id='switcher' AND id='carton'`);
  assert.equal(sql.prepare("SELECT count(*) n FROM jabs WHERE user_id='switcher' AND vial_id='carton'").get().n,3);
});

test('dose-pens-1: the app adds a carton as pens and a strength per pen; each dose uses one pen of its strength, and edits and deletions reconcile',async t=>{
  const f=writeFixture(t,{combinationEnabled:true}),sql=f.db.sqlite;
  const add=changes=>f.mutate('vials','POST',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:4,mg_per_pen:2.4,...changes});
  const carton=ok(await add());
  assert.deepEqual([carton.pens,carton.mg_per_pen,carton.total_mg,carton.total_ml,carton.type],[4,2.4,9.6,3,'Pen']);
  for(const [changes,code] of [[{pens:undefined},'pens_range'],[{pens:0},'pens_range'],[{pens:101},'pens_range'],[{pens:2.5},'pens_range'],[{pens:'4'},'pens_range'],
    [{mg_per_pen:0},'mg_per_pen_range'],[{mg_per_pen:undefined},'mg_per_pen_range'],[{mg_per_pen:'2.4'},'mg_per_pen_range'],[{type:'Vial'},'combination_pen_type'],
    [{total_mg:9.6},'combination_pen_fields'],[{total_ml:3},'combination_pen_fields'],[{total_iu:3},'supply_unit_mismatch']]){
    const r=await add(changes);assert.deepEqual([r.status,codeOf(r)],[400,code],JSON.stringify(changes));
  }
  const wegovy=await f.mutate('vials','POST',{type:'Pen',medication_id:'wegovy',total_mg:9.6,total_ml:3,pens:4,mg_per_pen:2.4});
  assert.deepEqual([wegovy.status,codeOf(wegovy)],[400,'pens_combination_only']);
  // Three Glemway doses, then a CagriSema-logged dose of the same strength, use the four pens.
  const jab=(day,changes={})=>({occurred_at:`2026-11-${day}T08:00:00.000Z`,timezone:'Europe/Copenhagen',medication_id:'glemway',dose:2.4,site_id:'site',notes:'',vial_id:carton.id,...changes});
  const ids=[];for(const day of ['02','09','16'])ids.push(ok(await f.mutate('jabs','POST',jab(day))).id);
  const left=async()=>{const data=JSON.parse(JSON.stringify(ok(await f.mutate('bootstrap','GET'))));return vialFacts(data.vials.find(v=>v.id===carton.id),{...data,choices:CHOICES},Date.parse('2026-11-16T12:00:00Z')).pensLeft;};
  assert.equal(await left(),1);
  const split=await f.mutate('jabs','POST',jab('16',{dose:1.2}));assert.deepEqual([split.status,codeOf(split)],[400,'supply_strength_mismatch'],'never split');
  const other=await f.mutate('jabs','POST',jab('16',{medication_id:'wegovy'}));assert.deepEqual([other.status,codeOf(other)],[400,'supply_item_not_found']);
  ids.push(ok(await f.mutate('jabs','POST',jab('16',{medication_id:'cagrisema'}))).id);assert.equal(await left(),0);
  const fifth=await f.mutate('jabs','POST',jab('16'));assert.deepEqual([fifth.status,codeOf(fifth)],[409,'supply_pens_exceeded']);
  assert.equal(sql.prepare('SELECT count(*) n FROM jabs WHERE vial_id=?').get(carton.id).n,4);
  // Edits and deletions: a dose's own pen is free for its own edit, a changed strength is refused, and an unlinked or
  // deleted dose frees its pen.
  const edit=(id,changes)=>f.mutate('jabs/'+id,'PUT',{...jab('09'),...changes});
  assert.equal((await edit(ids[1],{notes:'Same pen'})).status,200);
  const stronger=await edit(ids[1],{dose:1.7});assert.deepEqual([stronger.status,codeOf(stronger)],[400,'supply_strength_mismatch']);
  assert.equal((await edit(ids[1],{vial_id:null})).status,200);assert.equal(await left(),1);
  assert.equal((await f.mutate('jabs/'+ids[0],'DELETE')).status,200);assert.equal(await left(),2);
  // The supply itself: no fewer pens than linked doses, their strength, and more pens are welcome.
  const save=changes=>f.mutate('vials/'+carton.id,'PUT',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:4,mg_per_pen:2.4,...changes});
  const fewer=await save({pens:1});assert.deepEqual([fewer.status,codeOf(fewer)],[409,'supply_pens_below_used']);
  const weaker=await save({mg_per_pen:1.7});assert.deepEqual([weaker.status,codeOf(weaker)],[409,'supply_strength_mismatch']);
  assert.deepEqual((({pens,total_mg,total_ml})=>[pens,total_mg,total_ml])(ok(await save({pens:5}))),[5,12,3.75]);
  // Mark empty sends the pens again (logs-controller.js vialBody), and Reopen too.
  const stored=sql.prepare('SELECT * FROM vials WHERE id=?').get(carton.id);
  assert.deepEqual(vialBody({...stored,active:0}),{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:5,mg_per_pen:2.4,first_used_override:null,active:0});
  assert.equal((await f.mutate('vials/'+carton.id,'PUT',vialBody({...stored,active:0}))).status,200);
  assert.equal((await f.mutate('vials/'+carton.id,'PUT',vialBody({...stored,active:1}))).status,200);
  // A plan only forecasts: planned doses never use a pen.
  ok(await f.mutate('plans','POST',{medication_id:'glemway',rule:'interval',interval_days:7,local_time:'09:00',timezone:'Europe/Copenhagen',start_date:'2026-11-23',dose:2.4}));
  assert.equal(sql.prepare('SELECT count(*) n FROM jabs WHERE vial_id=?').get(carton.id).n,2);assert.equal(await left(),3);
  // With the switch off the same Worker never names the columns: a pen field is an unknown field.
  const off=writeFixture(t);const r=await off.mutate('vials','POST',{type:'Pen',medication_id:'ozempic',total_mg:9.6,total_ml:3,pens:4});
  assert.deepEqual([r.status,codeOf(r)],[400,'unknown_fields']);
});

test('dose-pens-1: linking earlier doses counts pens: a bulk link beyond the pens left or of another strength is refused whole',async t=>{
  const f=writeFixture(t,{combinationEnabled:true}),sql=f.db.sqlite;
  const carton=ok(await f.mutate('vials','POST',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:2,mg_per_pen:2.4}));
  const jab=(day,changes={})=>({occurred_at:`2026-11-${day}T08:00:00.000Z`,timezone:'Europe/Copenhagen',medication_id:'glemway',dose:2.4,site_id:'site',notes:'',...changes});
  const g=[];for(const day of ['02','09','16'])g.push(ok(await f.mutate('jabs','POST',jab(day))).id);
  const lower=ok(await f.mutate('jabs','POST',jab('15',{dose:1.7}))).id,cagri=ok(await f.mutate('jabs','POST',jab('14',{medication_id:'cagrisema'}))).id;
  const linked=()=>sql.prepare('SELECT count(*) n FROM jabs WHERE vial_id=?').get(carton.id).n;
  const link=ids=>f.mutate('link-jabs','POST',{vial_id:carton.id,jab_ids:ids});
  let r=await link(g);assert.deepEqual([r.status,codeOf(r),linked()],[409,'supply_pens_exceeded',0],'three doses, two pens');
  r=await link([g[0],lower]);assert.deepEqual([r.status,codeOf(r),linked()],[400,'supply_strength_mismatch',0],'never split');
  r=await link([g[0],cagri]);assert.equal(r.status,200,JSON.stringify(r.body));assert.deepEqual(r.body.remaining,{pens:0});
  r=await link([g[1]]);assert.deepEqual([r.status,codeOf(r),linked()],[409,'supply_pens_exceeded',2]);
  // The API's link action reaches the same handler and is refused; the API says an app refusal in its own codes
  // (api-writes.js: 409 state_changed, 400 as 422 invalid_value), as for every other one.
  const key=(await f.key('owner',{can_write:true})).key;
  const api=await f.save(key,'dose-actions',{action:'link_supplies',vial_id:carton.id,jab_ids:[g[2]]},{token:await f.version(key)});
  assert.deepEqual([api.status,codeOf(api),linked()],[409,'state_changed',2],JSON.stringify(api.body));
  const unlinked=ok(await f.mutate('vials','POST',{type:'Pen',name:'Second carton',medication_id:'glemway',pens:4,mg_per_pen:2.4}));
  const weak=await f.save(key,'dose-actions',{action:'link_supplies',vial_id:unlinked.id,jab_ids:[lower]},{token:await f.version(key)});
  assert.deepEqual([weak.status,codeOf(weak)],[422,'invalid_value'],JSON.stringify(weak.body));
  assert.equal(sql.prepare('SELECT count(*) n FROM jabs WHERE vial_id=?').get(unlinked.id).n,0);
  // Another product's supply keeps its own rule: a Wegovy pen takes no Glemway dose.
  const pen=ok(await f.mutate('vials','POST',{type:'Pen',medication_id:'wegovy',total_mg:9.6,total_ml:3}));
  r=await f.mutate('link-jabs','POST',{vial_id:pen.id,jab_ids:[g[1]]});assert.deepEqual([r.status,codeOf(r)],[400,'supply_item_not_found']);
});

test('dose-pens-1: the API\'s supply records and events state their components; a pen lists each drug at its strength per pen and no substance',async t=>{
  for(const combinationEnabled of [false,true]){
    const f=writeFixture(t,{combinationEnabled}),k=(await f.key('owner',{can_write:true})).key,link=f.link(),coach=(await f.key('coach',{people:['coach:'+link]})).key;
    if(combinationEnabled)ok(await f.mutate('vials','POST',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:4,mg_per_pen:2.4,price:'200.00',currency:'EUR'}));
    const own=ok(await f.call('/v1/subjects/self/records/supplies',k)).data,shared=ok(await f.call('/v1/subjects/coach:'+link+'/records/supplies',coach)).data;
    const vial=own.find(v=>v.id==='vial'),other=own.find(v=>v.id==='supply');
    assert.ok(!('dose_basis' in other)&&!('components' in other),'an Other supply names no medicine');
    if(!combinationEnabled){for(const row of [...own,...shared])assert.doesNotMatch(JSON.stringify(row),/dose_basis|components|pens|mg_per_pen/);continue;}
    assert.deepEqual([vial.dose_basis,vial.components,'substance_id' in vial,vial.pens,vial.mg_per_pen],['per_component',[{substance_id:'semaglutide',total_mg:10}],false,null,null]);
    for(const rows of [own,shared]){
      const carton=rows.find(v=>v.brand_id==='glemway');
      assert.deepEqual([carton.substance_id,carton.pens,carton.mg_per_pen,carton.dose_basis,carton.components],[null,4,2.4,'per_component',
        [{substance_id:'semaglutide',mg_per_pen:2.4,total_mg:9.6},{substance_id:'cagrilintide',mg_per_pen:2.4,total_mg:9.6}]]);
    }
    assert.equal(own.find(v=>v.brand_id==='glemway').price,'200.00');
    assert.doesNotMatch(JSON.stringify(shared),/200\.00|EUR|"price"|currency/,'the price per pen stays the owner\'s');
    // A supply event's data: the same components. (A priced supply's edit sends no data, only invalidate, as before.)
    const plainCarton=ok(await f.mutate('vials','POST',{type:'Pen',name:'CagriSema carton',medication_id:'cagrisema',pens:4,mg_per_pen:1.7}));
    const snap=ok(await f.call('/v1/subjects/self/snapshot',k));
    ok(await f.mutate('vials/'+plainCarton.id,'PUT',{type:'Pen',name:'Renamed carton',medication_id:'cagrisema',pens:4,mg_per_pen:1.7}));
    const event=ok(await f.call('/v1/subjects/self/changes?cursor='+snap.changes_cursor,k)).events.find(e=>e.entity.kind==='supplies'&&e.data);
    assert.deepEqual([event.data.name,event.data.substance_id,event.data.pens,event.data.mg_per_pen,event.data.dose_basis,event.data.components],
      ['Renamed carton',null,4,1.7,'per_component',[{substance_id:'semaglutide',mg_per_pen:1.7,total_mg:6.8},{substance_id:'cagrilintide',mg_per_pen:1.7,total_mg:6.8}]]);
    // A /v1 supply write uses the app's handler and its rules; the API says a refusal as 422 invalid_value.
    const write=await f.save(k,'records/supplies',{type:'Pen',medication_id:'glemway',total_mg:9.6,total_ml:3});
    assert.deepEqual([write.status,codeOf(write)],[422,'invalid_value'],JSON.stringify(write.body));
    assert.equal((await f.save(k,'records/supplies',{type:'Pen',medication_id:'glemway',pens:4,mg_per_pen:1.7})).status,200);
    assert.equal(f.db.sqlite.prepare("SELECT count(*) n FROM vials WHERE brand_id='glemway' AND pens=4 AND mg_per_pen=1.7 AND total_ml=3").get().n,1);
  }
});

// The coach's view of the price per pen: test/supply-prices.test.mjs. Reminders' spares: test/reminders.test.mjs.

test('dose-pens-1: downloads: a Glemway pen\'s medicine is CagriSema, pens and mg_per_pen join supplies.csv only for such an account, format 9 has neither',async t=>{
  const DB=database();t.after(()=>DB.close());const sql=DB.sqlite;seedAccounts(sql);
  sql.exec(`INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,total_ml,pens,mg_per_pen,active) VALUES('switcher','carton','Pen','Glemway carton','glemway',9.6,3,4,2.4,1);
    UPDATE jabs SET vial_id='carton' WHERE user_id='switcher' AND id IN ('g1','g2','g3');`);
  const download=async(uid,id,combinationEnabled)=>(await exportData({request:new Request('https://app.peakfade.com/api/export/'+id),db:DB,uid,id,now:()=>EXPORT_NOW,combinationEnabled})).text();
  const on=await download('switcher','supplies.csv',true),off=await download('switcher','supplies.csv',false);
  const [header,...rows]=on.trim().split('\r\n');
  assert.equal(header,'"id","type","brand_id","custom_id","medicine","product","name","total_mg","total_ml","pens","mg_per_pen","tablets_per_pack","mg_per_tablet","first_used_override","active","pieces","price","currency","price_order"');
  assert.deepEqual(rows,['"carton","Pen","glemway","","CagriSema","Glemway","Glemway carton","9.6","3","4","2.4","","","","1","","","",""','"pen","Pen","wegovy","","Semaglutide","Wegovy","Wegovy pen","9.6","3","","","","","","1","","","",""']);
  assert.doesNotMatch(off,/pens|CagriSema/);assert.match(off,/"Semaglutide","Glemway"/);
  // A single-product account's file is the same bytes with the switch on.
  assert.equal(await download('single','supplies.csv',true),await download('single','supplies.csv',false));
  const data=JSON.parse(await download('switcher','data.json',true)),before=JSON.parse(await download('switcher','data.json',false));
  assert.equal(data.format_version,10);assert.deepEqual(data.tables.vials.map(v=>[v.id,v.pens,v.mg_per_pen]),[['carton',4,2.4],['pen',null,null]]);
  assert.equal(before.format_version,9);assert.ok(before.tables.vials.every(v=>!('pens' in v)&&!('mg_per_pen' in v)));
});

test('dose-pens-1: Supplies shows pens left and the strength as on the pen, the form asks for pens, and the link dialog counts pens',()=>{
  const now=Date.parse('2026-11-16T12:00:00Z'),zone='Europe/Copenhagen';
  const carton={id:'carton',type:'Pen',name:'Glemway carton',brand_id:'glemway',custom_id:null,total_mg:9.6,total_ml:3,pens:4,mg_per_pen:2.4,first_used_override:null,active:1,price:'200.00',currency:'EUR'};
  const pen={id:'pen',type:'Pen',name:'Wegovy pen',brand_id:'wegovy',custom_id:null,total_mg:2.4,total_ml:0.75,first_used_override:null,active:1};
  const dose=(id,day,brand,vial,amount=2.4)=>({id,occurred_at:`2026-11-${day}T08:00:00.000Z`,timezone:zone,substance_id:'semaglutide',brand_id:brand,custom_id:null,dose:amount,site_id:null,notes:'',vial_id:vial});
  const data={settings:{timezone:zone,time_format:'24',locale:'en-GB'},sites:[],substances:[],choices:[{id:'wegovy',name:'Wegovy',substance_id:'semaglutide',route:'Injection'},...CHOICES],
    plans:[{id:'plan',active:1,medication_id:'glemway',substance_id:'semaglutide',rule:'interval',interval_days:7,local_time:'09:00',timezone:zone,start_date:'2026-11-23',end_date:null,max_count:null,dose:2.4,weekdays:[],dates:[],steps:[],fold:'earlier',valid_from_at:null,valid_until_at:null}],
    occurrence_overrides:[],vials:[carton,pen],jabs:[dose('w1','01','wegovy','pen'),dose('g1','02','glemway','carton'),dose('g2','09','glemway','carton'),dose('g3','16','glemway','carton'),dose('c4','15','cagrisema',null),dose('g5','14','glemway',null,1.7)]};
  const facts=vialFacts(carton,data,now);
  assert.deepEqual([facts.pens,facts.used,facts.pensLeft,facts.penPrice,new Date(facts.until).toISOString().slice(0,10),facts.plannedCount>1,facts.uncovered!==null],[4,3,1,50,'2026-11-23',true,true]);
  const html=renderVials(data,{now});
  assert.match(html,/4 pens of 2\.4 mg\/2\.4 mg/);assert.match(html,/1 pen left/);assert.match(html,/≈ 50\.00 EUR per pen/);
  const row=html.split('<article').find(part=>part.includes('Glemway carton'));
  assert.doesNotMatch(row,/\/mL|priming|7\.2|9\.6|4\.8/,'no fluid, priming or summed amount');
  // Every pen used, with planned doses: none left for them.
  const used={...data,jabs:data.jabs.map(j=>j.id==='c4'?{...j,vial_id:'carton'}:j)};
  assert.match(renderVials(used,{now}),/0 pens left[\s\S]*No pen left for the planned doses\./);
  // The dose form offers a Glemway pen to a CagriSema dose and the reverse, never to Wegovy; a used-up pen is not offered first.
  assert.deepEqual(compatibleSupplies(data,'cagrisema').map(v=>v.id),['carton']);assert.deepEqual(compatibleSupplies(data,'wegovy').map(v=>v.id),['pen']);
  assert.equal(preferredVial(data,'glemway',now),'carton');assert.equal(preferredVial(used,'glemway',now),null);
  // The supply form: pens and a strength per pen, no mg or mL totals.
  const form=renderLogForm('vial',data,{now,item:carton});
  assert.match(form,/name="pens"[^>]*value="4"/);assert.match(form,/name="mg_per_pen"[^>]*value="2\.4"/);assert.match(form,/Each pen: 2\.4 mg\/2\.4 mg/);
  assert.doesNotMatch(form,/name="total_mg"|name="total_ml"|<option[^>]*>(?:Vial|Pack)<\/option>/);
  const added=renderLogForm('vial',data,{now});assert.match(added,/<option selected>Pen<\/option><option>Other<\/option><\/select>/);assert.match(added,/name="pens"/);
  assert.deepEqual(logPayload('vial',{type:'Pen',name:'Carton',medication_id:'glemway',pens:'4',mg_per_pen:'2,4',price:'200',currency:'EUR',first_used_override:''},data,null),
    {type:'Pen',name:'Carton',medication_id:'glemway',pens:4,mg_per_pen:2.4,price:'200.00',currency:'EUR',first_used_override:null,active:1});
  // Link earlier doses: the CagriSema dose and the 1.7 mg dose are offered; the dialog counts pens and says what will be refused.
  assert.deepEqual(linkableJabs(data,carton,{now}).map(j=>j.id),['c4','g5']);
  assert.match(supplyLinkTotal(carton,data,['c4'],{now}),/Selected: 1 dose · 1 pen left before this selection/);
  const both=supplyLinkTotal(carton,data,['c4','g5'],{now});
  assert.match(both,/More doses are selected than pens left\./);assert.match(both,/A selected dose is not 2\.4 mg\/2\.4 mg, the strength of this pen\./);
  assert.match(renderSupplyLinkDialog(data,carton,{now,selectedIds:['c4']}),/1\.7 mg\/1\.7 mg/);
  // The two refusals, as the app says them from their codes.
  assert.equal(errorText({code:'supply_strength_mismatch',message:'x'},english),'The dose and the pen are different strengths.');
  assert.equal(errorText({code:'supply_pens_exceeded',message:'x'},english),'This supply does not have enough pens left.');
});
