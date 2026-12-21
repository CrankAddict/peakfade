import test from 'node:test';
import { installCoachHarness } from './coach-client-harness.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createContext, runInContext } from 'node:vm';
import { SUBSTANCES } from '../public/lib/catalog.js';
import { WATCH, WATCH_SETTLING, FLUID_TIP, DEFAULT_TIPS, overridePhaseTexts, validatePhaseText } from '../public/lib/phases.js';
import * as sourcesUI from '../public/lib/sources.js';
import * as sessionUI from '../public/lib/session.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as jabController from '../public/lib/jab-controller.js';
import { editedInstant } from '../public/lib/time.js';
import { DAY } from '../public/lib/engine.js';
import { logsFixture, plannerFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');

test('Facts adds the exact EU storage entry with the existing style, checked date and Coach source',()=>{
  const html=sourcesUI.renderSources(withLogs(plannerFixture()));
  const group=html.match(/<section class="panel sources-group"><h2 id="source-your-data"[\s\S]*?<\/section>/)?.[0];
  assert.ok(group);assert.equal((group.match(/class="source-fact"/g)??[]).length,6);
  assert.match(group,/<h3>Where your data is stored<\/h3>/);
  const text="Your data is stored in the EU. Peakfade's database runs in Cloudflare's EU jurisdiction. The app reaches you through the Cloudflare data centre nearest to you, which can be outside the EU depending on where you are.";
  assert.ok(group.includes('<p>'+chart.escapeHTML(text)+'</p>'));
  assert.match(group,/href="https:\/\/developers\.cloudflare\.com\/d1\/configuration\/data-location\/" target="_blank" rel="noopener noreferrer">Cloudflare, D1 Data location<\/a>/);
  assert.match(group,/<p class="fine">Checked 11 Nov 2026<\/p>/);
  assert.doesNotMatch(group,/style=|badge/);assert.equal(sourcesUI.sourceTarget('#sources/your-data'),'source-your-data');
  const preview=read('../../preview/settings-phone.html');assert.ok(preview.includes(chart.escapeHTML(text)));
  assert.equal((preview.match(/<h1\b/g)??[]).length,1);
  for(const path of ['../README.md','../DEPLOY.md'])assert.match(read(path),/text is (?:true )?only (?:true )?when .*D1.*created with EU jurisdiction/);
});
test('source audit maps each default fact in EU, US, trial, national-service order',()=>{
  assert.deepEqual(sourcesUI.WATCH_SOURCES,{
    semaglutide:[['wegovyEU','4.8'],['wegovyUS','6.1'],['proWegovy','']],
    tirzepatide:[['mounjaroEU','4.8'],['zepboundUS','6.1'],['proMounjaro','']],
    retatrutide:[['triumph1',''],['retaPhase2',''],['retaResults','']],
    settling:[['wegovyEU','4.8'],['ozempicUS','5'],['surmount1',''],['step1','']],
  });
  assert.deepEqual(sourcesUI.TIP_SOURCES[4],[['wegovyEU','4.4'],['zepboundUS','17'],['constipation','']]);
  const html=sourcesUI.renderSources(withLogs(plannerFixture()));
  for(const ref of Object.values(sourcesUI.REFERENCES))assert.ok(html.includes(`href="${ref.url}" target="_blank" rel="noopener noreferrer"`),ref.name);
  for(const text of ['Medicine values','Side effects','Tips','Calculated by Peakfade from the curve','Checked 11 Nov 2026','132 hours (5.5 days)','Peak 24 h and bioavailability 100% are unverified assumptions.'])assert.ok(html.includes(text),text);
  for(const [id,refs] of Object.entries(sourcesUI.WATCH_SOURCES)){
    const title=id==='settling'?'Starting the medicine or increasing the dose':id==='semaglutide'?'Semaglutide':id==='tirzepatide'?'Tirzepatide':'Retatrutide';
    const part=html.slice(html.indexOf(`<h3>${title}</h3>`,html.indexOf('id="source-side-effects"'))).split('</article>')[0];
    const positions=refs.map(([key])=>part.indexOf(sourcesUI.REFERENCES[key].url));assert.ok(positions.every(n=>n>=0));assert.deepEqual(positions,[...positions].sort((a,b)=>a-b));
  }
});
test('daily cards have one muted Sources link per substance and no citation names or external links',()=>{
  const data=withLogs(plannerFixture(true)),html=plannerUI.renderPhases(data,FIXTURE_NOW),cards=html.split('<article class="phase-row">').slice(1);
  assert.equal(cards.length,2);
  for(const card of cards){assert.equal([...card.matchAll(/>Facts and sources<\/a>/g)].length,1);assert.doesNotMatch(card,/href="https:|EU SmPC|US PI|NHS,|NEJM|pro\.medicin/);assert.match(card,/class="fine source-link"/);}
  assert.match(html,/href="#sources\/side-effects-semaglutide"/);assert.match(html,/href="#sources\/side-effects-tirzepatide"/);
  assert.match(sourcesUI.phaseSourceLink('retatrutide'),/#sources\/side-effects-retatrutide/);
});
test('user text is explicitly labelled and escaped on Sources, with no false citation',()=>{
  const data=withLogs(plannerFixture());data.phase_text_overrides=[{substance_key:'semaglutide',phase:'Low',now_text:'My <Now>',watch_text:'My <Watch>',tip_text:'My <Tip>'}];
  const html=sourcesUI.renderSources(data);for(const label of ['Now','Watch','Tip']){
    const part=html.split(`My &lt;${label}&gt;`)[0].split('<article class="source-fact">').at(-1);assert.match(part,/Your text/);assert.doesNotMatch(part,/<a /);
  }
  assert.doesNotMatch(html,/<Now>|<Watch>|<Tip>/);
});
test('two Watch and five Tip lines enforce per-line limits, and the built-in texts can be saved unchanged',()=>{
  const base={phase:'Low',now_text:'My note',watch_text:WATCH.semaglutide+'\n'+WATCH_SETTLING,tip_text:DEFAULT_TIPS.map(t=>t.text).join('\n')};
  assert.equal(WATCH_SETTLING.length,120);assert.match(WATCH_SETTLING,/starting the medicine/);assert.match(WATCH_SETTLING,/increasing the dose/);
  assert.doesNotThrow(()=>validatePhaseText(base));
  assert.doesNotThrow(()=>validatePhaseText({...base,watch_text:Array(2).fill('x'.repeat(120)).join('\n'),tip_text:Array(5).fill('x'.repeat(120)).join('\n')}));
  for(const change of [{watch_text:'x'.repeat(121)},{watch_text:'a\nb\nc'},{tip_text:Array(6).fill('a').join('\n')},{watch_text:WATCH_SETTLING+' '}])assert.throws(()=>validatePhaseText({...base,...change}));
  for(const change of [{tip_text:FLUID_TIP+' Start tomorrow.'},{tip_text:'Starting the medicine? Take more.'}])assert.doesNotThrow(()=>validatePhaseText({...base,...change}));
  const legacy={...base,watch_text:'x'.repeat(123),tip_text:'One\nTwo\nThree\nFour\nFive'};
  const shown=overridePhaseTexts(legacy);assert.equal(shown.watch_text.replaceAll('\n',''),legacy.watch_text);assert.equal(shown.watch_text.split('\n').length,2);assert.equal(shown.tips.length,5);assert.doesNotThrow(()=>validatePhaseText({...base,watch_text:shown.watch_text,tip_text:shown.tip_text}));
});
test('migration 0009 preserves saved overrides and PK overrides while updating only the authorized defaults',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  for(const file of readdirSync(new URL(previewName('../migrations/'),import.meta.url)).filter(f=>f<'0009').sort())db.exec(read('../migrations/'+file));
  db.exec("INSERT INTO users(user_id,email) VALUES('u','u@example.test'); INSERT INTO pk_overrides(user_id,substance_id,half_life,tmax,bioavailability) VALUES('u','tirzepatide',120,20,0.75)");
  db.prepare('INSERT INTO phase_text_overrides VALUES(?,?,?,?,?,?)').run('u','tirzepatide','Low','Saved Now','x'.repeat(123),Array(4).fill('x'.repeat(120)).join('\n'));
  const texts=db.prepare('SELECT * FROM phase_text_overrides').all(),overrides=db.prepare('SELECT * FROM pk_overrides').all(),before=db.prepare('SELECT * FROM substances ORDER BY id').all();
  db.exec(read('../migrations/0009_sources_phase_texts.sql'));
  assert.deepEqual(db.prepare('SELECT * FROM phase_text_overrides').all(),texts);assert.deepEqual(db.prepare('SELECT * FROM pk_overrides').all(),overrides);
  // dose-catalog-1: cagrilintide joins the catalog with migration 0040, long after this one.
  for(const s of SUBSTANCES.filter(s=>s.route==='Injection'&&s.id!=='cagrilintide')){const row=db.prepare('SELECT * FROM substances WHERE id=?').get(s.id),old=before.find(v=>v.id===s.id);assert.equal(row.half_life,s.halfLife);assert.equal(row.tmax,old.tmax);assert.equal(row.bioavailability,old.bioavailability);assert.equal(row.source,s.id==='retatrutide'?old.source:s.source);assert.equal(row.source_url,s.url);}
  assert.deepEqual(db.prepare("SELECT * FROM substances WHERE id='retatrutide'").get(),before.find(s=>s.id==='retatrutide'));
  db.prepare('UPDATE phase_text_overrides SET watch_text=?,tip_text=?').run(Array(2).fill('x'.repeat(120)).join('\n'),Array(5).fill('x'.repeat(120)).join('\n'));
  for(const [column,length] of [['watch_text',242],['tip_text',605],['now_text',121]])assert.throws(()=>db.prepare(`UPDATE phase_text_overrides SET ${column}=?`).run('x'.repeat(length)),/CHECK/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const hours=(5+6)/2*24;assert.equal(hours,132);assert.equal(SUBSTANCES.find(s=>s.id==='tirzepatide').halfLife,hours);assert.ok(24<hours/Math.LN2);
  console.log(`Tirzepatide model default: midpoint of 5–6 days * 24 = ${hours} h; 24 h tmax < 132/ln(2) = ${hours/Math.LN2} h. tmax and F unchanged.`);
});
test('eleven previews preserve static rules, remove the home form, and stack log and repeat-plan states',()=>{
  const home=read('../../preview/home-phone.html'),log=read('../../preview/log-jab.html'),settings=read('../../preview/settings-phone.html');
  assert.doesNotMatch(home,/<dialog|id="jab-form"/);assert.match(home,/How do you feel right now\?/);assert.match(home,/After your recent doses you logged/);
  const dialogs=[...log.matchAll(/<dialog\b[\s\S]*?<\/dialog>/g)].map(m=>m[0]);assert.equal(dialogs.length,3);
  assert.match(dialogs[0],/>Log dose<\/button>/);assert.match(dialogs[0],/<div data-actual-only><label>Supplies/);
  // 438a: Log dose never plans; its repeat state logs a dose now and starts the plan 7 days later, with Pain and Supplies shown.
  assert.match(dialogs[1],/>Log dose<\/button>/);assert.doesNotMatch(dialogs[1],/Plan dose|saved as a planned dose/);assert.match(dialogs[1],/name="date"[^>]*value="2030-03-14"/);assert.match(dialogs[1],/name="repeat_days"[^>]*value="7"/);assert.match(dialogs[1],/Replaces your current plan for this medicine from 21 Mar/);
  assert.match(dialogs[1],/<div data-actual-only><label>Supplies/);assert.match(dialogs[1],/<label data-actual-only>Pain/);
  for(const name of readdirSync(new URL(previewName('../../preview/'),import.meta.url))){const html=read('../../preview/'+name);assert.doesNotMatch(html,/<script|<form\b|href="[#/]/);const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate ids');}
  assert.match(settings,/id="source-top"/);assert.match(settings,/Medicine values/);assert.match(settings,/Checked 11 Nov 2026/);
});
test('Settings and empty-plan help use the exact short copy',()=>{
  const data=withLogs(plannerFixture()),settings=render.renderSettings(data,{extra:plannerUI.renderTextSettings(data)});
  assert.match(settings,/Each line up to 120 characters\. Your text replaces the default for that medicine and phase\./);assert.match(settings,/Time to peak must be less than about 1.44 times the half-life\./);assert.match(settings,/href="#sources\/medicine-values"/);assert.doesNotMatch(settings,/maxlength="123"|maxlength="483"/);
  const expired={...data,plans:data.plans.map(p=>({...p,end_date:'2030-03-09'}))};assert.match(plannerUI.renderNext(expired,FIXTURE_NOW),/No dose planned\./);assert.match(plannerUI.renderPlan({...data,plans:[]},{now:FIXTURE_NOW}),/No dose planned\./);assert.doesNotMatch(read('../public/lib/planner-ui.js'),/No planned doses? in the next 730 days/);
});
test('real Sources route opens the selected group with Settings remaining the fourth main tab',async()=>{
  const data=withLogs(plannerFixture()),nodes={},handlers={},targets=[];
  const el=()=>({contains(){return true;},innerHTML:'',listeners:{},addEventListener(k,v){this.listeners[k]=v;}});for(const id of ['#app','#dialog-root','#message'])nodes[id]=el();
  const location={hash:'#sources/side-effects-semaglutide'},context=createContext({...render,...dueUI,...chart,plannerUI,planner,logsUI,logsController,jabController,sourcesUI,sessionUI,entryTime,setupUI,editedInstant,DAY,BRAND:{name:'Peakfade'},location,
    document:{querySelector:s=>nodes[s]??null,getElementById:id=>({scrollIntoView(){targets.push(id);},focus(){}}),addEventListener(){}},window:{PeakfadeTheme:{apply(){}},addEventListener(k,v){handlers[k]=v;}},setInterval(){},setTimeout(){},clearTimeout(){},
    fetch:async()=>Response.json(structuredClone(data)),
  });
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm,''),context);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(targets.at(-1),'source-side-effects-semaglutide');assert.match(nodes['#app'].innerHTML,/href="#settings" aria-current="page"/);
  location.hash='#sources/tips';handlers.hashchange();assert.equal(targets.at(-1),'source-tips');assert.match(nodes['#app'].innerHTML,/Keep drinking through the day/);
  assert.equal(sourcesUI.sourceTarget('#sources/not-a-group'),'source-top');
});
import { previewName } from '../scripts/recap-fixtures.mjs';
