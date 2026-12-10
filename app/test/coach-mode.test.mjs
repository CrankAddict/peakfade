import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as mode from '../public/lib/view-mode.js';
import * as view from '../public/lib/coach-view.js';
import { modeFixture, MODE_VARIANTS, MODE_PAGES, renderModePreview } from '../scripts/coach-mode-fixtures.mjs';
import { renderSettings, renderHome, renderJabs, shell } from '../public/lib/render.js';
import { renderTextSettings, renderPlan } from '../public/lib/planner-ui.js';
import { renderWeight, effectPicker } from '../public/lib/logs-ui.js';
import { LISTS_NOW as now } from '../scripts/lists-fixtures.mjs';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const storage=()=>{const map=new Map();return {getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k),map};};
const links=modeFixture().coaching.following;
test('mode bar is absent without relationships, neutral in self, green and fully named in coach mode',()=>{
  assert.equal(mode.modeBar(),'');
  const own=mode.modeBar({links});assert.match(own,/>My data</);assert.doesNotMatch(own,/mode-coach|Back to my data/);
  assert.match(mode.modeBar({invitations:[{}]}),/My data/);
  for(const role of ['watch','planning']){
    const context=modeFixture(role).view_context,html=mode.modeBar({links,context});
    assert.match(html,/class="mode-bar mode-coach"/);assert.match(html,/aria-expanded="false" aria-controls="mode-selector"/);
    assert.ok(html.includes(context.coach_rename));assert.ok(html.includes('· K4P8'));assert.ok(html.includes(mode.roleName(context)));
    assert.match(html,/Back to my data/);assert.doesNotMatch(html,/Whose data|view-picker|view-banner/);
    const busy=mode.modeBar({links,context,busy:true});assert.equal((busy.match(/ disabled/g)||[]).length,2);assert.match(busy,/role="status">Saving/);
  }
});
test('selector lists self then sorted private/shared names and codes, always roles, search from eight and own Settings link',()=>{
  const list=[{id:'b',shared_name:'Sam',picker_code:'B222'},{id:'a',shared_name:'Sam',picker_code:'A111'},{id:'c',shared_name:'Zoe',coach_rename:'Alex',picker_code:'C333',can_plan:true}];
  const html=mode.selector({links:list,invitations:[{id:'incoming',shared_name:'Incoming',can_plan:true,version:1,expires_at:now+86400000}]});
  assert.deepEqual([...html.matchAll(/data-view-select="([^"]+)"/g)].map(m=>m[1]),['self','coach:c','coach:a','coach:b']);
  assert.match(html,/Shared as Zoe · Planning coach/);assert.match(html,/Sam · A111/);assert.match(html,/Read only/);assert.doesNotMatch(html,/Watch only/);
  assert.match(html,/Pending invitations \(1\)/);assert.match(html,/data-coach-action="accept"/);assert.ok(html.indexOf('Pending invitations')<html.indexOf('data-view-select="self"'));
  assert.match(html,/href="#settings\/coaching" data-mode-destination="settings\/coaching">Manage people you follow/);
  assert.doesNotMatch(html,/data-mode-search/);
  assert.equal(mode.SEARCH_THRESHOLD,8);
  const seven=Array.from({length:7},(_,i)=>({...list[0],id:String(i)}));
  assert.doesNotMatch(mode.selector({links:seven}),/data-mode-search/);
  assert.match(mode.selector({links:[...seven,list[2]]}),/<label class="mode-search">Name or code<input type="search"/);
  for(const q of [' alex ','ZOE','c333'])assert.ok(mode.matchesPerson(list[2],q));
  assert.equal(mode.matchesPerson(list[2],'missing'),false);
  assert.doesNotMatch(mode.selector({links:[{...list[0],shared_name:'<script>bad</script>'}]}),/<script>/);
});
test('all own-data categories including ended plans suppress landing; loading waits and invitations win',()=>{
  const empty=modeFixture('self',{empty:true});
  assert.equal(mode.hasOwnData(empty),false);assert.equal(mode.coachLanding(empty,links),true);
  assert.equal(mode.coachLanding(empty,[]),false);
  for(const key of ['jabs','weights','check_ins','side_effects','vials','plans','custom_medications']){
    const data={...empty,[key]:[{active:0}]};assert.ok(mode.hasOwnData(data),key);assert.equal(mode.createLanding(storage()).take(data,links),false,key);
  }
  assert.ok(mode.hasOwnData({...empty,substances:[{custom:true}]}));
  const store=storage(),landing=mode.createLanding(store);
  assert.equal(landing.take({...empty,coaching:{loaded:false}},links),false);
  assert.equal(landing.take(empty,links),true);assert.equal(landing.take(empty,links),false);
  assert.equal(mode.createLanding(store).take(empty,links),false,'reload cannot auto-open');
  assert.deepEqual([...store.map],[[mode.LANDING_KEY,'1']],'only a data-free flag persists');
  store.removeItem(mode.LANDING_KEY);assert.equal(mode.createLanding(store).take(empty,links,'#invitations/token'),false);
  assert.equal(mode.createLanding(store).take(empty,links),false,'following invitation navigation cannot auto-open later');
  store.removeItem(mode.LANDING_KEY);assert.equal(mode.createLanding(store).take(empty,links),true,'next ordinary login resets the flag');
  assert.equal(mode.createLanding(null).take(empty,links),false);
  assert.equal(mode.createLanding({getItem(){throw Error('Storage unavailable');}}).take(empty,links),false);
  assert.match(read('../public/login.js'),/sessionStorage.removeItem\('peakfade.mode-seen'\)/);
  assert.doesNotMatch(read('../public/lib/view-mode.js'),/localStorage|fetch\(|\.select\(/);
  assert.match(renderHome(empty,{now,choosePerson:true}),/Choose a person in the bar above/);
});
function selectorHarness({current=true,busy=false}={}){
  const events={},focus=[],chosen=[],attrs={},search={value:'',addEventListener:(k,f)=>events[k]=f,focus:()=>focus.push('search')};
  const people=links.map(p=>({dataset:{personSearch:[p.coach_rename,p.shared_name,p.picker_code].join(' ').toLowerCase()},hidden:false}));
  const trigger={setAttribute:(k,v)=>attrs[k]=v,focus:()=>focus.push('trigger')},close={},empty={hidden:true};
  const dialog={addEventListener:(k,f)=>events[k]=f,showModal(){this.open=true;},close(){this.open=false;events.close();},
    querySelector:s=>['.invitation-accepted button','[data-coach-action="accept"]:not([disabled])'].includes(s)?null:s==='[data-mode-close]'?close:s==='[data-mode-search]'?search:s==='[data-mode-no-results]'?empty:{focus:()=>focus.push('self')},querySelectorAll:()=>people};
  const host={innerHTML:'',querySelector:()=>dialog,contains:d=>d===dialog},root={querySelector:()=>trigger};
  const opened=mode.openSelector({root,host,links,invitations:[],selected:'self',busy,current:()=>current,choose:(...args)=>chosen.push(args)});
  return {dialog,host,attrs,focus,chosen,people,search,empty,opened,close,events,click:dataset=>events.click({target:{closest:()=>({dataset})},preventDefault(){},stopPropagation(){}})};
}
test('native selector lifecycle exposes expanded state, focuses search, filters, closes and returns focus',async()=>{
  const h=selectorHarness();assert.equal(h.opened,h.dialog);assert.equal(h.dialog.open,true);assert.equal(h.attrs['aria-expanded'],'true');assert.deepEqual(h.focus,['search']);assert.deepEqual(h.chosen,[],'opening never selects a person');
  h.search.value='k4p8';h.events.input();assert.equal(h.people.filter(p=>!p.hidden).length,1);assert.equal(h.empty.hidden,true);
  h.search.value='missing';h.events.input();assert.ok(h.people.every(p=>p.hidden));assert.equal(h.empty.hidden,false);
  h.dialog.close(); // Native Escape emits the same close event, no cancel interception.
  assert.equal(h.attrs['aria-expanded'],'false');assert.equal(h.focus.at(-1),'trigger');assert.equal(h.host.innerHTML,'');
  const choice=selectorHarness();await choice.click({viewSelect:'coach:chosen'});assert.deepEqual(choice.chosen,[['coach:chosen','']]);assert.equal(choice.dialog.open,false);
  const manage=selectorHarness();await manage.click({modeDestination:'settings/coaching'});assert.deepEqual(manage.chosen,[['self','settings/coaching']]);
  assert.equal(selectorHarness({busy:true}).opened,null);const stale=selectorHarness({current:false});await stale.click({viewSelect:'coach:chosen'});assert.deepEqual(stale.chosen,[]);
  assert.doesNotMatch(read('../public/lib/view-mode.js'),/addEventListener\('cancel'/,'native Escape is not prevented');
});
test('shared Settings contains all medicine/list/text facts; role checks only permit existing actions',()=>{
  for(const role of ['self','watch','planning']){
    const d=modeFixture(role),raw=renderSettings(d,{now,extra:renderTextSettings(d)}),html=role==='self'?raw:view.followedShell(shell(raw,'settings'),d.view_context,links);
    for(const text of ['Medicines and lists','Custom medicines','Injection sites (','Custom effects (','Standard side-effect names','Medicine model details','Phase texts','My medication'])assert.ok(html.includes(text),role+' '+text);
    if(role==='self'){assert.match(html,/id="coaching"/);assert.match(html,/>Coaching</);assert.match(html,/data-form="site"|data-form="medication"/);assert.match(html,/data-med-delete/);}
    else{
      assert.match(html,/href="#settings"/);
      assert.doesNotMatch(html,/<form\b|data-(?:med-delete|effect-rename|effect-status)|data-form=|id="coaching"|name="height_cm"|name="theme"|name="timezone"|Your data|Download|data-sign-out|data-install-app/);
      assert.match(html,/Saved text|Default text/);
      assert.equal(html.includes('data-coach-medication="custom-preview"'),role==='planning');
      for(const resource of ['sites','effects'])assert.equal(html.includes('data-coach-taxonomy="'+resource+'"'),role==='planning');
      assert.doesNotMatch(html,/data-coach-medication="(?:semaglutide|tirzepatide)"/);
      assert.equal((html.match(/class="role-line fine"/g)||[]).length,1);
    }
  }
});
test('all eight shared pages contain one role line and no forbidden action or empty action containers',()=>{
  for(const role of ['watch','planning'])for(const kind of MODE_PAGES){
    const {html}=renderModePreview({role,kind,width:390});
    assert.equal((html.match(/class="role-line fine"/g)||[]).length,1,role+' '+kind);
    assert.doesNotMatch(html,/<(?:div|p)[^>]*class="(?:button-row|row-actions|overview-actions)"[^>]*>\s*<\/(?:div|p)>/);
    assert.doesNotMatch(html,/<form\b|data-log-new=|data-log-delete=|data-edit=|data-delete=|data-med-delete=|data-effect-rename=|data-effect-status=|data-checkin=|data-due-/);
    assert.match(html,/href="#settings"/);assert.doesNotMatch(html,/view-picker|shared-checkin|planning-tools|shared-medications|shared-references/);
    if(kind==='plan'){assert.match(html,/Plan details and history/);assert.doesNotMatch(html,/Sites and side-effect names|data-coach-taxonomy|data-coach-medication/);}
    if(kind==='all-entries')assert.match(html,/Change history/);
    if(role==='watch')assert.doesNotMatch(html,/data-plan-edit=|data-plan-end=|data-coach-taxonomy=|data-coach-medication=|data-action="plan-new"/);
  }
  assert.match(renderPlan(modeFixture(),{now}),/Plan details and history/,'plan facts use one shared component in every role');
});
test('missing subject data has neutral copy while owner calls to action remain',()=>{
  const own=modeFixture('self',{empty:true}),coach=modeFixture('watch',{empty:true});
  assert.match(renderJabs(own,{now}),/Log a medicine to add an entry/);assert.doesNotMatch(renderJabs(coach,{now}),/Log a medicine to add an entry/);
  assert.match(renderWeight(own,{now}),/Add your height in Settings/);assert.match(renderWeight(coach,{now}),/Height not set/);
  assert.match(renderHome(own,{now}),/Plan your doses/);assert.match(renderHome(coach,{now}),/View Plan/);
  assert.doesNotMatch(view.readOnlyMarkup(renderHome(coach,{now})),/Plan your (?:next|doses)|Log a medicine|Log weight|Tap a selected/);
});
test('six quick effects and continuous list DOM/CSS preserve every row and list boundary',()=>{
  const d=modeFixture(),html=effectPicker(d),initial=html.split('<div class="list-remainder"')[0];
  assert.equal((initial.match(/name="effect_id"/g)||[]).length,6);
  const css=read('../public/styles.css');assert.match(css,/\.list-remainder:not\(\[hidden\]\)\{display:contents\}/);
  assert.match(css,/\.page-layout \.list-remainder>\[data-compact-entry\]\.jab-row:first-child\{padding-top:10px\}/);
  assert.match(css,/\.effect-picker \.list-remainder:not\(\[hidden\]\)>\.quick-effects\{margin-top:6px\}/);
  for(const role of ['self','watch','planning']){
    const body=renderWellness(modeFixture(role),{now}),history=body.split('<div class="checkin-history">')[1].split('</section>')[0];
    assert.equal((history.match(/class="entry-list-container"/g)||[]).length,1);
    assert.equal((history.match(/class="entry-list"/g)||[]).length,1);
    const rest=history.split('id="check-ins-more"')[1];assert.doesNotMatch(rest,/entry-list-container|class="entry-list"/);
    for(const kind of ['jabs-open','weight-open','plan-open']){
      const {html}=renderModePreview({role,kind,width:1280});
      assert.doesNotMatch(html,/<div class="list-remainder" id="[^"]+" hidden/);
      assert.doesNotMatch(html,/data-list-toggle="\d+"[^>]*aria-expanded="false"/);
      assert.match(html,/>Show fewer</);
    }
  }
});
function luminance(hex){const x=hex.replace('#','').match(/../g).map(n=>parseInt(n,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*x[0]+.7152*x[1]+.0722*x[2];}
test('live mode bar sticks; colours exceed AA contrast and responsive controls preserve code and tap targets',()=>{
  const css=read('../public/styles.css');assert.match(css,/\.mode-bar\{position:sticky;top:0/);assert.match(css,/\.mode-coach\{background:var\(--accent\);color:var\(--on-accent\)/);
  const palette=[...css.matchAll(/--accent:(#[0-9a-f]+);[^}]*?--on-accent:(#[0-9a-f]+);/g)];
  assert.equal(palette.length,3);
  for(const [,bg,fg] of palette){const x=luminance(bg),y=luminance(fg),ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05);assert.ok(ratio>=4.5,ratio.toFixed(2));}
  assert.match(css,/\.mode-label,\.mode-code,\.mode-arrow,\.mode-back\{flex:none\}/);
  assert.match(css,/\.mode-name\{overflow:hidden;text-overflow:ellipsis/);
  assert.match(css,/\.mode-bar button\{[^}]*min-height:44px/);
  assert.match(css,/\.mode-selector\{inset:0;width:100%;height:100dvh/);
});
test('2430 inert previews include complete 400-page mode matrix and unchanged legacy names',()=>{
  const names=readdirSync(new URL('../../preview/',import.meta.url));assert.equal(names.length,2430);assert.equal(MODE_VARIANTS.length,400);
  for(const v of MODE_VARIANTS){
    const html=read('../../preview/'+v.name+'.html');assert.ok(html.includes('--preview-width:'+v.width+'px'));assert.ok(html.includes('data-theme="'+v.theme+'"'));
    assert.doesNotMatch(html,/<script\b|<form\b|href="[#/]|position:sticky|undefined/);
    if(v.role!=='self'){assert.match(html,/Coach mode/);assert.match(html,/<title>[^<]*K4P8/);}
    if(v.kind.startsWith('selector')||v.kind==='landing')assert.match(html,/id="mode-selector"[^>]* open/);
    if(v.kind==='selector-long')assert.match(html,/data-mode-search/);
    if(v.kind==='landing')assert.match(html,/Choose a person in the bar above/);
  }
});

