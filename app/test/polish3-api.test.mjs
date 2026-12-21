import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { OWNED_TABLES } from '../server/export.js';
import { weightFacts } from '../public/lib/logs.js';
import { wallInstant } from '../public/lib/planner.js';
import { renderSources, WEIGHT_FACTS } from '../public/lib/sources.js';
import { plannerFixture, withLogs } from '../scripts/fixtures.mjs';
const NOW=Date.parse('2030-06-01T12:00:00.000Z');
function harness(t){
  const DB=database();t.after(()=>DB.close());let clock=NOW;
  const apps=Object.fromEntries(['a','b'].map(id=>[id,createApp({authenticate:async()=>({email:id+'@example.test',verified:true}),now:()=>clock})]));
  const raw=(user,path,method='GET',body)=>apps[user].fetch(new Request('https://journal.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
  const call=async(...args)=>{const r=await raw(...args);assert.ok(r.ok,await r.clone().text());return r.json();};
  return {DB,raw,call,setNow:value=>clock=value};
}
// A separate CSV reader exercises quotes, embedded newlines and CRLF records.
function parseCSV(text){
  const rows=[];let row=[],cell='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(!quoted&&c===','){row.push(cell);cell='';}
    else if(!quoted&&c==='\r'&&text[i+1]==='\n'){row.push(cell);rows.push(row);row=[];cell='';i++;}
    else cell+=c;
  }
  assert.equal(quoted,false);assert.equal(cell,'');return rows;
}
test('polish3 supplies CSV exports every stored supply field, active and empty types, with owner isolation',async t=>{
  const {DB,raw,call}=harness(t);
  for(const user of ['a','b']){
    const custom=await call(user,'medications','POST',{name:`Own ${user}`,route:'By mouth',halfLife:null,tmax:null,F:null});
    for(const type of ['Pen','Vial','Pack'])for(const active of [0,1]){
      const result=await call(user,'vials','POST',{type,active,name:`${user} ${type} ${active}`,medication_id:type==='Pack'?custom.id:'ozempic',
        ...(type==='Pack'?{tablets_per_pack:30,mg_per_tablet:1.5}:{total_mg:6.4,total_ml:1.2}),first_used_override:active?'2030-05-01':null});
      assert.equal(result.active,active);
    }
  }
  assert.equal((await raw('a','export/supplies.csv?user_id=b')).status,400);
  const response=await raw('a','export/supplies.csv');assert.equal(response.status,200);
  assert.equal(response.headers.get('Content-Disposition'),'attachment; filename="peakfade-supplies.csv"');
  const [columns,...rows]=parseCSV(await response.text());assert.equal(rows.length,6);
  assert.deepEqual(columns,['id','type','brand_id','custom_id','medicine','product','name','total_mg','total_ml','tablets_per_pack','mg_per_tablet','first_used_override','active','pieces','price','currency','price_order']);
  const records=rows.map(row=>Object.fromEntries(columns.map((c,i)=>[c,row[i]])));
  const json=await call('a','export/data.json');assert.ok(OWNED_TABLES.includes('vials'));
  // dose-pens-1: 0041's pens and mg_per_pen join the file only with the switch on and a CagriSema or Glemway record
  // (test/combination-supplies.test.mjs); with it off they are never downloaded.
  const fields=DB.sqlite.prepare('PRAGMA table_info(vials)').all().map(c=>c.name).filter(c=>c!=='user_id'&&!['pens','mg_per_pen'].includes(c));
  const guard=headers=>{for(const field of fields)assert.ok(headers.includes(field),`Missing stored supply field ${field}`);};
  guard(columns);assert.throws(()=>guard(columns.filter(c=>c!=='mg_per_tablet')),/Missing stored supply field/);guard([...columns,'extra']);
  for(const saved of json.tables.vials){
    const row=records.find(r=>r.id===saved.id);assert.ok(row);
    for(const key of fields)assert.equal(row[key],String(saved[key]??''),key);
    assert.equal(row.medicine,saved.type==='Pack'?'Own a':'Semaglutide');
    assert.equal(row.product,saved.type==='Pack'?'Own a':'Ozempic');
  }
  assert.doesNotMatch(JSON.stringify(records),/Own b|b Pen|b Vial|b Pack/);
  const other=parseCSV(await (await raw('b','export/supplies.csv')).text()).slice(1);
  assert.ok(other.every(row=>!records.some(a=>a.id===row[0])));
  assert.equal((await raw('a','export/supplies.csv','POST',{})).status,405);
  assert.equal((await raw('a','export/plans.csv')).status,404);
  assert.equal((await raw('a','export/feel.csv')).status,404,'Internal Feel route stays feelings.csv');
});
test('CSV downloads guard spreadsheet prefixes while JSON retains raw values',async t=>{
  const {raw,call,DB}=harness(t),names=['Comma, "quote"\nand æ','=1+1',' +SUM(A1)','-12','@SUM(A1)','\ttext','\rtext','\ntext','Ordinary + text'];
  for(const name of names)await call('a','vials','POST',{type:'Vial',name,medication_id:'ozempic',total_mg:5,total_ml:2,active:1,first_used_override:null});
  const json=await call('a','export/data.json'),[headers,...rows]=parseCSV(await (await raw('a','export/supplies.csv')).text());
  for(const saved of json.tables.vials){const row=rows.find(r=>r[0]===saved.id),i=names.indexOf(saved.name);assert.ok(i>=0);assert.equal(row[headers.indexOf('name')],i>0&&i<8?"'"+saved.name:saved.name);}
  await call('a','weights','POST',{date:'2030-06-01',occurred_at:null,kg:80,source:'manual',notes:'=saved exactly'});
  const [oldHeaders,oldRow]=parseCSV(await (await raw('a','export/weights.csv')).text());assert.equal(oldRow[oldHeaders.indexOf('notes')],"'=saved exactly");
  assert.equal((await call('a','export/data.json')).tables.weights[0].notes,'=saved exactly');
  DB.sqlite.prepare("INSERT INTO feelings SELECT user_id,'2030-06-01','Good','UTC',? FROM users WHERE email='a@example.test'").run(new Date(NOW).toISOString());
  const feel=await raw('a','export/feelings.csv');assert.equal(feel.headers.get('Content-Disposition'),'attachment; filename="peakfade-feel.csv"');
  assert.deepEqual(parseCSV(await feel.text())[0],['local_date','feeling','entry_timezone','updated_at_utc','updated_at_local','timezone']);
});
test('polish3 same-day fact describes the actual API ordering, retained untimed anchors, older days and ties',async t=>{
  const {call,setNow}=harness(t);await call('a','settings','PUT',{timezone:'UTC',time_format:'24',weight_unit:'kg'});
  const body={date:'2030-06-01',occurred_at:'2030-06-01T08:00:00.000Z',kg:85,notes:'',source:'manual'};
  const timed=await call('a','weights','POST',body),untimed=await call('a','weights','POST',{...body,occurred_at:null,kg:84});
  const fact=WEIGHT_FACTS['weight-same-day'].text,view=renderSources(withLogs(plannerFixture()));
  assert.ok(view.includes(fact));assert.match(view,/Several entries on the same day[\s\S]*?Checked 13 Nov 2026/);assert.match(fact,/If you log several weights on one day, the latest one counts\./);assert.match(fact,/Entries with a time are ordered by that time\./);assert.match(fact,/when you saved it if it is for today/);assert.equal(fact.split(". ").length,3);assert.doesNotMatch(fact,/stored time|entry ID|noon|original stored/);
  assert.equal(untimed.occurred_at,new Date(NOW).toISOString());assert.equal(weightFacts([timed,untimed],NOW,'UTC').last.id,untimed.id);
  setNow(NOW+3600000);const later=await call('a','weights','POST',{...body,occurred_at:'2030-06-01T12:30:00.000Z',kg:83});
  const edited=await call('a',`weights/${untimed.id}`,'PUT',{...body,occurred_at:null,kg:82});
  assert.equal(edited.occurred_at,untimed.occurred_at);assert.equal(weightFacts([edited,later],NOW+3600000,'UTC').last.id,later.id);
  const older=await call('a','weights','POST',{...body,date:'2030-05-30',occurred_at:null});
  assert.match(fact,/from the start of an earlier day where possible/);assert.equal(older.occurred_at,'2030-05-30T00:00:00.000Z');
  const changed=await call('a',`weights/${untimed.id}`,'PUT',{...body,date:'2030-05-29',occurred_at:null});
  assert.equal(changed.occurred_at,'2030-05-29T00:00:00.000Z');
  const zoneChanged=await call('a',`weights/${older.id}`,'PUT',{...body,date:'2030-05-30',occurred_at:null,timezone:'Europe/Copenhagen'});
  assert.equal(zoneChanged.occurred_at,'2030-05-29T22:00:00.000Z');
  const gap=await call('a','weights','POST',{...body,date:'2018-11-04',occurred_at:null,timezone:'America/Sao_Paulo'});
  assert.equal(wallInstant('2018-11-04','00:00','America/Sao_Paulo'),null);
  assert.equal(Date.parse(gap.occurred_at),wallInstant('2018-11-04','12:00','America/Sao_Paulo'));
  assert.equal(weightFacts([{...timed,id:'z'},{...timed,id:'a'}],NOW,'UTC').last.id,'z');
  assert.equal(weightFacts([{...timed,id:'legacy',date_only:1,entry_date:body.date,occurred_at:'2030-06-01T00:00:00.000Z'},timed],NOW,'UTC').last.id,timed.id);
});
