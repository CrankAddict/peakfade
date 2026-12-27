// i18n-2: nothing the app does depends on the wording of a text it shows. Each behaviour that used
// to is checked twice: unchanged in English, and working when the text is the pseudo-language.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createTranslator, english } from '../public/lib/i18n/translator.js';
import { EN } from '../public/lib/i18n/en/index.js';
import { codeOption, effectName, effectNames, entryEffect, labelUnit, occurrenceLabel, ratingText, routeLabel, siteName, sourceLabel, statusLabel, supplyLabel, unitAttribute } from '../public/lib/i18n/labels.js';
import { dateFormat, formatClock, formatTime, listFormat, localInput, LOCALE, numberFormat, parseLocal } from '../public/lib/time.js';
import { pageTitle } from '../public/lib/brand.js';
import { renderLogin } from '../public/lib/login-ui.js';
import { renderSetup } from '../public/lib/setup.js';
import { clockState, entryInstant } from '../public/lib/entry-time.js';
import { occurrenceStatus, validatePlan, wallInstant } from '../public/lib/planner.js';
import { EDIT_TIME_ERROR, FUTURE_LOG_ERROR, jabTiming } from '../public/lib/jab-flow.js';
import { isTimeError, showTimeError, timeErrorCode } from '../public/lib/jab-controller.js';
import { keyController, keyUIState, renderKeySettings } from '../public/lib/api-keys-ui.js';
import { metricError } from '../public/lib/wellness.js';
import { DEFAULT_TIPS, ownDayPattern, recentEffect } from '../public/lib/phases.js';
import { builtinEffect, defaultEffects, logMatcher, searchText, sideEffectDays, vialUnits, yourLogs } from '../public/lib/logs.js';
import { doseLabel, medicationOptions, medicationPayload, routeField, updateDoseLabels } from '../public/lib/medication-ui.js';
import { amountMessage, amountUnit, readAmount, renderAmountQuestion } from '../public/lib/amount-field.js';
import { footer, orderedJabSites, renderHome, renderJabPain, renderJabs, renderJabSite, siteArea, shell } from '../public/lib/render.js';
import { effectPicker, fromOptions, logRowText, profileSettings, refreshLogHeadings, renderAllLogs, renderDayLogs, renderEffects, renderLogForm, renderLogRow, renderMonthCalendar, renderSupplyLinkDialog, renderVials, renderWeight, searchRows, weightEntryList } from '../public/lib/logs-ui.js';
import { renderCheckInForm, renderCheckIns } from '../public/lib/check-ins-ui.js';
import { draftPlot, draftPlotMarkup, occurrenceRow, planDayCell, renderNextDoses, renderPhases, renderPlan, renderPlanDetails, renderPlanEditor, renderTextSettings, SAVE_BUTTON, stepRow, withSaveNotice } from '../public/lib/planner-ui.js';
import { detail, medicationDialog, planDialog, readOnlyMarkup, taxonomyDialog } from '../public/lib/coach-view.js';
import { historyIdentity, historyPanel } from '../public/lib/coach-history.js';
import { renderDayView } from '../public/lib/day-view.js';
import { recap, recapPeriod, recapRange } from '../public/lib/recap.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { reportModel, newReportState } from '../public/lib/report.js';
import { renderSources } from '../public/lib/sources.js';
import { renderReminders } from '../public/lib/reminders-ui.js';
import { renderWellness } from '../public/lib/wellness.js';
import { referenceSource } from '../public/lib/reference-ui.js';
import { appetiteFixture, calendarLogsFixture, dueFixture, fixture, FIXTURE_NOW, logsFixture, oralFixture, otherSuppliesFixture, phaseDaysFixture } from '../scripts/fixtures.mjs';
import { tipOnlyFixture } from '../scripts/overview-day-previews.mjs';
import { reportFixture, REPORT_NOW } from '../scripts/report-fixtures.mjs';
import { reminderFixture } from '../scripts/reminders-fixtures.mjs';
import { signalsFixture, SIGNALS_NOW } from '../scripts/signals-fixtures.mjs';
import { pseudoCatalog, pseudoText, textLogic } from './i18n-check.mjs';
import { formData, keyError, laterDoseErrors, mixedPages, partialSleep, report, supplies } from './i18n-pages.mjs';
import { MiniDocument } from './mini-dom.mjs';

const at=path=>new URL(path,import.meta.url),read=path=>readFileSync(at(path),'utf8');
const pseudo=createTranslator('xx',pseudoCatalog(),'el');
// A language whose labels show no unit in brackets: the unit is only a code there.
const worded=createTranslator('yy',{...pseudoCatalog(),'values.doseField':'Δόση σε {unit}','settings.profile.goal':'Στόχος σε {unit}'},'el');
const tipNow=Date.parse('2026-11-27T18:15:00+01:00');
const coach=role=>({id:'coach:00000000-0000-4000-8000-000000000001',role,shared_name:'Κάπα',picker_code:'K4P8'});
const withLanguage=(make,i18n)=>({...make(),i18n});
const form=html=>new MiniDocument(`<form>${html}</form>`).querySelector('form');
// What a select submits: an option's value, or its text when it has none.
const submitted=(html,name)=>{const select=new RegExp(`<select name="${name}"[^>]*>([\\s\\S]*?)</select>`).exec(html)[1];return [...select.matchAll(/<option(?: value="([^"]*)")?[^>]*>([^<]*)/g)].map(m=>m[1]??m[2]);};
const shown=(html,name)=>{const select=new RegExp(`<select name="${name}"[^>]*>([\\s\\S]*?)</select>`).exec(html)[1];return [...select.matchAll(/<option[^>]*>([^<]*)/g)].map(m=>m[1]);};

// --- Finding 1: a dose amount and its label ---
test('A typed dose amount survives a label in any language, and another unit still empties it',()=>{
  for(const i18n of [english,pseudo,worded]) {
    const f=form(`${doseLabel('mg',i18n)}<input name="dose"></label>${doseLabel('mg',i18n,'dose-amount')}<input name="step_dose"></label>`),inputs=[...f.querySelectorAll('input')],label=f.querySelector('label');
    for(const input of inputs)input.value='2.5';
    assert.equal(labelUnit(label),'mg',i18n.lang);
    // Another medicine with the same unit: the amount stays, whatever the label says.
    updateDoseLabels(f,'mg',i18n);assert.deepEqual(inputs.map(i=>i.value),['2.5','2.5'],i18n.lang);
    // The page's language and the label's are the same one; even if they were not, the unit decides.
    updateDoseLabels(f,'mg',i18n===english?pseudo:english);assert.deepEqual(inputs.map(i=>i.value),['2.5','2.5'],i18n.lang);
    updateDoseLabels(f,'IU',i18n);assert.deepEqual(inputs.map(i=>i.value),['',''],i18n.lang+': another unit');
    assert.equal(label.firstChild.nodeValue,i18n.t('values.doseField',{unit:'IU'}));assert.equal(labelUnit(label),'IU',i18n.lang);
    inputs[0].value='100';updateDoseLabels(f,'IU',i18n);assert.equal(inputs[0].value,'100');
  }
  // English markup as it was, and a label without its unit in brackets says it in data-unit.
  assert.equal(doseLabel('mg'),'<label>Dose (mg)');assert.equal(doseLabel('IU',english,'dose-amount'),'<label class="dose-amount">Dose (IU)');
  assert.equal(doseLabel('mg',worded),'<label data-unit="mg">Δόση σε mg');
  assert.match(stepRow('2030-04-01','1','mg',{i18n:worded}),/<label class="dose-amount" data-unit="mg">Δόση σε mg<input/);
  assert.equal(unitAttribute('kg','Goal weight (kg)'),'');assert.match(profileSettings(withLanguage(logsFixture,worded),FIXTURE_NOW,undefined),/<label data-unit="kg">Στόχος σε kg<input name="goal_weight"/);
});
test('The unit of a typed amount is a code, and its word is accepted too',()=>{
  const field=(label,name,attribute='')=>{const f=form(`<label${attribute}>${label}<input name="${name}" inputmode="decimal"></label>`),input=f.querySelector('input');return {input,read:text=>{input.value=text;return readAmount(input);}};};
  // English, as before.
  let f=field('Half-life (hours)','halfLife');assert.equal(amountUnit(f.input),'hours');assert.equal(f.read('24 hours').text,'24');assert.equal(f.read('24 mg').kind,'unit');
  assert.equal(amountMessage(f.input,f.read('24 mg'),'.'),'Enter an amount in hours.');
  f=field('Dose (mg)','dose');assert.equal(f.read('5 mg').text,'5');assert.equal(f.read('5 IU').kind,'unit');assert.equal(amountMessage(f.input,f.read('5 IU'),'.'),'Enter an amount in mg.');
  assert.equal(field('mg per tablet','mg_per_tablet').read('5 mg').text,'5');assert.equal(field('Pieces','pieces').read('5 pieces').kind,'malformed');
  // Translated labels: the field's own unit, its shown word, and nothing else.
  f=field('Χρόνος ημιζωής (ώρες)','halfLife');assert.equal(amountUnit(f.input),'hours');
  for(const text of ['24 ώρες','24 hours','24'])assert.equal(f.read(text).text,'24',text);assert.equal(f.read('24 mg').kind,'unit');
  // i18n-3-7: the message is the catalog's whole sentence, with the unit's word in it.
  assert.equal(amountMessage(f.input,f.read('24 mg'),'.',pseudo),pseudo.t('common.amount.unit',{unit:pseudo.t('values.unit.hours')}));
  f=field('Δόση σε mg','dose',' data-unit="mg"');assert.equal(amountUnit(f.input),'mg');assert.equal(f.read('5 mg').text,'5');assert.equal(f.read('5 IU').kind,'unit');
  f=field('Συνολικό υγρό','total_ml');assert.equal(amountUnit(f.input),'mL');f=field('Ύψος','height_cm');assert.equal(amountUnit(f.input),'cm');
  // The answer buttons stack when one is marked as the decimal, not because of how a label ends.
  const ask=(value,i18n)=>renderAmountQuestion('q',{unit:'hours',options:[{value:value*1000,decimal:false},{value,decimal:true}]},'.',i18n);
  assert.match(ask(1.125),/<div class="amount-choices stacked">/);assert.match(ask(5),/<div class="amount-choices">/);
  assert.ok(ask(5,pseudo).includes(`>${pseudo.t('common.amount.use',{amount:`5000\u00a0${pseudo.t('values.unit.hours')}`})}<`));assert.match(ask(5),/Use 5000\u00a0hours</);
});

// --- Finding 2: page titles ---
test('Page titles come from the page, not from the words of its heading',()=>{
  const heading=html=>/<h1>([^<]+)<\/h1>/.exec(html)[1];
  assert.equal(pageTitle(heading(renderSetup()),'setup'),'Set up · Peakfade');assert.equal(pageTitle(heading(renderLogin()),'login'),'Sign in · Peakfade');
  for(const text of ['Set up Peakfade','Welcome to Peakfade'].map(pseudoText)){assert.equal(pageTitle(text,'setup'),'Set up · Peakfade');assert.equal(pageTitle(text,'login'),'Sign in · Peakfade');}
  assert.equal(pageTitle('Check your email',''),'Check your email · Peakfade');assert.equal(pageTitle(pseudoText('Plan')),pseudoText('Plan')+' · Peakfade');
  for(const value of [undefined,'','Peakfade'])assert.equal(pageTitle(value),'Peakfade');assert.equal(pageTitle('Plan','toString'),'Plan · Peakfade');
  assert.match(read('../public/app.js'),/pageTitle\(root\.querySelector\?\.\('h1'\)\?\.textContent,'setup',words\)/);
  assert.match(read('../public/login.js'),/pageTitle\(root\.querySelector\('h1'\)\?\.textContent, step === 'email' \? 'login' : ''\)/);
});

// --- Finding 3: injection sites ---
test('Injection sites are grouped by their stored names, shown by label, and a person\'s own names stay theirs',()=>{
  const data=()=>{const d=fixture();d.sites=[...d.sites,{id:'site-20',name:'Abdomen near navel',position:20,active:1},{id:'own',name:'Flank',position:21,active:1},{id:'own-2',name:'Upper buttock',position:22,active:1}];d.sites[1]={...d.sites[1],name:'My favourite'};return d;};
  const order=i18n=>orderedJabSites(withLanguage(data,i18n),FIXTURE_NOW),en=order(undefined),xx=order(pseudo);
  assert.deepEqual(xx.groups.map(g=>g.sites.map(s=>s.id)),en.groups.map(g=>g.sites.map(s=>s.id)));assert.deepEqual(xx.sites.map(s=>s.id),en.sites.map(s=>s.id));
  assert.deepEqual(en.groups.map(g=>g.label),['Last used','Abdomen','Arm','Thigh','Flank','Other']);
  assert.deepEqual(xx.groups.map(g=>g.label),['Last used','Abdomen','Arm','Thigh','Flank','Other'].map(pseudoText));
  assert.ok(en.groups[1].sites.some(s=>s.id==='site-20'));assert.deepEqual(en.groups.at(-1).sites.map(s=>s.id),['site-2','own','own-2']);
  const select=i18n=>renderJabSite(withLanguage(data,i18n),'ozempic','',FIXTURE_NOW);
  assert.deepEqual(submitted(select(pseudo),'site_id'),submitted(select(),'site_id'),'the same ids in the same order');
  const names=shown(select(pseudo),'site_id');
  for(const own of ['My favourite','Abdomen near navel','Flank','Upper buttock'])assert.ok(names.includes(own),own+' is as typed');
  assert.ok(names.includes(pseudoText('Arm Left')));assert.ok(!names.includes('Arm Left'));assert.ok(shown(select(),'site_id').includes('Arm Left'));
  // A name a person types in their own language finds its area; the stored words do too.
  assert.equal(siteArea('Arm back'),'Arm');assert.equal(siteArea('arm back',pseudo),'Arm');assert.equal(siteArea(pseudoText('Arm')+' Χ',pseudo),'Arm');assert.equal(siteArea(pseudoText('Arm')+' Χ'),'Other');assert.equal(siteArea('Arm'),'Other');
});
test('Built-in side effects and default sites have labels by identity, and only while they keep their names',()=>{
  const [nausea]=defaultEffects();
  assert.equal(effectName(nausea),'Nausea');assert.equal(effectName(nausea,pseudo),pseudoText('Nausea'));
  for(const type of [{...nausea,name:'Queasy'},{id:'own-1',name:'Nausea',builtin:0,active:1},{id:'effect-99',name:'Nausea',builtin:1},{id:'effect-2',name:'Nausea',builtin:1},{id:'effect-1x',name:'Nausea',builtin:1}]) {
    assert.equal(effectName(type,pseudo),type.name,JSON.stringify(type));assert.equal(builtinEffect(type),-1);
  }
  assert.equal(effectName(undefined,pseudo),undefined);assert.equal(entryEffect({effect_types:[]},{effect_id:null,type:'Nausea'},pseudo),'Nausea','an older entry keeps the name it was saved with');
  assert.equal(siteName({id:'site-9',name:'Arm Left'},pseudo),pseudoText('Arm Left'));
  for(const site of [{id:'site-9',name:'Arm left'},{id:'site-10',name:'Arm Left'},{id:'own',name:'Arm Left'},{id:'site-99',name:'Arm Left'}])assert.equal(siteName(site,pseudo),site.name);
  assert.equal(siteName(undefined,pseudo),undefined);
  for(const [i,type] of defaultEffects().entries()){assert.equal(builtinEffect(type),i);assert.equal(effectName(type),type.name,'English labels are the stored names');}
});

// --- Finding 4: stored words ---
test('Every choice submits the stored word, whatever it says',()=>{
  const oral=i18n=>withLanguage(oralFixture,i18n),appetite=i18n=>withLanguage(appetiteFixture,i18n);
  const choices={
    route:i18n=>[routeField('By mouth',i18n),'route'],pain:i18n=>[renderJabPain(oral(i18n),'ozempic','Mild'),'pain'],
    supply:i18n=>[renderLogForm('vial',oral(i18n),{now:FIXTURE_NOW,supplyType:'Pen'}),'type'],severity:i18n=>[renderLogForm('effect',oral(i18n),{now:FIXTURE_NOW}),'severity'],
    feel:i18n=>[renderCheckInForm(appetite(i18n),{now:FIXTURE_NOW}),'feeling'],hunger:i18n=>[renderCheckInForm(appetite(i18n),{now:FIXTURE_NOW}),'hunger'],readiness:i18n=>[renderCheckInForm(appetite(i18n),{now:FIXTURE_NOW}),'readiness'],
    vial:i18n=>[`<select name="vial_id">${fromOptions(oral(i18n),'ozempic',null,FIXTURE_NOW)}</select>`,'vial_id'],
  };
  for(const [name,draw] of Object.entries(choices)) {
    const en=draw(undefined),xx=draw(pseudo);
    assert.deepEqual(submitted(...xx),submitted(...en),name);assert.notDeepEqual(shown(...xx),shown(...en),name+' is translated');
    assert.deepEqual([...xx[0].matchAll(/ (?:selected|checked)/g)].length,[...en[0].matchAll(/ (?:selected|checked)/g)].length,name+' keeps its choice');
  }
  assert.deepEqual(submitted(...choices.route(pseudo)),['Injection','By mouth']);assert.deepEqual(submitted(...choices.supply(pseudo)).slice(1),['Vial','Pen','Pack','Other']);
  // English has no value attributes it did not have.
  assert.equal(codeOption('Pen','Pen',true),'<option selected>Pen</option>');assert.equal(codeOption('Pen','Στυλό'),'<option value="Pen">Στυλό</option>');
  assert.match(routeField(),/<option selected>Injection<\/option><option>By mouth<\/option>/);
  const radio=html=>[...html.matchAll(/name="effect_id" value="([^"]+)"/g)].map(m=>m[1]);assert.deepEqual(radio(effectPicker(oral(pseudo))),radio(effectPicker(oral())));
  const rated=html=>[...html.matchAll(/data-checkin="(\w+)" data-rating="(\w+)" aria-pressed="(\w+)"/g)].map(m=>m.slice(1).join());assert.deepEqual(rated(renderCheckIns(appetite(pseudo),{now:FIXTURE_NOW})),rated(renderCheckIns(appetite(),{now:FIXTURE_NOW})));
  assert.equal(medicationPayload({name:'Ψι',route:'By mouth',halfLife:'',tmax:'',F:''},pseudo).route,'By mouth');
  assert.deepEqual([...medicationOptions(oral().choices,'',pseudo).matchAll(/<optgroup label="([^"]+)"/g)].map(m=>m[1]),['Injection','By mouth'].map(pseudoText));
});
test('Codes choose what a page does: routes, supplies, statuses and phases act alike in every language',()=>{
  // The parts of a page that are markup and not words: which controls, fields and rows there are.
  const skeleton=html=>html.replace(/ value="[^"]*"(?=[^>]*>[^<]*<\/option>)/g,'').replace(/ data-unit="[^"]*"/g,'').replace(/ (?:label|aria-label|title|placeholder|alt)="[^"]*"/g,'').replace(/>[^<]*/g,'>');
  const draws={
    supplies:i18n=>renderVials(supplies(i18n),{now:FIXTURE_NOW}),doses:i18n=>renderJabs(withLanguage(oralFixture,i18n),{now:FIXTURE_NOW}),
    entries:i18n=>renderAllLogs(withLanguage(calendarLogsFixture,i18n),{now:FIXTURE_NOW}),plan:i18n=>renderPlan(withLanguage(oralFixture,i18n),{now:FIXTURE_NOW}),
    phases:i18n=>renderPhases(withLanguage(logsFixture,i18n),FIXTURE_NOW),recap:i18n=>renderRecap(withLanguage(appetiteFixture,i18n),{now:FIXTURE_NOW}),
    day:i18n=>renderDayView(withLanguage(appetiteFixture,i18n),'2030-03-14',{now:FIXTURE_NOW}),wellness:i18n=>renderWellness(withLanguage(appetiteFixture,i18n),{now:FIXTURE_NOW,periodNow:FIXTURE_NOW}),
    edit:i18n=>renderLogForm('vial',withLanguage(oralFixture,i18n),{now:FIXTURE_NOW,item:oralFixture().vials[0]}),editor:i18n=>renderPlanEditor(withLanguage(oralFixture,i18n),{plan:oralFixture().plans[0],now:FIXTURE_NOW}),
    link:i18n=>renderSupplyLinkDialog({...withLanguage(oralFixture,i18n),jabs:oralFixture().jabs.map(j=>({...j,vial_id:null}))},oralFixture().vials[1],{now:FIXTURE_NOW}),
  };
  for(const [name,draw] of Object.entries(draws))assert.equal(skeleton(draw(pseudo)),skeleton(draw()),name);
  // Control: a code that is replaced by its shown word changes the page.
  const lost={...oralFixture(),choices:oralFixture().choices.map(c=>({...c,route:pseudoText(c.route)}))};
  assert.notEqual(skeleton(renderJabSite(lost,'rybelsus','',FIXTURE_NOW)),skeleton(renderJabSite(oralFixture(),'rybelsus','',FIXTURE_NOW)));
});

// --- Finding 5 and point 4: dates, numbers and counts ---
test('One formatter writes dates, numbers and lists: British English without a locale, the viewer\'s with one',()=>{
  const day=Date.parse('2026-11-05T15:30:00Z'),uk={timezone:'UTC',time_format:'24'};
  assert.equal(LOCALE,'en-GB');assert.equal(dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(day),'5 Nov 2026');assert.equal(dateFormat({month:'long',timeZone:'UTC'},'es').format(day),'noviembre');
  assert.equal(numberFormat({maximumFractionDigits:1}).format(1234.56),'1,234.6');assert.equal(numberFormat({maximumFractionDigits:1},'de').format(1234.56),'1.234,6');assert.equal(listFormat({style:'long',type:'conjunction'}).format(['a','b','c']),'a, b and c');assert.equal(listFormat({style:'long',type:'conjunction'},'es').format(['a','b','c']),'a, b y c');
  assert.equal(formatTime(day,uk),'5 Nov 2026, 15:30');assert.match(formatTime(day,{...uk,locale:'es'}),/^5 nov 2026, 15:30$/);
  // The 12-hour setting and typing AM or PM do not follow the language.
  assert.match(formatClock(day,{...uk,time_format:'12'}),/^3:30\spm$/);assert.equal(formatClock(day,{...uk,locale:'es'}),'15:30');assert.equal(localInput(day,{...uk,time_format:'12',locale:'es'}).time,'3:30 PM');assert.equal(parseLocal('2026-11-05','3:30 PM',{...uk,time_format:'12',locale:'es'}),'2026-11-05T15:30:00.000Z');
  // The medicine reference's dates follow the translator (round 1's finding 5).
  const entry={id:'x',builtIn:false,name:'Ψι',route:'Injection',halfLife:5,tmax:1,F:.5,status:'approved',checked:'2026-11-25',sourceText:'Πηγή.',warning:'',sources:[]};
  assert.match(referenceSource(entry),/25 Nov 2026/);assert.match(referenceSource(entry,pseudo),/25 Νοε 2026/);assert.doesNotMatch(referenceSource(entry,pseudo),/Nov/);
  for(const file of readdirSync(at('../public/lib/'),{recursive:true}).filter(n=>n.endsWith('.js'))) {
    const source=read('../public/lib/'+file).replace(/^\s*\/\/.*$/gm,''),found=[...source.matchAll(/new Intl\.(?:DateTimeFormat|NumberFormat|ListFormat)\([^)]*|toLocale(?:Date|Time)?String\([^)]*/g)].map(m=>m[0]);
    // What is left reads a zone, a part or a decimal mark; none of it is shown as it is.
    const technical=found.filter(call=>!/^new Intl\.\w+\(locale(?:,options)?$|'en-CA'|^new Intl\.DateTimeFormat\((?:|undefined,\{hour:'numeric'\}|'en', \{ timeZone: input\.timezone \})$|^new Intl\.DateTimeFormat\('en-GB', \{timeZone:settings\.timezone, hourCycle:'h23',/.test(call));
    assert.deepEqual(technical,[],file);
  }
});
test('Counts pick their form by the count, below zero as before, and 45a says 1 hour',()=>{
  const words=key=>[0,1,2,1.5,-1].map(n=>english.tn(key,n));
  assert.deepEqual(words('counts.day'),['0 days','1 day','2 days','1.5 days','-1 days']);assert.deepEqual(words('counts.piece'),['0 pieces','1 piece','2 pieces','1.5 pieces','-1 pieces']);
  assert.deepEqual([1,2].map(n=>english.tn('counts.nightWithoutValue',n)),['1 of the 7 recent nights has no usable value.','2 of the 7 recent nights have no usable value.']);
  // i18n-3-5: the save notice's count is now part of its whole sentence (plan.notice.*).
  assert.deepEqual([1,2].map(n=>english.tn('plan.notice.moved',n,{items:'x'})),['1 moved dose no longer fits the new schedule and will be removed: x. Save anyway?','2 moved doses no longer fit the new schedule and will be removed: x. Save anyway?']);
  assert.deepEqual([1,2].map(n=>english.tn('counts.everyDays',n)),['Every day','Every 2 days']);
  assert.deepEqual([1,2,.5].map(n=>english.tn('medicines.values.hours',n)),['1 hour','2 hours','0.5 hours']);
  const polish=createTranslator('pl',{'counts.day':{one:'{count} dzień',few:'{count} dni',many:'{count} dni',other:'{count} dnia'}});assert.deepEqual([1,2,5].map(n=>polish.tn('counts.day',n)),['1 dzień','2 dni','5 dni']);
  // countText and the inline choice of day or days are gone.
  for(const file of readdirSync(at('../public/lib/'),{recursive:true}).filter(n=>n.endsWith('.js')&&n!=='time.js'))assert.doesNotMatch(read('../public/lib/'+file),/countText|\?\s*'days?'\s*:\s*'days?'|\?\s*''\s*:\s*'s'\} (?:days?|doses?)/,file);
});

// --- Error wording (the six places) ---
test('The clocks: a time that does not exist or occurs twice is known by its code',()=>{
  const error=run=>{try{run();}catch(caught){return caught;}return assert.fail('no error');},zone='Europe/Copenhagen',settings={timezone:zone,time_format:'24'};
  const gap=error(()=>parseLocal('2026-03-29','02:30',settings)),twice=error(()=>parseLocal('2026-10-25','02:30',settings));
  // i18n-4-2: an invalid date has a code of its own (invalid_date), which is not a clock code.
  assert.equal(gap.code,'clock_gap');assert.equal(twice.code,'clock_repeated');assert.equal(gap.message,'This local time does not exist because the clocks change. Choose another time.');assert.equal(error(()=>parseLocal('2026-02-31','02:30',settings)).code,'invalid_date');
  assert.equal(clockState('2026-03-29','02:30',zone).kind,'skipped');assert.match(clockState('2026-03-29','02:30',zone).message,/^02:30 did not exist that night because the clocks went forward\./);assert.equal(clockState('2026-10-25','02:30',zone).kind,'repeated');assert.equal(clockState('2026-03-29','25:00',zone).kind,'invalid');
  assert.equal(wallInstant('2026-03-29','02:30',zone),null);assert.equal(wallInstant('2026-10-25','02:30',zone),Date.parse('2026-10-25T00:30:00Z'));
  assert.throws(()=>wallInstant('2026-03-29','25:00',zone));
});
test('The plan form: its later-dose error is chosen by a code and shown in the reader\'s language',()=>{
  const keys=['count','date','start','dose','different'].map(name=>`errors.laterDoses.${name}`);
  assert.deepEqual(laterDoseErrors(),keys.map(key=>EN[key]));assert.deepEqual(laterDoseErrors(),['Use up to 100 later doses.','Choose a date for each later dose.','Choose dates on or after the start date for later doses.','Enter a positive dose for each date.','Use a different date for each dose.']);
  assert.deepEqual(laterDoseErrors(pseudo),keys.map(key=>pseudo.t(key)));
  let caught;try{validatePlan({medication_id:'ozempic',rule:'interval',interval_days:7,start_date:'2030-03-14',local_time:'17:00',timezone:'UTC',end_date:null,max_count:null,dose:1,fold:'earlier',weekdays:[],dates:[],steps:[{from_date:'2030-01-01',dose:1}]});}catch(error){caught=error;}
  assert.equal(caught.code,'plan_steps');
});
test('Log dose and Edit dose: the two refusals of a time belong on the time field, by code',()=>{
  const future=()=>{try{jabTiming({occurred_at:'2030-03-15T12:00:00Z',medication_id:'ozempic',dose:1},null,{timezone:'UTC'},FIXTURE_NOW);}catch(error){return error;}return null;};
  assert.equal(future().code,'future_log');assert.equal(future().message,FUTURE_LOG_ERROR);
  // The code decides, whatever the text. i18n-4-2 (3b): the two sentences without their code no longer stand for it.
  for(const [error,code] of [[future(),'future_log'],[Object.assign(new Error(pseudoText(FUTURE_LOG_ERROR)),{code:'future_log'}),'future_log'],[Object.assign(new Error('Χ'),{code:'edit_time'}),'edit_time'],[new Error(FUTURE_LOG_ERROR),null],[new Error(EDIT_TIME_ERROR),null],[FUTURE_LOG_ERROR,null],[new Error('Χ'),null],[Object.assign(new Error('Χ'),{code:'clock_gap'}),null],[undefined,null]]) {
    assert.equal(timeErrorCode(error),code);assert.equal(isTimeError(error),code!==null);
  }
  const show=(error,i18n)=>{let html='';showTimeError({querySelector:selector=>selector==='[data-clock-question]'?{insertAdjacentHTML:(_,markup)=>{html=markup;}}:null},error,i18n);return html;};
  assert.equal(show(Object.assign(new Error(FUTURE_LOG_ERROR),{code:'future_log'})),'<p class="form-error" id="jab-time-error" role="alert">That&#39;s in the future. Log a dose once you&#39;ve taken it. To plan one, use <a href="#plan" data-plan-link>Plan</a>.</p>');
  assert.equal(show(Object.assign(new Error(EDIT_TIME_ERROR),{code:'edit_time'})),'<p class="form-error" id="jab-time-error" role="alert">Use a time no later than now.</p>');
  assert.equal(show(),show(Object.assign(new Error(FUTURE_LOG_ERROR),{code:'future_log'})),'the default is the future-log refusal');
  // 3b: wherever the app throws one of the two sentences, it gives its code with it.
  const app=Object.fromEntries(['app.js',...readdirSync(at('../public/lib/'),{recursive:true}).map(n=>'lib/'+String(n).replaceAll('\\','/')).filter(n=>n.endsWith('.js'))].map(name=>[name,read('../public/'+name)]));
  const thrown=Object.entries(app).flatMap(([name,source])=>[...source.matchAll(/new RangeError\((?:jabController\.)?(FUTURE_LOG_ERROR|EDIT_TIME_ERROR)\)(.{0,24})/g)].map(m=>[name,m[1],m[2]]));
  assert.ok(thrown.length>=3,String(thrown.length));
  for(const [name,constant,after] of thrown)assert.ok(after.startsWith(`,{code:'${constant==='FUTURE_LOG_ERROR'?'future_log':'edit_time'}'}`),`${name}: ${constant}${after}`);
  assert.match(show(Object.assign(new Error('Χ'),{code:'future_log'}),pseudo),new RegExp(`<a href="#plan" data-plan-link>${pseudoText('Plan').replace(/ō+$/,'')}</a>`));assert.ok(show(Object.assign(new Error('Χ'),{code:'edit_time'}),pseudo).includes(pseudo.t('errors.editTime')));
  assert.match(read('../public/app.js'),/const timeError=jabController\.isTimeError\(error\);/);
});
test('Keys: a key without a permission stays in its form by code, and other refusals do not',async()=>{
  // i18n-4-2: the server sends the code no_permission with its sentence; the form reads the code, never the words.
  const refuse=async(message,i18n,status=400,code='no_permission')=>{const state=keyUIState({available_people:[]});await keyController({state,redraw(){},api:async()=>{throw Object.assign(new Error(message),{status,code});},i18n}).create({name:'x',can_read:true,people:['self']});return [state.mode,state.createError,state.error];};
  assert.equal(keyError(),'Choose at least one permission.');assert.equal(keyError(pseudo),pseudo.t('errors.keyPermission'));
  assert.deepEqual(await refuse('Choose at least one permission.'),['create','Choose at least one permission.','']);
  assert.deepEqual(await refuse('Choose at least one permission.',pseudo),['create',pseudo.t('errors.keyPermission'),'']);
  assert.deepEqual(await refuse(pseudoText('Choose at least one permission.'),pseudo),['create',pseudo.t('errors.keyPermission'),''],'any words with the code');
  for(const args of [['Another refusal.',english,400,'other'],['Choose at least one permission.',english,500],['Choose at least one permission.',english,400,null]])assert.deepEqual((await refuse(...args)).slice(0,2),['list',''],String(args));
  // The once-only summary shows the day beside its own heading; the list row says Expires. No text is cut from another.
  const details={name:'k',people:[],can_read:1,expiry_date:'2026-12-31'},state={...keyUIState({available_people:[],grants:[{id:'1',version:1,display_suffix:'x',...details}]}),mode:'once',once:'secret',onceDetails:details},settings={timezone:'UTC',time_format:'24'},now=Date.parse('2026-12-01T12:00:00Z');
  assert.match(renderKeySettings(state,settings,{now}),/<dt>Expiry<\/dt><dd>31 Dec 2026, end of day<\/dd>/);assert.match(renderKeySettings({...state,mode:'list'},settings,{now}),/Expires: 31 Dec 2026, end of day/);
  assert.match(renderKeySettings({...state,onceDetails:{...details,expiry_date:null}},settings,{now}),/<dt>Expiry<\/dt><dd>No expiry<\/dd>/);
});
test('Measurements: an error is known by its code and shown in the reader\'s language',()=>{
  const keys={manual_metric_exists:'manualExists',hrv_type_conflict:'hrvType',measurement_identity_changed:'identity',state_changed:'changed'};
  for(const [code,name] of Object.entries(keys)) {
    const key=`errors.metric.${name}`;
    // The server sends its code as a sentence of the same words; a code of its own works too.
    for(const error of [new Error(code.replaceAll('_',' ')),Object.assign(new Error('Χ'),{code})]){assert.equal(metricError(error),EN[key],code);assert.equal(metricError(error,pseudo),pseudo.t(key),code);}
  }
  assert.equal(metricError(new Error('Something else.')),'Something else.');assert.equal(metricError(new Error('toString'),pseudo),'toString');
});

// --- Tips, search and text read back from the page ---
test('The Tip follows the side effect itself, not its English name',()=>{
  const build=(types,entry)=>{const data=tipOnlyFixture();data.effect_types=types(data.effect_types);data.side_effects=[{...data.side_effects.find(e=>e.id==='sample-effect-1126'),...entry}];return data;};
  const tip=(data,i18n)=>{const found=recentEffect(data,'tirzepatide',tipNow,i18n&&effectNames(data,i18n));return found&&[DEFAULT_TIPS.indexOf(found.tip),found.name,found.reason];};
  const now=types=>types;
  for(const [id,name,index] of [['effect-1','Nausea',0],['effect-2','Vomiting',2],['effect-3','Diarrhoea',2],['effect-4','Constipation',1],['effect-7','Less appetite',3]]) {
    const data=build(now,{effect_id:id,type:name});
    assert.deepEqual(tip(data),[index,name.toLowerCase(),`Because you logged ${name.toLowerCase()} yesterday.`]);
    const word=pseudoText(name).toLocaleLowerCase('en');assert.deepEqual(tip(data,pseudo),[index,word,`Because you logged ${word} yesterday.`]);
  }
  for(const i18n of [undefined,pseudo]) {
    assert.equal(tip(build(now,{effect_id:'effect-11',type:'Headache'}),i18n),null,'no tip for it');
    assert.equal(tip(build(types=>types.map(t=>t.id==='effect-1'?{...t,name:'Queasy'}:t),{effect_id:'effect-1',type:'Nausea'}),i18n),null,'a renamed built-in has none, as before');
    assert.deepEqual(tip(build(types=>[...types,{id:'own',name:'Nausea',builtin:0,active:1}],{effect_id:'own',type:'Nausea'}),i18n)?.slice(0,2),[0,'nausea'],'a name someone typed stays theirs');
    assert.deepEqual(tip(build(now,{effect_id:null,type:'constipation'}),i18n)?.slice(0,2),[1,'constipation'],'an older entry');
    assert.equal(tip(build(types=>[...types,{id:'own',name:'Ναυτία',builtin:0,active:1}],{effect_id:'own',type:'Ναυτία'}),i18n),null);
  }
  // The day pattern and Your logs: the guard reads the stored name, the reader sees the label.
  const {data,times}=phaseDaysFixture(),days=sideEffectDays(data,{now:times[0]}),day=1;
  assert.match(ownDayPattern(days,'semaglutide',day).text,/you logged nausea on day 1/);assert.match(ownDayPattern(days,'semaglutide',day,effectNames(data,pseudo)).text,new RegExp(`you logged ${pseudoText('Nausea').toLocaleLowerCase('en')} on day 1`));
  const log=(...shownBy)=>yourLogs(data,'semaglutide',day,times[0],8,...shownBy).find(row=>row.effect!=='Felt poor')?.text;
  assert.match(log(),/^Your logs: nausea on day 1/);assert.match(log(effectNames(data,pseudo)),new RegExp(`^Your logs: ${pseudoText('Nausea').toLocaleLowerCase('en')} on day 1`));
  data.effect_types[0]={...data.effect_types[0],name:'Take 2 mg'};assert.equal(log(effectNames(data,pseudo)),undefined);
});
test('Search finds what a row shows, in its language, and a number beside its unit word either way',()=>{
  const ids=(i18n,query)=>{const data=withLanguage(oralFixture,i18n),match=searchRows(data,query);return [...data.jabs.map(item=>({kind:'jab',id:item.id,item})),...data.side_effects.map(item=>({kind:'effect',id:item.id,item})),...data.vials.map(item=>({kind:'vial',id:item.id,item}))].filter(match).map(row=>row.id);};
  // The search ignores accents, so this language has other letters.
  const greek={'values.route.byMouth':'Από το στόμα','values.effect.nausea':'Ναυτία','values.severity.moderate':'Μέτρια','values.site.abdomenUpperLeft':'Κοιλιά πάνω αριστερά'},el=createTranslator('el',{...pseudoCatalog(),...greek});
  for(const [word,key] of [['By mouth','values.route.byMouth'],['Nausea','values.effect.nausea'],['Moderate','values.severity.moderate'],['Abdomen Upper Left','values.site.abdomenUpperLeft']]) {
    const en=ids(undefined,word);assert.ok(en.length>0,word);assert.deepEqual(ids(el,greek[key]),en,word);assert.deepEqual(ids(pseudo,pseudo.t(key)),en,word);
    assert.deepEqual(ids(el,word),[],word+' is not what the row says');
  }
  assert.deepEqual(ids(el,'Ozempic'),ids(undefined,'Ozempic'));
  // "25 units" and "25units" are the same text in English, and in a language with its own word.
  assert.equal(searchText('= 25 units (0.25 mL)'),'= 25units (0.25ml)');assert.equal(searchText('1 unit, 2,5 mg'),'1unit, 2.5mg');assert.equal(searchText('5 unitsx'),'5 unitsx');
  const data=oralFixture(),units=i18n=>vialUnits(data,'1.5',['synthetic-vial'],n=>i18n.tn('counts.unit',n));
  assert.equal(vialUnits(data,'1.5',['synthetic-vial']),units(english));assert.match(units(english),/^= 25 units /);assert.match(units(pseudo),new RegExp(`^= 25 ${pseudoText('units')} `));
  const word=pseudoText('units'),match=query=>logMatcher(query,[pseudoText('unit'),word])(units(pseudo));
  assert.ok(match(`25 ${word}`)&&match(`25${word}`));assert.ok(!logMatcher(`25${word}`)(units(pseudo)),'its own words are needed for that');assert.ok(logMatcher('25 units')(units(english))&&logMatcher('25units')(units(english)));
  // All entries passes the page's own words on.
  const dose=i18n=>{const d=withLanguage(oralFixture,i18n);d.jabs=[{...d.jabs.at(-2),id:'vial-dose',dose:1.5,brand_id:'mounjaro',substance_id:'tirzepatide',vial_id:'synthetic-vial',notes:''}];return d;},hit=(i18n,query)=>searchRows(dose(i18n),query)({kind:'jab',id:'vial-dose',item:dose(i18n).jabs[0]});
  for(const query of ['25 units','25units'])assert.ok(hit(undefined,query),query);for(const query of [`25 ${word}`,`25${word}`])assert.ok(hit(pseudo,query),query);assert.ok(!hit(undefined,'26units'));
  assert.ok(logMatcher('25 a.b',['a.b'])('25 a.b')&&!logMatcher('25a.b',['a.b'])('25axb'),'a word is plain text in the pattern');
});
test('Midnight moves "Today" in a calendar day\'s name in the page\'s own language',()=>{
  for(const i18n of [undefined,pseudo]) {
    const t=(i18n??english).t,html=renderMonthCalendar('2030-10',()=>({label:', x'}),{dayAttribute:'logs-day',today:'2030-10-27',i18n}),name=day=>new RegExp(`data-logs-day="${day}"[^>]*aria-label="([^"]*)"`).exec(html)[1];
    assert.equal(name('2030-10-27'),`2030-10-27, x, ${t('values.today')}`);assert.equal(name('2030-10-28'),'2030-10-28, x');
    const buttons=['2030-10-27','2030-10-28'].map(day=>({dataset:{logsDay:day},attrs:{'aria-label':name(day)},getAttribute(key){return this.attrs[key];},setAttribute(key,value){this.attrs[key]=value;},removeAttribute(key){delete this.attrs[key];}}));
    const root={querySelectorAll:selector=>selector==='[data-logs-day]'?buttons:[]},midnight=Date.parse('2030-10-27T23:00:00Z'),settings={timezone:'Europe/Copenhagen'};
    for(const [now,expected] of [[midnight-1,[`2030-10-27, x, ${t('values.today')}`,'2030-10-28, x']],[midnight,['2030-10-27, x',`2030-10-28, x, ${t('values.today')}`]],[midnight+60000,['2030-10-27, x',`2030-10-28, x, ${t('values.today')}`]]]) {
      refreshLogHeadings(root,settings,now,i18n);assert.deepEqual(buttons.map(b=>b.attrs['aria-label']),expected);
    }
  }
  assert.match(read('../public/app.js'),/refreshLogHeadings\(root,data\.settings,Date\.now\(\),data\.i18n\)/);
});

// --- Pages made from other pages ---
test('A coach\'s view is made from markup alone, and its controls say what they do there',()=>{
  // The Support link goes with any text; another link stays.
  for(const i18n of [undefined,pseudo]){const html=footer(true,i18n);assert.match(html,/href="#support"/);assert.doesNotMatch(readOnlyMarkup(html),/href="#support"|<span><\/span>/);assert.equal(readOnlyMarkup(html).length,html.replace(/<span><a href="#support">[^<]*<\/a><\/span>/,'').length);}
  // A control keeps the words it was drawn with, in any language.
  assert.match(readOnlyMarkup('<button data-log-edit="weight" data-id="w">Επεξεργασία</button>'),/data-view-entry="weight" data-id="w">Επεξεργασία<\/button>/);
  assert.match(readOnlyMarkup('<button data-plan-delete="p">Χ</button>',true),/^<button data-plan-end="p">Χ<\/button>$/);assert.equal(readOnlyMarkup('<button data-plan-delete="p">Χ</button>'),'');
  // The renderers choose them by whose data it is: owner, then coach.
  const jab=data=>renderJabs(data,{now:FIXTURE_NOW}),weight=data=>weightEntryList(data,{now:FIXTURE_NOW}),effects=data=>renderEffects(data,{now:FIXTURE_NOW}),vials=data=>renderVials(data,{now:FIXTURE_NOW});
  for(const draw of [jab,weight,effects,vials]){const own=draw(oralFixture()),seen=readOnlyMarkup(draw({...oralFixture(),view_context:coach('watch')}));assert.match(own,/>Edit<\/button>/);assert.doesNotMatch(own,/View details/);assert.match(seen,/>View details<\/button>/);assert.doesNotMatch(seen,/>Edit<\/button>/);}
  const done={...dueFixture('jab')},row={id:'p:2030-03-14',plan_id:'p',original_date:'2030-03-14',local_time:'08:00',at:FIXTURE_NOW-3600000,timezone:'Europe/Copenhagen',status:'done',logged_jab_id:'j',medication_id:'mounjaro',dose:2.5};
  assert.match(occurrenceRow(done,row,FIXTURE_NOW),/data-edit="j">Edit logged dose</);assert.match(readOnlyMarkup(occurrenceRow({...done,view_context:coach('watch')},row,FIXTURE_NOW)),/data-view-entry="jab" data-id="j">View logged dose</);
  const planned={...row,status:'planned',logged_jab_id:null};assert.match(occurrenceRow(done,planned,FIXTURE_NOW),/>Mark as taken</);assert.match(occurrenceRow(done,planned,FIXTURE_NOW,{dayView:true}),/>Log as done</);assert.match(renderDayView(done,'2030-03-14',{now:FIXTURE_NOW}),/data-occ-action="taken">Log as done</);
  const plan=context=>renderPlan({...oralFixture(),view_context:context},{now:FIXTURE_NOW});
  assert.match(plan(),/data-plan-delete="[^"]+">Delete plan</);assert.match(readOnlyMarkup(plan(coach('planning')),true),/data-plan-end="[^"]+">End plan</);
  // The plan editor's own wording for a coach, and its close button.
  const own=renderPlanEditor(oralFixture(),{now:FIXTURE_NOW}),dialog=planDialog({...oralFixture(),view_context:coach('planning')},{});
  for(const text of ['Enter your own schedule and every dose.','New plans use the time zone in Settings.','data-action="plan-cancel">Back to plan<']){assert.ok(own.includes(text),text);assert.ok(!dialog.includes(text),text);}
  for(const text of ['Enter the schedule and every dose.',"New plans use this person's time zone.",'data-action="close">Cancel<']){assert.ok(dialog.includes(text),text);assert.ok(!own.includes(text),text);}
  assert.match(own,/<label>Start date<input name="start_date" type="date"/);
  // Whole headings instead of a word and a name.
  const context={...oralFixture(),view_context:coach('planning')};
  assert.match(medicationDialog(context),/<h2>Add custom medicine<\/h2>/);assert.match(medicationDialog(context,'custom-oral-preview'),/<h2>Edit custom medicine<\/h2>/);assert.match(taxonomyDialog(context,'sites'),/<h2>Add injection site<\/h2>/);assert.match(taxonomyDialog(context,'effects'),/<h2>Add side-effect type<\/h2>/);
  // The save notice takes the place of the first primary button, whatever it says.
  assert.equal(withSaveNotice(`<form>${SAVE_BUTTON}</form>`,'!'),'<form>!<button class="primary" type="submit" hidden>Save plan</button></form>');assert.equal(withSaveNotice('<button class="primary" type="submit">Αποθήκευση</button>','!'),'!<button class="primary" type="submit" hidden>Αποθήκευση</button>');
});
test('Recap, reports and the draft curve read their own facts, not their own words',()=>{
  const now=Date.parse('2026-11-19T12:00:00Z'),dated=recapPeriod('week',now,'UTC','2026-10-12');
  assert.equal(dated.label,recapRange(dated.start,dated.end));assert.equal(dated.ranged,true);
  for(const [period,anchor] of [['week',''],['week','2026-11-16'],['week','2026-11-09'],['month','2026-08-01'],['month','']])assert.equal(recapPeriod(period,now,'UTC',anchor).ranged,false,period+anchor);
  const data=oralFixture(),weekOf=anchor=>renderRecap(data,{period:'week',anchor,now:FIXTURE_NOW});assert.doesNotMatch(weekOf('2030-02-18'),/<p>18 Feb 2030 to 24 Feb 2030<\/p>/);assert.match(weekOf('2030-03-11'),/<p>11 Mar 2030 to 17 Mar 2030<\/p>/);
  assert.deepEqual(recap({...data,i18n:pseudo},{now:FIXTURE_NOW}),recap(data,{now:FIXTURE_NOW}),'the model holds codes and stored names; recap-ui.js labels them');
  // A tablet's "By mouth" is not an injection site, in any language, also where a site has that name.
  const named=()=>{const d=reportFixture('two');d.sites=d.sites.map(s=>s.id==='site-1'?{...s,name:'By mouth'}:s.id==='site-2'?{...s,name:'Not recorded'}:s);return d;};
  for(const i18n of [undefined,pseudo]) {
    const model=reportModel({...named(),i18n},{...newReportState(),period:'12w',notes:true},REPORT_NOW),tablets=model.rows.filter(r=>r.oral),sited=model.rows.filter(r=>!r.oral&&r.kind==='taken');
    assert.ok(tablets.length>0&&tablets.every(r=>r.site===''));assert.ok(sited.some(r=>r.site==='By mouth')&&sited.some(r=>r.site==='Not recorded'),'a person\'s own names');
    assert.ok(model.notes.filter(n=>n.oral).every(n=>n.site===''));
  }
  const page=report(reportFixture('two'),pseudo);assert.ok(page.includes(pseudoText('By mouth')));assert.doesNotMatch(page,/By mouth/);assert.match(report(reportFixture('two')),/By mouth/);
  // The drawing's spoken summary gets its own sentence about the current plan.
  const base=logsFixture(),draft={...base.plans[0],dose:1.6},plot=draftPlot(base,draft,{now:FIXTURE_NOW,oldId:base.plans[0].id}),markup=draftPlotMarkup(plot);
  assert.match(markup,/Solid history and faded projection\. A fainter line shows the current plan\./);assert.doesNotMatch(draftPlotMarkup(draftPlot(base,base.plans[0],{now:FIXTURE_NOW,oldId:base.plans[0].id})),/A fainter line/);
  assert.match(draftPlotMarkup(draftPlot({...base,settings:{...base.settings,level_average:'on'}},draft,{now:FIXTURE_NOW,oldId:base.plans[0].id})),/projection\. A fainter line shows the current plan\. A thinner line/);
  // Average per week: the name says the spoken unit that was passed, not one made from the shown unit.
  assert.match(renderWeight(logsFixture(),{now:FIXTURE_NOW}),/aria-label="Average per week: [^"]* kg per week\. Facts and sources"><span class="weight-value">[^<]*<span class="weight-unit">[^<]*kg\/week</);
});
test('"Saved" in Settings > Reminders is a state, so the word can be any word',()=>{
  const source=read('../public/lib/reminders-ui.js').replace(/^\s*\/\/.*$/gm,'');
  assert.doesNotMatch(source,/textContent\s*===|==='Saved'/);assert.match(source,/if\(confirmed\.has\(s\)\)say\(s\)/);
  // i18n-3-8: the words are the catalog's. One place names their keys; everything else names the state
  // (test/reminders-ui.test.mjs exercises it).
  assert.match(source,/const SAVE_KEYS=\{saving:'common\.saving',saved:'settings\.reminders\.saved'\}/);
  assert.equal(source.match(/'settings\.reminders\.saved'/g).length,1);assert.equal(source.match(/'common\.saving'/g).length,1);
  assert.deepEqual([english.t('settings.reminders.saved'),english.t('common.saving')],['Saved','Saving…']);
});

// --- What each page shows for a code ---
// [page, draw, fragments]: in English the page holds each fragment in English; in the pseudo-language
// it holds the pseudo fragment and no longer the English one.
const now=FIXTURE_NOW,oral=i18n=>withLanguage(oralFixture,i18n),rated=i18n=>withLanguage(appetiteFixture,i18n),seen=(make,role='watch')=>i18n=>({...make(i18n),view_context:coach(role)});
const gapPlan=i18n=>{const d=oral(i18n);d.plans=[{...d.plans[0],start_date:'2030-03-31',local_time:'02:30'}];return d;};
const overrides=i18n=>{const d=oral(i18n);d.plans=[{...d.plans[0],start_date:'2030-03-20',interval_days:7}];d.occurrence_overrides=[{plan_id:d.plans[0].id,original_date:'2030-03-20',status:'skipped',scheduled_at:null},{plan_id:d.plans[0].id,original_date:'2030-03-27',status:'planned',scheduled_at:'2030-03-28T16:00:00.000Z',moved:1}];return d;};
const history=(kind,before,after,id='x')=>i18n=>historyPanel({...oral(i18n),change_history:{events:[{id:'1',entity_kind:kind,entity_id:id,action:'edited',actor_kind:'owner',attribution:'you',occurred_at:'2030-03-14T10:00:00.000Z',before_json:JSON.stringify(before),after_json:JSON.stringify(after),identity_json:null}],next_cursor:null}});
const WEIGHED=reportModel(reportFixture('two'),{...newReportState(),period:'12w'},REPORT_NOW).weight.days.length;
const PAGES=[
  ['Doses',i18n=>renderJabs(oral(i18n),{now}),[w=>`muted">${w.t('values.route.byMouth')} · `,w=>`muted">${w.t('values.site.abdomenUpperLeft')} · <span class="entry-unit">${w.t('values.pain.mild')}</span>`,w=>`<p class="muted">${w.tn('counts.entry',oralFixture().jabs.length)}</p>`]],
  ['Overview',i18n=>renderHome(oral(i18n),{now}),[w=>w.t('values.site.abdomenMidRight'),w=>w.t('values.route.byMouth'),w=>` · ${w.t('values.phase.falling')}</h2>`]],
  ['All entries',i18n=>renderAllLogs(rated(i18n),{now}),[w=>`<strong>${w.t('values.effect.nausea')}</strong> · <span class="entry-unit">${w.t('values.severity.mild')}</span>`,w=>`${w.t('values.checkIn.feeling')}: ${w.t('values.rating.good')}</span>`,w=>`${w.t('values.checkIn.hunger')}: ${w.t('values.rating.some')}</span>`,w=>`${w.t('values.checkIn.cravings')}: ${w.t('values.rating.strong')}</span>`,w=>`${w.t('values.checkIn.readiness')}: ${w.t('values.rating.high')}</span>`,w=>`, ${w.tn('counts.loggedDose',1)}, ${w.tn('counts.weightEntry',2)}`,w=>`, ${w.t('values.today')}"`]],
  ['All entries, tablet',i18n=>renderLogRow(oral(i18n),{kind:'jab',id:'oral-preview',at:now,day:'2030-03-14',item:oralFixture().jabs[0]},{now,showSource:true}),[w=>w.t('values.route.byMouth'),w=>` · ${w.t('values.source.manual')}`]],
  ['All entries, unnamed supply',i18n=>renderLogRow(oral(i18n),{kind:'vial',id:'v',at:null,day:'2030-03-14',item:{id:'v',type:'Pack',name:''}},{now}),[w=>` ${w.t('values.supply.pack')}`]],
  ['Side effects',i18n=>renderEffects(oral(i18n),{now}),[w=>`<h3>${w.t('values.effect.nausea')} <span class="pill">`,w=>`<span class="pill">${w.t('values.severity.moderate')}</span>`]],
  ['Side effect without a severity',i18n=>renderEffects({...oral(i18n),side_effects:[{...oralFixture().side_effects[0],severity:0}]},{now}),[w=>`<span class="pill">${w.t('values.severity.unknown')}</span>`]],
  ['Supplies',i18n=>renderVials(supplies(i18n),{now}),[w=>`<p class="muted">${w.t('values.supply.pack')} · `,w=>`<p class="muted">${w.t('values.supply.pen')} · `,w=>`<p class="muted">${w.t('values.supply.vial')} · `,w=>`<p class="muted">${w.t('values.supply.other')}</p>`,w=>`<p>${w.tn('counts.tablet','30')}`,w=>`<p>${w.tn('counts.piece',100)}`,w=>w.tn('counts.dose',4),w=>`, ${w.tn('counts.day',24)}`]],
  ['Supply choice',i18n=>fromOptions({...oral(i18n),vials:[{...oralFixture().vials[1],name:''}]},'ozempic',null,now),[w=>`>${w.t('values.supply.pen')} · ${w.t('values.supply.pen')}<`]],
  ['Link earlier doses',i18n=>renderSupplyLinkDialog({...oral(i18n),jabs:oralFixture().jabs.map(j=>({...j,vial_id:null}))},oralFixture().vials.find(v=>v.id==='synthetic-pen'),{now}),[w=>`<span class="fine">${w.t('values.site.abdomenUpperLeft')}</span>`]],
  // i18n-3-7: a plan's recurrence is one plural sentence of the Plan page (plan.row.every), no longer "Every" and a count.
  ['Plan',i18n=>renderPlan(oral(i18n),{now}),[w=>w.tn('plan.row.every',1),w=>w.tn('plan.row.every',7),w=>`aria-label="${w.t('values.occurrence.planned')}"`,w=>`, ${w.tn('counts.plannedEntry',2)}: `,w=>`</span> ${w.t('values.occurrence.notLogged')}</span>`,w=>`</span> ${w.t('values.occurrence.skipped')}</span>`]],
  ['Plan, moved and skipped',i18n=>renderPlan(overrides(i18n),{now}),[w=>`<span class="entry-status muted">${w.t('values.occurrence.skipped')}</span>`,w=>`aria-label="${w.t('values.occurrence.moved')}"`]],
  ['Plan, clock change',i18n=>renderPlan(gapPlan(i18n),{now,month:'2030-03'}),[w=>`<span class="entry-status muted">${w.t('values.occurrence.gap')}</span>`,w=>`</span> ${w.t('values.occurrence.gapShort')}</span>`]],
  ['Plan details',i18n=>renderPlanDetails({...oral(i18n),plans:[{...oralFixture().plans[0],jab_site_id:'site-9'}]}),[w=>`<p>${w.th('plan.details.site',{},{site:w.t('values.site.armLeft')})}</p>`]],
  ['Next doses',i18n=>renderNextDoses(overrides(i18n),{...oralFixture().plans[0],start_date:'2030-03-20',interval_days:7},{now,oldId:oralFixture().plans[0].id}),[w=>`<span class="next-dose-status">${w.t('values.occurrence.skipped')}</span>`]],
  ['Plan calendar day',i18n=>{const d=oral(i18n);return planDayCell(d,'2030-03-15',{now,entries:[{id:'p:1',plan_id:'p',original_date:'2030-03-15',at:Date.parse('2030-03-15T16:00:00Z'),status:'planned',medication_id:'rybelsus',dose:6,timezone:'Europe/Copenhagen'}],logDays:new Map(),showUnits:false}).content;},[w=>`, ${w.t('values.occurrence.planned')}"`]],
  ['Phases',i18n=>renderPhases(withLanguage(logsFixture,i18n),now),[w=>` · ${w.t('values.phase.falling')}</h2>`,w=>`<strong>${w.t('values.phase.rising')}</strong>`,w=>`<strong>${w.t('values.phase.peak')}</strong>`]],
  ['Phase texts',i18n=>renderTextSettings(oral(i18n)),[w=>`<h3>${w.t('values.phase.rising')}</h3>`]],
  ['Phase texts, coach',i18n=>renderTextSettings(seen(oral)(i18n)),[w=>`<h3>${w.t('values.phase.low')}</h3>`]],
  ['Recap',i18n=>renderRecap(rated(i18n),{now,period:'week',anchor:'2030-03-11'}),[w=>`<h3>${w.t('values.effect.nausea')}</h3>`,w=>w.tn('logbook.recap.effect.sentence',1,{name:w.t('values.effect.nausea'),severities:w.tn('logbook.recap.effect.mild',1)}),w=>`<h3>${w.t('values.route.injections')}</h3>`,w=>w.tn('logbook.recap.notReached',3),w=>w.th('logbook.recap.checkInsSoFar',{},{count:3,days:w.tn('counts.day',4)}),w=>w.tn('logbook.recap.cell.doses',1,{day:'11 Mar 2030',name:w.t('values.route.injections')}),w=>`${w.t('values.severity.severe')}</span>`,w=>`· ${w.tn('counts.weighIn',3)}`]],
  ['Check-ins',i18n=>renderCheckIns(rated(i18n),{now,history:true}),[w=>`aria-pressed="true">${w.t('values.rating.good')}</button>`,w=>`>${w.t('values.rating.low')}</button>`]],
  ['Check-ins, coach',i18n=>renderCheckIns(seen(rated)(i18n),{now}),[w=>`<span class="readonly-rating">${w.t('values.rating.good')}</span>`]],
  ['Day',i18n=>renderDayView(rated(i18n),'2030-03-10',{now}),[w=>w.t('values.rating.poor')]],
  ['Day, body values',i18n=>renderDayView(partialSleep(i18n),'2026-11-17',{now:SIGNALS_NOW}),[w=>w.tn('counts.nightWithoutValue',1),w=>` ${w.tn('counts.value',7)}; `]],
  ['Entry details, dose',i18n=>detail({...seen(oral)(i18n),jabs:[{...oralFixture().jabs.at(-1),...fixture().jabs[0],pain:'Severe',vial_id:null,source:'manual'}]},'jab',fixture().jabs[0].id),[w=>`<dd class="notes">${w.t('values.pain.severe')}</dd>`,w=>`<dd class="notes">${w.t('values.site.abdomenMidRight')}</dd>`,w=>`<dd class="notes">${w.t('values.source.manual')}</dd>`]],
  ['Entry details, side effect',i18n=>detail(seen(oral)(i18n),'effect',oralFixture().side_effects[0].id),[w=>`<dd class="notes">${w.t('values.effect.nausea')}</dd>`]],
  ['Entry details, supply',i18n=>detail(seen(oral)(i18n),'vial','synthetic-pen'),[w=>`<dd class="notes">${w.t('values.supply.pen')}</dd>`]],
  ['Entry details, check-in',i18n=>detail(seen(rated)(i18n),'checkin','current'),[w=>`<dd class="notes">${w.t('values.rating.good')}</dd>`,w=>`<dd class="notes">${w.t('values.rating.strong')}</dd>`]],
  ['Change history, dose',history('doses',{site_id:'site-9',pain:'Mild',occurred_at:'2030-03-14T10:00:00.000Z'},{site_id:'site-10',pain:'Severe',occurred_at:'2030-03-14T10:00:00.000Z'}),[w=>`<dd class="notes">${w.t('values.site.armLeft')}</dd>`,w=>`<dd class="notes">${w.t('values.pain.severe')}</dd>`]],
  ['Change history, side effect',history('side-effects',{effect_id:'effect-1',type:'Other',severity:1,occurred_at:'2030-03-14T10:00:00.000Z'},{effect_id:'effect-4',type:'Other',severity:2,occurred_at:'2030-03-14T10:00:00.000Z'}),[w=>`<p class="change-identity">${w.t('values.effect.constipation')}`,w=>`<dd class="notes">${w.t('values.effect.nausea')}</dd>`]],
  ['Change history, supply',history('supplies',{type:'Vial',name:'a'},{type:'Pen',name:'a'}),[w=>`<dd class="notes">${w.t('values.supply.vial')}</dd>`]],
  ['Change history, medicine',history('medications',{route:'Injection',name:'a'},{route:'By mouth',name:'a'}),[w=>`<dd class="notes">${w.t('values.route.injection')}</dd>`,w=>`<dd class="notes">${w.t('values.route.byMouth')}</dd>`]],
  ['Change history, check-in',history('check-ins',{feeling:'Good',hunger:'none',local_date:'2030-03-14',time_not_set:1},{feeling:'Poor',hunger:'strong',local_date:'2030-03-14',time_not_set:1}),[w=>`<dd class="notes">${w.t('values.rating.good')}</dd>`,w=>`<dd class="notes">${w.t('values.rating.none')}</dd>`]],
  ['Change history, phase text',history('phase-texts',{phase:'Rising',substance_key:'semaglutide',now_text:'x'},{phase:'Rising',substance_key:'semaglutide',now_text:'y'}),[w=>`<dd class="notes">${w.t('values.phase.rising')}</dd>`]],
  ['Change history, plan',history('plans',{rule:'interval',interval_days:1,medication_id:'ozempic'},{rule:'interval',interval_days:1,medication_id:'ozempic'}),[w=>`<p class="change-identity">Ozempic, ${w.tn('logbook.history.plan.every',1)}</p>`,w=>`<dd class="notes">${w.t('logbook.history.value.ruleInterval')}</dd>`]],
  ['Facts and sources',i18n=>renderSources({...oral(i18n),phase_text_overrides:[{substance_key:'semaglutide',phase:'Low',now_text:'x',watch_text:'',tip_text:''}]}),[w=>` · ${w.t('values.route.byMouth')}</h3>`,w=>` · ${w.t('values.phase.low')}</h3>`]],
  ['Report',i18n=>report(reportFixture('two'),i18n),[w=>`<div>${w.t('values.route.injection')}</div>`,w=>`<div>${w.t('values.route.byMouth')}</div>`,w=>w.t('values.effect.nausea'),w=>`<div>${w.t('values.severity.severe')}</div>`,w=>w.t('values.site.abdomenUpperLeft'),w=>`<dt>${w.t('report.weight.weighIns')}</dt><dd>${w.tn('counts.day',WEIGHED)}</dd>`]],
  ['Reminders',i18n=>renderReminders({...reminderFixture('devices-off-several'),i18n},{now}),[w=>w.tn('counts.otherDevice',4)]],
  ['Wellness',i18n=>renderWellness({...signalsFixture('recap-week'),i18n},{now:SIGNALS_NOW,periodNow:SIGNALS_NOW,period:'week'}),[w=>`>${w.th('wellness.grid.recorded',{},{recorded:7,days:w.tn('counts.day',7)})}</p>`]],
];
test('Every page shows a code\'s catalog text: English as stored, another language by label',()=>{
  const problems=[];
  for(const [name,draw,fragments] of PAGES) {
    const en=draw(),named=draw(english),xx=draw(pseudo);
    assert.equal(named,en,name+': English is the default');
    for(const make of fragments) {
      const before=make(english),after=make(pseudo);assert.notEqual(before,after,name);
      if(!en.includes(before))problems.push(`${name}: not in English: ${before}`);
      if(!xx.includes(after))problems.push(`${name}: not from the catalog: ${after}`);
      if(xx.includes(before))problems.push(`${name}: left in English: ${before}`);
    }
  }
  assert.deepEqual(problems,[]);
});
test('Page controls: a stored word shown raw, and a page drawn without its translator, are found',()=>{
  const check=(draw,fragments)=>fragments.every(make=>draw.includes(make(pseudo))&&!draw.includes(make(english)));
  let caught=0;
  for(const [name,draw,fragments] of PAGES) {
    assert.ok(check(draw(pseudo),fragments),name);assert.ok(!check(draw(),fragments),name+' in English');
    for(const make of fragments){const raw=draw(pseudo).replace(make(pseudo),()=>make(english));assert.ok(!check(raw,fragments),name+': one word left');caught++;}
  }
  assert.ok(caught>=80,String(caught));
  // What people typed is never translated.
  const named=i18n=>{const d=oral(i18n);d.sites=d.sites.map(s=>({...s,name:'Good',id:'own-'+s.id}));d.effect_types=[{id:'own',name:'Nausea',builtin:0,active:1}];d.jabs=d.jabs.map(j=>({...j,site_id:j.site_id&&'own-'+j.site_id,notes:'By mouth'}));d.side_effects=d.side_effects.map(s=>({...s,effect_id:'own',type:'Nausea'}));d.vials=d.vials.map(v=>({...v,name:'Pen'}));return d;};
  const page=renderJabs(named(pseudo),{now})+renderEffects(named(pseudo),{now})+renderVials(named(pseudo),{now})+renderJabSite(named(pseudo),'ozempic','',now);
  for(const word of ['>Good<','<h3>Nausea ','<h2>Pen</h2>','<span class="notes">By mouth</span>'])assert.ok(page.includes(word),word);
  assert.match(history('side-effects',{type:'Other'},{type:'Pen'})(pseudo),/<dd class="notes">Other<\/dd>[\s\S]*<dd class="notes">Pen<\/dd>/,'a side effect someone named like a supply');
  assert.equal(sourceLabel('Manual',{source_kind:'api_key'},pseudo),'Manual','a key called Manual keeps its name');assert.equal(sourceLabel('Manual',{source_id:'key:x'},pseudo),'Manual');assert.equal(sourceLabel('Garmin',{},pseudo),'Garmin');assert.equal(sourceLabel('Manual',{source:'manual'},pseudo),pseudoText('Manual'));
  for(const label of [routeLabel,ratingText,supplyLabel,statusLabel,occurrenceLabel]){assert.equal(label('Κάτι',pseudo),'Κάτι');assert.equal(label('toString',pseudo),'toString');}
  assert.equal(routeLabel(undefined),'Injection');assert.equal(ratingText(null),'');assert.equal(occurrenceStatus({status:'done'},0),'Logged');
});

// --- The code itself ---
const sources=Object.fromEntries(['app.js','login.js',...readdirSync(at('../public/lib/'),{recursive:true}).map(n=>'lib/'+String(n).replaceAll('\\','/')).filter(n=>n.endsWith('.js'))].map(name=>[name,read('../public/'+name)]));
// A line that writes a live text only when it changes, so a screen reader does not say it again.
// i18n-4-2: the server's sentence that stood for a code has its code (api-keys-ui.js keyErrorCode).
const ALLOWED=[['lib/jab-controller.js','if (output.textContent!==label) output.textContent=label;']];
test('No code acts on the words of an error, an element or markup; the check finds each of them',()=>{
  assert.deepEqual(textLogic(sources,ALLOWED),[]);assert.equal(textLogic(sources).length,1,'the allowed place exists');
  for(const line of ["if(error.message==='Choose a date.')return;","if('Choose a date.'===error?.message)return;","if(/dated steps/.test(error.message))throw x;","if(error.message.includes('clocks'))return;","if(s.textContent==='Saved')s.textContent='';","if(/Today$/.test(button.textContent))x();","if(h1.textContent.startsWith('Set up'))x();","html=html.replace('<h1>Weight</h1>',x);","html.replace('Mark as taken','Log as done');","html.replaceAll('>Date<input','>Start date<input');","text.replace(/, Today$/,'');","expiry(row).replace(/^Expires: /,'');","['Edit','Manual correction'].includes(body)?a:b;"])
    assert.ok(textLogic({'x.js':line}).length>0,line);
  for(const line of ["if(error.code==='clock_gap')return;","if(message.includes('x'))return;","button.textContent='Saved';","html.replace('data-plan-delete','data-plan-end');","html.replace(/<h1>[^<]*<\\/h1>/,x);","html.replace('<form>',x);","['Enter','Escape'].includes(event.key)","// error.message==='x'","html.replace('<header class=\"page-heading\">',x);"])
    assert.deepEqual(textLogic({'x.js':line}),[],line);
  // An allowed place is that whole line, not its file.
  assert.equal(textLogic({'lib/api-keys-ui.js':"if(error.message==='Other.')x();"},ALLOWED).length,1);
  // i18n-4-2 (3b): a table keyed by an error's sentence is found (the time field's former line among them); a table
  // keyed by a code, a name or a value is not.
  for(const line of ["export const timeErrorCode=error=>error?.code&&Object.values(TIME_ERRORS).includes(error.code)?error.code:TIME_ERRORS[typeof error==='string'?error:error?.message]??null;",
    "const code=CODES[error.message];","return KNOWN[caught?.message]??'';","if(SEEN.has(error.message))return;","const key=MAP.get(result.error?.message);"])
    assert.ok(textLogic({'x.js':line}).length>0,line);
  for(const line of ["const key=ERROR_KEYS[error.code];","const text=messages[name];","const row=rows[error.index];","if(SEEN.has(error.code))return;","const m=[error.message];"])
    assert.deepEqual(textLogic({'x.js':line}),[],line);
});
// i18n-4-2: a refusal the server gives a code keeps its English, and the catalog holds the same English for that code
// (session.js ERROR_KEYS), so English is unchanged wherever the app says it by its code. The scan reads every
// fail(...)/HttpError(...) call with a code, and the helpers that word "Invalid {name}." with one, in the server's sources.
import { DEMO_KEYS, ERROR_KEYS, errorText } from '../public/lib/session.js';
import { SUPPLIES_NAME } from '../public/lib/catalog.js';
import { SUPPORT_LIMITED, SUPPORT_PROBLEMS } from '../public/lib/support.js';
import { SIGNED_OUT_MESSAGE } from '../server/auth.js';
import { TIME_TEXT } from '../public/lib/time.js';
import { PLAN_TEXT } from '../public/lib/planner.js';
import { DOSE_TEXT } from '../public/lib/jab-flow.js';
import { PRICE_TEXT } from '../public/lib/decimal.js';
import { LOGS_TEXT } from '../public/lib/logs.js';
import { REMINDER_REFUSALS } from '../public/lib/reminders.js';
import { RUN_LIMITS } from '../server/reminders.js';
import { DEMO_CONNECTION_MESSAGE } from '../server/reviewer.js';
import { validatePK } from '../public/lib/engine.js';
// i18n-4-2b: also logs-api.js's number() helper, a text() whose name or required flag is not a literal (supplies, a supply's
// name), coaches.js coachText() with its code (two sentences: code_plain and code_length), push's device limit, engine.js's
// PK refusal (worker.js pkInput), the reminders' check (reminders.js) and the demo account's refusals (refuseDemo with
// demo_code, said through DEMO_KEYS).
const pkMessage=(()=>{try{validatePK({halfLife:0,tmax:0});}catch(error){return error.message;}return null;})();
const demoCodes=()=>{
  const pairs=new Map();
  for(const file of readdirSync(at('../server/'),{recursive:true}).map(String).filter(n=>n.endsWith('.js')))
    for(const m of read('../server/'+file.replaceAll('\\','/')).matchAll(/\brefuseDemo\(\s*(?:'([^']+)'|(DEMO_CONNECTION_MESSAGE))\s*,\s*'([a-z_]+)'\s*\)/g)){
      if(!pairs.has(m[3]))pairs.set(m[3],new Set());pairs.get(m[3]).add(m[1]??DEMO_CONNECTION_MESSAGE);
    }
  return pairs;
};
const serverCodes=()=>{
  const pairs=new Map(),add=(code,text)=>{if(!pairs.has(code))pairs.set(code,new Set());pairs.get(code).add(text);};
  for(const file of readdirSync(at('../server/'),{recursive:true}).map(String).filter(n=>n.endsWith('.js'))){
    const source=read('../server/'+file.replaceAll('\\','/'));
    for(const m of source.matchAll(/\b(?:fail|HttpError)\(\s*(?:\d{3}\s*,\s*)?(['"`])((?:(?!\1)[^\\]|\\.)*)\1\s*,\s*'([A-Za-z_]+)'\s*\)/g))add(m[3],m[2].replaceAll('${SUPPLIES_NAME}',SUPPLIES_NAME).replaceAll('${RUN_LIMITS.devices}',String(RUN_LIMITS.devices)).replaceAll("\\'","'"));
    for(const m of source.matchAll(/\b(?:text|positive)\(\s*[^,()]+(?:\([^()]*\))?[^,()]*,\s*'([^']+)'\s*,(?:\s*\d+\s*,)?(?:\s*(?:true|false|[a-z]+)\s*,)?\s*'([a-z_]+)'\s*\)/g))add(m[2],`Invalid ${m[1]}.`);
    for(const m of source.matchAll(/\btext\(\s*[^,()]+,\s*SUPPLIES_NAME\.toLowerCase\(\)\s*,\s*\d+\s*,\s*true\s*,\s*'([a-z_]+)'\s*\)/g))add(m[1],`Invalid ${SUPPLIES_NAME.toLowerCase()}.`);
    for(const m of source.matchAll(/\bnumber\(\s*[^,]+,\s*'([^']+)'\s*,\s*[\w.]+\s*,\s*\d+\s*,\s*'([a-z_]+)'\s*\)/g))add(m[2],`Invalid ${m[1]}.`);
    // 104b: an optional sixth argument is the length sentence's own subject (Rename's 'The private name').
    for(const m of source.matchAll(/\bcoachText\([^,]+(?:\?[^:]+:[^,]+)?,\s*'([^']+)'\s*,\s*(\d+)\s*,\s*(true|false)\s*,\s*'([a-z_]+)'\s*(?:,\s*'([^']+)'\s*)?\)/g)){
      const [,label,max,required,code,lengthLabel=label]=m;
      add(code+'_plain',`${label} must be plain, single-line text without links or email addresses.`);
      add(code+'_length',`${lengthLabel} must be ${required==='true'?'1-':''}${max} characters${required==='true'?'':' or fewer'}.`);
    }
  }
  // Codes given with a constant: the 401, the support limit and the support problems, Edit dose's time; and the sign-in
  // limit's two sentences, which one condition chooses with their codes (checked against the source below).
  add('signed_out',SIGNED_OUT_MESSAGE);add('support_limited',SUPPORT_LIMITED);add('edit_time','Use a time no later than now.');
  add('login_wait_minute','Wait a minute before requesting another code.');add('login_too_many','Too many attempts. Please try again later.');
  for(const [problem,text] of Object.entries(SUPPORT_PROBLEMS))add('support_'+problem,text);
  // i18n-4-2b: the reminders' check (checked against the source below). 104n: the PK refusal is worker.js's own fail call now.
  for(const [code,text] of Object.entries(REMINDER_REFUSALS))add(code,text);
  return pairs;
};
// The measurement API's codes that reach the app (worker.js gives them as metric_<code> with their words); the import's
// own three cannot come from the app's requests (appMetricMutation saves one measurement and never imports).
const METRIC_IMPORT_ONLY=['empty_metrics','invalid_import_batch','duplicate_import_day'];
// The shared checks' codes: their English is their module's copy (test/i18n.test.mjs holds the copies equal to the catalog).
const CHECK_CODES=['invalid_date','time_12','time_24','clock_gap','clock_repeated','plan_fields','plan_medication','plan_rule','plan_dates','plan_time','plan_timezone','plan_dose','plan_count','plan_interval',
  'plan_interval_missing','plan_fold','plan_weekdays','plan_weekday','plan_single_dates','plan_single_date','plan_steps','plan_window','dose_instant','dose_repeat','dose_planned_after_now','dose_repeat_start',
  'price_currency','price_amount','price_currency_missing','height_range','height_feet_range','goal_weight_range','inches_range','feet_whole','weight_start','cycle_count','log_filter','log_date','log_batch',
  'log_month'];
test('The server\'s refusals carry codes whose catalog English is the server\'s, and each code has one sentence',()=>{
  const pairs=serverCodes(),copies={...TIME_TEXT,...PLAN_TEXT,...DOSE_TEXT,...PRICE_TEXT,...LOGS_TEXT,...EN};
  assert.ok(pairs.size>100,String(pairs.size));
  for(const [code,texts] of pairs){
    assert.equal(texts.size,1,code+': one sentence per code');
    if(['future_log','demo_restricted'].includes(code))continue;
    assert.ok(Object.hasOwn(ERROR_KEYS,code),code+' is known to the app');
    assert.equal(errorText({code,message:'Ψ'},english),[...texts][0],code);
  }
  // Round 5 part 2a: the server says the new English of 129a, 131a and 138a, as the catalog does.
  for(const [code,text] of [['planned_fields','Pain and supplies can only be added to a logged dose, not a planned one.'],
    ['pk_incomplete','Enter half-life, time to peak and bioavailability, or leave all three empty.'],['invalid_medication','Invalid medicine.'],
    ['invalid_medication_name','Invalid medicine name.'],['invalid_total_medication','Invalid total medicine.'],['medication_in_use','Medicine is used in history or plans. Edit it instead.'],
    ['medication_linked','Medicine is linked to logged doses.'],['medication_not_found','Medicine not found.'],['route_in_use','Route is used in history or plans. Add a separate medicine for a different route.']])
    assert.deepEqual([...pairs.get(code)],[text],code);
  // 132b: an invalid active flag has its own code and sentence; 128f: the replacement-midnight refusal is gone.
  assert.deepEqual([...pairs.get('invalid_supply_active')],['Choose whether the supply is active or empty.']);
  for(const code of ['replacement_midnight','midnight_missing']){assert.ok(!pairs.has(code),code);assert.ok(!Object.hasOwn(ERROR_KEYS,code),code);}
  // Every code the app knows is the server's or a shared check's, and a shared check's English is its copy's.
  // i18n-4-2b: or the measurement API's (metric_<code>), checked below.
  const metricCodes=[...new Set([...read('../server/daily-metrics.js').matchAll(/\bapiFail\(\s*\d{3}\s*,\s*'([a-z_]+)'/g)].map(m=>m[1]))];
  for(const code of Object.keys(ERROR_KEYS))assert.ok(pairs.has(code)||CHECK_CODES.includes(code)||['CONSENT_REQUIRED','COACH_ACTION_DENIED','COACH_STATE_CHANGED','COACH_CONTEXT_UNAVAILABLE'].includes(code)||code.startsWith('metric_')&&metricCodes.includes(code.slice(7)),code);
  for(const code of CHECK_CODES){const entry=ERROR_KEYS[code],[key]=Array.isArray(entry)?entry:[entry];assert.ok(Object.hasOwn(copies,key),code);}
  assert.ok(read('../server/own-login.js').includes(`? 'Wait a minute before requesting another code.' : 'Too many attempts. Please try again later.',
    exceeded.length === 1 && exceeded[0][0] === 'email-minute' ? 'login_wait_minute' : 'login_too_many');`),'the sign-in limit gives each sentence its code');
  // The shared view's denial keeps the server's sentence (server/view-context.js), which the app's own refusal shares.
  assert.equal(errorText({code:'COACH_ACTION_DENIED',message:'Ψ'},english),'This action is not available while viewing shared data.');
  assert.match(read('../server/view-context.js'),/new HttpError\(403,'This action is not available while viewing shared data\.'\),\{code:'COACH_ACTION_DENIED'\}/);
  // i18n-4-2b (95c): the shared view's "no longer available" has its period, the app's own sentence, and is said by its code.
  assert.match(read('../server/view-context.js'),/new HttpError\(404,'Access is no longer available\.'\),\{code:'COACH_CONTEXT_UNAVAILABLE'\}/);
  assert.equal(errorText({code:'COACH_CONTEXT_UNAVAILABLE',message:'Ψ'},english),'Access is no longer available.');
  // The measurement API's codes: each one the app's requests can meet is known, the server sending the code with spaces
  // (worker.js); the import's own are the only ones left out, so a new code fails here. 104o: the app says each in its own
  // sentence; measurement_identity_changed has its own (115a: a value for that day exists in another time zone).
  assert.match(read('../server/worker.js'),/fail\(error\.status,error\.code\.replaceAll\('_',' '\),'metric_'\+error\.code\)/);
  assert.ok(metricCodes.length>=15,String(metricCodes.length));
  const METRIC_SENTENCES={hrv_type_required:'Choose the HRV type.',hrv_type_conflict:'Use the same HRV type as this source.',invalid_fields:'Some values are not accepted here.',
    invalid_measurement_date:'Choose a valid date.',invalid_metric_unit:'Choose a valid unit.',invalid_metric_value:'Enter a valid value.',
    manual_metric_exists:'You already entered this for that day. Edit it instead.',measurement_day_mismatch:'The time is not on the chosen day.',
    measurement_identity_changed:'You already entered this for that day in another time zone. Edit it instead.',state_changed:'This changed in the meantime. Reload and try again.',method_not_allowed:'Method not allowed.',
    metric_preferences_replaced:'Source choices changed. Reload the view.',record_unavailable:'This entry is no longer available.',
    source_unavailable:'This source is no longer available.',unknown_metric:'This measurement is not supported.'};
  assert.deepEqual(Object.keys(METRIC_SENTENCES).sort(),metricCodes.filter(code=>!METRIC_IMPORT_ONLY.includes(code)).sort());
  for(const code of metricCodes){
    if(METRIC_IMPORT_ONLY.includes(code)){assert.ok(!Object.hasOwn(ERROR_KEYS,'metric_'+code),code);continue;}
    assert.ok(Object.hasOwn(ERROR_KEYS,'metric_'+code),code);assert.equal(errorText({code:'metric_'+code,message:'Ψ'},english),METRIC_SENTENCES[code],code);
  }
  // 104n: the PK refusal is the Worker's plain sentence (read with the fail calls above); engine.js keeps its own English, as
  // the website copies it, and no response says it any more. Push's limit is the server's device count.
  assert.match(read('../server/worker.js'),/catch \{ fail\(400, 'Check the values: [^']+', 'pk_range'\); \}/);
  assert.equal(errorText({code:'pk_range',message:'Ψ'},english),'Check the values: half-life from 0.01 to 876,000 hours, time to peak more than 0 and shorter than about 1.44 times the half-life, and bioavailability more than 0 and at most 1.');
  assert.match(pkMessage,/ > 0 .* 0 < F/);
  assert.equal(errorText({code:'push_devices',message:'Ψ'},english),`Push supports up to ${RUN_LIMITS.devices} devices. Turn it off on another device first.`);
  assert.match(read('../server/reminders-api.js'),/catch\(e\)\{fail\(400,e\.message,e\.code\);\}/);
  // The demo account's refusals: one sentence per demo_code, each the catalog's; the code alone (as the public API and
  // MCP still see it) stays as sent.
  const demos=demoCodes();
  assert.deepEqual([...demos.keys()].sort(),Object.keys(DEMO_KEYS).sort());
  for(const [demo,texts] of demos){
    assert.equal(texts.size,1,demo);assert.equal(errorText({code:'demo_restricted',demo_code:demo,message:'Ψ'},english),[...texts][0],demo);
    assert.equal(errorText({code:'demo_restricted',message:[...texts][0]},english),[...texts][0]);
  }
  for(const file of ['worker.js','coaches.js','delete-data.js','reminders-api.js'])assert.doesNotMatch(read('../server/'+file),/refuseDemo\((?:'[^']*'|DEMO_CONNECTION_MESSAGE)\)/,file);
  // A direct violation: a code whose English differs from the catalog's is found.
  assert.notEqual(errorText({code:'not_found',message:'x'},english),'Not found');
});
test('The server, the API and MCP show no label: their words are the stored ones',()=>{
  // No module the Worker bundles reaches the catalog, not even through the app's own modules.
  const bundled=new Set(),walk=path=>{if(bundled.has(path))return;bundled.add(path);for(const match of read(path).matchAll(/^(?:import|export)[^'"\n]*from\s*['"](\.[^'"]+)['"]/gm))walk(new URL(match[1],new URL(path,'file:///app/test/')).pathname.replace('/app/','../'));};
  walk('../server/worker.js');assert.ok(bundled.size>100&&bundled.has('../public/lib/recap.js'));assert.deepEqual([...bundled].filter(path=>path.includes('i18n')),[]);
  assert.deepEqual(defaultEffects().map(t=>t.name).slice(0,2),['Nausea','Vomiting']);assert.match(shell('','home'),/Logbook/);
  assert.equal(entryInstant(null,{date:'2030-03-14',time:'12:00',timezone:'UTC'},{timezone:'UTC',time_format:'24'}),'2030-03-14T12:00:00.000Z');
  for(const [name,html] of Object.entries(mixedPages(english)))assert.equal(mixedPages()[name],html,name+': English is the default');
  assert.equal(formData({a:['1','2']}).getAll('a').length,2);assert.equal(historyIdentity({entity_kind:'imports',identity_json:JSON.stringify({metrics:[],days:1})},oralFixture()),' for 1 day');
  assert.equal(renderDayLogs(otherSuppliesFixture(),'2030-03-13',{now}),renderDayLogs({...otherSuppliesFixture(),i18n:english},'2030-03-13',{now}));assert.match(logRowText(oralFixture(),{kind:'jab',item:oralFixture().jabs[0]}),/By mouth/);
});
