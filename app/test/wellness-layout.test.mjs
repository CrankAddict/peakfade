import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderWellness,renderWellnessForm,wellnessValues,WELLNESS_TILES } from '../public/lib/wellness.js';
import { wellnessFixture,WELLNESS_NOW,WELLNESS_VARIANTS,WELLNESS_PAGE_KINDS } from '../scripts/wellness-fixtures.mjs';
import { renderCheckIns,renderCheckInHistory } from '../public/lib/check-ins-ui.js';
import { renderHome,shell } from '../public/lib/render.js';
import { renderLogForm,renderWeight,renderWeightEntries } from '../public/lib/logs-ui.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { followedShell } from '../public/lib/coach-view.js';
import { logClick } from '../public/lib/logs-controller.js';
import { metricText } from '../public/lib/metric-ui.js';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const css=read('../public/styles.css'),opts={now:WELLNESS_NOW};
const section=(html,cls)=>html.match(new RegExp(`<section class="${cls}"[\\s\\S]*?</ul></section>`))?.[0];
const summary=html=>section(html,'panel wellness-summary');
const coachPage=data=>followedShell(shell(renderWellness(data,opts),'wellness'),data.view_context,[]);
const asCoach=(data,role)=>({...data,view_context:{...wellnessFixture(role).view_context}});

test('Wellness layout 1: the check-in leads, then one Measurements block holds every measurement Log action',()=>{
  const data=wellnessFixture(),html=renderWellness(data,opts),panel=renderCheckIns(data,opts),tiles=summary(html);
  assert.deepEqual(WELLNESS_TILES,['weight','resting_hr','hrv','sleep_hours']);
  assert.ok(html.startsWith('<header class="page-heading"><h1>Wellness</h1></header>'+panel+'<section class="panel wellness-summary"'),'check-in first, summary directly after it');
  assert.deepEqual([...tiles.matchAll(/data-wellness-tile="([^"]+)"/g)].map(m=>m[1]),WELLNESS_TILES);
  const buttons=[...tiles.matchAll(/<button type="button" (data-log-new|data-wellness-new)="([^"]+)">Log<span class="visually-hidden"> ([^<]+)<\/span><\/button>/g)].map(m=>m.slice(1));
  assert.deepEqual(buttons,[['data-log-new','weight','weight'],['data-wellness-new','resting_hr','resting heart rate'],['data-wellness-new','hrv','HRV'],['data-wellness-new','sleep_hours','sleep']]);
  // These four are the page's only measurement log actions; the check-in keeps its own two.
  const scattered=page=>/data-wellness-new=|data-log-new="weight"/.test(page.replace(summary(page),''));
  assert.equal(scattered(html),false);
  assert.equal(scattered(html.replace('<h3 id="wellness-hrv-title">','<button type="button" data-wellness-new="hrv">Log HRV</button><h3 id="wellness-hrv-title">')),true,'negative control: a section button is caught');
  assert.equal((html.match(/data-wellness-new=/g)||[]).length,3);assert.equal((html.match(/data-log-new="weight"/g)||[]).length,1);
  assert.equal((html.match(/data-log-new="checkin">Log an earlier check-in</g)||[]).length,1);assert.ok(html.indexOf('data-log-new="checkin"')<html.indexOf('id="wellness-summary"'));
  assert.ok(html.indexOf('data-checkin="feeling"')<html.indexOf('id="wellness-summary"'));
  assert.match(html,/<section class="page-weight wellness-weight" id="wellness-weight" aria-label="Weight"><header class="page-heading"><h2>Weight<\/h2><\/header><section class="panel">/);
  assert.doesNotMatch(html,/>Log (?:weight|resting heart rate|HRV|sleep)<\/button>/);
  for(const [metric,value] of [['weight','84.1\u00a0kg'],['resting_hr','58 bpm'],['hrv','42 ms · SDNN'],['sleep_hours','7 h 15 min']])
    assert.match(tiles,new RegExp(`data-wellness-tile="${metric}"><h3>[^<]+</h3><p class="wellness-tile-value">${value}</p><p class="fine">(?:9|18) Nov 2026`));
  assert.ok(html.includes('<section class="wellness-checkins">'+renderCheckInHistory(data,opts)+'</section>'));
  assert.ok(html.indexOf('id="wellness-weight"')<html.indexOf('id="wellness-history"'));
  assert.doesNotMatch(html,/wellness-latest/,'the latest value moved into its tile instead of repeating above the first row');
});
test('Wellness layout 1: each grouped Log button opens its existing dialog, and a measurement still saves',async t=>{
  const previous={document:globalThis.document,FormData:globalThis.FormData,now:Date.now};t.after(()=>{globalThis.document=previous.document;globalThis.FormData=previous.FormData;Date.now=previous.now;});
  Date.now=()=>WELLNESS_NOW;
  const data=wellnessFixture(),html=renderWellness(data,opts),calls=[],submit={disabled:false},error={textContent:''};
  const form={listeners:{},values:{date:'2026-11-18',value:'57'},addEventListener(n,fn){this.listeners[n]=fn;},querySelector:s=>s==='[type="submit"]'?submit:s==='[role="alert"]'?error:null};
  const dialog={listeners:{},showModal(){this.open=true;},close(){this.open=false;this.listeners.close?.();},addEventListener(n,fn){this.listeners[n]=fn;},querySelector:s=>s==='form'?form:{}};
  globalThis.document={querySelector:s=>s==='#log-dialog'?dialog:null};
  globalThis.FormData=class{constructor(f){this.values=Object.entries(f.values);}[Symbol.iterator](){return this.values[Symbol.iterator]();}};
  const dialogRoot={innerHTML:'',querySelector:()=>dialog,contains:()=>true};
  const context={data,dialogRoot,canSubmit:()=>true,api:async(...args)=>{calls.push(args);},load:async()=>{},message:()=>{}};
  const dataset=attrs=>Object.fromEntries([...attrs.matchAll(/data-([a-z-]+)="([^"]*)"/g)].map(([,k,v])=>[k.replace(/-([a-z])/g,(_,c)=>c.toUpperCase()),v]));
  const opened=[];
  for(const [,attrs] of summary(html).matchAll(/<button ([^>]+)>/g)){
    dialog.open=false;dialogRoot.innerHTML='';assert.equal(await logClick({dataset:dataset(attrs)},context),true);
    assert.equal(dialog.open,true);opened.push(dialogRoot.innerHTML);
  }
  assert.deepEqual(opened,[renderLogForm('weight',data,{item:null,quick:false,now:WELLNESS_NOW}),...['resting_hr','hrv','sleep_hours'].map(metric=>renderWellnessForm(data,{metric,item:null}))]);
  assert.deepEqual(opened.map(dialog=>dialog.match(/<h2 id="(?:log|wellness-dialog)-title">([^<]+)</)[1]),['Log weight','Log resting heart rate','Log HRV','Log sleep']);
  // The last opened dialog is Sleep; reopen Resting heart rate from its tile and save through the existing handler.
  await logClick({dataset:dataset(summary(html).match(/<button (type="button" data-wellness-new="resting_hr")>/)[1])},context);
  await form.listeners.submit({preventDefault(){}});assert.equal(dialog.open,false);
  assert.deepEqual(calls.at(-1),['daily-metrics','POST',{metric:'resting_hr',date:'2026-11-18',timezone:data.settings.timezone,value:57,unit:'bpm'}]);
  // Log an earlier check-in keeps opening the full check-in form from the check-in notes.
  await logClick({dataset:{logNew:'checkin'}},context);assert.equal(dialogRoot.innerHTML,renderLogForm('checkin',data,{item:null,quick:false,now:WELLNESS_NOW}));
});
for(const role of ['watch','planning'])test(`Wellness layout 1: ${role} coaches see the owner's same values and lists with no log or edit controls`,()=>{
  const owner=wellnessFixture(),coach=asCoach(owner,role),html=coachPage(coach),ownerHtml=renderWellness(owner,opts);
  assert.equal(summary(html),summary(ownerHtml).replace(/<button\b[\s\S]*?<\/button>/g,''),'same tiles and latest values, without buttons');
  assert.doesNotMatch(html,/data-(?:log-new|log-edit|log-delete|wellness-new|wellness-edit|metric-delete|checkin)=/);
  assert.match(html,/<h2 id="feeling-title">Latest check-in<\/h2>/);
  assert.equal((html.match(/data-view-entry="checkin"/g)||[]).length,4);
  for(const row of wellnessValues(coach))assert.ok(html.includes(`<p class="entry-subject">${metricText(row,coach.settings)}</p><p class="entry-date">`),row.id);
  assert.equal((html.match(/class="list-remainder"/g)||[]).length,4);assert.match(html,/id="weight-chart"/);
  // Watch and planning coaches get identical Wellness content apart from their role line.
  const other=coachPage(asCoach(owner,role==='watch'?'planning':'watch'));
  const strip=page=>page.slice(page.indexOf('<h1>')).replace(/<p class="role-line fine">[^<]*<\/p>/,'');
  assert.equal(strip(html),strip(other));
});
test('Wellness layout 1: the real coach fixtures keep their read-only tiles and Show all lists',()=>{
  for(const role of ['watch','planning']){
    const data=wellnessFixture(role),html=coachPage(data),tiles=summary(html);
    assert.equal((tiles.match(/<li class="wellness-tile"/g)||[]).length,4);assert.doesNotMatch(tiles,/<button/);
    assert.match(tiles,/58 bpm/);assert.match(tiles,/42 ms · SDNN/);assert.match(tiles,/7 h 15 min/);
    assert.equal((html.match(/>Show all 5</g)||[]).length,3);assert.match(html,/>Show all 4</);assert.doesNotMatch(html,/>Show more</);
  }
});
test('Wellness layout 1: empty owner and coach pages keep every empty state; only the owner can log',()=>{
  const owner=wellnessFixture('empty'),html=renderWellness(owner,opts),tiles=summary(html);
  assert.equal((tiles.match(/<p>Nothing logged yet\.<\/p>/g)||[]).length,4);assert.equal((tiles.match(/<button /g)||[]).length,4);
  const history=html.slice(html.indexOf('id="wellness-history"'));
  assert.match(history,/<h3>Check-ins<\/h3><p>Nothing logged yet\.<\/p>/);assert.equal((history.match(/<\/h3><p>Nothing logged yet\.<\/p>/g)||[]).length,4);
  assert.equal((html.match(/No weights logged\./g)||[]).length,1);assert.doesNotMatch(html,/id="weight-chart"/);
  const coach=coachPage(asCoach(owner,'watch'));
  assert.equal((summary(coach).match(/<p>Nothing logged yet\.<\/p>/g)||[]).length,4);assert.doesNotMatch(summary(coach),/<button/);
  assert.doesNotMatch(coach,/data-(?:log-new|wellness-new|checkin)=/);
});
test('Wellness layout 1: the tile shows the value the source rule picks (140a), without per-value source labels',()=>{
  const data=wellnessFixture();data.api_enabled=true;
  const row=data.wellness_values.find(r=>r.metric==='hrv'&&r.local_date==='2026-11-18');
  data.wellness_values=data.wellness_values.filter(r=>r.metric!=='hrv');
  data.daily_metric_values=[{...row,id:'a',source_id:'a',source_kind:'api_key',source_label:'Ring',value:40},{...row,id:'b',source_id:'b',source_kind:'api_key',source_label:'Watch',value:41}];
  // Watch was connected first, so it counts; no tile asks to choose a source any more.
  data.metric_sources.push({id:'a',kind:'api_key',label:'Ring',created_at:2},{id:'b',kind:'api_key',label:'Watch',created_at:1});
  let tiles=summary(renderWellness(data,opts));
  assert.match(tiles,/data-wellness-tile="hrv"><h3>HRV<\/h3><p class="wellness-tile-value">41 ms · SDNN<\/p><p class="fine">18 Nov 2026<\/p>/);
  data.metric_preferences=['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:'a'}));tiles=summary(renderWellness(data,opts));
  assert.match(tiles,/data-wellness-tile="hrv"><h3>HRV<\/h3><p class="wellness-tile-value">40 ms · SDNN<\/p><p class="fine">18 Nov 2026<\/p>/);
  assert.doesNotMatch(tiles,/Choose a source|preferred source/);
  const weights=wellnessFixture();weights.weights=[{...weights.weights[0],id:'imported',kg:83,source_label:'Scale',occurred_at:'2026-11-17T07:00:00Z'}];
  assert.match(summary(renderWellness(weights,opts)),/data-wellness-tile="weight"><h3>Weight<\/h3><p class="wellness-tile-value">83\.0\u00a0kg<\/p><p class="fine">17 Nov 2026<\/p>/);
});
test('Wellness layout 1: Weight keeps its graph, entries and Weight-page heading button outside Wellness',()=>{
  const data=wellnessFixture();
  assert.match(renderWeight(data,opts),/<header class="page-heading"><h1>Weight<\/h1><button class="primary" data-log-new="weight">Log weight<\/button><\/header>/);
  const page=renderWellness(data,opts),weight=renderWeight(data,{...opts,section:true});
  assert.ok(page.includes('<section class="page-weight wellness-weight" id="wellness-weight" aria-label="Weight">'+weight+'</section>'));
  // On Wellness the entries list moves to History; the Weight block is otherwise the Weight page's own.
  assert.equal(renderWeight(data,opts).replace('<h1>Weight</h1><button class="primary" data-log-new="weight">Log weight</button>','<h2>Weight</h2>').replace(renderWeightEntries(withEffectiveWeights(data),opts),''),weight);
  assert.match(renderHome(data,opts),/data-quick-weight="true">Log weight<\/button>/);
});

// Bounded source cascade, not browser layout: viewport media conditions only, rules
// merged in source order (every Wellness override is later and at least as specific).
function activeRules(source,width,theme='light'){
  const rules=[];
  const visit=text=>{
    text=text.replace(/\/\*[\s\S]*?\*\//g,'');let start=0;
    while(start<text.length){
      const open=text.indexOf('{',start);if(open<0)break;
      let end=open+1,depth=1;while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}
      const header=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(header.startsWith('@container'))continue;
      if(header.startsWith('@')){
        const min=header.match(/min-width:\s*(\d+)px/),max=header.match(/max-width:\s*(\d+)px/);
        if((!min||width>=Number(min[1]))&&(!max||width<=Number(max[1]))&&(!header.includes('prefers-color-scheme:dark')||theme==='dark'))visit(body);
      }else rules.push({selectors:header.split(',').map(s=>s.trim()),declarations:Object.fromEntries(body.split(';').filter(s=>s.includes(':')).map(s=>{const i=s.indexOf(':');return [s.slice(0,i).trim(),s.slice(i+1).trim()];}))});
    }
  };
  visit(source);return rules;
}
const computed=(rules,...selectors)=>Object.assign({},...rules.filter(r=>r.selectors.some(s=>selectors.includes(s))).map(r=>r.declarations));
const BLOCKS={
  checkin:['.panel','.feeling-panel','.checkin-panel[data-checkin-layout="wide"]','.page-layout .feeling-panel','.page-wellness>*','.page-wellness>.checkin-panel','.page-wellness>.checkin-panel[data-checkin-layout="wide"]'],
  summary:['.panel','.page-layout .panel','.page-wellness>*','.page-wellness>.wellness-summary'],
  weight:['.wellness-weight','.page-weight:not(:has(.weight-chart))','.page-wellness>*','.page-wellness>.wellness-weight'],
  history:['.wellness-history','.page-wellness>*'],
};
test('Wellness layout 1: one width system at phone, tablet and laptop widths, light and dark',()=>{
  for(const width of [360,390,768,1000,1440])for(const theme of ['light','dark']){
    const rules=activeRules(css,width,theme),page=computed(rules,'.page-layout','.page-wellness');
    for(const [name,selectors] of Object.entries(BLOCKS)){
      const block=computed(rules,...selectors);
      assert.ok(!block.width||block.width==='auto',`${name} width at ${width}`);assert.ok(!block['max-width']||['none','100%'].includes(block['max-width']),`${name} max-width at ${width}`);
    }
    const tiles=computed(rules,'.wellness-tiles')['grid-template-columns'];
    if(width<=760){assert.equal(page.display,'contents');assert.equal(tiles,'repeat(2,minmax(0,1fr))');}
    else if(width<1000){
      assert.equal(page.display,'block');assert.equal(tiles,'repeat(4,minmax(0,1fr))');
      assert.equal(computed(rules,...BLOCKS.checkin).display,'grid','tablet keeps the accepted notes column');
      assert.notEqual(computed(rules,'.wellness-history').display,'grid');
    }else{
      const split=computed(rules,'.page-weight:has(.weight-chart) .weight-summary')['grid-template-columns'];
      assert.equal(split,'minmax(0,1fr) minmax(0,1.2fr)');assert.equal(tiles,'repeat(2,minmax(0,1fr))');
      for(const grid of [page,computed(rules,'.wellness-history')]){assert.equal(grid.display,'grid');assert.equal(grid['grid-template-columns'],split);assert.equal(grid['column-gap'],'32px');}
      assert.equal(computed(rules,...BLOCKS.checkin)['grid-column'],'1');assert.equal(computed(rules,...BLOCKS.checkin).display,'block');
      assert.equal(computed(rules,...BLOCKS.summary)['grid-column'],'2');
      for(const name of ['weight','history'])assert.equal(computed(rules,...BLOCKS[name])['grid-column'],'1/-1');
      assert.ok(!computed(rules,'.wellness-measurement .entry-list').width||computed(rules,'.wellness-measurement .entry-list').width==='auto','History lists, Weight included, are not narrowed');
      assert.equal(computed(rules,'.page-weight:has(.weight-chart) .weight-entries').width,'75%','the shared Weight-page rule itself is unchanged');
    }
  }
  // A nearby invalid case: the old 75% Wellness rule would fail the same check.
  const old=activeRules(css+'@media(min-width:1000px){.page-wellness>.checkin-panel{width:75%;margin-inline:auto}}',1440);
  assert.equal(computed(old,...BLOCKS.checkin).width,'75%');
});
test('Wellness layout 1: every new rule is scoped to Wellness and the shared check-in rules are untouched',()=>{
  // The Settings block (Settings layout 1, Replace key) follows the Wellness block in the merged stylesheet.
  const block=css.slice(css.indexOf('/* Wellness: the quick check-in'),css.indexOf('.page-settings>.panel,.page-settings>.settings-shared,.page-settings>.settings-tab>.panel,.page-settings>.settings-tab>.settings-shared{'));assert.ok(block.length>200);
  const selectors=[...block.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}@]+)\{[^{}]*\}/g)].flatMap(m=>m[1].split(',').map(s=>s.trim()));
  assert.ok(selectors.length>20);
  for(const selector of selectors)assert.match(selector,/^(?:\.page-wellness\b|\.wellness-)/,selector);
  assert.match(css,/@media\(min-width:761px\)\{\n  \.checkin-panel\[data-checkin-layout="wide"\]\{display:grid;grid-template-columns:minmax\(0,410px\) minmax\(0,1fr\);column-gap:24px;align-items:start\}/);
  assert.doesNotMatch(css,/[.#][\w-]+ \.checkin-notes/);
  assert.doesNotMatch(block,/width:75%/);
  assert.doesNotMatch(block,/border-radius/,'tiles stay square like the other bordered boxes; rounding is for form controls only');
});
test('Wellness layout 1: 390, 768 and 1440 previews in both themes cover owner, empty, watch and planning',()=>{
  assert.deepEqual(WELLNESS_PAGE_KINDS,['owner','empty','watch','planning']);
  for(const kind of WELLNESS_PAGE_KINDS)for(const width of [390,768,1440])for(const theme of ['light','dark']){
    const name=`wellness-${kind}-${width}-${theme}`;assert.ok(WELLNESS_VARIANTS.some(v=>v.name===name),name);
    const html=read(`../../preview/${name}.html`),body=html.slice(html.indexOf('<body>'));
    assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));
    assert.equal((body.match(/<li class="wellness-tile"/g)||[]).length,4,name);assert.match(body,/id="wellness-history-title">History</);
    assert.equal((body.match(/data-(?:log-new|wellness-new)="(?:weight|resting_hr|hrv|sleep_hours)"/g)||[]).length,['owner','empty'].includes(kind)?4:0,name);
    assert.doesNotMatch(html,/<script\b|@media\((?:min|max)-width/);
    assert.match(html,/\.wellness-tiles\{/);
  }
  assert.equal(WELLNESS_VARIANTS.length,56);
});
