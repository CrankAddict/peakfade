
import { WELLNESS_VARIANTS,renderWellnessPreview } from './wellness-fixtures.mjs';
import { readFileSync, mkdirSync, writeFileSync, existsSync, lstatSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toggleText } from '../public/lib/list-disclosure.js';
// Static open-state captures use the same order and attributes as the live toggle. The words are
// the control's own (list-disclosure.js toggleText), so this follows its catalog texts (i18n-3-1).
function openLists(html) {
  return html.replace(/(<div class="list-remainder" id="[^"]+") hidden>/g,'$1>')
    .replace(/(data-list-toggle="(\d+)" aria-controls="[^"]+" aria-expanded=")false">([^<]*)/g,(all,start,total,text)=>text===toggleText(false,Number(total))?`${start}true">${toggleText(true,Number(total))}`:all);
}
import { BRAND, pageTitle } from '../public/lib/brand.js';
import { shell as renderShell, renderHome, renderJabs, renderJabForm, settingsView, settingsNavigation, settingsPage, engineJabs, orderedJabSites } from '../public/lib/render.js';
// Round 5 part 2a (135a): the static site list shows what the picker shows, the default sites by their display name.
import { siteName } from '../public/lib/i18n/labels.js';
import { escapeHTML, rangeFor } from '../public/lib/chart.js';
import { DAY } from '../public/lib/engine.js';
import { plannerFixture, withLogs, logsFixture, calendarLogsFixture, phaseDaysFixture, weightPreviewFixture, oralFixture, otherSuppliesFixture, appetiteFixture, FIXTURE_NOW } from './fixtures.mjs';
import { renderMedicationDialog } from '../public/lib/medication-ui.js';
import { renderWeight, renderVials, renderLogForm, renderAllLogs, logNavigation, logFilters, renderDeleteDialog, renderSupplyLinkDialog } from '../public/lib/logs-ui.js';
import { renderPlan, renderPlanEditor, renderTextSettings, renderPhases } from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { formatDay } from '../public/lib/time.js';
import { renderSetup } from '../public/lib/setup.js';
import { renderSources } from '../public/lib/sources.js';
import { renderAppState } from '../public/lib/session.js';
import { renderLogin } from '../public/lib/login-ui.js';
import { CONSENT_VARIANTS,renderConsentPreview } from './consent-fixtures.mjs';
import { renderSupport, collectAppDetails, newSupportDraft } from '../public/lib/support-ui.js';
import { SUPPORT_LIMITED } from '../public/lib/support.js';
import { dueFixture, dueMatchedFixture } from './fixtures.mjs';
import { dueOccurrences } from '../public/lib/due.js';
import { renderMoveForm } from '../public/lib/planner-ui.js';
import { coachFixture, coachPlanningFixture } from './coach-fixtures.mjs';
import { renderCoachSettings, renderIncoming, renderFollowing } from '../public/lib/coach-ui.js';
import { coachInviteEmail } from '../server/email.js';
import * as coachView from '../public/lib/coach-view.js';
import { ownerAttribution } from '../public/lib/coach-history.js';
import { occurrences, localDate } from '../public/lib/planner.js';
import { compactFixture, COMPACT_VARIANTS, overviewCorrectionFixture, OVERVIEW_VARIANTS, CHECKIN_VARIANTS, OVERVIEW_NOW } from './compact-fixtures.mjs';
import { renderCheckIns, renderCheckInForm } from '../public/lib/check-ins-ui.js';
import { renderMonthEntries, renderAllPhases } from '../public/lib/planner-ui.js';
import { formatReviewPreview,signalCss,reminderCss,withoutLoadingCss } from './preview-format.mjs';
import { buildLoadingPreviews } from './loading-previews.mjs';
import { round5Fixture, ROUND5_VARIANTS, ROUND5_NOW, ROW_ACTION_VARIANTS, supplyActionsFixture } from './entries-round5-fixtures.mjs';
import { round7Fixture, ROUND7_VARIANTS, ROUND7_NOW } from './entries-round7-fixtures.mjs';
import { round8Fixture, ROUND8_VARIANTS, ROUND8_NOW } from './entries-round8-fixtures.mjs';
import { round9Fixture, ROUND9_VARIANTS, ROUND9_NOW } from './entries-round9-fixtures.mjs';
import { renderRecap, renderRecapPicker } from '../public/lib/recap-ui.js';
import { listsFixture, LISTS_VARIANTS, LISTS_NOW } from './lists-fixtures.mjs';
import { MODE_VARIANTS, renderModePreview, selectorPreview } from './coach-mode-fixtures.mjs';
import { selector } from '../public/lib/view-mode.js';
import { buildRecapPreviews } from './recap-previews.mjs';
import { buildSignalPreviews } from './signals-fixtures.mjs';
import { buildGarminPreviews } from './garmin-fixtures.mjs';
import { buildIntervalsPreviews } from './intervals-fixtures.mjs';
import { buildSoftLaunchPreviews } from './soft-launch-fixtures.mjs';
import { previewName, retiredPreview } from './recap-fixtures.mjs';
import { weightGraphFixture, WEIGHT_GRAPH_VARIANTS, WEIGHT_GRAPH_NOW } from './weight-graph-fixtures.mjs';
import { weightTrendFixture, WEIGHT_TREND_VARIANTS, WEIGHT_TREND_NOW } from './weight-trend-fixtures.mjs';
import { renderWellness } from '../public/lib/wellness.js';
import { REMINDER_VARIANTS,renderReminderPreview } from './reminders-fixtures.mjs';
import { ACCOUNT_EMAIL_VARIANTS,renderAccountPreview } from './account-email-fixtures.mjs';
import { INACTIVE_VARIANTS,renderInactivePreview } from './inactive-account-fixtures.mjs';
import { OVERVIEW_ALL_VARIANTS,renderOverviewAllPreview } from './overview-all-fixtures.mjs';
import { API_KEYS_VARIANTS,renderApiKeysPreview } from './api-keys-fixtures.mjs';
import { IMPORT_VARIANTS,renderImportPreview } from './api-imports-fixtures.mjs';
import { NOTE_VARIANTS,renderNotePreview } from './coach-notes-fixtures.mjs';
import { OAUTH_VARIANTS,renderOAuthPreview } from './oauth-fixtures.mjs';
import { SETTINGS_LAYOUT_VARIANTS,SETTINGS_TAB_VARIANTS,renderSettingsLayoutPreview } from './settings-layout-fixtures.mjs';
import { REPLACE_KEY_VARIANTS,renderReplaceKeyPreview } from './replace-key-fixtures.mjs';
import { SETTINGS_FIX_VARIANTS,renderSettingsFixPreview } from './settings-fixes-fixtures.mjs';
import { LINES_VARIANTS,renderLinesPreview } from './lines-fixtures.mjs';
import { buildOfflinePreviews } from './offline-previews.mjs';
import { buildSearchAddressPreviews } from './search-address-previews.mjs';
import { buildIUPreviews } from './iu-previews.mjs';
import { buildSupplyPricePreviews } from './supply-price-previews.mjs';
import { buildWeightStartPreviews } from './weight-start-previews.mjs';
import { buildWeightSourcePreviews } from './weight-source-previews.mjs';
import { buildReferencePreviews } from './reference-previews.mjs';
import { buildPlanPrefillPreviews } from './plan-prefill-previews.mjs';
import { buildPlanMovesPreviews } from './plan-moves-previews.mjs';
import { buildPlanNextDosesPreviews } from './plan-next-doses-previews.mjs';
import { buildPlanTidyPreviews } from './plan-tidy-previews.mjs';
import { buildDueMatchPreviews } from './due-match-previews.mjs';
import { buildOverviewDayPreviews } from './overview-day-previews.mjs';
import { buildLogDosePreviews } from './log-dose-previews.mjs';
import { buildEditDosePreviews } from './edit-dose-previews.mjs';
import { buildDosePrefillPreviews } from './dose-prefill-previews.mjs';
import { buildPlanComparePreviews } from './plan-compare-previews.mjs';
import { buildPlannedDecimalPreviews } from './planned-decimal-previews.mjs';
import { buildOAuthOpenPreviews } from './oauth-open-previews.mjs';
import { buildDecimalFieldsPreviews } from './decimal-fields-previews.mjs';
import { buildDoseOptionsPreviews } from './dose-options-previews.mjs';
import { buildEarlyDosePreviews } from './early-dose-previews.mjs';
import { buildDoseLinkPreviews } from './dose-link-previews.mjs';
import { buildDoseMedicinePreviews } from './dose-medicine-previews.mjs';
import { buildCoachLinkPreviews } from './coach-link-previews.mjs';
import { buildLinkDetailsPreviews } from './link-details-previews.mjs';
import { buildZoneShortPreviews } from './zone-short-previews.mjs';
import { buildOverviewZonePreviews } from './overview-zone-previews.mjs';
import { buildOverviewZone2Previews } from './overview-zone-2-previews.mjs';
import { buildPlanZonePreviews } from './plan-zone-previews.mjs';
import { buildPlanEditZonePreviews } from './plan-edit-zone-previews.mjs';
import { buildReportPreviews } from './report-previews.mjs';
import { buildAmountPreviews } from './amount-previews.mjs';
import { buildSettingsFixesPreviews } from './settings-fixes-1-previews.mjs';
// Historical effect fixtures now exercise their controls in Jabs.
const renderEffects=renderJabs;
const shell=(content,tab,...args)=>renderShell(content,tab==='effects'?(content.includes('<h1>Recap</h1>')?'recap':'jabs'):tab==='all-logs'?'all-entries':tab,...args);
export function buildPreviews({only=''}={}) {
  const directory = new URL('../../preview/',import.meta.url);mkdirSync(directory,{recursive:true});
  // Strip capture-height dependencies from the inlined copy only. The live
  // stylesheet keeps its viewport behavior; trailing overrides alone would
  // leave the forbidden declarations in these standalone review files.
  const reviewCss=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8')
    .replace(/\bmin-height\s*:\s*100d?vh\b/g,'min-height:0')
    .replace(/\bmax-height\s*:\s*94dvh\b/g,'max-height:none')
    // site-guide-1: the site guide drawing's height cap.
    .replace(/\bmax-height\s*:\s*70vh\b/g,'max-height:none')
    .replace(/\bmax-width\s*:\s*90vw\b/g,'max-width:100%')
    .replace(/\bposition\s*:\s*fixed\b/g,'position:absolute')
    .replace(/\bposition\s*:\s*sticky\b/g,'position:static')
    .replace(/\b100d?vh\b/g,'100%').replace(/\b100vw\b/g,'100%')
    // Responsive rules follow the review frame, including the final phone
    // spacing update, instead of the outer screenshot viewport.
    .replace(/@media\((min|max)-width:(\d+)px\)/g,'@container preview ($1-width:$2px)')
    // Apply the same link styling to static navigation spans, preserving the
    // original selector specificity and leaving live hash routing untouched.
    .replace(/(^|[\s,}])a(?=[{,:\[])/g,'$1:is(a,span:where([data-preview-link]))');
  // Loading screen 104b: only its own review family inlines the delimited block.
  const shellCss=reviewCss.replace(/\/\* Offline bar: [\s\S]*?\/\* End offline bar \*\/\n/,'');
  const fullCss=withoutLoadingCss(shellCss);
  // Garmin 1b: earlier review pages contain no Garmin markup and keep their
  // stylesheet bytes; only the Garmin family inlines the delimited Garmin block.
  const css=fullCss.replace(/\/\* Garmin: [\s\S]*?\/\* End Garmin \*\/\n/,'');
  // Both grid items contribute to the scene's natural height. The dialog stays
  // in flow. An opaque paper backdrop covers the entire stack, including gaps.
  const captureCss='.preview-frame{container-type:inline-size;container-name:preview}.preview-frame [hidden]{display:none}.preview-jab-states{display:grid;gap:24px;width:100%;min-width:0}.preview-jab-states .static-dialog{margin:0 auto}.preview-site-options{margin:0 20px}.message{display:none;position:static}.preview-scene{display:grid;grid-template-columns:minmax(0,1fr);isolation:isolate}.preview-scene>.app-shell,.preview-scene>.static-overlay{grid-area:1/1}.preview-scene>.app-shell{width:100%;margin:0}.preview-frame .static-overlay{position:relative;inset:auto;min-height:0;overflow:visible;background:var(--paper)}.preview-frame .mode-selector.static-dialog{position:static;inset:auto;height:auto;max-height:none;margin:0}.mode-selector-preview{display:grid;grid-template-columns:minmax(0,1fr);isolation:isolate}.mode-selector-preview>.sidebar{grid-area:1/1}.mode-selector-preview>.mode-bar{grid-area:2/1}.mode-selector-preview>main{grid-area:3/1}.mode-selector-layer{grid-area:3/1;z-index:30;align-self:start;margin-left:max(24px,calc((100% - 1152px)/2));width:min(520px,calc(100% - 48px))}.mode-selector-layer>.mode-selector.static-dialog{width:100%}@container preview (max-width:760px){.mode-selector-preview>.mode-selector-layer{grid-row:1/4;margin:0;width:100%;background:var(--paper)}.mode-selector-layer>.mode-selector.static-dialog{width:100%;padding:20px}}';
  const variants=[['home-phone',390,false,false],['plan-phone',390,false,false],['plan-editor-phone',390,false,false],['graph-desktop',1280,false,false],['log-jab',390,false,true],['switch-drugs',1280,true,false],['weight-phone',390,false,false],['side-effects-phone',390,false,false],['side-effects-desktop',1280,true,false],['vials-phone',390,false,false],['settings-phone',390,false,false],['app-states-phone',390,false,false],['setup-phone',390,false,false],['plan-day-menu-phone',390,false,false],['log-jab-zone-phone',390,false,false],['all-logs-phone',390,false,false],['side-effects-days-phone',390,false,false],['plan-month-entries-phone',390,false,false]];
  variants.push(['home-phase-days-phone',390,false,false]);
  variants.push(['logs-scroll-phone',390,false,false]);
  variants.push(['home-desktop',1280,false,false],['home-two-desktop',1280,true,false],['all-logs-desktop',1280,false,false],['plan-desktop',1280,false,false],['settings-desktop',1280,false,false]);
  variants.push(...['jabs-desktop','jabs-empty-desktop','weight-desktop','weight-empty-desktop','weight-one-desktop','vials-desktop','vials-empty-desktop','side-effects-empty-desktop','plan-empty-desktop','settings-empty-desktop'].map(name=>[name,1280,false,false]));
  const oralVariants=['add-jab-oral-phone','add-medication-dialog-phone','settings-medications-phone','settings-medications-desktop','supplies-pack-phone','supplies-pack-desktop'];
  variants.push(...oralVariants.map(name=>[name,name.endsWith('desktop')?1280:390,false,false]));
  variants.push(['overview-log-menu-phone',390,false,false],['overview-log-menu-desktop',1280,false,false],['overview-no-plan-phone',390,false,false]);
  variants.push(['settings-your-data-phone',390,false,false],['settings-your-data-desktop',1280,false,false],['delete-account-dialog-phone',390,false,false]);
  variants.push(['supplies-link-jabs-phone',390,false,false],['decimal-comma-phone',390,false,false]);
  variants.push(['home-one-phone',390,false,false]);
  variants.push(['login-email-phone',390,false,false],['login-code-phone',390,false,false],['login-desktop',1280,false,false],['settings-sign-out-phone',390,false,false]);
  variants.push(['all-logs-filter-phone',360,false,false],['calendar-dark-phone',360,false,false]);
  const otherVariants=['supplies-other-desktop','supplies-other-phone','add-supply-other-phone','log-jab-used-phone','edit-jab-used-phone'];
  variants.push(...otherVariants.map(name=>[name,name.endsWith('desktop')?1280:390,false,false]));
  const supportVariants=['support-phone','support-desktop','support-dark-phone','support-dark-desktop','support-details-phone','support-error-phone','support-sent-phone','support-failed-phone','support-limited-phone'];
  variants.push(...supportVariants.map(name=>[name,name.endsWith('desktop')?1280:360,false,false]));
  const emptyMedicineVariants=['supplies-empty-medicine-phone','supplies-empty-medicine-desktop'];
  variants.push(...emptyMedicineVariants.map(name=>[name,name.endsWith('desktop')?1280:390,false,false]));
  const hungerVariants=[
    ['checkin-overview-phone-light',360],['checkin-overview-phone-dark',360],['checkin-overview-phone-390',390],['checkin-overview-desktop',1280],
    ['checkin-overview-3m-phone',360],['checkin-overview-all-phone',360],['checkin-overview-all-desktop',1280],
    ['checkin-jabs-past-phone-light',364],['checkin-jabs-past-phone-dark',364],['checkin-edit-time-not-set-phone',360],['checkin-edit-timed-phone',390],
    ['appetite-all-logs-phone-light',360],['appetite-all-logs-phone-dark',360],['appetite-all-logs-desktop',1280],
    ['appetite-cycle-phone-light',360],['appetite-cycle-phone-dark',360],
    ['weight-goal-no-height-phone',364],['weight-goal-desktop',1280],
    ...['weight','jabs','side-effects'].flatMap(page=>[360,364,390].flatMap(size=>['light','dark'].map(theme=>[`${page}-entries-${size}-${theme}`,size]))),
  ];
  variants.push(...hungerVariants.map(([name,width])=>[name,width,false,false]));
  const dueVariants=[['due-pill-phone-360',360],['due-jab-phone-390',390],['due-group-phone-360',360],['due-group-phone-390',390],['due-group-desktop',1280],['due-expanded-phone-390',390],['due-undo-phone-dark',390],['move-planned-jab-phone',390]];
  variants.push(...dueVariants.map(([name,width])=>[name,width,false,false]));
  const polishVariants=[['due-matched-phone-360',360],['due-matched-phone-390',390],['due-matched-laptop',1280],['due-matched-dark',390],['due-linked-undo',390],['overview-polished-phone-360',360],['overview-polished-phone-390',390],['overview-polished-laptop',1280],['overview-polished-dark',1280]];
  variants.push(...polishVariants.map(([name,width])=>[name,width,false,false]));
  variants.push(...COMPACT_VARIANTS.map(({name,width})=>[name,width,false,false]));
  variants.push(...CHECKIN_VARIANTS.map(({name,width})=>[name,width,false,false]));
  variants.push(...OVERVIEW_VARIANTS.map(({name,width})=>[name,width,false,false]));
  variants.push(...ROUND5_VARIANTS.map(({name,width})=>[name,width,false,false]));
  variants.push(...INACTIVE_VARIANTS.map(({name,width})=>[name,width,false,false]));
  variants.push(...ROW_ACTION_VARIANTS.map(({name,width})=>[name,width,false,false]));
  variants.push(...ROUND7_VARIANTS.map(({name,width})=>[name,width,false,false]));
  variants.push(...ROUND8_VARIANTS.map(({name,width})=>[name,width,false,false]));
  variants.push(...ROUND9_VARIANTS.map(({name,width})=>[name,width,false,false]));
  const coachVariants=[...['empty','rows','expired','error','incoming','following','email','confirm'].flatMap(kind=>[360,390].map(width=>[`coach-${kind}-${width}`,width])),['coach-settings-laptop',1280],['coach-settings-360-dark',360],['coach-settings-390-dark',390]];
  variants.push(...coachVariants.map(([name,width])=>[name,width,false,false]));
  const viewVariants=[...['watch','planning'].flatMap(role=>['home','logs','plan','all-logs','effects'].flatMap(page=>[360,390].map(width=>[`coach-read-${role}-${page}-${width}`,width]))),
    ...['picker','loading','unavailable','connect','cover','switch','detail','checkin-detail'].flatMap(state=>[360,390].map(width=>[`coach-view-${state}-${width}`,width])),
    ...['watch','planning'].flatMap(role=>['home','logs'].map(page=>[`coach-read-${role}-${page}-laptop`,1280])),['coach-read-planning-plan-laptop',1280],['coach-read-watch-home-dark',390]];
  variants.push(...viewVariants.map(([name,width])=>[name,width,false,false]));
  const writeVariants=[...['plan','create','edit','move','occurrences','medication','site','effect','denied','owner-plan','owner-settings','owner-effects'].flatMap(kind=>[360,390].map(width=>[`coach-write-${kind}-${width}`,width])),['coach-write-plan-laptop',1280],['coach-write-plan-dark',390],['coach-write-denied-laptop',1280]];
  variants.push(...writeVariants.map(([name,width])=>[name,width,false,false]));
  const palettes=['light','dark'].map(theme=>`.preview-scroll-theme[data-theme="${theme}"]{${css.match(theme==='light'?/:root\{(color-scheme:light;[^}]+)\}/:/:root\[data-theme="dark"\]\{([^}]+)\}/)[1]}}`).join('');
  const scrollCss=palettes+'.preview-scroll-theme{background:var(--paper);color:var(--text);width:var(--sample-width);max-width:100%;padding:20px;margin:12px auto}.preview-scroll-theme h2,.preview-scroll-theme h3{margin-bottom:12px}.preview-large-text .log-navigation{font-size:22px}';
  // Retire only the named old outputs, preserving any unrelated review files.
  variants.push(...WEIGHT_GRAPH_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...WEIGHT_TREND_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...LISTS_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...MODE_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...REMINDER_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...ACCOUNT_EMAIL_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...OVERVIEW_ALL_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...API_KEYS_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...IMPORT_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...NOTE_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...CONSENT_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...WELLNESS_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...OAUTH_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...SETTINGS_LAYOUT_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...SETTINGS_TAB_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...REPLACE_KEY_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...SETTINGS_FIX_VARIANTS.map(v=>[v.name,v.width,false,false]));
  variants.push(...LINES_VARIANTS.map(v=>[v.name,v.width,false,false]));
  for(const [name] of variants)if(retiredPreview(name)||previewName(name)!==name){
    const old=new URL(`${name}.html`,directory);
    if(existsSync(old)){
      if(!lstatSync(old).isFile())throw new Error(`Expected an ordinary preview file: ${name}`);
      unlinkSync(old);
    }
  }
  // These families have no Reminders section, so they leave its CSS block out.
  if(!only||only==='offline-bar')buildOfflinePreviews(directory,withoutLoadingCss(reviewCss),captureCss);
  if(!only||only==='search-addresses')buildSearchAddressPreviews(fullCss,captureCss);
  if(!only||only==='iu-dosing')buildIUPreviews(fullCss,captureCss);
  if(!only||only==='supply-prices')buildSupplyPricePreviews(fullCss,captureCss);
  if(!only||only==='weight-start')buildWeightStartPreviews(fullCss,captureCss);
  if(!only||only==='weight-sources')buildWeightSourcePreviews(fullCss,captureCss);
  if(!only||only==='medicine-search')buildReferencePreviews(fullCss,captureCss);
  // 375a, 386a, 374a tidy-up: three review pages in ../previews/ beside the seven medicine-search pages.
  if(!only||only==='plan-prefill')buildPlanPrefillPreviews(fullCss,captureCss);
  // 390a, 390b: three more numbered review pages in ../previews/ (test/plan-moves.test.mjs).
  if(!only||only==='plan-moves')buildPlanMovesPreviews(fullCss,captureCss);
  // 391a: seven more numbered review pages in ../previews/ (test/plan-next-doses.test.mjs).
  if(!only||only==='plan-next-doses')buildPlanNextDosesPreviews(fullCss,captureCss);
  // 398a: four more numbered review pages in ../previews/ (test/plan-tidy.test.mjs).
  if(!only||only==='plan-tidy')buildPlanTidyPreviews(fullCss,captureCss);
  // 404a: three more numbered review pages in ../previews/ (test/due-match.test.mjs).
  if(!only||only==='due-match')buildDueMatchPreviews(fullCss,captureCss);
  // overview-day-1 (405c, 407a, 410a, 411a): nine numbered review pages in ../previews/.
  if(!only||only==='overview-day')buildOverviewDayPreviews(fullCss,captureCss);
  // log-dose-1 (438a, 439, 440a): five numbered review pages in ../previews/ (test/log-dose.test.mjs).
  if(!only||only==='log-dose')buildLogDosePreviews(fullCss,captureCss);
  // edit-dose-1 (451a): four numbered review pages in ../previews/ (test/edit-dose.test.mjs).
  if(!only||only==='edit-dose')buildEditDosePreviews(fullCss,captureCss);
  // dose-prefill-1 (454a, 456b): four numbered review pages in ../previews/ (test/dose-prefill.test.mjs).
  if(!only||only==='dose-prefill')buildDosePrefillPreviews(fullCss,captureCss);
  // plan-compare-1 (459a): four numbered review pages in ../previews/ (test/plan-compare.test.mjs).
  if(!only||only==='plan-compare')buildPlanComparePreviews(fullCss,captureCss);
  // planned-decimal-1 (462a): two numbered review pages in ../previews/ (test/planned-decimal.test.mjs).
  if(!only||only==='planned-decimal')buildPlannedDecimalPreviews(fullCss,captureCss);
  // oauth-open-1 (474a, 476a): six numbered review pages in ../previews/ (test/oauth-open.test.mjs).
  if(!only||only==='oauth-open')buildOAuthOpenPreviews(fullCss,captureCss);
  // decimal-fields-1 (467a): two numbered review pages in ../previews/ (test/decimal-fields.test.mjs).
  if(!only||only==='decimal-fields')buildDecimalFieldsPreviews(fullCss,captureCss);
  // dose-options-1 (484, 488): four numbered review pages in ../previews/ (test/dose-options.test.mjs).
  if(!only||only==='dose-options')buildDoseOptionsPreviews(fullCss,captureCss);
  // early-dose-1: four numbered review pages in ../previews/ (test/early-dose.test.mjs).
  if(!only||only==='early-dose')buildEarlyDosePreviews(fullCss,captureCss);
  // dose-link-1: four numbered review pages in ../previews/ (test/dose-link.test.mjs).
  if(!only||only==='dose-link')buildDoseLinkPreviews(fullCss,captureCss);
  // dose-medicine-1: three numbered review pages in ../previews/ (test/dose-medicine.test.mjs).
  if(!only||only==='dose-medicine')buildDoseMedicinePreviews(fullCss,captureCss);
  // coach-link-1: two numbered review pages in ../previews/ (test/coach-link.test.mjs).
  if(!only||only==='coach-link')buildCoachLinkPreviews(fullCss,captureCss);
  // link-details-1: three numbered review pages in ../previews/ (test/link-details.test.mjs).
  if(!only||only==='link-details')buildLinkDetailsPreviews(fullCss,captureCss);
  // zone-short-1: three numbered review pages in ../previews/ (test/zone-short.test.mjs).
  if(!only||only==='zone-short')buildZoneShortPreviews(fullCss,captureCss);
  // overview-zone-1: three numbered review pages in ../previews/ (test/overview-zone.test.mjs).
  if(!only||only==='overview-zone')buildOverviewZonePreviews(fullCss,captureCss);
  // overview-zone-2: three numbered review pages in ../previews/ (test/overview-zone-2.test.mjs).
  if(!only||only==='overview-zone-2')buildOverviewZone2Previews(fullCss,captureCss);
  // plan-zone-1: three numbered review pages in ../previews/ (test/plan-zone.test.mjs).
  if(!only||only==='plan-zone')buildPlanZonePreviews(fullCss,captureCss);
  // plan-edit-zone-1: three numbered review pages in ../previews/ (test/plan-edit-zone.test.mjs).
  if(!only||only==='plan-edit-zone')buildPlanEditZonePreviews(fullCss,captureCss);
  // pdf-report-1: ten numbered review pages in ../previews/report/ (test/report.test.mjs).
  if(!only||only==='report')buildReportPreviews(fullCss,captureCss);
  // Typed amounts: the question under the field (its own stylesheet, amount.css).
  if(!only||only==='amounts')buildAmountPreviews(fullCss,captureCss);
  // settings-fixes-1 (29a): ten numbered review pages in ../previews/settings-fixes-1/ (test/settings-fixes-1.test.mjs).
  if(!only||only==='settings-fixes-1')buildSettingsFixesPreviews(fullCss,captureCss);
  if(!only)buildRecapPreviews(directory,reminderCss(css),captureCss);
  if(!only)buildSignalPreviews(directory,reminderCss(css),captureCss,reminderCss(fullCss));
  if(!only)buildGarminPreviews(directory,reminderCss(fullCss),captureCss);
  // Intervals.icu 1: its family shares the Garmin section and attribution styles, so it inlines the same stylesheet.
  // Intervals.icu 3: the whole-tab Connections pages carry the Settings Reminders tab, so the block follows each body.
  if(!only)buildIntervalsPreviews(directory,fullCss,captureCss);
  // Soft launch: the Intervals.icu card for testers and everyone else, and Overview's All phases.
  if(!only)buildSoftLaunchPreviews(directory,fullCss,captureCss);
  if(!only)buildLoadingPreviews(directory,shellCss.replace(/\/\* Garmin: [\s\S]*?\/\* End Garmin \*\/\n/,''),captureCss);
  for(const [name,width,switching,dialog] of variants){
    if(retiredPreview(name)||only&&!name.startsWith(only))continue;
    const theme=name.endsWith('-dark')||['support-dark-phone','support-dark-desktop','calendar-dark-phone','login-code-phone','settings-sign-out-phone','plan-phone','graph-desktop','side-effects-phone','settings-phone','home-two-desktop','all-logs-desktop','settings-desktop','jabs-desktop','weight-one-desktop','vials-empty-desktop','plan-empty-desktop'].includes(name)?'dark':'light';
    const data=otherVariants.includes(name)?otherSuppliesFixture():oralVariants.includes(name)?oralFixture():name.startsWith('weight')?weightPreviewFixture():['all-logs-phone','all-logs-desktop','all-logs-filter-phone','plan-phone','plan-desktop','calendar-dark-phone','plan-day-menu-phone','plan-month-entries-phone'].includes(name)?calendarLogsFixture():name.startsWith('side-effects')?logsFixture(switching):withLogs(plannerFixture(switching)),crosshair=width===1280?FIXTURE_NOW+5*DAY:null;
    if(name.includes('-empty-')&&!emptyMedicineVariants.includes(name)){
      for(const key of ['jabs','weights','side_effects','feelings','check_ins','vials','plans','occurrence_overrides'])data[key]=[];
      data.settings.height_cm=null;data.settings.goal_weight_kg=null;
    }
    if(name==='weight-one-desktop')data.weights=data.weights.slice(0,1);
    if(name==='home-one-phone')data.weights=data.weights.slice(0,1);
    data.auth_mode='own';
    data.coaching=coachFixture('empty');
    data.account_email=name==='settings-sign-out-phone'?'alex.long.email.address.for.preview@example.test':'alex@example.test';
    if(name==='supplies-link-jabs-phone')data.jabs.slice(0,3).forEach(j=>{j.vial_id=null;});
    if(name==='overview-no-plan-phone'){data.plans=[];data.occurrence_overrides=[];}
    if(name==='vials-phone') {
      data.jabs.push({...data.jabs[0],id:'synthetic-vial-jab',brand_id:'mounjaro',substance_id:'tirzepatide',dose:2.4,vial_id:'synthetic-vial'});
      data.plans.push({...data.plans[0],id:'synthetic-vial-plan',medication_id:'mounjaro',substance_id:'tirzepatide',dose:2.4});
    }
    if(name==='plan-desktop')data.plans=plannerFixture().plans;
    if(name==='plan-phone'||name==='calendar-dark-phone'){data.plans=plannerFixture().plans;data.occurrence_overrides=[{plan_id:'synthetic-plan',original_date:'2030-03-15',scheduled_at:'2030-03-16T16:00:00.000Z',status:'planned'},{plan_id:'synthetic-plan',original_date:'2030-03-22',scheduled_at:null,status:'skipped'}];}
    const draft={...data.plans[0],start_date:'2030-03-15',dose:.6,steps:[{from_date:'2030-03-22',dose:.8}]};
    if(name==='plan-editor-phone')data.jabs.unshift({...data.jabs[0],id:'synthetic-close-jab',occurred_at:'2030-03-13T11:00:00.000Z'});
    const logTab=name.startsWith('jabs-')?'jabs':name.startsWith('all-logs-')?'all-logs':name.startsWith('weight')?'weight':name.startsWith('side-effects')?'effects':name.startsWith('vials')?'vials':name.startsWith('settings')?'settings':null;
    // Compose the second real page as a section only in this static preview.
    const sourcesSection=renderSources(data).replace(/<(\/?)h([123])(?=[\s>])/g,(_,slash,level)=>`<${slash}h${Number(level)+1}`);
    // Settings opens the tab holding the reviewed section (General otherwise).
    const settingsScene=logTab==='settings'?settingsView(data,{now:FIXTURE_NOW,extra:renderTextSettings(data),tab:name.includes('-medications-')?'medicines':name.startsWith('settings-sign-out')?'account':'general'}):null;
    const extra=logTab==='jabs'?renderJabs(data,{now:FIXTURE_NOW}):logTab==='all-logs'?renderAllLogs(data,{now:FIXTURE_NOW,filter:name==='all-logs-filter-phone'?'weight':'all'}):logTab==='weight'?renderWeight(data,{now:FIXTURE_NOW,chartWidth:width<=760?width-40:600,chartHeight:width<=760?202:430})+(width===390?'<p class="fine">Without height, BMI shows: Add your height in Settings to see BMI.</p>':''):logTab==='effects'?renderEffects(data,{now:FIXTURE_NOW}):logTab==='vials'?renderVials(data,{now:FIXTURE_NOW}):logTab==='settings'?settingsScene.html+(width===390||name==='settings-desktop'?sourcesSection:''):null;
    const content=shell(extra??(['plan-phone','plan-desktop','calendar-dark-phone','plan-empty-desktop','plan-month-entries-phone'].includes(name)?renderPlan(data,{now:FIXTURE_NOW,month:'2030-03'}):name==='plan-editor-phone'?renderPlanEditor({...data,plans:[]},{plan:draft,draft:true,now:FIXTURE_NOW,chartWidth:316}):renderHome(data,{now:FIXTURE_NOW,logMenuOpen:name.startsWith('overview-log-menu-'),chartWidth:width<=760?width-40:Math.min(width,1200)-64,range:rangeFor('1m',FIXTURE_NOW,engineJabs(data)),crosshair})),logTab??(name.startsWith('plan-')||name==='calendar-dark-phone'?'plan':'home'),settingsScene?{subnav:settingsNavigation(settingsScene.tab,settingsScene.tabs)}:{})
      .replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
    const reviewContent=name==='home-phone'?content.replaceAll('<details class="all-phases">','<details class="all-phases" open>'):content;
    const addDialog=renderJabForm(data,{now:FIXTURE_NOW,staticOpen:true});
    // 438a: Log dose no longer plans, so the repeat state is a dose logged now that starts a plan 7 days later.
    const planDialog=renderJabForm(data,{now:FIXTURE_NOW,at:FIXTURE_NOW,repeatDays:7,staticOpen:true})
      .replace(/\sid="([^"]+)"/g,' id="$1-plan"').replace(/\b(aria-labelledby|aria-describedby)="([^"]+)"/g,'$1="$2-plan"');
    const weightDialog=renderLogForm('weight',data,{now:FIXTURE_NOW,quick:true,staticOpen:true});
    const siteOptions=`<section class="panel preview-site-options"><h2>Injection site options (static preview)</h2><p class="fine">The native picker uses these headings and options in this order. Every group is shown; nothing folds.</p>${orderedJabSites(data,FIXTURE_NOW).groups.map(group=>`<h3>${escapeHTML(group.label)}</h3><ul>${group.sites.map(site=>`<li>${escapeHTML(siteName(site))}</li>`).join('')}</ul>`).join('')}</section>`;
    const disabled=html=>html.replace(/<(input|select|textarea|button)\b/g,'<$1 disabled').replace(/<(\/?)form\b/g,'<$1div');
    const statePreview=shell(`<header class="page-heading"><h1>App states</h1></header><section class="panel"><h2>Signed out</h2>${renderAppState('signed-out',true)}</section><section class="panel"><h2>Open app offline</h2>${renderAppState('offline',true)}${disabled(renderHome(data,{now:FIXTURE_NOW,chartWidth:width-40,range:rangeFor('1m',FIXTURE_NOW,engineJabs(data))})).replace(/<(\/?)h([123])(?=[\s>])/g,(_,slash,level)=>`<${slash}h${Number(level)+1}`)}</section><section class="panel"><h2>Cold start offline</h2>${renderAppState('offline')}</section>`)
      .replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
    const special=name==='setup-phone'?shell(renderSetup({timezone:'Europe/Copenhagen',time_format:'24',weight_unit:'kg'},{now:FIXTURE_NOW}),'setup'):name==='plan-day-menu-phone'?shell('<header class="page-heading"><h1>Plan</h1></header>'+renderDayView(data,data.jabs[0].occurred_at.slice(0,10),{now:FIXTURE_NOW,staticOpen:true}),'plan'):name==='log-jab-zone-phone'?shell('<header class="page-heading"><h1>Log dose</h1></header>'+addDialog):null;
    const phaseDays=phaseDaysFixture();
    const phasePreview=name==='home-phase-days-phone'?shell('<header class="page-heading"><h1>Overview through the week</h1></header><p class="fine">One synthetic history on two days.</p>'+phaseDays.times.map(at=>`<section class="panel"><h2>${escapeHTML(formatDay(at,phaseDays.data.settings,FIXTURE_NOW,true))}</h2>${renderPhases(phaseDays.data,at)}</section>`).join('')):null;
    const scrollPreview=name==='logs-scroll-phone'?shell('<header class="page-heading"><h1>Logbook menu</h1></header><p class="fine">Synthetic fitting and larger-text states. Arrows overlay the row edges only while it scrolls.</p>'+['light','dark'].flatMap(theme=>[360,390].map(size=>`<section class="preview-scroll-theme" data-theme="${theme}" style="--sample-width:${size}px"><h2>${theme==='light'?'Light':'Dark'} · ${size} px</h2><h3>Fits</h3>${logNavigation('all-entries')}<h3>Larger text · scroll right</h3><div class="preview-large-text">${logNavigation('all-entries').replaceAll('data-hidden-end="false"','data-hidden-end="true"')}</div></section>`)).join(''),'home'):null;
    const oralPreview=name==='add-jab-oral-phone'?shell('<header class="page-heading"><h1>Doses</h1></header>'+addDialog,'jabs'):name==='add-medication-dialog-phone'?shell('<header class="page-heading"><h1>Add medication from a dose</h1></header><div class="preview-jab-states">'+renderMedicationDialog({staticOpen:true})+'<p class="fine">Underlying draft retained below (static review).</p>'+addDialog.replace(/name="dose" required autocomplete="off"(?: value="[^"]*")?/, 'name="dose" value="6" required autocomplete="off"')+'</div>','jabs'):name.startsWith('supplies-pack-')?shell(renderVials(data,{now:FIXTURE_NOW})+renderLogForm('vial',data,{item:data.vials[0],now:FIXTURE_NOW,staticOpen:true}),'vials'):null;
    const deletionPreview=name==='delete-account-dialog-phone'?shell('<header class="page-heading"><h1>Settings</h1></header>'+renderDeleteDialog('account',{staticOpen:true}),'settings'):name.startsWith('settings-your-data-')?settingsPage(data,{now:FIXTURE_NOW,extra:renderTextSettings(data),tab:'account'}):null;
    const polishPreview=name==='supplies-link-jabs-phone'?shell(renderVials(data,{now:FIXTURE_NOW})+renderSupplyLinkDialog(data,data.vials[0],{now:FIXTURE_NOW,selectedIds:[data.jabs[0].id],staticOpen:true}),'vials'):name==='decimal-comma-phone'?shell('<header class="page-heading"><h1>Weight</h1></header>'+renderLogForm('weight',data,{now:FIXTURE_NOW,staticOpen:true}).replace(/(<input name="weight"[^>]*value=")[^"]*/,(_,prefix)=>prefix+'84,9'),'weight'):null;
    const loginPreview=name.startsWith('login-')?renderLogin({step:name==='login-code-phone'?'code':'email',email:name==='login-code-phone'?'alex@example.test':'',preview:true}):null;
    const otherPreview=name.startsWith('supplies-other-')?shell(renderVials(data,{now:FIXTURE_NOW}).replace('<details class="empty-vials">','<details class="empty-vials" open>'),'vials'):name==='add-supply-other-phone'?shell('<header class="page-heading"><h1>Supplies</h1></header>'+renderLogForm('vial',data,{supplyType:'Other',now:FIXTURE_NOW,staticOpen:true}),'vials'):name==='log-jab-used-phone'||name==='edit-jab-used-phone'?shell('<header class="page-heading"><h1>Doses</h1></header>'+renderJabForm(data,{jab:name==='edit-jab-used-phone'?data.jabs.at(-1):null,now:FIXTURE_NOW,staticOpen:true}),'jabs'):null;
    const supportState={...newSupportDraft(),details:collectAppDetails({userAgent:'Mozilla/5.0 (Android) Firefox/135.0',screen:{width,height:width===360?844:900},installed:name==='support-details-phone',theme,timezone:'Europe/Copenhagen'})};
    if(name==='support-details-phone')Object.assign(supportState,{topic:'bug',message:'The Settings link did not open when I tapped it.',includeDetails:true});
    if(name==='support-error-phone')Object.assign(supportState,{topic:'bug',message:'Help',error:'Write at least 10 characters.'});
    if(name==='support-limited-phone')Object.assign(supportState,{topic:'feature',message:'Could the app remember which page I last opened?',error:SUPPORT_LIMITED});
    if(name==='support-sent-phone'||name==='support-failed-phone')supportState.saved={id:'00000000-0000-4000-8000-000000000001',email_state:name==='support-sent-phone'?'sent':'failed',copy_sent:name==='support-sent-phone'};
    const supportPreview=supportVariants.includes(name)?shell(renderSupport(data.account_email,supportState),'support'):null;
    // Keep both states visible together in the existing Supplies layout.
    const emptyMedicinePreview=emptyMedicineVariants.includes(name)?shell(renderVials({...data,vials:data.vials.filter(v=>v.type==='Pen')},{now:FIXTURE_NOW}).replace('<details class="empty-vials">','<details class="empty-vials" open>'),'vials'):null;
    let hungerPreview=null;
    if(hungerVariants.some(([variant])=>variant===name)){
      const daily=appetiteFixture();daily.auth_mode='own';daily.account_email='alex@example.test';
      const viewRange=name==='checkin-overview-3m-phone'?'3m':name.startsWith('checkin-overview-all-')?'All':'1m';
      // Synthetic history only for the range/grouping review pages.
      const observation=(day,index)=>({id:'group-preview-'+day,occurred_at:day+'T10:00:00Z',local_date:day,timezone:daily.settings.timezone,time_not_set:0,feeling:index%3?'Good':'Poor',hunger:index%3?'none':'strong',cravings:'some',readiness:index%3?'high':'low'});
      if(viewRange==='3m')for(let index=0;index<8;index++)daily.check_ins.push(observation(new Date(Date.parse('2030-01-20')+index*7*DAY).toISOString().slice(0,10),index));
      if(viewRange==='All'){
        daily.jabs.push({...daily.jabs[0],id:'long-history-preview',occurred_at:'2027-07-01T10:00:00Z'});
        for(let index=0;index<33;index++){
          if(index%7===4)continue;
          for(const day of [5,19])daily.check_ins.push(observation(new Date(Date.UTC(2027,6+index,day)).toISOString().slice(0,10),day===5?1:index));
        }
      }
      if(name==='weight-goal-no-height-phone')daily.settings.height_cm=null;
      const page=name.startsWith('checkin-overview')?'home':name.startsWith('appetite-all-logs')?'all-logs':name.startsWith('weight')?'weight':name.startsWith('side-effects')||name.startsWith('appetite-cycle')?'effects':'jabs';
      const markup=page==='home'?renderHome(daily,{now:FIXTURE_NOW,chartWidth:width<=760?width-40:1136,label:viewRange,range:rangeFor(viewRange,FIXTURE_NOW,engineJabs(daily))}):page==='all-logs'?renderAllLogs(daily,{now:FIXTURE_NOW}):page==='weight'?renderWeight(daily,{now:FIXTURE_NOW,chartWidth:width<=760?width-40:600,chartHeight:width<=760?202:430}):page==='effects'?renderEffects(daily,{now:FIXTURE_NOW}):renderJabs(daily,{now:FIXTURE_NOW,feelingDate:name.startsWith('checkin-jabs-past')?'2030-03-10':undefined});
      hungerPreview=shell(markup,page).replace(/(<div class="checkin-history">[\s\S]*?)<details><summary>Earlier entries/,'$1<details open><summary>Earlier entries');
      if(name.startsWith('checkin-edit-'))hungerPreview=shell('<header class="page-heading"><h1>Doses</h1></header>'+renderLogForm('checkin',daily,{item:daily.check_ins.find(row=>name.includes('time-not-set')?row.time_not_set:!row.time_not_set),now:FIXTURE_NOW,staticOpen:true}),'jabs');
    }
    let duePreview=null;
    if(polishVariants.some(([variant])=>variant===name)){
      const daily=dueMatchedFixture(),o=dueOccurrences(daily,FIXTURE_NOW)[0],due={};
      if(name==='due-linked-undo'||name.startsWith('overview-polished')){
        daily.occurrence_overrides=[{plan_id:o.plan_id,original_date:o.original_date,scheduled_at:null,status:'done',logged_jab_id:'matched-jab'}];
        if(name==='due-linked-undo')due.receipts=[{kind:'linked',o,jabId:'matched-jab',loggedAt:Date.parse(daily.jabs[0].occurred_at)}];
      }
      duePreview=shell(renderHome(daily,{now:FIXTURE_NOW,chartWidth:width<=760?width-40:1136,due}));
    }
    if(dueVariants.some(([variant])=>variant===name)){
      const daily=dueFixture(name.includes('group')||name.includes('expanded')?'group':name.includes('jab')?'jab':'pill'),due={expanded:name.includes('expanded')};
      const o=dueOccurrences(daily,FIXTURE_NOW)[0];
      if(name.includes('undo'))due.receipts=[{kind:'logged',o,jabId:'synthetic-confirmed'}];
      duePreview=name==='move-planned-jab-phone'?shell('<header class="page-heading"><h1>Plan</h1></header>'+renderMoveForm(daily,o).replace('<dialog id="move-dialog"','<dialog open class="static-dialog" id="move-dialog"'),'plan'):
        shell(renderHome(daily,{now:FIXTURE_NOW,chartWidth:width<=760?width-40:1136,due}));
    }
    let coachPreview=null;
    if(coachVariants.some(([variant])=>variant===name)){
      const kind=name.split('-')[1],state=coachFixture(kind);
      if(kind==='confirm'){state.confirm={text:'Invite morgan@example.test? They will see all your entries and notes after accepting. Read only.'};state.draft={email:'morgan@example.test',shared_name:'Alex',private_label:'Trainer',can_plan:false};}
      const email=coachInviteEmail('morgan@example.test',{shared_name:"O'Neil & Co",expires_at:FIXTURE_NOW+14*86400000},'https://peakfade.test/');
      coachPreview=kind==='email'?`<main><h1>You've been invited to Peakfade</h1><p class="fine">From: Peakfade &lt;login@example.test&gt;<br>To: morgan@example.test<br>Reply-To: support@example.test</p>${email.html_body.replace(/<a href="[^"]+">([^<]+)<\/a>/,'<span data-preview-link>$1</span>')}</main>`:kind==='settings'?settingsPage({...data,coaching:state},{now:FIXTURE_NOW,extra:renderTextSettings(data),tab:'connections'}):shell(kind==='incoming'?renderIncoming(state,data.settings):kind==='following'?'<header class="page-heading"><h1>Settings</h1></header>'+renderFollowing(state):'<header class="page-heading"><h1>Settings</h1></header>'+renderCoachSettings(state,data.settings),'settings');
    }
    let viewPreview=null,viewTitle=null;
    if(viewVariants.some(([variant])=>variant===name)){
      const followed=appetiteFixture(),links=coachFixture().following,row=links.find(r=>r.picker_code==='K4P8'),role=name.includes('-planning-')?'planning':'watch';
      followed.view_context={id:'coach:'+row.id,shared_name:row.shared_name,coach_rename:row.coach_rename,picker_code:row.picker_code,role,link_version:1,subject_revision:0,checked_at:FIXTURE_NOW};
      delete followed.settings.theme;delete followed.settings.setup_completed_at;
      const state=name.startsWith('coach-view-')?name.split('-')[2]:null,page=name.includes('-all-logs-')?'all-logs':name.includes('-logs-')?'jabs':name.includes('-effects-')?'effects':name.includes('-plan-')?'plan':'home';
      const markup=page==='all-logs'?renderAllLogs(followed,{now:FIXTURE_NOW}):page==='effects'?renderRecap(followed,{now:FIXTURE_NOW}):page==='jabs'?renderJabs(followed,{now:FIXTURE_NOW}):page==='plan'?renderPlan(followed,{now:FIXTURE_NOW,month:'2030-03'}):renderHome(followed,{now:FIXTURE_NOW,chartWidth:width<=760?width-40:1136});
      viewPreview=coachView.followedShell(shell(markup,page),followed.view_context,links,false,page==='plan'?followed:null);
      viewTitle=`${({'jabs':'Doses','plan':'Plan','all-logs':'All entries','effects':'Recap'})[page]??'Overview'} · ${coachView.viewedName(followed.view_context)}`;
      if(state==='picker')viewPreview=selectorPreview(viewPreview,selector({links,selected:followed.view_context.id,staticOpen:true}));
      if(['loading','unavailable','connect'].includes(state)){viewPreview=coachView.neutral(state);viewTitle=null;}
      if(state==='cover'){viewPreview=`<div class="static-overlay">${coachView.coverDialog(true)}</div>`;viewTitle=null;}
      if(state==='switch'){viewPreview=shell('<header class="page-heading"><h1>Plan</h1></header>'+coachView.switchConfirmation('My data',coachView.viewedName(row)).replace('<dialog id="view-switch-dialog"','<dialog open class="static-dialog" id="view-switch-dialog"'));viewTitle='Discard unsaved changes?';}
      if(['checkin-detail','detail'].includes(state))viewTitle=`Doses · ${coachView.viewedName(followed.view_context)}`;
      if(state==='checkin-detail')viewPreview=coachView.followedShell(shell('<header class="page-heading"><h1>Doses</h1></header>','jabs'),followed.view_context,links)+coachView.detail(followed,'checkin',followed.check_ins.find(r=>!r.time_not_set).id,{staticOpen:true});
      if(state==='detail')viewPreview=coachView.followedShell(shell('<header class="page-heading"><h1>Doses</h1></header>','jabs'),followed.view_context,links)+coachView.detail(followed,'jab',followed.jabs[0].id,{staticOpen:true});
    }
    if(writeVariants.some(([variant])=>variant===name)){
      const owner=name.includes('-owner-'),d=coachPlanningFixture(owner),links=coachFixture().following,kind=name.replace('coach-write-','').replace(/-(360|390|laptop|dark)$/,'');
      const base=kind==='owner-settings'?settingsPage(d,{now:FIXTURE_NOW,sitesOpen:true,tab:'medicines'}):kind==='owner-effects'?settingsPage(d,{now:FIXTURE_NOW,effectsOpen:true,tab:'medicines'}):shell(renderPlan(d,{now:FIXTURE_NOW,month:'2030-03'}),'plan');
      viewPreview=owner?ownerAttribution(base,d):coachView.followedShell(base,d.view_context,links,false,d);
      if(kind==='owner-settings')viewPreview=viewPreview.replace('<details><summary>My medication ','<details open><summary>My medication ');
      if(kind==='owner-effects')viewPreview=viewPreview.replace('<details><summary>Your effect list</summary>','<details open><summary>Your effect list</summary>');
      viewTitle=owner?'Coach change attribution':`Plan · ${coachView.viewedName(d.view_context)}`;
      let dialog='';
      if(['create','edit'].includes(kind))dialog=coachView.planDialog(d,kind==='edit'?{id:d.plans[0].id}:{},{now:FIXTURE_NOW,staticOpen:true});
      if(kind==='move')dialog=coachView.moveDialog(d,occurrences(d,FIXTURE_NOW,FIXTURE_NOW+60*DAY).find(o=>o.status==='planned'),{staticOpen:true});
      if(kind==='medication')dialog=coachView.medicationDialog(d,'custom-preview',{staticOpen:true});
      if(['site','effect'].includes(kind))dialog=coachView.taxonomyDialog(d,kind==='site'?'sites':'effects',{staticOpen:true});
      if(kind==='occurrences')dialog=coachView.readOnlyMarkup(renderDayView(d,localDate(occurrences(d,FIXTURE_NOW,FIXTURE_NOW+60*DAY).find(o=>o.moved).at,d.settings.timezone),{now:FIXTURE_NOW,staticOpen:true}),true).replace('<div class="dialog-heading">',coachView.banner(d.view_context)+'<div class="dialog-heading">');
      if(dialog)viewPreview=`<div class="preview-scene">${viewPreview}<div class="static-overlay">${dialog}</div></div>`;
      if(kind==='denied')viewPreview=viewPreview.replace(/(<header class="page-heading">[\s\S]*?<\/header>)/,'$1<p class="notice coach-action-notice" role="alert">This action is not available while viewing shared data.</p>');
    }
    let compactPreview=null;
    const compact=COMPACT_VARIANTS.find(variant=>variant.name===name);
    if(compact){
      const sample=compactFixture(),opts={now:FIXTURE_NOW},plan=renderPlan(sample,{...opts,month:'2030-03',showAll:true});
      const pages={weight:()=>renderWeight(sample,{...opts,chartWidth:width<=760?width-40:600,chartHeight:width<=760?202:430}),effects:()=>renderEffects(sample,opts),jabs:()=>renderJabs(sample,opts),checkins:()=>'<header class="page-heading"><h1>Check-in history</h1></header>'+renderCheckIns(sample,{...opts,history:true}),upcoming:()=>plan,month:()=>'<header class="page-heading"><h1>Plan entries</h1></header>'+renderMonthEntries(sample,'2030-03',{...opts,showAll:true}),'all-logs':()=>renderAllLogs(sample,opts),phases:()=>'<header class="page-heading"><h1>All phases</h1></header>'+renderAllPhases({phase:'Rising',phaseStarts:[{phase:'Rising',at:FIXTURE_NOW},{phase:'Peak',at:FIXTURE_NOW+DAY},{phase:'Falling',at:FIXTURE_NOW+2*DAY},{phase:'Low',at:FIXTURE_NOW+4*DAY}],next:{planned:true,at:Date.parse('2030-03-20T16:00:00Z')}},sample.settings,FIXTURE_NOW)};
      const tab={effects:'effects',weight:'weight',jabs:'jabs',checkins:'jabs',upcoming:'plan',month:'plan','all-logs':'all-logs',phases:'home'}[compact.list];
      compactPreview=shell(pages[compact.list](),tab).replace(/(<div class="checkin-history">[\s\S]*?)<details><summary>Earlier entries/,'$1<details open><summary>Earlier entries').replaceAll('<details class="all-phases">','<details class="all-phases" open>');
    }
    const overviewVariant=OVERVIEW_VARIANTS.find(variant=>variant.name===name);
    const checkinVariant=CHECKIN_VARIANTS.find(variant=>variant.name===name);
    const summaryPreview=overviewVariant?shell(renderHome(overviewCorrectionFixture(overviewVariant.kind),{now:OVERVIEW_NOW,chartWidth:width<=760?width-40:1136})):checkinVariant?shell(renderJabs(overviewCorrectionFixture(),{now:OVERVIEW_NOW}),'jabs'):null;
    const rowActions=ROW_ACTION_VARIANTS.find(variant=>variant.name===name);
    const round5=ROUND5_VARIANTS.find(variant=>variant.name===name)??(rowActions?.kind==='plans-actions'?rowActions:null);
    let round5Preview=null;
    if(round5){
      const sample=round5Fixture(round5.kind),opts={now:ROUND5_NOW};
      if(round5.kind.startsWith('weight'))round5Preview=openLists(shell(renderWeight(sample,{...opts,chartWidth:600,chartHeight:430}),'weight'));
      else if(round5.kind.startsWith('plans'))round5Preview=shell(renderPlan(sample,{...opts,month:'2026-11'}),'plan');
      else round5Preview=shell('<header class="page-heading"><h1>Check-in</h1></header>'+renderCheckInForm(sample,{...opts,item:round5.kind==='checkin-edit'?sample.check_ins[0]:null,staticOpen:true}),'jabs');
    }
    const rowActionsPreview=rowActions?.kind==='supply-actions'?shell(renderVials(supplyActionsFixture(),{now:FIXTURE_NOW}),'vials'):rowActions?.kind==='upcoming-actions'?shell(renderPlan(compactFixture(),{now:FIXTURE_NOW,month:'2030-03',showAll:true}),'plan'):null;
    const round7=ROUND7_VARIANTS.find(variant=>variant.name===name);
    const round7Preview=round7?round7.kind==='overview'?shell(renderHome(round7Fixture(),{now:ROUND7_NOW,chartWidth:width<=760?width-40:1136})):shell(renderPlan(round7Fixture(),{now:ROUND7_NOW,month:round7.month}),'plan'):null;
    const round8=ROUND8_VARIANTS.find(variant=>variant.name===name),round8Data=round8?round8Fixture(round8.kind):null;
    const round8Preview=round8?round8.kind==='jabs'?shell(renderJabs(round8Data,{now:ROUND8_NOW}),'jabs'):round8.kind.startsWith('effects')?shell(renderEffects(round8Data,{now:ROUND8_NOW}),'effects'):shell(renderPlan(round8Data,{now:ROUND8_NOW,month:'2026-11'}),'plan'):null;
    const round9=ROUND9_VARIANTS.find(variant=>variant.name===name);let round9Preview=null;
    if(round9){
      const sample=round9Fixture(round9.kind),page=round9.kind==='own-effects'?settingsPage(sample,{now:ROUND9_NOW,effectsOpen:true,renamingEffect:'own-rename',tab:'medicines'}):shell(renderEffects(sample,{now:ROUND9_NOW}),'effects');
      const form=renderLogForm('effect',sample,{now:ROUND9_NOW,staticOpen:true,effectAddOpen:round9.kind==='log-add',effectId:round9.kind==='log-added'?'own-added':'effect-1'})
        .replace(/(<input[^>]*name="time"[^>]*value=")[^"]*/,(_,prefix)=>prefix+'10:15')
        .replace('<option value="2">Moderate','<option value="2" selected>Moderate')
        .replace(/(<textarea name="notes"[^>]*>)/,'$1After breakfast.');
      round9Preview=round9.kind==='own-effects'?page:`<div class="preview-scene">${page}<div class="static-overlay">${form}</div></div>`;
    }
    // 155a: Weight with the 7-day average and 28-day trend shown, or both below their minimums.
    const weightTrend=WEIGHT_TREND_VARIANTS.find(v=>v.name===name);
    // Lines 2type: tablet and 130% text pages for the two divider types.
    const linesVariant=LINES_VARIANTS.find(v=>v.name===name),linesPreview=linesVariant?renderLinesPreview(linesVariant):null;if(linesPreview?.title)viewTitle=linesPreview.title;
    // 166a: a text-scaled variant lays the page out at width / scale CSS px, as zoom does.
    const textScale=(weightTrend??linesVariant)?.scale??1,layoutWidth=width/textScale;
    // 172a: the same fixture's Overview at 130% shows the main navigation at a larger text size.
    const trendData=weightTrend?weightTrendFixture(weightTrend.state):null;
    // 174a: the gated fixture's Wellness page, whose Weight section shows "Not enough entries".
    const trendChart={now:WEIGHT_TREND_NOW,chartWidth:layoutWidth<=760?Math.round(layoutWidth-40):600,chartHeight:layoutWidth<=760?202:430};
    const weightTrendPreview=!weightTrend?null:weightTrend.page==='home'?shell(renderHome(trendData,{now:WEIGHT_TREND_NOW,chartWidth:Math.round(layoutWidth-40),range:rangeFor('1m',WEIGHT_TREND_NOW,engineJabs(trendData))}),'home')
      :weightTrend.page==='wellness'?shell(renderWellness(trendData,trendChart),'wellness'):shell(renderWeight(trendData,trendChart),'weight');
    const weightGraph=WEIGHT_GRAPH_VARIANTS.find(v=>v.name===name);let weightGraphPreview=null;
    if(weightGraph){
      const sample=weightGraphFixture(weightGraph.role),page=shell(renderWeight(sample,{now:WEIGHT_GRAPH_NOW,chartWidth:width<=760?width-40:600,chartHeight:width<=760?202:430,crosshair:'weight-selected'}),'weight');
      weightGraphPreview=weightGraph.role==='self'?page:coachView.followedShell(page,sample.view_context,[],false);
    }
    const lists=LISTS_VARIANTS.find(v=>v.name===name);let listsPreview=null;
    if(lists){
      const sample=listsFixture(lists.kind==='coach-watch'?'watch':lists.kind==='coach-planning'?'planning':'self'),opts={now:LISTS_NOW},kind=lists.kind;
      if(kind.startsWith('settings'))listsPreview=settingsPage(sample,{...opts,effectsOpen:kind!=='settings-closed',renamingEffect:kind==='settings-rename'?'own-one':null,tab:'medicines'});
      else if(kind==='entries')listsPreview=shell(renderAllLogs(sample,{...opts,month:'2026-11',date:'2026-11-14'}),'all-entries');
      else if(kind==='recap-picker')listsPreview=`<div class="preview-scene">${shell(renderRecap(sample,opts),'recap')}<div class="static-overlay">${renderRecapPicker(sample,{...opts,staticOpen:true})}</div></div>`;
      else if(kind.startsWith('plan')||kind.startsWith('coach')){
        listsPreview=shell(renderPlan(sample,{...opts,month:'2026-11',selectedDay:'2026-11-14'}),'plan');
        if(kind==='plan-open')listsPreview=openLists(listsPreview.replace('data-plans-all="4" aria-controls="plans-list" aria-expanded="false">Show all 4','data-plans-all="4" aria-controls="plans-list" aria-expanded="true">Show fewer'));
        if(kind.startsWith('coach'))listsPreview=coachView.followedShell(listsPreview,sample.view_context,[],false,sample);
      }else{
        listsPreview=shell(renderJabs(sample,opts),'jabs');
        if(kind==='jabs-open')listsPreview=openLists(listsPreview);
        if(kind.startsWith('effect-form'))listsPreview=`<div class="preview-scene">${listsPreview}<div class="static-overlay">${renderLogForm('effect',sample,{...opts,staticOpen:true,effectAddOpen:kind==='effect-form-add'})}</div></div>`;
      }
    }
    const mode=MODE_VARIANTS.find(v=>v.name===name),modePreview=mode?renderModePreview(mode):null;if(modePreview?.title)viewTitle=modePreview.title;
    const reminder=REMINDER_VARIANTS.find(v=>v.name===name),reminderPreview=reminder?renderReminderPreview(reminder):null;
    const accountVariant=ACCOUNT_EMAIL_VARIANTS.find(v=>v.name===name)??INACTIVE_VARIANTS.find(v=>v.name===name),accountPreview=accountVariant?(name.startsWith('inactive-')?renderInactivePreview(accountVariant):renderAccountPreview(accountVariant)):null;
    const allVariant=OVERVIEW_ALL_VARIANTS.find(v=>v.name===name),allPreview=allVariant?renderOverviewAllPreview(allVariant):null;
    const keysVariant=API_KEYS_VARIANTS.find(v=>v.name===name),keysPreview=keysVariant?renderApiKeysPreview(keysVariant):null;
    const importVariant=IMPORT_VARIANTS.find(v=>v.name===name),importPreview=importVariant?renderImportPreview(importVariant):null;
    const oauthVariant=OAUTH_VARIANTS.find(v=>v.name===name),oauthPreview=oauthVariant?renderOAuthPreview(oauthVariant):null;
    const noteVariant=NOTE_VARIANTS.find(v=>v.name===name),notePreview=noteVariant?renderNotePreview(noteVariant):null;
    const consentVariant=CONSENT_VARIANTS.find(v=>v.name===name),consentPreview=consentVariant?renderConsentPreview(consentVariant):null;
    const wellnessVariant=WELLNESS_VARIANTS.find(v=>v.name===name),wellnessPreview=wellnessVariant?renderWellnessPreview(wellnessVariant):null;
    // Replace key and Settings fixes review states share the Settings review slot (same clock and formatting).
    const replaceKeyVariant=REPLACE_KEY_VARIANTS.find(v=>v.name===name),settingsFixVariant=SETTINGS_FIX_VARIANTS.find(v=>v.name===name);
    const settingsLayoutVariant=[...SETTINGS_LAYOUT_VARIANTS,...SETTINGS_TAB_VARIANTS].find(v=>v.name===name)??replaceKeyVariant??settingsFixVariant,settingsLayoutPreview=replaceKeyVariant?renderReplaceKeyPreview(replaceKeyVariant):settingsFixVariant?renderSettingsFixPreview(settingsFixVariant):settingsLayoutVariant?renderSettingsLayoutPreview(settingsLayoutVariant):null;
    const scene=(linesPreview?.html??settingsLayoutPreview??wellnessPreview??consentPreview??notePreview??oauthPreview??importPreview??keysPreview??allPreview??accountPreview??reminderPreview??modePreview?.html??listsPreview??weightTrendPreview??weightGraphPreview??viewPreview??coachPreview??round9Preview??round8Preview??round7Preview??rowActionsPreview??round5Preview??summaryPreview??compactPreview??duePreview??hungerPreview??emptyMedicinePreview??supportPreview??otherPreview??loginPreview??polishPreview??deletionPreview??oralPreview??scrollPreview??phasePreview??special??(name==='app-states-phone'?statePreview:dialog?`<div class="preview-scene">${reviewContent}<div class="static-overlay"><div class="preview-jab-states">${addDialog}${planDialog}${weightDialog}${siteOptions}</div></div></div>`:reviewContent))
      .replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHTML(pageTitle(viewTitle??scene.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1],viewTitle?'':scene.includes('data-form="setup"')?'setup':scene.includes('data-step="email"')?'login':''))}</title><style>:where([data-preview-link]){text-decoration:underline}${signalCss(reminderCss(css,scene),scene)}${captureCss}${name==='logs-scroll-phone'?scrollCss+'main{padding-left:0;padding-right:0}main>.page-heading,main>p,main>footer{margin-left:20px;margin-right:20px}':''}</style></head><body><div class="preview-frame" style="--preview-width:${textScale===1?width:Number(layoutWidth.toFixed(2))}px${textScale===1?'':`;zoom:${textScale}`}"><div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark theme':'Light theme'} · ${width} px${textScale===1?'':` · ${Math.round(textScale*100)}% text size (zoom ${textScale})`} · ${linesVariant?linesVariant.date:wellnessVariant?'18 Nov 2026':settingsLayoutVariant?'16 Nov 2026':oauthVariant?'16 Nov 2026':importVariant?'16 Nov 2026':keysVariant?'16 Nov 2026':allVariant?'13 Nov 2026':accountVariant?'16 Nov 2026':weightTrend?'21 Nov 2026':mode||lists||weightGraph||round9||round8||round7?'14 Nov 2026':overviewVariant||checkinVariant||round5?'13 Nov 2026':'14 Mar 2030'}</div>${scene}</div></body></html>`;
    // Preserve frozen legacy line layouts. Added review families also exclude
    // rules with absent required descendant classes/IDs. Body bytes stay intact.
    const output=linesVariant||settingsLayoutVariant||wellnessVariant||noteVariant||oauthVariant||importVariant||keysVariant||allVariant||accountVariant||reminder||mode||lists||weightTrend||weightGraph||compact||overviewVariant||checkinVariant||round5||rowActions||round7||round8||round9?formatReviewPreview(html,{requiredTokens:!!(linesVariant||settingsLayoutVariant||wellnessVariant||noteVariant||oauthVariant||importVariant||keysVariant||allVariant||accountVariant||reminder||mode||lists||weightTrend||weightGraph||round5||rowActions||round7||round8||round9)}):html;
    writeFileSync(new URL(`${previewName(name)}.html`,directory),output);console.log(`Generated preview/${previewName(name)}.html (${width}px, inline CSS/SVG, no JavaScript)`);
  }
}
// node scripts/preview.mjs builds every page; --only=NAME builds one family (for example --only=overview-day).
if(process.argv[1]===fileURLToPath(import.meta.url))buildPreviews({only:process.argv.find(arg=>arg.startsWith('--only='))?.slice(7)??''});
