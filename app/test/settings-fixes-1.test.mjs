import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createApp } from '../server/worker.js';
import { hash, sessionCookie } from '../server/own-login.js';
import { database } from './d1.mjs';
import { bootApp, settle } from './amount-app.mjs';
import { choose } from './mini-dom.mjs';
import { parseHTML, descendants, matches, splitTop } from './lines-model.mjs';
import { renderMetricSettings, SOURCE_RULE_TEXT, MAIN_SOURCE_TEXT } from '../public/lib/metric-ui.js';
import { effectiveWeights, withEffectiveWeights, loadMetricWeights, mainSourceId, providerShown } from '../public/lib/daily-metrics.js';
import { loadWellness, wellnessValues } from '../public/lib/wellness.js';
import { addDays } from '../public/lib/planner.js';
import { settingsNavigation, settingsPage, SETTINGS_TABS } from '../public/lib/render.js';
import { logNavigation } from '../public/lib/logs-ui.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { switchFixture, SETTINGS_FIXES_PAGES } from '../scripts/settings-fixes-1-previews.mjs';
import { importsFixture } from '../scripts/api-imports-fixtures.mjs';
import { settingsData, intervalsStatus, INTERVALS_NOW } from '../scripts/intervals-fixtures.mjs';
import { logbookData } from '../scripts/garmin-fixtures.mjs';

// settings-fixes-1 (Daniel 60702, 29a): with the API switch off, Settings lists only the values that count and
// the main source can be saved; the six Settings tabs are all in view on a phone. Made-up data.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const NOW=Date.parse('2026-12-01T12:00:00Z'),ZONE='Europe/Copenhagen',TODAY='2026-12-01',METRICS=['weight','sleep_hours','hrv','resting_hr'];
const sha=text=>createHash('sha256').update(text).digest('hex').slice(0,16);
// The list as [measurement, [sources]].
const listed=html=>[...html.matchAll(/<section class="metric-source-group"><h3>([^<]+)<\/h3>(?:<ul[^>]*>([\s\S]*?)<\/ul>|<p class="fine">No values received\.<\/p>)/g)].map(m=>[m[1],[...(m[2]??'').matchAll(/<strong>([^<]+)<\/strong>/g)].map(x=>x[1])]);
const offered=html=>[...html.matchAll(/<option value="([^"]+)"( selected)?>/g)].map(m=>[m[1],!!m[2]]);

// --- 1. Measurements and sources with the switch off ---
test('29a: with the switch off the list has only the sources whose values count, in every combination; a key or AI connection has no line',()=>{
  const lists={
    both:[['Weight',['Garmin']],['Sleep',['Garmin','Intervals.icu']],['HRV',['Intervals.icu']],['Resting heart rate',['Garmin']]],
    garmin:[['Weight',['Garmin']],['Sleep',['Garmin']],['HRV',[]],['Resting heart rate',['Garmin']]],
    intervals:[['Weight',[]],['Sleep',['Intervals.icu']],['HRV',['Intervals.icu']],['Resting heart rate',[]]],
  };
  for(const [name,garmin,intervals] of [['both',true,true],['garmin',true,false],['intervals',false,true]]){
    const data={...switchFixture(false),garmin_enabled:garmin,intervals_enabled:intervals},html=renderMetricSettings(data);
    assert.deepEqual(listed(html),lists[name],name);assert.doesNotMatch(html,/Morning Shortcut|key:morning|80\.1|61 ms|8 h 15 min|49 bpm/,name);
    // The same rows the app shows elsewhere: every listed source has a value there, and every source with a value is listed.
    const shown=withEffectiveWeights({...data,raw_weights:undefined}),sources=metric=>new Set(metric==='weight'?shown.weights.map(w=>w.source_label):wellnessValues(data).filter(r=>r.metric===metric).map(r=>r.source_label));
    for(const [i,metric] of METRICS.entries())assert.deepEqual(new Set(lists[name][i][1]),sources(metric),`${name} ${metric}`);
    // The choice beside it already followed the switch; the two now agree.
    assert.deepEqual(offered(html).map(([id])=>id),name==='both'?['garmin','intervals']:[],name);assert.ok(html.includes(`<p>${name==='both'?MAIN_SOURCE_TEXT:SOURCE_RULE_TEXT}</p>`),name);
  }
  // Neither enabled: no section at all, as before. A key of the same name as Garmin's id is still a key.
  assert.equal(renderMetricSettings({...switchFixture(false),garmin_enabled:false,intervals_enabled:false}),'');
  const named=switchFixture(false);named.daily_metric_values=named.daily_metric_values.map(r=>r.source_id==='key:morning'?{...r,source_id:'key:garmin',source_label:'garmin'}:r);assert.ok(!listed(renderMetricSettings(named)).flatMap(([,l])=>l).includes('garmin'));
});
test('29a: with the switch on, or without the field, the section is exactly as on the live app',()=>{
  const missing={...switchFixture(true)};delete missing.api_enabled;
  for(const [data,digest] of [[switchFixture(true),'5ce8f12ef59a398f'],[switchFixture(true,{main:'key:morning'}),'12bd17e8445e5deb'],[switchFixture(true,{main:'intervals'}),'29ef8be80c7b484e'],[missing,'5ce8f12ef59a398f'],[importsFixture('settings-one'),'a01dacf4470e2e15'],
    [importsFixture('settings-two'),'9fb99442865ba479'],[importsFixture('settings-missing'),'a01dacf4470e2e15'],[settingsData(intervalsStatus('active')),'1c33a8785e4236e0'],[{...logbookData(),api_enabled:true},'83b2442b82d82a44']])
    assert.equal(sha(renderMetricSettings(data,{now:INTERVALS_NOW})),digest);
  assert.deepEqual(listed(renderMetricSettings(switchFixture(true))).map(([,l])=>l.includes('Morning Shortcut')),[true,true,true,true],'the key is listed while the switch is on');
});
test('29a: Manual values stay: own weigh-ins and Manual HRV, resting heart rate and sleep; a Manual daily weight written through the API does not count while it is off',()=>{
  const manual=(metric,value,unit,day)=>({id:'m-'+metric,source_id:'manual',source_kind:'manual',source_label:'Manual',metric,local_date:day,timezone:ZONE,observed_at:null,value,unit,hrv_type:metric==='hrv'?'RMSSD':null,created_at:1,updated_at:1});
  for(const own of [true,false])for(const on of [false,true]){
    const data={...switchFixture(on),weights:own?[{id:'w',kg:84.4,occurred_at:'2026-11-20T07:00:00Z',timezone:ZONE,source:'manual',date_only:0,notes:''}]:[]};
    data.daily_metric_values=[...data.daily_metric_values,manual('hrv',44,'ms','2026-11-20'),manual('weight',77.7,'kg','2026-11-21')];
    const html=renderMetricSettings(data),list=Object.fromEntries(listed(html));assert.ok(list.HRV.includes('Manual'));
    assert.equal(list.Weight.includes('Manual'),on||own,`${on} ${own}`);assert.equal(html.includes('77.7'),on,'the API-written weight');if(own&&!on)assert.match(html,/84\.4/);
    // Exactly as the weights the app shows have it.
    assert.equal(effectiveWeights(data).some(w=>w.kg===77.7),on);
  }
});
test('29a: the section is the owner\'s alone, in both states',()=>{
  for(const on of [false,true])for(const role of ['watch','planning'])assert.equal(renderMetricSettings({...switchFixture(on),view_context:{shared_name:'Alex',role}}),'');
  for(const on of [false,true]){const html=settingsPage(switchFixture(on),{now:INTERVALS_NOW,tab:'connections'});assert.equal(html.includes('id="api-keys"'),on,'the keys\' own section follows the switch too, so nothing there is left to mark');assert.match(html,/<h2>Measurements and sources<\/h2>/);}
});

// --- 2. Saving the main source with the switch off ---
const LABELS={garmin:'Garmin',intervals:'Intervals.icu','intervals-sdnn':'Intervals.icu','key:watch':'Watch',manual:'Manual'};
const kindOf=id=>id==='manual'?'manual':id.startsWith('key:')?'api_key':'provider';
// One weight of every source on the same three days, so the main source decides which counts.
const DAYS=[0,1,2].map(n=>addDays(TODAY,-n)),VALUES={garmin:80,intervals:81,'key:watch':82};
function seed(DB,uid,sources=['garmin','intervals','intervals-sdnn','key:watch','manual']){
  for(const [i,id] of sources.entries()){
    DB.sqlite.prepare('INSERT INTO metric_sources(user_id,id,kind,label,hrv_type,created_at) VALUES(?,?,?,?,?,?)').run(uid,id,kindOf(id),LABELS[id],id==='intervals-sdnn'?'SDNN':'RMSSD',NOW-1000+i);
    if(VALUES[id])for(const day of DAYS)DB.sqlite.prepare(`INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,hrv_type,source_label,source_kind,created_at,updated_at)
      VALUES(?,?,?,'weight',?,?,?,'kg',?,'kg',NULL,?,?,?,?)`).run(uid,id+day,id,day,ZONE,VALUES[id],VALUES[id],LABELS[id],kindOf(id),NOW,NOW);
  }
}
async function person(t,{api=false,garmin=true,intervals=true,sources}={}){
  const DB=database();t.after(()=>DB.close());
  const at=user=>createApp({authenticate:async()=>({email:`${user}@example.test`,verified:true}),now:()=>NOW,apiEnabled:api,garminEnabled:garmin,intervalsEnabled:intervals});
  const apps={owner:at('owner'),coach:at('coach')};
  const call=async(path,method='GET',body,{user='owner',headers={}}={})=>{
    const response=await apps[user].fetch(new Request('https://app.peakfade.test/api/'+path,{method,headers:{...(method==='POST'||method==='PUT'?{'Content-Type':'application/json'}:{}),...headers},body:method==='POST'||method==='PUT'?JSON.stringify(body??{}):undefined}),{DB});
    const data=await response.json().catch(()=>({}));return {status:response.status,data};
  };
  for(const user of ['owner','coach'])await call('setup','POST',{timezone:ZONE,time_format:'24',weight_unit:'kg',skip:true},{user});
  const uid=DB.sqlite.prepare("SELECT user_id FROM users WHERE email='owner@example.test'").get().user_id;seed(DB,uid,sources);
  const coach=DB.sqlite.prepare("SELECT user_id FROM users WHERE email='coach@example.test'").get().user_id,link=crypto.randomUUID();
  DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,uid,coach,'Sample person','',1,'K4P8','WXYZ',NOW);
  const save=(source_id,options)=>call('metric-preferences/main','PUT',{source_id},options).then(r=>r.status);
  const stored=()=>DB.sqlite.prepare('SELECT metric,source_id FROM metric_preferences WHERE user_id=? ORDER BY metric').all(uid).map(r=>r.source_id);
  const audits=()=>DB.sqlite.prepare("SELECT count(*) n FROM api_health_audit WHERE user_id=? AND entity_kind='metric-preferences'").get(uid).n;
  const load=async()=>{const api=async path=>(await call(path)).data;let next=await api('bootstrap');next=await loadMetricWeights(next,api);next=await loadWellness(next,api);return withEffectiveWeights(next);};
  return {DB,uid,link,call,save,stored,audits,load};
}
test('29a: with the switch off the owner can make Garmin or Intervals.icu the main source, and it counts at once; a key stays unavailable',async t=>{
  const p=await person(t);assert.deepEqual(p.stored(),[]);
  const weights=async()=>{const data=await p.load();return [mainSourceId(data),...data.weights.map(w=>w.kg)];};
  assert.deepEqual(await weights(),[null,80,80,80],'the first connected counts until one is saved');
  assert.equal(await p.save('intervals'),200);assert.deepEqual(p.stored(),Array(4).fill('intervals'));assert.deepEqual(await weights(),['intervals',81,81,81]);
  assert.equal(await p.save('garmin'),200);assert.deepEqual(p.stored(),Array(4).fill('garmin'));assert.deepEqual(await weights(),['garmin',80,80,80]);
  assert.equal(p.audits(),2);assert.equal(await p.save('garmin'),200);assert.equal(p.audits(),2,'saving the same again changes nothing');
  // Refused with the API, as before, and nothing is stored: a key, clearing, an unknown or Manual source, no source, and other shapes.
  for(const source of ['key:watch',null,'manual','key:garmin','garmin ','GARMIN','nope',undefined,1,['garmin'],{id:'garmin'}])assert.equal(await p.save(source),404,JSON.stringify(source)??'undefined');
  for(const [path,method,body] of [['metric-preferences/weight','PUT',{source_id:'garmin'}],['metric-preferences','PUT',{source_id:'garmin'}],['metric-preferences/main','POST',{source_id:'garmin'}],['metric-preferences/main','DELETE'],['metric-preferences/main','GET']])assert.ok([404,405].includes((await p.call(path,method,body)).status),`${method} ${path}`);
  assert.deepEqual(p.stored(),Array(4).fill('garmin'));assert.equal(p.audits(),2);
  // An extra field is refused by the same check as with the switch on.
  assert.equal((await p.call('metric-preferences/main','PUT',{source_id:'intervals',metric:'weight'})).status,400);assert.deepEqual(p.stored(),Array(4).fill('garmin'));
});
test('29a: a source that is not enabled or not connected cannot be saved with the switch off; the choice is not offered either',async t=>{
  for(const [options,allowed] of [[{garmin:true,intervals:false},['garmin']],[{garmin:false,intervals:true},['intervals']],[{garmin:false,intervals:false},[]],[{sources:['garmin','key:watch']},['garmin']],[{sources:['intervals','key:watch']},['intervals']],[{sources:['key:watch']},[]]]){
    const p=await person(t,options);
    for(const id of ['garmin','intervals','key:watch'])assert.equal(await p.save(id),allowed.includes(id)?200:404,`${JSON.stringify(options)} ${id}`);
    // Settings offers a choice only with two, and then only what the server accepts.
    const html=renderMetricSettings(await p.load());assert.deepEqual(offered(html),[],JSON.stringify(options));
  }
  const both=await person(t),html=renderMetricSettings(await both.load());assert.deepEqual(offered(html),[['garmin',true],['intervals',false]]);
  for(const [id] of offered(html))assert.equal(await both.save(id),200,'everything offered can be saved');
});
test('29a: with the switch on nothing changes: any connected source, a key included, and clearing',async t=>{
  const p=await person(t,{api:true});
  for(const id of ['garmin','intervals','key:watch','intervals-sdnn',null])assert.equal(await p.save(id),200,String(id));
  for(const id of ['manual','nope'])assert.equal(await p.save(id),404,id);assert.equal((await p.call('metric-preferences/weight','PUT',{source_id:'garmin'})).status,410);
  assert.deepEqual(offered(renderMetricSettings(await p.load())).map(([id])=>id),['garmin','intervals','key:watch']);
});
test('29a: a coach cannot save it, in either state and with any source, and sees the owner\'s choice in the values',async t=>{
  for(const api of [false,true]){
    const p=await person(t,{api}),headers={'X-Peakfade-Context':'coach:'+p.link};
    for(const id of ['garmin','intervals','key:watch',null])assert.equal(await p.save(id,{user:'coach',headers}),403,`${api} ${id}`);assert.deepEqual(p.stored(),[]);
    // The owner's save reaches the coach's read, whatever the switch.
    assert.equal(await p.save('intervals'),200);const view=(await p.call('bootstrap','GET',undefined,{user:'coach',headers})).data;
    assert.equal(view.api_enabled,api);assert.equal(mainSourceId(view),'intervals');assert.deepEqual(withEffectiveWeights(view).weights.map(w=>w.kg),[81,81,81]);assert.equal(renderMetricSettings(view),'');
    // A coach's own account is not a way around it: the sources there are their own.
    assert.equal(await p.save('intervals',{user:'coach'}),404);
  }
});
test('29a: a key chosen while the switch was on stays stored while it is off, without counting; saving Garmin then replaces it',async t=>{
  const p=await person(t);for(const metric of METRICS)p.DB.sqlite.prepare('INSERT INTO metric_preferences(user_id,metric,source_id,updated_at) VALUES(?,?,?,?)').run(p.uid,metric,'key:watch',NOW-5000);
  const data=await p.load();assert.deepEqual(data.weights.map(w=>w.kg),[80,80,80]);assert.deepEqual(offered(renderMetricSettings(data)),[['garmin',true],['intervals',false]]);assert.deepEqual(p.stored(),Array(4).fill('key:watch'));
  assert.equal(await p.save('intervals'),200);assert.deepEqual(p.stored(),Array(4).fill('intervals'));assert.deepEqual((await p.load()).weights.map(w=>w.kg),[81,81,81]);
});
test('29a: the same with the app\'s own sign-in, the mode that is live: the owner can, a coach cannot, signed out cannot',async t=>{
  for(const api of [false,true]){
    const p=await person(t,{api}),tokens={owner:'a'.repeat(64),coach:'c'.repeat(64)},app=createApp({now:()=>NOW,apiEnabled:api,garminEnabled:true,intervalsEnabled:true});
    for(const [user,token] of Object.entries(tokens))p.DB.sqlite.prepare("INSERT INTO login_sessions(token_hash,user_id,expires_at) SELECT ?,user_id,? FROM users WHERE email=?").run(await hash(token),NOW+86400000,`${user}@example.test`);
    const save=async(source_id,user,headers={})=>(await app.fetch(new Request('https://app.peakfade.test/api/metric-preferences/main',{method:'PUT',headers:{'Content-Type':'application/json',...(user?{Cookie:sessionCookie(tokens[user])}:{}),...headers},body:JSON.stringify({source_id})}),{DB:p.DB,AUTH_MODE:'own'})).status;
    assert.deepEqual([await save('intervals','owner'),await save('garmin','owner'),await save('key:watch','owner')],[200,200,api?200:404],String(api));
    const before=p.stored();assert.equal(await save('intervals','coach',{'X-Peakfade-Context':'coach:'+p.link}),403);assert.equal(await save('intervals'),401);assert.deepEqual(p.stored(),before);
  }
});
test('29a: the rule is the one the shown data uses, and /v1 and /mcp stay off with the switch',async t=>{
  const worker=read('../server/worker.js');assert.match(worker,/const offered=method==='PUT'&&id===MAIN_SOURCE_KEY&&providerShown\(\{garmin_enabled:garmin\.enabled===true,intervals_enabled:intervals\.enabled===true\},\{source_id:body\?\.source_id\}\);/);
  assert.equal(providerShown({garmin_enabled:true,intervals_enabled:true},{source_id:'key:garmin'}),false);
  const p=await person(t),app=createApp({apiEnabled:false,now:()=>NOW,authenticate:()=>assert.fail('no app session on the API host')});
  for(const path of ['/v1/subjects/self/metric-preferences/main','/mcp'])assert.equal((await app.fetch(new Request('https://api.peakfade.com'+path,{method:path==='/mcp'?'POST':'PUT',headers:{'Content-Type':'application/json'},body:'{"source_id":"garmin"}'}),{DB:p.DB})).status,404,path);
  assert.deepEqual(p.stored(),[]);
});
test('29a: the real app with the switch off saves the choice in Settings and shows it, for both sources',async t=>{
  const start=async({DB})=>seed(DB,DB.sqlite.prepare("SELECT user_id FROM users WHERE email='owner@example.test'").get().user_id);
  const h=await bootApp(t,{now:NOW,hash:'#settings/connections',seed:start,app:{apiEnabled:false,garminEnabled:true,intervalsEnabled:true}});await settle(60);
  const form=()=>h.$('[data-form="main-source"]'),select=()=>h.$('[name="source_id"]',form());
  assert.deepEqual(select().options.map(o=>o.value),['garmin','intervals']);assert.equal(select().value,'garmin');
  for(const id of ['intervals','garmin']){
    choose(select(),id);h.$('button',form()).click();await settle(60);
    const write=h.writes().at(-1);assert.deepEqual([write.path,write.method,write.body,write.status],['metric-preferences/main','PUT',{source_id:id},200]);
    assert.equal(h.message(),'Settings saved.');assert.equal(select().value,id,'the saved choice shows');assert.equal(h.$('button',form()).disabled,false);
    assert.deepEqual(h.DB.sqlite.prepare('SELECT DISTINCT source_id FROM metric_preferences').all().map(r=>r.source_id),[id]);
  }
  const list=h.$('#measurements').textContent;assert.match(list,/Garmin/);assert.match(list,/Intervals\.icu/);assert.doesNotMatch(list,/Watch/);
});

// --- 3. The Settings tabs on a phone ---
const css=read('../public/styles.css');
// A bounded cascade for the menu: width media, the stylesheet's own selectors matched on the rendered markup,
// specificity and source order. Not a browser; the widths of the words come from Coach's capture.
function computed(element,width,source=css){
  const found=[];let order=0;
  const weight=selector=>(selector.match(/#/g)??[]).length*100+(selector.match(/\.[a-z]|\[|:(?!is|has|not|where)/gi)??[]).length*10+(selector.match(/(?:^|[\s>+~])[a-z]/gi)??[]).length;
  const visit=text=>{
    text=text.replace(/\/\*[\s\S]*?\*\//g,'');let start=0;
    while(start<text.length){
      const from=text.indexOf('{',start);if(from<0)break;let end=from+1,depth=1;while(depth){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}
      const head=text.slice(start,from).trim(),body=text.slice(from+1,end-1);start=end;
      if(head.startsWith('@')){const ok=/^@media\(/.test(head)&&[...head.matchAll(/(min|max)-width:(\d+)px/g)].every(([,kind,px])=>kind==='min'?width>=+px:width<=+px)&&/width/.test(head);if(ok)visit(body);continue;}
      for(const selector of splitTop(head).filter(s=>/log-navigation|scroll-row|data-scroll-strip/.test(s)&&!/:focus|::/.test(s)))if(matches(element,selector))found.push({at:[weight(selector),order++],body});
    }
  };
  visit(source);found.sort((a,b)=>a.at[0]-b.at[0]||a.at[1]-b.at[1]);
  return Object.assign({},...found.map(({body})=>Object.fromEntries(splitTop(body,';').map(d=>[d.slice(0,d.indexOf(':')).trim(),d.slice(d.indexOf(':')+1).trim()]))));
}
const menu=(html=settingsNavigation('account'))=>{const root=parseHTML(html),nav=[...descendants(root)].find(el=>el.tag==='nav');return {nav,links:nav.children};};
// Widths of the six names at 14 px, from the 390 px capture (CSS px).
const WORDS={General:50,Reminders:68.5,Medicines:65.5,Connections:81,Report:45,Account:59},PAGE=20;
const ROWS=[['General','Reminders','Medicines'],['Connections','Report','Account']],TAB_NAMES=SETTINGS_TABS.map(([,label])=>label);
const RULE=/@media\(max-width:500px\)\{\n  \.settings-navigation[^\n]*\n\}\n/;
// A bounded flex model of the phone menu (34a, Daniel 60744): wrapping, centered rows, the break after the third tab
// (order and a full-width ::after, checked as text) and the clamped gap. Not a browser.
function layout(width,{font=14,source=css}={}){
  const {nav,links}=menu(),style=computed(nav,width,source);if(style['flex-wrap']!=='wrap')return null;
  const padding=splitTop(style.padding,' ').map(parseFloat),room=width-2*PAGE-padding[1]-(padding[3]??padding[1]);
  const [rowGap,column]=splitTop(style.gap,' '),[,least,em,most]=/^clamp\((\d+)px,calc\(\(100% - ([\d.]+)em\) \/ 2\),(\d+)px\)$/.exec(column);
  const gap=Math.min(+most,Math.max(+least,(room-em*font)/2)),groups=[[],[]];
  links.forEach((a,i)=>groups[computed(a,width,source).order==='2'?1:0].push(TAB_NAMES[i]));
  const lines=[];for(const group of groups){let line=[],used=0;for(const name of group){const w=WORDS[name]*font/14;if(line.length&&used+gap+w>room){lines.push(line);line=[];used=0;}used+=(line.length?gap:0)+w;line.push(name);}if(line.length)lines.push(line);}
  return {room,gap,rowGap,lines,justify:style['justify-content']};
}
const lineWidth=(line,gap,font=14)=>line.reduce((sum,name)=>sum+WORDS[name]*font/14,0)+(line.length-1)*gap;
test('29a, 34a: on phones the six tabs stand centered in two rows of three, each at its own width with even 36 px gaps, and nothing scrolls sideways',()=>{
  assert.equal(SETTINGS_TABS.length,6);assert.deepEqual(menu().links.map(a=>a.attrs.href),['#settings','#settings/reminders','#settings/medicines','#settings/connections','#report','#settings/account']);
  assert.match(css,/@media\(max-width:760px\)\{[^\n]*main\{padding:22px 20px 18px\}/);
  assert.match(css,/\.settings-navigation\.log-navigation::after\{content:'';flex-basis:100%;order:1;height:0\}\.settings-navigation\.log-navigation>:nth-child\(n\+4\)\{order:2\}/,'the break after the third tab');
  for(const width of [360,390,412,430,480,500]){
    const l=layout(width);assert.equal(l.justify,'center',String(width));assert.equal(l.gap,36,String(width));assert.deepEqual(l.lines,ROWS,String(width));
    // With 8% to spare for another system font.
    for(const row of ROWS)assert.ok(lineWidth(row,36,14*1.08)<=l.room,width+' '+row);
  }
  // Below about 325 px the gap gives way first, still three to a row.
  assert.equal(layout(340).gap,36);for(const width of [300,320]){const l=layout(width);assert.ok(l.gap>=12&&l.gap<36,width+' '+l.gap);assert.deepEqual(l.lines,ROWS,String(width));}
  // With text at 130% and 160%, a row wraps further, never sideways, and every name stays whole.
  for(const [width,font] of [[360,18.2],[390,18.2],[360,22.4],[390,22.4],[277,14]]){
    const l=layout(width,{font});assert.deepEqual(l.lines.flat(),ROWS.flat());assert.ok(l.lines.length>=2);
    for(const line of l.lines)assert.ok(lineWidth(line,l.gap,font)<=l.room,width+' '+font+' '+line);
  }
  assert.ok(layout(360,{font:22.4}).lines.length>2,'at 160% the rows wrap further');
  // Negative control: the one row before needed more than either phone has.
  const row=Object.values(WORDS).reduce((a,b)=>a+b)+5*8+2*12;for(const width of [360,390])assert.ok(row>width-2*PAGE,row+' of '+(width-2*PAGE));
  assert.equal(layout(390,{source:css.replace(RULE,'')}),null,'without the rule it is one row');
});
test('29a, 31a, 34a: the tabs keep 34 px rows (Daniel 60722), the names, the reading order and the mark of the open tab, at every phone width',()=>{
  for(const width of [320,360,390,500])for(const [tab,label] of SETTINGS_TABS){
    const {nav,links}=menu(settingsNavigation(tab)),open=links.filter(a=>a.attrs['aria-current']==='page');assert.equal(open.length,1);assert.ok(settingsNavigation(tab).includes('aria-current="page">'+label+'</a>'));
    for(const a of links){const style=computed(a,width);assert.equal(style['min-height'],'34px');assert.equal(style.display,'flex');assert.equal(style['align-items'],'center');assert.equal(style['white-space'],'nowrap');
      assert.equal(style.color,a===open[0]?'var(--accent)':'var(--muted)');assert.equal(style['text-decoration'],a===open[0]?'underline':'none');}
    // Only the second three move, after the break, so the visual order is the reading and keyboard order.
    assert.deepEqual(links.map(a=>computed(a,width).order),[undefined,undefined,undefined,'2','2','2']);
    const style=computed(nav,width);assert.equal(style['font-size'],'14px');assert.equal(splitTop(style.gap,' ')[0],'0','no gap between the two rows');assert.equal(style.display,'flex');
  }
});
test('29a, 34a: wider screens and the Logbook menu are unchanged; a coach\'s one tab stands centered like the six',()=>{
  const without=css.replace(RULE,'');assert.equal(css.length-without.length>100,true);
  for(const width of [501,600,760,761,1000,1440]){assert.deepEqual(computed(menu().nav,width),computed(menu().nav,width,without),String(width));for(const a of menu().links)assert.deepEqual(computed(a,width),computed(a,width,without),String(width));}
  for(const width of [501,760])assert.equal(computed(menu().nav,width)['flex-wrap'],'nowrap');
  const logbook=menu(logNavigation('jabs'));for(const width of [320,360,390,760,1440]){const style=computed(logbook.nav,width);assert.deepEqual(style,computed(logbook.nav,width,without));assert.equal(style.display,'flex');assert.equal(style['flex-wrap'],'nowrap');for(const a of logbook.links)assert.equal(computed(a,width).order,undefined);}
  const one=menu(settingsNavigation('medicines',[['medicines','Medicines']]));assert.equal(one.links.length,1);assert.equal(computed(one.nav,390).padding,computed(one.nav,390,without).padding);assert.equal(computed(one.nav,390)['justify-content'],'center');
  // The rule (centered rows, the break, 34 px rows) stands on one line, in its own media block, and only for the Settings menu.
  assert.equal(css.match(/\.settings-navigation/g).length,4);assert.equal(css.match(/\n  \.settings-navigation[^\n]*\n/g).length,1);
  // Wider screens and the Logbook menu keep their 44 px targets.
  for(const width of [501,760,1440])for(const a of menu().links)assert.equal(computed(a,width)['min-height'],'44px',String(width));
  for(const width of [360,390])for(const a of menu(logNavigation('jabs')).links)assert.equal(computed(a,width)['min-height'],'44px',String(width));
});

// --- Previews, shell and wording ---
test('previews: ten static review pages for the tabs and for Connections with the switch off and on',()=>{
  const dir=new URL('../../previews/settings-fixes-1/',import.meta.url);assert.deepEqual(readdirSync(dir).filter(n=>n.endsWith('.html')).sort(),SETTINGS_FIXES_PAGES.map(([name])=>name+'.html').sort());
  const page=name=>readFileSync(new URL(name+'.html',dir),'utf8');
  for(const [name,width,theme,what] of SETTINGS_FIXES_PAGES){
    const html=page(name);assert.match(html,new RegExp(`--preview-width:${width}px`));assert.match(html,new RegExp(`data-theme="${theme}"`));assert.doesNotMatch(html,/<script\b|<form\b|\shref="|\ssrc="|undefined|NaN/,name);
    for(const [,label] of SETTINGS_TABS)assert.match(html,new RegExp(`data-preview-link>${label}</span>`),`${name} ${label}`);
    const tab=['on','off'].includes(what)?'connections':what,label=SETTINGS_TABS.find(([id])=>id===tab)[1];assert.match(html,new RegExp(`aria-current="page" data-preview-link>${label}</span>`),name);
    assert.match(html,/@container preview \(max-width:500px\)\{\s*\.settings-navigation\.log-navigation\{/,name);
  }
  for(const name of ['07-connections-switch-off-390','08-connections-switch-off-390-dark','09-connections-switch-off-1440']){const html=page(name);assert.match(html,/<select name="source_id"><option value="garmin" selected>Garmin<\/option><option value="intervals">Intervals\.icu<\/option><\/select>/);assert.doesNotMatch(html,/Morning Shortcut|id="api-keys"/);assert.match(html,/Values from Garmin cannot be edited/);}
  assert.match(page('10-connections-switch-on-390'),/<strong>Morning Shortcut<\/strong>/);
});
test('shell version, docs and wording',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  assert.equal(readdirSync(new URL('../migrations/',import.meta.url)).length,42,'no migration of its own (0039 is i18n-4-3, 0040 composition-2, 0041 dose-pens-1, 0042 early-dose-1)');
  const dash=String.fromCharCode(0x2014);for(const path of ['../public/lib/metric-ui.js','../server/worker.js','../scripts/settings-fixes-1-previews.mjs','./settings-fixes-1.test.mjs'])assert.ok(!read(path).includes(dash),path);
  for(const path of ['../README.md','../DEPLOY.md'])assert.match(read(path),/settings-fixes-1/);
});
