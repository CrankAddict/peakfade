import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { exportData, EXPORTED_TABLES as OWNED_TABLES } from '../server/export.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { renderVials, renderSupplyLinkDialog } from '../public/lib/logs-ui.js';
import { renderHome, renderJabForm } from '../public/lib/render.js';
import { renderPlan } from '../public/lib/planner-ui.js';
import { compatibleSupplies, preferredVial, vialFacts } from '../public/lib/logs.js';
import { oralFixture, otherSuppliesFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';

const UTC='2030-03-13T09:00:42.123Z',LOCAL='2030-03-13T10:00:42.123+01:00',ZONE='Europe/Copenhagen';
function snapshot(text='Plain, "quoted"\næ') {
  const tables=Object.fromEntries([...OWNED_TABLES,'coach_notes','account_consent'].map(name=>[name,[]]));
  tables.settings=[{timezone:ZONE}];
  tables.sites=[{id:'site-1',name:text}];
  tables.jabs=[{id:'jab-1',occurred_at:UTC,timezone:ZONE,brand_id:null,custom_id:'custom-1',dose:0.8,site_id:'site-1',pain:null,notes:text,source:'manual',vial_id:null}];
  tables.weights=[{id:'weight-1',occurred_at:UTC,timezone:ZONE,entry_date:null,entry_timezone:null,date_only:0,kg:85.2,source:'manual',source_id:null,notes:text},
    {id:'weight-2',occurred_at:UTC,timezone:ZONE,entry_date:'2030-03-13',entry_timezone:ZONE,date_only:1,kg:84,source:'manual',source_id:null,notes:''}];
  tables.effect_types=[{id:'effect-1',name:text}];
  tables.side_effects=[{id:'effect-entry-1',occurred_at:UTC,timezone:ZONE,effect_id:'effect-1',type:text,severity:2,notes:text}];
  tables.feelings=[{local_date:'2030-03-13',feeling:'OK',timezone:ZONE,updated_at:UTC}];
  tables.custom_medications=[{id:'custom-1',name:text}];
  tables.vials=[{id:'supply-1',type:'Vial',custom_id:'custom-1',brand_id:null,name:text,total_mg:20,total_ml:2,active:1}];
  return {tables,catalog:{substances:[],brands:[]}};
}
async function download(id,data) {
  const before=structuredClone(data),statements=[];
  // dose-enable-1: with the switch on the catalog reads bind no user (combination.js catalogFilter); every bound value is this one.
  const db={prepare(sql){const statement={table:[...sql.matchAll(/FROM (\w+)/g)].at(-1)[1],bind(...values){for(const uid of values)assert.equal(uid,'synthetic');return this;}};statements.push(statement);return statement;},
    async batch(batch){assert.deepEqual(batch,statements);return batch.map(({table})=>({results:data.tables[table]??data.catalog[table]??[]}));}};
  const response=await exportData({request:new Request('https://peakfade.test/api/export/'+id),db,uid:'synthetic',id,now:()=>FIXTURE_NOW});
  assert.deepEqual(data,before,'export must not mutate stored text');
  assert.equal(response.headers.get('Content-Disposition'),`attachment; filename="peakfade-${id==='feelings.csv'?'feel.csv':id}"`);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  return response;
}
function parseCSV(text) {
  const rows=[],row=[];let consumed=0;
  for(const match of text.matchAll(/"((?:[^"]|"")*)"(,|\r\n)/g)){
    assert.equal(match.index,consumed);consumed+=match[0].length;row.push(match[1].replaceAll('""','"'));
    if(match[2]==='\r\n'){rows.push([...row]);row.length=0;}
  }
  assert.equal(consumed,text.length);assert.equal(row.length,0);return rows;
}
const columns={
  'jabs.csv':['id','occurred_at_utc','occurred_at_local','timezone','medication_id','substance_id','dose_mg','site_id','site_name','pain','notes','source','vial_id'],
  'weights.csv':['id','occurred_at_utc','occurred_at_local','timezone','entry_date','entry_timezone','date_only','weight_kg','source','source_id','notes'],
  'side-effects.csv':['id','occurred_at_utc','occurred_at_local','timezone','effect_id','effect','severity','notes','attributions_json'],
  'feelings.csv':['local_date','feeling','entry_timezone','updated_at_utc','updated_at_local','timezone'],
};
const guardedFields={'jabs.csv':['site_name','notes'],'weights.csv':['notes'],'side-effects.csv':['effect','notes'],'feelings.csv':['feeling']};
const triggers=['=1+1','+SUM(1,2)','-1+2','@SUM(1,2)','\tplain','\rplain','\nplain'];
for(const id of Object.keys(columns)) {
  test(`${id}: every trigger is guarded, including leading spaces; route, filename and header stay fixed`,async()=>{
    for(const prefix of ['', '  '])for(const trigger of triggers){
      const value=prefix+trigger,data=snapshot(value);
      // Feel's API/database only permits Good/OK/Poor. Inject malformed raw text
      // at the export boundary to prove the guard also covers that CSV.
      if(id==='feelings.csv')data.tables.feelings[0].feeling=value;
      const response=await download(id,data);assert.equal(response.headers.get('Content-Type'),'text/csv; charset=utf-8');
      const [header,row]=parseCSV(await response.text());assert.deepEqual(header,columns[id]);
      for(const name of guardedFields[id])assert.equal(row[header.indexOf(name)],"'"+value,`${id} ${name} ${JSON.stringify(value)}`);
    }
  });
  test(`${id}: ordinary text, dates, zones, IDs, numbers and empty cells keep their exact values`,async()=>{
    const data=snapshot(),text=data.tables.jabs[0].notes;
    const expected={
      'jabs.csv':[['jab-1',UTC,LOCAL,ZONE,'custom-1','custom-1','0.8','site-1',text,'',text,'manual','']],
      'weights.csv':[['weight-1',UTC,LOCAL,ZONE,'','','0','85.2','manual','',text],['weight-2','','2030-03-13',ZONE,'2030-03-13',ZONE,'1','84','manual','','']],
      'side-effects.csv':[['effect-entry-1',UTC,LOCAL,ZONE,'effect-1',text,'Moderate',text,'[{"substance":"custom-1","jab_id":"jab-1","day":0}]']],
      'feelings.csv':[['2030-03-13','OK',ZONE,UTC,LOCAL,ZONE]],
    };
    assert.deepEqual(parseCSV(await (await download(id,data)).text()),[columns[id],...expected[id]]);
    for(const value of ['',null,'Good','OK','Poor',"'already text",'ordinary = inside','æ, "quoted"\nnext']){
      const sample=snapshot(value);if(id==='feelings.csv')sample.tables.feelings[0].feeling=value;
      const [header,row]=parseCSV(await (await download(id,sample)).text());
      for(const field of guardedFields[id])assert.equal(row[header.indexOf(field)],value??'');
    }
  });
}
test('CSV guard covers secondary text cells and preserves numeric negatives and raw JSON',async()=>{
  const data=snapshot('=private, "text"\næ');
  Object.assign(data.tables.jabs[0],{id:'@jab',custom_id:'+custom',site_id:'-site',pain:'\tPain',source:'=source',vial_id:'\rVial',dose:-0.8});
  data.tables.sites[0].id='-site';
  Object.assign(data.tables.weights[0],{id:'@weight',source:'=source',source_id:'+source-id',kg:-85.2});
  Object.assign(data.tables.side_effects[0],{id:'@effect',effect_id:'+effect'});data.tables.effect_types[0].id='+effect';
  const expected={
    'jabs.csv':{id:"'@jab",medication_id:"'+custom",substance_id:"'+custom",site_id:"'-site",pain:"'\tPain",source:"'=source",vial_id:"'\rVial",dose_mg:'-0.8'},
    'weights.csv':{id:"'@weight",source:"'=source",source_id:"'+source-id",weight_kg:'-85.2'},
    'side-effects.csv':{id:"'@effect",effect_id:"'+effect"},
  };
  for(const [id,fields] of Object.entries(expected)){
    const [header,row]=parseCSV(await (await download(id,data)).text());
    for(const [field,value] of Object.entries(fields))assert.equal(row[header.indexOf(field)],value);
  }
  const json=await (await download('data.json',data)).text();
  // dose-enable-1: with the switch on (deployed) data.json is format 10 and its catalog adds brand_components (none here).
  assert.equal(json,JSON.stringify({format:'peakfade',format_version:10,exported_at:new Date(FIXTURE_NOW).toISOString(),timezone:ZONE,...data,catalog:{...data.catalog,brand_components:[]},coaching:{outgoing_invites:[],active_coaches:[],following:[],last_shared_name:null,changes:[]},reminders:REMINDER_DEFAULTS,api_access:{keys:[],connections:[],usage:[],coach_permissions:[],access_changes:[]}},null,2)+'\n');
});
test('Supplies retains the shared guard exactly once, including custom medicine names',async()=>{
  for(const value of [...triggers,'\tplain','\rplain','\nplain','ordinary',"'already"]){
    const data=snapshot(value),[header,row]=parseCSV(await (await download('supplies.csv',data)).text());
    const expected=['ordinary',"'already"].includes(value)?value:"'"+value;
    for(const field of ['medicine','product','name'])assert.equal(row[header.indexOf(field)],expected);
    assert.equal(row[header.indexOf('total_mg')],'20');assert.equal(row[header.indexOf('total_ml')],'2');
  }
});

function medicineFixture(type) {
  const data=oralFixture(),original=data.vials.find(v=>type==='Pack'?v.type==='Pack':v.type==='Pen');
  const active={...original,type,id:'active',name:'Active '+type},empty={...active,id:'empty',name:'Empty '+type,active:0,first_used_override:'2030-03-01'};
  for(const jab of data.jabs)if(jab.vial_id===original.id)jab.vial_id=active.id;
  data.vials=[active,empty];return data;
}
function card(html,name) {const found=[...html.matchAll(/<article class="vial-row">[\s\S]*?<\/article>/g)].find(m=>m[0].includes(`<h2>${name}</h2>`));assert.ok(found,name);return found[0];}
for(const type of ['Pen','Vial','Pack'])test(`${type}: empty hides remaining amount, dose and coverage lines; active and all other card content remain`,()=>{
  const data=medicineFixture(type),[active,empty]=data.vials,html=renderVials(data,{now:FIXTURE_NOW});
  const activeCard=card(html,active.name),emptyCard=card(html,empty.name);
  assert.ok(vialFacts(empty,data,FIXTURE_NOW).dosesLeft>0);assert.ok(vialFacts(empty,data,FIXTURE_NOW).until>FIXTURE_NOW,'fixture must expose the old false coverage');
  assert.match(activeCard,/About \d+ doses left at your last dose/);assert.match(activeCard,/Enough for planned doses until about/);
  assert.doesNotMatch(emptyCard,/doses left|Enough for planned|No full planned/);
  assert.match(activeCard,/class="vial-remaining">about .+ left \(estimate\)/);assert.doesNotMatch(emptyCard,/vial-remaining|left \(estimate\)/);
  assert.match(emptyCard,/First used/);assert.match(emptyCard,/Reopen/);assert.match(html,/<summary class="disclosure-toggle">Empty \(1\)<\/summary>/);
  const reopened=structuredClone(data);reopened.vials[1].active=1;
  const reopenedCard=card(renderVials(reopened,{now:FIXTURE_NOW}),empty.name);
  assert.equal(emptyCard,reopenedCard.replace(/<p class="vial-remaining">[^<]*<\/p>/,'').replace(/<p>About [^<]+doses left[^<]*<\/p>/,'').replace(/<p>Enough for planned doses[^<]*<\/p>/,'').replace('>Mark empty<','>Reopen<'));
  assert.equal(card(renderVials({...data,vials:[active]},{now:FIXTURE_NOW}),active.name),activeCard);
  const linked=structuredClone(data);linked.vials[1].first_used_override=null;
  linked.jabs.push({...data.jabs.find(j=>j.vial_id===active.id),id:'empty-linked-jab',vial_id:empty.id});
  const linkedEmpty=card(renderVials(linked,{now:FIXTURE_NOW}),empty.name);
  assert.doesNotMatch(linkedEmpty,/vial-remaining|left \(estimate\)|doses left|Enough for planned|No full planned/);assert.match(linkedEmpty,/First used .+days? ago/);
  for(const plan of data.plans)plan.dose=10000;
  const insufficient=renderVials(data,{now:FIXTURE_NOW});assert.match(card(insufficient,active.name),/No full planned doses fit/);assert.doesNotMatch(card(insufficient,empty.name),/No full planned|Enough for planned|doses left/);
  data.jabs=[];data.plans=[];
  const noHistory=card(renderVials(data,{now:FIXTURE_NOW}),empty.name);
  assert.match(noHistory,/No linked dose yet\./);assert.doesNotMatch(noHistory,/vial-remaining|left \(estimate\)/);
  assert.match(noHistory,type==='Pack'?/tablets per pack · .+\u00a0mg per tablet/:/mg\/mL · .+\u00a0mg \/ .+ mL total/);
  if(type==='Pen')assert.match(noHistory,/Pens hold a little extra for priming\./);
  for(const action of ['Edit','Link earlier doses','Reopen'])assert.ok(noHistory.includes(`>${action}</button>`));
});
for(const type of ['Pen','Vial','Pack'])test(`${type}: empty supply never contributes to new selections, Overview or Plan`,()=>{
  const data=medicineFixture(type),[active,empty]=data.vials,medication=active.brand_id;
  // No first-use log event in this coverage comparison. Existing supply
  // history legitimately remains visible in the Plan calendar when empty.
  empty.first_used_override=null;
  assert.deepEqual(compatibleSupplies(data,medication).map(v=>v.id),['active']);assert.equal(preferredVial(data,medication,FIXTURE_NOW),'active');
  assert.deepEqual(compatibleSupplies(data,medication,{vial_id:'empty'}).map(v=>v.id),['active','empty'],'saved empty history remains editable');
  const withoutEmpty={...data,vials:[active]},options={now:FIXTURE_NOW};
  assert.equal(renderHome(data,options),renderHome(withoutEmpty,options));assert.equal(renderPlan(data,options),renderPlan(withoutEmpty,options));
  assert.equal(renderJabForm(data,options),renderJabForm(withoutEmpty,options));
  assert.doesNotMatch(renderSupplyLinkDialog(data,empty,options),/Enough for planned|doses left/);
  const onlyEmpty={...data,vials:[empty]};assert.deepEqual(compatibleSupplies(onlyEmpty,medication),[]);assert.equal(preferredVial(onlyEmpty,medication,FIXTURE_NOW),null);
});
test('Other cards show piece estimates only while active, retaining empty state and actions',()=>{
  const data=otherSuppliesFixture(),html=renderVials(data,{now:FIXTURE_NOW});
  for(const v of data.vials.filter(v=>v.type==='Other')){
    const rendered=card(html,v.name);if(v.active)assert.match(rendered,/pieces? left \(estimate\)/);else assert.doesNotMatch(rendered,/pieces? left \(estimate\)/);assert.match(rendered,/First used/);assert.match(rendered,v.active?/Mark empty/:/Reopen/);assert.doesNotMatch(rendered,/doses left|Enough for planned/);
  }
});
test('phone and desktop previews show active and expanded empty medicine cards together',()=>{
  for(const [kind,width] of [['phone',390],['desktop',1280]]){
    const html=readFileSync(new URL(previewName(`../../preview/supplies-empty-medicine-${kind}.html`),import.meta.url),'utf8');
    assert.ok(html.includes(`--preview-width:${width}px`));assert.match(html,/<details class="empty-vials" open>/);
    assert.match(card(html,'Current pen'),/doses left/);assert.match(card(html,'Current pen'),/Enough for planned/);
    assert.match(card(html,'Current pen'),/vial-remaining/);
    assert.doesNotMatch(card(html,'Previous pen'),/vial-remaining|left \(estimate\)|doses left|Enough for planned|No full planned/);assert.doesNotMatch(html,/<script\b/);
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';
