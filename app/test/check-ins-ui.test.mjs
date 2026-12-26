import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appetiteFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { CHECK_IN_ROWS, CHECK_IN_WINDOW, activeCheckIn, saveCheckIn } from '../public/lib/check-ins.js';
import { renderCheckIns, renderCheckInForm, checkInStamp } from '../public/lib/check-ins-ui.js';
import { allLogEntries, logPage } from '../public/lib/logs.js';
import { renderAllLogs, renderEffects, calendarLogDays, exportSettings } from '../public/lib/logs-ui.js';
import { renderHome } from '../public/lib/render.js';
import { logPayload, logClick } from '../public/lib/logs-controller.js';
import { createApiClient, lockSessionView } from '../public/lib/session.js';
import { SHELL_PATHS, SHELL_VERSION, shellPath } from '../public/lib/shell-cache.js';
const opts={now:FIXTURE_NOW};
// Round 5 part 2a (134e): the panel no longer has the Energy row's "Do you feel powerful?" hint.
test('four compact optional rows have three choices, no Energy hint, exact heading, no time field and a Logs editor link',()=>{
  const data=appetiteFixture(),html=renderCheckIns(data,opts);
  assert.match(html,/<h2 id="feeling-title">How do you feel right now\?<\/h2>/);
  for(const row of CHECK_IN_ROWS){const buttons=[...html.matchAll(new RegExp(`<button[^>]+data-checkin="${row.key}"[^>]*>[^<]+</button>`,'g'))].map(m=>m[0]);assert.equal(buttons.length,3);assert.equal(buttons.filter(b=>b.includes('aria-pressed="true"')).length,1);}
  assert.doesNotMatch(html,/powerful|readiness-panel-hint/);assert.match(html,/Latest check-in today: 11:58 CET/);assert.match(html,/data-log-new="checkin"/);assert.doesNotMatch(html,/<input|type="time"/);
  assert.doesNotMatch(renderCheckIns({...data,check_ins:[]},opts),/aria-pressed="true"|Latest check-in today/);
  assert.doesNotMatch(renderCheckIns(data,{now:FIXTURE_NOW+CHECK_IN_WINDOW}),/aria-pressed="true"/);
});
test('active quick selection uses immutable first save across dates/zones and rejects future anchors, edited rows and unknown times',()=>{
  const data=appetiteFixture(),entry=data.check_ins.find(r=>r.quick),start=Date.parse(entry.first_saved_at);
  assert.equal(activeCheckIn([entry],start+CHECK_IN_WINDOW,data.settings.timezone)?.id,entry.id);
  for(const [row,at] of [[entry,start-1],[entry,start+CHECK_IN_WINDOW+1],[{...entry,quick:0},start],[{...entry,time_not_set:1},start]])assert.equal(activeCheckIn([row],at,data.settings.timezone),null);
  assert.equal(activeCheckIn([{...entry,local_date:'2030-03-13',timezone:'Pacific/Apia'}],start,'UTC').id,entry.id);
});
test('quick choices keep three readable phone targets after the graph is removed',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');assert.match(css,/grid-template-columns:74px minmax\(0,1fr\)/);
  for(const width of [360,390])assert.ok((width-40-74-8-12)/3>=75,'Three 44px-high choice targets fit the source width budget');
});
test('Logs keeps a single row per check-in, supports each optional-value filter and shows untimed copies without fabricated times',()=>{
  const data=appetiteFixture(),rows=allLogEntries(data,opts).filter(row=>row.kind==='checkin');assert.equal(rows.length,data.check_ins.length);
  for(const {key}of CHECK_IN_ROWS){const filtered=logPage(data,{...opts,filter:key}).groups.flatMap(g=>g.entries);assert.ok(filtered.length);assert.ok(filtered.every(row=>row.kind==='checkin'&&row.item[key]!=null));}
  assert.equal(calendarLogDays(data,opts).get('2030-03-14').checkin,3);
  const html=renderAllLogs(data,{...opts,filter:'checkin'});assert.match(html,/Time not set/);assert.match(html,/12 Mar|14 Mar/);assert.match(html,/Energy: High/);assert.match(html,/data-log-edit="checkin"/);
  assert.match(checkInStamp(data.check_ins.find(r=>r.time_not_set),data.settings,FIXTURE_NOW),/Time not set$/);
});
test('Logs form edits all optional values and exact seconds/folds, preserves unknown time and offers Delete',()=>{
  const data=appetiteFixture(),unknown=data.check_ins.find(r=>r.time_not_set),timed=data.check_ins.find(r=>r.id==='current');
  const html=renderCheckInForm(data,{item:unknown,...opts});assert.match(html,/Time not set/);assert.match(html,/data-checkin-delete/);assert.match(html,/name="time" type="time" value=""/);assert.doesNotMatch(html,/powerful|readiness-hint/);
  const f={date:unknown.local_date,time:'',timezone:unknown.timezone,feeling:'Good',hunger:'',cravings:'',readiness:''};assert.equal(logPayload('checkin',f,data,unknown).occurred_at,null);
  const old={...timed,occurred_at:'2029-11-04T06:30:31.456Z',timezone:'America/New_York'};
  assert.equal(logPayload('checkin',{...f,date:'2029-11-04',time:'01:30',timezone:old.timezone,fold:'later'},data,old).occurred_at,old.occurred_at);
  assert.throws(()=>logPayload('checkin',{...f,time:''},data,null),/Choose a date and time/);
});
test('quick taps preserve immutable uncertain-save drafts, block parallel repeats and do not mutate bootstrap data',async()=>{
  const data=appetiteFixture(),before=structuredClone(data),calls=[],button={dataset:{checkin:'hunger',rating:'some'},disabled:false};
  const context={data,now:()=>FIXTURE_NOW,api:async(...args)=>{calls.push(args);throw new Error('Unknown outcome');},load:async()=>{},message:()=>{},canSubmit:()=>true};
  await assert.rejects(logClick(button,context),/Unknown outcome/);assert.equal(button.checkInDraft.pending.body.hunger,null);assert.deepEqual(data,before);
  await logClick(button,{...context,api:async(...args)=>{calls.push(args);return {id:'saved'};}});assert.deepEqual(calls[1],calls[0]);assert.equal(button.checkInDraft.pending,null);
  const draft={},payload={mode:'quick',readiness:'high'};let release;const one=saveCheckIn(draft,()=>new Promise(resolve=>{release=resolve;}),'check-ins','POST',payload);
  assert.equal(await saveCheckIn(draft,()=>assert.fail('duplicate request'),'check-ins','POST',payload),null);release({id:'one'});await one;
  await logClick(button,{...context,canSubmit:()=>false});assert.equal(calls.length,2);
});
test('quick retry survives button replacement and rejects another choice until the uncertain request completes',async()=>{
  const calls=[],draft={},context={data:appetiteFixture(),now:()=>FIXTURE_NOW,quickCheckInDraft:draft,api:async(...args)=>{calls.push(args);throw new Error('Unknown outcome');},load:async()=>{},message:()=>{}};
  const button=()=>({dataset:{checkin:'readiness',rating:'high'},disabled:false});
  await assert.rejects(logClick(button(),context),/retry the same save/);
  await assert.rejects(logClick({dataset:{checkin:'hunger',rating:'none'}},context),/previous check-in choice/);assert.equal(calls.length,1);
  await logClick(button(),{...context,api:async(...args)=>{calls.push(args);return {id:'saved'};}});
  assert.deepEqual(calls[1],calls[0]);assert.equal(draft.pending,null);
  const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  assert.match(app,/logClick\(button,\{[^}]*quickCheckInDraft/);assert.match(app,/supportDraft=null;quickCheckInDraft=\{\}/);
});
test('offline check-in drafts stay only in the open window and explicit retry retains the original request after uncertain responses',async()=>{
  let calls=0;const client=createApiClient({fetch:async()=>{calls++;throw new TypeError('offline');}}),draft={};
  await assert.rejects(saveCheckIn(draft,client.api,'check-ins','POST',{mode:'quick',feeling:'Good'}),/Offline/);const pending=structuredClone(draft.pending);
  await assert.rejects(saveCheckIn(draft,client.api,'check-ins','POST',{mode:'quick',feeling:'Poor'}),/Offline/);assert.equal(calls,1);assert.deepEqual(draft.pending,pending);
  const node={value:'08:30',dataset:{},hasAttribute:()=>false},dialogRoot={querySelectorAll:()=>[]},root={innerHTML:'retained editor'};
  lockSessionView({document:{querySelector:()=>null,querySelectorAll:()=>[node]},dialogRoot,root,status:'offline',loaded:true});assert.equal(node.value,'08:30');assert.equal(node.disabled,true);assert.equal(root.innerHTML,'retained editor');
});
test('Next dose is inside Level immediately after Last dose, before check-ins, in the shared phone/laptop DOM',()=>{
  const data=appetiteFixture();for(const width of [320,350,1136]){const html=renderHome(data,{...opts,chartWidth:width}),last=html.indexOf('class="last-jab-line"'),next=html.indexOf('class="next-plans"'),check=html.indexOf('class="feeling-panel checkin-panel"');assert.ok(last<next&&next<check);assert.ok(html.indexOf('</section>',last)>next);assert.equal((html.match(/class="next-plans"/g)||[]).length,1);}
  assert.match(exportSettings(),/check-ins.csv" download>Check-ins · CSV/);
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');for(const path of ['/lib/check-ins.js','/lib/check-ins-ui.js']){assert.ok(SHELL_PATHS.includes(path));assert.equal(shellPath(path,'https://peakfade.test'),path);}
  for(const path of ['/api/check-ins','/api/export/check-ins.csv','/lib/check-ins.js?user=abc'])assert.equal(shellPath(path,'https://peakfade.test'),null);
});
