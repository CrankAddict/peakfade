import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderHome,renderJabForm,renderSettings,orderedJabSites,siteArea} from '../public/lib/render.js';
import { siteName } from '../public/lib/i18n/labels.js';
import {bindSiteManagement} from '../public/lib/jab-controller.js';
import {renderHomeWeight,renderWeight} from '../public/lib/logs-ui.js';
import {plannerFixture,withLogs,weightPreviewFixture,FIXTURE_NOW} from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const opts={now:FIXTURE_NOW};
const headings=groups=>groups.map(g=>g.label);
const ids=groups=>groups.map(g=>g.sites.map(s=>s.id));
function sitesFixture(){
  const data=withLogs(plannerFixture());
  data.sites=[['arm-r','Arm Right'],['hip','Hip Left'],['abd-r','Abdomen Lower Right'],['thigh','Thigh Left'],['solo','Single'],['abd-l','Abdomen Upper Left'],['flank','Flank Right'],['arm-l','Arm Left']].map(([id,name],position)=>({id,name,position,active:1}));
  data.jabs=[{...data.jabs[0],site_id:'abd-l'}];return data;
}
test('R1 rows use the real phone padding, tighter default spacing and trailing space',()=>{
  const css=read('../public/styles.css'),preview=read('../scripts/preview.mjs');
  assert.match(css,/main\{padding:22px 20px 18px\}/);
  assert.match(css,/\.scroll-row\{[^}]*grid-template-columns:12px minmax\(0,1fr\) 12px;gap:2px/);
  assert.match(css,/\.log-navigation\{[^}]*flex-wrap:nowrap;gap:6px;[^}]*padding:0 8px 8px 0;font-size:14px/);
  assert.doesNotMatch(css,/\.log-filters/);
  // CSS box budgets, not browser font-glyph measurements. The reserved tail is
  // part of scrollable content, so a clipped tail still activates the live cue.
  for(const [width,strip]of [[360,292],[390,322]])assert.equal(width-2*20-2*12-2*2,strip);
  assert.match(preview,/preview-scroll-theme\{[^}]*padding:20px/);
  assert.match(preview,/preview-large-text \.log-navigation\{font-size:22px\}/);
  const html=read('../../preview/logs-scroll-phone.html');
  assert.equal((html.match(/<h3>Fits<\/h3>/g)??[]).length,4);
  for(const sample of html.split('<h3>Fits</h3>').slice(1))assert.doesNotMatch(sample.split('<h3>Larger text')[0],/data-hidden-(?:start|end)="true"/);
});
test('R2 plus polish: three Entries stay visible in live and preview, with remaining rows closed',()=>{
  const data=weightPreviewFixture(),live=renderWeight(data,opts),html=read('../../preview/weight-phone.html');
  for(const page of [live,html]){
    assert.match(page,/<section class="panel weight-entries"><h2>Entries<\/h2>/);
    assert.match(page,/<div class="list-remainder" id="weight-entries-more" hidden>/);
    assert.equal((page.split('<section class="panel weight-entries">')[1].split('<div class="list-remainder"')[0].match(/<article/g)||[]).length,3);
  }
  const date=[...html.matchAll(/<article class="jab-row" data-compact-entry>([^]*?)<\/article>/g)].map(m=>m[1]).find(row=>row.includes('data-id="weight-0"'));
  assert.ok(date);assert.match(date,/<p class="entry-date">7 Feb<\/p>/);assert.doesNotMatch(date,/data-entry-zone/);
  assert.match(html,/data-entry-zone[^>]*>CET/);
  assert.equal(data.weights.filter(w=>w.date_only).length,1);assert.ok(data.weights.some(w=>!w.date_only));
});
test('P7 weight and context precede Log weight in every Now layout and keep empty and lb states',()=>{
  for(const switching of [false,true]){
    const data=withLogs(plannerFixture(switching)),html=renderHome(data,opts);
    assert.match(html,/<div class="level-heading"><h2 id="level-now">Now<\/h2><div class="home-weight"><p class="weight-now" aria-label="Latest weight">84.9\u00a0kg<\/p><p class="weight-context fine">[^<]+<\/p><button[^>]*>Log weight<\/button>/);
    assert.equal((html.match(/class="amount"/g)??[]).length,switching?2:1);
    assert.match(renderHomeWeight({...data,settings:{...data.settings,weight_unit:'lb'}},opts),/>187.2\u00a0lb<\/p>/);
    const empty=renderHomeWeight({...data,weights:[]},opts);assert.match(empty,/>Log weight<\/button>/);assert.doesNotMatch(empty,/weight-now|No weight/);
  }
  const css=read('../public/styles.css');assert.match(css,/\.level-heading\{[^}]*align-items:baseline/);assert.match(css,/\.weight-now\{font-size:22px/);assert.match(css,/h2\{font-size:20px/);assert.match(css,/\.amount\{font-size:49px/);
  for(const name of ['home-phone','switch-drugs'])assert.match(read('../../preview/'+name+'.html'),/<p class="weight-now" aria-label="Latest weight">84.9\u00a0kg<\/p><p class="weight-context fine">[^<]+<\/p><button[^>]*>Log weight<\/button>/);
});
test('P8 groups last used once, then its area, other areas in user order and Other last',()=>{
  const data=sitesFixture(),before=structuredClone(data),ordered=orderedJabSites(data,FIXTURE_NOW);
  assert.deepEqual(headings(ordered.groups),['Last used','Abdomen','Arm','Thigh','Flank','Other']);
  assert.deepEqual(ids(ordered.groups),[['abd-l'],['abd-r'],['arm-r','arm-l'],['thigh'],['flank'],['hip','solo']]);
  const html=renderJabForm(data,opts),select=html.match(/<select name="site_id"[^>]*>([^]*?)<\/select>/)[1];
  assert.equal((select.match(/value="abd-l"/g)??[]).length,1);assert.doesNotMatch(select,/ · last used|<details/);
  assert.deepEqual([...select.matchAll(/<optgroup label="([^"]+)">/g)].map(m=>m[1]),headings(ordered.groups));
  assert.deepEqual(data,before);
});
test('P8 first-word area matching handles custom and one-word names, Other stays last and groups are nonempty',()=>{
  for(const [name,area]of [['Abdomen Custom spot','Abdomen'],[' arm Upper','Arm'],['Thigh Left','Thigh'],['Flank New','Flank'],['Hip Left','Other'],['Single','Other'],['Abdomen','Other'],['Armrest Left','Other'],['Left Arm','Other']])assert.equal(siteArea(name),area,name);
  const data=sitesFixture();data.jabs[0].site_id='hip';
  let groups=orderedJabSites(data,FIXTURE_NOW).groups;
  assert.deepEqual(headings(groups),['Last used','Arm','Abdomen','Thigh','Flank','Other']);assert.deepEqual(groups.at(-1).sites.map(s=>s.id),['solo']);
  assert.ok(groups.every(g=>g.sites.length));
  data.sites=data.sites.filter(s=>s.id==='hip');groups=orderedJabSites(data,FIXTURE_NOW).groups;assert.deepEqual(headings(groups),['Last used']);
  data.jabs=[];assert.deepEqual(headings(orderedJabSites(data,FIXTURE_NOW).groups),['Other']);
  data.sites=[];assert.deepEqual(orderedJabSites(data,FIXTURE_NOW).groups,[]);
});
test('P8 first jab has no Last used group; archived saved sites remain selected in their own area',()=>{
  const data=withLogs(plannerFixture()),jab={...data.jabs[0]},saved=data.sites.find(s=>s.id===jab.site_id);
  const fresh={...data,jabs:[]};assert.deepEqual(headings(orderedJabSites(fresh,FIXTURE_NOW).groups),['Abdomen','Arm','Thigh','Flank']);
  saved.active=0;saved.name='Arm Archived';
  const groups=orderedJabSites(data,FIXTURE_NOW,jab.site_id).groups;
  assert.ok(groups.find(g=>g.label==='Arm').sites.some(s=>s.id===saved.id));
  const html=renderJabForm(data,{...opts,jab});assert.ok(html.includes(`<option value="${saved.id}" selected>Arm Archived</option>`));
  assert.ok(!orderedJabSites(data,FIXTURE_NOW).sites.some(s=>s.id===saved.id));
  const activeLast=data.jabs.find(j=>data.sites.some(s=>s.id===j.site_id&&s.active));
  data.jabs.unshift({...jab,id:'future',site_id:data.sites.at(-1).id,occurred_at:'2099-01-01T12:00:00Z'});
  assert.equal(orderedJabSites(data,FIXTURE_NOW).lastId,activeLast.site_id);
});
test('P8 Manage sites is directly below each native field and empty-state link has the same expanded destination',()=>{
  const data=withLogs(plannerFixture());
  for(const extra of [{},{jab:data.jabs[0]},{occurrence:{...data.jabs[0],at:FIXTURE_NOW,medication_id:'ozempic'}}]){
    // site-guide-1: "Where is this?" shares the row, before Manage sites.
    const html=renderJabForm(data,{...opts,...extra});assert.match(html,/<\/select><\/label><p class="fine"><a href="#sources\/injection-sites" data-site-guide>Where is this\?<\/a><span aria-hidden="true"> · <\/span><a href="#settings\/sites" data-manage-sites>Manage sites<\/a><\/p>/);
  }
  assert.match(renderJabForm({...data,sites:[]},opts),/No active sites\. <a href="#settings\/sites" data-manage-sites>Add a site in Settings\.<\/a>/);
  assert.match(renderSettings(data,{...opts,sitesOpen:true}),/<details id="injection-sites" open>/);
  assert.match(renderSettings(data,opts),/<details id="injection-sites">/);
});
test('P8 leaving after any input or change asks, cancel keeps the dialog and values, accept navigates',()=>{
  for(const type of [null,'input','change']){
    const handlers={},formHandlers={},form={value:'typed dose',addEventListener:(n,fn)=>formHandlers[n]=fn};let asked=0,navigated=0,accept=false;
    const dialog={open:true,querySelector:()=>form,addEventListener:(n,fn)=>handlers[n]=fn,close(){this.open=false;}};
    bindSiteManagement(dialog,{navigate:()=>navigated++,confirmLeave:()=>{asked++;return accept;}});
    if(type)formHandlers[type]();
    const event={preventDefault(){},target:{closest:()=>({})}};handlers.click(event);
    assert.equal(asked,type?1:0);assert.equal(dialog.open,Boolean(type));assert.equal(navigated,type?0:1);assert.equal(form.value,'typed dose');
    if(type){accept=true;handlers.click(event);assert.equal(dialog.open,false);assert.equal(navigated,1);}
  }
});
test('P8 static jab preview lists the same ordered groups and sites as its native picker',()=>{
  const html=read('../../preview/log-jab.html'),block=html.match(/<section class="panel preview-site-options">([^]*?)<\/section>/)[1];
  assert.match(block,/Injection site options \(static preview\)/);assert.match(block,/Every group is shown; nothing folds\./);
  const groups=orderedJabSites(withLogs(plannerFixture()),FIXTURE_NOW).groups;
  assert.deepEqual([...block.matchAll(/<h3>([^<]+)<\/h3>/g)].map(m=>m[1]),headings(groups));
  // Round 5 part 2a (135a): the picker names the default sites by their display name (the navel names), so the list does.
  assert.deepEqual([...block.matchAll(/<li>([^<]+)<\/li>/g)].map(m=>m[1]),groups.flatMap(g=>g.sites.map(s=>siteName(s))));
  const picker=/<select name="site_id"[\s\S]*?<\/select>/.exec(renderJabForm(withLogs(plannerFixture()),{now:FIXTURE_NOW}))[0];
  for(const [,name] of block.matchAll(/<li>([^<]+)<\/li>/g))assert.ok(picker.includes('>'+name+'</option>'),name);
  assert.match(html,/data-manage-sites data-preview-link>Manage sites<\/span>/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
