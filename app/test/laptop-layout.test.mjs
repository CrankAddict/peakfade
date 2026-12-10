import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {shell, renderHome, renderJabs} from '../public/lib/render.js';
import {renderAllLogs, logFilters} from '../public/lib/logs-ui.js';
import {renderPlan} from '../public/lib/planner-ui.js';
import {plannerFixture, withLogs, calendarLogsFixture, FIXTURE_NOW as now} from '../scripts/fixtures.mjs';

const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const css=read('../public/styles.css');
// Bounded source cascade, not browser layout. Evaluate width/theme conditions
// and exact selectors; callers supply matching selectors in specificity order.
export function activeRules(source,width,theme='light') {
  const rules=[];
  const visit=text=>{
    text=text.replace(/\/\*[\s\S]*?\*\//g,'');
    let start=0;
    while(start<text.length){
      const open=text.indexOf('{',start);if(open<0)break;
      let end=open+1,depth=1;
      while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}
      assert.equal(depth,0,'Balanced CSS');
      const selector=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(selector.startsWith('@')){
        const min=selector.match(/min-width:\s*(\d+)px/),max=selector.match(/max-width:\s*(\d+)px/);
        if((!min||width>=Number(min[1]))&&(!max||width<=Number(max[1]))&&(!selector.includes('prefers-color-scheme:dark')||theme==='dark'))visit(body);
      } else rules.push({selectors:selector.split(',').map(s=>s.trim()),declarations:Object.fromEntries(body.split(';').filter(s=>s.includes(':')).map(s=>{const i=s.indexOf(':');return [s.slice(0,i).trim(),s.slice(i+1).trim()];}))});
    }
  };
  visit(source);return rules;
}
const style=(rules,...selectors)=>Object.assign({},...selectors.flatMap(selector=>rules.filter(r=>r.selectors.includes(selector)).map(r=>r.declarations)));

test('check-in rows stay compact across phone and laptop without a day field',()=>{
  for(const width of [360,364,390,760,761,900,1000,1280])for(const theme of ['light','dark']){
    const rules=activeRules(css,width,theme);
    assert.equal(style(rules,'.checkin-controls')['max-width'],'410px');
    assert.equal(style(rules,'.checkin-panel .daily-rating')['grid-template-columns'],'74px minmax(0,1fr)');
    assert.equal(style(rules,'.daily-rating .feeling-choices button')['min-width'],'0');
  }
  for(const name of ['wellness-owner-1440-light','wellness-owner-390-light','wellness-owner-390-dark']){
    const html=read('../../preview/'+name+'.html');
    assert.doesNotMatch(html,/name="feeling_date"/);assert.match(html,/How do you feel right now\?/);
    assert.equal((html.match(/<div class="daily-rating" data-rating-kind=/g)||[]).length,4);
    // Round 5 part 2a (134e): the Energy row has no "Do you feel powerful?" hint any more.
    assert.equal((html.match(/powerful|readiness-panel-hint/g)||[]).length,0);
    assert.match(html,/Log an earlier check-in/);
  }
});

function laptopContract(source,width,theme) {
  const r=activeRules(source,width,theme);
  assert.equal(style(r,'.app-shell').display,'flex','No sidebar grid');assert.equal(style(r,'.app-shell')['flex-direction'],'column');
  assert.equal(style(r,'.sidebar')['border-right'],'0');
  assert.equal(style(r,'.header-inner').display,'flex');
  assert.equal(style(r,'.header-inner')['max-width'],style(r,'main')['max-width']);
  assert.equal(style(r,'.sidebar nav')['flex-direction'],'row');
  assert.equal(style(r,'.sidebar nav a')['min-height'],'44px');
  assert.equal(style(r,'.log-navigation')['font-size'],'15px');
  assert.equal(style(r,'.log-navigation')['flex-wrap'],'nowrap');
  assert.equal(style(r,'.log-navigation a')['min-height'],'44px');
  // 430a: below 1000 px the summary is a flex column only so `order` keeps the phone order.
  assert.equal(style(r,'.home-summary').display,width>=1000?'grid':'flex');
  for(const column of ['.home-levels','.home-side'])assert.equal(style(r,column,`.home-summary ${column}`).display,width>=1000?'block':'contents',column);
  // 501a: below 1000 px All entries is a grid too, so search and Show in the list share the first row.
  assert.equal(style(r,'.all-logs-layout').display,'grid');
  if(width<1000){assert.equal(style(r,'.all-logs-layout')['grid-template-areas'],'"search filter" "calendar calendar" "list list"');assert.equal(style(r,'.all-logs-layout>.logs-list').display,'block');}
  if(width>=1000){
    assert.equal(style(r,'.home-summary')['grid-template-columns'],'minmax(0,1fr) minmax(0,1fr)');
    assert.equal(style(r,'.home-summary .levels-grid')['grid-template-columns'],'minmax(0,1fr)');
    assert.equal(style(r,'.home-summary .phase-list')['grid-template-columns'],'minmax(0,1fr)');
    // entries-toolbar-1 (Daniel 59830): search and Show in the list share the first row; the list spans both columns.
    assert.equal(style(r,'.all-logs-layout')['grid-template-areas'],'"search filter calendar" "list list calendar"');
    assert.equal(style(r,'.all-logs-layout')['grid-template-columns'],'minmax(0,1fr) auto 360px');
    assert.equal(style(r,'.all-logs-layout>.logs-calendar').position,'sticky');
    assert.equal(style(r,'.all-logs-layout>.logs-calendar').top,'24px');
    assert.equal(style(r,'.month-day','.logs-calendar .month-day')['min-height'],'52px');
  } else {
    assert.equal(style(r,'.all-logs-layout>.logs-calendar').position,undefined);
    assert.equal(style(r,'.month-day','.logs-calendar .month-day')['min-height'],'74px');
  }
  // The shared calendar rule stays intact; round 2 adds scoped Plan overrides.
  assert.equal(style(r,'.month-day')['min-height'],'74px');
}

test('L1-L4 source contracts at both breakpoints, laptop sizes and light/dark',()=>{
  for(const theme of ['light','dark'])for(const width of [761,900,999,1000,1200,1280,1440])laptopContract(css,width,theme);
  assert.throws(()=>laptopContract(css+'@media(min-width:761px){.app-shell{display:grid}}',1280,'light'),/No sidebar grid/);
  assert.throws(()=>laptopContract(css+'@media(min-width:1000px){.all-logs-layout>.logs-calendar{position:static}}',1280,'dark'));
  // Nearby valid cases: a change confined to phone does not alter laptop,
  // and sticky must not apply even one pixel below the two-column breakpoint.
  laptopContract(css+'@media(max-width:760px){.app-shell{display:block}}',1280,'light');
  laptopContract(css,999,'dark');
});

test('L0 phone header, Logs row, Overview spacing/weight and dropdown stay accepted',()=>{
  for(const theme of ['light','dark'])for(const width of [360,390,760]){
    const r=activeRules(css,width,theme);
    assert.equal(style(r,'.app-shell').display,'block');
    assert.equal(style(r,'.sidebar').padding,'18px 20px 0');
    assert.equal(style(r,'.sidebar').gap,'16px');
    assert.equal(style(r,'.header-inner').display,'contents');
    assert.equal(style(r,'.sidebar nav')['flex-direction'],'row');
    assert.equal(style(r,'.sidebar nav').gap,'24px');
    assert.equal(style(r,'.sidebar nav a')['font-size'],'14px');
    assert.equal(style(r,'.log-navigation')['font-size'],'14px');
    assert.equal(style(r,'.log-navigation').gap,'8px');
    assert.equal(style(r,'.scroll-row')['grid-template-columns'],'12px minmax(0,1fr) 12px');
    assert.equal(style(r,'.levels-grid','.levels .levels-grid')['margin-top'],'4px');
    assert.equal(style(r,'.weight-now')['font-size'],'22px');
    assert.equal(style(r,'.weight-now','.home-summary .weight-now').margin,'0');
    for(const selector of ['.home-levels','.home-side','.logs-list'])assert.equal(style(r,selector).display,'contents');
    // 501a: on phones All entries is a two-column grid: search and Show in the list, then the calendar, then the list.
    assert.equal(style(r,'.all-logs-layout').display,'grid');
    assert.equal(style(r,'.all-logs-layout')['grid-template-areas'],'"search filter" "calendar calendar" "list list"');
    assert.equal(style(r,'.all-logs-layout>.logs-list').display,'block');
    // 430a: the phone summary is one flex column. 434a: its `order` gives Now, phases, check-in, Last 7 days.
    assert.deepEqual([style(r,'.home-summary').display,style(r,'.home-summary')['flex-direction']],['flex','column']);
    assert.deepEqual(['.levels','.phase-list','.checkin-panel','.last-days'].map(s=>style(r,`.home-summary ${s}`).order),['1','2','3','4']);
    assert.equal(style(r,'.log-filter').margin,'0 0 16px');
    assert.equal(style(r,'.log-filter select').width,'auto');
  }
  assert.equal(logFilters('all'),'<label class="log-filter">Show in the list<select name="log_filter"><option value="all" selected>Everything</option><option value="jab">Doses</option><option value="weight">Weight</option><option value="effect">Side effects</option><option value="checkin">Check-ins</option><option value="feeling">Mood</option><option value="hunger">Hunger</option><option value="cravings">Cravings</option><option value="readiness">Energy</option></select></label>');
});

test('L1 uses one header/nav with current page, link order and focus styling',()=>{
  for(const tab of ['home','all-entries','jabs','plan','settings','sources']){
    const html=shell('<h1>Test</h1>',tab),nav=html.match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/)[1];
    assert.equal((html.match(/class="header-inner"/g)||[]).length,1);
    assert.deepEqual([...nav.matchAll(/>([^<]+)<\/a>/g)].map(m=>m[1]),['Overview','Logbook','Plan','Settings']);
    assert.equal((nav.match(/aria-current="page"/g)||[]).length,1);
    assert.doesNotMatch(html,/<aside/);
  }
  assert.match(css,/a:focus-visible[^{}]*\{outline:2px solid var\(--accent\);outline-offset:3px/);
  assert.match(css,/\.sidebar nav a\[aria-current\]\{color:var\(--accent\);text-decoration:underline/);
});

test('L3 one shared Overview retains reading order and naturally growing two-medication columns',()=>{
  for(const two of [false,true]){
    const html=renderHome(withLogs(plannerFixture(two)),{now});
    const order=['class="home-summary"','class="home-levels"','id="level-now"','class="next-plans"','class="feeling-panel checkin-panel"','class="phase-list"','class="panel graph-panel"'].map(s=>html.indexOf(s));
    assert.ok(order.every((at,i)=>at>=0&&(!i||at>order[i-1])));
    assert.equal((html.match(/class="level-card"/g)||[]).length,two?2:1);
    assert.equal((html.match(/class="phase-row"/g)||[]).length,two?2:1);
    // 430a: the summary closes with Last 7 days in the right column (.home-side).
    assert.match(html,/<\/section><\/div><\/div>\s*<section class="panel graph-panel">/);
  }
  // Decorative marks, the responsive SVG and the stretched Weight chart do not constrain Overview.
  // Summary clipping hides only the separator before a wrapped line; intrinsic minimum width protects the text.
  assert.match(css,/\.jab-summary-details\{[^}]*min-width:min-content;overflow:hidden;/);
  const additions=css.slice(css.indexOf('/* Layout wrappers'),css.indexOf('/* Recap:')).replace(/\.page-weight \.weight-chart\{[^}]*\}/g,'').replace(/\.(?:calendar-entry|disclosure-toggle::after|log-mark|calendar-log-key \.log-mark)\{[^}]*\}/g,'').replace('.checkin-plot>svg{display:block;width:100%;height:auto}','').replace(/\.jab-summary-details\{[^}]*\}/g,rule=>rule.replace('overflow:hidden;',''));
  // 34a: the Settings menu's break after its third tab moves only the second three, keeping the reading order (test/settings-fixes-1.test.mjs).
  const overviewAdditions=additions.replace('.checkin-panel[data-checkin-layout="wide"] .latest-checkin{order:-1}','').replace(/\n  \.settings-navigation\.log-navigation\{[^\n]*\n/,'\n');
  assert.doesNotMatch(overviewAdditions,/[;{]\s*(?:height|max-height|overflow|order|grid-auto-flow)\s*:/);
});

test('L3 reports the larger-type Overview box budget and preserves natural vertical growth',t=>{
  // Explicit line allowances, not measured glyph wrapping: last jab 2,
  // threshold 3, next jab 2; Now 1, Watch 4 across two paragraphs, Tip 2,
  // Your logs 1 and Day 0 note 1. All phases is collapsed, default 15 px root.
  const budget=(source,width)=>{
    const r=activeRules(source,width),s=(...q)=>style(r,...q),n=v=>parseFloat(v);
    const main=s('main'),header=s('.header-inner'),root=s(':root');
    const font=n(root['font-size']),line=font*n(root['line-height']);
    const button=n(s('button')['min-height']);
    const padding=header.padding.split(' ').map(n),mainPadding=main.padding.split(' ').map(n);
    const content=Math.min(width,n(main['max-width']))-2*mainPadding[1];
    const column=(content-n(s('.home-summary').gap))/2;
    assert.ok(column>=552,'Budget assumes at least 552 px per column');
    const headerHeight=button+padding[0]*2+1;
    const pageHeading=Math.max(button,n(s('h1')['font-size'])*n(s('h1')['line-height']));
    const summaryTop=headerHeight+mainPadding[0]+pageHeading+n(s('.page-heading')['margin-bottom']);
    const small=n(s('.phase-row>p')['font-size'])*n(root['line-height']),fine=n(s('.fine')['font-size'])*n(s('.fine')['line-height']);
    const amount=s('.amount','.home-summary .amount');
    // Add margins without collapsing them, a conservative vertical allowance.
    const context=s('.home-weight .weight-context'),weight=s('.weight-now');
    assert.equal(s('.home-summary .home-weight').display,'block');
    const heading=button+n(weight['font-size'])*n(weight['line-height'])+n(context.margin)+n(context['font-size'])*n(context['line-height']);
    const level=1+12+heading+8+16*1.5+2*6+n(amount['font-size'])*n(amount['line-height'])+2*8+line+12+2*small+16;
    const threshold=3*small+2*8;
    const feelings=1+12+Math.max(button,16*1.35)+16;
    const next=1+8+2*small+2*8+8;
    const left=level+threshold+feelings+next;
    const pMargin=2*n(s('.phase-row>p','.home-summary .phase-row>p').margin);
    const phaseHeading=n(s('h2','.phase-row h2')['font-size'])*1.35,progress=14*1.5+6+4+12;
    const body=n(s('.phase-texts')['font-size'])*n(root['line-height']);
    const textGrid=body+4*body+2*8+2*body+8+2*16+2*18;
    const disclosure=1+2*8+30;
    const right=1+12+phaseHeading+small+pMargin+progress+small+pMargin+textGrid+disclosure+small+pMargin+fine+pMargin+fine+16;
    const graph=s('.panel','.home-summary+.graph-panel');
    const graphHeading=Math.max(20*1.35+n(s('.panel h2')['margin-bottom']),n(s('.range-buttons button')['min-height']));
    const graphTop=summaryTop+Math.max(left,right);
    const controlsBottom=graphTop+1+n(graph['padding-top'])+graphHeading;
    return {width,content,column,headerHeight,summaryTop,left,right,graphTop,controlsBottom,spare:720-controlsBottom};
  };
  for(const width of [1200,1280]){
    const result=budget(css,width);assert.ok(Number.isFinite(result.controlsBottom));assert.ok(result.graphTop>=result.summaryTop+result.left);t.diagnostic(JSON.stringify({...result,viewportHeight:720,requiresScroll:result.controlsBottom>720}));
  }
  const tooTall=css.replace('padding:12px 32px','padding:100px 32px');
  assert.ok(budget(tooTall,1280).controlsBottom>budget(css,1280).controlsBottom,'Budget responds to excess top-bar padding');
});

test('L4 shared All entries preserves mobile order, selection and list/calendar behavior',()=>{
  const data=calendarLogsFixture(),html=renderAllLogs(data,{now,filter:'weight',date:'2030-03-10'});
  const order=['Show in the list','class="panel logs-calendar"','class="logs-list"','class="log-day"'].map(s=>html.indexOf(s));
  assert.ok(order.every((at,i)=>at>=0&&(!i||at>order[i-1])));
  assert.match(html,/data-logs-day="2030-03-10"[^>]*aria-pressed="true"/);
  assert.match(html,/No matching entries on 10 Mar\. Showing 7 Mar\./);
  assert.match(html,/data-logs-newest/);
  assert.equal((html.match(/data-logs-day=/g)||[]).length,42);
  const plan=renderPlan(data,{now,month:'2030-03'});
  assert.doesNotMatch(plan,/all-logs-layout|logs-calendar|logs-list/);
});

test('Offline bar has only its own content height above the app, including at 130% text',()=>{
  const index=read('../public/index.html');
  function checkHost(markup){
    assert.match(markup,/<div id="connection-state" hidden><\/div><div id="app">/);
  }
  checkHost(index);
  assert.throws(()=>checkHost(index.replace('id="connection-state"','id="connection-state" class="app-shell"')));
  for(const [width,scale] of [[360,1.3],[390,1],[390,1.3],[768,1],[1440,1],[1440,1.3]])for(const theme of ['light','dark']){
    const rules=activeRules(css,width/scale,theme),bar=style(rules,'#connection-state');
    assert.equal(bar.display,'flex');assert.equal(bar['flex-wrap'],'wrap');
    for(const prop of ['position','height','min-height','max-height','margin','flex','grid-template-columns'])assert.equal(bar[prop],undefined);
    assert.equal(bar['border-bottom'],'1px solid var(--border)');assert.equal(bar.background,'var(--hover)');assert.equal(bar.color,'var(--text)');
    assert.equal(style(rules,'#connection-state[hidden]').display,'none');
    const button=style(rules,'button','#connection-state button'),root=style(rules,':root');
    assert.equal(button.width,'auto');assert.equal(style(rules,'p','#connection-state p').margin,'0');
    assert.equal(bar.padding,'.25rem 1rem');assert.equal(button.padding,'.2rem .75rem');
    const rem=parseFloat(root['font-size']),line=rem*parseFloat(root['line-height']);
    const row=Math.max(line,parseFloat(button['min-height']),line+0.4*rem+2);
    const height=(row+0.5*rem+1)*scale;
    assert.ok(height>=44&&height<70,`${height} px at ${width}, scale ${scale}`);
    for(const page of ['overview','settings']){
      const name=`offline-bar-${page}-${scale===1?'':'text130-'}${width}-${theme}`;
      const html=read('../../preview/'+name+'.html'),body=html.slice(html.indexOf('<body>'));
      assert.ok(html.includes(`data-theme="${theme}"`));assert.ok(body.includes(`--preview-width:${Number((width/scale).toFixed(2))}px${scale===1?'':';zoom:1.3'}"`));
      assert.match(body,/<div id="connection-state"><p role="status">Offline<\/p><button type="button" data-session-reload>Reload<\/button><\/div><div id="app"><div class="app-shell">/);
      assert.match(body,page==='settings'?/<h1>Settings<\/h1>/:/<h1>Overview<\/h1>/);assert.match(body,/<button disabled/);
      if(page==='settings')assert.match(body,/Intervals\.icu/);
    }
  }
});

test('L previews use frame-responsive CSS and static one/two-medication states',()=>{
  const files=readdirSync(new URL(previewName('../../preview/'),import.meta.url)).filter(f=>f.endsWith('.html'));
  assert.equal(files.length,2430);
  for(const file of files){
    const html=read('../../preview/'+file);
    assert.equal((html.match(/<h1\b/g)||[]).length,1,file);
    assert.doesNotMatch(html,/<script|<form\b|<link\b|\ssrc=|\son\w+=|@import|url\(/i,file);
    assert.match(html,/container-type:inline-size;container-name:preview/);
    assert.match(html,/@container preview \(min-width:761px\)/);
    assert.match(html,/@container preview \(max-width:760px\)\{\.levels \.levels-grid\{margin-top:4px\}/);
    assert.doesNotMatch(html,/@media\((?:min|max)-width|position:sticky/);
    const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,file);
  }
  for(const [file,title]of [['home-desktop','Overview'],['home-two-desktop','Overview'],['all-logs-desktop','All entries'],['plan-desktop','Plan'],['settings-desktop','Settings']]){
    const html=read('../../preview/'+file+'.html');assert.match(html,/--preview-width:1280px/);assert.ok(html.includes(`<h1>${title}</h1>`));
  }
  assert.equal((read('../../preview/home-desktop.html').match(/class="level-card"/g)||[]).length,1);
  assert.equal((read('../../preview/home-two-desktop.html').match(/class="level-card"/g)||[]).length,2);
});
test('Coach: short laptop pages keep the footer at the bottom of the window; phone unchanged',()=>{
  for(const theme of ['light','dark'])for(const width of [360,390,760]){
    const r=activeRules(css,width,theme);
    assert.equal(style(r,'.app-shell').display,'block');assert.equal(style(r,'.app-shell')['min-height'],'100vh');
    assert.equal(style(r,'.app-shell>main').flex,undefined);assert.equal(style(r,'.main-body').flex,undefined);
  }
  for(const theme of ['light','dark'])for(const width of [761,1280,1440]){
    const r=activeRules(css,width,theme);
    assert.equal(style(r,'.app-shell')['min-height'],'100dvh');
    assert.deepEqual([style(r,'.app-shell>main').flex,style(r,'.app-shell>main').width,style(r,'.app-shell>main')['flex-direction']],['1 0 auto','100%','column']);
    assert.equal(style(r,'.main-body').flex,'1 0 auto');
  }
  assert.match(shell('<h1>Page</h1>','jabs'),/<main><div class="main-body">[\s\S]*<\/div><footer/);
});
test('Coach plus polish: All entries dates follow the subject with a small gap on laptops only',()=>{
  const q='.logs-list .log-entry>.log-entry-title+.fine';
  for(const theme of ['light','dark']){
    for(const width of [360,390,760]){const r=activeRules(css,width,theme);assert.equal(style(r,'.logs-list .log-entry').display,undefined);assert.equal(style(r,q)['grid-column'],undefined);}
    for(const width of [761,1280,1440]){const r=activeRules(css,width,theme);
      assert.deepEqual([style(r,'.logs-list .log-entry').display,style(r,'.logs-list .log-entry')['column-gap']],['flex','8px']);
      assert.deepEqual([style(r,q).flex,style(r,q)['text-align'],style(r,q)['white-space']],['0 1 auto','left','normal']);
      assert.equal(style(r,'.logs-list .log-entry>.notes')['flex-basis'],'100%');}
  }
});
test('Coach: empty Doses and the last plan row draw no second line, phone and laptop',()=>{
  for(const theme of ['light','dark'])for(const width of [360,390,760,761,1280,1440]){const r=activeRules(css,width,theme);
    assert.deepEqual([style(r,'.panel>.empty:first-child')['border-top'],style(r,'.panel>.empty:first-child')['padding-top']],['0','0']);
    assert.equal(style(r,'.occurrence-row:last-child')['border-bottom'],'0');
    assert.equal(style(r,'.empty')['border-top'],'1px solid var(--border)');assert.equal(style(r,'.occurrence-row')['border-bottom'],'1px solid var(--border)');}
  assert.match(renderJabs({...plannerFixture(),jabs:[]}),/<section class="panel[^"]*"[^>]*><h2>Dose entries<\/h2><div class="empty">/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
