import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderPlan} from '../public/lib/planner-ui.js';
import {renderVials,renderWeightEntries,renderEffects} from '../public/lib/logs-ui.js';
import {renderJabs} from '../public/lib/render.js';
import {renderCheckIns} from '../public/lib/check-ins-ui.js';
import {round5Fixture,ROUND5_NOW,ROW_ACTION_VARIANTS,supplyActionsFixture} from '../scripts/entries-round5-fixtures.mjs';
import {compactFixture} from '../scripts/compact-fixtures.mjs';
import {FIXTURE_NOW} from '../scripts/fixtures.mjs';
const read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8'),css=read('../public/styles.css');
const group=':is(.jab-row,.occurrence-row,.vial-row)>:is(.row-actions,.button-row)',four='[data-compact-entry].occurrence-row:has(>.button-row>button:nth-child(4))';
// Bounded source inspection. It does not measure browser glyphs or layout.
function rules(source,width){
  const out=[];
  const visit=text=>{
    text=text.replace(/\/\*[^]*?\*\//g,'');let start=0;
    while(start<text.length){
      const open=text.indexOf('{',start);if(open<0)break;
      let end=open+1,depth=1;while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}
      assert.equal(depth,0);const selector=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(selector.startsWith('@')){
        const min=selector.match(/min-width:(\d+)px/),max=selector.match(/max-width:(\d+)px/);
        if((!min||width>=+min[1])&&(!max||width<=+max[1]))visit(body);
      }else{
        let nesting=0,part='',selectors=[];for(const c of selector){if(c==='(')nesting++;if(c===')')nesting--;if(c===','&&!nesting){selectors.push(part.trim());part='';}else part+=c;}selectors.push(part.trim());
        out.push({selectors,values:Object.fromEntries(body.split(';').filter(v=>v.includes(':')).map(v=>{const i=v.indexOf(':');return[v.slice(0,i).trim(),v.slice(i+1).trim()];}))});
      }
    }
  };visit(source);return out;
}
const style=(source,width,...selectors)=>Object.assign({},...selectors.flatMap(s=>rules(source,width).filter(r=>r.selectors.includes(s)).map(r=>r.values)));
const articles=html=>[...html.matchAll(/<article\b[^]*?<\/article>/g)].map(m=>m[0]);
const labels=row=>[...row.match(/<div class="(?:row-actions|button-row)">([^]*?)<\/div>/)[1].matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map(m=>m[1]);
const plan=()=>renderPlan(round5Fixture(),{now:ROUND5_NOW,month:'2026-11'});
const supply=()=>renderVials(supplyActionsFixture(),{now:FIXTURE_NOW});
const upcoming=()=>renderPlan(compactFixture(),{now:FIXTURE_NOW,month:'2030-03',showAll:true});
const planRow=()=>articles(plan()).find(r=>r.includes('plan-row'));
const supplyRow=()=>articles(supply()).find(r=>r.includes('vial-row'));
const movedRow=()=>articles(upcoming()).find(r=>r.includes('Moved from'));
const text=html=>html.replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();
const advance=(s,size,bold=false)=>[...text(s)].reduce((n,c)=>n+(c===' '?0.28:/[ilI.,:;'!|]/.test(c)?0.25:/[mwMW@]/.test(c)?0.85:/[A-Z]/.test(c)?0.65:/[0-9]/.test(c)?0.56:0.50)*size,0)*(bold?1.03:1);
const groupWidth=(names,font,padding,gap)=>names.reduce((sum,s)=>sum+advance(s,font,true)+2*padding+2,0)+(names.length-1)*gap;
const lines=(widths,available,gap)=>{let count=1,used=0;for(const width of widths){if(used&&used+gap+width>available){count++;used=0;}used+=(used?gap:0)+width;}return count;};
test('E: phone spacing affects only direct row-action children, with whole labels and 44 px targets',()=>{
  const verify=source=>{
    for(const width of [360,364,390,760]){
      const g=style(source,width,group),b=style(source,width,group+'>button');
      assert.equal(g.gap,'8px');assert.equal(g['flex-wrap'],'wrap');
      assert.equal(b['padding-inline'],'calc(var(--row-action-padding,15px) - 4px)');
      assert.equal(b['min-height'],'44px');assert.equal(b['white-space'],'nowrap');assert.equal(b.flex,'none');
      assert.equal(b['font-size'],undefined);assert.equal(style(source,width,'.occurrence-row')['--row-action-padding'],'10px');assert.equal(style(source,width,'.vial-row')['--row-action-padding'],'13px');
    }
    for(const width of [761,1280,1440])assert.deepEqual(style(source,width,group,group+'>button'),{});
    for(const selector of ['button','.button-row>button','.row-actions>button','.page-heading button','dialog button','form button'])assert.equal(style(source,364,selector)['padding-inline'],undefined,selector);
  };
  verify(css);
  assert.throws(()=>verify(css.replace('max-width:760px){\n  .occurrence-row','max-width:761px){\n  .occurrence-row')));
  assert.throws(()=>verify(css.replace('white-space:nowrap;flex:none','white-space:normal;flex:none')));
  const samples=[plan(),supply(),upcoming(),renderJabs(compactFixture(),{now:FIXTURE_NOW}),renderWeightEntries(compactFixture(),{now:FIXTURE_NOW}),renderEffects(compactFixture(),{now:FIXTURE_NOW}),renderCheckIns(compactFixture(),{now:FIXTURE_NOW,history:true})];
  for(const html of samples){
    const rows=articles(html).filter(r=>/class="(?:row-actions|button-row)"/.test(r));assert.ok(rows.length);
    for(const row of rows)assert.match(row,/^<article class="(?:jab-row|occurrence-row|vial-row)(?:[" ])/);
  }
});
test('E: real Plans and Pen labels fit 360/364/390 in the source estimate and retain whole-button fallback',t=>{
  assert.deepEqual(labels(planRow()),['Edit plan','Replace from date','Delete plan']);
  assert.deepEqual(labels(supplyRow()),['Edit','Link earlier doses','Mark empty']);
  assert.equal(style(css,364,'main').padding,'22px 20px 18px');
  const results=[];
  for(const [name,row,font,oldPadding]of [['Plans',planRow(),14,10],['Pen',supplyRow(),15,15]]){
    const padding=Number.parseFloat(style(css,364,name==='Pen'?'.vial-row':'.occurrence-row')['--row-action-padding'])-4;
    const names=labels(row),before=groupWidth(names,font,oldPadding,10),after=groupWidth(names,font,padding,8);
    for(const viewport of [360,364,390]){
      const available=viewport-40,widths=names.map(s=>groupWidth([s],font,padding,8));
      assert.ok(after<=available,`${name}: ${after} > ${available}`);assert.equal(lines(widths,available,8),1);
      assert.ok(lines(widths,after-1,8)>1,'nearby insufficient width wraps whole controls');
      results.push({name,viewport,available,before:+before.toFixed(1),after:+after.toFixed(1)});
    }
  }
  t.diagnostic('Estimated from CSS, not browser-measured: '+JSON.stringify(results));
});
test('F: four-action laptop row uses available width, while other action columns and phone rules stay intact',t=>{
  const row=movedRow(),names=labels(row);assert.deepEqual(names,['Move','Reset','Skip','Mark as taken']);
  const check=source=>{
    for(const width of [761,1280,1440]){
      const content=style(source,width,four+'>.entry-content'),actions=style(source,width,'[data-compact-entry]>.button-row',four+'>.button-row');
      assert.equal(content['flex-basis'],'min-content');assert.equal(content['min-width'],'min-content');
      assert.equal(actions['max-width'],'none');assert.equal(actions.flex,'0 1 auto');assert.equal(actions['justify-content'],'flex-end');assert.equal(actions['flex-wrap'],'wrap');
      assert.equal(style(source,width,'[data-compact-entry]>.button-row')['max-width'],'clamp(140px,calc(100% - 372px),44%)');
    }
    for(const width of [360,364,390,760])assert.deepEqual(style(source,width,four+'>.entry-content',four+'>.button-row'),{});
  };check(css);assert.throws(()=>check(css.replace('flex:0 1 auto;max-width:none','flex:0 1 auto;max-width:44%')));
  const action=groupWidth(names,14,10,10),date=advance(row.match(/class="entry-date">([^]*?)<\/span>/)[1],14);
  const subject=advance(row.match(/class="entry-subject">([^]*?)<\/strong>/)[1],14,true),status=advance(row.match(/class="entry-status muted">([^]*?)<\/span>/)[1],14);
  const longest=Math.max(date,subject,status),contentBudget=704-action-12;
  assert.ok(longest+12+action<704);assert.equal(lines(names.map(s=>groupWidth([s],14,10,10)),704-longest-12,10),1);
  assert.ok(lines(names.map(s=>groupWidth([s],14,10,10)),action-1,10)>1);
  t.diagnostic('Estimated from CSS, not browser-measured: '+JSON.stringify({list:704,action:+action.toFixed(1),longestWholeTextUnit:+longest.toFixed(1),contentBudget:+contentBudget.toFixed(1)}));
});
test('G: laptop Plans time-zone inset matches Weight, retaining the edit target and phone text',()=>{
  assert.match(planRow(),/17:00 <span class="plan-phone-zone">CET<\/span><button[^>]*data-plan-edit=/);
  for(const width of [761,1280,1440]){
    const p=style(css,width,'button','.occurrence-row button','.plan-time .zone-button'),w=style(css,width,'button','.text-action');
    assert.equal(p.padding,w.padding);assert.equal(p.padding,'4px 0');assert.equal(p['min-width'],'44px');assert.equal(p['min-height'],'44px');
  }
  for(const width of [360,364,390,760]){
    assert.deepEqual(style(css,width,'.plan-time .zone-button'),{});
    assert.equal(style(css,width,'.plan-laptop-zone').display,'none');
  }
});
test('E-G: requested phone actions and laptop moved-row previews are complete and self-contained',()=>{
  assert.equal(ROW_ACTION_VARIANTS.length,16);
  for(const {name,width,theme,kind}of ROW_ACTION_VARIANTS){
    const html=read(`../../preview/${name}.html`);assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));
    assert.doesNotMatch(html,/<script\b|<link\b|<form\b|@import/);
    const rows=articles(html),row=rows.find(r=>kind==='plans-actions'?r.includes('plan-row'):kind==='supply-actions'?r.includes('vial-row'):r.includes('Moved from'));
    assert.deepEqual(labels(row),labels(kind==='plans-actions'?planRow():kind==='supply-actions'?supplyRow():movedRow()));
    if(kind==='supply-actions'){assert.match(row,/>Pen · /);assert.match(row,/>Mark empty<\/button>/);}
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';
