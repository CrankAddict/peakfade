import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { modeFixture, renderModePreview, selectorPreview } from '../scripts/coach-mode-fixtures.mjs';
import { LISTS_NOW as now } from '../scripts/lists-fixtures.mjs';
import { renderHome, renderJabs, renderSettings } from '../public/lib/render.js';
import { renderTextSettings } from '../public/lib/planner-ui.js';
import { renderInvitations, renderIncoming, renderCoachSettings, coachController } from '../public/lib/coach-ui.js';
import { modeBar, selector, openSelector } from '../public/lib/view-mode.js';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const css=read('../public/styles.css');
test('round 2: invitation readback errors stay in the shared element without contaminating the outgoing invite form',async()=>{
  const state=modeFixture('self',{pending:true}).coaching;
  const controller=coachController({state,redraw(){},api:async()=>{throw Object.assign(Error('Inbox unavailable'),{status:500});}});
  await controller.action('refresh','invitations');
  const html=renderCoachSettings(state),form=html.match(/<form data-coach-form="invite">[\s\S]*?<\/form>/)[0];
  assert.equal((html.match(/Inbox unavailable/g)||[]).length,1);
  assert.doesNotMatch(form,/Inbox unavailable/);assert.match(renderInvitations(state),/Inbox unavailable/);
});
test('round 2: latest check-in has one top heading in both shared pages, distinct from history',()=>{
  for(const role of ['self','watch','planning'])for(const render of [renderHome,renderWellness]){
    const html=render(modeFixture(role),{now});
    const panel=html.match(/<section class="feeling-panel checkin-panel"[\s\S]*?<\/section>/)[0];
    assert.equal((panel.match(/<h2 /g)||[]).length,1);
    assert.ok(panel.indexOf('<h2 ')<panel.indexOf('class="checkin-controls"'));
    assert.match(panel,role==='self'?/>How do you feel right now\?</:/>Latest check-in</);
    // Wellness layout 1 moves the one history heading out of the panel into History.
    assert.equal((panel.match(/<h3>Check-ins<\/h3>/g)||[]).length,0);
    assert.equal((html.match(/<h3>Check-ins<\/h3>/g)||[]).length,render===renderWellness?1:0);
    if(render===renderWellness)assert.ok(html.indexOf('<h3>Check-ins</h3>')>html.indexOf('id="wellness-history-title"'));
    assert.match(panel,/class="checkin-notes"/);
    if(role!=='self')assert.doesNotMatch(panel,/data-checkin=|<h2[^>]*>Check-ins/);
  }
  assert.match(css,/>h2\{grid-row:1\}/);
  assert.match(css,/>\.checkin-controls\{grid-column:1;grid-row:2\}/);
  assert.match(css,/>\.checkin-history\{grid-row:3;margin-top:16px\}/);
});
test('round 2: shared Settings uses semantic full-width sections and identical column rules',()=>{
  for(const role of ['self','watch','planning']){
    const data=modeFixture(role),html=renderSettings(data,{now,extra:renderTextSettings(data)});
    const shared=html.slice(html.indexOf('<div class="settings-shared"'));
    for(const name of ['custom-medications','medicine-models','phase-text-settings'])assert.ok(shared.includes(name));
    assert.ok(shared.indexOf('Medicine model details')<shared.indexOf('Facts and sources'));
    assert.ok(shared.indexOf('Facts and sources')<shared.indexOf('Phase texts'));
    assert.equal((html.match(/Facts and sources/g)||[]).length,1);
    assert.equal(html.includes('class="panel settings-display"'),role==='self');
    assert.equal(html.includes('class="panel profile-panel"'),role==='self');
  }
  assert.match(css,/>details:only-of-type\{grid-column:1\/-1\}/);
  assert.doesNotMatch(css,/\.page-settings>section:nth-of-type|\.page-settings>section:has\(form/);
  assert.match(css,/\.settings-shared\{[^}]*grid-column:1\/-1/);
  assert.match(css,/\.settings-shared \.custom-medications,\.settings-shared \.medicine-models,\.settings-shared \.phase-text-settings\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});
test('round 2: invitation count is text and accessible in both modes until the last pending item goes',()=>{
  for(const role of ['self','watch','planning']){
    const data=modeFixture(role,{pending:true}),options={links:data.coaching.following,context:data.view_context};
    for(const count of [1,2,10]){
      const html=modeBar({...options,invitations:Array.from({length:count},()=>({}))});
      assert.ok(html.includes('class="mode-invitation">Invitation ('+count+')'));
      if(role!=='self')assert.ok(html.includes('· K4P8 · Invitation ('+count+')'));
    }
    assert.doesNotMatch(modeBar(options),/class="mode-invitation"/);
  }
  assert.match(css,/\.mode-label,\.mode-code,\.mode-arrow,\.mode-back\{flex:none\}/);
  assert.match(css,/\.mode-invitation\{flex:none;white-space:nowrap/);
  assert.match(css,/\.mode-bar button\{[^}]*min-height:44px;white-space:nowrap/);
  assert.match(css,/\.mode-bar-inner:has\(\.mode-invitation\) \.mode-back-full\{display:none\}/);
  assert.match(css,/\.mode-bar-inner:has\(\.mode-invitation\) \.mode-back-short\{display:inline\}/);
  assert.match(modeBar({context:modeFixture('watch').view_context,invitations:[{}]}),/aria-label="Back to my data"/);
});
test('round 2: exactly the same invitation element appears first in selector, on Invitations and in own Coaching',()=>{
  const data=modeFixture('self',{pending:true}),state=data.coaching,shared=renderInvitations(state,data.settings);
  for(const html of [selector({links:state.following,coaching:state,settings:data.settings}),renderIncoming(state,data.settings),renderCoachSettings(state,data.settings)]){
    assert.ok(html.includes(shared));
    assert.equal((html.match(/class="incoming-invitations"/g)||[]).length,1);
    for(const action of ['accept','decline'])assert.match(html,new RegExp('data-coach-action="'+action+'"'));
  }
  const choice=selector({links:state.following,coaching:state,settings:data.settings});
  assert.ok(choice.indexOf('incoming-invitations')<choice.indexOf('data-view-select="self"'));
  assert.doesNotMatch(renderSettings(modeFixture('watch'),{now}),/incoming-invitations|id="coaching"/);
});
test('round 2: acceptance keeps the confirmation plus explicit target; decline never offers a person',async()=>{
  for(const action of ['accept','decline']){
    const data=modeFixture('self',{pending:true}),state=data.coaching,row=state.invitations[0],calls=[];
    const link={id:'new-following',shared_name:'Accepted person',picker_code:'T4T4',can_plan:row.can_plan};
    const control=coachController({state,redraw(){},api:async(path,method,body)=>{
      calls.push({path,method,body});
      if(method==='POST'){state.invitations=[];if(action==='accept')state.following.push(link);return action==='accept'?link:{};}
      if(path==='coaches')return {invites:state.invites,links:state.links};
      if(path==='coach-inbox')return {invitations:state.invitations};
      return {following:state.following};
    }});
    await control.action(action,row.id);
    assert.deepEqual(calls[0],{path:'coach-'+action+'/'+row.id,method:'POST',body:{version:row.version}});
    const html=renderInvitations(state,data.settings);
    if(action==='accept'){
      assert.match(html,/Invitation accepted: Accepted person · T4T4 ·/);assert.doesNotMatch(html,/You can manage this relationship/);
      assert.match(html,/data-view-select="coach:new-following">Open coach mode/);
      for(const page of [renderIncoming(state,data.settings),renderCoachSettings(state,data.settings),selector({links:state.following,coaching:state,settings:data.settings})])assert.ok(page.includes(html));
    }else assert.doesNotMatch(html,/Open coach mode|Invitation accepted/);
    assert.equal(calls.filter(c=>c.method==='POST').length,1);
  }
});
test('round 2: uncertain invitation outcome blocks retries and preserves the pending row until explicit readback',async()=>{
  const state=modeFixture('self',{pending:true}).coaching,row=state.invitations[0];let writes=0;
  const c=coachController({state,redraw(){},api:async(path,method)=>{
    if(method==='POST'){writes++;throw Error('Unconfirmed result');}
    return path==='coaches'?{invites:[],links:[]}:path==='coach-inbox'?{invitations:state.invitations}:{following:state.following};
  }});
  await c.action('accept',row.id);await c.action('accept',row.id);
  assert.equal(writes,1);assert.equal(state.uncertain,true);assert.equal(state.invitations.length,1);
  const html=renderInvitations(state);assert.match(html,/Unconfirmed result/);assert.match(html,/disabled data-coach-action="accept"/);assert.doesNotMatch(html,/Open coach mode/);
  await c.action('refresh');assert.equal(state.uncertain,false);assert.equal(writes,1);
});
test('round 2: native desktop dropdown anchors below bar at trigger left and stays open for invitation result',async()=>{
  const state=modeFixture('self',{pending:true}).coaching,events={},properties={},focus=[],actions=[],choices=[];
  const trigger={setAttribute(){},focus(){focus.push('trigger');},getBoundingClientRect:()=>({left:144,bottom:80}),closest:()=>({getBoundingClientRect:()=>({bottom:96})})};
  const receipt={focus(){focus.push('receipt');}},accept={focus(){focus.push('accept');}},close={};
  const dialog={style:{setProperty:(k,v)=>properties[k]=v},addEventListener:(k,f)=>events[k]=f,querySelector(s){
    if(s==='[data-mode-close]')return close;
    if(s==='.invitation-accepted button')return state.accepted?receipt:null;
    if(s==='[data-coach-action="accept"]:not([disabled])')return state.invitations.length?accept:null;
    return null;
  },showModal(){this.open=true;},close(){this.open=false;events.close();}};
  const host={querySelector:()=>dialog,contains:()=>true},root={querySelector:()=>trigger};
  openSelector({root,host,getState:()=>({links:state.following,coaching:state,busy:state.busy}),choose:(...args)=>choices.push(args),invitationAction:async(action,id)=>{
    actions.push([action,id]);state.invitations=[];state.accepted=state.following[0];state.notice='Invitation accepted.';dialog.refreshMode();
  }});
  assert.deepEqual(properties,{'--mode-top':'96px','--mode-left':'144px'});assert.deepEqual(focus,['accept']);
  const click=dataset=>events.click({target:{closest:s=>s==='[data-coach-action]'?(dataset.coachAction?{dataset}:null):{dataset}},preventDefault(){},stopPropagation(){}});
  await click({coachAction:'accept',coachId:'synthetic'});assert.deepEqual(actions,[['accept','synthetic']]);
  assert.equal(dialog.open,true);assert.deepEqual(choices,[]);assert.equal(focus.at(-1),'receipt');
  const acceptedId=state.accepted.id;await click({viewSelect:'coach:'+acceptedId});assert.equal(dialog.open,false);assert.deepEqual(choices,[['coach:'+acceptedId,'']]);
  assert.match(css,/\.mode-selector\{position:fixed;inset:var\(--mode-top,52px\) auto auto var\(--mode-left,24px\);z-index:30/);
  assert.match(css,/\.mode-bar\{position:sticky;top:0;z-index:20/);
  const markup=selectorPreview('<div class="app-shell"><main></main></div>','<dialog>Choose data</dialog>');
  assert.match(markup,/<main><\/main><div class="mode-selector-layer"><dialog>/);
  const preview=read('../scripts/preview.mjs');
  assert.match(preview,/\.mode-selector-preview>\.mode-bar\{grid-area:2\/1\}/);
  assert.match(preview,/\.mode-selector-layer\{grid-area:3\/1;z-index:30;align-self:start;margin-left:max\(24px,calc\(\(100% - 1152px\)\/2\)\)/);
});
test('round 2: invitation and closed Settings previews cover all widths and both themes',()=>{
  for(const width of [360,390,1280,1440])for(const theme of ['light','dark']){
    for(const role of ['self','watch','planning'])for(const kind of ['invitation-bar','invitation-selector','settings-closed']){
      const html=read('../../preview/mode-'+role+'-'+kind+'-'+width+'-'+theme+'.html');
      assert.ok(html.includes('--preview-width:'+width+'px'));
      if(kind==='settings-closed')assert.doesNotMatch(html,/<details[^>]* open[ >]/);
      else assert.match(html,/Invitation \(1\)/);
      if(kind==='invitation-selector')assert.match(html,/data-coach-action="accept"/);
    }
    for(const kind of ['settings-invitation','invitation-accepted']){
      const html=read('../../preview/mode-self-'+kind+'-'+width+'-'+theme+'.html');
      assert.match(html,kind==='settings-invitation'?/id="coaching"[\s\S]*data-coach-action="accept"/:/Invitation accepted[\s\S]*Open coach mode/);
    }
  }
});
