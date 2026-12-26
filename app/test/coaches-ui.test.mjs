import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coachController, newCoachState, renderCoachSettings, renderIncoming, renderFollowing, PLANNING_HELP } from '../public/lib/coach-ui.js';
import { coachFixture } from '../scripts/coach-fixtures.mjs';
import { plannerFixture } from '../scripts/fixtures.mjs';
import { renderSettings } from '../public/lib/render.js';
import { shortZone } from '../public/lib/entry-time.js';
import { renderDeleteDialog } from '../public/lib/logs-ui.js';
import { SHELL_PATHS, SHELL_VERSION, shellPath } from '../public/lib/shell-cache.js';

test('Settings has always-visible Coach, exact owner wording, default watch, current names and distinct mail states',()=>{
  const empty=renderCoachSettings(coachFixture('empty'));
  assert.match(empty,/<h3>Coach<\/h3>/);assert.match(empty,/You have no coaches yet/);assert.doesNotMatch(empty,/Following|checked/);
  assert.match(empty,/Coaches can see all your entries and notes\. Peakfade never shows your email to coaches\./);
  assert.match(empty,/Your name \(the coach sees this\)<input name="shared_name" required value=""/);assert.match(empty,/Private coach nickname \(only you see this\)<input name="private_label"/);
  assert.ok(empty.includes(PLANNING_HELP.replaceAll("'",'&#39;')));
  const all=renderCoachSettings(coachFixture());
  for(const word of ['Email sent','Email could not be sent','Email delivery unconfirmed','Pending acceptance. App access may need approval.','Read only','Planning coach','Resend','Remove','Edit'])assert.ok(all.includes(word),word);
  assert.match(renderCoachSettings(coachFixture('expired')),/>Expired</);assert.match(renderCoachSettings(coachFixture('expired')),/>Invite again</);
});
test('Coach dates use account time zone and 12/24-hour format, including date rollover and summer time',()=>{
  const state=coachFixture(),at=Date.parse('2030-03-28T11:00:00Z');
  for(const row of [...state.invites,...state.invitations])row.expires_at=at;
  for(const [settings,stamp] of [
    [{timezone:'Europe/Copenhagen',time_format:'24'},'28 Mar 2030, 12:00'],
    [{timezone:'Europe/Copenhagen',time_format:'12'},'28 Mar 2030, 12:00 pm'],
    [{timezone:'Pacific/Auckland',time_format:'24'},'29 Mar 2030, 00:00'],
  ]){
    const expected=`${stamp} ${shortZone(at,settings.timezone)}`;
    const data={...plannerFixture(),settings,coaching:state};
    for(const html of [renderCoachSettings(state,settings),renderIncoming(state,settings),renderSettings(data,{now:at})]){
      assert.ok(html.replace(/\s/g,' ').includes(expected),expected);assert.doesNotMatch(html,/2030-03-28 11:00 UTC/);
    }
  }
  const expired=coachFixture('expired'),summer=Date.parse('2030-07-28T11:00:00Z');expired.invites[0].expires_at=summer;
  assert.ok(renderCoachSettings(expired,{timezone:'Europe/Copenhagen',time_format:'24'}).includes(`Expired: 28 Jul 2030, 13:00 ${shortZone(summer,'Europe/Copenhagen')}`));
});
test('Coach rows show one role, keep planning explanation at the form, and omit expired email state',()=>{
  const state=coachFixture();state.following=[];state.invitations=[];
  const html=renderCoachSettings(state),helper=PLANNING_HELP.replaceAll("'",'&#39;');
  assert.equal(html.split(helper).length-1,1);
  const rows=[...html.matchAll(/<article class="coach-row">([\s\S]*?)<\/article>/g)];assert.equal(rows.length,5);
  for(const [,row] of rows){assert.equal([...row.matchAll(/Read only|Planning coach/g)].length,1);assert.doesNotMatch(row,/Watch only/);assert.doesNotMatch(row,/Can plan doses/);assert.match(row,/Allow the coach to create and edit<\/label>/);}
  const expired=renderCoachSettings(coachFixture('expired'));
  assert.match(expired,/Expired: /);assert.doesNotMatch(expired,/Expires:|Email sent|Email could not be sent|Email delivery unconfirmed/);
});
test('Following keeps two Sams distinct, rename private, and incoming acceptance outside health views',()=>{
  const following=renderFollowing(coachFixture());
  for(const text of ['Sam · A2F6','Sam · R9M3','Alex, running group · K4P8','Shared as Alex','Rename (private)','Leave'])assert.ok(following.includes(text));
  assert.doesNotMatch(following,/@|owner_id|private_label|Dietitian/);
  const incoming=renderIncoming(coachFixture());assert.match(incoming,/All their entries and notes are shared/);assert.match(incoming,/<button[^>]*class="primary"[^>]*data-coach-action="accept"[^>]*>Accept</);assert.match(incoming,/<button type="button" data-coach-action="decline"[^>]*>Decline</);assert.doesNotMatch(incoming,/weight-chart|account_email|coach1@example/);
  const state=coachFixture();state.invitations[0].shared_name='<img src=x>';
  assert.match(renderIncoming(state),/&lt;img src=x&gt;/);assert.doesNotMatch(renderIncoming(state),/<img/);
  assert.match(renderDeleteDialog('entries'),/Your coaches keep access to entries you log later/);
});
function controller({failure=null,delay=null}={}) {
  const state=coachFixture(),calls=[],renders=[];
  const api=async(path,method='GET',body)=>{
    calls.push({path,method,body});
    if(method!=='GET'){if(delay)await delay;if(failure)throw failure;return {email_state:'sent'};}
    if(path==='coaches')return {invites:state.invites,links:state.links,last_shared_name:'Alex'};
    if(path==='coach-inbox')return {invitations:state.invitations};
    return {following:state.following};
  };
  const controls=coachController({state,api,redraw:()=>renders.push({busy:state.busy,notice:state.notice,error:state.error})});
  return {state,calls,renders,controls};
}
test('Invite requires an explicit email confirmation and sends exactly the confirmed payload once',async()=>{
  const c=controller(),values={email:'morgan@example.test',shared_name:'Alex',private_label:'Trainer',can_plan:false};
  await c.controls.submit('invite','',values);assert.equal(c.calls.length,0);assert.match(c.state.confirm.text,/morgan@example.test/);
  const saved=c.state.request;await c.controls.action('confirm');
  assert.deepEqual(c.calls.filter(c=>c.method==='POST'),[{path:'coach-invites',method:'POST',body:saved}]);assert.equal(c.state.request,null);
  assert.ok(c.renders.some(r=>r.busy));assert.equal(c.state.notice,'Email sent');
});
test('permission saves immediately, preserves names, blocks overlap, and shows failure without inventing a saved role',async()=>{
  let release;const wait=new Promise(r=>release=r),c=controller({delay:wait,failure:Object.assign(new Error('Save failed'),{status:500})});
  const row=c.state.links[0],pending=c.controls.toggle(row.id,true);
  assert.equal(c.state.busy,true);assert.equal(row.can_plan,false);
  await c.controls.toggle(row.id,true);assert.equal(c.calls.length,1);
  release();await pending;assert.equal(c.state.error,'Save failed');assert.equal(c.state.busy,false);assert.equal(row.can_plan,false);
  assert.deepEqual(c.calls[0].body,{version:row.version,shared_name:row.shared_name,private_label:row.private_label,can_plan:true});
});
test('validation errors stay next to the form in the existing error style without relationship recovery',async()=>{
  const c=controller({failure:Object.assign(new Error('Name must be plain text.'),{status:400})});
  await c.controls.submit('invite','',{email:'morgan@example.test',shared_name:'https://example.test',private_label:'',can_plan:false});
  await c.controls.action('confirm');
  const html=renderCoachSettings(c.state);
  assert.match(html,/<form data-coach-form="invite">[\s\S]*<p class="form-error" role="alert">Name must be plain text\.<\/p><button[^>]*>Invite<\/button><\/form>/);
  assert.doesNotMatch(html,/Reload relationships/);assert.equal(c.state.uncertain,false);assert.equal(c.state.conflict,false);
});
test('unknown mutation result locks resubmission until readback and never automatically retries mail',async()=>{
  const c=controller({failure:new Error('Network outcome unknown')});
  await c.controls.action('resend',c.state.invites[0].id);assert.match(c.state.confirm.text,/duplicate email/);assert.equal(c.calls.length,0);
  await c.controls.action('confirm');assert.equal(c.state.uncertain,true);
  assert.match(renderCoachSettings(c.state),/data-coach-action="refresh"[^>]*>Reload relationships</);
  await c.controls.action('resend',c.state.invites[0].id);assert.equal(c.calls.filter(c=>c.method==='POST').length,1);
  await c.controls.action('refresh');assert.equal(c.state.uncertain,false);assert.equal(c.calls.filter(c=>c.method==='POST').length,1);
  assert.doesNotMatch(renderCoachSettings(c.state),/Reload relationships/);
});
test('changed acceptance terms trigger readback and another explicit acceptance; leave confirms name and code',async()=>{
  const c=controller({failure:Object.assign(new Error('Changed'),{status:409})}),row=c.state.invitations[0];
  await c.controls.action('accept',row.id);assert.match(c.state.error,/Review the latest name and permission/);assert.equal(c.calls.filter(c=>c.method==='POST').length,1);
  assert.deepEqual(c.calls[0],{path:`coach-accept/${row.id}`,method:'POST',body:{version:1}});
  assert.equal(c.state.conflict,true);assert.doesNotMatch(renderCoachSettings(c.state),/Reload invitations|Reload relationships/);
  await c.controls.action('refresh');assert.equal(c.state.conflict,false);assert.doesNotMatch(renderCoachSettings(c.state),/Reload relationships/);
  await c.controls.action('leave',c.state.following[0].id);assert.match(c.state.confirm.text,/Sam · A2F6/);
  await c.controls.action('cancel-confirm');assert.equal(c.state.confirm,null);assert.equal(c.calls.filter(c=>c.method==='DELETE').length,0);
});
test('shell caches new code only; invitation and relationship URLs stay excluded',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.ok(SHELL_PATHS.includes('/lib/coach-ui.js'));
  for(const url of ['/api/coaches','/api/coach-inbox','/api/following','/api/coach-invites/'+crypto.randomUUID(),'/lib/coach-ui.js?name=Alex'])assert.equal(shellPath(url,'https://peakfade.test'),null);
  const app=readFileSync(new URL(previewName('../public/app.js'),import.meta.url),'utf8');
  assert.ok(app.indexOf('if(setupUI.needsSetup')<app.indexOf("if(page==='invitations')"));
  assert.match(app,/generation===dataGeneration/);assert.match(app,/invitations:incomingInvitations/);
  assert.match(app,/renderIncoming\(data\.coaching,data\.settings,words\)/);
  const code=readFileSync(new URL(previewName('../public/lib/coach-ui.js'),import.meta.url),'utf8');assert.doesNotMatch(code,/localStorage|sessionStorage|indexedDB|caches\./);
});
test('generated coach previews cover 360/390, laptop, dark Settings and all required states without scripts',()=>{
  const html=name=>readFileSync(new URL(previewName('../../preview/'+name+'.html'),import.meta.url),'utf8');
  for(const width of [360,390])for(const kind of ['empty','rows','expired','error','incoming','following','email','confirm']){
    const page=html(`coach-${kind}-${width}`);assert.match(page,new RegExp(`--preview-width:${width}px`));assert.doesNotMatch(page,/<script|\son(?:click|submit|load)=|<form\b/);
    if(kind==='rows')for(const text of ['Email sent','Email could not be sent','Email delivery unconfirmed'])assert.ok(page.includes(text));
    if(kind==='following')for(const code of ['A2F6','R9M3','K4P8'])assert.ok(page.includes(code));
    if(kind==='error'){assert.match(page,/<p class="form-error" role="alert">Name must be plain/);assert.doesNotMatch(page,/Reload relationships/);}
    if(kind==='rows'||kind==='incoming')assert.match(page,/28 Mar 2030, 12:00/);
    if(kind==='expired'){assert.match(page,/Expired: /);assert.doesNotMatch(page,/Expires:|Email sent/);}
    if(kind==='email'){assert.match(page,/does not give immediate access/);assert.match(page,/28 March 2030 at 11:00 \(UTC\)/);assert.doesNotMatch(page,/href="https:\/\/peakfade.test|<nav\b|<footer\b|class="app-shell"|class="sidebar"/);}
  }
  assert.match(html('coach-settings-laptop'),/--preview-width:1280px/);
  assert.match(html('coach-settings-360-dark'),/data-theme="dark"/);assert.match(html('coach-settings-390-dark'),/data-theme="dark"/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
