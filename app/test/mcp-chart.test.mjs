import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mcpFixture,modernMeta,NOW } from './mcp-fixtures.mjs';
import { MCP_TOOLS,CHART_URI } from '../server/mcp-tools.js';
import chartHtml from '../mcp-ui/resource.json' with {type:'json'};
import { chartData,chartReader } from '../server/mcp-chart.js';
import { buildHtml } from '../scripts/build-mcp-chart.mjs';
import { sampleResult } from '../scripts/mcp-chart-previews.mjs';
import { chartMarkup } from '../mcp-ui/charts.js';
import { levelAt,DAY } from '../public/lib/engine.js';
import { plannerFixture,FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { RESOURCE } from '../server/oauth-common.js';

const mime='text/html;profile=mcp-app',cap={'io.modelcontextprotocol/ui':{mimeTypes:[mime]}};
const name='show_level_chart',key='peakfade/plot';
async function rpc(f,token,method,params,modern){
  if(!modern)return f.rpc(token,method,params);
  const _meta={...modernMeta,'io.modelcontextprotocol/clientCapabilities':{extensions:cap}};
  return f.mcp(token,{body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{...params,_meta}}),
    headers:{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':method,...(method==='tools/call'?{'Mcp-Name':params.name}:{})}});
}
for(const modern of [false,true]){
  test('Authenticated resource discovery and tool result, '+(modern?'modern':'classic'),async t=>{
    const f=await mcpFixture(t),c=await f.connect(),token=c.access_token;
    const call=(method,params={})=>rpc(f,token,method,params,modern);
    const discovery=await call(modern?'server/discover':'initialize',modern?{}:{protocolVersion:'2025-11-25',clientInfo:{name:'Test',version:'1'},capabilities:{extensions:cap}});
    assert.deepEqual(discovery.body.result.capabilities,{tools:{},resources:{},extensions:cap});
    const list=(await call('tools/list')).body.result.tools;
    assert.equal(list.length,11);assert.deepEqual(list.filter(t=>t._meta?.ui).map(t=>t.name),[name]);
    assert.deepEqual(list.at(-1)._meta.ui,{resourceUri:CHART_URI,visibility:['model']});
    for(const tool of list){assert.equal(tool.title,tool.annotations.title);assert.ok(tool.title.length<40);assert.equal(tool.annotations.openWorldHint,false);}
    assert.deepEqual(list.filter(t=>t.annotations.destructiveHint).map(t=>t.name),['answer_waiting_dose','save_record','import_daily_metrics','delete_item']);
    assert.ok(list.at(-1).annotations.readOnlyHint);
    const resources=(await call('resources/list')).body.result.resources;
    assert.equal(resources.length,1);const res=(await call('resources/read',{uri:CHART_URI})).body.result.contents[0];
    assert.deepEqual(res._meta,resources[0]._meta);assert.deepEqual(res._meta.ui.csp,{connectDomains:[],resourceDomains:[]});
    assert.equal(res.uri,CHART_URI);assert.equal(res.mimeType,mime);assert.equal(res.text,chartHtml);
    assert.deepEqual((await call('resources/templates/list')).body.result.resourceTemplates,[]);
    assert.equal((await call('resources/read',{uri:'ui://other'})).body.error.code,-32002);
    assert.equal((await call('resources/read',{})).body.error.code,-32602);
    assert.equal((await rpc(f,null,'resources/read',{uri:CHART_URI},modern)).status,401);
    const before=f.rows('api_usage_daily')[0].admitted;
    const result=(await call('tools/call',{name,arguments:{}})).body.result;
    assert.equal(result.isError,false,JSON.stringify(result.structuredContent));assert.equal(f.rows('api_usage_daily')[0].admitted,before+1);
    assert.equal(f.rows('api_health_audit').length,0);
    const plot=result._meta[key],s=result.structuredContent;
    assert.equal(plot.now,NOW);assert.equal(plot.start,NOW-21*DAY);assert.equal(plot.end,NOW+9*DAY);
    assert.equal(plot.substances[0].F,.89);assert.ok(plot.planned.length);assert.equal(plot.weight.weights[0].kg,81);
    assert.equal(s.medicines[0].level_now_mg,Number(levelAt(plot.jabs,plot.substances[0].id,NOW,plot.substances[0]).toFixed(2)));
    assert.equal(s.weight.change,null);assert.equal(s.weight.latest,81);assert.ok(s.medicines[0].highest.amount_mg>s.medicines[0].level_now_mg);
    assert.match(result.content[0].text,/Estimate, not a measured blood level, not medical advice\./);
    assert.doesNotMatch(JSON.stringify(result),/OLD_WEIGHT|PRIVATE_SITE|OLD_DOSE|PRIVATE_SUPPLY|OLD_TEXT|OLD_TIP/);
    assert.doesNotMatch(JSON.stringify([s,result.content]),/halfLife|occurred_at|weight_history|"jabs"|"planned"|"weights"/);
    if(modern){
      const fallback=(await f.tool(token,name,{}, {modern})).body.result;
      assert.equal(fallback._meta[key],undefined);assert.deepEqual(fallback.content,result.content);
      assert.equal((await f.rpc(token,'tools/list',{}, {modern})).body.result.tools.at(-1)._meta,undefined);
    }
  });
}
test('Existing person selection, permission errors, missing weight and Claude resource domain',async t=>{
  const f=await mcpFixture(t),link=f.link(),context='coach:'+link;
  const {access_token:coach}=await f.connect({uid:'coach',people:[context]});
  f.db.sqlite.prepare("UPDATE settings SET level_average='on' WHERE user_id='coach'").run();
  const shared=(await f.tool(coach,name,{context})).body.result;assert.equal(shared.isError,false);
  assert.equal(shared._meta[key].settings.level_average,'on');assert.doesNotMatch(JSON.stringify(shared.structuredContent),/level_average/);
  assert.equal(shared.structuredContent.context,context);assert.equal(shared._meta[key].weight.weights[0].kg,81);
  assert.equal((await f.tool(coach,name,{})).body.result.structuredContent.error.code,'context_unavailable');
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(link);
  const revoked=await f.tool(coach,name,{context}),reference=await f.tool(coach,'get_period_insight',{context});
  assert.equal(revoked.status,reference.status);assert.ok(revoked.status>=400);assert.doesNotMatch(revoked.text,/peakfade\/plot|OLD_WEIGHT/);
  const {access_token:limited}=await f.connect({bits:['can_write']});
  const denied=(await f.tool(limited,name)).body.result,normal=(await f.tool(limited,'get_period_insight')).body.result;
  assert.equal(denied.isError,true);assert.equal(denied.structuredContent.error.code,normal.structuredContent.error.code);
  assert.equal(denied.structuredContent.error.required_scope,'peakfade:read');assert.equal(denied._meta?.[key],undefined);
  const own=await f.key('other');const empty=(await f.tool(own.key,name)).body.result;
  assert.deepEqual(empty.structuredContent.medicines,[]);assert.equal(empty._meta[key].weight,undefined);assert.equal(empty.structuredContent.weight,undefined);
  const claude=await f.connect({query:{client_id:'https://claude.ai/oauth/client.json',redirect_uri:'https://claude.ai/api/mcp/auth_callback'},
    exchange:{client_id:'https://claude.ai/oauth/client.json',redirect_uri:'https://claude.ai/api/mcp/auth_callback'}});
  const listed=(await f.rpc(claude.access_token,'resources/list')).body.result.resources[0];
  assert.equal(listed._meta.ui.domain,createHash('sha256').update(RESOURCE).digest('hex').slice(0,32)+'.claudemcpcontent.com');
});
test('A weight-only policy refusal omits that entire data family; a revoked credential aborts',async t=>{
  const f=await mcpFixture(t),c=await f.key();
  const {lookupKey}=await import('../server/api-keys.js'),{subjectScope,readCredentialGuard}=await import('../server/api-read-auth.js');
  const credential=await lookupKey(f.db,c.key,NOW),scope=subjectScope(f.db,credential,'self'),metadata=await scope.metadata.first();
  const args={db:f.db,scope,guards:[readCredentialGuard(f.db,credential,NOW),scope.guard],metadata,at:NOW,params:new URLSearchParams(),credential,operation:{context:'self'}};
  for(const status of [403,401]){
    const reader=chartReader(async(db,c,op)=>op.kind==='weights'?{allowed:false,status}:{allowed:true});
    if(status===401){await assert.rejects(reader(args),e=>e.code==='invalid_credential');continue;}
    const {plot,summary,text}=await reader(args);assert.ok(plot.jabs.length);assert.equal(plot.weight,undefined);assert.equal(summary.weight,undefined);assert.doesNotMatch(text,/weight/i);
  }
});
test('Period, carry-in, projected-only medicines, omitted non-model medicines, units and daylight saving',()=>{
  const model=plannerFixture(true);model.raw={weight_history:[]};
  const at=FIXTURE_NOW,day=new URLSearchParams({from:'2030-03-31',to:'2030-03-31'});
  model.settings.weight_unit='lb';
  model.raw.weight_history=[{id:'1',date_only:1,entry_date:'2030-03-31',occurred_at:'',kg:80},{id:'2',date_only:1,entry_date:'2030-04-01',occurred_at:'',kg:88}];
  model.substances.push({id:'no-model',name:'No PK'});model.jabs.push({...model.jabs[0],substance_id:'no-model'});
  const {plot,summary}=chartData(model,day,at,true);
  assert.equal(plot.end-plot.start+1,23*3600000);assert.ok(plot.jabs.every(j=>j.at<plot.start));assert.ok(plot.planned.some(j=>j.at<plot.start));
  const graph=chartMarkup(plot,'31 Mar. Synthetic chart.',960);
  const ticks=[...graph.matchAll(/y="250" text-anchor="[^"]+" class="axis">([^<]+)</g)].map(m=>m[1]);
  assert.deepEqual(ticks,['00:00 GMT+1','06:00 GMT+2','12:00 GMT+2','18:00 GMT+2']);
  assert.deepEqual(plot.weight.weights.map(w=>w.id),['1']);assert.equal(summary.weight.unit,'lb');assert.equal(summary.weight.latest,176.4);
  assert.ok(!plot.substances.some(s=>s.id==='no-model'));
  const early=chartData(model,new URLSearchParams({from:'2030-01-01',to:'2030-01-02'}),at,true);
  assert.deepEqual(early.plot.substances,[]);assert.equal(early.plot.weight,undefined);
  assert.throws(()=>chartData(model,new URLSearchParams({to:'2030-02-30'}),at,true),e=>e.code==='invalid_range');
  model.jabs=[];const future=chartData(model,new URLSearchParams(),at,false);assert.equal(future.summary.medicines[0].level_now_mg,null);assert.ok(future.summary.medicines[0].highest.projected);
});

// Independent byte check on the served HTML (including whitespace/comments).
// Only the exact import/re-export lines and the declaration's export prefix may differ.
function verifyBodies(html){
  const sources=new Map([...html.matchAll(/^modules\["([^"]+)"\] = \(\(\) => \{\n([\s\S]*?)\nreturn \{[^\n]*\};\n\}\)\(\);/gm)].map(m=>[m[1],m[2]]));
  const visited=new Set();
  function verify(path){
    if(visited.has(path))return;visited.add(path);
    const url=new URL('../'+path,import.meta.url),original=readFileSync(url,'utf8');
    const expected=original.split('\n').map(line=>{
      const m=/^(import|export) \{(.*)\} from '([^']+)';$/.exec(line);
      if(!m)return line.replace(/^export (?=(?:async )?function |const |let |class )/,'');
      const dependency=new URL(m[3],url).href.slice(new URL('../',import.meta.url).href.length);verify(dependency);
      return m[1]==='export'?'':'const {'+m[2].replace(/ as /g,': ')+'} = modules["'+dependency+'"];';
    }).join('\n');
    assert.ok(sources.get(path)===expected,'inline module differs: '+path);
  }
  verify('mcp-ui/view.js');assert.equal(visited.size,sources.size);return visited;
}
test('The served single HTML resource matches the build and every native module body byte',async()=>{
  assert.ok(await buildHtml()===chartHtml);
  const files=verifyBodies(chartHtml);
  // i18n-3-1: the weight chart is its own module; the Logbook and the catalog, but for the chart's own texts, stay out.
  for(const name of ['engine','chart','time','weight-chart'])assert.ok(files.has('public/lib/'+name+'.js'));
  assert.deepEqual([...files].filter(path=>/logs-ui|labels|translator|i18n\/en\/(?!chart\.js)/.test(path)),[]);
  assert.throws(()=>verifyBodies(chartHtml.replace('const AXIS_EM','const  AXIS_EM')),/inline module differs: public\/lib\/chart/);
  assert.equal(chartHtml.match(/<script>/g).length,1);assert.doesNotMatch(chartHtml,/<script\s+src=|<link\s+rel="stylesheet"/);
  const sample=sampleResult(),markup=chartMarkup(sample._meta[key],sample.content[0].text,292);
  for(const str of ['class="history"','class="projection"','data-planned-marker=','data-jab-marker=','>Now<','weight-average','weight-readout','7-day average'])assert.ok(markup.includes(str),str);
  assert.equal(MCP_TOOLS.filter(t=>t._meta?.ui?.resourceUri===CHART_URI).length,1);
});

test('Garmin weights follow the existing sharing switch and retain attribution',async t=>{
  const f=await mcpFixture(t,{garminEnabled:true}),k=await f.key();
  f.db.sqlite.exec(`INSERT INTO metric_sources(user_id,id,kind,label,created_at) VALUES('owner','garmin','provider','Garmin',1);
    INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,source_label,source_kind,created_at,updated_at)
    VALUES('owner','fixture-provider-weight','garmin','weight','2026-11-15','Europe/Copenhagen',82,'kg',82,'kg','Garmin','provider',1,1)`);
  const args={from:'2026-11-15',to:'2026-11-15'};
  const read=async()=>(await f.tool(k.key,name,args)).body.result;
  const hidden=await read();assert.equal(hidden.isError,false);assert.equal(hidden.structuredContent.weight,undefined);assert.equal(hidden._meta[key].weight,undefined);
  f.db.sqlite.prepare('UPDATE api_grants SET share_garmin=1,version=version+1 WHERE id=?').run(k.id);
  const visible=await read();assert.equal(visible.isError,false);assert.equal(visible.structuredContent.weight.latest,82);
  assert.equal(visible._meta[key].weight.weights[0].source_label,'Garmin');assert.match(visible.content[0].text,/Insights derived in part from Garmin/);
});

test('A custom model joins the built-in model; each curve keeps its own parameters',async t=>{
  const f=await mcpFixture(t),k=await f.key();
  f.db.sqlite.exec(`UPDATE custom_medications SET half_life=100,tmax=14,bioavailability=.7 WHERE user_id='owner' AND id='custom';
    INSERT INTO jabs(user_id,id,occurred_at,custom_id,dose) VALUES('owner','custom-dose','2026-11-14T08:00:00.000Z','custom',1)`);
  const r=(await f.tool(k.key,name)).body.result;assert.equal(r.isError,false);
  const plot=r._meta[key],custom=plot.substances.find(s=>s.id==='custom');
  assert.deepEqual([custom.halfLife,custom.tmax,custom.F],[100,14,.7]);
  assert.equal(plot.substances.length,2);assert.equal(r.structuredContent.medicines.length,2);
});

// dose-graph-1 (Glemway/CagriSema step 5, PLAN CP6), with the switch on as in CP3 to CP5 (test/combination-fixture.mjs).
// The AI chart draws what the app draws: two named lines, one marker per injection and the readout's pair.
import { combinationAccount } from './combination-fixture.mjs';
test('dose-graph-1: the AI chart names both lines, marks each injection once and states the pair; other medicines are as before',async t=>{
  const T0=Date.parse('2026-11-02T08:00:00.000Z'),at=T0+15*DAY,doses=[['wegovy',new Date(T0).toISOString(),2.4],...[7,14].map(day=>['glemway',new Date(T0+day*DAY).toISOString(),1.7])];
  const a=await combinationAccount(t,{now:at,doses,plans:[]});
  const {plot,summary,text}=chartData(a.data,new URLSearchParams(),at,false);
  assert.deepEqual(plot.substances.map(s=>[s.id,s.name,s.substance_name]),[['semaglutide','Semaglutide (CagriSema)','Semaglutide'],['cagrilintide','Cagrilintide (CagriSema)','Cagrilintide']]);
  assert.deepEqual(summary.medicines.map(m=>m.name),['Semaglutide (CagriSema)','Cagrilintide (CagriSema)']);
  assert.match(text,/Estimated level now: Semaglutide \(CagriSema\) [\d.]+ mg, Cagrilintide \(CagriSema\) [\d.]+ mg\./);
  // A combination's contributions carry its injection, product and parts; a Wegovy dose's are as before.
  const glemway=plot.jabs.filter(j=>j.parts);
  assert.deepEqual(glemway.map(j=>[j.substance,j.parts,j.product]).sort(),[['cagrilintide',2,'Glemway'],['cagrilintide',2,'Glemway'],['semaglutide',2,'Glemway'],['semaglutide',2,'Glemway']]);
  assert.deepEqual(plot.jabs.filter(j=>!j.parts).map(j=>Object.keys(j)),[['at','substance','dose']]);
  const markup=chartMarkup(plot,text,600),titles=[...markup.matchAll(/data-jab-marker="[^"]+"[^>]*><title>([^,<]+)/g)].map(m=>m[1]).sort();
  assert.deepEqual(titles,['Glemway: 1.7 mg/1.7 mg','Glemway: 1.7 mg/1.7 mg','Semaglutide: 2.4 mg'],'one marker per injection');
  assert.match(markup,/readout-dose">Dose: 1\.7 mg\/1\.7 mg · /);
  // Each line's level is its own; their sum is nowhere in the text or the markup.
  const sum=summary.medicines.reduce((total,m)=>total+m.level_now_mg,0);
  assert.doesNotMatch(text+markup,new RegExp(`(?<![\\d.])${sum.toFixed(2).replace('.','\\.')}(?!\\d)`));
  // With the switch off a Wegovy account's plot is unchanged in shape and name.
  const off=await combinationAccount(t,{now:at,enabled:false,doses:[doses[0]],plans:[]}),plain=chartData(off.data,new URLSearchParams(),at,false);
  assert.deepEqual(plain.plot.substances.map(s=>Object.keys(s)),[['id','name','halfLife','tmax','F']]);assert.equal(plain.plot.substances[0].name,'Semaglutide');
  assert.deepEqual(plain.plot.jabs.map(j=>Object.keys(j)),[['at','substance','dose']]);
});

// dose-api-1 (Glemway/CagriSema step 8, PLAN section 4): through the MCP tool with the switch on, each line keeps its
// product (products: the medicines whose doses feed it), with its own high and current value, and the text says what one
// Glemway dose is. The lines keep the drug name, as in the app (composition.js lineName, CP6): "Semaglutide (CagriSema)".
// Off, a Wegovy account's result has no new field or sentence.
test('dose-api-1: show_level_chart keeps product identity per line, with separate highs and current values',async t=>{
  const seed=(f,glemway)=>f.db.sqlite.exec(`DELETE FROM jabs WHERE id='dose';DELETE FROM plans WHERE id='plan';INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,timezone) VALUES
    ('owner','w1','2026-11-02T08:00:00.000Z','semaglutide','wegovy',2.4,'Europe/Copenhagen')${glemway?",('owner','g1','2026-11-09T08:00:00.000Z','semaglutide','glemway',2.4,'Europe/Copenhagen'),('owner','g2','2026-11-16T08:00:00.000Z','semaglutide','glemway',2.4,'Europe/Copenhagen')":''}`);
  const f=await mcpFixture(t,{combinationEnabled:true}),k=await f.key();seed(f,true);
  const r=(await f.tool(k.key,name)).body.result;assert.equal(r.isError,false,JSON.stringify(r));
  const medicines=r.structuredContent.medicines;
  assert.deepEqual(medicines.map(m=>[m.id,m.name,m.products]),[['semaglutide','Semaglutide (CagriSema)',[{id:'wegovy',name:'Wegovy'},{id:'glemway',name:'Glemway'}]],['cagrilintide','Cagrilintide (CagriSema)',[{id:'glemway',name:'Glemway'}]]]);
  for(const m of medicines){assert.ok(m.level_now_mg>0,m.id);assert.ok(m.highest.amount_mg>=m.level_now_mg,m.id);}
  assert.notEqual(medicines[0].level_now_mg,medicines[1].level_now_mg,'each line has its own current value');
  assert.match(r.content[0].text,/Estimated level now: Semaglutide \(CagriSema\) [\d.]+ mg, Cagrilintide \(CagriSema\) [\d.]+ mg\. Glemway: one injection; its dose is the amount of each ingredient, with a line for each ingredient\./);
  const plot=r._meta[key];assert.deepEqual(plot.jabs.filter(j=>j.parts).map(j=>[j.substance,j.product]).sort(),[['cagrilintide','Glemway'],['cagrilintide','Glemway'],['semaglutide','Glemway'],['semaglutide','Glemway']]);
  // Off: the same tool on a Wegovy account, as before.
  const off=await mcpFixture(t),offKey=await off.key();seed(off,false);
  const plain=(await off.tool(offKey.key,name)).body.result;
  assert.deepEqual(plain.structuredContent.medicines.map(m=>Object.keys(m)),[['id','name','level_now_mg','highest']]);assert.doesNotMatch(plain.content[0].text,/one injection/);
});
