import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { renderWeight } from '../public/lib/logs-ui.js';
import { renderWellness } from '../public/lib/wellness.js';
import { iuFixture } from '../scripts/iu-previews.mjs';
import { FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { renderPlan } from '../public/lib/planner-ui.js';
import { shell, renderHome, renderJabs, engineJabs } from '../public/lib/render.js';
import { followedShell } from '../public/lib/coach-view.js';
import { chartBounds, chartDateAxis, rangeFor } from '../public/lib/chart.js';
import { formatTime } from '../public/lib/time.js';
import { weightTrendFixture, WEIGHT_TREND_NOW, WEIGHT_TREND_VARIANTS } from '../scripts/weight-trend-fixtures.mjs';
import { wellnessFixture, WELLNESS_NOW } from '../scripts/wellness-fixtures.mjs';
import { textWidth, wordsFit } from './weight-trend-fixtures.mjs';
import { renderIntervalsSettings } from '../public/lib/intervals-ui.js';

// Layout round (174a, 175a). Synthetic data only; widths from the shared glyph-width model, not a browser.
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
const RULE_173A='.page-weight .weight-facts dd.no-value{font-size:15px;line-height:1.5;padding-top:4px}';
const RULE_175A='@media(max-width:300px){.overview-heading{flex-wrap:wrap}.overview-actions{margin-left:auto}.phase-list{grid-template-columns:minmax(0,1fr)}}';
const px=value=>parseFloat(value);
const sides=value=>{const p=String(value).trim().split(/\s+/).map(px);return {top:p[0],right:p[1]??p[0],bottom:p[2]??p[0],left:p[3]??p[1]??p[0]};};
const split=text=>{const out=[];let depth=0,start=0;for(let i=0;i<text.length;i++){const c=text[i];if(c==='('||c==='[')depth++;else if(c===')'||c===']')depth--;else if(c===','&&!depth){out.push(text.slice(start,i));start=i+1;}}return [...out,text.slice(start)].map(s=>s.trim()).filter(Boolean);};

// A bounded source cascade (no browser): the rules active at one layout width, in source order, comments
// removed. Media width queries use the layout width (as the preview frame does); colour-scheme blocks only
// set colours and keyframes no layout. Container queries and other conditions are kept apart as
// "conditional": the checks below fail if one of them could set a checked property.
function cascade(source,width){
  const rules=[],conditional=[];
  const visit=(text,into)=>{text=text.replace(/\/\*[\s\S]*?\*\//g,'');let start=0;
    while(start<text.length){const open=text.indexOf('{',start);if(open<0)break;let end=open+1,depth=1;while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}
      const head=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(head.startsWith('@')){
        if(head.includes('prefers-color-scheme')||head.startsWith('@keyframes'))continue;
        if(!/^@media\s*\((?:min|max)-width:\d+px\)(?:\s*and\s*\((?:min|max)-width:\d+px\))?$/.test(head)){visit(body,conditional);continue;}
        const min=head.match(/min-width:(\d+)px/),max=head.match(/max-width:(\d+)px/);if((!min||width>=+min[1])&&(!max||width<=+max[1]))visit(body,into);
      }else into.push({selectors:split(head),values:Object.fromEntries(body.split(';').filter(v=>v.includes(':')).map(v=>{const i=v.indexOf(':');return [v.slice(0,i).trim(),v.slice(i+1).trim()];}))});
    }};
  visit(source,rules);
  // Exact-selector lookup, as in the 172a/173a model: the merged declarations of rules naming this selector.
  const style=selector=>Object.assign({},...rules.filter(r=>r.selectors.includes(selector)).map(r=>r.values));
  return {rules,conditional,style};
}

// The element tree of rendered markup. Every element here is closed explicitly and no block starts inside a
// <p> (both asserted), so a tag stack builds the same tree as an HTML parser.
const VOID=new Set(['area','base','br','col','embed','hr','img','input','link','meta','source','track','wbr']);
const BLOCK=/^(?:address|article|aside|blockquote|details|dialog|div|dl|fieldset|figure|footer|form|h[1-6]|header|main|nav|ol|p|pre|section|table|ul)$/;
const decode=text=>text.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&');
function elements(html){
  const stack=[],all=[];let last=0;
  for(const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)){
    const text=decode(html.slice(last,m.index));last=m.index+m[0].length;for(const open of stack)open.text+=text;
    const [,close,raw,attrs]=m,tag=raw.toLowerCase();
    if(close){assert.equal(stack.at(-1)?.tag,tag,`</${tag}> closes the open element`);stack.pop();continue;}
    if(VOID.has(tag)||attrs.trim().endsWith('/'))continue;
    if(BLOCK.test(tag))assert.ok(!stack.some(open=>open.tag==='p'),`<${tag}> inside <p>`);
    const attr=Object.fromEntries([...attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map(a=>[a[1].toLowerCase(),a[2]??'']));
    const el={tag,classes:(attr.class??'').split(/\s+/).filter(Boolean),id:attr.id??null,attr,parent:stack.at(-1)??null,text:''};
    stack.push(el);all.push(el);
  }
  assert.equal(stack.length,0,'every element closed');
  return all;
}
// Selectors of tag, class, id and attribute parts joined by descendant or child combinators. Others
// (pseudo-classes, sibling combinators) are outside the model.
const compound=text=>{const p=text.match(/^([a-zA-Z][\w-]*|\*)?((?:[.#][\w-]+|\[[\w-]+(?:=(?:"[^"]*"|[\w-]+))?\])*)$/);return p&&{tag:p[1]&&p[1]!=='*'?p[1].toLowerCase():null,classes:[...p[2].matchAll(/\.([\w-]+)/g)].map(m=>m[1]),ids:[...p[2].matchAll(/#([\w-]+)/g)].map(m=>m[1]),attrs:[...p[2].matchAll(/\[([\w-]+)(?:=(?:"([^"]*)"|([\w-]+)))?\]/g)].map(m=>[m[1],m[2]??m[3]])};};
function parse(selector){
  const steps=[];let combinator=' ';
  for(const token of selector.replace(/\s*>\s*/g,' > ').split(/\s+/)){if(token==='>'){combinator='>';continue;}const c=compound(token);if(!c)return null;steps.push({...c,combinator});combinator=' ';}
  return steps;
}
const own=(el,c)=>(!c.tag||el.tag===c.tag)&&c.classes.every(k=>el.classes.includes(k))&&c.ids.every(id=>el.id===id)&&c.attrs.every(([k,v])=>k in el.attr&&(v===undefined||el.attr[k]===v));
function matches(el,steps,i=steps.length-1){
  if(!own(el,steps[i]))return false;if(!i)return true;
  if(steps[i].combinator==='>')return !!el.parent&&matches(el.parent,steps,i-1);
  for(let p=el.parent;p;p=p.parent)if(matches(p,steps,i-1))return true;
  return false;
}
// Could a selector the model cannot evaluate still apply to this element? Its last compound decides: its
// plain parts must match and, for :is() and :where(), one argument must; other pseudo-classes only narrow it.
// A pseudo-element is never the element itself, and :root is the html element.
const lastCompound=selector=>{let depth=0,start=0;for(let i=0;i<selector.length;i++){const c=selector[i];if(c==='('||c==='[')depth++;else if(c===')'||c===']')depth--;else if(!depth&&/[\s>+~]/.test(c))start=i+1;}return selector.slice(start);};
function mayMatch(el,selector){
  const last=lastCompound(selector.trim());
  if(last.includes('::')||last.startsWith(':root'))return false;
  const c=compound(last.replace(/:[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?/g,''));if(!c)return true;if(!own(el,c))return false;
  return [...last.matchAll(/:(?:is|where)\(((?:[^()]|\([^()]*\))*)\)/g)].every(m=>split(m[1]).some(alt=>mayMatch(el,alt)));
}
const could=(el,selector)=>{const steps=parse(selector);return steps?matches(el,steps):mayMatch(el,selector);};
const ranks=steps=>steps.reduce(([a,b,c],s)=>[a+s.ids.length,b+s.classes.length+s.attrs.length,c+(s.tag?1:0)],[0,0,0]);
const atLeast=(a,b)=>a[0]!==b[0]?a[0]>b[0]:a[1]!==b[1]?a[1]>b[1]:a[2]>=b[2];
// The cascaded value of one property on one element: the most specific matching rule wins, the later one on
// a tie; without one an inherited property comes from the parent. `names` lists the longhand and any
// shorthands that set it.
function computed(el,names,{rules,conditional},inherited=true){
  let best=null;
  for(const rule of conditional)if(names.some(n=>n in rule.values))for(const selector of rule.selectors)assert.ok(!could(el,selector),`a conditional rule may set ${names[0]}: ${selector}`);
  rules.forEach(rule=>{const name=names.find(n=>n in rule.values);if(!name)return;
    for(const selector of rule.selectors){const steps=parse(selector);
      if(!steps){assert.ok(!mayMatch(el,selector),`outside the model, may set ${names[0]}: ${selector}`);continue;}
      if(!matches(el,steps))continue;const rank=ranks(steps);if(!best||atLeast(rank,best.rank))best={rank,value:rule.values[name],selector};
    }});
  return best?.value??(inherited&&el.parent?computed(el.parent,names,{rules,conditional}):undefined);
}

// 174a: every place the weight facts render. Gated weights (9 of 28 days, 2 of the last 7) show "Not enough
// entries" next to values that exist; the Wellness fixture is the one of the Wellness previews.
const gated=()=>weightTrendFixture('gated');
const coach=(data,role)=>({...data,view_context:{id:'coach:synthetic-layout',role,shared_name:'Alex',picker_code:'K4P8',link_version:1,subject_revision:0}});
const chart=width=>({now:WEIGHT_TREND_NOW,chartWidth:width<=760?Math.round(width-40):600,chartHeight:width<=760?202:430});
const followed=(data,html)=>followedShell(html,data.view_context,[]);
const PLACES={
  'Weight page':w=>shell(renderWeight(gated(),chart(w)),'weight'),
  'Wellness':w=>shell(renderWellness(gated(),chart(w)),'wellness'),
  'Weight page, watch coach':w=>{const d=coach(gated(),'watch');return followed(d,shell(renderWeight(d,chart(w)),'weight'));},
  'Wellness, watch coach':w=>{const d=coach(gated(),'watch');return followed(d,shell(renderWellness(d,chart(w)),'wellness'));},
  'Wellness, planning coach':w=>{const d=coach(gated(),'planning');return followed(d,shell(renderWellness(d,chart(w)),'wellness'));},
  'Wellness fixture':()=>shell(renderWellness(wellnessFixture('owner'),{now:WELLNESS_NOW}),'wellness'),
  'Wellness fixture, watch coach':()=>{const d=wellnessFixture('watch');return followed(d,shell(renderWellness(d,{now:WELLNESS_NOW}),'wellness'));},
};
const WIDTHS=[360,390,761,1440,360/1.3,390/1.3];
const facts=html=>elements(html).filter(el=>el.tag==='dd'&&el.parent?.parent?.classes.includes('weight-facts'));
const sizes=(html,model)=>facts(html).map(dd=>({gated:dd.classes.includes('no-value'),text:dd.text,size:computed(dd,['font-size','font'],model),line:computed(dd,['line-height','font'],model),top:computed(dd,['padding-top','padding'],model,false)}));

test('174a: "Not enough entries" is 15 px at 360, 390, 761 and 1440 px (and at 130%) on the Weight page, Wellness and the coach views; values keep their size',()=>{
  assert.equal(css.split(RULE_173A).length,2,'the 173a rule, once');
  for(const width of WIDTHS){
    const model=cascade(css,width);
    for(const [place,render] of Object.entries(PLACES)){
      const label=`${place} at ${Number(width.toFixed(2))} px`,all=sizes(render(width),model);
      assert.ok(all.some(f=>f.gated)&&all.some(f=>!f.gated),label+': gated and shown facts');
      for(const fact of all){
        if(fact.gated)assert.deepEqual([fact.text,fact.size,fact.line,fact.top],['Not enough entries','15px','1.5','4px'],label);
        else assert.equal(fact.size,width>=761?'22px':'25px',`${label}: ${fact.text}`);
      }
    }
  }
  // Wellness embeds the Weight summary in a section that carries the Weight page's class, so the rule's
  // ancestor is there in every view: the computed value comes from the 173a selector itself.
  const wellness=elements(PLACES.Wellness(390)).find(el=>el.classes.includes('no-value'));
  const chain=[];for(let p=wellness;p;p=p.parent)chain.unshift(p.tag+p.classes.map(c=>'.'+c).join(''));
  assert.ok(chain.includes('section.page-weight.wellness-weight'),chain.join(' > '));
});

test('174a negative controls: without the 173a rule, or without the page-weight ancestor, the value size returns',()=>{
  const without=css.replace(RULE_173A,'');assert.notEqual(without,css);
  for(const width of [360,390,761,1440]){
    const big=width>=761?'22px':'25px';
    for(const place of ['Wellness','Wellness, watch coach','Weight page'])
      for(const fact of sizes(PLACES[place](width),cascade(without,width)).filter(f=>f.gated))assert.equal(fact.size,big,`${place} at ${width} px without the rule`);
    // A Weight section without the class would miss the rule (and the 22 px laptop rule): the model follows
    // ancestors, not selector text.
    const detached=PLACES.Wellness(width).replace('<section class="page-weight wellness-weight"','<section class="wellness-weight"');
    for(const fact of sizes(detached,cascade(css,width)).filter(f=>f.gated))assert.equal(fact.size,'25px',`detached section at ${width} px`);
  }
  // The model reads the cascade: a later, more specific rule would win over the 173a rule.
  const louder=css+'\n.page-wellness .page-weight .weight-facts dd.no-value{font-size:25px}';
  assert.equal(sizes(PLACES.Wellness(390),cascade(louder,390)).find(f=>f.gated).size,'25px');
  assert.equal(sizes(PLACES['Weight page'](390),cascade(louder,390)).find(f=>f.gated).size,'15px','the Weight page is not inside .page-wellness');
});

// 175a: the Overview at a phone width V and text size s is laid out at V / s CSS px (as root zoom does).
// Rows that cannot shrink: the heading (title and actions), the phase list's minimum column, the main
// navigation, the chart tools and every no-wrap text unit. Widths: glyph model; weight 600-650 is taken 10%
// wider, 500 5% (172a); arrow and plus glyphs, not in the model, are taken as 1 em.
const overviewData=()=>weightTrendFixture('shown');
const overviewHtml=layout=>{const data=overviewData();return shell(renderHome(data,{now:WEIGHT_TREND_NOW,chartWidth:Math.round(layout-40),range:rangeFor('1m',WEIGHT_TREND_NOW,engineJabs(data))}),'home');};
function overview(viewport,scale,source=css){
  const layout=viewport/scale,{style}=cascade(source,layout),main=sides(style('main').padding),content=layout-main.left-main.right;
  const heading=style('.overview-heading'),actions=style('.overview-actions'),action=style('.overview-actions button'),button=style('button'),pad=sides(action.padding);
  const title=textWidth('Overview',px(style('h1')['font-size']))*1.1;
  const actionWidth=text=>textWidth(text,px(action['font-size']))*1.1+pad.left+pad.right+2*px(button.border);
  const both=actionWidth('Log dose')+px(actions.gap)+actionWidth('Log ▾'),oneRow=title+px(heading.gap)+both;
  const wraps=heading['flex-wrap']==='wrap'&&oneRow>content,headingRows=wraps?[title,both]:[oneRow];
  const phase=px(style('.phase-list')['grid-template-columns'].match(/minmax\(([^,]+),/)?.[1]??0);
  // 172a navigation model: greedy rows when it may wrap.
  const nav=style('.sidebar nav'),link=style('.sidebar nav a'),navGap=px(String(nav.gap).split(' ').at(-1)),navRows=[[]];
  for(const item of ['Overview','Logbook','Plan','Settings'].map(t=>textWidth(t,px(link['font-size']))*1.05)){const row=navRows.at(-1),used=row.reduce((s,w)=>s+w,0)+navGap*row.length;if(nav['flex-wrap']==='wrap'&&row.length&&used+navGap+item>content)navRows.push([item]);else row.push(item);}
  const tool=style('.chart-tools button'),toolPad=sides(tool.padding),tools=4*(15+toolPad.left+toolPad.right+2*px(button.border))+4*px(style('.chart-tools').gap);
  const els=elements(overviewHtml(layout)),units=[
    ...els.filter(el=>el.classes.includes('jab-summary-unit')&&el.parent?.classes.includes('jab-summary-details')).map(el=>textWidth(el.text,14)*1.1),
    ...els.filter(el=>el.parent?.tag==='li'&&(el.tag==='time'||el.classes.includes('phase-name'))).map(el=>textWidth(el.text,14)*1.1),
    ...els.filter(el=>el.parent?.classes.includes('legend')).map(el=>28+5+textWidth(el.text,14)),
    ...els.filter(el=>el.parent?.classes.includes('footer-links')).map(el=>textWidth(el.text,14)),
  ];
  const rows={heading:Math.max(...headingRows),phase,nav:Math.max(...navRows.map(r=>r.reduce((s,w)=>s+w,0)+navGap*(r.length-1))),tools,units:Math.max(...units)};
  return {layout,content,wraps,headingRows,oneRow,rows,page:main.left+Math.max(content,...Object.values(rows))+main.right,action,button,actions};
}
test('long hCG next and last dose titles wrap at 360 and 390 px; dates stay grouped',()=>{
  const {data,medicine,plan}=iuFixture();
  data.plans=[plan];
  for(const width of [360,390]){
    const options={now:FIXTURE_NOW,chartWidth:width-40,month:'2030-03'};
    const model=cascade(css,width),padding=sides(model.style('main').padding);
    const available=width-padding.left-padding.right;
    const home=elements(renderHome(data,options)),doses=elements(renderJabs(data,options));
    const names=[home.find(el=>el.tag==='a'&&el.text.startsWith('Next dose:')&&el.text.includes(medicine.name)),
      home.find(el=>el.classes.includes('jab-summary-unit')&&el.text.startsWith('Last dose:')&&el.text.includes(medicine.name)),
      doses.find(el=>el.tag==='strong'&&el.parent?.classes.includes('plan-line')&&el.text.includes(medicine.name))];
    for(const title of names){
      assert.ok(title,'rendered title with the full hCG reference name');
      assert.equal(computed(title,['white-space'],model)??'normal','normal');
      assert.equal(computed(title,['overflow-wrap'],model),'anywhere');
      assert.ok(title.text.split(' ').every(word=>textWidth(word,14)*1.1<=available));
    }
    // The old unbreakable Next dose line exceeded even the main content width.
    assert.ok(textWidth(names[0].text,14)*1.1>available);
    const date=home.find(el=>el.parent?.classes.includes('jab-summary-details')&&el.classes.includes('jab-summary-unit'));
    assert.equal(computed(date,['white-space'],model),'nowrap');
    const upcoming=elements(renderPlan(data,options)).filter(el=>el.classes.includes('entry-subject')&&el.text.includes(medicine.name));
    assert.ok(upcoming.length);
    assert.match(css,/\.entry-heading>:is\(h2,h3,\.entry-subject,\.log-entry-title\)\{[^}]*max-width:100%[^}]*white-space:normal/);
  }
});

const SIZES=[[360,1],[390,1],[360,1.3],[390,1.3]];
const named=(v,s)=>`${v} px ${Math.round(s*100)}%`;

test('175a: no horizontal overflow on Overview at 360 and 390 px, 100% and 130%; 44 px actions; normal sizes and laptop unchanged',()=>{
  assert.equal(css.split(RULE_175A).length,2,'the 175a rule, once');
  for(const [viewport,scale] of SIZES){
    const o=overview(viewport,scale),label=named(viewport,scale);
    for(const [row,width] of Object.entries(o.rows))assert.ok(width<=o.content,`${label}: ${row} ${width.toFixed(1)} of ${o.content.toFixed(1)} px`);
    assert.ok(o.page<=o.layout+1e-9,`${label}: page ${o.page.toFixed(1)} of ${o.layout.toFixed(1)} px`);
    // The actions keep their size, padding and 44 px height; at 100% one heading row as before (L2).
    assert.deepEqual([o.action['font-size'],o.action.padding,o.button['min-height'],o.actions.gap],['14px','10px 8px','44px','6px'],label);
    assert.equal(o.wraps,scale!==1,label+': wraps only at 130%');
    if(scale!==1)assert.equal(o.actions['margin-left'],'auto',label+': the actions stay at the right');
  }
  // Laptop: the rule never applies; heading, actions and phase list as before.
  for(const width of [761,1000,1440]){const {style}=cascade(css,width);
    assert.deepEqual([style('.overview-heading')['flex-wrap'],style('.overview-actions')['margin-left'],style('.phase-list')['grid-template-columns']],['nowrap',undefined,'repeat(auto-fit,minmax(260px,1fr))'],String(width));}
});

test('175a negative controls: the baseline heading overflows at 130%, and so does the 260 px phase column at 360 px',()=>{
  const before=css.replace(RULE_175A,''),headingOnly=css.replace(RULE_175A,'@media(max-width:300px){.overview-heading{flex-wrap:wrap}.overview-actions{margin-left:auto}}');
  for(const viewport of [360,390]){
    const o=overview(viewport,1.3,before);
    assert.ok(!o.wraps&&o.oneRow>o.content,`${viewport} px 130% before: heading ${o.oneRow.toFixed(1)} > ${o.content.toFixed(1)} px`);
    assert.ok(o.page>o.layout,`${viewport} px 130% before: page ${o.page.toFixed(1)} > ${o.layout.toFixed(1)} px`);
  }
  // Wrapping the heading alone leaves the phase list's 260 px column wider than 236.9 px at 360 px and 130%.
  const half=overview(360,1.3,headingOnly);assert.ok(half.rows.phase>half.content&&half.page>half.layout,`phase ${half.rows.phase} > ${half.content.toFixed(1)} px`);
  assert.ok(overview(390,1.3,headingOnly).page<=300,'at 390 px the column just fits (260 of 260 px)');
  // Nearby valid case: at 100% the one-row heading fits both widths before and after.
  for(const viewport of [360,390])assert.ok(overview(viewport,1,before).oneRow<=overview(viewport,1,before).content,String(viewport));
});

// The Level graph's date labels as drawn: x, anchor and text, with their extent from the glyph model (14 px).
const SPACE=textWidth(' ',14);
const labels=svg=>[...svg.matchAll(/<text x="([^"]+)" y="250" text-anchor="(start|middle|end)" class="axis"(?: aria-label="([^"]+)")?>([^<]+)(?:<tspan x="([^"]+)" dy="15" font-size="13">([^<]+)<\/tspan>)?<\/text>/g)].map(([,x,anchor,spoken,first,secondX,second])=>{
  const text=second?first+' '+second:first, w=Math.max(textWidth(first,14),textWidth(second??'',13)),at=Number(x);
  if(second){assert.equal(secondX,x);assert.equal(spoken,text);}
  return {text,x:at,anchor,from:anchor==='start'?at:anchor==='end'?at-w:at-w/2,to:anchor==='start'?at+w:anchor==='end'?at:at+w/2};
});
const gaps=list=>list.slice(1).map((label,i)=>label.from-list[i].to);
// The baseline axis (four labels at thirds), to show what changed and where nothing did.
const baselineAxis=(start,end,width,settings,y=250)=>{const b=chartBounds(width);return Array.from({length:4},(_,i)=>{const time=start+(end-start)*i/3,x=b.left+(time-start)/(end-start)*(b.right-b.left);return `<text x="${x}" y="${y}" text-anchor="${i===0?'start':i===3?'end':'middle'}" class="axis">${formatTime(time,settings,true)}</text>`;}).join('');};
// Ranges at the Overview's 2w, 1m, 3m and All around the 1st and the 28th of every month, so every month name
// and one- and two-digit days appear.
const NOWS=Array.from({length:24},(_,i)=>Date.UTC(2026,i>>1,i%2?28:1,12));
const cases=()=>{const data=overviewData(),jabs=engineJabs(data);return NOWS.flatMap(now=>['2w','1m','3m','All'].map(range=>({now,range,...rangeFor(range,now,jabs),settings:data.settings})));};

test('175a: Level graph date labels never overlap at 360 and 390 px, 100% and 130%; the four labels stay wherever they fit',()=>{
  let kept=0,fewer=0;
  for(const [viewport,scale] of [...SIZES,[1280,1],[1440,1]]){
    const layout=viewport/scale,width=Math.round(layout<=760?layout-40:Math.min(layout,1200)-64),b=chartBounds(width);
    for(const c of cases()){
      const svg=chartDateAxis(c.start,c.end,width,c.settings),list=labels(svg),label=`${named(viewport,scale)} ${c.range} ${new Date(c.now).toISOString().slice(0,10)}`;
      assert.ok(list.length>=1&&list[0].from===b.left&&list.at(-1).to<=b.right+1e-9,label+': inside the plot');
      for(const gap of gaps(list))assert.ok(gap>=SPACE-1e-9,`${label}: ${gap.toFixed(1)} px apart (${list.map(l=>l.text).join(', ')})`);
      const old=baselineAxis(c.start,c.end,width,c.settings);
      if(gaps(labels(old)).every(gap=>gap>=SPACE-1e-9)){assert.equal(svg,old,label+': kept');kept++;}else{assert.ok(list.length<4,label);fewer++;}
    }
    // Normal sizes and laptop keep the four labels for every case.
    if(scale===1)for(const c of cases())assert.equal(chartDateAxis(c.start,c.end,width,c.settings),baselineAxis(c.start,c.end,width,c.settings),`${viewport} px ${c.range}`);
  }
  assert.ok(kept>0&&fewer>0);
});

test('175a negative control: at 130% the four baseline labels overlap at 237 and 260 px; three remain, spaced',()=>{
  const data=overviewData(),{start,end}=rangeFor('1m',WEIGHT_TREND_NOW,engineJabs(data));
  for(const [width,expected] of [[237,['31 Oct','15 Nov','30 Nov']],[260,['31 Oct','15 Nov','30 Nov']]]){
    const old=labels(baselineAxis(start,end,width,data.settings));assert.deepEqual(old.map(l=>l.text),['31 Oct','10 Nov','20 Nov','30 Nov']);
    assert.ok(gaps(old).some(gap=>gap<0),`${width} px before: ${gaps(old).map(g=>g.toFixed(1)).join(', ')}`);
    const now=labels(chartDateAxis(start,end,width,data.settings));assert.deepEqual(now.map(l=>l.text),expected);assert.ok(gaps(now).every(gap=>gap>=SPACE),`${width} px after: ${gaps(now).map(g=>g.toFixed(1)).join(', ')}`);
  }
  // Very narrow plots fall back to the two ends, then to the start alone, never to overlapping labels.
  for(const width of [180,150,120,90]){const list=labels(chartDateAxis(start,end,width,data.settings));assert.ok(gaps(list).every(gap=>gap>=SPACE),String(width));}
  assert.equal(labels(chartDateAxis(start,end,120,data.settings)).length,1);
});

test('266a: short axes have distinct, correctly placed labels at both text scales',()=>{
  const hour=3600000, start=Date.parse('2026-11-24T08:40:37.123Z');
  for(const timezone of ['Europe/Copenhagen','Asia/Kathmandu']) for(const time_format of ['12','24']){
    const settings={timezone,time_format};
    const date=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,day:'numeric',month:'short'});
    const clock=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour:time_format==='12'?'numeric':'2-digit',
      minute:'2-digit',hourCycle:time_format==='12'?'h12':'h23'});
    for(const viewport of [360,390,768,1440]) for(const scale of [1,1.3]){
      const layout=viewport/scale,width=Math.round(layout<=760?layout-40:Math.min(layout,1200)-64);
      const {left,right}=chartBounds(width);
      for(const hours of [...Array.from({length:72},(_,i)=>i+1),96,168,336,672,2016]){
        const end=start+hours*hour,svg=chartDateAxis(start,end,width,settings),list=labels(svg);
        const context=[timezone,time_format,viewport,scale,hours].join(' ');
        assert.ok(list.length>=2 && list.length<=4,context);
        assert.equal(new Set(list.map(l=>l.text)).size,list.length,context);
        assert.ok(list[0].from>=left && list.at(-1).to<=right+1e-9,context);
        assert.ok(gaps(list).every(gap=>gap>=SPACE-1e-9),context);
        for(const label of list){
          const at=Math.round(start+(label.x-left)/(right-left)*(end-start));
          if(label.text.includes(':')){
            assert.equal(at%60000,0,context);
            assert.equal(new Date(at).getUTCMinutes()%5,0,context);
            assert.equal(label.text,clock.format(at),context);
          }else assert.equal(label.text,date.format(at),context);
        }
        const old=baselineAxis(start,end,width,settings),before=labels(old);
        if(new Set(before.map(l=>l.text)).size===4 && gaps(before).every(gap=>gap>=SPACE)) assert.equal(svg,old,context);
      }
    }
  }
});

test('266a: small windows use a round local grid and a calendar day ends on a whole hour',()=>{
  const hour=3600000, settings={timezone:'Europe/Copenhagen',time_format:'24'};
  function axis(start,span,time_format='24',timezone=settings.timezone,width=350){
    const at=Date.parse(start);
    return labels(chartDateAxis(at,at+span,width,{timezone,time_format})).map(l=>l.text);
  }
  assert.deepEqual(axis('2026-11-24T08:40Z',hour),['09:45','10:00','10:15','10:30']);
  assert.deepEqual(axis('2026-11-24T08:40Z',6*hour),['10:00','12:00','14:00']);
  assert.deepEqual(axis('2026-11-24T03:55Z',6*hour,'24','Asia/Kathmandu'),['10:00','12:00','14:00']);
  assert.deepEqual(axis('2026-11-23T23:00Z',24*hour-1),['00:00','06:00','12:00','18:00']);
  assert.deepEqual(axis('2026-11-23T23:00Z',24*hour-1,'12'),['12:00 am','12:00 pm','6:00 pm']);
  assert.deepEqual(axis('2026-11-23T23:00Z',24*hour-1,'12',settings.timezone,700),['12:00 am','6:00 am','12:00 pm','6:00 pm']);
  assert.deepEqual(axis('2026-11-24T08:41Z',8*60000),['24 Nov']);
  assert.deepEqual(axis('2026-11-24T08:41Z',9*60000),['09:45','09:50']);
});

test('266a: skipped and repeated Copenhagen hours land at their real instants',()=>{
  const width=960,{left,right}=chartBounds(width),hour=3600000;
  // From local midnight on the 25-hour Sunday, 24 elapsed hours still land on Sunday.
  const fall=Date.parse('2026-10-24T22:00Z'),settings={timezone:'Europe/Copenhagen',time_format:'24'};
  assert.deepEqual(labels(baselineAxis(fall,fall+72*hour,350,settings)).map(l=>l.text),['25 Oct','25 Oct','26 Oct','27 Oct']);
  assert.deepEqual(labels(chartDateAxis(fall,fall+72*hour,350,settings)).map(l=>l.text),['25 Oct','26 Oct','27 Oct']);
  for(const [startISO,expected] of [
    ['2026-03-29T00:30Z',['01:40 GMT+1','03:00 GMT+2','03:20 GMT+2']],
    ['2026-10-25T00:30Z',['02:40 GMT+2','02:00 GMT+1','02:20 GMT+1']],
  ]){
    const start=Date.parse(startISO);
    const list=labels(chartDateAxis(start,start+hour,width,{timezone:'Europe/Copenhagen',time_format:'24'}));
    assert.deepEqual(list.map(l=>l.text),expected);
    assert.deepEqual(list.map(l=>Math.round((l.x-left)/(right-left)*60)),[10,30,50]);
    for(const viewport of [360,390,768,1440]) for(const scale of [1,1.3]) for(const time_format of ['12','24']){
      const layout=viewport/scale,w=Math.round(layout<=760?layout-40:Math.min(layout,1200)-64);
      const ticks=labels(chartDateAxis(start,start+hour,w,{timezone:'Europe/Copenhagen',time_format}));
      assert.ok(ticks.length>=2 && ticks.length<=4 && new Set(ticks.map(t=>t.text)).size===ticks.length);
      assert.ok(ticks.every(t=>/GMT\+[12]$/.test(t.text)));
      assert.ok(gaps(ticks).every(gap=>gap>=SPACE-1e-9));
    }
  }
  const hourChange=Date.parse('2026-03-29T00:00Z');
  const tight=labels(chartDateAxis(hourChange,hourChange+3*hour,320,{timezone:'Europe/Copenhagen',time_format:'12'}));
  assert.ok(tight.length>=2 && tight.every(t=>/GMT\+[12]$/.test(t.text)) && gaps(tight).every(gap=>gap>=SPACE-1e-9));
  const halfHour=Date.parse('2026-10-03T15:00Z');
  const lordHowe=labels(chartDateAxis(halfHour,halfHour+hour,width,{timezone:'Australia/Lord_Howe',time_format:'24'}));
  assert.deepEqual(lordHowe.map(t=>t.text),['01:40 GMT+10:30','02:40 GMT+11','03:00 GMT+11']);
  assert.deepEqual(lordHowe.map(t=>Math.round((t.x-left)/(right-left)*60)),[10,40,60]);
  const firstTwo=Date.parse('2026-10-25T00:00Z');
  for(const [startISO,hours] of [['2026-03-28T23:00Z',23],['2026-10-24T22:00Z',25]]){
    const start=Date.parse(startISO);
    for(const w of [237,260]) for(const time_format of ['12','24']){
      const narrow=chartDateAxis(start,start+hours*hour-1,w,{timezone:'Europe/Copenhagen',time_format});
      const ticks=labels(narrow);
      assert.ok(ticks.length>=2 && ticks.length<=4 && gaps(ticks).every(gap=>gap>=SPACE-1e-9));
      assert.ok(ticks.every(t=>/:00\b.*GMT\+[12]$/.test(t.text)));
      if(w===237 && time_format==='12')assert.match(narrow,/<tspan/);
    }
  }
  const repeated=labels(chartDateAxis(firstTwo,firstTwo+hour,width,settings));
  assert.deepEqual(repeated.map(l=>l.text),['02:00 GMT+2','02:20 GMT+2','02:40 GMT+2','02:00 GMT+1']);
  assert.deepEqual(repeated.map(l=>Math.round((l.x-left)/(right-left)*60)),[0,20,40,60]);
});

test('266a: Overview renders the one-day zoom limit with distinct days',()=>{
  const data=overviewData(),now=Date.parse('2026-11-24T12:00Z');
  const range={start:now-12*3600000,end:now+12*3600000};
  assert.deepEqual(labels(baselineAxis(range.start,range.end,350,data.settings)).map(l=>l.text),
    ['24 Nov','24 Nov','24 Nov','25 Nov']);
  const page=renderHome(data,{now,range,chartWidth:350});
  assert.deepEqual(labels(page).map(l=>l.text),['24 Nov','25 Nov']);
});

// 184a: the check-in buttons (Overview "How do you feel right now?" and Wellness; coach views show read-only
// text) at a phone width V and text size s, laid out at V / s CSS px. Per row: the label column and gap from
// the row's grid, then three equal buttons (flex 1, min-width 0) with the buttons' gap. A label fits when its
// glyph-model width (weight 600: 10% wider) is within its button's content box (width minus padding and border).
const RULE_184A='@media(max-width:300px){.checkin-panel .daily-rating{grid-template-columns:minmax(0,1fr)}}';
const CHECKIN_PAGES={Overview:layout=>overviewHtml(layout),Wellness:()=>shell(renderWellness(wellnessFixture('owner'),{now:WELLNESS_NOW}),'wellness')};
const CHECKIN_SIZES=[360,364,390].flatMap(v=>[[v,1],[v,1.3]]);
function checkinRows(viewport,scale,page,source=css){
  const layout=viewport/scale,model=cascade(source,layout),main=sides(model.style('main').padding),content=layout-main.left-main.right;
  const els=elements(CHECKIN_PAGES[page](layout)),rows=els.filter(el=>el.classes.includes('daily-rating')&&el.parent?.classes.includes('checkin-controls'));
  return {layout,content,rows:rows.map(row=>{
    const controls=Math.min(content,px(computed(row.parent,['max-width'],model,false)??Infinity));
    const columns=computed(row,['grid-template-columns','grid-template','grid'],model,false),gap=px(computed(row,['column-gap','gap'],model,false));
    const label=columns.startsWith('minmax(0,1fr)')?0:px(columns)+gap,choices=els.find(el=>el.parent===row&&el.classes.includes('feeling-choices'));
    const buttons=els.filter(el=>el.parent===choices&&el.tag==='button'),between=px(computed(choices,['column-gap','gap'],model,false));
    const width=(controls-label-between*(buttons.length-1))/buttons.length;
    return {kind:row.attr['data-rating-kind'],columns,labelText:els.find(el=>el.parent===row&&el.tag==='span').text,labelColumn:label?px(columns):controls,
      buttons:buttons.map(button=>{const pad=sides(computed(button,['padding'],model,false)),border=px(String(computed(button,['border'],model,false)).split(/\s+/)[0]);
        const size=px(computed(button,['font-size','font'],model)),weight=Number(computed(button,['font-weight','font'],model));
        return {text:button.text,box:width-pad.left-pad.right-2*border,need:textWidth(button.text,size)*(weight>=600?1.1:weight>=500?1.05:1)};})};
  })};
}
test('184a: every check-in label fits inside its button at 360, 364 and 390 px with 100% and 130% text, on Overview and Wellness; no sideways scroll',()=>{
  assert.equal(css.split(RULE_184A).length,2,'the 184a rule, once');
  for(const page of Object.keys(CHECKIN_PAGES))for(const [viewport,scale] of CHECKIN_SIZES){
    const {rows,content}=checkinRows(viewport,scale,page),label=`${page} ${named(viewport,scale)}`;
    assert.deepEqual(rows.map(r=>r.kind),['feeling','hunger','cravings','readiness'],label);
    for(const row of rows)for(const b of row.buttons)assert.ok(b.need<=b.box,`${label}: "${b.text}" ${b.need.toFixed(1)} of ${b.box.toFixed(1)} px`);
    // The row label fits its column (or the full width once it sits above the buttons), and the rows never exceed the content width.
    for(const row of rows)assert.ok(textWidth(row.labelText,14)<=row.labelColumn,`${label}: ${row.labelText}`);
    assert.ok(rows.every(row=>row.buttons.every(b=>b.box>0)),label);assert.ok(content>0);
    assert.equal(rows[0].columns,scale===1?'74px minmax(0,1fr)':'minmax(0,1fr)',label+': label above the buttons only at 130%');
  }
  // Where labels already fit (normal text sizes, laptop) the rows keep their earlier columns: the rule never applies.
  for(const width of [301,320,360,364,390,761,1000,1440])assert.equal(cascade(css,width).rules.some(r=>r.values['grid-template-columns']==='minmax(0,1fr)'&&r.selectors.includes('.checkin-panel .daily-rating')),false,String(width));
});
test('184a negative control: without the rule "Strong" runs past its button at 360, 364 and 390 px at 130%; at 100% it fits as before',()=>{
  const before=css.replace(RULE_184A,'');assert.notEqual(before,css);
  for(const page of Object.keys(CHECKIN_PAGES))for(const viewport of [360,364,390]){
    const tight=checkinRows(viewport,1.3,page,before).rows.find(r=>r.kind==='hunger').buttons.find(b=>b.text==='Strong');
    assert.ok(tight.need>tight.box,`${page} ${viewport} px 130% before: ${tight.need.toFixed(1)} > ${tight.box.toFixed(1)} px`);
    const fits=checkinRows(viewport,1,page,before).rows.flatMap(r=>r.buttons);assert.ok(fits.every(b=>b.need<=b.box),`${page} ${viewport} px 100% before`);
    // At 100% the rendering is the same with and without the rule.
    assert.deepEqual(checkinRows(viewport,1,page).rows,checkinRows(viewport,1,page,before).rows,`${page} ${viewport} px 100%`);
  }
});
test('184a previews: Overview and Wellness check-in buttons at 130% at 360, 364 and 390 px, light and dark',()=>{
  const read=name=>readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
  for(const width of [360,364,390])for(const theme of ['light','dark'])for(const name of [`overview-text130-${width}-${theme}`,`wellness-checkin-text130-${width}-${theme}`]){
    assert.ok(WEIGHT_TREND_VARIANTS.some(v=>v.name===name),name);
    const html=read(name);assert.ok(html.includes(`--preview-width:${Number((width/1.3).toFixed(2))}px;zoom:1.3`),name);
    assert.ok(html.includes('@container preview (max-width:300px){.checkin-panel .daily-rating{grid-template-columns:minmax(0,1fr)}}'),name+': the 184a rule');
    assert.match(html,/<div class="feeling-choices" role="group" aria-label="Hunger">/,name);assert.ok(html.includes(`data-theme="${theme}"`),name);
  }
});

test('175a/174a previews: Overview at 130% at 360 and 390 px, Wellness with the gated weights at 390, 1440 and 360 px at 130%',()=>{
  const read=name=>readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
  for(const width of [360,390])for(const theme of ['light','dark']){
    const name=`overview-text130-${width}-${theme}`,html=read(name);assert.ok(WEIGHT_TREND_VARIANTS.some(v=>v.name===name),name);
    assert.ok(html.includes(`--preview-width:${Number((width/1.3).toFixed(2))}px;zoom:1.3`),name);
    assert.ok(html.includes('@container preview (max-width:300px){.overview-heading{flex-wrap:wrap}.overview-actions{margin-left:auto}.phase-list{grid-template-columns:minmax(0,1fr)}}'),name+': the 175a rule');
    const list=labels(html.match(/<div id="chart"[\s\S]*?<\/svg>/)[0]);assert.deepEqual(list.map(l=>l.text),['31 Oct','15 Nov','30 Nov'],name);assert.ok(gaps(list).every(gap=>gap>=SPACE),name);
  }
  for(const [width,scale] of [[390,1],[1440,1],[360,1.3]])for(const theme of ['light','dark']){
    const name=`wellness-weight-gated-${scale===1?'':'text130-'}${width}-${theme}`,file=new URL(`../../preview/${name}.html`,import.meta.url);assert.ok(existsSync(file),name);
    const html=read(name),gatedFacts=facts(html).filter(dd=>dd.classes.includes('no-value'));
    assert.equal(gatedFacts.length,2,name+': Trend (28 days) and 7-day average');
    for(const dd of gatedFacts){const chain=[];for(let p=dd;p;p=p.parent)chain.push(p.classes.join('.'));assert.ok(chain.includes('page-weight.wellness-weight'),name);}
    assert.ok(html.includes(RULE_173A),name+': the 173a rule');assert.equal(html.includes('zoom:1.3'),scale!==1,name);
  }
});

// Soft launch: the Intervals.icu "Coming soon" card reuses the card styles (panel, h2, the existing .pill tag)
// and fits a 360 px phone at 100% and 130% text: every unit that cannot wrap is within the content width.
test('soft launch: the Coming soon card fits a 360 px phone at 100% and 130% text, with the shared card styles',()=>{
  const html=renderIntervalsSettings({intervals_enabled:true,settings:{timezone:'UTC'},intervals:{state:'none',coming_soon:true,days:0,weights:0}});
  const heading=elements(html).find(el=>el.tag==='h2');
  assert.deepEqual([heading.text,elements(html).find(el=>el.classes.includes('pill'))?.text],['Intervals.icu Coming soon','Coming soon']);
  assert.match(html,/^<section class="panel garmin-settings intervals-settings"/);
  for(const scale of [1,1.3]){
    const width=360/scale,{style}=cascade(css,width);
    const main=sides(style('main').padding),panel=sides(style('.panel').padding),content=width-main.left-main.right-panel.left-panel.right;
    const h2=px(style('h2')['font-size']),pill=style('.pill'),text=px(style(':root')['font-size']);
    assert.deepEqual([pill.display,pill['white-space']],['inline-block','nowrap']);
    // Weight 650 is taken 10% wider (172a). The heading may wrap before the tag; each part fits alone.
    assert.ok(textWidth('Intervals.icu',h2)*1.1<=content,`${scale}: name`);
    assert.ok(textWidth('Coming soon',px(pill['font-size']))+px(pill['margin-left'])<=content,`${scale}: tag`);
    assert.ok(wordsFit('Import weight, resting HR, HRV and sleep from Intervals.icu.',text,content),`${scale}: line`);
  }
});
