import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createApp, mutateRecord } from '../server/worker.js';
import { createApiReader } from '../server/api-reads.js';
import { createOAuth } from '../server/oauth.js';
import { CAPABILITY_HEADER, penTotalText, penTotalEvent } from '../server/combination.js';
import { APP_CAPABILITIES } from '../public/lib/session.js';
import { reportModel, newReportState } from '../public/lib/report.js';
import { renderTimeline, renderReportSheet, WIDE, NARROW } from '../public/lib/report-ui.js';
import { reportFixture, REPORT_NOW } from '../scripts/report-fixtures.mjs';
import { stressFixture } from '../scripts/report-stress-fixtures.mjs';
import { mcpFixture, intent } from './mcp-fixtures.mjs';
import { allPages } from './mcp-page-fixtures.mjs';
import { historyAccount, SWITCHER, nauseaAfter, PLAN_NOW } from './combination-fixture.mjs';

// dose-enable-1b (Glemway/CagriSema step 12b, Daniel 64283 1b): a CagriSema or Glemway supply's summed total reads rounded
// (combination.js penTotal, 15 significant digits) wherever an API or MCP reader or the app receives it, with the switch on
// or off; the stored value stays pens x mg_per_pen exactly. Every other supply reads as stored, a pack's float too.
const RAW3=3*2.4,RAW6=6*2.4,PACK=28*0.1,NOISY=/7\.199999|14\.399999/;
test('dose-enable-1b: the float totals this test reads are noisy as stored and round to 7.2 and 14.4',()=>{
  assert.deepEqual([RAW3,RAW6,PACK],[7.199999999999999,14.399999999999999,2.8000000000000003]);
  assert.deepEqual([RAW3,RAW6].map(n=>Number(n.toPrecision(15))),[7.2,14.4]);
});

test('dose-enable-1b: penTotalText rewrites only a pen supply\'s total_mg number; every other text is returned as it is',()=>{
  const pen=`{"id":"c","type":"Pen","brand_id":"glemway","total_mg":${RAW3},"total_ml":2.25,"pens":3,"mg_per_pen":2.4}`;
  assert.equal(penTotalText(pen),pen.replace(String(RAW3),'7.2'));
  // An edit's audit side holds only what changed: known as a pen by its pens or strength per pen.
  assert.equal(penTotalText(`{"pens":6,"total_mg":${RAW6},"total_ml":4.5}`),'{"pens":6,"total_mg":14.4,"total_ml":4.5}');
  assert.equal(penTotalText(`{"mg_per_pen":2.4,"total_mg":${RAW3}}`),'{"mg_per_pen":2.4,"total_mg":7.2}');
  assert.equal(penTotalText(`{"brand_id":"cagrisema","total_mg":${RAW3}}`),'{"brand_id":"cagrisema","total_mg":7.2}');
  // Negative controls: other supplies (a pack's float, a Wegovy pen, a custom one), a round pen total, nested or repeated keys,
  // text that is not JSON, and values that are not text come back unchanged (the same string).
  for(const text of [`{"type":"Pack","brand_id":"rybelsus","total_mg":${PACK},"tablets_per_pack":28}`,'{"type":"Pen","brand_id":"wegovy","total_mg":0.30000000000000004,"pens":null}',
    `{"type":"Pen","custom_id":"glemway","total_mg":${RAW3}}`,'{"brand_id":"glemway","pens":4,"total_mg":9.6}','{"name":"Carton"}',`{"pens":3,"x":{"total_mg":${RAW3}},"total_mg":${RAW3}}`,
    `{"pens":3,"total_mg":"${RAW3}"}`,`{"pens":3,"total_mg":${RAW3}`,`["total_mg",${RAW3}]`,'null'])assert.equal(penTotalText(text),text,text);
  for(const value of [null,undefined,7.199999999999999])assert.equal(penTotalText(value),value);
  // An event: supplies only, the same object when nothing changes.
  const event={entity_kind:'supplies',before_json:`{"pens":3,"total_mg":${RAW3}}`,after_json:`{"pens":6,"total_mg":${RAW6}}`};
  assert.deepEqual(penTotalEvent(event),{...event,before_json:'{"pens":3,"total_mg":7.2}',after_json:'{"pens":6,"total_mg":14.4}'});
  assert.equal(event.after_json,`{"pens":6,"total_mg":${RAW6}}`,'the input is not changed');
  for(const same of [{...event,entity_kind:'doses'},{entity_kind:'supplies',before_json:null,after_json:'{"name":"x"}'},null,undefined])assert.equal(penTotalEvent(same),same);
});

// One made-up owner with a coach (API, MCP and app), the switch on or off for every reader. The writes go through the API
// with the switch on (off, a Glemway write is refused): a carton of 3 pens of 2.4 mg, edited to 6 pens, and a pack of 28 x 0.1.
const ok=r=>{assert.equal(r.status,200,JSON.stringify(r.body).slice(0,400));return r.body;};
function appOf(DB,{enabled,now}){
  const app=createApp({authenticate:async request=>({email:request.headers.get('X-Test-User')+'@example.test',verified:true}),now,combinationEnabled:enabled});
  return async(user,path,{method='GET',body,context}={})=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{'X-Test-User':user,[CAPABILITY_HEADER]:APP_CAPABILITIES,...(body?{'Content-Type':'application/json'}:{}),...(context?{'X-Peakfade-Context':context}:{})},...(body?{body:JSON.stringify(body)}:{})}),{DB});
    const text=await response.text();assert.ok(response.status<300,path+' '+text.slice(0,300));return {text,body:JSON.parse(text)};
  };
}
async function account(t,enabled){
  const f=await mcpFixture(t,{combinationEnabled:enabled}),link=f.link(),coachContext='coach:'+link;
  const own=(await f.key('owner',{can_write:true})).key,coach=(await f.key('coach',{people:[coachContext]})).key;
  const ownMcp=(await f.connect({bits:['can_read']})).access_token,coachMcp=(await f.connect({uid:'coach',people:[coachContext],bits:['can_read']})).access_token;
  // The readers with this account's switch: the fixture's API, a router for MCP and the app.
  const api=async(path,key=own)=>ok(await f.call(path,key));
  const router=createOAuth({enabled:true,now:f.now,mutate:mutateRecord,combinationEnabled:enabled});
  const mcp={tool:async(access,name,args)=>{
    const response=await router(new Request('https://api.peakfade.com/mcp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream','CF-Connecting-IP':'192.0.2.1',Authorization:'Bearer '+access},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})}),{...f.env,AUTH_MODE:'own'});
    const text=await response.text();return {status:response.status,text,body:JSON.parse(text)};
  }};
  const app=appOf(f.db,{enabled,now:f.now});
  // The feed's cursors, taken before the writes.
  const cursors={own:(await api('/v1/subjects/self/snapshot')).changes_cursor,ownAll:(await api('/v1/changes')).next_cursor,
    coach:(await api('/v1/subjects/'+coachContext+'/snapshot',coach)).changes_cursor,coachAll:(await api('/v1/changes',coach)).next_cursor};
  const mcpCursor=async access=>{const r=await mcp.tool(access,'get_changes',{});assert.equal(r.body.result?.isError,false,r.text);return r.body.result.structuredContent.next_cursor;};
  cursors.ownMcp=await mcpCursor(ownMcp);cursors.coachMcp=await mcpCursor(coachMcp);
  const writer=createApiReader({enabled:true,now:f.now,mutate:mutateRecord,combinationEnabled:true});
  const save=async(path,body,method='POST')=>{
    const token=method==='PUT'?await f.version(own):null;
    const response=await writer(new Request('https://api.peakfade.com/v1/subjects/self/'+path,{method,headers:{Authorization:'Bearer '+own,'Content-Type':'application/json','Idempotency-Key':intent(f.now()),...(token?{'If-Match':token}:{})},body:JSON.stringify(body)}),f.env);
    const receipt=await response.json();assert.equal(response.status,200,JSON.stringify(receipt));return receipt;
  };
  const receipts=[await save('records/supplies',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:3,mg_per_pen:2.4})];
  const carton=f.db.sqlite.prepare("SELECT id FROM vials WHERE brand_id='glemway'").get().id;
  receipts.push(await save('records/supplies/'+carton,{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:6,mg_per_pen:2.4},'PUT'));
  receipts.push(await save('records/supplies',{type:'Pack',name:'Tablets',medication_id:'rybelsus',tablets_per_pack:28,mg_per_tablet:0.1}));
  const pack=f.db.sqlite.prepare("SELECT id FROM vials WHERE brand_id='rybelsus'").get().id;
  // The feed carries a post-image for an edit (an API create is an invalidation), so the pack is renamed once.
  receipts.push(await save('records/supplies/'+pack,{type:'Pack',name:'Tablet pack',medication_id:'rybelsus',tablets_per_pack:28,mg_per_tablet:0.1},'PUT'));
  // A Glemway dose today from the carton, so the MCP insights list it among their references.
  await appOf(f.db,{enabled:true,now:f.now})('owner','jabs',{method:'POST',body:{medication_id:'glemway',occurred_at:'2026-11-16T08:30:00.000Z',timezone:'Europe/Copenhagen',dose:2.4,site_id:'site',vial_id:carton,notes:''}});
  return {f,enabled,link,coachContext,own,coach,ownMcp,coachMcp,api,mcp,app,cursors,receipts,carton,pack};
}
// The carton reads 14.4 with components to match while the switch is on; the pack and the fixture's Ozempic vial as stored.
function supplies(list,a,where){
  const byId=Object.fromEntries(list.map(row=>[row.id,row])),carton=byId[a.carton];
  assert.ok(carton,where+': the carton is listed');
  assert.equal(carton.total_mg,14.4,where);
  if(carton.components)for(const part of carton.components)assert.equal(part.total_mg,14.4,where+' component');
  assert.equal(byId[a.pack].total_mg,PACK,where+': the pack');
  assert.equal(byId.vial?.total_mg??10,10,where+': the Ozempic vial');
}
const supplyEvents=events=>events.filter(e=>(e.entity_kind??e.entity?.kind)==='supplies');
function history(events,a,where){
  const own=supplyEvents(events).filter(e=>e.entity_id===a.carton),side=(e,key)=>e[key]&&JSON.parse(e[key]);
  const created=own.find(e=>e.action==='created'),edited=own.find(e=>e.action==='edited');
  assert.ok(created&&edited,where+': both carton events');
  assert.equal(side(created,'after_json').total_mg,7.2,where+' created');
  assert.deepEqual([side(edited,'before_json').total_mg,side(edited,'after_json').total_mg],[7.2,14.4],where+' edited');
  const pack=supplyEvents(events).find(e=>e.entity_id===a.pack&&e.action==='created');
  assert.equal(side(pack,'after_json').total_mg,PACK,where+': the pack');
}
for(const enabled of [true,false])test(`dose-enable-1b: switch ${enabled?'on':'off'}: every API, MCP and app reader, own and coach, reads the pen total rounded; stored values stay exact`,async t=>{
  const a=await account(t,enabled),{f,api,mcp,app}=a,people=[['own','self',a.own,a.ownMcp,null],['coach',a.coachContext,a.coach,a.coachMcp,a.coachContext]];
  for(const [who,context,key,access,appContext] of people){
    const subject='/v1/subjects/'+context+'/',where=`${enabled?'on':'off'} ${who}`;
    // /v1 records, one and the list, components included, and the sections that list supplies.
    const list=await api(subject+'records/supplies',key),one=await api(subject+'records/supplies/'+a.carton,key);
    supplies(list.data,a,where+' records');supplies([one.data,list.data.find(r=>r.id===a.pack)],a,where+' record');
    for(const path of ['snapshot','period?from=2026-11-10&to=2026-11-16']){const body=await api(subject+path,key);assert.doesNotMatch(JSON.stringify(body),NOISY,where+' '+path);supplies(body.data.supplies,a,where+' '+path);}
    // The changes feed, one person and all selected, REST and MCP: a supply event's data is the current record.
    const feeds=[(await api(subject+'changes?cursor='+a.cursors[who],key)).events,(await api('/v1/changes?cursor='+a.cursors[who+'All'],key)).events];
    for(const events of feeds){assert.doesNotMatch(JSON.stringify(events),NOISY,where+' feed');supplies(supplyEvents(events).filter(e=>e.data).map(e=>e.data).reverse().filter((row,i,rows)=>rows.findIndex(r=>r.id===row.id)===i),a,where+' feed');}
    const mcpChanges=await allPages(mcp,access,'get_changes',{cursor:a.cursors[who+'Mcp']},{budget:false});
    assert.doesNotMatch(JSON.stringify(mcpChanges),NOISY,where+' MCP get_changes');assert.match(JSON.stringify(mcpChanges),/\b14\.4\b/,where+' MCP get_changes');
    // MCP reads that carry supplies, and its export.
    for(const [name,args] of [['get_daily_insight',{context}],['get_period_insight',{context,from:'2026-11-10',to:'2026-11-16'}],['export_records',{context,format:'compact'}]]){
      const text=JSON.stringify(await allPages(mcp,access,name,args,{budget:false}));
      assert.doesNotMatch(text,NOISY,where+' MCP '+name);assert.match(text,/\b14\.4\b/,where+' MCP '+name);
      if(name==='export_records')assert.match(text,/2\.8000000000000003/,where+' MCP '+name+': the pack');
    }
    // The app: its bootstrap and Supplies read, and the change history (with the bootstrap's attribution of edited records).
    const boot=(await app(who==='own'?'owner':'coach','bootstrap',{context:appContext})).body;supplies(boot.vials,a,where+' app bootstrap');
    // The owner's Supplies read is the list; the coach view's is {data: list} (subject-reads.js).
    const table=(await app(who==='own'?'owner':'coach','vials',{context:appContext})).body;supplies(who==='own'?table:table.data,a,where+' app vials');
    const changes=await app(who==='own'?'owner':'coach','coach-changes?limit=20',{context:appContext});
    assert.doesNotMatch(changes.text,NOISY,where+' app history');history(changes.body.events,a,where+' app history');
    assert.doesNotMatch(JSON.stringify(boot),NOISY,where+' app bootstrap text');
  }
  // The owner's downloads: coaching.changes in data.json and the API's JSON export.
  const data=JSON.parse((await app('owner','export/data.json')).text);history(data.coaching.changes,a,'data.json');
  const exported=await api('/v1/subjects/self/exports/json');history(exported.data.content.coaching.changes,a,'API JSON export');
  // A write's receipt names no record values, so no total.
  for(const receipt of a.receipts)assert.doesNotMatch(JSON.stringify(receipt),/total_mg|total_ml|mg_per_/);
  // Stored exactly: the supply, its audit sides and the feed's post-images keep the product; the version and conflict checks
  // read those rows, never a rounded value.
  assert.equal(f.db.sqlite.prepare('SELECT total_mg FROM vials WHERE id=?').get(a.carton).total_mg,RAW6);
  // The two rows share one instant, so they are taken by action, not by their order.
  const audit=f.db.sqlite.prepare("SELECT action,before_json,after_json FROM api_health_audit WHERE entity_kind='supplies' AND entity_id=? ORDER BY action").all(a.carton);
  assert.deepEqual(audit.map(r=>[r.action,r.before_json&&JSON.parse(r.before_json).total_mg,JSON.parse(r.after_json).total_mg]),[['created',null,RAW3],['edited',RAW3,RAW6]]);
  assert.deepEqual(f.db.sqlite.prepare('SELECT data_json FROM api_changes WHERE entity_id=? AND data_json IS NOT NULL ORDER BY rowid').all(a.carton).map(r=>JSON.parse(r.data_json).total_mg),[RAW6]);
  // The next write still checks against the stored rows: an edit back to 3 pens saves pens x mg_per_pen exactly again.
  const token=await f.version(a.own),writer=createApiReader({enabled:true,now:f.now,mutate:mutateRecord,combinationEnabled:true});
  const edit=await writer(new Request('https://api.peakfade.com/v1/subjects/self/records/supplies/'+a.carton,{method:'PUT',headers:{Authorization:'Bearer '+a.own,'Content-Type':'application/json','Idempotency-Key':intent(f.now()),'If-Match':token},
    body:JSON.stringify({type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:3,mg_per_pen:2.4})}),f.env);
  assert.equal(edit.status,200,await edit.text());assert.equal(f.db.sqlite.prepare('SELECT total_mg FROM vials WHERE id=?').get(a.carton).total_mg,RAW3);
});

// No API or MCP write returns a supply record: save_record answers with the REST save receipt (ids, revision, usage).
test('dose-enable-1b: MCP save_record and REST supply writes return a receipt without a record or a total, on and off',async t=>{
  for(const enabled of [true,false]){
    const f=await mcpFixture(t,{combinationEnabled:enabled}),access=(await f.connect({bits:['can_read','can_write']})).access_token;
    const record=enabled?{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:3,mg_per_pen:2.4}:{type:'Pack',name:'Tablets',medication_id:'rybelsus',tablets_per_pack:28,mg_per_tablet:0.1};
    const saved=await f.tool(access,'save_record',{type:'supplies',action:'create',record,idempotency_key:intent()});
    assert.equal(saved.body.result?.isError,false,saved.text);assert.equal(saved.body.result.structuredContent.saved,true);
    assert.doesNotMatch(saved.text,/total_mg|total_ml|mg_per_/,enabled?'on':'off');
    const stored=f.db.sqlite.prepare('SELECT total_mg FROM vials WHERE name=?').get(record.name).total_mg;assert.equal(stored,enabled?RAW3:PACK,'stored exactly');
  }
});

test('dose-enable-1b: the app\'s own supply writes answer with the rounded total; what they store is exact',async t=>{
  const f=await mcpFixture(t,{combinationEnabled:true}),app=appOf(f.db,{enabled:true,now:f.now});
  const made=(await app('owner','vials',{method:'POST',body:{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:3,mg_per_pen:2.4}})).body;
  assert.equal(made.total_mg,7.2);
  const edited=(await app('owner','vials/'+made.id,{method:'PUT',body:{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:6,mg_per_pen:2.4}})).body;
  assert.equal(edited.total_mg,14.4);assert.equal(f.db.sqlite.prepare('SELECT total_mg FROM vials WHERE id=?').get(made.id).total_mg,RAW6);
  const pack=(await app('owner','vials',{method:'POST',body:{type:'Pack',name:'Tablets',medication_id:'rybelsus',tablets_per_pack:28,mg_per_tablet:0.1}})).body;
  assert.equal(pack.total_mg,PACK,'a pack reads as stored');
});

// Part 2: the report's wide timeline names a combination line in full, on two lines; a name that fits is drawn as before.
const texts=svg=>[...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>([^<]*)<\/text>/g)].map(m=>({x:Number(m[1]),y:Number(m[2]),text:m[3]}));
const state=(values={})=>({...newReportState(),...values});
test('dose-enable-1b: a combination line\'s name wraps onto a second line in the wide timeline, on screen and in print, never cut',async t=>{
  const {data}=await historyAccount(t,{doses:SWITCHER,nausea:nauseaAfter(SWITCHER,{wegovy:2,glemway:1})}),options=state({period:'first'});
  const m=reportModel(data,options,PLAN_NOW);
  assert.deepEqual(m.levels.map(l=>l.label),['Semaglutide (CagriSema)','Cagrilintide (CagriSema)']);
  const drawn=texts(renderTimeline(m,data.settings,{width:WIDE}).svg).filter(l=>l.x===0);
  for(const name of ['Semaglutide','Cagrilintide']){
    const i=drawn.findIndex(l=>l.text===name);assert.ok(i>=0,name);
    assert.deepEqual(drawn.slice(i,i+3).map(l=>l.text),[name,'(CagriSema)','level, mg']);
    assert.deepEqual([drawn[i+1].y-drawn[i].y,drawn[i+2].y-drawn[i+1].y].map(d=>Number(d.toFixed(1))),[13,13],'three lines 13 apart');
    for(const l of drawn.slice(i,i+3))assert.ok(l.text.length*6<=104,'inside the gutter: '+l.text);
  }
  assert.ok(!drawn.some(l=>l.text.includes('…')),JSON.stringify(drawn));
  // The printed sheet draws the same names.
  const sheet=renderReportSheet(data,m,options,{now:PLAN_NOW});
  for(const line of ['Semaglutide','Cagrilintide','(CagriSema)'])assert.ok(sheet.includes(`>${line}</text>`),line);
  assert.doesNotMatch(sheet,/\(Ca…|Cag…/);
  // A phone already writes the name and its unit on one line, uncut, as before this step.
  assert.ok(texts(renderTimeline(m,data.settings,{width:NARROW}).svg).some(l=>l.text==='Semaglutide (CagriSema) level, mg'));
  // A name of exactly the gutter's 17 characters stays one line; one more wraps at its space; the unit line follows.
  const named=label=>texts(renderTimeline({...m,levels:m.levels.map((l,i)=>i?l:{...l,label})},data.settings,{width:WIDE}).svg).filter(l=>l.x===0).map(l=>l.text);
  const one=named('Abcdefghij klmnop'),two=named('Abcdefghij klmnopq');
  assert.deepEqual(one.slice(one.indexOf('Abcdefghij klmnop'),one.indexOf('Abcdefghij klmnop')+2),['Abcdefghij klmnop','level, mg']);
  assert.deepEqual(two.slice(two.indexOf('Abcdefghij'),two.indexOf('Abcdefghij')+3),['Abcdefghij','klmnopq','level, mg']);
  // dose-enable-1c: a line no combination feeds wraps the same way (before 1c it was cut to "Abcdefghij klmno…").
  const single=texts(renderTimeline({...m,meds:m.meds.map(med=>({...med,parts:[med.key]})),levels:m.levels.map((l,i)=>i?l:{...l,label:'Abcdefghij klmnopq'})},data.settings,{width:WIDE}).svg).filter(l=>l.x===0).map(l=>l.text);
  assert.deepEqual(single.slice(single.indexOf('Abcdefghij'),single.indexOf('Abcdefghij')+3),['Abcdefghij','klmnopq','level, mg']);
  // A low lane (a crowded printed page) keeps its short title as before this step: the name cut beside its numbers.
  const low=texts(renderTimeline(m,data.settings,{width:WIDE,fill:120}).svg).filter(l=>l.x===0).map(l=>l.text);
  assert.ok(low.includes('Semaglutid…')&&low.includes('Cagrilinti…'),JSON.stringify(low));
});
// dose-enable-1c (Daniel 64618, 2a): every long level name wraps, not only a combination line's.
test('dose-enable-1c: a long custom name is complete across its title lines in the wide chart; short names and 12b\'s combination chart are unchanged',async t=>{
  const sha=text=>createHash('sha256').update(text).digest('hex').slice(0,16);
  // The stress example with a custom "Testosterone enanthate" (22 characters), which no combination feeds.
  const stress=stressFixture({effects:'few'}),m=reportModel(stress,state({period:'12w'}),REPORT_NOW);
  assert.deepEqual(m.levels.map(l=>l.label),['Levothyroxine','Mounjaro','Testosterone enanthate']);assert.ok(!m.meds.some(med=>med.parts?.length>1));
  const drawn=texts(renderTimeline(m,stress.settings,{width:WIDE}).svg).filter(l=>l.x===0).map(l=>l.text);
  // A level lane's title follows its dose lane's, so each name's last appearance is its level title.
  const title=name=>{const i=drawn.lastIndexOf(name);assert.ok(i>=0,name);return drawn.slice(i,i+3);};
  assert.deepEqual(title('Testosterone'),['Testosterone','enanthate','level, mg'],'before 1c: "Testosterone ena…", "level, mg"');
  assert.deepEqual(title('Levothyroxine').slice(0,2),['Levothyroxine','level, mg']);assert.deepEqual(title('Mounjaro').slice(0,2),['Mounjaro','level, mg']);
  assert.ok(!drawn.some(text=>text.includes('…')),JSON.stringify(drawn));
  // The combination chart is 12b's, byte for byte, on screen and on a crowded printed page (digests from the 12b baseline).
  const {data}=await historyAccount(t,{doses:SWITCHER,nausea:nauseaAfter(SWITCHER,{wegovy:2,glemway:1})}),combo=reportModel(data,state({period:'first'}),PLAN_NOW);
  assert.equal(sha(renderTimeline(combo,data.settings,{width:WIDE}).svg),'1b40fe7e9b456ada');
  assert.equal(sha(renderTimeline(combo,data.settings,{width:WIDE,fill:120}).svg),'4f14b3783c243329');
});
test('dose-enable-1b: a level name that fits is drawn byte for byte as before (report-5 digests), wide and in print',()=>{
  const sha=text=>createHash('sha256').update(text).digest('hex').slice(0,16);
  // From test/report-5.test.mjs BEFORE: two medicines, so each level lane is named, every name inside the gutter.
  for(const [values,drawing] of [[{},'377eaf9b15834a27'],[{period:'12w',notes:true},'89eba93c42d68349'],[{period:'first'},'2b8cd26c4e6e70cb']]){
    const data=reportFixture('two'),m=reportModel(data,state(values),REPORT_NOW);
    assert.ok(m.levels.length+m.meds.length>2&&m.levels.every(l=>[...l.label].length<=17),JSON.stringify(m.levels.map(l=>l.label)));
    assert.equal(sha(renderTimeline(m,data.settings,{width:WIDE}).svg.replace(/\bSept\b/g,'Sep')),drawing,JSON.stringify(values));
  }
});
