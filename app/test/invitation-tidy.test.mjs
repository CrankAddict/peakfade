import test from 'node:test';
import assert from 'node:assert/strict';
import { modeFixture, MODE_VARIANTS, renderModePreview } from '../scripts/coach-mode-fixtures.mjs';
import { renderInvitations, renderIncoming, renderCoachSettings, coachController, refreshCoaches, clearInvitationNotice } from '../public/lib/coach-ui.js';
import { selector } from '../public/lib/view-mode.js';
const sample=()=>modeFixture('self',{pending:true});
const surfaces=(s,settings)=>[selector({links:s.following,coaching:s,settings}),renderCoachSettings(s,settings),renderIncoming(s,settings)];
const section=html=>html.match(/<section class="incoming-invitations"[^>]*>[\s\S]*?<\/section>/)?.[0]??'';
const text=html=>html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
function receipt(s,kind='accept'){
  s.incomingFeedback=true;s.notice=kind==='accept'?'Invitation accepted.':'Invitation declined.';
  s.accepted=kind==='accept'?s.following[0]:null;
}
test('C1: heading and sender warning require a pending invitation in every location',()=>{
  const {coaching:s,settings}=sample();
  for(const n of [1,2]){
    s.invitations=Array.from({length:n},(_,i)=>({...s.invitations[0],id:'pending-'+i}));
    for(const html of surfaces(s,settings)){
      assert.match(section(html),new RegExp('Pending invitations \\('+n+'\\)'));
      assert.match(section(html),/signed-in account[\s\S]*check with the sender/);
      assert.equal((section(html).match(/data-coach-action="accept"/g)||[]).length,n);
    }
  }
  s.invitations=[];
  for(const html of surfaces(s,settings))assert.doesNotMatch(section(html),/Pending invitations \(0\)|signed-in account|check with the sender/);
});
test('C2: acceptance is one named and coded status with the role and a primary guarded-open button',()=>{
  for(const can_plan of [false,true]){
    const {coaching:s,settings}=sample();s.invitations=[];s.following[0].can_plan=can_plan;receipt(s);
    for(const html of surfaces(s,settings)){
      const part=section(html);
      assert.equal((part.match(/role="status"/g)||[]).length,1);
      assert.ok(part.includes('Invitation accepted: Sam · A2F6 · '+(can_plan?'Planning coach':'Watch only')));
      assert.match(part,/<button type="button" class="primary" data-view-select="coach:[^"]+">Open coach mode/);
      assert.doesNotMatch(part,/You can manage|Settings|Pending invitations|No pending invitations|Reload invitations|signed-in account/);
    }
    assert.match(renderIncoming(s,settings),/<a href="#settings">Settings<\/a>/);
  }
});
test('C3 and C4: decline stands alone, and either receipt precedes remaining invitations',()=>{
  for(const kind of ['accept','decline']){
    const {coaching:s,settings}=sample();receipt(s,kind);
    for(const html of surfaces(s,settings)){
      const part=section(html);assert.ok(part.indexOf('role="status"')<part.indexOf('Pending invitations (1)'));
      assert.match(part,/data-coach-action="accept"/);assert.match(part,/check with the sender/);assert.doesNotMatch(part,/Reload invitations/);
    }
    s.invitations=[];
    if(kind==='decline')for(const html of surfaces(s,settings))assert.equal(text(section(html)),'Invitation declined.');
  }
});
test('C5: recovery alone offers Reload, successful conflict readback still requires an explicit versioned action',async()=>{
  const {coaching:s,settings}=sample(),row=s.invitations[0],calls=[];
  const api=async(path,method,body)=>{
    calls.push({path,method,body});
    if(method==='POST')throw Object.assign(Error('Changed'),{status:409});
    return path==='coach-inbox'?{invitations:[{...row,version:row.version+1,shared_name:'Latest name'}]}:path==='following'?{following:s.following}:{links:s.links,invites:s.invites};
  };
  await coachController({state:s,api,redraw(){}}).action('accept',row.id);
  assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.deepEqual(calls[0].body,{version:row.version});
  for(const html of surfaces(s,settings)){assert.match(section(html),/Review the latest name and permission/);assert.match(section(html),/Latest name/);assert.doesNotMatch(section(html),/Reload invitations/);}
  s.uncertain=true;
  for(const html of surfaces(s,settings)){assert.match(section(html),/result is unconfirmed/);assert.match(section(html),/Reload invitations/);assert.match(section(html),/disabled data-coach-action="accept"/);}
});
test('C5: initial and later failed loads expose recovery, and successful recovery removes it',async()=>{
  for(const loaded of [false,true]){
    const {coaching:s,settings}=sample();s.loaded=loaded;s.invitations=[];
    const error=Object.assign(Error('Inbox unavailable'),{status:500});
    await assert.rejects(refreshCoaches(s,async()=>{throw error;}));s.error=error.message;
    assert.equal(s.loadFailed,true);
    for(const html of surfaces(s,settings)){assert.match(section(html),/Inbox unavailable/);assert.match(section(html),/Reload invitations/);assert.doesNotMatch(section(html),/No pending invitations/);}
    const calls=[],api=async path=>{calls.push(path);return path==='coach-inbox'?{invitations:[]}:path==='following'?{following:s.following}:{invites:[],links:[]};};
    await coachController({state:s,api,redraw(){}}).action('refresh','invitations');
    assert.deepEqual(calls,['coaches','coach-inbox','following']);assert.equal(s.loadFailed,false);
    for(const html of surfaces(s,settings))assert.doesNotMatch(section(html),/Reload invitations/);
  }
});
test('C6: only the dedicated page shows the normal empty message; outgoing feedback does not create an invitation section',()=>{
  const {coaching:s,settings}=sample();s.invitations=[];
  for(const outgoing of [false,true]){
    if(outgoing){s.notice='Email sent';s.error='Outgoing email error';s.busy=true;}
    assert.equal(renderInvitations(s,settings),'');
    assert.equal(section(selector({coaching:s,settings})),'');
    assert.equal(section(renderCoachSettings(s,settings)),'');
  }
  s.notice='';s.error='';s.busy=false;
  assert.equal(text(section(renderIncoming(s,settings))),'No pending invitations.');
  receipt(s,'decline');assert.doesNotMatch(renderIncoming(s,settings),/No pending invitations/);
});
test('C7: dismissing a receipt preserves pending rows, errors, conflict and the unknown-result lock',()=>{
  const {coaching:s,settings}=sample();receipt(s);s.error='Unconfirmed';s.uncertain=true;s.conflict=true;s.loadFailed=true;
  const pending=s.invitations,following=s.following;clearInvitationNotice(s);
  assert.equal(s.accepted,null);assert.equal(s.notice,'');assert.equal(s.error,'Unconfirmed');
  assert.equal(s.uncertain,true);assert.equal(s.conflict,true);assert.equal(s.loadFailed,true);
  assert.equal(s.invitations,pending);assert.equal(s.following,following);
  for(const html of surfaces(s,settings)){assert.doesNotMatch(section(html),/Invitation accepted|Open coach mode/);assert.match(section(html),/Reload invitations/);}
});
test('C7: closing or navigating during an in-flight action cannot resurrect its confirmation',async()=>{
  for(const kind of ['accept','decline']){
    const {coaching:s,settings}=sample(),row=s.invitations[0];let release,writes=0;
    const wait=new Promise(resolve=>release=resolve),api=async(path,method)=>{
      if(method==='POST'){writes++;await wait;s.invitations=[];return s.following[0];}
      return path==='coach-inbox'?{invitations:s.invitations}:path==='following'?{following:s.following}:{invites:s.invites,links:s.links};
    };
    const controller=coachController({state:s,api,redraw(){}}),action=controller.action(kind,row.id);
    clearInvitationNotice(s);release();await action;
    assert.equal(writes,1);assert.equal(s.accepted,null);assert.equal(s.notice,'');
    assert.equal(section(selector({coaching:s,settings})),'');assert.equal(section(renderCoachSettings(s,settings)),'');
    assert.equal(text(section(renderIncoming(s,settings))),'No pending invitations.');
  }
});
test('tidy previews cover accept, decline, remaining invitations and the dedicated page at all widths and themes',()=>{
  for(const kind of ['invitation-accepted','invitation-declined','invitation-accepted-pending','invitations-accepted']){
    const variants=MODE_VARIANTS.filter(v=>v.kind===kind);assert.equal(variants.length,8);
    for(const variant of variants){
      const html=renderModePreview(variant).html,part=section(html);
      assert.doesNotMatch(part,/Reload invitations|No pending invitations|You can manage/);
      if(kind==='invitation-declined')assert.equal(text(part),'Invitation declined.');
      else assert.match(part,/Invitation accepted: Sam · A2F6 · Planning coach/);
      assert.equal(part.includes('Pending invitations (1)'),kind==='invitation-accepted-pending');
      if(kind==='invitations-accepted')assert.match(html,/<h1>Invitations<\/h1>/);
    }
  }
});
