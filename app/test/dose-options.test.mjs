import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import { writeFixture, dose as apiDose, intent } from './api-write-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';
import { allRights, keyOK, keyError } from './mcp-key-fixtures.mjs';
import * as jabController from '../public/lib/jab-controller.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logs from '../public/lib/logs.js';
import { DAY, HOUR } from '../public/lib/engine.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderHome, renderJabs, renderJabForm, renderJabSite, rotation, orderedJabSites } from '../public/lib/render.js';
import { readOnlyMarkup, detail } from '../public/lib/coach-view.js';
import { MCP_TOOLS, MCP_TOOLS_GARMIN, MCP_VALIDATION_TOOLS } from '../server/mcp-tools.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { DOSE_OPTIONS_NOW as NOW, DOSE_OPTIONS_PAGES, SEARCH, noSiteLatestFixture, batchFixture } from '../scripts/dose-options-previews.mjs';
import { semaglutideFixture } from '../scripts/dose-prefill-previews.mjs';
import { bootApp, respond, settle, meta, A } from './load-harness.mjs';
import * as coachHistory from '../public/lib/coach-history.js';
import { FIXTURE_NOW } from '../scripts/fixtures.mjs';

// dose-options-1 (Daniel 484, 488; 494a decided against doses without a time): the injection site
// is optional and All entries has a search. Made-up data in Europe/Copenhagen, Sat 28 Nov 2026, 14:00.
const ZONE='Europe/Copenhagen',read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const iso=value=>new Date(value).toISOString();
async function appCase(t,{at=NOW}={}) {
  const DB=database();t.after(()=>DB.close());
  const app=createApp({authenticate:async()=>({email:'dose-options@example.test',verified:true}),now:()=>at});
  const call=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    const text=await response.text();let data=text;try{data=JSON.parse(text);}catch{/* CSV */}
    return {status:response.status,data};
  };
  await call('settings','PUT',{timezone:ZONE,time_format:'24'});
  return {DB,call};
}
const jab=(extra={})=>({occurred_at:'2026-11-28T08:10:00.000Z',timezone:ZONE,medication_id:'ozempic',dose:1,site_id:'site-1',notes:'',...extra});

// ---- Migration ----
test('0038 rehearsal: realistic rows of a 0037 schema keep every value; only the two route triggers change; by-mouth doses still refuse a site',t=>{
  const db=database({optionalSite:false});t.after(()=>db.close());const sql=db.sqlite;
  sql.exec(`INSERT INTO users(user_id,email) VALUES('a','a@example.test'),('b','b@example.test'); INSERT INTO settings(user_id,timezone) VALUES('a','Europe/Copenhagen'),('b','Pacific/Auckland');
    INSERT INTO sites(user_id,id,name,position) VALUES('a','s','Abdomen',0),('b','s','Thigh',0);
    INSERT INTO custom_medications(user_id,id,name,route,half_life,tmax,bioavailability) VALUES('a','c','Own','By mouth',30,3,.8),('a','i','Own injection','Injection',100,10,.9);
    INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,total_ml) VALUES('a','v','Vial','Vial','ozempic',10,2);
    INSERT INTO vials(user_id,id,type,name,pieces) VALUES('a','needles','Other','Needles',40);`);
  const insert=sql.prepare('INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,custom_id,dose,site_id,pain,notes,vial_id,timezone) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  for(let i=0;i<60;i++)insert.run('a','weekly-'+i,iso(Date.parse('2026-11-21T08:10:00Z')-i*7*DAY),'semaglutide','ozempic',null,i%2?.5:.25,'s',i%3?'Mild':null,i%4?'':`Batch L-${i}`,i<4?'v':null,i%5?ZONE:null);
  for(let i=0;i<30;i++)insert.run('a','tablet-'+i,iso(Date.parse('2026-11-21T06:00:00.123Z')-i*DAY),null,null,'c',2,null,null,'',null,ZONE);
  insert.run('b','night','2026-11-20T23:59:59.999Z','tirzepatide','mounjaro',null,5,'s','None','Kept "exactly", æøå',null,'Pacific/Auckland');
  sql.exec(`INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES('a','p','semaglutide','ozempic','interval',7,'09:00','Europe/Copenhagen','2026-10-03',.5);
    INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status,logged_jab_id) VALUES('a','p','2026-11-21','done','weekly-0');
    INSERT INTO jab_supply_uses(user_id,jab_id,supply_id) VALUES('a','weekly-0','needles');`);
  // Before: a site is required for every injection.
  const none=()=>insert.run('a','no-site','2026-11-27T08:00:00.000Z','semaglutide','ozempic',null,1,null,null,'',null,ZONE);
  assert.throws(none,/route/);
  const objects=()=>sql.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all().map(r=>({...r}));
  const schema=objects(),tables=schema.filter(o=>o.type==='table').map(o=>o.name),rows=table=>sql.prepare(`SELECT rowid AS position,* FROM ${table} ORDER BY rowid`).all().map(r=>({...r}));
  const before=Object.fromEntries(tables.map(table=>[table,rows(table)])),migration=read('../migrations/0038_optional_site.sql');
  assert.deepEqual(migration.replace(/^--.*$/gm,'').match(/\b(?:DROP|ALTER|CREATE|INSERT INTO|DELETE FROM|PRAGMA)\b(?: \w+ \w+)?/g),['DROP TRIGGER jab_route_insert','DROP TRIGGER jab_route_update','CREATE TRIGGER jab_route_insert','CREATE TRIGGER jab_route_update']);
  sql.exec('BEGIN');sql.exec(migration);sql.exec('ROLLBACK');assert.deepEqual(objects(),schema);
  sql.exec('BEGIN');sql.exec(migration);sql.exec('COMMIT');
  for(const table of tables)assert.deepEqual(rows(table),before[table],table);
  const now=objects();assert.deepEqual(now.map(o=>o.name),schema.map(o=>o.name));
  assert.deepEqual(schema.filter((old,i)=>now[i].sql!==old.sql).map(o=>o.name),['jab_route_insert','jab_route_update']);
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);assert.equal(sql.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  // After: an injection with or without a site, from a brand or a custom medicine, also by edit.
  none();insert.run('a','own-none','2026-11-27T08:00:00.000Z',null,null,'i',1,null,null,'',null,ZONE);insert.run('a','with-site','2026-11-27T08:00:00.000Z','semaglutide','ozempic',null,1,'s',null,'',null,ZONE);
  sql.exec("UPDATE jabs SET site_id=NULL WHERE user_id='a' AND id='with-site'");sql.exec("UPDATE jabs SET site_id='s' WHERE user_id='a' AND id='no-site'");
  // A dose by mouth still has none: a brand, a custom medicine, and by edit of the site or the medicine.
  assert.throws(()=>insert.run('a','bad','2026-11-27T08:00:00.000Z','semaglutide-oral','rybelsus',null,7,'s',null,'',null,ZONE),/route/);
  assert.throws(()=>insert.run('a','bad','2026-11-27T08:00:00.000Z',null,null,'c',2,'s',null,'',null,ZONE),/route/);
  assert.throws(()=>sql.exec("UPDATE jabs SET site_id='s' WHERE user_id='a' AND id='tablet-1'"),/route/);
  assert.throws(()=>sql.exec("UPDATE jabs SET substance_id='semaglutide-oral',brand_id='rybelsus' WHERE user_id='a' AND id='no-site'"),/route/);
  // Another person's site, or none of that id, is still refused by the foreign key.
  assert.throws(()=>insert.run('a','bad','2026-11-27T08:00:00.000Z','semaglutide','ozempic',null,1,'other',null,'',null,ZONE),/FOREIGN KEY/);
});

// ---- 484 ----
test('484 the form: the site is optional with the app\'s wording, never required or preselected; the time is required, with no tick box',()=>{
  const data=semaglutideFixture();
  for(const form of [renderJabForm(data,{now:NOW}),renderJabForm(data,{now:NOW,jab:{...data.jabs[0],site_id:null}})]){
    const site=form.match(/<label>Injection site[\s\S]*?<\/label>/)[0];
    assert.match(site,/^<label>Injection site <span class="muted">optional<\/span><select name="site_id"><option value="" selected>No site<\/option><optgroup label="Last used">/);
    assert.equal((site.match(/ selected/g)??[]).length,1,'the empty option only');assert.doesNotMatch(form,/Choose site|site_id" required|type="checkbox"|No time recorded|time_not_set/);
    assert.match(form,/<label>Time<span class="time-input"[^>]*><input name="time" type="time" required value="[^"]*" aria-describedby="jab-time-example">/);
  }
  assert.match(renderJabForm(data,{now:NOW,jab:data.jabs[0]}),new RegExp(`<option value="${data.jabs[0].site_id}" selected>`),'Edit dose keeps the saved site');
  assert.equal(renderJabSite(data,'rybelsus'),'<p class="fine">Taken by mouth, no injection site.</p>');
});
test('484 rotation: a dose without a site changes neither the next site nor the order; by-mouth doses and the last medicine are as before',()=>{
  const data=semaglutideFixture(),before=rotation(data,NOW),order=orderedJabSites(data,NOW);
  data.jabs.unshift({...data.jabs[0],id:'no-site',occurred_at:iso(NOW-HOUR),site_id:null});
  const after=rotation(data,NOW);
  assert.deepEqual([after.next.id,after.lastSite.id],[before.next.id,before.lastSite.id]);assert.equal(after.last.id,'no-site');assert.deepEqual(orderedJabSites(data,NOW),order);
  data.jabs[0].site_id=data.sites[9].id;assert.equal(rotation(data,NOW).lastSite.id,data.sites[9].id);assert.equal(rotation(data,NOW).next.id,data.sites[10].id);
  data.jabs.unshift({...data.jabs[0],id:'tablet',occurred_at:iso(NOW-60000),brand_id:'rybelsus',substance_id:'semaglutide-oral',site_id:null});
  assert.deepEqual([rotation(data,NOW).next,rotation(data,NOW).lastSite],[null,null]);
  const none=semaglutideFixture();for(const j of none.jabs)j.site_id=null;assert.equal(rotation(none,NOW).next.id,'site-1');assert.equal(orderedJabSites(none,NOW).lastId,undefined);
  // Nothing is invented where a site is missing.
  data.jabs=[{...data.jabs[1],site_id:null}];for(const html of [renderHome(data,{now:NOW}),renderJabs(data),logsUI.renderAllLogs(data,{now:NOW}),renderDayView(data,'2026-11-28',{now:NOW}),detail({...data,view_context:{id:'coach:x',shared_name:'A',picker_code:'K',role:'watch'}},'jab',data.jabs[0].id)])assert.doesNotMatch(html,/undefined|null|No site/);
});
test('484 a missing site changes no level, phase, graph or last-dose line but its own site text',()=>{
  const none=noSiteLatestFixture(),some=noSiteLatestFixture();some.jabs[0].site_id=some.sites[4].id;
  const a=renderHome(none,{now:NOW,chartWidth:350}),b=renderHome(some,{now:NOW,chartWidth:350}),site=`<span class="jab-summary-unit"><span class="jab-summary-separator" aria-hidden="true"> · </span>${some.sites[4].name}</span>`;
  assert.equal(b.split(site).length,2);assert.equal(b.replace(site,''),a);
  assert.match(a,/<p class="amount">\d/);assert.match(a,/<h2>Semaglutide · Rising<\/h2><p>Day 0 since dose/);assert.match(a,/Sat 28 Nov 09:10 CET<\/span><\/span><\/p>/);
});
test('484 the app saves, edits, plans and links an injection without a site; an unknown site is still refused',async t=>{
  const h=await appCase(t);
  for(const site_id of [undefined,null,'']){
    const body=jab({site_id});if(site_id===undefined)delete body.site_id;
    const r=await h.call('jabs','POST',body);assert.equal(r.status,201,JSON.stringify(r.data));assert.equal(r.data.site_id,null);
  }
  const logged=await h.call('add-jab','POST',{jab:jab({site_id:null})});assert.equal(logged.status,201);const id=logged.data.logged_jab_id;
  assert.equal((await h.call('jabs/'+id,'PUT',jab())).data.site_id,'site-1');assert.equal((await h.call('jabs/'+id,'PUT',jab({site_id:null}))).data.site_id,null);
  assert.equal((await h.call('jabs','POST',jab({site_id:'missing'}))).status,400);assert.equal((await h.call('jabs','POST',jab({site_id:7}))).status,400);
  assert.equal((await h.call('jabs','POST',jab({medication_id:'rybelsus',site_id:'site-1'}))).status,400);
  // Repeat keeps the missing site out of the plan it starts; a planned dose can be logged without one.
  const repeat=await h.call('add-jab','POST',{jab:jab({site_id:null}),repeat_days:7});assert.equal(repeat.status,201);
  assert.equal((await h.call('plans/'+repeat.data.plan_id)).data.jab_site_id,null);
  const plan=(await h.call('plans','POST',{medication_id:'ozempic',rule:'interval',interval_days:7,start_date:'2026-11-20',local_time:'09:00',timezone:ZONE,dose:1})).data.id;
  const taken=await h.call(`occurrences/${plan}:2026-11-20`,'POST',{jab:jab({occurred_at:'2026-11-20T08:00:00.000Z',site_id:null})});assert.equal(taken.status,201,JSON.stringify(taken.data));
  // jabs.csv leaves both site columns empty, and the JSON copy has null.
  const rows=(await h.call('export/jabs.csv')).data.trim().split('\r\n').map(line=>line.split(',').map(cell=>cell.slice(1,-1))),row=rows.find(r=>r[0]===id);
  assert.deepEqual([row[rows[0].indexOf('site_id')],row[rows[0].indexOf('site_name')]],['','']);
  assert.equal((await h.call('export/data.json')).data.tables.jabs.find(j=>j.id===id).site_id,null);
  // The app sends no site for the empty option.
  assert.equal(jabController.addition({date:'2026-11-28',time:'13:00',timezone:ZONE,medication_id:'semaglutide',dose:'0,5',site_id:'',repeat_days:''},semaglutideFixture(),NOW).body.jab.site_id||null,null);
});
test('484 REST and MCP take a dose without a site, also for a waiting dose, and the descriptions say it is optional',async t=>{
  const f=writeFixture(t),k=(await f.key('owner',{can_write:true})).key,{site_id,...none}=apiDose;
  for(const body of [none,{...apiDose,site_id:null}])assert.equal((await f.save(k,'records/doses',body)).status,200);
  assert.equal((await f.save(k,'records/doses',{...apiDose,site_id:'missing'})).status,422);
  assert.deepEqual(f.db.sqlite.prepare("SELECT site_id FROM jabs WHERE id<>'dose'").all().map(r=>r.site_id),[null,null]);
  const waiting=await f.call('/v1/subjects/self/waiting-doses',(await f.key('owner',{can_write:true})).key);
  assert.deepEqual(waiting.body.data.map(d=>[d.site_required,d.takes_site]),[[false,true]]);assert.equal(waiting.body.sites.length,1);
  const m=await mcpFixture(t),key=await m.key('owner',{...allRights,name:'Agent'}),offered=await m.tool(key.key,'get_waiting_doses',{});
  keyOK(await m.tool(key.key,'save_record',{type:'doses',action:'create',record:none,idempotency_key:intent(m.now())}));
  keyError(await m.tool(key.key,'save_record',{type:'doses',action:'create',record:{...apiDose,site_id:'missing'},idempotency_key:intent(m.now())}),'invalid_value');
  keyOK(await m.tool(key.key,'answer_waiting_dose',{id:'plan:2026-11-16',answer:{answer:'taken',confirm_new:true},idempotency_key:intent(m.now()),expected_version:await m.version(key.key)}));
  assert.deepEqual(m.db.sqlite.prepare("SELECT site_id FROM jabs WHERE id<>'dose'").all().map(r=>r.site_id),[null,null]);
  assert.match(JSON.stringify(offered.body),/"takes_site":true[\s\S]*"sites":\[\{/,'an AI app is still offered the sites it may pass');
  const dose=MCP_VALIDATION_TOOLS.find(x=>x.name==='save_record').inputSchema.oneOf.map(b=>b.properties.record?.properties).find(p=>p?.occurred_at&&p.pain);
  assert.equal(dose.site_id.description,'Optional. Never guess one. By-mouth doses have no injection site.');
  for(const tools of [MCP_TOOLS,MCP_TOOLS_GARMIN,MCP_VALIDATION_TOOLS])assert.doesNotMatch(JSON.stringify(tools),/Required for injections|injections require|injections need/);
});

// ---- 494a: a dose always has a time ----
test('494a a dose without a time is refused everywhere, as before this round, and nothing of it is left',async t=>{
  const h=await appCase(t),body=({occurred_at,...rest}=jab())=>rest;
  for(const extra of [{},{occurred_at:null},{occurred_at:null,date:'2026-11-28'},{date:'2026-11-28'},{occurred_at:'2026-11-28T08:10:00.000Z',date:'2026-11-28'}]){
    const direct=await h.call('jabs','POST',{...body(),...extra}),log=await h.call('add-jab','POST',{jab:{...body(),...extra}});
    assert.deepEqual([direct.status,log.status],[400,400],JSON.stringify(extra));
  }
  const id=(await h.call('jabs','POST',jab())).data.id;
  assert.equal((await h.call('jabs/'+id,'PUT',{...body(),occurred_at:null,date:'2026-11-28'})).status,400);
  const f=writeFixture(t),k=(await f.key('owner',{can_write:true})).key,m=await mcpFixture(t),key=await m.key('owner',{...allRights,name:'Agent'});
  for(const extra of [{},{occurred_at:null},{occurred_at:null,date:'2026-11-15'},{date:'2026-11-15'}]){
    const {occurred_at,...rest}=apiDose,record={...rest,...extra};
    assert.ok([400,422].includes((await f.save(k,'records/doses',record)).status),JSON.stringify(extra));
    const r=await m.tool(key.key,'save_record',{type:'doses',action:'create',record,idempotency_key:intent(m.now())});assert.ok(r.body.error||r.body.result.isError,JSON.stringify(extra));
  }
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM jabs').get().n,1);assert.equal(m.db.sqlite.prepare('SELECT count(*) n FROM jabs').get().n,1);
  // No column, trigger, module, field or wording of it, and a dose reads as before.
  const columns=h.DB.sqlite.prepare("SELECT name FROM pragma_table_info('jabs')").all().map(r=>r.name);assert.ok(!columns.includes('local_date')&&!columns.includes('time_not_set'));
  assert.deepEqual(h.DB.sqlite.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%untimed%'").all(),[]);
  assert.deepEqual(Object.keys((await h.call('jabs/'+id)).data).sort(),[...columns,'dose_unit'].filter((n,i,a)=>a.indexOf(n)===i).sort());
  for(const file of ['../public/lib/dose-time.js','../server/dose-time.js','../migrations/0038_dose_options.sql'])assert.ok(!existsSync(new URL(file,import.meta.url)),file);
  const walk=dir=>readdirSync(new URL(dir,import.meta.url),{recursive:true}).filter(n=>/\.(?:js|json|html|css|sql)$/.test(n)).map(n=>dir+n);
  for(const file of ['../public/','../server/','../mcp-ui/'].flatMap(walk))assert.doesNotMatch(read(file),/dose-time|untimed_dose|untimedPoints|(?:fine|note) left-out|leftOut|No time recorded|no-time-choice|data-untimed-marker|Leaves out \d|Repeat needs a dose|T--:--|takes_time/,file);
  const dose=MCP_VALIDATION_TOOLS.find(x=>x.name==='save_record').inputSchema.oneOf.map(b=>b.properties.record).find(r=>r?.properties?.occurred_at&&r.properties.pain);
  assert.deepEqual(dose.required,['occurred_at','medication_id','dose']);assert.ok(!('date' in dose.properties));
});
test('MCP tools/list is within 498a\'s 24,200 bytes, below the 25,000 limit (every variant: mcp-tool-text)',async t=>{
  let largest=0;
  for(const garminEnabled of [false,true]){
    const f=await mcpFixture(t,{garminEnabled}),c=await f.connect();
    for(const modern of [true,false])largest=Math.max(largest,Buffer.byteLength((await f.rpc(c.access_token,'tools/list',{},{modern})).text));
  }
  assert.ok(largest<=24200,String(largest));
});

// ---- 488 ----
const rowsOf=html=>[...html.matchAll(/<button type="button" class="log-entry"[\s\S]*?<\/button>/g)].map(m=>m[0].replace(/<[^>]*>/g,' ').replace(/[\s\u00a0]+/g,' ').trim());
function entriesFixture() {
  const data=batchFixture();
  data.effect_types=[...data.effect_types,{id:'own',name:'Träningsvärk',active:1,builtin:0}];
  data.side_effects=[{id:'e1',occurred_at:'2026-11-22T13:00:00.000Z',timezone:ZONE,effect_id:'effect-1',type:'Nausea',severity:2,notes:'After lunch'},{id:'e2',occurred_at:'2026-10-18T13:00:00.000Z',timezone:ZONE,effect_id:'own',type:'x',severity:1,notes:''}];
  data.check_ins=[{id:'c1',occurred_at:null,local_date:'2026-11-20',timezone:ZONE,feeling:'Poor',hunger:'strong',cravings:null,readiness:null,quick:0,time_not_set:1}];
  data.vials=[{id:'pen',type:'Pen',name:'Blue pen',brand_id:'semaglutide',total_mg:8,total_ml:3,active:1,first_used_override:'2026-10-01'}];
  data.jabs.push({...data.jabs[1],id:'tablet',occurred_at:'2026-08-01T07:00:00.000Z',brand_id:'rybelsus',substance_id:'semaglutide-oral',dose:7,site_id:null,notes:''},{...data.jabs[1],id:'big',occurred_at:'2026-07-01T07:00:00.000Z',dose:12.5,site_id:'site-1',notes:''});
  data.garmin_enabled=true;data.api_enabled=true;data.metric_sources=[{id:'garmin',kind:'provider',label:'Garmin'},{id:'intervals:ride',kind:'provider',label:'Intervals.icu'}];
  data.daily_metric_values=[{id:'g1',source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric:'weight',local_date:'2026-11-25',timezone:ZONE,value:81.9,unit:'kg',original_value:81.9,original_unit:'kg',observed_at:null}];
  return data;
}
test('488 the search matches the text of every row type, and only that text',()=>{
  const data=entriesFixture(),find=(search,filter='all')=>rowsOf(logsUI.renderAllLogs(data,{now:NOW,search,filter}));
  for(const [search,count,pattern] of [['semaglutide',10,/Semaglutide/],['rybelsus',1,/Rybelsus/],['by mouth',1,/By mouth/],['Abdomen Right of Navel',2,/Abdomen Right of Navel/],['pharmacy south',3,/Pharmacy South/],['site not noted',1,/site not noted/],
    ['nausea',1,/Nausea · Moderate/],['moderate',1,/Nausea/],['after lunch',1,/Nausea/],['mood: poor',1,/Check-in · Mood: Poor · Hunger: Strong/],['hunger',1,/Check-in/],['blue pen',1,/Started using Blue pen/],['82.6',1,/Weight · 82\.6 kg/],['weight',2,/Weight/],['garmin',1,/Weight · 81\.9 kg · Garmin/]]){
    const rows=find(search);assert.equal(rows.length,count,search+' '+rows.length);assert.ok(rows.every(r=>pattern.test(r)),search+' '+rows[0]);
  }
  // What a row does not show does not match: its date, its time, its id, a manual source.
  for(const search of ['2026','09:10','CET','sample-dose','site-5','manual','undefined','null','ozempic','no time'])assert.deepEqual(find(search),[],search);
  // Every shown row contains what matched.
  for(const search of ['L-2417','0,25','abdomen','poor']){const match=logs.logMatcher(search);for(const row of find(search))assert.ok(match(row),search+': '+row);}
  // Example of the approval: Doses plus L-2417 is exactly the doses whose notes mention it.
  const expected=data.jabs.filter(j=>j.notes.includes(SEARCH)).length;assert.equal(expected,6);
  assert.equal(find(SEARCH,'jab').length,6);assert.equal(find(SEARCH).length,7,'and the weigh-in that names it without the filter');assert.equal(find(SEARCH,'weight').length,1);assert.equal(find(SEARCH,'effect').length,0);assert.equal(find('poor','hunger').length,1);
});
test('488 case and accents are ignored, both decimal marks match, words can be in any order, and an amount is not found inside a longer one',()=>{
  const data=entriesFixture(),ids=(search,filter='jab')=>logs.logPage({...data},{now:NOW,filter,limit:500,match:logsUI.searchRows(data,search)}).groups.flatMap(g=>g.entries.map(r=>r.id));
  assert.deepEqual(ids('l-2417'),ids('L-2417'));assert.deepEqual(ids('TRANINGSVARK','all'),['e2']);assert.deepEqual(ids('träningsvärk','all'),['e2']);
  assert.deepEqual(ids('0,25'),ids('0.25'));assert.equal(ids('0,25').length,6);assert.deepEqual(ids('0,25 mg'),ids('0.25mg'));
  assert.deepEqual(ids('12,5'),['big']);assert.deepEqual(ids('2,5'),[],'12.5 mg is not a 2.5 mg dose');assert.ok(ids('0,2').length===6,'a longer amount may follow what is typed');
  assert.deepEqual(ids('north 0,5 l-2417'),ids('L-2417 0.5 North'));assert.equal(ids('north 0,5 l-2417').length,2);
  assert.deepEqual(ids('2417'),ids('L-2417'));
  for(const empty of ['','   ','\u00a0'])assert.equal(logsUI.searchRows(data,empty),null);
  assert.equal(logs.searchText(' Fältöversten\u00a0 2,5 mg '),'faltoversten 2.5mg');assert.equal(logs.searchText('1,250 IU'),'1.250iu');
  // An IU amount is found with and without its thousands mark.
  const iu={...data,choices:[...data.choices,{id:'own-iu',name:'Own IU',substance_id:'own-iu',route:'Injection',custom:true,dose_unit:'IU'}],jabs:[{...data.jabs[1],id:'iu',brand_id:null,substance_id:null,custom_id:'own-iu',dose_unit:'IU',dose:1250}]};
  for(const search of ['1250','1,250','1250 IU'])assert.equal(rowsOf(logsUI.renderAllLogs(iu,{now:NOW,search,filter:'jab'})).length,1,search);
  // Text typed into the box is text, never a pattern or markup.
  for(const search of ['.*','(','[','\\','<b>"\'&']){assert.equal(ids(search).length,0,search);const html=logsUI.renderAllLogs(data,{now:NOW,search});assert.match(html,/No matching entries\./);assert.doesNotMatch(html,/<b>/);}
  assert.equal(ids('2.5+').length,0);
});
test('488 the search covers all entries, not the loaded page, and combines with the filter, the day jump and Show more',()=>{
  const data=entriesFixture();for(let i=0;i<120;i++)data.jabs.push({...data.jabs[1],id:'many-'+i,occurred_at:iso(Date.parse('2026-06-01T08:00:00Z')-i*DAY),notes:i<60?'':'Batch M-7'});
  assert.doesNotMatch(rowsOf(logsUI.renderAllLogs(data,{now:NOW})).join('\n'),/M-7/,'the first page holds none of them');
  const html=logsUI.renderAllLogs(data,{now:NOW,filter:'jab',search:'M-7'});assert.equal(rowsOf(html).length,40);assert.match(html,/<p class="fine" id="log-search-count" role="status">60 matching entries<\/p>/);assert.match(html,/data-logs-more[^>]*>Show more/);
  const all=logsUI.renderAllLogs(data,{now:NOW,filter:'jab',search:'M-7',limit:80});assert.equal(rowsOf(all).length,60);assert.doesNotMatch(all,/data-logs-more/);
  const one=logsUI.renderAllLogs(data,{now:NOW,search:'82,6'});assert.match(one,/>1 matching entry</);
  const jumped=logsUI.renderAllLogs(data,{now:NOW,filter:'jab',search:SEARCH,date:'2026-10-20'});assert.equal(rowsOf(jumped).length,3);assert.match(jumped,/No matching entries on 20 Oct\. Showing 17 Oct\./);assert.match(jumped,/6 matching entries/);
  // Empty state, and nothing new without a search.
  const none=logsUI.renderAllLogs(data,{now:NOW,search:'zzz'});assert.match(none,/role="status">No matching entries\.<\/p>/);assert.deepEqual(rowsOf(none),[]);assert.doesNotMatch(none,/No entries logged|Nothing logged/);
  const plain=logsUI.renderAllLogs(data,{now:NOW});assert.match(plain,/id="log-search-count" role="status"><\/p>/);assert.doesNotMatch(plain,/data-searching|matching entr/);assert.match(plain,/data-logs-clear aria-label="Clear search" hidden>/);
});
test('488 the box: label, clear button, count and list tied together; phone folds the calendar, the calendar marks matches and opens on the newest one',()=>{
  const data=entriesFixture(),html=logsUI.renderAllLogs(data,{now:NOW,filter:'jab',search:SEARCH});
  assert.match(html,/<div class="all-logs-layout" data-searching><div class="log-search"><label for="log-search">Search entries<\/label><span class="log-search-field"><input id="log-search" name="log_search" type="search" value="L-2417" maxlength="100"[^>]*aria-controls="logs-list" aria-describedby="log-search-count"><button type="button" data-logs-clear aria-label="Clear search">×<\/button><\/span><p class="fine" id="log-search-count" role="status">6 matching entries<\/p><\/div><label class="log-filter">/);
  const css=read('../public/styles.css');assert.match(css,/@media\(max-width:999px\)\{\.all-logs-layout\[data-searching\]>\.logs-calendar\{display:none\}\}/);assert.match(css,/\.log-search-field input\{[^}]*min-height:44px/);assert.match(css,/\.log-search-field button\{[^}]*width:44px/);
  const marked=page=>[...page.matchAll(/data-logs-day="([\d-]+)"[^>]*aria-label="[^"]*logged dose/g)].map(m=>m[1]);
  assert.deepEqual(marked(html),['2026-10-31','2026-11-21','2026-11-28'],'14 Nov is another batch');
  const older=logsUI.renderAllLogs(data,{now:NOW,search:'J-0981'});assert.match(older,/September 2026/);assert.deepEqual(marked(older),['2026-09-05']);
  assert.equal(logsUI.shownLogsMonth(data,{now:NOW,search:'J-0981'}),'2026-09');assert.equal(logsUI.shownLogsMonth(data,{now:NOW,search:'zzz'}),'2026-11');assert.equal(logsUI.shownLogsMonth(data,{now:NOW,search:'J-0981',month:'2026-08'}),'2026-08');assert.equal(logsUI.shownLogsMonth(data,{now:NOW,search:'J-0981',date:'2026-10-02'}),'2026-10');
  // The site in dose rows is All entries only; the day view keeps its rows.
  assert.match(html,/<span class="entry-details muted">Abdomen Right of Navel · <span class="notes">Batch L-2417, Pharmacy North<\/span><\/span>/);
  assert.match(html,/<span class="entry-details muted"><span class="notes">Batch L-2417, Pharmacy North, site not noted<\/span><\/span>/);
  assert.doesNotMatch(renderDayView(data,'2026-11-21',{now:NOW}),/Abdomen/);
  // A searched Garmin row names its source, so nothing hidden matched; without a search rows are as before.
  assert.match(logsUI.renderAllLogs(data,{now:NOW,search:'garmin'}),/81\.9[\s\u00a0]kg<\/span> · Garmin/);assert.doesNotMatch(rowsOf(logsUI.renderAllLogs(data,{now:NOW})).join('\n'),/· Garmin|· Manual/);
  // A coach can search and clear too.
  const view=readOnlyMarkup(html);assert.match(view,/name="log_search"/);assert.match(view,/data-logs-clear/);
});
test('488 in the app: typing redraws the results around the field, leaves a jumped-to day, and is cleared with the other Logbook choices',async()=>{
  const appUrl=new URL('../public/app.js',import.meta.url);
  const h=await bootApp(appUrl,{hash:'#all-entries',answer:(path,context,options)=>{const data=respond(path,context,options);if(path==='bootstrap'&&data.jabs)data.jabs=data.jabs.map((j,i)=>({...j,notes:i===2?'Batch L-2417':''}));return data;}});
  await h.finish();
  const list=()=>h.section('logs-list'),draws=h.draws(),type=async value=>{for(const listener of h.root.listeners.input)listener({target:{name:'log_search',value,closest:()=>null}});await h.tick(150);};
  assert.match(h.root.innerHTML,/name="log_search"/);const before=rowsOf(list()).length;assert.ok(before>5);
  await type('l-2417');assert.equal(rowsOf(list()).length,1);assert.match(list(),/Batch L-2417/);assert.equal(h.draws(),draws,'no full redraw: the field stays');
  assert.equal(h.run('logSearch'),'l-2417');
  h.location.hash='#all-entries/2030-03-10';await type('l-24');assert.equal(h.location.hash,'#all-entries');assert.equal(rowsOf(list()).length,1);
  await type('');assert.equal(rowsOf(list()).length,before);
  await type('l-2417');h.run("openLogs('2030-03-10',true)");assert.equal(h.run('logSearch'),'','See in All entries from another page starts clean');
  await type('l-2417');h.run('clearViewedData()');assert.equal(h.run('logSearch'),'');
  // Typed text survives a full redraw before its pause ends.
  const source=read('../public/app.js');assert.match(source,/logSearch=event\.target\.value;clearTimeout\(searchTimer\);/);assert.match(source,/if\(button\.hasAttribute\('data-logs-clear'\)\)\{const field=root\.querySelector\('#log-search'\);if\(field\)field\.value='';searchLogs\(''\);field\?\.focus\?\.\(\);return;\}/);
});

// ---- 495a ----
// A fake history of 130 changes that honours the limit asked for, as the server does (50 without one).
const change=i=>({id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,occurred_at:FIXTURE_NOW-i*1000,entity_kind:'doses',entity_id:'dose',action:'edited',actor_kind:'api_key',attribution:'via API key',purged:0,before_json:'{"notes":"A"}',after_json:'{"notes":"B"}'});
function changePages(path,context,options) {
  if(!path.startsWith('coach-changes'))return respond(path,context,options);
  const query=new URLSearchParams(path.split('?')[1]??''),cursor=query.get('before'),size=Number(query.get('limit')??50),all=Array.from({length:130},(_,i)=>change(i));
  const start=cursor?all.findIndex(c=>`${c.occurred_at}:${c.id}`===cursor)+1:0,events=all.slice(start,start+size),last=events.at(-1);
  return {events,next_cursor:start+size<all.length?`${last.occurred_at}:${last.id}`:null,...(cursor?{}:{total:130}),...(context==='self'?{}:{view_context:meta()})};
}
for(const followed of [false,true])test(`495a in the app, ${followed?'coach view':'own view'}: one request for 10 changes, Show all reaches all 130 and Show fewer returns to the first 10`,async()=>{
  const h=await bootApp(new URL('../public/app.js',import.meta.url),{hash:'#all-entries',answer:changePages,options:{following:[{...meta(),id:A.slice(6),can_plan:0}]}});await h.finish();
  if(followed){h.run(`viewer.select(${JSON.stringify(A)})`);await settle();await h.finish();h.location.hash='#all-entries';h.run('draw()');assert.match(h.root.innerHTML,/Coach mode · Alex/);}
  const context=followed?A:'self',asked=()=>h.issued.filter(entry=>entry.path.startsWith('coach-changes')&&entry.context===context).map(entry=>entry.path);
  assert.deepEqual(asked(),['coach-changes?limit=10']);
  const panel=()=>h.section('change-history'),shown=()=>(panel().match(/<article class="change-event"(?: data-history-rest)?>/g)??[]).length;
  assert.equal(shown(),10);assert.match(panel(),/data-history-more="130" aria-controls="change-history" aria-expanded="false">Show all 130<\/button>/);
  const click=async(expanded,label)=>{
    h.run(`var historyButton={disabled:false,textContent:'',dataset:{historyMore:'130'},attrs:{'aria-controls':'change-history','aria-expanded':'${expanded}'},hasAttribute:name=>name==='data-history-more',getAttribute(name){return this.attrs[name];},setAttribute(name,value){this.attrs[name]=value;},focus(){},scrollIntoView(){}}`);
    h.run("var clicked=pageClick({preventDefault(){},target:{closest:s=>s==='button'?historyButton:null}}).catch(error=>{clickError=error.message;}),clickError=''");
    await settle();await h.finish();assert.equal(h.run('clickError'),'');h.run('draw()');assert.ok(panel().includes(label),label);
  };
  await click('false','Show fewer');
  assert.equal(shown(),130);assert.equal(asked().length,4);assert.ok(asked().slice(1).every(path=>/^coach-changes\?before=[^&]+$/.test(path)),'older pages load 50 at a time');
  await click('true','Show all 130');
  assert.equal(shown(),10);assert.equal(asked().length,4,'folding asks for nothing');
});
test('495a one shared constant: both first-page reads in app.js use it, nothing there names the path, and the receipt read keeps its own',()=>{
  const app=read('../public/app.js');
  assert.equal(app.split('api(coachHistory.HISTORY_FIRST_PAGE)').length,3);assert.doesNotMatch(app,/['"`]coach-changes/);
  assert.equal(coachHistory.HISTORY_FIRST_PAGE,'coach-changes?limit=10');
  assert.match(read('../public/lib/coach-context.js'),/api\('coach-changes\?request_id='\+requestId,/);assert.match(read('../public/lib/coach-history.js'),/api\('coach-changes\?before='\+encodeURIComponent\(next\.next_cursor\)\)/);
  assert.match(read('../server/change-history.js'),/searchParams\.get\('limit'\)\?\?'50'/,'the server default is unchanged');
});

// ---- Shell, docs and review pages ----
test('dose-options-1: the shell version and its files (64, with the report 67, with the amount question 69, with the string catalog 75, with its labels 79, with the weight chart and the Overview and Logbook catalogs 84, with the wellness catalog 85, with the site guide 91, with the composition helper 92)',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  for(const file of ['../migrations/0038_optional_site.sql','../scripts/dose-options-previews.mjs'])assert.ok(!read(file).includes(String.fromCharCode(0x2014)),file);
});
test('dose-options-1 DEPLOY.md: the read-back after 0038 runs and shows what it says',t=>{
  const db=database();t.after(()=>db.close());
  const part=read('../DEPLOY.md').split('## Optional site and search candidate')[1].split('\n## ')[0],[block]=part.match(/```sql\n[\s\S]*?```/g);
  const [triggers,keys]=block.replace(/```(?:sql)?/g,'').split(';').filter(s=>s.trim()).map(s=>db.sqlite.prepare(s).all().map(r=>({...r})));
  assert.deepEqual(keys,[]);assert.deepEqual(triggers.map(r=>[r.name,r.sql.includes('WHEN NEW.site_id IS NOT NULL')]),[['jab_route_insert',true],['jab_route_update',true]]);
  assert.match(part,/apply 0038, read it back \(below\), then deploy the Worker and the public files together/);assert.match(part,/Rollback is a plain redeploy of decimal-fields-1 with 0038 kept/);
});
test('dose-options-1 review pages: names, widths, themes, one h1, no form, script or vh units, 14:00 captions that call the filename historical, and the states asked for',()=>{
  const frames={'01-log-dose-no-time-phone':[390,'light'],'02-overview-untimed-latest-dark':[390,'dark'],'03-all-entries-search-phone':[390,'light'],'04-all-entries-search-desktop-dark':[1440,'dark']},pages=[];
  assert.deepEqual(DOSE_OPTIONS_PAGES,Object.keys(frames));
  for(const [name,[width,theme]] of Object.entries(frames)){
    const html=read(`../../previews/${name}.html`);pages.push(html.split('<body>')[1]);
    assert.ok(html.includes(`--preview-width:${width}px`),name);assert.ok(html.includes(`<html lang="en" data-theme="${theme}">`),name);
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<form\b|<script\b|\d(?:[dsl]?vh|vmin|vmax)\b|undefined|NaN|\[object Object\]/,name);
    assert.match(pages.at(-1),/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · (?:390|1440) px · Sat 28 Nov 2026, 14:00 · [^<]* · The filename is historical<\/div>/,name);
    assert.doesNotMatch(pages.at(-1),/No time recorded|without a time|time_not_set|Leaves out|data-untimed-marker/,name);
  }
  const [log,home,phone,desktop]=pages;
  assert.match(log,/<h2 id="dialog-title">Log dose<\/h2>/);assert.match(log,/<label>Injection site <span class="muted">optional<\/span><select name="site_id"><option value="" selected>No site</);assert.doesNotMatch(log,/type="checkbox"/);assert.match(log,/name="time" type="time" required/);
  assert.match(home,/<h1>Overview<\/h1>/);assert.match(home,/Sat 28 Nov 09:10 CET<\/span><\/span><\/p>/);assert.match(home,/<h2>Semaglutide · Rising<\/h2>/);
  for(const page of [phone,desktop]){
    assert.match(page,/<option value="jab" selected>Doses<\/option>/);assert.match(page,/type="search" value="L-2417"/);assert.match(page,/>6 matching entries</);
    const rows=rowsOf(page);assert.equal(rows.length,6);assert.ok(rows.every(r=>r.includes('L-2417')));assert.match(rows[0],/28 Nov, 09:10 CET Abdomen Lower Right · Batch L-2417, Pharmacy North/);
    assert.equal(rows.filter(r=>/Abdomen/.test(r)).length,5,'one has no site');assert.equal(new Set(rows.map(r=>/\b(Nov|Oct|Sept|Aug)\b/.exec(r)[1])).size,4,'four months');
  }
});
