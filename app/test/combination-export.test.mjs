// dose-export-1 (Glemway/CagriSema step 9, PLAN CP10 and section 4): the downloads. Every download of the made-up accounts
// in test/export-scenarios.mjs: the app's own, the person's /v1 exports, a coach's shared ones and MCP export_records.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { downloadSet,sha,ACCOUNTS } from './export-scenarios.mjs';
import { database } from './d1.mjs';
import { DATA_FORMAT_VERSION,COMBINATION_DATA_FORMAT_VERSION,SHARED_FORMAT_VERSION,COMBINATION_SHARED_FORMAT_VERSION } from '../server/export.js';
import { COMBINATION_ENABLED } from '../server/combination.js';

const GOLDEN=JSON.parse(readFileSync(new URL('./combination-export-golden.json',import.meta.url),'utf8')).hashes;
const off=await downloadSet(),on=await downloadSet(undefined,{combinationEnabled:true});
const rows=text=>text.trim().split('\r\n').map(line=>[...line.matchAll(/"((?:[^"]|"")*)"/g)].map(m=>m[1].replaceAll('""','"')));
const table=text=>{const [header,...values]=rows(text);return values.map(v=>Object.fromEntries(header.map((key,i)=>[key,v[i]])));};
const json=text=>JSON.parse(text);

test('dose-export-1: with the switch off every download is byte-identical to step 8, format versions included',()=>{
  // dose-enable-1: the deployed switch is on; `off` (downloadSet's default) is the rollback state.
  assert.equal(COMBINATION_ENABLED,true);
  assert.deepEqual(Object.keys(off),Object.keys(GOLDEN),'the same 74 downloads');
  // early-dose-1 adds one table to the person's own data.json and /v1 JSON export (these accounts have no answers); without
  // exactly that empty table every byte is step 8's.
  const kept=/,\s*"kept_doses": ?\[\]/,holds=Object.keys(off).filter(key=>off[key].includes('kept_doses'));
  assert.deepEqual(holds,[...ACCOUNTS.map(uid=>`app ${uid} data.json`),'rest switcher json','rest single json'],'no CSV and nothing of a coach');for(const key of holds)assert.equal(off[key].split(kept).length,2,key);
  for(const [key,text] of Object.entries(off))assert.equal(sha(text.replace(kept,'')),GOLDEN[key],key);
  assert.deepEqual([DATA_FORMAT_VERSION,SHARED_FORMAT_VERSION],[9,1]);
  assert.equal(json(off['app switcher data.json']).format_version,9);assert.equal(json(off['rest coach json']).content.format_version,1);
  // A rollback account (combination rows from a time the switch was on) also reads exactly as before.
  assert.ok(!('brand_components' in json(off['app switcher data.json']).catalog));assert.doesNotMatch(off['app switcher jabs.csv'],/dose_basis|components/);
});

test('dose-export-1: with the switch on a single-product account gets the same CSVs, and an IU account keeps its unit columns',()=>{
  for(const uid of ['single','iu'])for(const key of Object.keys(on).filter(key=>key.split(' ')[1]===uid&&key.endsWith('.csv')))assert.equal(on[key],off[key],key);
  assert.deepEqual(rows(on['app iu jabs.csv'])[0].slice(5,9),['substance_id','dose','dose_unit','site_id']);
  // An IU account that also has Glemway keeps dose and dose_unit, then adds the new columns; each row in its own unit.
  const [header]=rows(on['app iucombo jabs.csv']),iucombo=table(on['app iucombo jabs.csv']);
  assert.deepEqual(header.slice(5,11),['substance_id','dose','dose_unit','dose_basis','components','site_id']);
  assert.deepEqual(iucombo.map(r=>[r.medication_id,r.substance_id,r.dose,r.dose_unit,r.dose_basis,r.components]),
    [['glemway','','1.7','mg','per_component','semaglutide 1.7 mg; cagrilintide 1.7 mg'],['iu-med','iu-med','5000','IU','per_component','iu-med 5000 IU']]);
  assert.deepEqual(rows(on['app switcher jabs.csv'])[0].slice(5,10),['substance_id','dose_mg','dose_basis','components','site_id']);
});

test('dose-export-1: a Wegovy to Glemway switcher gets one CSV row per injection, its components at the pen amounts and no sum',()=>{
  const app=table(on['app switcher jabs.csv']);
  assert.deepEqual(app.map(r=>[r.id,r.medication_id,r.substance_id,r.dose_mg,r.dose_basis,r.components]),[
    ['w1','wegovy','semaglutide','2.4','per_component','semaglutide 2.4 mg'],['w2','wegovy','semaglutide','2.4','per_component','semaglutide 2.4 mg'],
    ['g1','glemway','','2.4','per_component','semaglutide 2.4 mg; cagrilintide 2.4 mg'],['g2','glemway','','2.4','per_component','semaglutide 2.4 mg; cagrilintide 2.4 mg'],
    ['g3','glemway','','2.4','per_component','semaglutide 2.4 mg; cagrilintide 2.4 mg']]);
  for(const key of Object.keys(on).filter(key=>key.includes(' switcher ')||key.startsWith('rest coach')||key==='mcp coach compact'))assert.doesNotMatch(on[key],/4\.8/,key+': no summed amount');
  // The person's /v1 CSV, MCP's and a coach's are the same formatter's bytes.
  for(const key of ['rest switcher jabs.csv','mcp switcher jabs.csv','rest coach jabs.csv'])assert.deepEqual(table(on[key]).sort((a,b)=>a.id.localeCompare(b.id)),[...app].sort((a,b)=>a.id.localeCompare(b.id)),key);
  // Other CSVs keep their columns: weights, check-ins and the rest. dose-pens-1 (step 10): supplies.csv adds pens and
  // mg_per_pen after total_ml for this account, empty for its Wegovy pen (test/combination-supplies.test.mjs).
  for(const id of ['weights.csv','feelings.csv','appetite.csv','check-ins.csv','daily-metrics.csv','coach-notes.csv'])assert.equal(on['app switcher '+id],off['app switcher '+id],id);
  const [supplyHeader]=rows(on['app switcher supplies.csv']),[before]=rows(off['app switcher supplies.csv']);
  assert.deepEqual(supplyHeader,[...before.slice(0,9),'pens','mg_per_pen',...before.slice(9)]);
  assert.deepEqual(table(on['app switcher supplies.csv']).map(r=>[r.id,r.medicine,r.product,r.pens,r.mg_per_pen]),[['pen','Semaglutide','Wegovy','','']]);
});

test('dose-export-1: data.json is format 10 and the shared export format 2, both with catalog.brand_components; the backup keeps the stored rows',()=>{
  assert.deepEqual([COMBINATION_DATA_FORMAT_VERSION,COMBINATION_SHARED_FORMAT_VERSION],[10,2]);
  const db=database();let stored;try{stored=db.sqlite.prepare('SELECT brand_id,substance_id,position FROM brand_components ORDER BY brand_id,position').all().map(row=>({...row}));}finally{db.close();}
  for(const uid of ACCOUNTS){const data=json(on[`app ${uid} data.json`]);assert.equal(data.format_version,10,uid);assert.deepEqual(data.catalog.brand_components,stored,uid);}
  const data=json(on['app switcher data.json']),before=json(off['app switcher data.json']);
  // Besides the version, the composition and (dose-pens-1, step 10) each supply's pens and mg_per_pen, null for the Wegovy
  // pen, the app's own download is the same: its tables are the stored rows.
  assert.deepEqual(data.tables.vials.map(v=>[v.id,v.pens,v.mg_per_pen]),[['pen',null,null]]);
  const withoutPens=tables=>({...tables,vials:tables.vials.map(({pens,mg_per_pen,...v})=>v)});
  assert.deepEqual({...data,format_version:9,tables:withoutPens(data.tables),catalog:{...data.catalog,brand_components:undefined}},{...before,catalog:{...before.catalog,brand_components:undefined}});
  assert.deepEqual(data.tables.jabs.find(j=>j.id==='g1').substance_id,'semaglutide');
  const shared=json(on['rest coach json']).content;assert.equal(shared.format,'peakfade-shared');assert.equal(shared.format_version,2);assert.deepEqual(shared.catalog.brand_components,stored);
  assert.equal(json(on['rest switcher json']).content.format_version,10);
});

test('dose-export-1: the /v1 and MCP exports state each dose like the step 8 records; a combination row has no substance_id',()=>{
  const both=[{substance_id:'semaglutide',dose_mg:2.4},{substance_id:'cagrilintide',dose_mg:2.4}];
  for(const [key,tables] of [['rest switcher json',json(on['rest switcher json']).content.tables],['rest coach json',json(on['rest coach json']).content.tables]]){
    const g1=tables.jabs.find(j=>j.id==='g1'),w1=tables.jabs.find(j=>j.id==='w1');
    assert.deepEqual([g1.substance_id,g1.dose,g1.dose_basis,g1.components],[null,2.4,'per_component',both],key);
    assert.deepEqual([w1.substance_id,w1.dose_basis,w1.components],['semaglutide','per_component',[{substance_id:'semaglutide',dose_mg:2.4}]],key);
    assert.deepEqual([tables.plans[0].substance_id,tables.plans[0].dose_basis,tables.plans[0].components],[null,'per_component',both],key);
    assert.deepEqual(tables.plan_steps,json(off[key]).content.tables.plan_steps,key+': steps as stored');
  }
  // MCP compact: one row per injection with its basis and components, and no substance_id for Glemway.
  const compact=json(on['mcp switcher compact']).records.jabs,cell=(row,key)=>compact.columns.includes(key)?row[compact.columns.indexOf(key)]:compact.common?.[key];
  assert.equal(compact.rows.length,5);assert.equal(compact.common.dose_basis,'per_component');
  assert.deepEqual(compact.rows.map(row=>[cell(row,'brand_id'),cell(row,'substance_id')??null,cell(row,'components.0.substance_id'),cell(row,'components.1.substance_id')??null]).sort(),
    [['glemway',null,'semaglutide','cagrilintide'],['glemway',null,'semaglutide','cagrilintide'],['glemway',null,'semaglutide','cagrilintide'],['wegovy','semaglutide','semaglutide',null],['wegovy','semaglutide','semaglutide',null]]);
  assert.match(on['mcp coach compact'],/"dose_basis":"per_component"/);
  // Off, none of it.
  for(const key of ['rest switcher json','rest coach json','mcp switcher compact','mcp coach compact'])assert.doesNotMatch(off[key],/dose_basis|"components"/,key);
});

test('dose-export-1: side-effects.csv attributions are keyed by product in the app, /v1 and MCP; Wegovy keeps its substance key',()=>{
  const expected=[['e1',[['semaglutide','w2',1]]],['e2',[['semaglutide','w2',8],['semaglutide+cagrilintide','g1',1]]],['e3',[['semaglutide+cagrilintide','g3',1]]]];
  for(const key of ['app switcher side-effects.csv','rest switcher side-effects.csv','mcp switcher side-effects.csv','rest coach side-effects.csv'])
    assert.deepEqual(table(on[key]).map(r=>[r.id,JSON.parse(r.attributions_json).map(a=>[a.substance,a.jab_id,a.day])]).sort(),expected,key);
  // Off (and before this step) the same downloads keyed Glemway by the substance it stores.
  assert.deepEqual(table(off['app switcher side-effects.csv']).map(r=>JSON.parse(r.attributions_json).map(a=>a.substance)),[['semaglutide'],['semaglutide'],['semaglutide']]);
});
