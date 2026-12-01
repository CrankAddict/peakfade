import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootApp, respond, meta, A, settle } from './load-harness.mjs';
import { renderSettings, settingsView, settingsPage, shell, settingsSources, installSettings, SETTINGS_TABS, settingsRoute, settingsHref, settingsNavigation, showSettingsTab } from '../public/lib/render.js';
import { renderMedicinesAndLists } from '../public/lib/settings-ui.js';
import { logNavigation, scrollRow, profileSettings, exportSettings } from '../public/lib/logs-ui.js';
import { renderReminders } from '../public/lib/reminders-ui.js';
import { renderGarminSettings, callbackMessage } from '../public/lib/garmin-ui.js';
import { renderMetricSettings } from '../public/lib/metric-ui.js';
import { renderKeySettings, CONNECT_GUIDE_ROUTE } from '../public/lib/api-keys-ui.js';
import { renderCoachSettings } from '../public/lib/coach-ui.js';
import { renderAccountEmail } from '../public/lib/account-email-ui.js';
import { renderTextSettings } from '../public/lib/planner-ui.js';
import { reportSettings } from '../public/lib/report-ui.js';
import { followedShell } from '../public/lib/coach-view.js';
import { settingsLayoutFixture, SETTINGS_LAYOUT_NOW as now } from '../scripts/settings-layout-fixtures.mjs';
import { modeFixture } from '../scripts/coach-mode-fixtures.mjs';

// Settings tabs (Daniel, Telegram 57277/57278/57282; 19a adds Report): six tabs with
// their own addresses, the Logbook menu's look, and every older Settings link landing
// on the tab and section that now hold its content.
const APP=new URL('../public/app.js',import.meta.url);
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const TABS=['general','reminders','medicines','connections','report','account'];
const shownTabs=html=>[...html.matchAll(/data-settings-tab="([a-z]+)"( hidden)?>/g)].filter(m=>!m[2]).map(m=>m[1]);
// One tab's contents: up to the next tab, or to the end of the page wrapper (in the shell) or of the markup.
const panel=(html,tab)=>{
  const start=html.indexOf(`<div class="settings-tab" id="settings-tab-${tab}"`);if(start<0)return '';
  const open=html.indexOf('>',start)+1,next=html.indexOf('<div class="settings-tab" ',open),wrapper=html.indexOf('</div></div></div><footer>',open);
  return html.slice(open,next>=0?next-'</div>'.length:wrapper>=0?wrapper:html.length-'</div>'.length);
};
const headings=html=>[...html.matchAll(/<h2(?: [^>]*)?>([^<]+)<\/h2>/g)].map(m=>m[1]);
const menuCurrent=html=>{const at=html.indexOf('data-settings-nav');if(at<0)return [];return [...html.slice(at,html.indexOf('</nav>',at)).matchAll(/<a href="([^"]+)" aria-current="page">/g)].map(m=>m[1]);};
const menuTabs=html=>{const at=html.indexOf('data-settings-nav');if(at<0)return [];return [...html.slice(at,html.indexOf('</nav>',at)).matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(m=>[m[1],m[2]]);};

test('Each tab holds exactly its sections, in the listed order, with each section unchanged from its own renderer',()=>{
  const data=settingsLayoutFixture('tabs'),extra=renderTextSettings(data),html=renderSettings(data,{now,extra});
  const expected={general:['Time &amp; display','Profile','Install Peakfade'],reminders:['Reminders and notifications'],medicines:['Medicines and lists','Phase texts'],
    connections:['Garmin','Measurements and sources','Keys and AI connections','Coaching'],report:['Report for your doctor or coach'],account:['Account','Your data','Support']};
  for(const tab of TABS)assert.deepEqual(headings(panel(html,tab)),expected[tab],tab);
  // Contents unchanged: every panel is the same renderers' output, placed whole and nothing added.
  assert.ok(panel(html,'general').startsWith('<section class="panel settings-display"><h2>Time &amp; display</h2><form data-form="settings">'));
  assert.ok(panel(html,'general').endsWith('<button class="primary">Save display settings</button></form></section>'+profileSettings(data,now)+installSettings('hint')));
  assert.equal(panel(html,'reminders'),renderReminders(data,{now}));
  assert.equal(panel(html,'medicines'),renderMedicinesAndLists(data,{sitesOpen:false,effectsOpen:false,renamingEffect:null,sources:settingsSources(),extra}));
  assert.equal(panel(html,'connections'),renderGarminSettings(data,{now,ui:data.garmin_ui})+renderMetricSettings(data,{now})+renderKeySettings(data.api_keys,data.settings,{now,garmin:true})+renderCoachSettings(data.coaching,data.settings,{now,apiEnabled:true}));
  assert.equal(panel(html,'report'),reportSettings());
  assert.equal(panel(html,'account'),renderAccountEmail(data,{now})+exportSettings(data.consent,{garmin:false})+'<section class="panel settings-support"><h2>Support</h2><p>Send questions and ideas through our <a href="#support">Support page</a>.</p></section>');
  // Every former Settings section is on exactly one tab; ids stay unique on the page.
  const all=headings(html);assert.deepEqual([...all].sort(),Object.values(expected).flat().sort());assert.equal(new Set(all).size,all.length);
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
  // One tab open at a time: General by default, any named tab, General for an unknown one.
  assert.deepEqual(shownTabs(html),['general']);
  for(const tab of TABS)assert.deepEqual(shownTabs(renderSettings(data,{now,tab})),[tab]);
  assert.deepEqual(shownTabs(renderSettings(data,{now,tab:'nope'})),['general']);
});

test('Without the API switch or Garmin, Connections keeps Coaching; without own login, Account keeps Your data and Support',()=>{
  const data=settingsLayoutFixture('owner');Object.assign(data,{api_enabled:false,auth_mode:'access'});
  const view=settingsView(data,{now});
  assert.deepEqual(view.tabs.map(([id])=>id),TABS);
  assert.deepEqual(headings(panel(view.html,'connections')),['Coaching']);
  assert.deepEqual(headings(panel(view.html,'report')),['Report for your doctor or coach']);assert.deepEqual(headings(panel(view.html,'account')),['Your data','Support']);
});

test('Every Settings link maps to its tab: the six tab addresses, older section links, Garmin returns and anything else',()=>{
  const table={'#settings':'general','#settings/general':'general','#settings/reminders':'reminders','#settings/medicines':'medicines','#settings/connections':'connections','#settings/report':null,'#settings/account':'account',
    '#settings/sites':'medicines','#settings/effects':'medicines','#settings/connect':'connections','#settings/coaching':'connections','#settings/api-keys':'connections','#settings/measurements':'connections',
    '#settings/garmin':'connections','#settings/garmin-error':'connections','#settings/garmin-linked':'connections',
    '#settings/intervals':'connections','#settings/intervals-error':'connections','#settings/intervals-scope':'connections','#settings/intervals-linked':'connections',
    '#settings/unknown':'general','#settings/constructor':'general','#settings/__proto__':'general','#settings/':'general'};
  for(const [hash,tab] of Object.entries(table))assert.equal(settingsRoute(hash),tab,hash);
  for(const hash of ['#home','#doses','#support','#invitations','#sources/your-data','#settingsx','','#'])assert.equal(settingsRoute(hash),null,hash);
  // Daniel 60776: the Report tab opens the report itself (#report); its older address is forwarded there by app.js.
  assert.deepEqual(SETTINGS_TABS.map(([id])=>settingsHref(id)),['#settings','#settings/reminders','#settings/medicines','#settings/connections','#report','#settings/account']);
  // Every #settings link written in the app and the server is in the table: a new one must be mapped here.
  const sources=[...readdirSync(new URL('../public/lib/',import.meta.url),{recursive:true}).filter(name=>name.endsWith('.js')).map(name=>'../public/lib/'+name),'../public/app.js','../public/login.js','../public/sw.js','../public/index.html',...readdirSync(new URL('../server/',import.meta.url)).filter(n=>n.endsWith('.js')).map(n=>'../server/'+n),...readdirSync(new URL('../server/garmin/',import.meta.url)).map(n=>'../server/garmin/'+n)];
  const found=new Set();
  for(const path of sources)for(const match of read(path).matchAll(/#settings(?:\/[a-z-]+)?/g))found.add(match[0]);
  for(const file of ['../server/garmin/connection.js','../server/intervals/connection.js'])for(const match of read(file).matchAll(/settingsRedirect\('([a-z-]+)'\)/g))found.add('#settings/'+match[1]);
  for(const hash of found)assert.ok(Object.hasOwn(table,hash),hash);
  for(const hash of ['#settings/sites','#settings/effects','#settings/connect','#settings/coaching','#settings/api-keys','#settings/measurements','#settings/account','#settings/garmin','#settings/garmin-error','#settings/garmin-linked',
    '#settings/intervals','#settings/intervals-error','#settings/intervals-scope','#settings/intervals-linked'])assert.ok(found.has(hash),hash);
  assert.equal(CONNECT_GUIDE_ROUTE,'#settings/connect');
});

test('Settings menu: the Logbook menu row, classes and link behaviour, with the main nav keeping Settings',()=>{
  const menu=settingsNavigation('medicines');
  assert.equal(menu,scrollRow('<nav class="log-navigation settings-navigation" data-scroll-strip data-settings-nav aria-label="Settings"><a href="#settings">General</a><a href="#settings/reminders">Reminders</a><a href="#settings/medicines" aria-current="page">Medicines</a><a href="#settings/connections">Connections</a><a href="#report">Report</a><a href="#settings/account">Account</a></nav>'));
  // Same wrapper and classes as the Logbook menu, so the same rules style and scroll it on phone and laptop.
  const logbook=logNavigation('jabs');
  for(const part of ['<div class="scroll-row" data-scroll-row data-hidden-start="false" data-hidden-end="false"><span class="scroll-cue scroll-start" aria-hidden="true">←</span><nav class="log-navigation','data-scroll-strip','</nav><span class="scroll-cue scroll-end" aria-hidden="true">→</span></div>'])assert.ok(logbook.includes(part)&&menu.includes(part),part);
  assert.equal(read('../public/styles.css').match(/\.settings-navigation/g).length,4,'one Settings-only menu line for phones: centered rows of three (29a, 34a) and 34 px rows (31a), test/settings-fixes-1.test.mjs');
  // In the page the menu sits where the Logbook menu does, first in the page body, above the Settings heading.
  const page=settingsPage(settingsLayoutFixture('owner'),{now,tab:'account'});
  assert.ok(page.includes('<div class="main-body">'+settingsNavigation('account')+'<div class="page-layout page-settings"><header class="page-heading"><h1>Settings</h1></header>'));
  assert.match(page,/<nav aria-label="Main navigation">[^]*<a href="#settings" aria-current="page">Settings<\/a><\/nav>/);
  assert.ok(shell('<h1>Doses</h1>','jabs').includes('<div class="main-body">'+logNavigation('jabs')));
  assert.doesNotMatch(shell('<h1>Invitations</h1>','settings'),/data-settings-nav/,'Invitations has no Settings menu');
});

test('Settings menu CSS: phone scrolls the row like Logbook; laptop aligns it left; the open tab alone shows at every width',()=>{
  const css=read('../public/styles.css');
  // The rules the Logbook menu uses, all keyed on its classes, which the Settings menu shares.
  assert.match(css,/\.scroll-row \[data-scroll-strip\]\{min-width:0;max-width:100%;overflow-x:auto;scrollbar-width:thin\}/);
  assert.match(css,/\.scroll-row:has\(>\.log-navigation\)\{position:relative;display:block;margin:-22px 0 20px;border-bottom:2px solid var\(--muted\)\}/);
  assert.match(css,/@media\(min-width:761px\)\{\n  \.scroll-row:has\(>\.log-navigation\)\{margin-top:-24px\}\n  \.log-navigation\{justify-content:flex-start;gap:28px;padding:2px 16px;font-size:15px\}/);
  assert.match(css,/\.log-navigation a\[aria-current\]\{color:var\(--accent\);text-decoration:underline\}/);
  assert.match(css,/\n\.page-settings>\.settings-tab\[hidden\]\{\/\*[^*]*\*\/display:none\}\n/);
  // Laptop: the Settings page grid as before, with the open tab's sections as its items.
  assert.match(css,/@media\(min-width:1000px\)\{[^@]*\n  \.page-settings\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\);column-gap:32px;align-items:start\}\n  \.page-settings>\*\{grid-column:1\/-1;min-width:0\}\n  \.page-settings>\.settings-tab\{\/\*[^*]*\*\/display:contents\}\n/);
  // Single-section review pages (no tab) keep every Settings hierarchy rule: each tab rule also names the direct section.
  for(const rule of css.match(/[^{}\n]*\.page-settings>\.settings-tab>[^{}]*\{[^}]*\}/g).filter(r=>/border-top:2px|margin-top:0\}|padding-bottom:24px|font-size:2[24]px|margin-top:40px/.test(r)&&!/profile-panel/.test(r)))
    assert.match(rule,/\.page-settings>(?:\.panel|\.page-heading\+|:is\(|\.settings-shared>)/,rule);
});

test('Single-section review pages without tabs (Garmin screens, Invitations) keep their Settings section rules',()=>{
  const preview=name=>readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
  for(const name of ['garmin-connect-390-light','garmin-sources-1440-dark','reminders-following-390-light','mode-self-invitations-accepted-1440-light']){
    const html=preview(name);assert.doesNotMatch(html,/settings-tab|data-settings-nav/,name);
    if(name.startsWith('garmin')||name.startsWith('reminders')){
      assert.match(html,/\n\.page-settings>\.panel(?:,\.page-settings>\.settings-shared)?\{\/\* Settings hierarchy: [^}]*\*\/border-top:2px solid var\(--muted\);margin:32px 0 0;padding:16px 0 0\}\n/,name);
      assert.match(html,/\n\.page-settings>\.page-heading\+:is\(\.panel,\.settings-shared\)\{margin-top:0\}\n/,name);
    }
  }
  assert.match(preview('garmin-connect-1440-light'),/@container preview \(min-width:1000px\)\{\n\s*\.page-settings\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\);column-gap:32px;align-items:start\}\n\s*\.page-settings>\*\{grid-column:1\/-1;min-width:0\}\n\}/);
});

test('showSettingsTab switches the open tab and the menu mark in place, and declines a tab the page lacks',()=>{
  const el=(attrs)=>({...attrs,attributes:{},setAttribute(n,v){this.attributes[n]=v;},removeAttribute(n){delete this.attributes[n];},getAttribute(n){return n==='href'?this.href:this.attributes[n]??null;}});
  const panels=TABS.map(tab=>el({dataset:{settingsTab:tab},hidden:tab!=='general'})),links=TABS.map(tab=>el({href:settingsHref(tab)}));links[0].attributes['aria-current']='page';
  const root={querySelectorAll:s=>s==='[data-settings-tab]'?panels:s==='[data-settings-nav] a'?links:[]};
  assert.equal(showSettingsTab(root,'connections'),true);
  assert.deepEqual(panels.map(p=>p.hidden),[true,true,true,false,true,true]);assert.deepEqual(links.map(l=>l.attributes['aria-current']??null),[null,null,null,'page',null,null]);
  assert.equal(showSettingsTab(root,'nope'),false);assert.deepEqual(panels.map(p=>p.hidden),[true,true,true,false,true,true],'unchanged');
  assert.equal(showSettingsTab({querySelectorAll:()=>[]},'general'),false,'another page');
  assert.equal(showSettingsTab({querySelectorAll:s=>s==='[data-settings-tab]'?[panels[2]]:[]},'general'),false,'a tab this viewer does not have');
});

test('Coach view shows only the tabs with content for the viewer: Medicines, read-only, for watch and planning',()=>{
  for(const role of ['watch','planning']){
    const data=modeFixture(role),view=settingsView(data,{now,tab:'general',extra:renderTextSettings(data)});
    assert.deepEqual(view.tabs,[['medicines','Medicines']],role);assert.equal(view.tab,'medicines','an address for a missing tab opens the first one the viewer has');
    assert.deepEqual(shownTabs(view.html),['medicines']);assert.doesNotMatch(view.html,/data-settings-tab="(?:general|reminders|connections|report|account)"/);
    const page=followedShell(settingsPage(data,{now,tab:'account'}),data.view_context,[]);
    assert.deepEqual(menuTabs(page),[['#settings/medicines','Medicines']]);assert.deepEqual(menuCurrent(page),['#settings/medicines']);
    assert.match(page,/Coach mode/);assert.doesNotMatch(page,/id="api-keys"|id="account"|id="reminders"|data-form="settings"/);
  }
  assert.deepEqual(settingsView(settingsLayoutFixture('owner'),{now}).tabs.map(([id])=>id),TABS,'the owner has all six');
});

// String-DOM support for the two queries an in-place tab switch makes; attribute
// changes are written into the markup so assertions can read the result.
function tabsDom(h){
  const root=h.root;
  const startTag=tab=>new RegExp(`<div class="settings-tab" id="settings-tab-${tab}" data-settings-tab="${tab}"( hidden)?>`).exec(root._html);
  const panelOf=tab=>({dataset:{settingsTab:tab},get hidden(){return !!startTag(tab)?.[1];},set hidden(value){const m=startTag(tab);if(m)root._html=root._html.slice(0,m.index)+m[0].replace(/( hidden)?>$/,value?' hidden>':'>')+root._html.slice(m.index+m[0].length);}});
  const menu=()=>{const at=root._html.indexOf('data-settings-nav');return at<0?null:{at,end:root._html.indexOf('</nav>',at)};};
  const mark=(href,current)=>{const m=menu();if(!m)return;const part=root._html.slice(m.at,m.end).replace(new RegExp(`<a href="${href}"(?: aria-current="page")?>`),`<a href="${href}"${current?' aria-current="page"':''}>`);root._html=root._html.slice(0,m.at)+part+root._html.slice(m.end);};
  const linkOf=href=>({getAttribute:name=>name==='href'?href:null,setAttribute:()=>mark(href,true),removeAttribute:()=>mark(href,false)});
  root.querySelectorAll=selector=>{
    if(selector==='[data-settings-tab]')return [...root._html.matchAll(/<div class="settings-tab" id="settings-tab-([a-z]+)"/g)].map(m=>panelOf(m[1]));
    if(selector==='[data-settings-nav] a'){const m=menu();return m?[...root._html.slice(m.at,m.end).matchAll(/<a href="([^"]+)"/g)].map(x=>linkOf(x[1])):[];}
    return [];
  };
}
// Records where a landing scrolls and focuses, delegating everything else to the element.
function landings(h,ids){
  const calls=[],original=h.root.querySelector.bind(h.root);
  h.root.querySelector=selector=>{
    const el=original(selector);if(!el||!ids.includes(selector))return el;
    const watched=Object.create(el);watched.scrollIntoView=o=>calls.push(['scroll',selector,o?.block]);watched.focus=()=>calls.push(['focus',selector]);
    watched.querySelector=q=>q==='h2'?{set tabIndex(value){calls.push(['tabIndex',selector,value]);},focus:o=>calls.push(['focus',selector+' h2',o?.preventScroll])}:null;
    return watched;
  };
  return calls;
}
const menuClick=(h,href)=>h.root.dispatch('click',{target:{closest:selector=>selector==='[data-settings-nav] a'?{getAttribute:name=>name==='href'?href:null}:null}});
const go=(h,hash)=>{h.location.hash=hash;h.windows.hashchange();};

test('Switching tab opens it in place: no redraw, an unsaved form on the tab left keeps what was typed and still counts as unsaved',async()=>{
  const h=await bootApp(APP,{hash:'#settings'});await h.finish();tabsDom(h);
  assert.deepEqual(shownTabs(h.root.innerHTML),['general']);assert.deepEqual(menuCurrent(h.root.innerHTML),['#settings']);
  // The person types in Time & display and does not save.
  h.root._html=h.root._html.replace('<button class="primary">Save display settings</button>','<input name="draft-marker" value="Typed, not saved"><button class="primary">Save display settings</button>');
  h.root.dispatch('input',{target:{closest:selector=>selector==='form'?{}:null}});assert.equal(h.run('dirty'),true);
  const draws=h.draws(),patches=h.root.patches,rows=h.run('clearScrollRows');
  for(const tab of ['reminders','medicines','connections','account']){
    menuClick(h,settingsHref(tab));go(h,settingsHref(tab));
    assert.deepEqual(shownTabs(h.root.innerHTML),[tab]);assert.deepEqual(menuCurrent(h.root.innerHTML),[settingsHref(tab)]);
  }
  menuClick(h,'#settings');go(h,'#settings');
  assert.equal(h.draws(),draws,'no full redraw');assert.equal(h.root.patches,patches,'no section replaced');
  assert.match(h.root.innerHTML,/<input name="draft-marker" value="Typed, not saved">/);assert.equal(h.run('dirty'),true,'the coach-view switch still asks before discarding it');
  assert.deepEqual(shownTabs(h.root.innerHTML),['general']);assert.notEqual(h.run('clearScrollRows'),rows,'the menu row is bound again, revealing the open tab');
  // Nearby case: leaving Settings is a page change and draws, as before.
  go(h,'#home');assert.equal(h.draws(),draws+1);assert.doesNotMatch(h.root.innerHTML,/draft-marker|data-settings-nav/);
  go(h,'#settings/reminders');assert.equal(h.draws(),draws+2);assert.deepEqual(shownTabs(h.root.innerHTML),['reminders']);assert.deepEqual(menuCurrent(h.root.innerHTML),['#settings/reminders']);
  // Daniel 60776: Report opens the report page itself, under the same menu with Report open, like a page change.
  menuClick(h,settingsHref('report'));go(h,settingsHref('report'));assert.equal(h.draws(),draws+3);
  assert.match(h.root.innerHTML,/<div class="report-page">/);assert.deepEqual(shownTabs(h.root.innerHTML),[]);assert.deepEqual(menuCurrent(h.root.innerHTML),['#report']);
  go(h,'#settings/account');assert.equal(h.draws(),draws+4);assert.deepEqual(shownTabs(h.root.innerHTML),['account']);assert.deepEqual(menuCurrent(h.root.innerHTML),['#settings/account']);
});

test('A section read that arrives while another tab is open fills its section in place on its own hidden tab',async()=>{
  const h=await bootApp(APP,{hash:'#settings'});await h.wave();tabsDom(h);
  assert.match(h.section('reminders'),/aria-busy="true"/);
  go(h,'#settings/connections');const draws=h.draws();
  await h.finish();
  assert.equal(h.draws(),draws,'filled without a redraw');assert.ok(h.root.patches>0);
  assert.doesNotMatch(h.section('reminders'),/aria-busy="true"/);assert.match(h.section('reminders'),/Reminders and notifications/);
  assert.deepEqual(shownTabs(h.root.innerHTML),['connections'],'the open tab stays open');
  assert.ok(panel(h.root.innerHTML,'reminders').includes(h.section('reminders')),'the Reminders section stays on its tab');
});

test('Older links land on their tab and section: sites, effects, account, connect, coaching, keys, measurements and unknown',async()=>{
  const cases=[['#settings/sites','medicines'],['#settings/effects','medicines'],['#settings/account','account'],['#settings/connect','connections'],['#settings/coaching','connections'],['#settings/api-keys','connections'],['#settings/measurements','connections'],['#settings/general','general'],['#settings/unknown','general']];
  for(const [hash,tab] of cases){
    const h=await bootApp(APP,{hash});const calls=landings(h,['#account','#api-keys','#measurements']);await h.finish();
    assert.deepEqual(shownTabs(h.root.innerHTML),[tab],hash);assert.deepEqual(menuCurrent(h.root.innerHTML),[settingsHref(tab)],hash);
    if(hash==='#settings/sites')assert.match(h.root.innerHTML,/<details id="injection-sites" open>/);
    if(hash==='#settings/effects')assert.match(h.root.innerHTML,/<details id="custom-effects" open>/);
    if(hash==='#settings/connect'){assert.equal(h.location.hash,'#settings/connections','the guide shows once, then the tab address stays');assert.match(panel(h.root.innerHTML,'connections'),/id="api-connect-guide"/);}
    else assert.equal(h.location.hash,hash);
    const target={'#settings/account':'#account','#settings/api-keys':'#api-keys','#settings/measurements':'#measurements'}[hash];
    assert.deepEqual(calls,target?[['scroll',target,'start'],['tabIndex',target,-1],['focus',target+' h2',true]]:[],hash);
  }
});

test('The Account tab from the menu only switches tab; the older Account link still scrolls to and focuses Account',async()=>{
  const h=await bootApp(APP,{hash:'#settings'});await h.finish();tabsDom(h);const calls=landings(h,['#account']);
  menuClick(h,'#settings/account');go(h,'#settings/account');
  assert.deepEqual(shownTabs(h.root.innerHTML),['account']);assert.deepEqual(calls,[],'a menu tap does not jump past the menu');
  // Nor does a later redraw there, such as the reload after an Account email action.
  h.run('draw()');assert.deepEqual(shownTabs(h.root.innerHTML),['account']);assert.deepEqual(calls,[]);
  menuClick(h,'#settings');go(h,'#settings');
  // A link elsewhere (no menu tap) to the same address lands on the section as before, and redraws keep it there as before.
  go(h,'#settings/account');assert.deepEqual(shownTabs(h.root.innerHTML),['account']);
  assert.deepEqual(calls,[['scroll','#account','start'],['tabIndex','#account',-1],['focus','#account h2',true]]);
  h.run('draw()');assert.equal(calls.length,6);
  // A tap on the open tab changes nothing; the next address change is not mistaken for a tap.
  menuClick(h,'#settings/account');go(h,'#settings');go(h,'#settings/account');assert.equal(calls.length,9);
});

test('Garmin returns land on Connections: the error messages show there and the address becomes #settings/connections',async()=>{
  const self={garmin_enabled:true,garmin:{state:'none'},metric_sources:[]};
  for(const hash of ['#settings/garmin-error','#settings/garmin-linked']){
    const h=await bootApp(APP,{hash,options:{self}});await h.finish();
    assert.equal(h.location.hash,'#settings/connections',hash);assert.deepEqual(shownTabs(h.root.innerHTML),['connections']);assert.deepEqual(menuCurrent(h.root.innerHTML),['#settings/connections']);
    const garmin=h.section('garmin');assert.ok(panel(h.root.innerHTML,'connections').startsWith(garmin),'Garmin opens the tab');
    assert.ok(garmin.includes(`<p class="notice" role="alert"><strong>Garmin was not connected.</strong> ${callbackMessage(hash).replaceAll("'",'&#39;')}</p>`)||garmin.includes(callbackMessage(hash)),hash);
  }
  // Connected: no message, the address stays and Connections opens with Garmin first.
  const h=await bootApp(APP,{hash:'#settings/garmin',options:{self}});await h.finish();
  assert.equal(h.location.hash,'#settings/garmin');assert.deepEqual(shownTabs(h.root.innerHTML),['connections']);assert.doesNotMatch(h.root.innerHTML,/Garmin was not connected/);
  // The redirect paths the server sends are the ones mapped above.
  const server=read('../server/garmin/connection.js');assert.match(server,/Location:'\/#settings\/'\+hash/);
  for(const name of ['garmin','garmin-error','garmin-linked'])assert.ok(server.includes(`settingsRedirect('${name}')`),name);
});

test('Coach view in the app: Settings opens Medicines with a one-tab menu, and the owner gets all six back',async()=>{
  const following=[{...meta(),id:A.slice(6),can_plan:0}];
  const h=await bootApp(APP,{hash:'#settings',options:{following}});await h.finish();
  assert.deepEqual(menuTabs(h.root.innerHTML).map(([href])=>href),SETTINGS_TABS.map(([id])=>settingsHref(id)));
  // Choosing a person opens their Overview (as before); their Settings then opens on Medicines from any Settings address.
  h.run(`viewer.select(${JSON.stringify(A)})`);await settle();await h.finish();assert.equal(h.location.hash,'#home');
  for(const hash of ['#settings','#settings/account','#settings/sites','#settings/medicines']){
    go(h,hash);const html=h.root.innerHTML;assert.match(html,/Coach mode/);assert.match(html,/<h1>Settings<\/h1>/,hash);
    assert.deepEqual(menuTabs(html),[['#settings/medicines','Medicines']],hash);assert.deepEqual(menuCurrent(html),['#settings/medicines']);assert.deepEqual(shownTabs(html),['medicines']);
    assert.doesNotMatch(html,/data-settings-tab="(?:general|reminders|connections|report|account)"|data-form=/);
  }
  assert.match(h.root.innerHTML,/<details id="injection-sites">/,'the coach view leaves the list closed after leaving #settings/sites');
});
