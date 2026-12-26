import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { renderSupport, newSupportDraft, collectAppDetails, bindSupport } from '../public/lib/support-ui.js';
import { SUPPORT_TOPICS, SUPPORT_FAILED, SUPPORT_LIMITED, SUPPORT_NOTE, appDetailsText, DETAIL_KEYS } from '../public/lib/support.js';
import { renderSettings, shell, footer, pageTitle } from '../public/lib/render.js';
import { renderDeleteDialog } from '../public/lib/logs-ui.js';
import { renderSources } from '../public/lib/sources.js';
import { renderLogin } from '../public/lib/login-ui.js';
import { createApiClient } from '../public/lib/session.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { oralFixture } from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const details=()=>collectAppDetails({userAgent:'Mozilla/5.0 (Android) Firefox/135.0',screen:{width:390,height:844},installed:true,theme:'dark',timezone:'Europe/Copenhagen'});
const state=changes=>({...newSupportDraft(),details:details(),...changes});

test('Support form has ordered topics without default, no email input, explicit opt-in and escaped retained text',()=>{
  assert.deepEqual(Object.entries(SUPPORT_TOPICS),[['feature','Feature request'],['bug','Bug report'],['privacy','Data & privacy'],['general','General']]);
  const html=renderSupport('a&b@example.test',state());assert.match(html,/<h1>Support<\/h1>/);assert.match(html,/Replies and a copy of your message are sent to a&amp;b@example.test\./);assert.doesNotMatch(html,/You also get a copy/);assert.doesNotMatch(html,/name="email"/);
  assert.match(html,/<option value="" selected>Choose a topic/);assert.equal((html.match(/ selected/g)??[]).length,1);
  assert.match(html,/What is it about\?/);assert.match(html,/type="checkbox" name="include_app_details"[^>]*>/);assert.doesNotMatch(html,/ checked/);
  assert.ok(html.includes(appDetailsText(details())));assert.ok(html.includes(SUPPORT_NOTE.replaceAll("'",'&#39;'))||html.includes(SUPPORT_NOTE));
  assert.match(html,/id="support-count"[^>]* hidden/);assert.match(html,/mailto:support@peakfade.com/);
  const kept=renderSupport('a@example.test',state({topic:'bug',message:'<script>alert(1)</script>',includeDetails:true,error:'Please try again.'}));
  assert.match(kept,/value="bug" selected/);assert.match(kept,/ checked/);assert.match(kept,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);assert.doesNotMatch(kept,/<script/);
  const near=renderSupport('a@example.test',state({message:'x'.repeat(3999)}));assert.match(near,/3,999 \/ 4,000 characters/);assert.doesNotMatch(near,/id="support-count"[^>]* hidden/);
});
test('app details collect only approved fields and coarse browser/OS values, never raw agent or health/URL inputs',()=>{
  const d=collectAppDetails({userAgent:'Mozilla/5.0 (Android PRIVATE_HEALTH_MARKER) Firefox/135.0',screen:{width:390,height:844,colorDepth:24},installed:true,theme:'dark',timezone:'Europe/Copenhagen',logs:['private'],url:'private',weights:[1]});
  assert.deepEqual(Object.keys(d),DETAIL_KEYS);assert.doesNotMatch(JSON.stringify(d),/PRIVATE|private|colorDepth|logs|weights|url/);assert.equal(d.browser,'Firefox');assert.equal(d.os,'Android');
  for(const [userAgent,browser,os] of [['Chrome/131.0 Edg/131.1 Windows','Edge','Windows'],['iPhone Version/18.1 Mobile Safari/605.1','Safari','iOS'],['Macintosh Chrome/131.0 OPR/115.0','Opera','macOS'],['Android SamsungBrowser/27.0 Chrome/125.0','Samsung Internet','Android'],['CrOS Chrome/131.0','Chrome','ChromeOS'],['Linux unknown','Unknown browser','Linux']]){
    const value=collectAppDetails({userAgent});assert.equal(value.browser,browser);assert.equal(value.os,os);assert.equal(value.display_mode,'browser tab');
  }
  const unknown=collectAppDetails();assert.equal(unknown.browser,'Unknown browser');assert.equal(unknown.os,'Unknown OS');assert.equal(unknown.screen_width,0);
});
test('sent/failed/pending states replace the form and do not offer duplicate submission',()=>{
  for(const email_state of ['sent','failed','sending','pending']){
    const html=renderSupport('alex@example.test',state({saved:{id:'reference',email_state}}));assert.doesNotMatch(html,/<form|<textarea|name="topic"/);
    if(email_state==='sent'){assert.match(html,/Thanks\. Your message is sent\. We reply to alex@example.test\./);assert.match(html,/Write another message/);assert.doesNotMatch(html,/data-support-retry/);}
    else{assert.match(html,/Try again/);assert.doesNotMatch(html,/data-support-new/);}
    if(email_state==='failed')assert.ok(html.includes(SUPPORT_FAILED.replaceAll("'",'&#39;'))||html.includes(SUPPORT_FAILED));
  }
});
test('Settings, signed-in footer and Support title work in both modes; signed-out content has no form/link',()=>{
  const data=oralFixture();
  for(const auth_mode of ['access','own']){
    const html=renderSettings({...data,auth_mode,account_email:'alex@example.test'});assert.match(html,/<h2>Support<\/h2>/);assert.match(html,/href="#support">Support page/);
    // Settings tabs: the Account tab lists Account, Your data, then Support.
    if(auth_mode==='own')assert.ok(html.indexOf('<h2>Account</h2>')<html.indexOf('<h2>Your data</h2>')&&html.indexOf('<h2>Your data</h2>')<html.indexOf('<h2>Support</h2>'));
    else assert.doesNotMatch(html,/<h2>Account<\/h2>/);
  }
  assert.match(footer(),/href="#support">Support/);assert.doesNotMatch(footer(false),/href="#support"/);assert.match(footer(false),/mailto:support@peakfade.com/);
  assert.doesNotMatch(renderLogin(),/support-form|href="#support"/);assert.doesNotMatch(shell('Signed out','home',{signedIn:false}),/href="#support"/);
  const tip = '<a href="https://ko-fi.com/peakfade" target="_blank" rel="noopener noreferrer">Tip on Ko-fi</a>';
  for (const signedIn of [true, false]) {
    const links = footer(signedIn);
    assert.equal(links.split(tip).length, 2);
    assert.ok(links.includes('>support@peakfade.com</a></span><span>' + tip));
  }
  const support = renderSupport('alex@example.test');
  assert.equal(support.split(tip).length, 2);
  assert.ok(support.indexOf('<h2>Leave a tip</h2>') > support.indexOf('Support cannot restore accounts.'));
  assert.doesNotMatch(support.match(/<form\b[\s\S]*?<\/form>/)[0], /ko-fi/i);
  assert.equal(pageTitle('Support'),'Support · Peakfade');const app=read('../public/app.js');assert.match(app,/document.title=pageTitle\(words.t\('settings.support.title'\),'',words\)/);assert.match(app,/renderSupport\(data.account_email,supportDraft,\{i18n:words\}\)/);assert.match(app,/supportDraft=null/);
  assert.match(renderDeleteDialog('entries'),/Your support messages stay/);assert.match(renderDeleteDialog('account'),/support messages are removed[\s\S]*Emails already sent remain/);
  const sources=renderSources(data).split('<h3>Support messages</h3>')[1];assert.match(sources,/database in the EU and sent by email through SMTP2GO to Peakfade/);assert.match(sources,/Checked 13 Nov 2026/);assert.doesNotMatch(sources,/Proton|Gmail|inbox in the EU/i);
});
function element(values={}) {
  return {handlers:{},focus(){this.focused=true;},addEventListener(type,fn){this.handlers[type]=fn;},async fire(type){return this.handlers[type]?.({preventDefault(){}});},...values};
}
function controller({draft=state(),api=async()=>({id:'stored',email_state:'sent'}),canSubmit=()=>true}={}) {
  const form=element({elements:{topic:{value:draft.topic},message:{value:draft.message},include_app_details:{checked:draft.includeDetails}}});
  const controls={'#support-form':form,'#support-count':element(),'#support-error':element(),'[data-support-retry]':element(),'[data-support-new]':element(),'[data-support-result]':element(),'[name="topic"]':element()};
  const host={querySelector:selector=>controls[selector]??null},calls=[];
  bindSupport(host,{state:draft,api:async(...args)=>{calls.push(structuredClone(args));return api(...args);},redraw(){},canSubmit,uuid:()=> '00000000-0000-4000-8000-000000000001'});
  return {draft,form,controls,calls};
}
test('controller validates and counts locally, retains text on rejection, and sends details only with consent',async()=>{
  const h=controller({api:async()=>{throw Object.assign(new Error(SUPPORT_LIMITED),{status:429});}});
  h.form.elements.message.value='Help';await h.form.fire('submit');assert.equal(h.calls.length,0);assert.equal(h.controls['#support-error'].textContent,'Choose a topic.');
  h.form.elements.topic.value='bug';await h.form.fire('submit');assert.equal(h.controls['#support-error'].textContent,'Write at least 10 characters.');
  h.form.elements.message.value='x'.repeat(4001);await h.form.fire('submit');assert.equal(h.calls.length,0);assert.match(h.controls['#support-error'].textContent,/4,000/);
  h.form.elements.message.value='  Please help with Settings.  ';await h.form.fire('submit');assert.equal(h.calls.length,1);assert.equal(h.calls[0][2].message,'Please help with Settings.');assert.ok(!Object.hasOwn(h.calls[0][2],'app_details'));assert.equal(h.draft.message,'  Please help with Settings.  ');assert.equal(h.draft.topic,'bug');assert.equal(h.draft.uncertain,false);assert.equal(h.draft.error,SUPPORT_LIMITED);
  h.form.elements.message.value='x'.repeat(3500);await h.form.fire('input');assert.equal(h.controls['#support-count'].hidden,false);assert.match(h.controls['#support-count'].textContent,/3,500/);
  const opted=controller({draft:state({topic:'general',message:'Please help with Settings.',includeDetails:true})});await opted.form.fire('submit');assert.deepEqual(opted.calls[0][2].app_details,details());assert.equal(opted.draft.saved.email_state,'sent');assert.equal(opted.draft.message,'');
  await opted.controls['[data-support-new]'].fire('click');assert.equal(opted.draft.saved,null);assert.equal(opted.draft.topic,'');assert.equal(opted.draft.includeDetails,false);
});
test('uncertain submission retries identical immutable payload and reference, then failed-email retry uses the stored route',async()=>{
  let n=0;const h=controller({draft:state({topic:'bug',message:'Please help with Settings.'}),api:async()=>{if(!n++)throw new Error('Unknown outcome');return {id:'stored-id',email_state:'failed'};}});
  await h.form.fire('submit');assert.equal(h.draft.uncertain,true);const html=renderSupport('alex@example.test',h.draft);assert.match(html,/readonly/);assert.match(html,/Try again/);
  h.form.elements.message.value='A later edit cannot change a frozen request';await h.form.fire('input');await h.form.fire('submit');assert.deepEqual(h.calls[0],h.calls[1]);assert.equal(h.draft.saved.email_state,'failed');
  await h.controls['[data-support-retry]'].fire('click');assert.deepEqual(h.calls[2],['support/stored-id','POST',{}]);assert.equal(h.draft.message,'');
});
test('double-submit and non-ready sessions do not send; error status metadata leaves existing session behavior intact',async()=>{
  let resolve;const h=controller({draft:state({topic:'bug',message:'Please help with Settings.'}),api:()=>new Promise(r=>{resolve=r;})});
  const pending=h.form.fire('submit');await h.form.fire('submit');assert.equal(h.calls.length,1);resolve({id:'stored',email_state:'sent'});await pending;
  const blocked=controller({draft:state({topic:'bug',message:'Please help with Settings.'}),canSubmit:()=>false});await blocked.form.fire('submit');assert.equal(blocked.calls.length,0);
  const client=createApiClient({fetch:async()=>Response.json({error:SUPPORT_LIMITED},{status:429})});await assert.rejects(()=>client.api('support','POST',{}),error=>error.status===429&&error.message===SUPPORT_LIMITED);assert.equal(client.status,'ready');
});
test('2430 previews include nine Support states, both themes, 360px forms, shared details, title and footer; source keeps sizing scoped',()=>{
  const names=readdirSync(new URL(previewName('../../preview/'),import.meta.url));assert.equal(names.length,2430);
  const variants=['support-phone','support-desktop','support-dark-phone','support-dark-desktop','support-details-phone','support-error-phone','support-sent-phone','support-failed-phone','support-limited-phone'];
  for(const name of variants){const html=read('../../preview/'+name+'.html');assert.match(html,/<title>Support · Peakfade<\/title>/);assert.equal((html.match(/<h1\b/g)??[]).length,1);assert.doesNotMatch(html,/<script|<form\b|src="https?:/);assert.match(html,new RegExp('--preview-width:'+(name.endsWith('desktop')?'1280':'360')+'px'));assert.match(html,new RegExp('data-theme="'+(name.includes('dark')?'dark':'light')+'"'));assert.match(html,/>Support<\/span>/);}
  assert.match(read('../../preview/support-details-phone.html'),/checked/);assert.match(read('../../preview/support-error-phone.html'),/>Help<\/textarea>/);assert.match(read('../../preview/support-limited-phone.html'),/Could the app remember/);
  assert.match(read('../../preview/settings-phone.html'),/<h2>Support<\/h2>/);assert.match(read('../../preview/settings-desktop.html'),/<h2>Support<\/h2>/);
  const css=read('../public/styles.css');assert.match(css,/\.support-page\{width:100%;max-width:720px;margin:0 auto;min-width:0;overflow-wrap:anywhere\}/);assert.match(css,/\.support-check input\{width:auto/);assert.match(css,/\.support-page \.support-check\{margin:-10px 0 0;padding-top:19px\}/);assert.doesNotMatch(css.match(/\.support[^\n]+/)[0],/font-size:(?:[0-9]|1[0-3])px/);
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.ok(SHELL_PATHS.includes('/lib/support.js'));assert.ok(SHELL_PATHS.includes('/lib/support-ui.js'));assert.ok(!SHELL_PATHS.some(path=>path.startsWith('/api/')));
});
import { previewName } from '../scripts/recap-fixtures.mjs';
