import test from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, measureFirstDraw, respond, meta, A, settle } from './load-harness.mjs';
import { renderReminders } from '../public/lib/reminders-ui.js';
// 103a: the first screen needs bootstrap (and any weight/wellness pages); the
// other own-view reads start together and fill in their sections afterwards.
const APP=new URL('../public/app.js',import.meta.url);
const BACKGROUND=['access-grants','coaches','coach-inbox','following','reminders','account-email','coach-changes?limit=10'];
const SECTIONS=['reminders','coaching','api-keys','account'];
const people=[{...meta(),id:A.slice(6),can_plan:0}];
const loading=html=>/aria-busy="true"/.test(html);
const marked=(path,context,options)=>path==='account-email'?{...respond(path,context,options),email:'stale@example.test'}:respond(path,context,options);
const sorted=values=>[...values].sort();

test('returning to an old Settings Connections tab replaces Coming soon with the fresh bootstrap state',async()=>{
  const options={self:{intervals_enabled:true,intervals:{state:'none',configured:true,coming_soon:true}}};
  const h=await bootApp(APP,{hash:'#settings/connections',options});await h.finish();
  assert.match(h.section('intervals'),/Coming soon/);
  h.visible(false);options.self.intervals.coming_soon=false;h.run('const returnedAt=loadedAt+1800000;Date.now=()=>returnedAt');
  h.visible(true);h.visible(true);assert.deepEqual(h.pendingPaths(),['bootstrap']);await h.finish();
  assert.doesNotMatch(h.section('intervals'),/Coming soon/);assert.match(h.section('intervals'),/Connect Intervals\.icu/);
  assert.equal(h.location.hash,'#settings/connections');assert.equal(h.location.reloaded,undefined);
});

test('Overview visibility starts one full refresh and absorbs the existing due-card read',async()=>{
  const h=await bootApp(APP,{hash:'#home'});await h.finish();const before=h.draws();
  h.visible(false);h.run('const returnedAt=loadedAt+1800000;Date.now=()=>returnedAt');h.visible(true);h.visible(true);
  assert.deepEqual(h.pendingPaths(),['bootstrap']);await h.finish();h.visible(true);await settle();
  assert.deepEqual(h.pendingPaths(),[]);assert.equal(h.draws(),before+1);
  assert.equal(h.issued.filter(e=>e.path==='bootstrap').length,2);
});

test('103a: the first screen is drawn after bootstrap alone and its sections fill in from one parallel round trip',async()=>{
  const h=await bootApp(APP,{hash:'#settings',options:{following:people}});
  assert.deepEqual(h.pendingPaths(),['bootstrap']);assert.equal(h.shown(),false);
  await h.wave();
  assert.equal(h.shown(),true,'drawn after one round trip');assert.equal(h.draws(),1);
  for(const id of SECTIONS)assert.ok(loading(h.section(id)),id+' shows its loading state');
  assert.match(h.section('account'),/Signed in as alex@example\.test/);assert.match(h.section('account'),/data-sign-out/);
  // Every other read was requested together, right after bootstrap answered.
  assert.deepEqual(sorted(h.pendingPaths()),sorted(BACKGROUND));assert.ok(h.pending.every(entry=>entry.wave===1));
  await h.wave();
  assert.equal(h.pending.length,0);assert.equal(h.draws(),1,'the sections filled in without a redraw');
  for(const id of SECTIONS)assert.equal(loading(h.section(id)),false,id);
  assert.match(h.section('reminders'),/How you're notified/);assert.match(h.section('api-keys'),/data-key-action="create"/);
  assert.match(h.section('account'),/Send confirmation code/);assert.match(h.section('coaching'),/id="coach-settings"/);
  assert.match(h.root.innerHTML,/<section class="mode-bar"/,'the people picker arrives with the Coaching read');
  // Once loaded, the page is exactly what a full draw of the same data writes.
  const filled=h.root.innerHTML;h.run('draw()');assert.equal(h.root.innerHTML,filled);
});

test('103a: round trips before the first draw, counted with a fake API, and the reads that start together',async()=>{
  const result=await measureFirstDraw(APP);
  // The baseline load needed 6, 8, 2 and 4 round trips (same harness and scenarios).
  assert.deepEqual(Object.fromEntries(Object.entries(result).map(([name,value])=>[name,value.roundTrips])),
    {own:1,'own with weight and wellness pages':2,coach:1,'coach with weight and wellness pages':2});
  assert.deepEqual(result.own.waves,[['bootstrap']]);
  assert.deepEqual(sorted(result['own with weight and wellness pages'].waves[1]),sorted([...BACKGROUND,'measurements?cursor=w1','measurements?wellness_cursor=v1']));
  assert.deepEqual(result.coach.waves,[['bootstrap','coach-changes?limit=10']]);
  assert.deepEqual(result['coach with weight and wellness pages'].waves,[['bootstrap','coach-changes?limit=10'],['measurements?cursor=w1','measurements?wellness_cursor=v1']]);
});

test('103a: a late section fills in without redrawing the page, a form being edited or an open dialog',async()=>{
  const h=await bootApp(APP,{hash:'#settings'});await h.wave();
  // Before the other reads answer, the person starts editing Time & display and opens a dialog.
  h.root._html=h.root._html.replace('<form data-form="settings">','<form data-form="settings" data-typed="unsaved">');
  const field={within:'settings-form'};h.document.activeElement=field;
  h.dialogRoot.innerHTML='<dialog id="jab-dialog" open><form id="jab-form"><input name="dose" value="0,5"></form></dialog>';h.dialogRoot.open={open:true,close(){this.open=false;}};
  const dialog=h.dialogRoot.innerHTML,above=h.root.innerHTML.slice(0,h.root.innerHTML.indexOf(' id="reminders"'));
  await h.wave();
  assert.equal(h.draws(),1);assert.match(h.root.innerHTML,/data-typed="unsaved"/);assert.equal(h.document.activeElement,field);
  assert.equal(h.dialogRoot.innerHTML,dialog);assert.equal(h.dialogRoot.open.open,true);
  assert.ok(h.root.innerHTML.startsWith(above),'everything above the first filled section is untouched');
  for(const id of SECTIONS)assert.equal(loading(h.section(id)),false,id);
});

test('103a: a focused section is held and fills in once focus leaves it',async()=>{
  const h=await bootApp(APP,{hash:'#settings'});await h.wave();
  h.document.activeElement={within:'#account'};// Sign out in the loading Account section
  await h.wave();
  assert.ok(loading(h.section('account')),'the focused section is not replaced');assert.equal(loading(h.section('reminders')),false);
  h.document.activeElement=h.document.body;h.root.dispatch('focusout');await h.tick(0);
  assert.equal(loading(h.section('account')),false);assert.match(h.section('account'),/Send confirmation code/);assert.equal(h.draws(),1);
});

test('103a: a load after a save keeps loaded sections on screen, replaces only changed ones and never one being edited',async()=>{
  const h=await bootApp(APP,{hash:'#settings',options:{following:people}});await h.finish();
  const loaded=h.root.innerHTML,draws=h.draws();
  let reload=h.run('load()');await h.wave();
  assert.equal(h.draws(),draws+1);assert.equal(h.root.innerHTML,loaded,'no loading state flashes while the reload reads');
  // Patches counted from here are section fills (draw() itself inserts the mode bar).
  const patches=h.root.patches;await h.wave();await reload;
  assert.equal(h.root.patches,patches,'unchanged sections are not replaced');assert.equal(h.root.innerHTML,loaded);
  // The next reload brings a changed Account state; the person is typing in that section.
  const pendingChange=(path,context,options)=>path==='account-email'?{...respond(path,context,options),pending:[{purpose:'change',email:'new@example.test'}]}:respond(path,context,options);
  reload=h.run('load()');await h.wave();
  const account=h.root.querySelector('#account');h.root.dispatch('input',{target:{closest:selector=>selector==='form'?{}:account}});
  await h.wave(()=>true,pendingChange);await reload;
  assert.doesNotMatch(h.section('account'),/new@example\.test/,'an edited section is not replaced under the person');
  h.root.dispatch('focusout');await h.tick(0);assert.doesNotMatch(h.section('account'),/new@example\.test/,'still held while edited');
  // Without an edit, the changed section is replaced in place and nothing else is redrawn.
  const before=h.draws();reload=h.run('load()');await h.wave();await h.wave(()=>true,pendingChange);await reload;
  assert.match(h.section('account'),/Code sent to new@example\.test/);assert.equal(h.draws(),before+1);
});

test('103a: a failing background read shows that section\'s existing error state; the rest of the page is unaffected',async()=>{
  const failing=(path,context,options)=>path==='reminders'?{status:500,body:{error:'Reminders are unavailable.'}}:path==='coaches'?{status:503,body:{error:'Coaches are unavailable.'}}:respond(path,context,options);
  const h=await bootApp(APP,{hash:'#settings',answer:failing});await h.wave();await h.wave();
  assert.equal(h.section('reminders'),renderReminders({reminders:{error:'Reminders are unavailable.'}}));
  assert.match(h.section('coaching'),/Coaches are unavailable\./);assert.match(h.section('coaching'),/Reload invitations/);
  assert.equal(loading(h.section('api-keys')),false);assert.match(h.section('account'),/Send confirmation code/);
  assert.equal(h.draws(),1);assert.equal(h.run('session.status'),'ready');assert.doesNotMatch(h.root.innerHTML,/Could not load data/);
});

test('103a: reads of a superseded load, reads raced by a write and reads after the view was cleared are never shown',async()=>{
  // Superseded: a newer load starts while the first load's sections are still reading.
  let h=await bootApp(APP,{hash:'#settings'});await h.wave();
  const first=[...h.pending];const newer=h.run('load()');await settle();
  await h.wave(entry=>first.includes(entry),marked);
  assert.ok(!h.root.log.some(html=>html.includes('stale@example.test')));assert.ok(loading(h.section('account')));
  assert.deepEqual(h.pendingPaths(),['bootstrap'],'the superseded load stops reading; only the newer load waits');
  await h.finish();await newer;assert.match(h.section('account'),/Signed in as alex@example\.test/);assert.equal(loading(h.section('account')),false);
  assert.ok(!h.root.log.some(html=>html.includes('stale@example.test')));
  // Raced by a write: reads answered while a save is in flight wait for it and, since it changed data, read again.
  h=await bootApp(APP,{hash:'#settings'});await h.wave();
  const write=h.run("api('settings','PUT',{theme:'dark'})");await settle();
  await h.wave(entry=>entry.method!=='PUT',marked);assert.ok(loading(h.section('account')),'nothing is filled while the save is in flight');
  await h.wave(entry=>entry.method==='PUT');await write;
  assert.deepEqual(sorted(h.pendingPaths()),sorted(BACKGROUND),'every section read again after the write');
  await h.wave();assert.match(h.section('account'),/Signed in as alex@example\.test/);
  assert.ok(!h.root.log.some(html=>html.includes('stale@example.test')));
  // Cleared: entries deleted in another window clear this one; late reads stay dropped.
  for(const kind of ['entries','sign-out']){
    h=await bootApp(APP,{hash:'#settings'});await h.wave();
    h.run(`finishDeletion('${kind}',false)`);assert.equal(h.root.innerHTML,'');const cleared=h.root.log.length;
    await h.wave();assert.equal(h.root.innerHTML,'');assert.equal(h.root.log.length,cleared,'no late read writes to the cleared page');
  }
});

test('103a: coach view reads coach-changes with bootstrap and still shows nothing when the subject revision differs',async()=>{
  for(const [revision,shown] of [[1,false],[0,true]]){
    const h=await bootApp(APP,{hash:'#home',options:{following:people,coach:{history:{subject_revision:revision}}}});await h.finish();
    const seen=h.root.log.length;h.run(`viewer.select(${JSON.stringify(A)})`);await settle();
    assert.deepEqual(h.pending.map(entry=>[entry.path,entry.context]),[['bootstrap',A],['coach-changes?limit=10',A]],'both are requested before either answers');
    await h.wave();
    const drawn=h.root.log.slice(seen).filter(html=>html.includes('class="main-body"'));
    if(shown){assert.equal(drawn.length,1);assert.match(h.root.innerHTML,/Coach mode · Alex · K4P8/);}
    else{assert.deepEqual(drawn,[],'nothing of the mismatched subject is drawn');assert.match(h.root.innerHTML,/Connect to check access/);assert.equal(h.run('data'),null);}
  }
});

test('103a: a page that itself shows a background read waits for it before its first draw',async()=>{
  const empty=data=>{for(const key of ['jabs','weights','check_ins','side_effects','vials','plans'])data[key]=[];data.substances=data.substances.filter(s=>!s.custom);};
  const cases=[['#invitations',{},/<h1>Invitations<\/h1>/],['#home',{self:empty},/Choose a person in the bar above/],['#settings/account',{},/Send confirmation code/],['#settings/connect',{},/id="api-connect-guide"/]];
  for(const [hash,options,first] of cases){
    const h=await bootApp(APP,{hash,options:{following:people,...options}});await h.wave();
    assert.equal(h.shown(),false,hash+' waits for its section');
    await h.wave();assert.equal(h.shown(),true,hash);assert.equal(h.draws(),1,hash);assert.match(h.root.log.find(html=>html.includes('class="main-body"')),first,hash);
  }
});

test('103a: Invitations opened while Coaching is still reading is drawn when the read arrives',async()=>{
  const invited=(path,context,options)=>path==='coach-inbox'?{invitations:[{id:'invite-one',shared_name:'New person',version:4,expires_at:Date.parse('2031-01-01'),can_plan:false}]}:respond(path,context,options);
  const h=await bootApp(APP,{hash:'#settings',answer:invited});await h.wave();
  h.location.hash='#invitations';h.windows.hashchange();
  assert.match(h.root.innerHTML,/<h1>Invitations<\/h1>/);assert.doesNotMatch(h.root.innerHTML,/New person/);
  await h.wave();
  assert.match(h.root.innerHTML,/Pending invitations \(1\)/);assert.match(h.root.innerHTML,/New person invited you/);
});

test('103a: when a section above the visible part grows, the page scrolls by as much so the content in view stays put',async()=>{
  const h=await bootApp(APP,{hash:'#settings'});await h.wave();
  h.root.layout['#reminders']=-400;
  h.root.anchors['#reminders']={isConnected:true,tops:[120,380],getBoundingClientRect(){return {top:this.tops.shift()};}};
  await h.wave();
  assert.deepEqual(h.scrolls,[[0,260]]);
});
