import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { shell } from '../public/lib/render.js';
import { renderLoadError } from '../public/lib/session.js';
import { renderSources } from '../public/lib/sources.js';
import { renderSupport } from '../public/lib/support-ui.js';
import { SHELL_VERSION } from '../public/lib/shell-cache.js';
import { renderModePreview, modeFixture } from '../scripts/coach-mode-fixtures.mjs';
import { renderWellnessPreview } from '../scripts/wellness-fixtures.mjs';
import { renderApiKeysPreview } from '../scripts/api-keys-fixtures.mjs';
import { LINES_VARIANTS, LINES_TEXT_SCALE } from '../scripts/lines-fixtures.mjs';
import { THICK, THIN, parseHTML, cssModel, lines, isDivider, signature, borderRules, side } from './lines-model.mjs';
import { undoRound5Part2a } from './round5-2a-words.mjs';
import { undoZoneNames } from './zone-short-words.mjs';

// Lines 2type (Daniel 57885, mock-up 221a): the app uses only the two divider types Settings already used.
// THICK divides the blocks of a page, closes the menu area (under the submenu when there is one) and sits above the
// footer; every other divider is THIN; the faint hairline is gone.
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
const WIDTHS=[390,360/LINES_TEXT_SCALE,768,1440];
const phone=width=>width<=760;
// Each page with the signatures of its outermost blocks. My data bar pages come from the coach-mode review fixture.
const mode=(kind,role='self')=>width=>renderModePreview({kind,role,width:Math.round(width)}).html;
const PAGES={
  // 411a: Last 7 days is one more outermost Overview block, for the owner and for coaches.
  'Overview':[mode('home'),['section.panel.due-card','section.levels','section.last-days','section.feeling-panel.checkin-panel','article.phase-row','section.panel.graph-panel']],
  'Overview, planning coach':[mode('home','planning'),['section.levels','section.last-days','section.feeling-panel.checkin-panel','article.phase-row','section.panel.graph-panel']],
  'Doses':[mode('jabs'),['section.panel.jabs-effects','section.panel.jab-history']],
  'Doses, planning coach':[mode('jabs','planning'),['section.panel.jabs-effects','section.panel.jab-history']],
  'Wellness':[width=>renderWellnessPreview({kind:'owner',width:Math.round(width)}),['section.feeling-panel.checkin-panel','section.panel.wellness-summary','section.panel.recap-panel.wellness-signals','section.panel','div.checkin-history','section.wellness-measurement']],
  'Supplies':[mode('vials'),['section.panel','details.empty-vials']],
  'Recap':[mode('recap'),['section.panel.recap-panel']],
  'All entries':[mode('all-entries'),['section.log-day','section.panel.logs-calendar']],
  'Plan':[mode('plan'),['section.panel.plan-plans','section.panel.plan-calendar','div.panel.plan-logged','section.panel.plan-upcoming','section.panel.plan-history']],
  'Settings, General':[mode('settings'),['section.panel.settings-display','section.panel.profile-panel','section.panel']],
  // Settings sections, and the phase texts inside Medicines and lists, kept their thick line from before.
  'Settings, Medicines':[mode('settings-open-self'),['div.settings-shared','section.panel.phase-text-settings']],
  'Settings, Connections':[mode('settings-invitation'),['section.panel.coaching-group']],
  'Settings, API keys':[()=>renderApiKeysPreview({kind:'with-keys'}),['section.panel.measurement-settings','section.panel.api-keys','section.panel.coaching-group']],
  'Invitations':[mode('invitations-accepted'),['section.incoming-invitations']],
  'Facts and sources':[()=>shell(renderSources(modeFixture('self')),'sources'),['section.panel.sources-purpose','section.panel.sources-group']],
  'Support':[()=>shell(renderSupport('alex@example.test'),'support'),['section.panel','section.panel.tip-section']],
  'Load error':[()=>shell(renderLoadError('Peakfade is taking longer than usual to start.')),[]],
};
const MENU=['nav','header.sidebar','section.mode-bar','section.mode-bar.mode-coach','div.scroll-row','footer'];
const map=(html,width)=>lines(parseHTML(html),cssModel(css,width)).filter(l=>isDivider(l.el));

test('Lines 2type: the menu area closes with the thick line, under the submenu when there is one, at every width',()=>{
  for(const [page,[render]] of Object.entries(PAGES))for(const width of WIDTHS){
    const html=render(width),all=map(html,width),at=s=>all.filter(l=>signature(l.el)===s).map(l=>`${l.side} ${l.line}`);
    const bar=/<section class="mode-bar/.test(html),submenu=/<div class="main-body"><div class="scroll-row"/.test(html);
    const label=`${page} at ${width.toFixed(0)} px`,barSig=/mode-coach/.test(html)?'section.mode-bar.mode-coach':'section.mode-bar';
    assert.deepEqual(at('footer'),[`top ${THICK}`],label);
    assert.deepEqual(at('div.scroll-row'),submenu?[`bottom ${THICK}`]:[],label);
    if(phone(width)){
      assert.deepEqual(at('nav'),[`bottom ${submenu?THIN:THICK}`],label);
      assert.deepEqual(at('header.sidebar'),[],label);
      assert.deepEqual(at(barSig),bar?[`bottom ${THIN}`]:[],label);
    }else{
      assert.deepEqual(at('nav'),[],label);
      assert.deepEqual(at('header.sidebar'),[`bottom ${bar||submenu?THIN:THICK}`],label);
      assert.deepEqual(at(barSig),bar?[`bottom ${submenu?THIN:THICK}`]:[],label);
    }
  }
});

test('Lines 2type: each page\'s outermost blocks get the thick line and every line inside them is thin',()=>{
  for(const [page,[render,blocks]] of Object.entries(PAGES))for(const width of WIDTHS){
    const all=map(render(width),width),label=`${page} at ${width.toFixed(0)} px`;
    for(const l of all)assert.ok([THICK,THIN].includes(l.line),`${label}: ${signature(l.el)} ${l.side} is ${l.line}`);
    const thick=new Set(all.filter(l=>l.line===THICK&&!MENU.includes(signature(l.el))).map(l=>`${signature(l.el)}:${l.side}`));
    assert.deepEqual([...thick].sort(),blocks.map(b=>b+':top').sort(),label);
  }
});

test('Lines 2type: the stylesheet has the two line values only, no hairline, and keeps control and callout borders',()=>{
  assert.doesNotMatch(css,/color-mix\(in srgb,var\(--border\)/,'the faint hairline is gone');
  // Borders that are not dividers: controls, calendar cells, chips, swatches, accent callouts and drawn marks.
  const own=/^(?:button|input|select|textarea|fieldset)\b|::|\.(?:primary|notice|view-banner|your-logs|reminder-warning|recap-swatch|signal-chip|signal-badge|measurement-day|month-day|month-title|picker-year-toggle|range-buttons|picker-months|feeling-choices|daily-rating|recap-periods|recap-day|person-choice|mode-bar button|disclosure-toggle|text-action|body-status-line|preview-caption)\b|\[aria-(?:pressed|current)/;
  const values=[];
  for(const {selectors,decls} of borderRules(css))for(const {prop,value} of decls){
    assert.doesNotMatch(value,/var\(--hover\)/,`${selectors.join(',')} ${prop}`);
    if(selectors.every(s=>own.test(s.trim().replace(/^.*[\s>+~]/,''))||own.test(s.trim())))continue;
    const part=/-(width|style|color)$/.exec(prop)?.[1];
    if(!part){const s=side(value);if(s.style==='none'||/^0(?:px)?$/.test(s.width))continue;values.push(`${s.width} ${s.style} ${s.color}`);}
    else values.push(...value.split(/\s+/).map(v=>`${part}:${v}`));
  }
  const unique=[...new Set(values)].sort();
  assert.deepEqual(unique,[THIN,THICK,'color:var(--muted)','width:2px'].sort(),unique.join(' | '));
});

test('Lines 2type: the thick line sits on the footer, the submenu and the menu-area rules, and the hairline rows are thin',()=>{
  assert.ok(css.includes(`footer{font-size:14px;color:var(--muted);border-top:${THICK};padding-top:16px;margin:0 0 4px}`));
  assert.ok(css.includes(`.scroll-row:has(>.log-navigation){position:relative;display:block;margin:-22px 0 20px;border-bottom:${THICK}}`));
  const block=css.slice(css.indexOf('/* Lines: two types'),css.indexOf('/* End lines */'));
  assert.ok(block.length>500&&css.indexOf('/* End lines */')<css.indexOf('/* Wellness: the quick check-in'),'one block, before the Wellness and Settings blocks');
  assert.match(block,/@media\(max-width:760px\)\{\n  \.app-shell:not\(:has\(\.main-body>\.scroll-row>\.log-navigation\)\) \.sidebar nav\{border-bottom:2px solid var\(--muted\)\}\n\}/);
  assert.match(block,/@media\(min-width:761px\)\{\n  \.app-shell:not\(:has\(>\.mode-bar,\.main-body>\.scroll-row>\.log-navigation\)\)>\.sidebar,\.app-shell:not\(:has\(\.main-body>\.scroll-row>\.log-navigation\)\)>\.mode-bar\{border-bottom:2px solid var\(--muted\)\}\n\}/);
  assert.match(block,/\{border-top-width:2px;border-top-color:var\(--muted\)\}/);
  for(const rule of ['.reminders-panel .reminder-other{min-width:0;padding:8px 0;border-top:1px solid var(--border)}','.page-settings .panel details{border-top:1px solid var(--border);padding:4px 0}','.mode-coach{background:var(--accent);color:var(--on-accent)}'])assert.ok(css.includes(rule),rule);
  assert.match(css,/\.wellness-tile\{[^}]*;border:1px solid var\(--border\);/);
  assert.doesNotMatch(css,/\.log-day>\.log-entry\{|\.page-settings :is\(\.coach-row,\.key-row,\.reminder-plan\)\{|\.page-settings :is\(\.site-form,\.list-name,\.own-effect-row\)\{/,'rules that only set the hairline are gone');
  assert.equal(SHELL_VERSION,'repeat-zone-1');
});

test('Lines 2type: 2350 preview texts include rolling Recap, and 56 review pages cover tablet and 130% text at 360 px',()=>{
  const root=new URL('../../preview/',import.meta.url),names=readdirSync(root).filter(n=>n.endsWith('.html')).sort();
  assert.equal(names.length,2430);
  const earlier=names.filter(n=>!n.startsWith('lines-')&&!n.startsWith('offline-bar-')),hash=createHash('sha256'),previous=createHash('sha256');
  // Normalize only the exact tip additions, including the non-navigable preview footer.
  const tip='<span><a href="https://ko-fi.com/peakfade" target="_blank" rel="noopener noreferrer">Tip on Ko-fi</a></span>';
  const contact='<span><a href="mailto:support@peakfade.com">support@peakfade.com</a></span>';
  const staticTip='<span><span target="_blank" rel="noopener noreferrer" data-preview-link>Tip on Ko-fi</span></span>';
  const staticContact='<span><span data-preview-link>support@peakfade.com</span></span>';
  let centered=0,dosed=0,guided=0,asked=0,zoned=0,renewed=0;
  // early-dose-1: "Did you take it early?" on the Overview pages whose made-up dose matches a dose planned later that day or week.
  const earlyQuestion=/<section class="panel due-card" aria-labelledby="early-title">[\s\S]*?<\/section>/g;
  const doseLine=/<small class="readout-note readout-dose(?: readout-spacer" aria-hidden="true">|">)[^<]*<\/small>/g;
  // site-guide-1: "Where is this?" beside Manage sites, "Where is each site?" in Settings and the Injection sites section of
  // Facts and sources (one heading level down where Settings pages show it).
  const guideLinks=['<span data-site-guide data-preview-link>Where is this?</span><span aria-hidden="true"> · </span>','<p class="fine"><span data-site-guide data-preview-link>Where is each site?</span></p>'];
  const guideSection=/\n    <section class="panel sources-group"><h[23] id="source-injection-sites" tabindex="-1">[\s\S]*?<\/section>/g;
  for(const name of earlier){
    const html=readFileSync(new URL(name,root),'utf8'),shown=html.slice(html.indexOf('<body>')),current=shown.replace(/New plans use (the time zone in Settings|this person's time zone|this person&#39;s time zone)\./g,'Plans use $1.'),drawn=undoZoneNames(current).replace(/>EST(?=<\/(?:span|button)><\/p>)/g,'>GMT-5'),body=drawn.replace(earlyQuestion,'');
    if(current!==shown)renewed++;
    if(drawn!==current)zoned++;
    if(body!==drawn)asked++;
    // dose-readout-1 (Daniel D1, D3): first undo only the readout's new dose line under each level.
    if(body.includes('<small class="readout-note readout-dose'))dosed++;
    // site-guide-1: then undo only its two links and its section.
    if(/data-site-guide|id="source-injection-sites"/.test(body))guided++;
    const unguided=guideLinks.reduce((text,link)=>text.replaceAll(link,''),body.replace(doseLine,'')).replace(guideSection,'');
    assert.doesNotMatch(unguided,/data-site-guide|source-injection-sites|Where is (?:this|each site)\?/,name);
    // Round 5 part 2a: undo exactly this round's English and put back the removed hint (round5-2a-words.mjs) first.
    const original=undoRound5Part2a(unguided)
      // The new unit choice on the original mg medicine form.
      .replaceAll('<label>Dose unit<select name="dose_unit"><option selected>mg</option><option>IU</option></select></label>','')
      .replaceAll('<p>Dose unit: <strong>mg</strong></p><p class="fine">The dose unit is locked because this medicine has doses, plans or supplies.</p>','')
      // Undo decision 362a only in the original fluid labels and supply text.
      .replaceAll('Total fluid (mL)','Total fluid (ml)').replaceAll('mg/mL','mg/ml')
      .replaceAll(' mL total',' ml total').replaceAll(' mL left',' ml left')
      // 357b: these earlier fixtures have one vial conversion and blank price/currency controls.
      .replaceAll(' = 40 units (0.4 mL)','')
      .replaceAll('<div class="form-grid supply-price"><label>Price <span class="muted">optional</span><input name="price" type="text" inputmode="decimal" value=""></label><label>Currency<input name="currency" type="text" value=""></label></div>','')
      // The owner add form now has a local search above the original fields.
      .replace(/<div data-reference-search>[\s\S]*?<\/div>/g,'')
      // pdf-report-1, report-5-1 (19a): the Settings section for the report, its item in the Settings menu, and the
      // links to the report on Recap and Plan.
      .replace(/<section class="panel settings-report">[\s\S]*?<\/section>/g,'')
      .replace(/<span(?: aria-current="page")? data-preview-link>Report<\/span>/g,'')
      .replace(/<p class="fine"><span data-preview-link>Print a report for (?:this period|your doctor or coach)<\/span><\/p>/g,'')
      // 524a (29 Nov 2026): the Devices row in Settings > Intervals.icu once connected.
      .replace(/<dt>Devices<\/dt><dd>[\s\S]*?<\/dd>/g,'')
      // 525a (29 Nov 2026): the Facts and sources Wellness sentence names weight and both connections.
      .replace(/<p>Weight, resting heart rate, HRV and sleep can be entered by hand or come from Garmin or Intervals\.icu\. [\s\S]*?<\/p>/g,'<p>Resting heart rate, HRV and sleep can be entered by hand or come from a connected source.</p>')
      // 520a/521a (29 Nov 2026): the Works with row in Settings > Intervals.icu before connecting.
      .replaceAll("<dt>Works with</dt><dd>Anything that reaches your Intervals.icu wellness records. Garmin, Polar, Suunto, COROS, Huawei, Amazfit, Oura and WHOOP sync there directly. Companion apps cover the rest: IntervalsWellnessSync or HealthFit for Apple Health, Health Sync for Samsung Health or Fitbit, and SmartScaleSync for smart scales such as Withings, Renpho, Eufy and Xiaomi. These apps are not made by Peakfade. Which values arrive depends on the device.</dd>",'')
      .replaceAll(contact+tip,contact)
      .replaceAll(staticContact+staticTip,staticContact)
      .replaceAll('<section class="panel tip-section"><h2>Leave a tip</h2><p>Like Peakfade? You can leave a tip on Ko-fi. It helps keep the lights on.</p><p>'+tip+'</p></section>','')
      .replace(/<div class="legend">(?:(?!<\/div>)[\s\S])*?<\/div>(?=<div class="chart" data-draft-graph)/g,'')
      .replace(/<button\b[^>]*\bdata-level-average\b[^>]*>[\s\S]*?<\/button>/g,'')
      // 322a/326a (Daniel 58542, 58561): remove only the Plan links and the renamed no-plan link.
      .replace(/<p class="fine open-plan">[\s\S]*?<\/p>/g,'')
      .replace(/<p class="plan-line">[\s\S]*?<\/p>/g,'')
      .replaceAll('Plan your doses','Plan your next dose')
      // 327b (Daniel 58570): remove only the footer Calculators link.
      .replace(/<span><(?:a|span)\b[^>]*>Calculators<\/(?:a|span)><\/span>/g,'')
      // 375a/386a (Daniel 58834, 58912): a prefilled Edit plan has its own intro, and one Doses list replaces
      // the Dose field and the Dose steps section. Restore only the earlier wording, labels and their order.
      .replace("Change what's different. Logged doses stay unchanged.",(name.startsWith('coach-')?'Enter the schedule':'Enter your own schedule')+' and every dose. Changes leave logged doses unchanged.')
      // 476a (oauth-open-1): restore only the earlier Settings guide and sign-in error wording. The Mistral and Grok fixtures rename both services.
      .replace(/ as a custom connector in (Claude|Mistral|Grok), (ChatGPT|Mistral|Grok) or another app that supports MCP\. To reconnect for more permissions, start again in that app and/g,' in $1 or $2. To reconnect for more permissions, start again in that service and')
      .replaceAll('Return to the app you came from and start connecting again.','Return to Claude or ChatGPT and start connecting again.')
      // 484, 488 (dose-options-1): the optional site, and the All entries search and dose-row sites, are the only
      // text changes on these pages. Restore exactly those.
      .replace(/(<label>Injection site) <span class="muted">optional<\/span><select name="site_id">(<option value=""(?: selected)?>)No site<\/option>/g,'$1<select name="site_id" required>$2Choose site</option>')
      .replace(/<div class="log-search">[\s\S]*?<\/div>/g,'')
      .replace(/<span class="entry-details muted">Abdomen [^<]*<\/span>/g,'').replace(/(<span class="entry-details muted">)Abdomen [^<]* · (?=<span class="notes">)/g,'$1')
      // 45a (i18n-2): the coach's view of the tablets says "1 hour". Restoring "1 hours" there reproduces both digests.
      .replaceAll('<dt>Time to peak</dt><dd>1 hour</dd>','<dt>Time to peak</dt><dd>1 hours</dd>')
      // 391a (plan-next-doses-1): remove only the Next doses section under the Doses list.
      .replace(/\n\s*<section class="next-doses" aria-labelledby="plan-next-doses-title">[\s\S]*?<\/section>/g,'')
      .replace(/<h2 id="plan-doses-title">Doses<\/h2><p class="fine">Each dose applies from its date until the next one, for example when your dose goes up every 4 weeks\.<\/p>\s*<ol id="plan-doses" class="dose-list" aria-labelledby="plan-doses-title"><li class="dose-row" data-dose-row="start"><p class="dose-date">[\s\S]*?<\/p>(<label class="dose-amount">[\s\S]*?<\/label>)<\/li>([\s\S]*?)<\/ol><button type="button" data-editor-add="step">New dose from a date<\/button>([\s\S]*?)(?=<p class="fine">Plans use)/g,
        (_,dose,steps,between)=>dose+between+'<h2>Dose steps</h2><p class="fine">Each step applies from its date. Enter every amount.</p>'+steps.replaceAll('<label class="dose-date">From<','<label>From date<')+'<button>Add dose step</button>')
      // 66a (i18n-3-10): the approved English fixes on these pages are "Every day" in plan rows and details, the
      // coaching labels' brackets in lower case, a saved dose note's date in the app's date format and the signed-out
      // state's final period. Restoring exactly those earlier words reproduces both digests.
      .replaceAll('Every day','Every 1 day').replaceAll('(the coach sees this)','(The coach sees this)').replaceAll('(only you see this)','(Only you see this)')
      .replace(/Original planned date: (\d{1,2}) ([A-Z][a-z]{2}) (\d{4})/g,(_,d,m,y)=>`Original planned date: ${y}-${String('JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m)/3+1).padStart(2,'0')}-${d.padStart(2,'0')}`)
      .replaceAll('Signed out. Sign in again.','Signed out. Sign in again')
      // 90b (i18n-4-2): "Whose data" lists are joined with the language's "and" ("Your data and Morgan"). Restoring
      // the earlier ", " join reproduces both digests.
      .replace(/(Whose data: |<dt>Whose data<\/dt><dd>)([^<]*) and ([^<]*)(?=<\/p>|<\/dd>)/g,'$1$2, $3')
      // Wording round (100, 104p-r): the account notices' own subjects, the reminder emails' menu sign and the invitation's
      // expiry are the only text changes on these pages. Restoring exactly the earlier words reproduces both digests.
      .replace(/Peakfade: (?:sign-in email changed|backup email (?:added|changed|removed)|signed in with your backup email)/g,'Peakfade account notice')
      .replaceAll('Change or turn off these emails in Settings &gt; Reminders and notifications.','Change or turn off these emails in Settings › Reminders and notifications.')
      .replace(/expires on (\d{1,2}) ([A-Z][a-z]+) (\d{4}) at (\d{2}:\d{2}) \(UTC\)/g,(_,d,m,y,time)=>`expires on ${y}-${String(['January','February','March','April','May','June','July','August','September','October','November','December'].indexOf(m)+1).padStart(2,'0')}-${d.padStart(2,'0')} ${time} UTC`)
      // dose-enable-1: with the switch on the catalog lists CagriSema and Glemway in the medicine select, cagrilintide's
      // model and phase-text rows in Settings, Glemway's side-effects text and the Watch note's product sentence (step 11).
      // Removing exactly those reproduces both digests (rolled back, the pages have none of them).
      .replaceAll('<option value="cagrisema">CagriSema</option>','').replaceAll('<option value="glemway">Glemway</option>','')
      .replace(/<details(?: open)?><summary>Cagrilintide\b[\s\S]*?<\/details>/g,'')
      .replace(/<div id="source-side-effects-glemway" tabindex="-1">[\s\S]*?<\/div>/g,'')
      .replaceAll(' For Glemway, it applies to the product as a whole, not to each substance.','');
    const text=markup=>name+'\n'+markup.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().replaceAll(SHELL_VERSION,'{SHELL_VERSION}')+'\n';
    hash.update(text(original));
    // Reinsert only the removed second date in these old one-day weight fixtures.
    const beforeDates=original.replace(/<svg class="weight-chart"[\s\S]*?<\/svg>/g,svg=>
      svg.replace(/(<text class="axis" x="[^"]+" y="[^"]+" text-anchor="middle">([^<]+)<\/text>)\s*<\/svg>$/,(_,tick,date)=>{
        centered++;return tick+'<text>'+date+'</text></svg>';
      }));
    previous.update(text(beforeDates));
  }
  // The rolling Recap snapshot covers the same 2350 pages, with the shell version normalised.
  // chart-controls-1: only the graph tools order changed (arrows beside the date range, then minus and plus);
  // restoring the old order in these texts reproduces the earlier digest 4e3c7c70.
  // readout-range-1: the 7-day average always follows each level in the readout and the range buttons sit under
  // the graph tools; removing the average text and moving the range buttons back reproduces a4ac07fc.
  // 329c/331a: the source labels and Wellness section order change the text on 354 of these pages.
  // 330a changes the start-based weight figures, profile controls and provider lines.
  // overview-day-1 changes the text on 636 of the 2430 pages, compared page by page with the due-match-1 build:
  // Overview drops the general Watch and Tip and the week strips and gains Last 7 days (405c, 411a) and each level
  // card's own Last dose (420a); Doses gains "Common side effects and tips"; every day dialog is the shared day view
  // with body values once and one help link (410a, 418a); Facts and sources has the new Tips sentence (419a).
  // overview-day-2 changes the text on 307 of the 2430 pages, compared page by page with the overview-day-1 build:
  // apart from the 431a reason line under the Tip (on 202 pages), 306 keep the same words in a new order (430a
  // reading order Now, check-in, phase cards, Last 7 days; 432a All phases before Watch); overview-phases.html
  // also says All phases is folded.
  // log-dose-1 changes the text on 247 of these 2350 pages, compared page by page with the overview-day-3 build:
  // "Add" becomes "Log" in the Overview button, the new-dose dialog title and the first-use line (440a, 266 times);
  // the hidden "This will be saved as a planned dose." note is gone (438a, 6 pages); and log-jab.html's second
  // dialog shows a dose logged now with Repeat (Log dose, from 21 Mar) instead of the removed Plan dose state.
  // dose-readout-1 adds the dose line to every level-graph readout (Overview, Plan preview, coach view) on 287 of
  // these 2350 pages; removing exactly that line, with no other text change, reproduces both digests.
  // site-guide-1 adds "Where is this?" to Log dose and Edit dose, "Where is each site?" to Settings > Injection sites and
  // the Injection sites section to the Facts and sources section of Settings pages, on 471 of these 2350 pages; removing
  // exactly those, with no other text change, reproduces both digests.
  // early-dose-1 adds the question about a dose logged before its planned time to 71 of these 2350 pages; removing exactly
  // that section, with no other text change, reproduces both digests.
  // zone-short-1 names American zones on 497 of these 2350 pages: in the zone list (473), and EST instead of GMT-5 on a
  // weight logged in New York (24). Undoing exactly those names, with no other text change, reproduces both digests.
  // repeat-zone-1 says "New plans use ..." for "Plans use ..." in the plan editor, on 5 of these 2350 pages (4 of them a
  // coach's); undoing exactly those words, with no other text change, reproduces both digests.
  assert.equal(earlier.length,2350);assert.equal(centered,53);assert.equal(dosed,287);assert.equal(guided,471);assert.equal(asked,71);assert.equal(zoned,497);assert.equal(renewed,5);
  assert.equal(previous.digest('hex'),'7f80146446e79b80537de105bbea68fc1234aea07c2043aaaf226e96e3410d7b');
  assert.equal(hash.digest('hex'),'4e1861a235c07e97c303acf219994dcc98e48643f982caeaf13136c8ae1f00bc');
  assert.equal(LINES_VARIANTS.length,56);
  for(const v of LINES_VARIANTS){
    const html=readFileSync(new URL(v.name+'.html',root),'utf8');assert.ok(names.includes(v.name+'.html'),v.name);
    assert.match(html,new RegExp(`data-theme="${v.theme}"`));
    assert.ok(html.includes(v.scale===1?`--preview-width:${v.width}px"`:`--preview-width:${Number((v.width/v.scale).toFixed(2))}px;zoom:${v.scale}"`),v.name);
    assert.doesNotMatch(html,/<script\b|@media\((?:min|max)-width|color-mix\(in srgb,var\(--border\)/,v.name);
    assert.match(html,/Not medical advice\./,v.name);
  }
});
