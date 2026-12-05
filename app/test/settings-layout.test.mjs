import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { renderSettings,SETTINGS_TABS } from '../public/lib/render.js';
import { renderTextSettings } from '../public/lib/planner-ui.js';
import { renderCoachSettings } from '../public/lib/coach-ui.js';
import { renderKeySettings,keyController,PEOPLE_LABEL,PEOPLE_HELP } from '../public/lib/api-keys-ui.js';
import { settingsLayoutFixture,renderSettingsLayoutPreview,SETTINGS_LAYOUT_VARIANTS,SETTINGS_TAB_VARIANTS,SETTINGS_LAYOUT_NOW } from '../scripts/settings-layout-fixtures.mjs';
import { modeFixture } from '../scripts/coach-mode-fixtures.mjs';
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
const now=SETTINGS_LAYOUT_NOW,page=kind=>renderSettingsLayoutPreview({kind});
// Direct children of the Settings page wrapper, from the rendered markup.
const VOID=new Set(['input','br','img','meta','link','hr','source','col','wbr']);
function children(html,open){
  const start=html.indexOf(open);assert.ok(start>=0,open);
  const out=[];let depth=0;
  for(const m of html.slice(start).matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/g)){
    const [tag,close,name,attrs]=m;if(!close&&(VOID.has(name)||attrs.endsWith('/')))continue;
    if(close){depth--;if(depth===0)break;continue;}
    if(depth===1)out.push({tag:name,attrs,at:start+m.index,open:tag});
    depth++;
  }
  return out;
}
const firstHeading=(html,child)=>html.slice(child.at+child.open.length).match(/^<(h[1-4])\b[^>]*>([^<]*)/)?.slice(1);
// Settings tabs: each section's tab and its order there (Garmin is off in these fixtures).
const TAB_SECTIONS={general:['Time &amp; display','Profile','Install Peakfade'],reminders:['Reminders and notifications'],medicines:['Medicines and lists'],connections:['Measurements and sources','Keys and AI connections','Coaching'],report:['Report for your doctor or coach'],account:['Account','Your data','Support']};
test('Settings tabs are the page wrapper children; each tab holds its sections, each opening with its h2, in one fixed order',()=>{
  for(const kind of ['owner','empty','key-form','key-saved']){
    const html=page(kind),top=children(html,'<div class="page-layout page-settings">');
    assert.equal(top[0].open,'<header class="page-heading">');
    const open=kind.startsWith('key-')?'connections':'general';
    assert.deepEqual(top.slice(1).map(t=>t.open),Object.keys(TAB_SECTIONS).map(tab=>`<div class="settings-tab" id="settings-tab-${tab}" data-settings-tab="${tab}"${tab===open?'':' hidden'}>`),kind);
    for(const [tab,headings] of Object.entries(TAB_SECTIONS)){
      const sections=children(html,`<div class="settings-tab" id="settings-tab-${tab}"`);
      for(const s of sections){assert.match(s.open,/^<(section class="panel[ "]|div class="settings-shared")/,s.open);assert.equal(firstHeading(html,s)?.[0],'h2',s.open);}
      assert.deepEqual(sections.map(s=>firstHeading(html,s)[1]),headings,`${kind} ${tab}`);
    }
  }
});
test('Blocks inside a section use h3, list collapsibles share one block and rows sit below their block',()=>{
  const html=page('owner'),shared=children(html,'<div class="settings-shared"');
  assert.deepEqual(shared.map(c=>c.open.match(/class="([^"]+)"/)?.[1]??c.tag),['h2','panel custom-medications','settings-lists','panel medicine-models','panel phase-text-settings']);
  assert.deepEqual(children(html,'<div class="settings-lists">').map(c=>html.slice(c.at,c.at+100).match(/<details id="([^"]+)"/)[1]),['injection-sites','custom-effects','standard-effects']);
  assert.match(html,/<section class="panel"><details id="injection-sites">/);
  assert.match(html,/<section class="panel phase-text-settings"><h2>Phase texts<\/h2>/);
  const coaching=children(html,'<section class="panel coaching-group" id="coaching">');
  assert.equal(coaching[0].open,'<h2 id="coaching-title" tabindex="-1">');
  assert.equal(firstHeading(html,coaching.find(c=>c.open.includes('coach-section')))[0],'h3');
  assert.equal((html.match(/<article class="coach-row"><h4>/g)??[]).length,2);assert.doesNotMatch(html,/<article class="coach-row"><h3>/);
  for(const block of ['Custom medications','Medicine model details','Coach','Your request usage','Download your data','Backup email'])assert.match(html,new RegExp(`<h3>${block}</h3>`));
  // Coach view keeps the same Medicines and lists structure.
  const watch=renderSettings(modeFixture('watch'),{now,extra:renderTextSettings(modeFixture('watch'))});
  assert.match(watch,/<div class="settings-lists"><section class="panel"><details id="injection-sites">/);assert.doesNotMatch(watch,/id="api-keys"|id="measurements"|id="account"/);
});
test('Anchors, ids and focus targets stay unique and in place',()=>{
  const html=page('owner');
  for(const id of ['reminders','reminder-plans','medicines-lists-title','injection-sites','custom-effects','standard-effects','coaching','coaching-title','coach-settings','api-keys','api-connect-guide','measurements','install-app','account','account-confirm-help'])assert.equal((html.match(new RegExp(` id="${id}"`,'g'))??[]).length,1,id);
  assert.match(html,/<h2 id="coaching-title" tabindex="-1">Coaching<\/h2>/);assert.match(html,/<section class="panel api-keys" id="api-keys"><h2 tabindex="-1">Keys and AI connections<\/h2>/);
  assert.match(html,/<section class="panel sign-out-panel" id="account"><h2>Account<\/h2>/);
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
});
test('CSS gives sections the thick line and blocks and rows the thin line, all scoped to Settings',()=>{
  // Settings tabs: each rule covers a section in a tab and, as before, one placed directly in the page.
  const start=css.indexOf('.page-settings>.panel,.page-settings>.settings-shared,.page-settings>.settings-tab>.panel,.page-settings>.settings-tab>.settings-shared{');assert.ok(start>0);
  const added=css.slice(start);
  assert.match(added,/^\.page-settings>\.panel,\.page-settings>\.settings-shared,\.page-settings>\.settings-tab>\.panel,\.page-settings>\.settings-tab>\.settings-shared\{\/\*[^*]*\*\/border-top:2px solid var\(--muted\);margin:32px 0 0;padding:16px 0 0\}/);
  // Each tab's first section has no top margin, and its last one the closing space.
  assert.match(added,/\n\.page-settings>\.page-heading\+:is\(\.panel,\.settings-shared\),\.page-settings>\.settings-tab>:first-child\{margin-top:0\}\n\.page-settings>:is\(\.panel,\.settings-shared\):last-child,\.page-settings>\.settings-tab>:is\(\.panel,\.settings-shared\):last-child\{padding-bottom:24px\}\n/);
  assert.match(added,/\.page-settings :is\(\.your-data,\.sign-out-panel\)>h3\{border-top:1px solid var\(--border\);margin:24px 0 0;padding:16px 0 0\}/);
  assert.match(added,/\.page-settings \.panel details\{border-top:1px solid var\(--border\);padding:4px 0\}/);
  // Lines 2type (Daniel 57885): list rows and collapsible links no longer use the faint hairline.
  assert.doesNotMatch(added,/color-mix|var\(--hover\)/);
  assert.match(added,/@media\(min-width:761px\)\{[^@]*font-size:24px/);
  // Every selector in the added rules starts inside the Settings page wrapper.
  const selectors=[...added.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{(?=[^{}]*\})/g)].map(m=>m[1].trim()).filter(s=>!s.startsWith('@')).flatMap(s=>s.split(/,(?![^(]*\))/));
  assert.ok(selectors.length>20);for(const s of selectors)assert.match(s.trim(),/^\.page-settings(?:[>\s]|$)/,s);
  assert.doesNotMatch(added,/\.page-settings>section:nth-of-type|\.page-settings>section:has\(form|[;{]order:|box-shadow/);
});
test('New key opens the form; the form submit alone says Create key',async()=>{
  const data=settingsLayoutFixture('owner'),state=data.api_keys,calls=[];
  const list=renderKeySettings(state,data.settings,{now});
  assert.match(list,/<button type="button" data-key-action="create">New key<\/button>/);assert.doesNotMatch(list,/Create key|data-key-form/);
  const controller=keyController({state,redraw:()=>{},api:async(...args)=>{calls.push(args);return state.model;}});
  await controller.action('create');assert.equal(state.mode,'create');assert.equal(calls.length,0);
  const form=renderKeySettings(state,data.settings,{now});
  assert.match(form,/<form data-key-form><h3>New key<\/h3>/);assert.match(form,/<button class="primary">Create key<\/button>/);
  assert.equal((form.match(/Create key/g)??[]).length,1);assert.doesNotMatch(form,/data-key-action="create"/);
  await controller.action('cancel');assert.equal(state.mode,'list');assert.match(renderKeySettings(state,data.settings,{now}),/>New key<\/button>/);
});
test('Whose data: same label and help in the create form, key rows and the Save your key now summary',async()=>{
  assert.equal(PEOPLE_LABEL,'Whose data');
  assert.equal(PEOPLE_HELP,'Your data, plus any coaching client who has allowed API/AI access for you as their coach. New clients are never added to a key automatically.');
  const form=page('key-form');
  assert.match(form,/<fieldset class="key-people" aria-describedby="key-people-help"><legend>Whose data this key can reach<\/legend><label><input type="checkbox" name="people" value="self" checked> Your data<\/label><label><input type="checkbox" name="people" value="coach:example"> Morgan<\/label><\/fieldset><p class="fine" id="key-people-help">Your data, plus any coaching client/);
  assert.doesNotMatch(form,/<legend>People<\/legend>|Only currently allowed coaching clients|New people are never added/);
  const rows=page('owner');
  // i18n-4-2 (90b): the names are joined with the language's "and".
  assert.match(rows,/API key · ending 7c2a40<br>Whose data: Your data and Morgan<\/p>/);assert.match(rows,/AI connection · chatgpt\.com<br>Whose data: Your data<\/p>/);
  const none=settingsLayoutFixture('owner');none.api_keys.model.grants[1].people=[];
  assert.match(renderKeySettings(none.api_keys,none.settings,{now}),/Whose data: No selected people available<\/p>/);
  assert.match(page('key-saved'),/<dt>Whose data<\/dt><dd>Your data and Morgan<\/dd>/);assert.doesNotMatch(page('key-saved'),/<dt>People<\/dt>/);
  // The live create path builds the same summary from the submitted contexts.
  const fresh=settingsLayoutFixture('empty');fresh.api_keys.model.available_people=settingsLayoutFixture('owner').api_keys.model.available_people;
  const controller=keyController({state:fresh.api_keys,redraw:()=>{},api:async(_,method)=>{if(method)return {id:'new-key',key:'pfk_DEMO_NOT_A_REAL_KEY'};throw new Error('Read unavailable');}});
  await controller.create({name:'Evening Shortcut',can_read:true,can_write:false,can_delete:false,people:['self','coach:example'],expiry_date:''});
  assert.match(renderKeySettings(fresh.api_keys,fresh.settings,{now}),/<dt>Whose data<\/dt><dd>Your data and Morgan<\/dd>/);
});
test('Row checkboxes still change rights and can pause a key',async()=>{
  const data=settingsLayoutFixture('owner'),state=data.api_keys,calls=[];
  const html=renderKeySettings(state,data.settings,{now});
  assert.match(html,/<input type="checkbox" name="can_write" checked data-key-right="example">/);assert.match(html,/<input type="checkbox" name="can_read" checked data-key-right="reader">/);
  const controller=keyController({state,redraw:()=>{},api:async(path,method,body)=>{calls.push({path,method,body});const grants=state.model.grants.map(g=>g.id===path.split('/')[1]?{...g,...body,version:g.version+1}:g);return {...state.model,grants};}});
  await controller.rights('example','can_write',false);
  assert.deepEqual(calls[0],{path:'access-grants/example',method:'PUT',body:{version:1,can_read:false,can_write:false,can_delete:false}});
  assert.match(renderKeySettings(state,data.settings,{now}),/<h3>Morning Shortcut<\/h3><p class="fine">Paused: no permissions<\/p>/);
  await controller.rights('example','can_read',true);assert.deepEqual(calls[1].body,{version:2,can_read:true,can_write:false,can_delete:false});
  assert.doesNotMatch(renderKeySettings(state,data.settings,{now}).match(/data-key-row="example">[\s\S]*?<\/article>/)[0],/Paused/);
});
test('Empty owner keeps every empty state inside the same sections',()=>{
  const html=page('empty');
  for(const text of ['No custom medications.','You have no coaches yet.','No keys or AI connections yet. Create a key for your own script, device or Shortcut, or connect an AI service.','No values received.','No weight logged','No backup email.'])assert.ok(html.includes(text),text);
  assert.match(html,/data-key-action="create">New key<\/button>/);assert.doesNotMatch(html,/class="key-row"|class="coach-row"/);
});
test('Coach link API/AI help says the coach can include the data in their own keys',()=>{
  const data=settingsLayoutFixture('owner'),on=renderCoachSettings(data.coaching,data.settings,{now,apiEnabled:true});
  assert.match(on,/> Allow API\/AI access<\/label><\/div><p class="fine">This coach can include your shared data in their own keys and AI connections, within their existing role\.<\/p>/);
  data.coaching.links[0].allow_api=false;assert.match(renderCoachSettings(data.coaching,data.settings,{now,apiEnabled:true}),/<p class="fine">Peakfade app only\. API\/AI access is off\.<\/p>/);
  assert.doesNotMatch(on,/selected keys and AI connections can use/);
});
test('24 Settings layout previews cover 390, 768 and 1440 in both themes and stay inert',()=>{
  assert.equal(SETTINGS_LAYOUT_VARIANTS.length,24);
  const directory=new URL('../../preview/',import.meta.url),names=new Set(readdirSync(directory));
  for(const v of SETTINGS_LAYOUT_VARIANTS){
    assert.ok(names.has(v.name+'.html'),v.name);const html=readFileSync(new URL(v.name+'.html',directory),'utf8');
    assert.match(html,new RegExp(`--preview-width:${v.width}px`));assert.match(html,new RegExp(`data-theme="${v.theme}"`));
    assert.doesNotMatch(html,/<script\b|<form\b|\shref="[#/]|undefined|NaN/);assert.equal((html.match(/<h1\b/g)??[]).length,1);
    assert.match(html,/class="page-layout page-settings"/);assert.match(html,/\.page-settings>\.panel,\.page-settings>\.settings-shared,\.page-settings>\.settings-tab>\.panel,\.page-settings>\.settings-tab>\.settings-shared\{/);
    assert.equal(/pfk_DEMO_NOT_A_REAL_KEY/.test(html),v.kind==='key-saved');
    // Owner and empty open on General; the key states on Connections, with the Settings menu marking it.
    const open=v.kind.startsWith('key-')?'connections':'general';
    assert.match(html,new RegExp(`data-settings-tab="${open}">`));assert.equal((html.match(/data-settings-tab="[a-z]+" hidden>/g)??[]).length,5);
    assert.match(html,new RegExp(`<span aria-current="page" data-preview-link>${open==='general'?'General':'Connections'}</span>`));
    if(v.kind==='key-form')assert.match(html.split('data-settings-tab="connections">')[1],/Whose data this key can reach/);
    if(v.kind==='owner')assert.match(html,/AI connection · chatgpt\.com/);
  }
});
test('10 Settings tab previews: each tab but Report (previews/report/10) at 390 and 1440, opened with the Logbook menu look and inert',()=>{
  assert.equal(SETTINGS_TAB_VARIANTS.length,10);
  const directory=new URL('../../preview/',import.meta.url),names=new Set(readdirSync(directory));
  const headings={general:['Time &amp; display','Profile','Install Peakfade'],reminders:['Reminders and notifications'],medicines:['Medicines and lists','Phase texts'],connections:['Garmin','Measurements and sources','Keys and AI connections','Coaching'],account:['Account','Your data','Support']};
  for(const v of SETTINGS_TAB_VARIANTS){
    assert.equal(v.name,`settings-tab-${v.tab}-${v.width}`);assert.ok([390,1440].includes(v.width));
    assert.ok(names.has(v.name+'.html'),v.name);const html=readFileSync(new URL(v.name+'.html',directory),'utf8');
    assert.match(html,new RegExp(`--preview-width:${v.width}px`));assert.match(html,/data-theme="light"/);
    assert.doesNotMatch(html,/<script\b|<form\b|\shref="[#/]|undefined|NaN/);assert.equal((html.match(/<h1\b/g)??[]).length,1);
    // The Settings menu sits where the Logbook menu does: first in the page body, in the same scroll row.
    assert.match(html,/<div class="main-body"><div class="scroll-row" data-scroll-row data-hidden-start="false" data-hidden-end="false"><span class="scroll-cue scroll-start" aria-hidden="true">←<\/span><nav class="log-navigation settings-navigation" data-scroll-strip data-settings-nav aria-label="Settings">/);
    assert.equal((html.match(/aria-current="page" data-preview-link>/g)??[]).length,2,'main menu Settings and this tab');
    const label=SETTINGS_TABS.find(([id])=>id===v.tab)[1];assert.match(html,new RegExp(`<span aria-current="page" data-preview-link>${label}</span>`));
    const shown=html.split(`data-settings-tab="${v.tab}">`)[1].split('<div class="settings-tab"')[0];
    assert.deepEqual([...shown.matchAll(/<h2(?: [^>]*)?>([^<]+)<\/h2>/g)].map(m=>m[1]),headings[v.tab],v.name);
    assert.equal((html.match(/data-settings-tab="[a-z]+" hidden>/g)??[]).length,5);
    assert.match(html,/\.page-settings>\.settings-tab\[hidden\]\{/);
  }
});
