import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderHome,shell } from '../public/lib/render.js';
import { renderRecapDay } from '../public/lib/recap-ui.js';
import { followedShell,viewAction } from '../public/lib/coach-view.js';
import { overviewBodyStatusView,BODY_STATUS_WORDS,BODY_STATUS_MARKS } from '../public/lib/metric-ui.js';
import { signalContext } from '../public/lib/wellness-signals.js';
import { homeWeightGarmin } from '../public/lib/logs-ui.js';
import { signalsFixture,SIGNALS_NOW,overviewBodyStatusFixture,OVERVIEW_BODY_STATUS_VARIANTS } from '../scripts/signals-fixtures.mjs';

// Body status 3 (142a): one line on Overview with today's Body status and the same reason
// line the day pop-up shows first (137b); the whole line opens today's day pop-up.
const line=html=>html.match(/<button type="button" class="body-status-line"[\s\S]*?<\/button>/)?.[0]??null;
const dayLocal=now=>new Date(now+3600000).toISOString().slice(0,10);
// The day pop-up's first row, opened in the week of that day (what the Overview line does).
const popupFirst=(data,day,now)=>renderRecapDay(data,day,{now,period:'week',anchor:day}).match(/<dt>Body status<\/dt><dd><span class="signal-badge signal-(\w+)"><span aria-hidden="true">([^<]+) <\/span>([^<]+)<\/span> ([^<]+?)(?:<p class="fine">|<\/dd>)/);
const LEVELS={good:'green',watch:'amber',strain:'red'};

test('Overview shows today\'s Body status: level word and symbol as in the key, and the pop-up\'s first reason line (each level)',()=>{
  for(const [state,status] of Object.entries(LEVELS)){
    const {data,now}=overviewBodyStatusFixture(state),html=renderHome(data,{now}),button=line(html),today=dayLocal(now);
    assert.ok(button,state);
    const [,popupStatus,popupMark,popupWord,popupReason]=popupFirst(data,today,now);
    assert.deepEqual([popupStatus,popupMark,popupWord],[status,BODY_STATUS_MARKS[status],BODY_STATUS_WORDS[status]],state+' pop-up');
    assert.equal(button,`<button type="button" class="body-status-line" data-recap-day="${today}" data-recap-cell="overview-body-status" data-overview-body-status aria-haspopup="dialog" aria-label="Body status today: ${popupWord}. ${popupReason} View day details."><span class="body-status-line-label">Body status</span> <span class="signal-badge signal-${status}"><span aria-hidden="true">${popupMark} </span>${popupWord}</span> <span class="body-status-line-reason">${popupReason}</span></button>`,state);
    // Placement: in Overview's "Now" section, right after its heading row with the latest weight.
    assert.match(html,/<section class="levels" aria-labelledby="level-now"><div class="level-heading"><h2 id="level-now">Now<\/h2><div class="home-weight">[\s\S]*?<\/div><\/div><button type="button" class="body-status-line"/,state);
    assert.equal((html.match(/class="body-status-line"/g)??[]).length,1,state+': one line');
  }
  const strain=overviewBodyStatusFixture('strain');
  // Body status 7 (158a): the longest P2 reason, 42 characters (was 86).
  assert.match(line(renderHome(strain.data,{now:strain.now})),/>HRV low, resting HR high, sleep under 7 h\.<\/span><\/button>$/);
});
test('no line without a result today, and no earlier day instead',()=>{
  const {data,now}=overviewBodyStatusFixture('none'),html=renderHome(data,{now}),today=dayLocal(now);
  assert.equal(signalContext(data,{now}).day(today).body_status.level,null,'today has no result');
  assert.equal(signalContext(data,{now}).day('2026-11-14').body_status.level,'good','an earlier day has one');
  assert.equal(line(html),null);assert.doesNotMatch(html,/Body status|body-status/);
  // No wellness values at all; and a wellness history whose loaded rows do not reach D-6.
  assert.equal(line(renderHome({...data,daily_metric_values:[],wellness_values:[]},{now})),null);
  const good=overviewBodyStatusFixture('good'),partial={...good.data,wellness_values:good.data.daily_metric_values.filter(r=>r.local_date>='2026-11-17'),daily_metric_values:[],wellness_cursor:'more'};
  assert.equal(overviewBodyStatusView(partial,{now:good.now}).html,'','an incomplete 7-day window gives no line');
  assert.ok(overviewBodyStatusView({...partial,wellness_cursor:null},{now:good.now}).html,'negative control: the same rows as the whole history give a line');
});
test('the whole line opens today\'s day pop-up in today\'s week, whatever week Recap shows',()=>{
  const {data,now}=overviewBodyStatusFixture('watch'),today=dayLocal(now),button=line(renderHome(data,{now}));
  assert.match(button,new RegExp(`^<button type="button" class="body-status-line" data-recap-day="${today}" data-recap-cell="overview-body-status" data-overview-body-status aria-haspopup="dialog"`));
  const dialog=renderRecapDay(data,today,{now,period:'week',anchor:today});assert.match(dialog,/<dialog id="recap-day-dialog"/);assert.match(dialog,/<dt>Body status<\/dt>/);
  // Negative control: opening it with an earlier Recap week would fail, so app.js uses the line's day.
  assert.throws(()=>renderRecapDay(data,today,{now,period:'week',anchor:'2026-10-20'}),RangeError);
  const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  assert.ok(app.includes("const overview=button.hasAttribute('data-overview-body-status');"));
  assert.ok(app.includes("const period=overview?'week':recapPeriod,anchor=overview?button.dataset.recapDay:recapAnchor,clock=Date.now();"));
  assert.ok(app.includes('recapUI.openRecapDay({data,day:button.dataset.recapDay,period,anchor,'));
  assert.ok(app.includes('function ensureRecapMeasurements(period=recapPeriod,anchor=recapAnchor,clock=Date.now()){'),'Recap keeps its own period');
});
test('116c: a Body status from Garmin values gives Overview its one "Includes data from Garmin" line, never a second',()=>{
  const {data,now}=overviewBodyStatusFixture('garmin'),title='<header class="page-heading overview-heading"><div class="heading-title"><h1>Overview</h1><p class="source-attribution">Includes data from Garmin</p></div>';
  assert.ok(overviewBodyStatusView(data,{now}).garmin);
  const html=renderHome(data,{now});assert.ok(html.startsWith(title));assert.equal((html.match(/class="source-attribution"/g)??[]).length,1);assert.ok(line(html));
  // A Garmin weight as well: still one line.
  const both={...data,weights:[],daily_metric_values:[...data.daily_metric_values,{id:'g-weight',source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric:'weight',local_date:'2026-11-19',timezone:'Europe/Copenhagen',observed_at:null,value:81.5,unit:'kg',hrv_type:null}]};
  assert.ok(homeWeightGarmin(both,{now}),'the latest weight is a Garmin value too');assert.equal((renderHome(both,{now}).match(/class="source-attribution"/g)??[]).length,1);
  // Garmin on, but today's Body status from another source: no Garmin line.
  const other=overviewBodyStatusFixture('watch');other.data.garmin_enabled=true;
  const plain=renderHome(other.data,{now:other.now});assert.ok(line(plain));assert.equal(overviewBodyStatusView(other.data,{now:other.now}).garmin,false);assert.match(plain,/source-attribution/);
  // Garmin values but no result today: neither a Body status line nor a Garmin line from it.
  const none=overviewBodyStatusFixture('none');none.data.garmin_enabled=true;for(const row of none.data.daily_metric_values)Object.assign(row,{source_id:'garmin',source_kind:'provider',source_label:'Garmin'});
  assert.doesNotMatch(renderHome(none.data,{now:none.now}),/source-attribution|body-status-line/);
});
test('coach view follows the existing signal visibility: the same line, read-only, and it may open the pop-up',()=>{
  const owner=signalsFixture('recap-week'),coach=signalsFixture('coach');
  const ownerLine=line(renderHome(owner,{now:SIGNALS_NOW}));assert.ok(ownerLine);
  for(const role of ['watch','planning']){
    const data={...coach,view_context:{...coach.view_context,role}},page=followedShell(shell(renderHome(data,{now:SIGNALS_NOW}),'home'),data.view_context,[]);
    assert.equal(line(page),ownerLine,role+': the same line as the owner sees, nothing more');
  }
  const fake=attributes=>({hasAttribute:name=>attributes.includes(name),dataset:{}});
  assert.ok(viewAction(fake(['data-recap-day','data-recap-cell','data-overview-body-status'])),'allowed in coach view through data-recap-day');
  assert.equal(line(renderHome({...coach,daily_metric_values:[]},{now:SIGNALS_NOW})),null,'no wellness values, no line');
});
test('narrow widths: the level word never breaks (nowrap badge); the reason wraps only between words',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  const block=css.slice(css.indexOf('/* Wellness signals:'),css.indexOf('/* End wellness signals */'));
  assert.match(block,/\.signal-chip,\.signal-badge\{[^}]*white-space:nowrap/);
  assert.match(block,/\.body-status-line\{display:block;width:100%;[^}]*overflow-wrap:normal;word-break:normal;hyphens:manual\}/);
  assert.doesNotMatch(block,/\.body-status-line[^{]*\{[^}]*(?:overflow-wrap:anywhere|word-break:break-all|white-space:nowrap)/);
  // No Overview container on the way sets anywhere-wrapping that the line could inherit.
  for(const selector of ['body','main','.main-body','.home-summary','.home-levels','.levels'])assert.ok(!new RegExp(`(?:^|[}\\n])${selector.replace('.','\\.')}\\{[^}]*overflow-wrap:anywhere`).test(css),selector);
  // Every reason word is short: the longest fits many times across a 320 px phone line.
  for(const state of Object.keys(LEVELS)){const {data,now}=overviewBodyStatusFixture(state),reason=line(renderHome(data,{now})).match(/body-status-line-reason">([^<]+)</)[1];
    assert.ok(Math.max(...reason.split(/\s+/).map(w=>w.length))<=9,state);assert.doesNotMatch(reason,/&shy;|­|​/);}
  // Previews: each state at 390 and 1440, the longest reason (Strain) also at 360 and 364, light and dark.
  // Body status 5 adds Pending at all four widths; Body status 6 a building-only day at 390;
  // Body status 7 the first P1 item (the longest Overview reason) at 360, 390 and 1440.
  assert.equal(OVERVIEW_BODY_STATUS_VARIANTS.length,40);
  for(const {name,state,width,theme} of OVERVIEW_BODY_STATUS_VARIANTS){
    assert.ok((state==='pending-only'?[390]:state==='first-item'?[360,390,1440]:['strain','pending'].includes(state)?[360,364,390,1440]:[390,1440]).includes(width)&&['light','dark'].includes(theme),name);
    const html=readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
    assert.ok(html.includes(`--preview-width:${width}px`)&&html.includes(`data-theme="${theme}"`),name);assert.doesNotMatch(html,/<script\b|undefined|NaN/,name);
    if(state==='none'){assert.doesNotMatch(html,/body-status-line|Body status/,name);continue;}
    assert.match(html,/class="body-status-line"/,name);assert.match(html,/\.body-status-line\{[^}]*overflow-wrap:normal/,name);
    assert.equal((html.match(/class="source-attribution"/g)??[]).length,1,name);
  }
});
