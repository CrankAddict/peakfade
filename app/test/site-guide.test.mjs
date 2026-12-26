import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { GUIDE_POINTS, GUIDE_OUTLINE, GUIDE_FIGURES, GUIDE_NAVEL, GUIDE_LABELS, guideNumber, guideDrawing, siteGuide, renderSiteGuideDialog, openSiteGuide } from '../public/lib/site-guide.js';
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
  // site-guide-3 (Daniel S7 a, S8): one outline drawn twice. The front figure is flipped, as in a mirror, so on both
  // figures the person's left is on the drawing's left: "Your left" ends beside the neck and "Your right" starts beside
  // it, just above the shoulders. Each figure has its title under the feet.
  const figures=[...html.matchAll(/<path class="sg-body" d="([^"]+)" transform="([^"]+)" /g)];
  assert.deepEqual(figures.map(m=>m[1]===GUIDE_OUTLINE),[true,true]);assert.deepEqual(figures.map(m=>m[2]),['translate(242 0) scale(-0.5 0.5)','translate(254 0) scale(0.5)']);
  assert.match(html,/<text class="sg-label" x="91" y="84" font-size="16" text-anchor="end" fill="currentColor">Your left<\/text><text class="sg-label" x="151" y="84" font-size="16" text-anchor="start" fill="currentColor">Your right<\/text><text class="sg-inset-title" x="121.5" y="570" font-size="16" text-anchor="middle" fill="currentColor">As in a mirror<\/text>/);
  assert.match(html,/<text class="sg-label" x="345" y="84" font-size="16" text-anchor="end" fill="currentColor">Your left<\/text><text class="sg-label" x="405" y="84" font-size="16" text-anchor="start" fill="currentColor">Your right<\/text><text class="sg-inset-title" x="374.5" y="570" font-size="16" text-anchor="middle" fill="currentColor">Seen from behind<\/text>/);
  // The top row reads 1, 2, 3 from left to right.
  assert.deepEqual(markers(html).slice(0,3).map(([n])=>n),[1,2,3]);assert.ok(GUIDE_POINTS[0].x<GUIDE_POINTS[1].x&&GUIDE_POINTS[1].x<GUIDE_POINTS[2].x);
  // The navel, its 5 cm ring (no dashed boxes) and the spine on the figure seen from behind.
  assert.match(html,/<circle class="sg-keep" cx="121.5" cy="226" r="15.5" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="2 2"\/><circle class="sg-navel" cx="121.5" cy="226" r="2" fill="currentColor"\/>/);
  assert.match(html,/<path class="sg-spine" d="M374.5 92V285" /);assert.doesNotMatch(html,/<rect\b|sg-grid|sg-frame|sg-limb|sg-crease/);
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
  // site-guide-2: the chosen marker is drawn last, so its ring is over its close neighbours; the others keep their order.
  assert.deepEqual(markers(chosen).map(([n])=>n),[1,2,3,4,5,6,7,9,10,11,12,13,14,8]);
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
  assert.match(guideDrawing(),/^<svg class="sg-drawing" viewBox="0 0 496 578" role="img" aria-labelledby="site-guide-drawing" focusable="false"><title id="site-guide-drawing">Body drawing from the front with the default injection sites, numbered as in the list\. The arm sites are on the back of the upper arm, shown seen from behind\.<\/title><path class="sg-body" /);
  assert.match(guideDrawing({id:'other'}),/aria-labelledby="other-drawing" focusable="false"><title id="other-drawing">/);
  const ids=[...(dialog+facts).matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length,'the dialog and the Facts section can be on one page');
  // site-guide-2: the drawing holds no ids but its title's and no links (static review pages forbid href="#…").
  for(const svg of (dialog+facts).match(/<svg[\s\S]*?<\/svg>/g)){assert.equal((svg.match(/\sid="/g)??[]).length,1);assert.doesNotMatch(svg,/href=|<use\b|<defs\b/);}
  // Colours come from styles.css's delimited block, theme variables only.
  const css=read('../public/styles.css'),block=css.slice(css.indexOf('/* Site guide (site-guide-1)'),css.indexOf('/* End site guide */'));
  assert.ok(block.length>500);
  for(const rule of ['.sg-body{fill:var(--hover);stroke:var(--muted)}','.sg-keep,.sg-spine{stroke:var(--border)}','.sg-dot{fill:var(--paper);stroke:var(--accent)}','.sg-chosen .sg-dot{fill:var(--accent)}','.sg-chosen text{fill:var(--on-accent)}',
    '.site-guide svg{display:block;width:100%;max-width:380px;height:auto;max-height:70vh;margin:0 auto}','#site-guide-dialog{width:min(760px,calc(100% - 24px))}',
    // site-guide-2: on phones the drawing also takes the 20 px side padding of the dialog or page.
    '@media(max-width:760px){\n  .site-guide svg{width:calc(100% + 40px);max-width:none;margin:0 -20px}\n}','.site-guide-layout{display:grid;grid-template-columns:minmax(0,380px) minmax(0,1fr);column-gap:32px;align-items:start}'])assert.ok(block.includes(rule),rule);
  assert.doesNotMatch(block,/#[0-9a-f]{3,6}\b|sg-grid|sg-frame|sg-limb|sg-crease/i);
});
// site-guide-2: the drawing's geometry against the outline it ships, in drawing units. Markers have radius 12 (with
// half their 1.5 stroke, 12.75); the outline is the path at GUIDE_FIGURES.scale, moved to each figure's x and, for the
// front figure (site-guide-3), flipped as in a mirror.
const R=12.75,dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const OUTLINE=(()=>{const n=GUIDE_OUTLINE.match(/-?\d+/g).map(Number),pts=[[n[0],n[1]]];for(let i=2;i<n.length;i+=2)pts.push([pts.at(-1)[0]+n[i],pts.at(-1)[1]+n[i+1]]);return pts;})();
const figure=({x,flip})=>OUTLINE.map(([px,py])=>[x+(flip?-1:1)*px*GUIDE_FIGURES.scale,py*GUIDE_FIGURES.scale]);
const FRONT=figure(GUIDE_FIGURES.front),BACK=figure(GUIDE_FIGURES.back);
const inside=(poly,{x,y})=>{let c=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [xi,yi]=poly[i],[xj,yj]=poly[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)c=!c;}return c;};
const toOutline=(poly,p)=>Math.min(...poly.map((a,i)=>{const b=poly[(i+1)%poly.length],dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p.x-a[0])*dx+(p.y-a[1])*dy)/((dx*dx+dy*dy)||1)));return Math.hypot(p.x-a[0]-t*dx,p.y-a[1]-t*dy);}));
const crossings=(poly,y)=>poly.flatMap((a,i)=>{const b=poly[(i+1)%poly.length];return (a[1]<=y&&b[1]>y)||(b[1]<=y&&a[1]>y)?[a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1])]:[];}).sort((a,b)=>a-b);
function geometryProblems(points){
  const problems=[],navel=GUIDE_NAVEL,front=points.filter((p,i)=>i<8||i>9),mid=navel.x,backMid=GUIDE_FIGURES.back.x+120.5;
  // Markers on one figure never touch (1 unit apart at least).
  for(const group of [front,points.slice(8,10)])for(let i=0;i<group.length;i++)for(let j=i+1;j<group.length;j++)
    if(dist(group[i],group[j])-2*R<1)problems.push(`markers ${points.indexOf(group[i])+1} and ${points.indexOf(group[j])+1} touch`);
  // Abdomen: inside the body, around the navel and outside the 5 cm ring.
  points.slice(0,8).forEach((p,i)=>{
    if(!inside(FRONT,p)||toOutline(FRONT,p)<R)problems.push(`abdomen ${i+1} not inside the body`);
    if(dist(p,navel)-R-navel.ring<1)problems.push(`abdomen ${i+1} on the 5 cm ring`);
    if(Math.abs(p.x-navel.x)>45||Math.abs(p.y-navel.y)>45)problems.push(`abdomen ${i+1} not around the navel`);
  });
  // Arms: on the figure seen from behind, centred on the upper arm between the armpit and the elbow.
  points.slice(8,10).forEach((p,i)=>{
    const c=crossings(BACK,p.y),arm=i===0?[c[0],c[1]]:[c[c.length-2],c[c.length-1]];
    if(c.length<6||p.x<arm[0]||p.x>arm[1]||toOutline(BACK,p)<R-1)problems.push(`arm ${9+i} not on the upper arm seen from behind`);
  });
  // Thighs: inside the leg, on its upper half below the crotch.
  const crotch=(()=>{for(let y=navel.y;y<550;y+=.5)if(!inside(FRONT,{x:mid,y}))return y;return Infinity;})();
  points.slice(10,12).forEach((p,i)=>{if(!inside(FRONT,p)||toOutline(FRONT,p)<R||p.y<crotch+R||p.y>crotch+60)problems.push(`thigh ${11+i} not on the upper thigh`);});
  // Flanks: on the waist outline (within 1.5 units), clear of the hanging arm.
  // At waist height the line crosses arm, arm, torso, torso, arm, arm; 13 is the person's left, the drawing's left
  // (site-guide-3: as in a mirror).
  points.slice(12,14).forEach((p,i)=>{
    const c=crossings(FRONT,p.y);
    if(c.length!==6){problems.push(`flank ${13+i} not beside the arm`);return;}
    const [waist,arm]=i===0?[c[2],c[1]]:[c[3],c[4]];
    if(Math.abs(p.x-waist)>1.5||(i===0?p.x-R-arm:arm-(p.x+R))<1)problems.push(`flank ${13+i} not on the waist outline, clear of the arm`);
  });
  // Sides (site-guide-3): on both figures the person's left (1, 7, 8, 11, 13 and 9) is on the drawing's left.
  for(const n of [1,7,8,11,13])if(points[n-1].x>=mid)problems.push(`${n} not on the front figure's left`);
  for(const n of [3,4,5,12,14])if(points[n-1].x<=mid)problems.push(`${n} not on the front figure's right`);
  if(!(points[8].x<backMid&&points[9].x>backMid))problems.push('arms not on their own sides seen from behind');
  return problems;
}
test('site-guide-2: every marker sits on its body part of the shipped outline, and moved markers fail the same check',()=>{
  assert.deepEqual(geometryProblems(GUIDE_POINTS),[]);
  // The outline is closed and the two figures do not overlap.
  assert.ok(GUIDE_OUTLINE.endsWith('z'));assert.ok(Math.max(...FRONT.map(p=>p[0]))<Math.min(...BACK.map(p=>p[0])));
  // Negative controls: Flank Left beside Abdomen Left of Navel, an abdomen site on the ring, Arm Left on the front
  // figure, a thigh at the knee, and the mirrored sides swapped.
  const moved=(n,to)=>geometryProblems(GUIDE_POINTS.map((p,i)=>i===n-1?{...p,...to}:p));
  assert.ok(moved(13,{x:82,y:236}).some(p=>/^markers (8|13) and (8|13) touch/.test(p)));
  assert.ok(moved(2,{y:205}).includes('abdomen 2 on the 5 cm ring'));
  assert.ok(moved(9,{x:56}).includes('arm 9 not on the upper arm seen from behind'));
  assert.ok(moved(11,{y:400}).includes('thigh 11 not on the upper thigh'));
  assert.ok(moved(1,{x:148}).includes("1 not on the front figure's left"));
  // The front figure is the mirror image of site-guide-2's: the same places on the flipped outline.
  const before={1:147,2:120.5,3:94,4:90.5,5:91,6:120.5,7:150,8:150.5,11:152,12:94,13:169.5,14:71.5};
  for(const [n,x] of Object.entries(before))assert.equal(GUIDE_POINTS[n-1].x,242-x,n);
});
// site-guide-3 (Daniel S8): each label just above its own shoulder. Its box (font size 16: baseline -12 to +3.5) clears
// the outline by 3 units in every column it spans, stays on its own figure, is centred over the shoulder (between the
// neck and 10 units past the point where the arm drops away) and keeps 20 units from the other figure's labels.
const topEdge=(poly,x)=>{let best=Infinity;for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length];if((a[0]<=x&&b[0]>x)||(b[0]<=x&&a[0]>x))best=Math.min(best,a[1]+(x-a[0])*(b[1]-a[1])/(b[0]-a[0]));}return best;};
function labelProblems({catalog}){
  const t=key=>catalog[key]??EN[key],problems=[],{y,left:end,right:start}=GUIDE_LABELS,spans=[];
  for(const [name,poly,edge] of [['front',FRONT,0],['back',BACK,GUIDE_FIGURES.back.x]]){
    for(const [side,key] of [['left','medicines.sites.guide.yourLeft'],['right','medicines.sites.guide.yourRight']]){
      const w=textWidth(t(key),16),x0=side==='left'?edge+end-w:edge+start,x1=x0+w;spans.push([x0,x1]);
      for(let x=x0;x<=x1;x+=.5)if(topEdge(poly,x)<y+3.5+3){problems.push(`${name} ${side} label touches the outline`);break;}
      if(x0<edge||x1>edge+242)problems.push(`${name} ${side} label off its figure`);
      // The shoulder: from the label's neck end outward to where the outline drops more than 30 units below the neck.
      const neck=side==='left'?edge+end:edge+start,dir=side==='left'?-1:1;let drop=neck;while(Math.abs(drop-neck)<120&&topEdge(poly,drop)<topEdge(poly,neck)+30)drop+=dir;
      const centre=(x0+x1)/2,outer=drop+10*dir;if(centre<Math.min(neck,outer)||centre>Math.max(neck,outer))problems.push(`${name} ${side} label not over its shoulder`);
    }
  }
  if(spans[2][0]-spans[1][1]<20)problems.push('labels crowd between the figures');
  if(y+3.5>=Math.min(...GUIDE_POINTS.map(p=>p.y))-R)problems.push('labels reach the markers');
  for(const key of ['medicines.sites.guide.front','medicines.sites.guide.behind'])if(textWidth(t(key),16)>236)problems.push(key);
  return problems;
}
test('site-guide-3: "Your left" and "Your right" sit just above their own shoulders in every shipped catalog (estimated glyph widths)',()=>{
  assert.deepEqual(Object.keys(CATALOGS),['en']);
  for(const [lang,entry] of Object.entries(CATALOGS))assert.deepEqual(labelProblems(entry),[],lang);
  // Negative controls: a label too long for its shoulder, and the site-guide-2 top-corner placement, whose inner labels
  // sat together between the figures.
  assert.ok(labelProblems({catalog:{...EN,'medicines.sites.guide.yourLeft':'Your own left-hand side'}}).includes('front left label off its figure'));
  const corners=[[2,'start',83],[239,'end',71],[256,'start',71],[493,'end',83]].map(([x,a,w])=>a==='start'?[x,x+w]:[x-w,x]);
  assert.ok(corners[2][0]-corners[1][1]<20,'the old inner labels were 17 units apart');
});
test('site-guide-2: the outline stays small and readable on a 360 px phone',()=>{
  // About 1.1 KB of path (the source is 22.6 KB); at 360 px the drawing is 334 px wide (the text column and the side padding).
  assert.ok(GUIDE_OUTLINE.length<1200,GUIDE_OUTLINE.length);
  const px=334/496;assert.ok(2*12*px>=16,'dots at least 16 px');assert.ok(16*px>=10.5,'numbers at least 10.5 px');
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
  // site-guide-2 adds one key, the front figure's title.
  assert.equal(keys.length,32);assert.equal(EN['medicines.sites.guide.front'],'As in a mirror');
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
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);assert.ok(SHELL_PATHS.includes('/lib/site-guide.js'));
  assert.match(read('../public/index.html'),/<link rel="modulepreload" href="\/lib\/shell-cache\.js"><link rel="modulepreload" href="\/lib\/site-guide\.js"><link rel="modulepreload" href="\/lib\/sources\.js">/);
  // openSiteGuide is the only new export app.js imports; the report and the rotation are untouched.
  assert.match(read('../public/app.js'),/^import \{ openSiteGuide \} from '\.\/lib\/site-guide\.js';$/m);
  assert.equal(typeof openSiteGuide,'function');
});
