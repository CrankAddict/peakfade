import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { GUIDE_POINTS, guideNumber, guideDrawing, siteGuide, renderSiteGuideDialog, openSiteGuide } from '../public/lib/site-guide.js';
import { renderJabForm } from '../public/lib/render.js';
import { renderSites } from '../public/lib/settings-ui.js';
import { renderSources, sourceTarget, REFERENCES, SITE_FACTS } from '../public/lib/sources.js';
import { siteGuideSources } from '../public/lib/jab-controller.js';
import { DEFAULT_SITES, MEDICATIONS } from '../public/lib/catalog.js';
import { CATALOGS } from '../public/lib/i18n/labels.js';
import { english } from '../public/lib/i18n/translator.js';
import { EN } from '../public/lib/i18n/en/index.js';
import { SHELL_PATHS, SHELL_VERSION } from '../public/lib/shell-cache.js';
import { MiniDocument, choose } from './mini-dom.mjs';
import { textWidth } from './weight-trend-fixtures.mjs';
import { plannerFixture, withLogs, oralFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';

// site-guide-1 (Daniel, 18 Dec 2026; design peakfade-site-guide-design-20261218 with Daniel's S1 to S3). A numbered
// drawing of the 14 default sites and its list: "Where is this?" in Log dose and Edit dose, "Where is each site?" in
// Settings > Medicines > Injection sites, and an Injection sites section in Facts and sources after Phases.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const data=()=>withLogs(plannerFixture());
const markers=html=>[...html.matchAll(/<g class="sg-marker( sg-chosen)?">[\s\S]*?>(\d+)<\/text><\/g>/g)].map(m=>[Number(m[2]),Boolean(m[1])]);
const items=html=>[...html.matchAll(/<li( aria-current="true")?><span class="site-guide-number">(\d+)<\/span><span><strong>([^<]*)<\/strong> <span class="muted">([^<]*)<\/span><\/span><\/li>/g)].map(m=>({n:Number(m[2]),current:Boolean(m[1]),name:m[3],where:m[4]}));
const NAMES=['Abdomen Upper Left','Abdomen Above Navel','Abdomen Upper Right','Abdomen Right of Navel','Abdomen Lower Right','Abdomen Below Navel','Abdomen Lower Left','Abdomen Left of Navel','Arm Left','Arm Right','Thigh Left','Thigh Right','Flank Left','Flank Right'];
const WHERE=['Above the navel, to your left','Straight above the navel','Above the navel, to your right','Level with the navel, to your right','Below the navel, to your right','Straight below the navel','Below the navel, to your left','Level with the navel, to your left','Back of your left upper arm','Back of your right upper arm','Front of your left thigh','Front of your right thigh','Your left side, at the waist','Your right side, at the waist'];
const RULE='Medicine instructions: keep at least 5 cm (2 inches) from the navel and use a different site each time.';

test('site-guide-1: 14 markers and 14 list items in the default order, named as the app shows them, with where each one is',()=>{
  const html=siteGuide();
  assert.deepEqual(markers(html),NAMES.map((_,i)=>[i+1,false]));
  assert.deepEqual(items(html),NAMES.map((name,i)=>({n:i+1,current:false,name,where:WHERE[i]})));
  assert.equal(GUIDE_POINTS.length,DEFAULT_SITES.length);
  assert.match(html,/<figcaption class="fine">Sites you added yourself are not on the drawing\.<\/figcaption>/);
  // The front view is mirrored ("Your right" top left), the inset seen from behind is not ("Your left" on its left).
  assert.match(html,/<text class="sg-label" x="6" y="18" font-size="14" text-anchor="start" fill="currentColor">Your right<\/text><text class="sg-label" x="244" y="18" font-size="14" text-anchor="end" fill="currentColor">Your left<\/text>/);
  assert.match(html,/>Seen from behind<\/text><text class="sg-label" x="12" y="418" font-size="13" text-anchor="start" fill="currentColor">Your left<\/text><text class="sg-label" x="238" y="418" font-size="13" text-anchor="end" fill="currentColor">Your right<\/text>/);
});
test('site-guide-1: a site\'s number is its default position, only while it is a default site with its own stored name',()=>{
  const sites=DEFAULT_SITES.map((name,i)=>({id:`site-${i+1}`,name}));
  assert.deepEqual(sites.map(guideNumber),NAMES.map((_,i)=>i+1));
  for(const site of [null,undefined,{},{id:'site-8',name:'Belly left'},{id:'own-1',name:'Abdomen Mid Left'},{id:'site-15',name:undefined},{id:'site-0',name:undefined},{id:'site-08',name:'Abdomen Mid Left'},{id:'site-9',name:'Abdomen Mid Left'}])
    assert.equal(guideNumber(site),null,JSON.stringify(site));
});
test('site-guide-1: the dialog highlights only the chosen default site, says its number, and nothing for No site, an own or a renamed site',()=>{
  const chosen=renderSiteGuideDialog({site:{id:'site-8',name:'Abdomen Mid Left'}});
  assert.deepEqual(markers(chosen).filter(([,on])=>on),[[8,true]]);assert.deepEqual(items(chosen).filter(item=>item.current).map(item=>item.n),[8]);
  assert.equal((chosen.match(/sg-chosen/g)??[]).length,1);assert.equal((chosen.match(/sg-halo/g)??[]).length,1);
  assert.match(chosen,/<p class="site-guide-chosen"><strong>Abdomen Left of Navel<\/strong> is number 8 on the drawing\.<\/p>/);
  const arm=renderSiteGuideDialog({site:{id:'site-9',name:'Arm Left'}});assert.deepEqual(markers(arm).filter(([,on])=>on),[[9,true]]);
  for(const site of [null,{id:'site-8',name:'Belly left'},{id:'own-3',name:'Abdomen Mid Left'}]){
    const html=renderSiteGuideDialog({site});
    assert.doesNotMatch(html,/sg-chosen|sg-halo|aria-current|site-guide-chosen/,JSON.stringify(site));
  }
  // Heading, close button and the S1 line with its Facts and sources link, as Daniel decided (S1, 18 Dec 2026).
  assert.match(chosen,/^<dialog id="site-guide-dialog" aria-labelledby="site-guide-title"><div class="dialog-heading"><h2 id="site-guide-title">Injection sites<\/h2><button type="button" data-action="close" aria-label="Close dialog">×<\/button><\/div>/);
  assert.ok(chosen.includes(`<p class="site-guide-rule">${RULE} <a href="#sources/injection-sites" data-site-guide-sources>Facts and sources</a></p>`));
  assert.match(renderSiteGuideDialog({staticOpen:true}),/^<dialog id="site-guide-dialog" open class="static-dialog"/);
});
test('site-guide-1: CSP-safe markup with an accessible title per instance and no colours of its own',()=>{
  const dialog=renderSiteGuideDialog({site:{id:'site-1',name:'Abdomen Upper Left'}}),facts=renderSources(data());
  for(const html of [dialog,facts,guideDrawing()]){
    assert.doesNotMatch(html,/\sstyle=|<style|<script|\son[a-z]+=|url\(|#[0-9a-f]{3,6}\b/i);
  }
  assert.match(guideDrawing(),/^<svg class="sg-drawing" viewBox="0 0 250 496" role="img" aria-labelledby="site-guide-drawing" focusable="false"><title id="site-guide-drawing">Body drawing from the front with the default injection sites, numbered as in the list\. The arm sites are on the back of the upper arm, shown seen from behind\.<\/title>/);
  assert.match(guideDrawing({id:'other'}),/aria-labelledby="other-drawing" focusable="false"><title id="other-drawing">/);
  const ids=[...(dialog+facts).matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length,'the dialog and the Facts section can be on one page');
  // Colours come from styles.css's delimited block, theme variables only.
  const css=read('../public/styles.css'),block=css.slice(css.indexOf('/* Site guide (site-guide-1)'),css.indexOf('/* End site guide */'));
  assert.ok(block.length>500);
  for(const rule of ['.sg-dot{fill:var(--paper);stroke:var(--accent)}','.sg-chosen .sg-dot{fill:var(--accent)}','.sg-chosen text{fill:var(--on-accent)}','.site-guide svg{display:block;width:100%;max-width:300px;height:auto;max-height:70vh;margin:0 auto}','#site-guide-dialog{width:min(760px,calc(100% - 24px))}'])assert.ok(block.includes(rule),rule);
  assert.doesNotMatch(block,/#[0-9a-f]{3,6}\b/i);
});
// The drawing's geometry (design section 3): every gap in drawing units, from the markers' 12-unit radius.
const R=12,dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function toSegment(p,[ax,ay],[bx,by]){const dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,((p.x-ax)*dx+(p.y-ay)*dy)/(dx*dx+dy*dy)));return Math.hypot(p.x-ax-t*dx,p.y-ay-t*dy);}
const ARMS=[[[47,104],[25,180],[15,256]],[[203,104],[225,180],[235,256]]];
function geometryProblems(points){
  const problems=[],abdomen=points.slice(0,8),flanks=points.slice(12,14),navel={x:125,y:214};
  for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++)if(dist(points[i],points[j])-2*R<10-1e-9)problems.push(`markers ${i+1} and ${j+1} closer than 10`);
  for(const [i,p] of abdomen.entries()){
    if(dist(p,navel)-R-13<9-1e-9)problems.push(`marker ${i+1} within 9 of the 5 cm ring`);
    if(p.x<74||p.x>176||p.y<163||p.y>265)problems.push(`marker ${i+1} outside the abdomen grid`);
  }
  for(const [i,p] of flanks.entries()){
    const n=13+i;
    if(Math.min(...abdomen.map(a=>dist(p,a)))-2*R<15.8-.05)problems.push(`flank ${n} closer than 15.8 to the abdomen`);
    if(p.x+R>74&&p.x-R<176)problems.push(`flank ${n} overlaps the abdomen grid`);
    if(Math.min(...ARMS.flatMap(arm=>[toSegment(p,arm[0],arm[1]),toSegment(p,arm[1],arm[2])]))-R-10<10-.05)problems.push(`flank ${n} closer than 10 to the arm`);
  }
  // The arm sites are in the inset seen from behind, the thighs below the groin crease.
  for(const p of points.slice(8,10))if(p.y-R<378||p.y+R>492||p.x-R<4||p.x+R>246)problems.push('arm outside the inset');
  for(const p of points.slice(10,12))if(p.y-R<300||p.y+R>370)problems.push('thigh outside the thigh');
  return problems;
}
test('site-guide-1: the measured gaps hold, and Flank moved beside the navel fails the same check',()=>{
  assert.deepEqual(geometryProblems(GUIDE_POINTS),[]);
  const smallest=Math.min(...GUIDE_POINTS.flatMap((p,i)=>GUIDE_POINTS.slice(i+1).map(q=>dist(p,q))))-2*R;assert.equal(smallest,10);
  // Negative control: Flank Left beside Abdomen Left of Navel.
  const moved=GUIDE_POINTS.map((p,i)=>i===12?{...p,x:184,y:214}:p);
  assert.ok(geometryProblems(moved).some(problem=>/^flank 13 closer than 15\.8/.test(problem)),JSON.stringify(geometryProblems(moved)));
});
test('site-guide-1: the side labels fit their corners in every shipped catalog (estimated glyph widths)',()=>{
  // Top corners: from the edge to the head (x 108 and 142, 2 units clear); inset: from its edge to the inset head (x 115 and 135).
  const fits=({catalog})=>{
    const t=key=>catalog[key]??EN[key],problems=[];
    for(const key of ['medicines.sites.guide.yourLeft','medicines.sites.guide.yourRight']){
      if(textWidth(t(key),14)>100)problems.push(`${key} at 14`);
      if(textWidth(t(key),13)>101)problems.push(`${key} at 13`);
    }
    if(textWidth(t('medicines.sites.guide.behind'),13)>230)problems.push('behind');
    return problems;
  };
  assert.deepEqual(Object.keys(CATALOGS),['en']);
  for(const [lang,entry] of Object.entries(CATALOGS))assert.deepEqual(fits(entry),[],lang);
  // Negative control: a label wider than its corner fails.
  assert.deepEqual(fits({catalog:{...EN,'medicines.sites.guide.yourLeft':'Your own left-hand side'}}),['medicines.sites.guide.yourLeft at 14','medicines.sites.guide.yourLeft at 13']);
});
test('site-guide-1: Log dose and Edit dose put "Where is this?" beside Manage sites, outside the label; a by-mouth medicine has neither',()=>{
  const d=data(),row='</select></label><p class="fine"><a href="#sources/injection-sites" data-site-guide>Where is this?</a><span aria-hidden="true"> · </span><a href="#settings/sites" data-manage-sites>Manage sites</a></p>';
  for(const html of [renderJabForm(d,{now:FIXTURE_NOW}),renderJabForm(d,{now:FIXTURE_NOW,jab:d.jabs[0]})]){
    assert.equal(html.split(row).length,2);
    const labels=[...html.matchAll(/<label\b[^>]*>[\s\S]*?<\/label>/g)].map(m=>m[0]);
    assert.ok(labels.length>3&&labels.every(label=>!label.includes('data-site-guide')),'no label holds the link');
  }
  const oral=oralFixture(),medication=MEDICATIONS.find(m=>m.route==='By mouth').id;
  assert.doesNotMatch(renderJabForm({...oral,jabs:[]},{now:FIXTURE_NOW,occurrence:{medication_id:medication,dose:1,scheduled_at:new Date(FIXTURE_NOW).toISOString(),at:FIXTURE_NOW}}),/data-site-guide|Where is this/);
});
test('site-guide-1: Settings > Injection sites links to the guide, for the owner under the note and for a coach',()=>{
  const owner=renderSites(data(),{sitesOpen:true});
  assert.ok(owner.includes('Renaming also updates its name in history.</p><p class="fine"><a href="#sources/injection-sites" data-site-guide>Where is each site?</a></p><form class="site-form"'));
  for(const role of ['watch','planning']){
    const coach=renderSites({...data(),view_context:{id:'coach:x',role,shared_name:'Alex'}});
    assert.ok(coach.includes('</summary><p class="fine"><a href="#sources/injection-sites" data-site-guide>Where is each site?</a></p><article class="list-name">'),role);
  }
});
test('site-guide-1: Facts and sources has the Injection sites section after Phases, with the drawing, its list and two sourced facts',()=>{
  const html=renderSources(data());
  const order=['source-phases','source-injection-sites','source-wellness'].map(id=>html.indexOf(`id="${id}"`));
  assert.ok(order.every((at,i)=>at>0&&(i===0||at>order[i-1])),JSON.stringify(order));
  assert.equal(sourceTarget('#sources/injection-sites'),'source-injection-sites');assert.equal(sourceTarget('#sources/injection'),'source-top');
  const section=html.slice(html.indexOf('<section class="panel sources-group"><h2 id="source-injection-sites"'),html.indexOf('<section',html.indexOf('id="source-injection-sites"')));
  assert.match(section,/^<section class="panel sources-group"><h2 id="source-injection-sites" tabindex="-1">Injection sites<\/h2><p class="fine">The drawing shows where Peakfade's default sites are\. It doesn't say where to inject: that is decided by your medicine's instructions and your prescriber\.<\/p><div class="site-guide-layout">/);
  assert.deepEqual(items(section).map(item=>item.n),NAMES.map((_,i)=>i+1));assert.doesNotMatch(section,/aria-current|sg-chosen|site-guide-rule/);
  assert.match(section,/<title id="source-site-drawing">/);
  const facts=[...section.matchAll(/<article class="source-fact"><h3>([^<]*)<\/h3><p>([^<]*)<\/p><ul class="source-links">([\s\S]*?)<\/ul><p class="fine">([^<]*)<\/p><\/article>/g)]
    .map(m=>({title:m[1],text:m[2].replaceAll('&#39;',"'"),links:[...m[3].matchAll(/<a href="([^"]*)" target="_blank" rel="noopener noreferrer">([^<]*)<\/a>/g)].map(l=>[l[2],l[1]]),checked:m[4]}));
  const EMA='https://www.ema.europa.eu/en/documents/product-information/mounjaro-epar-product-information_en.pdf',IFU='https://pi.lilly.com/us/mounjaro-us-ifu.pdf',MG='https://pi.lilly.com/us/mounjaro-us-mg.pdf',OZEMPIC='https://www.novo-pi.com/ozempic.pdf',WEGOVY='https://www.novo-pi.com/wegovy.pdf';
  assert.deepEqual(facts,[
    {title:'Where the sites are drawn',text:"Mounjaro's information names the abdomen, the thigh and the back of the upper arm, so the arm sites are drawn on the back of the arm. Ozempic's names the abdomen, thigh and upper arm, and Wegovy's the lower stomach, front of the thigh and upper arm. None of them names the flank, Peakfade's name for the side of the waist.",
      links:[['Mounjaro EU package leaflet section 3',EMA],['Mounjaro US Instructions for Use step 1',IFU],['Ozempic US prescribing information section 2.1',OZEMPIC],['Wegovy US PI Instructions for Use (single-dose pen), step 2',WEGOVY]],checked:'Checked 18 Dec 2026'},
    {title:'Away from the navel, a different site each time',text:"Mounjaro's EU information says at least 5 cm from the belly button, and Wegovy's and Ozempic's US instructions 2 inches. Mounjaro's, Wegovy's and Ozempic's US information say to change (rotate) the site with each injection; Mounjaro's and Ozempic's add that within one area, a different site is used each time.",
      links:[['Mounjaro EU package leaflet section 3',EMA],['Mounjaro US Instructions for Use step 1',IFU],['Mounjaro US Medication Guide',MG],['Wegovy US PI with Medication Guide and Instructions for Use',WEGOVY],['Ozempic US prescribing information section 2.1, Medication Guide and Instructions for Use',OZEMPIC]],checked:'Checked 18 Dec 2026'},
  ]);
  // Official labels only, no product web pages; each document has one entry, apart from the leaflet in the SmPC's EMA document.
  for(const [key] of SITE_FACTS.flatMap(([,,refs])=>refs))assert.match(REFERENCES[key].url,/^https:\/\/(www\.ema\.europa\.eu|pi\.lilly\.com|www\.novo-pi\.com)\//,key);
  const urls=Object.values(REFERENCES).map(ref=>ref.url);
  assert.deepEqual([...new Set(urls.filter((url,i)=>urls.indexOf(url)!==i))],[EMA]);assert.equal(REFERENCES.wegovyUS.url,WEGOVY);
  // The coach's Facts page has the same section.
  assert.ok(renderSources({...data(),view_context:{id:'coach:x',role:'watch',shared_name:'Alex'}}).includes(section));
});
test('site-guide-1: the English texts say what the instructions say, give no dosing advice and never say where data is kept',()=>{
  const keys=Object.keys(EN).filter(key=>/^(medicines\.sites\.guide\.|sources\.sites\.)/.test(key)||['logbook.dose.whereIsThis','logbook.leave.sources'].includes(key));
  assert.equal(keys.length,31);
  assert.equal(EN['medicines.sites.guide.rule'],RULE+' <link>Facts and sources</link>');
  for(const key of keys){
    const text=EN[key];
    assert.doesNotMatch(text,/\bmg\b|\bIU\b|\bdoses?\b(?! to see)|device|stays|—/i,key);
  }
});
// pageClick as app.js runs it, on the small DOM: the links open the guide over the page with the chosen site.
function appClick(document,{followed=false}={}){
  const source=read('../public/app.js'),start=source.indexOf('async function pageClick('),end=source.indexOf('\nroot.addEventListener',start);
  const location={hash:'#home'},drawn=[];
  const context=createContext({data:{...data(),i18n:english},viewer:{followed,interactive:true},dataGeneration:0,dialogRoot:document.querySelector('#dialog-root'),openSiteGuide,location,draw:()=>drawn.push(location.hash),
    openMedicationDialog:()=>assert.fail('not this link'),canPlan:()=>false,coachView:{viewAction:()=>false}});
  runInContext(source.slice(start,end),context);
  return {location,drawn,click:target=>runInContext('pageClick(event)',Object.assign(context,{event:{target,preventDefault(){this.prevented=true;}}}))};
}
test('site-guide-1: "Where is this?" opens the guide over Log dose with the site chosen when pressed; × and Esc close it and focus returns to the link',async()=>{
  const d=data(),document=new MiniDocument(`<div id="dialog-root">${renderJabForm(d,{now:FIXTURE_NOW})}</div>`),dose=document.querySelector('#jab-dialog');dose.showModal();
  const app=appClick(document),link=()=>dose.querySelector('[data-site-guide]');
  choose(dose.querySelector('[name="site_id"]'),'site-8');
  await app.click(link());
  let guide=document.querySelector('#site-guide-dialog');
  assert.ok(guide?.open);assert.equal(guide.parentNode,document.querySelector('#dialog-root'),'a sibling of Log dose');assert.ok(dose.open);
  assert.equal(document.activeElement,guide.querySelector('[data-action="close"]'));
  assert.equal(guide.querySelector('.site-guide-chosen').textContent,'Abdomen Left of Navel is number 8 on the drawing.');
  assert.deepEqual(guide.querySelectorAll('[aria-current]').map(li=>li.querySelector('.site-guide-number').textContent),['8']);
  // A second press while it is open opens no second guide.
  await app.click(link());assert.equal(document.querySelectorAll('#site-guide-dialog').length,1);
  guide.querySelector('[data-action="close"]').onclick();
  assert.equal(document.querySelector('#site-guide-dialog'),null);assert.equal(document.activeElement,link());assert.equal(dose.querySelector('[name="site_id"]').value,'site-8','the dose is untouched');
  // The select changed after the last press: the guide follows it. Esc closes the dialog natively.
  choose(dose.querySelector('[name="site_id"]'),'site-10');await app.click(link());guide=document.querySelector('#site-guide-dialog');
  assert.equal(guide.querySelector('.site-guide-chosen').textContent,'Arm Right is number 10 on the drawing.');
  guide.close();assert.equal(document.querySelector('#site-guide-dialog'),null);assert.equal(document.activeElement,link());
  // No site: nothing highlighted.
  choose(dose.querySelector('[name="site_id"]'),'');await app.click(link());guide=document.querySelector('#site-guide-dialog');
  assert.equal(guide.querySelector('.site-guide-chosen'),null);assert.equal(guide.querySelectorAll('[aria-current]').length,0);
});
test('site-guide-1: from Log dose the guide\'s Facts and sources link asks only after an entry; staying keeps both dialogs, leaving opens the section',async()=>{
  for(const entered of [false,true]){
    const d=data(),document=new MiniDocument(`<div id="dialog-root">${renderJabForm(d,{now:FIXTURE_NOW})}</div>`),dose=document.querySelector('#jab-dialog');dose.showModal();
    const asked=[];let accept=false,navigated=0;
    dose.siteGuideSources=siteGuideSources(dose,{navigate:()=>navigated++,confirmLeave:question=>{asked.push(question);return accept;},i18n:english});
    if(entered)choose(dose.querySelector('[name="site_id"]'),'site-3');
    const app=appClick(document);await app.click(dose.querySelector('[data-site-guide]'));
    const guide=document.querySelector('#site-guide-dialog');guide.querySelector('[data-site-guide-sources]').click();
    if(entered){
      assert.deepEqual(asked,['Leave this unsaved dose to see Facts and sources?']);assert.equal(navigated,0);assert.ok(dose.open);assert.ok(guide.open);
      accept=true;guide.querySelector('[data-site-guide-sources]').click();
    }
    assert.equal(asked.length,entered?2:0);assert.equal(navigated,1);assert.equal(dose.open,false);assert.equal(guide.open,false);assert.equal(document.querySelector('#site-guide-dialog'),null);
  }
  // app.js gives each Log dose and Edit dose dialog this action, going to the section.
  assert.match(read('../public/app.js'),/dialog\.siteGuideSources=jabController\.siteGuideSources\(dialog,\{i18n:data\.i18n,confirmLeave:message=>current\(\)&&confirm\(message\),navigate:\(\)=>\{if\(!current\(\)\)return;if\(location\.hash==='#sources\/injection-sites'\)draw\(\);else location\.hash='#sources\/injection-sites';\}\}\);/);
});
test('site-guide-1: from Settings (also a coach\'s) the guide shows nothing highlighted, and its Facts and sources link closes it and opens the section',async()=>{
  for(const followed of [false,true]){
    const d=data(),settings=renderSites(followed?{...d,view_context:{id:'coach:x',role:'watch',shared_name:'Alex'}}:d,{sitesOpen:true});
    const document=new MiniDocument(`<div id="app">${settings}</div><div id="dialog-root"></div>`),app=appClick(document,{followed});
    const link=document.querySelector('[data-site-guide]');await app.click(link);
    const guide=document.querySelector('#site-guide-dialog');
    assert.ok(guide.open);assert.equal(guide.querySelectorAll('[aria-current]').length,0);assert.equal(guide.querySelector('.site-guide-chosen'),null);
    guide.querySelector('[data-site-guide-sources]').click();
    assert.equal(document.querySelector('#site-guide-dialog'),null);assert.equal(app.location.hash,'#sources/injection-sites');
    // Already on the section's address: it draws again.
    await app.click(link);document.querySelector('[data-site-guide-sources]').click();assert.deepEqual(app.drawn,['#sources/injection-sites']);
  }
});
test('site-guide-1: the shell caches and preloads the new module under the new version',()=>{
  assert.equal(SHELL_VERSION,'site-guide-1');assert.equal(SHELL_PATHS.length,91);assert.ok(SHELL_PATHS.includes('/lib/site-guide.js'));
  assert.match(read('../public/index.html'),/<link rel="modulepreload" href="\/lib\/shell-cache\.js"><link rel="modulepreload" href="\/lib\/site-guide\.js"><link rel="modulepreload" href="\/lib\/sources\.js">/);
  // openSiteGuide is the only new export app.js imports; the report and the rotation are untouched.
  assert.match(read('../public/app.js'),/^import \{ openSiteGuide \} from '\.\/lib\/site-guide\.js';$/m);
  assert.equal(typeof openSiteGuide,'function');
});
