import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/worker.js';
import { historyQuery,historyProjection } from '../server/change-history.js';
import { historyPanel,historyVisible,toggleHistory,HISTORY_FIRST_PAGE } from '../public/lib/coach-history.js';
import { readOnlyMarkup } from '../public/lib/coach-view.js';
import { apiKeysFixture } from '../scripts/api-keys-fixtures.mjs';
import { writeFixture,NOW } from './api-write-fixtures.mjs';

const URL_BASE='https://app.peakfade.com/api/coach-changes';
function client(f,email='owner@example.test'){
  const app=createApp({authenticate:async()=>({email,verified:true}),now:()=>f.now()});
  return async(path,context)=>{
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{headers:context?{'X-Peakfade-Context':context}:{}}),{DB:f.db});
    return {status:response.status,body:await response.json()};
  };
}
// Rows straight into the two retained history tables, newest first.
function audit(f,{at,kind='doses',id='dose',action='edited',before='{"notes":"A"}',after='{"notes":"B"}',visibility='shared',expire=null}){
  f.db.sqlite.prepare(`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility,deleted_values_expire_at)
    VALUES('owner',?,?,'owner','api_key','Example',?,?,?,?,?,?,?,?)`).run(crypto.randomUUID(),crypto.randomUUID(),at,action,kind,id,before,after,visibility,expire);
}
function coachEvent(f,link,at){
  f.db.sqlite.prepare(`INSERT INTO coach_change_events(user_id,id,request_id,actor_id,actor_kind,actor_email,actor_label,actor_ref,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,request_digest)
    VALUES('owner',?,?,'coach','coach','coach@example.test','PRIVATE_LABEL','WXYZ',?,?,'edited','site','site','{"name":"Old site"}','{"name":"New site"}','')`).run(crypto.randomUUID(),crypto.randomUUID(),link,at);
}
function measurements(f){
  f.db.sqlite.exec(`INSERT INTO metric_sources(user_id,id,kind,label,created_at) VALUES('owner','src','api_key','Example',${NOW});
    INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,hrv_type,scale_max,source_label,source_kind,created_at,updated_at)
      VALUES('owner','score-row','src','sleep_score','2026-11-15','Europe/Copenhagen',81,'score',81,'score',NULL,100,'Example','api_key',${NOW},${NOW}),
      ('owner','hrv-row','src','hrv','2026-11-15','Europe/Copenhagen',42,'ms',42,'ms','SDNN',NULL,'Example','api_key',${NOW},${NOW});`);
}
// 110 shared dose edits, 12 coach edits and owner-only measurement events,
// five of them hidden by the panel's rule (one per hiding path). Ties in
// occurred_at exercise the (time,id) cursor. metric-values rows never show.
function history(f,link){
  measurements(f);
  const owner=[
    {kind:'metrics',id:'score-row',before:'{"value":80}',after:'{"value":81}'},
    {kind:'metrics',id:'gone-score',action:'created',before:null,after:'{"metric":"sleep_score","value":70}'},
    {kind:'metrics',id:'gone-score',action:'deleted',before:'{"metric":"sleep_score","value":70}',after:null,expire:NOW+86400000},
    {kind:'imports',id:'import-1',action:'imported',before:null,after:'{"counts":{},"days":1,"metrics":["sleep_score"]}'},
    {kind:'metric-preferences',id:'sleep_score',before:'{"source_id":"src"}',after:'{"source_id":"manual"}'},
  ].map(row=>({...row,visibility:'owner',hidden:true}));
  const shownOwner=[
    {kind:'metrics',id:'hrv-row',before:'{"value":40}',after:'{"value":42}'},
    {kind:'imports',id:'import-2',action:'imported',before:null,after:'{"counts":{},"days":1,"metrics":["sleep_score","hrv"]}'},
    {kind:'metric-preferences',id:'weight',before:'{"source_id":"src"}',after:'{"source_id":"manual"}'},
    {kind:'metrics',id:'old-score',action:'deleted',before:'{"metric":"sleep_score"}',after:null,expire:NOW-1},
  ].map(row=>({...row,visibility:'owner'}));
  const rows=Array.from({length:110},()=>({})).concat(Array.from({length:12},()=>({coach:true})));
  // Hidden rows sit on the first, second and third page.
  [3,17,61,88,120].forEach((at,i)=>rows.splice(at,0,owner[i]));
  [9,70,101,126].forEach((at,i)=>rows.splice(at,0,shownOwner[i]));
  rows.forEach((row,i)=>{
    const at=NOW-Math.floor(i/3)*1000;
    if(row.coach)coachEvent(f,link,at);else audit(f,{...row,at});
  });
  for(let i=0;i<30;i++)audit(f,{at:NOW-i*500,kind:'metric-values',id:'v'+i,visibility:'owner'});
  return {ownerRaw:rows.length,ownerVisible:rows.length-5,coachRaw:122};
}
// The parts of the DOM toggleHistory uses, rebuilt from each render.
function screen(data){
  let html='',rows=[],button=null;
  const panel={querySelectorAll:s=>s==='[data-history-rest]'?rows:[]};
  const view={root:{querySelector:s=>s==='#change-history'&&html?panel:s==='[data-history-more]'?button:null},
    draw(){
      html=historyPanel(data);
      rows=[...html.matchAll(/<article class="change-event"( data-history-rest( hidden)?)?/g)].filter(m=>m[1]).map(m=>({hidden:!!m[2]}));
      const match=/<button type="button" class="disclosure-toggle" data-history-more="([^"]*)" aria-controls="([^"]+)" aria-expanded="(true|false)">([^<]*)<\/button>/.exec(html);
      button=match&&{dataset:{historyMore:match[1]},attributes:{'aria-controls':match[2],'aria-expanded':match[3]},textContent:match[4],disabled:false,focused:0,scrolled:0,
        getAttribute(name){return this.attributes[name];},setAttribute(name,value){this.attributes[name]=value;},focus(options){assert.deepEqual(options,{preventScroll:true});this.focused++;},scrollIntoView(){this.scrolled++;}};
    },
    get html(){return html;},get rows(){return rows;},get button(){return button;},
    // Events a person sees now: first-page events plus unhidden older ones.
    visible(){return (html.match(/<article class="change-event"/g)??[]).length-rows.filter(r=>r.hidden).length;},
  };
  view.draw();return view;
}
const shownLabel=view=>[view.button?.attributes['aria-expanded'],view.button?.textContent];

test('History disclosure: N is the server total, and Show all reveals exactly N for the owner across several pages',async t=>{
  const f=writeFixture(t),link=f.link(),call=client(f),{ownerRaw,ownerVisible}=history(f,link);
  const first=await call('coach-changes');assert.equal(first.status,200);
  assert.equal(first.body.total,ownerVisible);assert.equal(first.body.events.length,50);assert.ok(first.body.next_cursor);
  const data=apiKeysFixture('history');data.change_history=first.body;
  const view=screen(data),folded=first.body.events.filter(historyVisible).length;
  assert.ok(folded<50,'a hidden event sits on the first page');
  assert.deepEqual(shownLabel(view),['false',`Show all ${ownerVisible}`]);assert.equal(view.visible(),folded);
  const requests=[];const api=async path=>{requests.push(path);const r=await call(path);assert.equal(r.status,200);assert.equal(Object.hasOwn(r.body,'total'),false,'later pages carry no total');return r.body;};
  let draws=0;const options={data,api,current:()=>true,accept:()=>true,draw:()=>{draws++;view.draw();}};
  await toggleHistory(view.root,view.button,options);
  // One request per further 50 raw events, in cursor order, then one redraw.
  assert.equal(requests.length,Math.ceil((ownerRaw-50)/50));assert.equal(requests.length,2);assert.equal(draws,1);
  assert.ok(requests.every(path=>/^coach-changes\?before=\d+%3A[0-9a-f-]{36}$/.test(path)));
  assert.equal(data.change_history.next_cursor,null);assert.equal(data.change_history.events.length,ownerRaw);
  assert.equal(new Set(data.change_history.events.map(e=>e.id)).size,ownerRaw);
  assert.equal(view.visible(),ownerVisible);assert.equal(data.change_history.events.filter(historyVisible).length,ownerVisible);
  assert.deepEqual(shownLabel(view),['true','Show fewer']);assert.equal(view.button.focused,1);assert.equal(view.button.scrolled,1);
  assert.doesNotMatch(view.html,/sleep.?score|Show more/i);
  // Folding back and opening again happen in place, without requests.
  const button=view.button;
  await toggleHistory(view.root,button,options);
  assert.deepEqual([button.attributes['aria-expanded'],button.textContent],['false',`Show all ${ownerVisible}`]);
  assert.equal(view.visible(),folded);assert.equal(data.change_history.expanded,false);assert.equal(button.focused,2);
  await toggleHistory(view.root,button,options);assert.equal(view.visible(),ownerVisible);assert.equal(button.textContent,'Show fewer');
  await toggleHistory(view.root,button,options);assert.equal(requests.length,2);assert.equal(draws,1);
  // A redraw keeps the folded state and the same N.
  view.draw();assert.deepEqual(shownLabel(view),['false',`Show all ${ownerVisible}`]);assert.equal(view.visible(),folded);
});
test('History disclosure: a coach sees the shared count, keeps the subject-revision check and reads the same pages',async t=>{
  const f=writeFixture(t),link=f.link(),call=client(f,'coach@example.test'),{coachRaw}=history(f,link),context='coach:'+link;
  const first=await call('coach-changes',context);assert.equal(first.status,200);
  assert.equal(first.body.total,coachRaw);assert.equal(first.body.view_context.id,context);assert.doesNotMatch(JSON.stringify(first.body),/@example\.test|PRIVATE_LABEL/);
  const data=apiKeysFixture('history');data.view_context=first.body.view_context;data.change_history=first.body;
  let view=screen(data);
  assert.deepEqual(shownLabel(view),['false',`Show all ${coachRaw}`]);
  assert.match(readOnlyMarkup(view.html),new RegExp(`data-history-more="${coachRaw}"[^>]*>Show all ${coachRaw}<`),'the read-only allowlist keeps the control');
  let unavailable=0;const accept=page=>{if(page.view_context.subject_revision!==data.view_context.subject_revision){unavailable++;return false;}return true;};
  const requests=[];const api=async path=>{requests.push(path);return (await call(path,context)).body;};
  await toggleHistory(view.root,view.button,{data,api,current:()=>true,accept,draw:view.draw});
  assert.equal(requests.length,Math.ceil((coachRaw-50)/50));assert.equal(unavailable,0);
  assert.equal(view.visible(),coachRaw);assert.deepEqual(shownLabel(view),['true','Show fewer']);
  // A changed subject revision stops at the first page that reports it.
  const again=apiKeysFixture('history');again.view_context=first.body.view_context;again.change_history=first.body;view=screen(again);
  f.db.sqlite.exec("INSERT INTO coach_subject_versions(user_id,revision) VALUES('owner',1) ON CONFLICT(user_id) DO UPDATE SET revision=revision+1");
  const stale=[];let draws=0;
  await toggleHistory(view.root,view.button,{data:again,api:async path=>{stale.push(path);return (await call(path,context)).body;},current:()=>true,
    accept:page=>{if(page.view_context.subject_revision!==again.view_context.subject_revision){unavailable++;return false;}return true;},draw:()=>draws++});
  assert.equal(stale.length,1);assert.equal(unavailable,1);assert.equal(draws,0);assert.equal(again.change_history,first.body);assert.equal(again.change_history.expanded,undefined);
});
test('495a: the first page is the 10 newest changes for the owner and a coach; N is still the server total, older pages load 50, and Show all reaches the end',async t=>{
  assert.equal(HISTORY_FIRST_PAGE,'coach-changes?limit=10');
  const f=writeFixture(t),link=f.link(),{ownerRaw,ownerVisible,coachRaw}=history(f,link),context='coach:'+link;
  for(const [call,path,raw,visible,hidden] of [[client(f),undefined,ownerRaw,ownerVisible,1],[client(f,'coach@example.test'),context,coachRaw,coachRaw,0]]){
    const first=await call(HISTORY_FIRST_PAGE,path),all=await call('coach-changes',path);assert.equal(first.status,200);
    // The same total as before, and the same newest changes: the first 10 of the earlier 50.
    assert.equal(first.body.total,visible);assert.equal(all.body.total,visible);assert.equal(all.body.events.length,50);
    assert.equal(first.body.events.length,10);assert.deepEqual(first.body.events,all.body.events.slice(0,10));assert.ok(first.body.next_cursor);
    const data=apiKeysFixture('history');data.change_history=first.body;if(path)data.view_context=first.body.view_context;
    const view=screen(data);
    // A hidden event on the first page leaves 9 visible: no refill, one control.
    assert.equal(view.visible(),10-hidden);assert.deepEqual(shownLabel(view),['false',`Show all ${visible}`]);
    const sizes=[],requests=[],api=async next=>{requests.push(next);const r=await call(next,path);assert.equal(r.status,200);sizes.push(r.body.events.length);return r.body;};
    const options={data,api,current:()=>true,accept:()=>true,draw:view.draw};
    await toggleHistory(view.root,view.button,options);
    assert.ok(requests.every(next=>/^coach-changes\?before=\d+%3A[0-9a-f-]{36}$/.test(next)),'older pages carry no limit');
    assert.deepEqual(sizes,[50,50,raw-110]);
    assert.equal(data.change_history.next_cursor,null);assert.equal(new Set(data.change_history.events.map(event=>event.id)).size,raw);
    assert.equal(view.visible(),visible);assert.deepEqual(shownLabel(view),['true','Show fewer']);
    // Show fewer returns to the first page in place, and Show all opens it again.
    const button=view.button;await toggleHistory(view.root,button,options);
    assert.equal(view.visible(),10-hidden);assert.equal(button.textContent,`Show all ${visible}`);
    view.draw();assert.equal(view.visible(),10-hidden);assert.deepEqual(shownLabel(view),['false',`Show all ${visible}`]);
    await toggleHistory(view.root,view.button,options);assert.equal(view.visible(),visible);assert.equal(requests.length,3);
  }
});
test('495a: 10 changes need no control, 11 need one more request; a first page of hidden changes shows the control and asks for nothing by itself',async t=>{
  const f=writeFixture(t),call=client(f),own=apiKeysFixture('history');f.link();
  for(let i=0;i<10;i++)audit(f,{at:NOW-i});
  own.change_history=(await call(HISTORY_FIRST_PAGE)).body;
  assert.deepEqual([own.change_history.total,own.change_history.next_cursor],[10,null]);assert.equal((historyPanel(own).match(/<article class="change-event">/g)??[]).length,10);assert.doesNotMatch(historyPanel(own),/<button/);
  audit(f,{at:NOW-10});
  own.change_history=(await call(HISTORY_FIRST_PAGE)).body;const view=screen(own);assert.equal(view.visible(),10);assert.deepEqual(shownLabel(view),['false','Show all 11']);
  let requests=0;const api=async path=>{requests++;return (await call(path)).body;};
  await toggleHistory(view.root,view.button,{data:own,api,current:()=>true,accept:()=>true,draw:view.draw});
  assert.equal(requests,1);assert.equal(view.visible(),11);assert.deepEqual(shownLabel(view),['true','Show fewer']);
  // Ten newer changes about a measurement this app does not show.
  for(let i=0;i<10;i++)audit(f,{at:NOW+1000+i,kind:'metric-preferences',id:'sleep_score',visibility:'owner'});
  const hidden=apiKeysFixture('history');hidden.change_history=(await call(HISTORY_FIRST_PAGE)).body;const folded=screen(hidden);
  assert.equal(hidden.change_history.events.length,10);assert.equal(folded.visible(),0);assert.deepEqual(shownLabel(folded),['false','Show all 11']);assert.doesNotMatch(folded.html,/No changes recorded yet/);
  await toggleHistory(folded.root,folded.button,{data:hidden,api,current:()=>true,accept:()=>true,draw:folded.draw});
  assert.equal(folded.visible(),11);assert.equal(requests,2);
});
test('History disclosure: empty and one-page histories show no control; 51 events need one more request',async t=>{
  const f=writeFixture(t),link=f.link(),owner=client(f),coach=client(f,'coach@example.test'),context='coach:'+link;
  const empty=await owner('coach-changes');assert.deepEqual(empty.body,{events:[],next_cursor:null,total:0});
  const own=apiKeysFixture('history');own.change_history=empty.body;assert.equal(historyPanel(own),'');
  const shared=await coach('coach-changes',context);assert.equal(shared.body.total,0);
  const viewed=apiKeysFixture('history');viewed.view_context=shared.body.view_context;viewed.change_history=shared.body;
  assert.match(historyPanel(viewed),/<p>No changes recorded yet\.<\/p><\/section>$/);assert.doesNotMatch(historyPanel(viewed),/data-history-more|Show all|Show more/);
  for(let i=0;i<3;i++)audit(f,{at:NOW-i});
  const few=await owner('coach-changes');assert.equal(few.body.total,3);assert.equal(few.body.next_cursor,null);
  own.change_history=few.body;assert.equal((historyPanel(own).match(/<article class="change-event">/g)??[]).length,3);assert.doesNotMatch(historyPanel(own),/<button/);
  for(let i=3;i<50;i++)audit(f,{at:NOW-i});
  const full=await owner('coach-changes');assert.equal(full.body.total,50);assert.equal(full.body.next_cursor,null);
  own.change_history=full.body;assert.doesNotMatch(historyPanel(own),/<button/);
  audit(f,{at:NOW-50});
  const over=await owner('coach-changes');assert.equal(over.body.total,51);assert.ok(over.body.next_cursor);
  own.change_history=over.body;const view=screen(own);assert.deepEqual(shownLabel(view),['false','Show all 51']);
  let requests=0;await toggleHistory(view.root,view.button,{data:own,api:async path=>{requests++;return (await owner(path)).body;},current:()=>true,accept:()=>true,draw:view.draw});
  assert.equal(requests,1);assert.equal(view.visible(),51);assert.deepEqual(shownLabel(view),['true','Show fewer']);
});
test('History disclosure: existing replies, cursors and receipts are unchanged; only a first page adds the optional total',async t=>{
  const f=writeFixture(t),link=f.link(),call=client(f);history(f,link);
  const scope={subject:'?',args:['owner']},read=async url=>{const q=historyQuery(f.db,scope,new URL(url),f.now());return {count:q.count,body:historyProjection((await q.statement.all()).results,q.limit)};};
  const first=await call('coach-changes'),{total,...rest}=first.body,expected=await read(URL_BASE);
  assert.ok(expected.count);assert.equal(typeof total,'number');assert.deepEqual(rest,expected.body);assert.deepEqual(Object.keys(first.body),['events','next_cursor','total']);
  const page=await call('coach-changes?before='+encodeURIComponent(first.body.next_cursor)),older=await read(URL_BASE+'?before='+encodeURIComponent(first.body.next_cursor));
  assert.equal(older.count,undefined);assert.deepEqual(page.body,older.body);
  const receipt=first.body.events[0].request_id,one=await call('coach-changes?request_id='+receipt);
  assert.deepEqual(Object.keys(one.body),['events','next_cursor']);assert.equal(one.body.events.length,1);
  const limited=await call('coach-changes?limit=5');assert.equal(limited.body.events.length,5);assert.equal(limited.body.total,total);
  for(const query of ['limit=0','limit=51','before=bad','total=1','count=1'])assert.equal((await call('coach-changes?'+query)).status,400,query);
  // Without a total (an older server), Show all still loads everything, then counts it.
  const data=apiKeysFixture('history');data.change_history={events:first.body.events,next_cursor:first.body.next_cursor};
  const view=screen(data);assert.deepEqual(shownLabel(view),['false','Show all']);
  await toggleHistory(view.root,view.button,{data,api:async path=>(await call(path)).body,current:()=>true,accept:()=>true,draw:view.draw});
  assert.equal(view.visible(),total);view.draw();assert.equal(view.button.textContent,'Show fewer');
  await toggleHistory(view.root,view.button,{data,api:()=>assert.fail('no request'),current:()=>true,accept:()=>true,draw:view.draw});
  assert.equal(view.button.textContent,'Show all '+total);
});
test('History disclosure: the SQL total applies the panel rule exactly, for owner and coach scopes',async t=>{
  const f=writeFixture(t),link=f.link();measurements(f);
  const metric=['"weight"','"sleep_score"','""','0','1','0.0','2.5','-0','true','false','null','{}','[]','"WEIGHT"',String.raw`"weight"`,String.raw`"sleep_score"`];
  // Both tables reject invalid JSON on insert, so every stored document parses.
  const documents=[...metric.map(v=>`{"metric":${v}}`),'{"value":1}','[{"metric":"sleep_score"}]','"sleep_score"','5','null'];
  let at=NOW;const add=row=>audit(f,{at:at--,...row});
  for(const doc of documents){add({before:doc,after:'{}'});add({before:null,after:doc});add({kind:'weights',id:'weight',before:doc,after:null});}
  // A non-array, non-null metrics value makes the panel itself throw, so it has no count to match.
  for(const list of ['[]','["x"]','["weight"]','[1]','[null]','["sleep_score","hrv"]','null'])add({kind:'imports',id:'i',action:'imported',before:null,after:`{"days":1,"metrics":${list}}`});
  add({kind:'imports',id:'i',action:'imported',before:null,after:'{"days":1}'});
  for(const id of ['weight','sleep_score','','HRV','hrv'])add({kind:'metric-preferences',id});
  for(const id of ['score-row','hrv-row','missing-row'])add({kind:'metrics',id,before:'{}',after:'{}'});
  for(const scope of [{subject:'?',args:['owner']},{subject:'(SELECT owner_id FROM coach_links WHERE id=?)',args:[link]}]){
    const total=(await historyQuery(f.db,scope,new URL(URL_BASE),NOW).count.all()).results[0].total;
    let rows=[],cursor=null;
    do{const q=historyQuery(f.db,scope,new URL(URL_BASE+(cursor?'?before='+encodeURIComponent(cursor):'')),NOW),page=historyProjection((await q.statement.all()).results,q.limit);rows=rows.concat(page.events);cursor=page.next_cursor;}while(cursor);
    const shown=rows.filter(historyVisible).length;
    assert.equal(total,shown,scope.subject);assert.ok(shown>0&&shown<rows.length,'the matrix has hidden and visible events');
  }
});
test('History disclosure: a failed page re-enables the control and Show all resumes from the next cursor; a stalled cursor stops',async()=>{
  const event=(i,extra={})=>({id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,occurred_at:NOW-i*1000,entity_kind:'doses',entity_id:'dose',action:'edited',actor_kind:'api_key',attribution:'via Example',purged:0,before_json:'{"notes":"A"}',after_json:'{"notes":"B"}',...extra});
  const all=Array.from({length:130},(_,i)=>event(i)),cursorOf=e=>`${e.occurred_at}:${e.id}`;
  const pageAfter=cursor=>{const start=all.findIndex(e=>cursorOf(e)===cursor)+1,events=all.slice(start,start+50);return {events,next_cursor:start+50<all.length?cursorOf(events.at(-1)):null};};
  const data=apiKeysFixture('history');data.change_history={events:all.slice(0,50),next_cursor:cursorOf(all[49]),total:130};
  const view=screen(data),button=view.button,seen=[];let fail=true;
  const api=async path=>{const cursor=decodeURIComponent(path.split('before=')[1]);seen.push(cursor);if(seen.length===2&&fail){fail=false;throw new Error('Network down');}return pageAfter(cursor);};
  await assert.rejects(toggleHistory(view.root,button,{data,api,current:()=>true,accept:()=>true,draw:view.draw}),/Network down/);
  assert.equal(button.disabled,false);assert.equal(data.change_history.events.length,100);assert.equal(data.change_history.first_page,50);
  assert.equal(data.change_history.next_cursor,cursorOf(all[99]));assert.equal(data.change_history.expanded,undefined);
  // A redraw meanwhile still shows the first page folded, with the same N.
  view.draw();assert.equal(view.visible(),50);assert.deepEqual(shownLabel(view),['false','Show all 130']);
  await toggleHistory(view.root,view.button,{data,api,current:()=>true,accept:()=>true,draw:view.draw});
  assert.deepEqual(seen,[cursorOf(all[49]),cursorOf(all[99]),cursorOf(all[99])]);assert.equal(view.visible(),130);
  // A page whose cursor does not move back in time ends the loop with an error.
  const stuck=apiKeysFixture('history');stuck.change_history={events:all.slice(0,50),next_cursor:cursorOf(all[49]),total:130};
  const again=screen(stuck);let calls=0;
  await assert.rejects(toggleHistory(again.root,again.button,{data:stuck,api:async()=>{calls++;return {events:all.slice(50,100),next_cursor:cursorOf(all[10])};},current:()=>true,accept:()=>true,draw:again.draw}),/Change history could not be loaded/);
  assert.equal(calls,1);assert.equal(again.button.disabled,false);
  // A view that changed during a request stops without drawing.
  const left=apiKeysFixture('history');left.change_history={events:all.slice(0,50),next_cursor:cursorOf(all[49]),total:130};
  const gone=screen(left);let draws=0;
  await toggleHistory(gone.root,gone.button,{data:left,api:async path=>pageAfter(decodeURIComponent(path.split('before=')[1])),current:()=>false,accept:()=>true,draw:()=>draws++});
  assert.equal(draws,0);assert.equal(left.change_history.expanded,undefined);
});
