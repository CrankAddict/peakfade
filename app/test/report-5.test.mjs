import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { bootApp, respond, settle, A, meta } from './load-harness.mjs';
import { reportModel, reportPeriod, newReportState } from '../public/lib/report.js';
import { renderReport, renderReportSheet, renderTimeline, renderKeyFor, reportRoute, openReport, pageOneSpace, reportSettings, PAPERS, TIMELINE_GROUPS, WIDE, NARROW, LEVEL_NOTE } from '../public/lib/report-ui.js';
import { reportFixture, reportDose, REPORT_NOW as now, REPORT_NOTES, REPORT_ZONE } from '../scripts/report-fixtures.mjs';
import { stressFixture, STRESS_FROM, STRESS_TO, STRESS_STOPPED } from '../scripts/report-stress-fixtures.mjs';
import { REPORT_PAGES, printRules } from '../scripts/report-previews.mjs';
import { renderRecap, renderRecapNavigation, recapNavigation } from '../public/lib/recap-ui.js';
import { renderPlan } from '../public/lib/planner-ui.js';
import { settingsView, settingsRoute } from '../public/lib/render.js';
import { addDays } from '../public/lib/planner.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { undoRound5Part2a } from './round5-2a-words.mjs';
import { historyAccount, SWITCHER, nauseaAfter, PLAN_NOW } from './combination-fixture.mjs';

// report-5-1 (Daniel 60627 to 60633, 17a, 18a, 19a): print fill, the phone timeline, the repeated charts and
// where the report is found. Made-up data (scripts/report-fixtures.mjs and report-stress-fixtures.mjs).
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const state=(values={})=>({...newReportState(),...values});
const dataOf=kind=>typeof kind==='string'?reportFixture(kind):kind;
const model=(kind,values={})=>reportModel(dataOf(kind),state(values),now);
const sheet=(kind,values={})=>{const data=dataOf(kind),options=state(values);return renderReportSheet(data,reportModel(data,options,now),options,{now});};
const part=(html,id)=>{const from=html.indexOf(`data-report-section="${id}"`);return from<0?'':html.slice(from,html.indexOf('</section>',from));};
const sha=text=>createHash('sha256').update(text).digest('hex').slice(0,16);

// --- Numbers stay (constraint) ---
// Every word and number of the sheet outside the graphs and their keys; only "Dots mark doses taken." went with its chart.
// 66a (i18n-3-10): the sleep line reads "3 under 7 h (1 under 5 h)"; restoring its earlier words reproduces the digests.
// Round 5 part 2a: undoing exactly this round's English (Mood, Energy, medicine, the navel site names) as well.
const figures=html=>undoRound5Part2a(html).replace(/<figure class="report-timeline">[\s\S]*?<\/figure>/g,' ').replace(/<svg[\s\S]*?<\/svg>/g,' ').replace(/<div class="report-key">[\s\S]*?<\/div>(?:<p class="fine">[\s\S]*?<\/p>)?/g,' ')
  .replace('Dots mark doses taken. ','').replace(/<[^>]+>/g,' ').replace(/\bSept\b/g,'Sep').replace(/\s+/g,' ').trim()
  .replace(/(\d+) under 7 h \((\d+) under 5 h\)/g,'$1 under 7 h, $2 of them under 5 h');
// Taken from the round before this one (api-off-fixes-1): the figures, and the wide timeline as the screen shows it.
const BEFORE=[
  ['full',{},'62e007c8db9376e2','618abf0faed9c4d6'],
  ['full',{period:'12w'},'77e50f918603ca78','b59ddb95528a6392'],
  ['full',{period:'first'},'f4711df3520280b6','c317f6527994227c'],
  ['full',{period:'12w',notes:true,name:'Alex Example',note:'Nausea was worse after the change to 1 mg.\nShould I stay on this dose until January?'},'ccd188fbddeadf39','b59ddb95528a6392'],
  ['full',{period:'custom',from:'2026-10-01',to:'2026-10-30'},'43554b34d897fa04','cc8c925897108cc5'],
  ['two',{},'91251083dfd60ae2','377eaf9b15834a27'],
  ['two',{period:'12w',notes:true},'ce91729aacfb0f80','89eba93c42d68349'],
  ['two',{period:'first'},'b837676f0ca357b8','2b8cd26c4e6e70cb'],
  ['sparse',{notes:true},'02fcf7a273a29936','eaf70ae84433cc73'],
  ['year',{period:'first',notes:true},'b3828f14bcd37669','024275fbd5e987cd'],
  ['empty',{},'ca824ad3a07775ff','e3b0c44298fc1c14'],
];
test('the existing examples keep every figure and word, and the wide timeline, as before this round',()=>{
  for(const [kind,values,before,drawing] of BEFORE){
    const data=reportFixture(kind);
    assert.equal(sha(figures(sheet(data,values))),before,`${kind} ${JSON.stringify(values)}`);
    assert.equal(sha(renderTimeline(model(data,values),data.settings,{width:WIDE}).svg.replace(/\bSept\b/g,'Sep')),drawing,`${kind} ${JSON.stringify(values)} drawing`);
  }
  // Negative control: one weigh-in 0.1 kg away changes both.
  const data=reportFixture('full'),last=data.raw_weights??data.weights;last.find(w=>w.id==='weight-2026-11-30').kg+=.1;const other=withEffectiveWeights({...data,weights:last,raw_weights:undefined});
  assert.notEqual(sha(figures(sheet(other))),BEFORE[0][2]);
});

// --- 18a: the repeated charts ---
test('the Estimated level and Weight sections have no graph and no key; their sentences, figures and lines stay',()=>{
  for(const [kind,values] of [['full',{}],['full',{period:'12w'}],['two',{}],['year',{period:'first'}],[stressFixture(),{period:'first'}]])for(const id of ['level','weight']){
    const html=part(sheet(kind,values),id);assert.ok(html.length>100,id);assert.doesNotMatch(html,/<svg|report-key|class="chart"|report-wide|report-narrow/,`${id}`);
  }
  const html=sheet('full'),level=part(html,'level'),weight=part(html,'weight');
  assert.match(level,/<p>On 30 Nov 2026, 20:15: <strong>[^<]+<\/strong>, \d+% of latest-dose peak\. 7-day average \d+\.\d+\smg\. Highest in this period \d+\.\d+\smg\.<\/p>/);
  assert.ok(level.includes(`<p class="fine">${LEVEL_NOTE} The amount in the body is calculated from the logged doses.</p>`));assert.doesNotMatch(html,/Dots mark/);
  for(const name of ['Start of period','End of period','Change','7-day average','Weigh-ins'])assert.ok(weight.includes(`<dt>${name}</dt>`),name);
  // The timeline is the only graph left, and it still shows both.
  assert.equal((html.match(/<figure/g)??[]).length,1);assert.ok(html.indexOf('</figure>')<html.indexOf('class="report-details"'));assert.doesNotMatch(html.slice(html.indexOf('class="report-details"')),/<svg/);
  for(const word of ['Estimated level','Weigh-in','7-day average'])assert.ok(html.slice(0,html.indexOf('class="report-details"')).includes(word),word);
  assert.doesNotMatch(read('../public/lib/report-ui.js'),/renderChart/);
});

// --- 17a: the print fill ---
const {inner:printCss,a4:a4Css,rest:screenCss}=printRules(read('../public/report.css'));
const texts=svg=>[...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*?( text-anchor="end")?>([^<]*)<\/text>/g)].map(m=>({x:Number(m[1]),y:Number(m[2]),end:!!m[3],text:m[4].replace(/\s/g,' ')}));
// The height of each lane with numbers, from its upper and lower number beside the plot (level, weight, then the body rows).
const laneHeights=svg=>{const marks=texts(svg).filter(t=>t.end&&t.x===108),out=[];for(let i=0;i<marks.length;i+=2)out.push(marks[i+1].y-(marks[i].y-8));return out;};
const printed=(html,paper)=>new RegExp(`<div class="report-print report-print-${paper}">(<svg[\\s\\S]*?</svg>)</div>`).exec(html)?.[1]??'';
const boxHeight=svg=>Number(/viewBox="0 0 700 (\d+)"/.exec(svg)[1]);

test('print: the timeline is drawn for A4 and for US Letter in the space page 1 has left, mostly in HRV, resting HR and sleep',()=>{
  for(const [kind,values] of [['full',{}],['full',{period:'12w'}],['full',{period:'first'}],[stressFixture({medicines:1,effects:'few'}),{period:'first'}],[stressFixture({medicines:1}),{period:'12w'}]]){
    const data=dataOf(kind),html=sheet(data,values),m=model(data,values),screen=renderTimeline(m,data.settings,{width:WIDE}),base=laneHeights(screen.svg);
    assert.match(html,/<section class="report-summary report-fill-letter report-fill-a4">/);assert.equal(base.length,5,'level, weight, HRV, resting HR, sleep');
    const heights={};
    for(const paper of ['letter','a4']){
      const svg=printed(html,paper),lanes=laneHeights(svg),extra=lanes.map((h,i)=>h-base[i]),total=boxHeight(svg)-screen.height;heights[paper]=boxHeight(svg);
      assert.ok(total>=15,`${paper} grows`);assert.ok((extra[2]+extra[3]+extra[4])/total>=.8,`${paper}: mostly the body rows`);assert.ok(extra.every(n=>n>=0));
      // The same rows, names and numbers as on screen; only the heights differ.
      assert.deepEqual(texts(svg).map(t=>t.text),texts(screen.svg).map(t=>t.text));
    }
    assert.ok(heights.a4>heights.letter+40,'A4 is longer');
    assert.ok(laneHeights(printed(html,'a4')).slice(2).every(h=>h>=26*2),'on A4 each body row is at least twice its screen height');
  }
});
test('print: page 1 is one sheet high, its drawing may shrink but not spill, and screens never show the print drawings',()=>{
  const flat=css=>css.replace(/\/\*[\s\S]*?\*\//g,'');
  for(const [css,paper,height] of [[flat(printCss),'letter',251],[flat(a4Css),'a4',269]]){
    assert.ok(css.includes(`.report-fill-${paper}{display:flex;flex-direction:column;height:${height}mm}`),paper);assert.equal(PAPERS[paper].height,height);
    for(const rule of [`.report-fill-${paper}>.report-timeline{flex:0 1 auto;min-height:0;display:flex;flex-direction:column}`,`.report-fill-${paper} .report-drawing{display:none}`,`.report-fill-${paper}>.report-timeline>.report-print-${paper}{display:block;flex:0 1 auto;min-height:0}`,
      `.report-fill-${paper}>.report-timeline .report-svg{max-height:100%}`,`.report-fill-${paper}>.report-footer{margin-top:auto`])assert.ok(css.includes(rule),rule);
  }
  assert.ok(a4Css.includes('.report-fill-a4>.report-timeline>:is(.report-print-letter,.report-print-over){display:none}'));
  // Letter is 279.4 mm, A4 297 mm, and the page margins are 12 and 14 mm: the sheet's height is inside both.
  assert.ok(PAPERS.letter.height<=279.4-26&&PAPERS.a4.height<=297-26&&PAPERS.letter.width<=215.9-28&&PAPERS.a4.width<=210-28);
  // A4 by its shape, with and without its margins; Letter never matches. A landscape or phone window never does either.
  const [,low,high]=/@media print and \(min-aspect-ratio:(\d+\/\d+)\) and \(max-aspect-ratio:(\d+\/\d+)\) and \(min-height:900px\)\{/.exec(read('../public/report.css')),ratio=text=>text.split('/').reduce((a,b)=>a/b),isA4=(w,h)=>w/h>=ratio(low)&&w/h<=ratio(high);
  for(const [w,h] of [[210,297],[182,271],[190,277]])assert.ok(isA4(w,h),`A4 ${w} x ${h}`);
  for(const [w,h] of [[215.9,279.4],[187.9,253.4],[195.9,259.4],[1440,900],[412,915],[215.9,355.6]])assert.ok(!isA4(w,h),`${w} x ${h}`);
  // On screen neither print drawing shows, and phones and print keep their own layout.
  assert.match(screenCss,/\n\.report-print\{display:none\}\n/);assert.match(printCss,/\.report-wide\{display:block\}/);assert.match(printCss,/\.report-narrow\{display:none\}/);
  // Page 1 stays the summary alone.
  assert.match(printCss,/\.report-summary:not\(:last-child\)\{break-after:page\}/);
});
test('print: a section may break after its first content; a heading, a table row, the figures and a graph never split',()=>{
  // Round 4 kept whole sections together; a section that did not fit left up to a fifth of a page empty.
  assert.doesNotMatch(printCss,/\.report-section[^{]*\{break-inside:avoid\}|\[data-report-section=[^\]]*\][^{]*\{break-inside/);
  const whole=/\n  (\.report-table tr,[^{]*)\{break-inside:avoid\}/.exec(printCss)[1].split(',');
  for(const selector of ['.report-table tr','.report-sheet svg','.report-sheet figure','.report-facts','.report-tiles>div'])assert.ok(whole.includes(selector),selector);
  for(const rule of ['.report-section>h3{break-inside:avoid;break-after:avoid}','.report-table thead{display:table-header-group;break-inside:avoid;break-after:avoid}','.report-table tbody>tr:first-child{break-before:avoid}','.report-level h4,.report-notes dt{break-after:avoid}','.report-section>.fine,.report-footer{break-before:avoid}','.report-notes dd{orphans:3;widows:3}'])assert.ok(printCss.includes(rule),rule);
  assert.ok(!whole.includes('.report-notes>div'),'a long note may continue on the next page');
  assert.match(printCss,/\.report-section>h3::after\{content:"";display:block;height:48pt;margin-bottom:-48pt\}/,'a heading keeps room for its first content');
});
test('print: a crowded page 1 keeps every row, cuts the gaps first and the body rows last; with too little room the row groups stand alone',()=>{
  const data=stressFixture(),m=model(data,{period:'first',notes:true}),html=sheet(data,{period:'first',notes:true}),screen=renderTimeline(m,data.settings,{width:WIDE});
  assert.equal(m.meds.length,3);assert.match(html,/<section class="report-summary report-fill-letter report-fill-a4">/);
  for(const paper of ['letter','a4']){
    const svg=printed(html,paper),lanes=laneHeights(svg);assert.equal(lanes.length,7);assert.ok(boxHeight(svg)<screen.height);
    assert.ok(lanes.slice(0,3).every(h=>h>=28)&&lanes[3]>=30&&lanes.slice(4).every(h=>h>=22),`${lanes}`);
  }
  // At a size between, only the gaps and the level and weight rows have given way.
  const some=laneHeights(renderTimeline(m,data.settings,{width:WIDE,fill:screen.height-60}).svg);assert.deepEqual(some.slice(4),[26,26,26]);assert.ok(some[0]<48);
  // A long note beside three medicines leaves too little: each row group is a graph of its own, at its own size, that
  // no page break splits. Page 1 holds as many as fit; the rest and the details follow without a page break of their own.
  const long=sheet(data,{period:'first',note:'x yz '.repeat(80)});assert.match(long,/<section class="report-summary report-over">/);assert.doesNotMatch(long,/report-print-(?:letter|a4)/);
  const group=only=>renderTimeline(m,data.settings,{width:WIDE,only});assert.ok(long.includes(`<div class="report-print report-print-over">${TIMELINE_GROUPS.map(only=>group(only).svg).join('')}</div>`));
  assert.deepEqual(TIMELINE_GROUPS.flatMap(only=>texts(group(only).svg).filter(t=>!/^\d+ [A-Z]/.test(t.text)).map(t=>t.text)),texts(screen.svg).filter(t=>!/^\d+ [A-Z]/.test(t.text)).map(t=>t.text),'the same rows and numbers');
  assert.ok(laneHeights(TIMELINE_GROUPS.map(only=>group(only).svg).join('')).join()===laneHeights(screen.svg).join(),'at their own size');
  for(const rule of ['.report-summary.report-over:not(:last-child){break-after:auto}','.report-timeline .report-svg{max-height:190mm}','.report-over .report-drawing{display:none}','.report-over .report-print-over{display:block}','.report-over .report-timeline{break-inside:auto}','.report-timeline figcaption{break-after:avoid}'])assert.ok(printCss.includes(rule),rule);
  // A short note fits on A4 only: A4 is filled as usual, US Letter takes the graphs of the groups.
  const short=sheet(data,{period:'first',note:'A question for the next visit.\nAnd one more.'});assert.match(short,/<section class="report-summary report-fill-a4 report-over">/);assert.ok(printed(short,'a4'));assert.equal(printed(short,'letter'),'');assert.match(short,/report-print-over"/);
  for(const rule of ['.report-summary.report-fill-a4:not(:last-child){break-after:page}','.report-fill-a4+.report-details{margin-top:0}',':is(.report-print-letter,.report-print-over){display:none}'])assert.ok(a4Css.includes(rule),rule);
  // Nothing to draw: neither.
  assert.match(sheet('empty'),/<section class="report-summary"><header/);
  // Few lanes: each grows to its own limit, not further.
  const sparse=sheet('sparse');assert.deepEqual(laneHeights(printed(sparse,'a4')),[520]);
});
test('the space left on page 1 follows its content: less with a note, more rows or more key, and more on A4 than on US Letter',()=>{
  const cell=(head,value)=>`<td data-label="${head}"><div>${value}</div></td>`,row=name=>`<tr>${cell('Medicine',name)}${cell('Schedule','Every 7 days (Saturday) at 09:10')}</tr>`,table=rows=>`<table class="report-table"><thead><tr><th scope="col">Medicine</th><th scope="col">Schedule</th></tr></thead><tbody>${rows}</tbody></table>`;
  const base={title:'<p>Peakfade report</p><h2>Ozempic summary</h2><p>3 Nov to 30 Nov 2026 Last 4 weeks</p>',made:'<p class="fine">Generated 30 Nov 2026, 20:15 CET</p><p class="fine">Times in Copenhagen (Europe)</p>',note:'',medicines:table(row('Ozempic 1 mg')),tiles:'<dl><div><dt>Weight</dt><dd>85.8 kg</dd><dd class="fine">30 Nov 2026</dd></div></dl>',key:'<div class="report-key"><span><svg></svg>Taken</span></div>'};
  for(const paper of ['a4','letter']){
    const space=values=>pageOneSpace({...base,...values},paper),free=space({});assert.ok(free>300);
    for(const [name,values] of Object.entries({note:{note:'A question for the next visit.'},medicines:{medicines:table(row('Ozempic 1 mg')+row('Metformin 500 mg'))},tiles:{tiles:'<dl><div><dt>Weight</dt><dd>85.8 kg</dd><dd class="fine">30 Nov 2026</dd><dd class="fine">BMI 27.1</dd></div></dl>'},key:{key:`<div class="report-key">${'<span><svg></svg>Own 7-day normal</span>'.repeat(9)}</div><p class="fine">A line.</p>`}}))assert.ok(space(values)<free-14,`${paper} ${name}`);
    assert.ok(space({note:'x '.repeat(200)})<space({note:'A question for the next visit.'})-40,'a longer note needs more');
  }
  assert.ok(pageOneSpace(base,'a4')>pageOneSpace(base,'letter')+50);
});

// --- 17a: the phone timeline ---
const groupsOf=html=>[...html.slice(html.indexOf('<div class="report-narrow">'),html.indexOf('</figure>')).matchAll(/<div class="report-group" data-report-group="([a-z]+)">(<svg[\s\S]*?<\/svg>)(<div class="report-key">[\s\S]*?<\/div>)((?:<p class="fine">[\s\S]*?<\/p>)?)<\/div>/g)].map(m=>({id:m[1],svg:m[2],key:m[3],note:m[4]}));
const GROUP_WORDS={doses:['Taken','Not logged','Skipped','Moved','Estimated level'],weight:['Weigh-in','7-day average'],effects:['Severity not recorded','Mild','Moderate','Severe'],body:['Daily value','Weekly average','Low or high','Very low or very high','Own 7-day normal','7 hours of sleep']};
const keyWords=key=>[...key.matchAll(/<\/svg>([^<]*)<\/span>/g)].map(m=>m[1]);
test('phone: one graph per row group, each with its own dates and only its own part of the key, right below it',()=>{
  assert.deepEqual(TIMELINE_GROUPS,['doses','weight','effects','body']);
  for(const [kind,values] of [['full',{}],['full',{period:'12w'}],['two',{}],[stressFixture(),{period:'first'}]]){
    const html=sheet(kind,values),groups=groupsOf(html);assert.deepEqual(groups.map(g=>g.id),[...TIMELINE_GROUPS]);
    for(const {id,svg,key} of groups){
      const words=keyWords(key);assert.ok(words.length>0,id);for(const word of words)assert.ok(GROUP_WORDS[id].includes(word),`${id}: ${word}`);
      assert.match(svg,/viewBox="0 0 320 \d+"/);assert.ok(texts(svg).some(t=>/^\d+ [A-Z][a-z]+(?: \d\d)?$/.test(t.text)),`${id} has dates`);
    }
    // Together the parts are the whole key that wide screens and print show below the timeline.
    const whole=html.slice(html.indexOf('<div class="report-wide"><div class="report-key">'),html.indexOf('<div class="report-narrow">'));assert.deepEqual(groups.flatMap(g=>keyWords(g.key)),keyWords(whole));
    // The dates of every group are the same, so a day is at the same place in each.
    assert.equal(new Set(groups.map(g=>texts(g.svg).filter(t=>/^\d+ [A-Z]/.test(t.text)).map(t=>`${t.text}@${t.x}`).join())).size,1);
  }
  const [doses,weight,effects,body]=groupsOf(sheet('full'));
  assert.match(doses.note,/Estimate, not a measured blood level\./);assert.equal(weight.note,'');assert.match(effects.note,/2 more side effects in the table below\./);assert.equal(body.note,'');
  const year=groupsOf(sheet(stressFixture(),{period:'first'}));assert.match(year[2].note,/Each mark is one week\./);assert.match(year[3].note,/Each mark is one week\./);assert.match(year[0].note,/Daily doses are not marked one by one\./);assert.doesNotMatch(year.map(g=>g.note).join(),/Side effects and body data/);
  // A group without rows is left out, with its key.
  assert.deepEqual(groupsOf(sheet('sparse')).map(g=>g.id),['doses']);
});
test('phone: each name stands above its row, the plot has the full width, and HRV, resting HR and sleep are clearly taller',()=>{
  const data=reportFixture('full'),m=model('full'),groups=groupsOf(sheet('full'));
  for(const {id,svg} of groups)for(const line of svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="\2" stroke="var\(--border\)"/g))assert.deepEqual([line[1],line[3]],['2.00','318.00'],id);
  for(const [index,names] of [[0,['Dose','Estimated level, mg']],[1,['Weight, kg']],[2,['Constipation','Nausea','Burping','Headache']],[3,['HRV, ms','Resting HR, bpm','Sleep, h']]]){
    const svg=groups[index].svg,labels=texts(svg);
    for(const name of names){const t=labels.find(l=>l.text===name);assert.ok(t,name);assert.equal(t.x,2,name);}
    // Nothing is drawn over a name: its line is above every mark of its row, and the date lines stop at the row.
    for(const name of names){const t=labels.find(l=>l.text===name);for(const c of svg.matchAll(/<circle cx="[\d.]+" cy="([\d.]+)"/g))assert.ok(!(Number(c[1])>t.y-10&&Number(c[1])<t.y+1),`${name} ${c[1]}`);
      for(const line of svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="\1" y2="([\d.]+)"/g))assert.ok(Number(line[3])<=t.y-9||Number(line[2])>=t.y,`${name} date line`);}
  }
  // The rows' numbers are above and below the plot at its right edge, 72 units apart (26 before, beside a name).
  const body=texts(groups[3].svg).filter(t=>t.end);assert.equal(body.length,6);assert.ok(body.every(t=>t.x===318));
  for(let i=0;i<6;i+=2){const plot=(body[i+1].y-11)-(body[i].y+4);assert.equal(plot,72);assert.ok(plot>=26*2.5);}
  assert.equal(laneHeights(renderTimeline(m,data.settings,{width:WIDE}).svg).slice(2).join(),'26,26,26','wide screens keep the side names and their heights');
});
test('phone and print: the last dose band always shows its amount, in full, as the amount alone, or (phone) above the band',()=>{
  const change=(...doses)=>{const data=reportFixture('full');data.jabs=data.jabs.filter(j=>j.id!=='dose-2026-11-28');for(const [day,dose] of doses)data.jabs.unshift(reportDose(day,'09:10',dose,1,{id:'late-'+day}));return withEffectiveWeights({...data,raw_weights:undefined});};
  const labels=(data,values,drawing)=>{const t=texts(renderTimeline(model(data,values),data.settings,{only:'doses',...drawing}).svg);return t.slice(0,t.findIndex(l=>/level/.test(l.text))).map(l=>({...l}));};
  // Room for it: inside, as before.
  assert.deepEqual(labels(reportFixture('full'),{},{width:NARROW}).map(l=>l.text),['Dose','1 mg']);
  // Two days before the end: no room on a phone, so it stands above the band, ending where the band ends; wide shows the amount alone.
  const late=change(['2026-11-29',1.2]),phone=labels(late,{},{width:NARROW}),wide=labels(late,{},{width:WIDE});
  assert.deepEqual(phone.map(l=>l.text),['Dose','1 mg','1.2 mg']);const band=[...renderTimeline(model(late),late.settings,{width:NARROW,only:'doses'}).svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="16"/g)].at(-1).slice(1).map(Number);
  assert.ok(phone[2].end&&Math.abs(phone[2].x-(band[0]+band[2]))<.02&&phone[2].y<band[1],'above the band, at its end');assert.ok(band[2]<'1.2'.length*6+8,'too narrow for the amount inside');
  assert.deepEqual(wide.map(l=>l.text),['Dose','1 mg','1.2']);
  // With a medicine's name on that line the label starts after it, and stays inside the graph.
  const stopped=stressFixture({effects:'few'}),first=texts(renderTimeline(model(stopped,{period:'12w'}),stopped.settings,{width:NARROW,only:'doses'}).svg);assert.ok(first.every(t=>t.end?t.x<=320:t.x+t.text.length*6<=320.5));
  // Only the last band: an earlier one without room keeps none (negative control), so two labels never share the line.
  const two=change(['2026-11-28',1.1],['2026-11-29',1.2],['2026-11-30',1.3]);assert.deepEqual(labels(two,{},{width:NARROW}).map(l=>l.text),['Dose','1 mg','1.3 mg']);
  // Room for the amount alone is not enough for an earlier band either: 1.1 mg has two days here, as 1.3 mg had above.
  const middle=change(['2026-11-26',1.1],['2026-11-28',1.3]);assert.deepEqual(labels(middle,{},{width:WIDE}).map(l=>l.text),['Dose','1 mg','1.3 mg']);
});
test('phones show the groups and nothing else of the timeline; wide screens and print show the one key below it',()=>{
  assert.match(screenCss,/@media screen and \(max-width:640px\)\{\n  \.report-wide\{display:none\}\n  \.report-narrow\{display:block\}/);assert.match(screenCss,/\.report-narrow\{display:none;max-width:440px\}/);
  const html=sheet('full'),figure=html.slice(html.indexOf('<figure'),html.indexOf('</figure>'));
  // Every part of the figure but its title is in a wrapper that one of the two layouts hides.
  assert.match(figure,/^<figure class="report-timeline"><figcaption><h3>Timeline<\/h3><\/figcaption><div class="report-wide report-drawing"><svg[\s\S]*?<\/svg><\/div><div class="report-print report-print-letter"><svg[\s\S]*?<\/svg><\/div><div class="report-print report-print-a4"><svg[\s\S]*?<\/svg><\/div><div class="report-wide"><div class="report-key">[\s\S]*?<\/div><p class="fine">[^<]*<\/p><\/div><div class="report-narrow"><div class="report-group"[\s\S]*<\/div><\/div>$/);
  const key=renderKeyFor(renderTimeline(model('full'),reportFixture('full').settings,{width:WIDE}).used,model('full'),reportFixture('full').settings);assert.equal(figure.split(key).length,2,'one whole key');
});

// --- 19a: where the report is found ---
test('Settings: the report has its own tab, for the owner only, and Account no longer has it',()=>{
  const data=reportFixture('full');Object.assign(data,{auth_mode:'access',coaching:{links:[],invites:[],following:[],invitations:[]},reminders:{loading:true}});
  const view=settingsView(data,{now,tab:'report'});assert.equal(view.tab,'report');assert.ok(view.tabs.some(([id,name])=>id==='report'&&name==='Report'));
  assert.ok(view.html.includes(`<div class="settings-tab" id="settings-tab-report" data-settings-tab="report">${reportSettings()}</div>`));assert.doesNotMatch(view.html.slice(view.html.indexOf('id="settings-tab-account"')),/settings-report|#report/);
  // Daniel 60776: the menu's Report link opens the report itself; the old tab address is the report's (app.js forwards it).
  assert.equal(settingsRoute('#settings/report'),null);assert.equal(view.html.split('settings-report').length,2);
  data.view_context=meta();const followed=settingsView(data,{now,tab:'report'});assert.ok(followed.tabs.every(([id])=>id!=='report'));assert.doesNotMatch(followed.html,/#report|settings-report/);
});
const recapHref=html=>/<a href="(#report\/recap\/[^"]+)">Print a report for this period<\/a>/.exec(html)?.[1]??null;
test('Recap: the link carries the dates Recap shows, up to today, and the report then covers exactly those days',()=>{
  const data=reportFixture('full'),today='2026-11-30';
  for(const [options,from,to,key] of [[{period:'week'},'2026-11-24',today,'custom'],[{period:'month'},'2026-11-03',today,'4w'],[{period:'week',anchor:'2026-11-30'},'2026-11-30',today,'custom'],[{period:'week',anchor:'2026-11-04'},'2026-11-02','2026-11-08','custom'],
    [{period:'month',anchor:'2026-11-12'},'2026-11-01',today,'custom'],[{period:'month',anchor:'2026-09-01'},'2026-09-01','2026-09-30','custom']]){
    const href=recapHref(renderRecap(data,{...options,now}));assert.equal(href,`#report/recap/${from}/${to}`,JSON.stringify(options));
    const chosen=state({period:'12w',name:'Alex Example',notes:true});openReport(chosen,href,{timezone:REPORT_ZONE},now);
    assert.deepEqual([chosen.origin,chosen.period,chosen.name,chosen.notes],['recap',key,'Alex Example',true],'only the period and the way back change');
    const period=reportPeriod(data,chosen,now),shown=recapNavigation(data,{...options,now});
    assert.deepEqual(period.days,shown.days.filter(day=>day<=shown.today),JSON.stringify(options));
  }
  // In the link's own block, below the period it names; not on Wellness, which shares the period menu.
  const html=renderRecap(data,{period:'week',now});assert.ok(html.indexOf('Print a report')>html.indexOf('data-recap-step="1"')&&html.indexOf('Print a report')<html.indexOf('Tap a day square'));
  assert.doesNotMatch(renderRecapNavigation(recapNavigation(data,{now})),/report/i);
  // The owner only, and not before the first entry.
  assert.equal(recapHref(renderRecap({...data,view_context:meta()},{period:'week',now})),null);assert.equal(recapHref(renderRecap(reportFixture('empty'),{period:'week',now})),null);
});
test('Plan: a link to the report below the plans, with or without plans, for the owner only',()=>{
  const link='<p class="fine"><a href="#report/plan">Print a report for your doctor or coach</a></p></section>';
  for(const kind of ['full','sparse','empty']){const data=reportFixture(kind),html=renderPlan(data,{now});assert.equal(html.split(link).length,2,kind);assert.ok(html.indexOf(link)>html.indexOf('id="plans-list"')&&html.indexOf(link)<html.indexOf('plan-calendar'));
    assert.doesNotMatch(renderPlan({...data,view_context:meta()},{now}),/#report/);}
});
test('the report\'s address says where it was opened from; its back link returns there, and other addresses mean Settings',()=>{
  const dates={from:'2026-11-02',to:'2026-11-08'};
  for(const [hash,origin,route] of [['#report','settings',null],['#report/plan','plan',null],['#report/recap/2026-11-02/2026-11-08','recap',dates],['#report/recap','recap',null],['#report/recap/2026-11-08/2026-11-02','recap',null],['#report/recap/2026-02-30/2026-03-01','recap',null],['#report/recap/%3Cb%3E/2026-03-01','recap',null],['#report/other','settings',null],['#report/constructor','settings',null]])
    assert.deepEqual(reportRoute(hash),{origin,dates:route},hash);
  for(const hash of ['#recap','#settings/report','#reports','','#'])assert.equal(reportRoute(hash),null,hash);
  // From Settings the page stands under the Settings menu (app.js), so it has no back link (Daniel 60776).
  const back=values=>/<p class="muted"><a href="([^"]+)">([^<]+)<\/a><\/p>/.exec(renderReport(reportFixture('full'),state(values),{now}))?.slice(1)??null;
  assert.deepEqual([back({}),back({origin:'settings'}),back({origin:'recap'}),back({origin:'plan'}),back({origin:'nowhere'})],[null,null,['#recap','Back to Recap'],['#plan','Back to Plan'],null]);
  assert.ok(renderReport(reportFixture('full'),state({}),{now}).startsWith(`<div class="report-page"><header class="page-heading"><div><h1>Report for your doctor or coach</h1></div></header>`));
  // Dates without a valid pair, or in the future, never reach the period: the choice stays, or the end is today.
  const kept=state({period:'12w'});openReport(kept,'#report/recap/2026-11-08/2026-11-02',{timezone:REPORT_ZONE},now);assert.deepEqual([kept.period,kept.from],['12w','']);
  const ahead=state();openReport(ahead,'#report/recap/2026-11-20/2026-12-25',{timezone:REPORT_ZONE},now);assert.deepEqual([ahead.period,ahead.from,ahead.to],['custom','2026-11-20','2026-11-30']);
  openReport(ahead,'#report',{timezone:REPORT_ZONE},now);assert.deepEqual([ahead.origin,ahead.from],['settings','2026-11-20'],'from Settings the last choice stays');
});
test('print: the Settings menu above the report is not printed (Daniel 60776)',()=>{
  const rule=/:root:has\(\.report-page\) :is\(([^)]*)\)\{display:none\}/.exec(printCss)?.[1]??'';
  for(const part of ['.sidebar','.report-options','.report-page>.page-heading','.main-body>.scroll-row'])assert.ok(rule.split(',').includes(part),part);
  assert.doesNotMatch(screenCss,/scroll-row/,'on screen the menu shows');
});
const APP=new URL('../public/app.js',import.meta.url);
const open=async(hash,options={})=>{const h=await bootApp(APP,{hash,...options});for(let i=0;i<8&&h.pending.length;i++)await h.wave();await settle();return h;};
const go=(h,hash)=>{h.location.hash=hash;h.windows.hashchange();};
const backLink=h=>/<div class="report-page"><header class="page-heading"><div><h1>[^<]+<\/h1><p class="muted"><a href="([^"]+)">([^<]+)<\/a>/.exec(h.root.innerHTML)?.slice(1);
test('app.js: from Recap the report opens with that period and goes back there; a redraw keeps a later choice, a new visit applies Recap\'s period again',async()=>{
  const h=await open('#recap');
  // Another week first, so the period is not the one the app starts with.
  h.run(`({period:recapPeriod,anchor:recapAnchor}=recapUI.changeRecap(data,{period:recapPeriod,anchor:recapAnchor,now:Date.now()},'mode','month'));draw();`);
  h.run(`({period:recapPeriod,anchor:recapAnchor}=recapUI.changeRecap(data,{period:recapPeriod,anchor:recapAnchor,now:Date.now()},'step','-1'));draw();`);
  const href=recapHref(h.root.innerHTML);assert.ok(href,'the link is on Recap');const [, , from,to]=href.split('/');assert.match(from,/-01$/);
  go(h,href);assert.match(h.root.innerHTML,/<div class="report-page">/);assert.deepEqual(backLink(h),['#recap','Back to Recap']);
  const chosen=()=>JSON.parse(h.run('JSON.stringify([reportState.period,reportState.from,reportState.to,reportState.origin])'));
  assert.deepEqual(chosen(),['custom',from,to,'recap']);assert.ok(h.root.innerHTML.includes(`data-report-field="from" value="${from}"`)&&h.root.innerHTML.includes(`data-report-field="to" value="${to}"`));assert.match(h.root.innerHTML,/<option value="custom" selected>/);
  // Another period chosen on the page stays through a redraw.
  h.run(`reportState.period='12w';reportState.name='Alex Example';draw();`);assert.equal(chosen()[0],'12w');
  // Back on Recap the same month shows; its link opens the report with that month again, and the name is kept.
  go(h,'#recap');assert.equal(recapHref(h.root.innerHTML),href);go(h,href);assert.deepEqual(chosen(),['custom',from,to,'recap']);assert.match(h.root.innerHTML,/Alex Example/);
  // Opening it from Settings or Plan keeps the choice and changes only the way back.
  go(h,'#plan');const plan=/<a href="(#report\/plan)">/.exec(h.root.innerHTML)[1];go(h,plan);assert.deepEqual(backLink(h),['#plan','Back to Plan']);assert.deepEqual(chosen(),['custom',from,to,'plan']);
  // Daniel 60776: from Settings the report stands under the Settings menu with Report open, and has no back link.
  const settingsMenu=html=>{const at=html.indexOf('data-settings-nav');return at<0?null:[...html.slice(at,html.indexOf('</nav>',at)).matchAll(/<a href="([^"]+)"( aria-current="page")?>/g)].map(m=>m[1]+(m[2]?'*':''));};
  assert.equal(settingsMenu(h.root.innerHTML),null,'from Plan: no Settings menu');
  go(h,'#settings');const tab=/<a href="(#report)">Report<\/a>/.exec(h.root.innerHTML)[1];go(h,tab);assert.equal(backLink(h),undefined);assert.deepEqual(chosen(),['custom',from,to,'settings']);
  assert.deepEqual(settingsMenu(h.root.innerHTML),['#settings','#settings/reminders','#settings/medicines','#settings/connections','#report*','#settings/account']);
  assert.ok(h.root.innerHTML.indexOf('data-settings-nav')<h.root.innerHTML.indexOf('<div class="report-page">'),'the menu above the report');
  assert.match(h.root.innerHTML,/<nav aria-label="Main navigation">[\s\S]*?<a href="#settings" aria-current="page">Settings<\/a>/);
  // The tab's older address shows the same page.
  go(h,'#settings/report');assert.match(h.root.innerHTML,/<div class="report-page">/);assert.deepEqual(settingsMenu(h.root.innerHTML),['#settings','#settings/reminders','#settings/medicines','#settings/connections','#report*','#settings/account']);assert.doesNotMatch(h.root.innerHTML,/data-settings-tab=/);
  go(h,href);assert.equal(settingsMenu(h.root.innerHTML),null,'from Recap: no Settings menu');assert.deepEqual(backLink(h),['#recap','Back to Recap']);
  // No request carried any of it.
  for(const entry of h.issued)assert.doesNotMatch(JSON.stringify([entry.path,entry.body??'']),/Alex|report/);
});
test('app.js: a reload on Recap\'s report address shows the same dates and way back; a switch of person drops them',async()=>{
  const address='#report/recap/2030-02-25/2030-03-03',chosen=()=>JSON.parse(h.run('JSON.stringify([reportState.period,reportState.from,reportState.origin])'));
  const h=await open(address);assert.deepEqual(backLink(h),['#recap','Back to Recap']);assert.deepEqual(chosen(),['custom','2030-02-25','recap']);
  // Dropped choices start again from the address that is open.
  h.run('reportState=null;draw()');assert.deepEqual(chosen(),['custom','2030-02-25','recap']);
  h.run('clearViewedData()');assert.equal(h.run('reportState'),null);assert.equal(h.location.hash,'#home');
  const loading=h.run('load()');for(let i=0;i<8&&h.pending.length;i++)await h.wave();await settle();await Promise.race([loading,settle(40)]);
  go(h,'#report');assert.deepEqual(chosen(),['4w','','settings']);
});
test('app.js: owner only, as before: every report address shows Overview in a followed person\'s view, without a link to it on Recap or Plan',async()=>{
  const h=await open('#recap',{answer:(path,context)=>respond(path,context,{following:[meta()]})});assert.ok(recapHref(h.root.innerHTML));
  const select=h.run(`viewer.select(${JSON.stringify(A)},{confirmed:true})`);for(let i=0;i<8&&h.pending.length;i++){await h.wave();await settle();}await Promise.race([select,settle(40)]);
  for(const hash of ['#report','#report/plan','#report/recap/2030-02-25/2030-03-03']){go(h,hash);h.run('if(data)draw()');assert.doesNotMatch(h.root.innerHTML,/report-page/,hash);}
  for(const hash of ['#recap','#plan','#settings']){go(h,hash);h.run('if(data)draw()');assert.match(h.root.innerHTML,/Coach mode/,hash);assert.doesNotMatch(h.root.innerHTML,/#report|Print a report/,hash);}
});

// --- 17a: the heavy examples ---
test('the heavy examples: a year, three medicines with one stopped, daily Garmin data, many side effects and long notes, all made up and the same every time',()=>{
  const data=stressFixture(),m=model(data,{period:'first',notes:true});
  assert.deepEqual([m.period.from,m.period.to,m.period.days.length],[STRESS_FROM,STRESS_TO,365]);
  assert.deepEqual(m.meds.map(med=>[med.label,med.route]).sort(),[['Levothyroxine','By mouth'],['Mounjaro','Injection'],['Testosterone enanthate','Injection']]);
  const stopped=m.meds.find(med=>med.label==='Testosterone enanthate');assert.deepEqual([stopped.last.day,stopped.next,stopped.plans.length],[STRESS_STOPPED,null,0]);
  for(const name of ['Levothyroxine','Mounjaro']){const med=m.meds.find(x=>x.label===name);assert.ok(med.next&&med.plans.length===1,name);}
  // Stopped within the 12 weeks too, so that example shows it.
  assert.ok(model(data,{period:'12w'}).meds.some(med=>med.label==='Testosterone enanthate'&&med.all.some(d=>d.day>=addDays(STRESS_TO,-83))));
  assert.equal(m.levels.length,3);assert.ok(m.body.metrics.every(x=>x.count>=300),'daily values');assert.ok(m.body.metrics.some(x=>x.off)&&m.body.metrics.some(x=>x.far));
  assert.ok(m.effects.rows.length>=15&&m.effects.days.size>=200);assert.ok(m.notes.length>=35&&m.notes.filter(n=>n.text.length>=200).length>=30&&m.notes.every(n=>n.text.length<=500));
  assert.deepEqual([m.counts.skipped,m.counts.missed>0,m.counts.moved],[1,true,1]);
  // The same every time, and each option leaves out what it names.
  assert.equal(JSON.stringify(stressFixture()),JSON.stringify(data));
  const one=model(stressFixture({medicines:1,body:false,notes:false}),{period:'first',notes:true});assert.deepEqual([one.meds.length,one.body,one.notes.length],[1,null,0]);
  assert.ok(REPORT_NOTES.every(note=>!JSON.stringify(data).includes(note)));
});
test('previews: the heavy examples are static pages with the live print rules, one for each kind of load',()=>{
  const names=REPORT_PAGES.map(([name])=>name).filter(name=>name.includes('stress'));
  assert.deepEqual(names,['12-stress-one-year','13-stress-three-medicines','14-stress-daily-garmin','15-stress-many-side-effects','16-stress-long-notes','17-stress-everything','18-stress-everything-phone-390']);
  const css=read('../public/report.css'),page=name=>readFileSync(new URL(`../../previews/report/${name}.html`,import.meta.url),'utf8');
  for(const name of names.slice(0,6)){const html=page(name);assert.ok(html.includes(css),`${name}: the whole report.css`);assert.match(html,/<div id="app"><div class="app-shell">/);assert.match(html,/report-fill-a4|report-over/,name);assert.doesNotMatch(html,/<script\b|\shref="|\ssrc="/,name);}
  const has=(name,...parts)=>{for(const part of parts)assert.ok(page(name).includes(part),`${name}: ${part}`);};
  has('12-stress-one-year','<strong>5 Dec 2025 to 30 Nov 2026</strong>','Since first dose','Each mark is one week.');
  has('13-stress-three-medicines','Levothyroxine','Mounjaro','Testosterone enanthate','Last 12 weeks');
  has('14-stress-daily-garmin','Includes data from Garmin','Daily value','Own 7-day normal');
  has('15-stress-many-side-effects','Restless legs in the evening','more side effects in the table below.');
  has('16-stress-long-notes','data-report-section="notes"','Alex Example','The left side was a little sore for two days');
  has('17-stress-everything','Testosterone enanthate','data-report-section="notes"','Restless legs in the evening','Includes data from Garmin');
  assert.match(page('18-stress-everything-phone-390'),/--preview-width:390px/);assert.equal((page('18-stress-everything-phone-390').match(/data-report-group="/g)??[]).length,4);
});
test('wording: British English, no em dash and no exclamation mark in the new text',()=>{
  const dash=String.fromCharCode(0x2014);
  for(const path of ['../public/lib/report-ui.js','../public/report.css','../scripts/report-stress-fixtures.mjs','../scripts/report-previews.mjs'])assert.ok(!read(path).includes(dash),path);
  // i18n-3-7: the Plan page's link says its words through the catalog too (plan.page.report).
  assert.equal((read('../public/lib/planner-ui.js').match(/th\('plan\.page\.report'\)/g)??[]).length,1);assert.match(read('../public/lib/i18n/en/plan.js'),/'plan\.page\.report':'Print a report for your doctor or coach'/);
  // i18n-3-5: Recap's link says its words through the catalog (logbook.recap.report).
  assert.equal((read('../public/lib/recap-ui.js').match(/th\('logbook\.recap\.report'\)/g)??[]).length,1);assert.match(read('../public/lib/i18n/en/logbook.js'),/'logbook\.recap\.report':'Print a report for this period'/);
});

// dose-reports-1 (Glemway/CagriSema step 7, PLAN CP8), with the switch on (test/combination-fixture.mjs historyAccount): Wegovy
// 2.4 mg weekly from 13 Oct to 3 Nov, then Glemway 2.4 mg/2.4 mg weekly from 10 Nov, the same number; nausea on day 2 after each
// Wegovy dose and on day 1 after each Glemway dose. Seen on Wed 2 Dec 2026 at 13:00 in Copenhagen, since the first dose.
const words=html=>html.replace(/<svg[\s\S]*?<\/svg>/g,' ').replace(/<[^>]+>/g,' ').replace(/ /g,' ').replace(/\s+/g,' ').trim();
test('dose-reports-1: Wegovy 2.4 mg then Glemway 2.4 mg/2.4 mg are two report groups at the same number; semaglutide is one level line of both',async t=>{
  const {data}=await historyAccount(t,{doses:SWITCHER,nausea:nauseaAfter(SWITCHER,{wegovy:2,glemway:1})}),options=state({period:'first'});
  const m=reportModel(data,options,PLAN_NOW),text=words(renderReportSheet(data,m,options,{now:PLAN_NOW}));
  assert.deepEqual(m.choices.map(c=>[c.key,c.label]),[['semaglutide+cagrilintide','Glemway'],['semaglutide','Wegovy']]);
  assert.equal(m.counts.taken,8,'eight injections, each counted once');
  assert.deepEqual(m.groups.map(g=>[g.label,g.dose,g.parts,g.rows.length]),[['Glemway',2.4,2,4],['Wegovy',2.4,1,4]]);
  assert.deepEqual(m.steps.map(s=>[s.label,s.dose,s.parts,s.from,s.doses.length]),[['Glemway',2.4,2,'2026-11-10',4],['Wegovy',2.4,1,'2026-10-13',4]],'never one 2.4 run across the product change');
  assert.match(text,/Glemway 2\.4 mg\/2\.4 mg Semaglutide and Cagrilintide No plan in Peakfade 3 weeks Since 10 Nov 2026, 4 doses/);
  assert.match(text,/Wegovy 2\.4 mg Semaglutide No plan in Peakfade 7 weeks Since 13 Oct 2026, 4 doses/);
  assert.match(text,/Glemway 2\.4 mg\/2\.4 mg 10 Nov to 1 Dec 2026 4 4 Wegovy 2\.4 mg 13 Oct to 3 Nov 2026 4/);
  // Semaglutide is one line from both products (as the graph draws it), cagrilintide one from Glemway; neither is summed.
  assert.deepEqual(m.levels.map(l=>[l.key,l.label,l.jabs.length]),[['semaglutide','Semaglutide (CagriSema)',8],['cagrilintide','Cagrilintide (CagriSema)',4]]);
  // Side effects by product, never by one substance of Glemway: nausea on 11 Nov is day 8 after Wegovy and day 1 after Glemway.
  assert.match(text,/Nausea 8 Mild Glemway: day 1 \(4\); Wegovy: day 2 \(4\), day 8 \(1\)/);
  assert.doesNotMatch(text.split('Side effects Side effect')[1],/Cagrilintide|Semaglutide/);
  // Only Wegovy chosen: one medicine with its own level line, named as before.
  const wegovy=reportModel(data,state({period:'first',excluded:new Set(['semaglutide+cagrilintide'])}),PLAN_NOW);
  assert.deepEqual([wegovy.meds.map(x=>x.label),wegovy.levels.map(l=>[l.label,l.jabs.length]),wegovy.counts.taken],[['Wegovy'],[['Wegovy',4]],4]);
});
