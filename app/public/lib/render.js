import { listRemainder } from './list-disclosure.js';
import { renderMedicinesAndLists, settingsTabs, settingsNavigation } from './settings-ui.js';
export { SETTINGS_TABS, settingsRoute, settingsHref, settingsNavigation, showSettingsTab } from './settings-ui.js';
import { renderDoseNotes } from './coach-notes.js';
import { BRAND } from './brand.js';
import { mailLink, TIP_URL, externalLink as ext } from './support.js';
export { pageTitle } from './brand.js';
import { doseUnit, levelText, medicationUnit, PAINS, DEFAULT_SITES, jabRoute, hasLevel } from './catalog.js';
import { componentsOf, doseComponents, expandDoses, pairedDose } from './composition.js';
import { medicationSelect, doseLabel, dosePreview, pkFields, customMedicationFields } from './medication-ui.js';
import { jabTiming } from './jab-flow.js';
import { repeatPlanHTML, plannedFill, plannedFillLine, plannedTimeHTML, plannedLinkHTML, lastAmount } from './jab-controller.js';
import { summary, DAY } from './engine.js';
import { entryStamp, entrySettings, nativeInput, timeFields, zoneSelect } from './entry-time.js';
import { mg, keepMg, escapeHTML as e, renderChart, renderReadout, renderKey, rangeFor } from './chart.js';
import { formatTime, localInput, formatDay, formatClock } from './time.js';
import { shortZone } from './entry-time.js';
import { occurrences, PROJECTION_DAYS, UPCOMING_DAYS } from './planner.js';
import { graphData, doseTime, zoneName, renderNext, renderPhases, activePlans, renderPlanLine, planHref, renderLastDays, decimalMark, decimalText } from './planner-ui.js';
import { loggedDoseAmount, logNavigation, weightSettings, profileSettings, renderHomeWeight, homeWeightSources, exportSettings, penField, usedSupplyField, renderFeelings, renderOverviewLogMenu, renderEffects, renderOwnEffects } from './logs-ui.js';

import { renderDueCard } from './due-ui.js';
import { reportSettings } from './report-ui.js';
import { renderCoachSettings } from './coach-ui.js';
import { renderReminders } from './reminders-ui.js';
import { renderAccountEmail } from './account-email-ui.js';
import { renderKeySettings } from './api-keys-ui.js';
import { renderMetricSettings,overviewBodyStatusView } from './metric-ui.js';
import { renderGarminSettings } from './garmin-ui.js';
import { detailSource, renderIntervalsSettings, titleLines } from './intervals-ui.js';
import { english } from './i18n/translator.js';
import { i18nOf, routeLabel, painLabel, siteName, areaLabel, codeOption, occurrenceLabel } from './i18n/labels.js';
export function engineJabs(data) { return expandDoses(data,data.jabs).filter(j=>hasLevel(data.substances.find(s=>s.id===j.substance))); }
export function rotation(data, now) {
  const taken = data.jabs.filter(j => Date.parse(j.occurred_at) <= now).sort((a,b) => Date.parse(b.occurred_at)-Date.parse(a.occurred_at)), last = taken[0];
  const active = data.sites.filter(s => s.active).sort((a,b) => a.position-b.position || a.name.localeCompare(b.name));
  // 484: a dose without a site changes no rotation; the last one with a site decides.
  const sited = taken.find(j => j.site_id != null);
  const index = active.findIndex(s => s.id === sited?.site_id);
  const oral=last&&jabRoute(data,last)==='By mouth';
  return { last, lastSite: oral?null:data.sites.find(s => s.id === sited?.site_id), next: !oral&&active.length ? active[(index + 1) % active.length] : null, active };
}
const SITE_AREAS=[...new Set(DEFAULT_SITES.map(name=>name.split(' ')[0]))];
// The area code of a site, read from its stored name: a default site's own, or the first word
// of a name a person typed, in the stored words or in the area names of their language.
export function siteArea(name,i18n=english) {
  const words=name.trim().split(/\s+/),first=words[0].toLowerCase();
  return words.length>1?SITE_AREAS.find(area=>area.toLowerCase()===first)??SITE_AREAS.find(area=>areaLabel(area,i18n).toLowerCase()===first)??'Other':'Other';
}
export function orderedJabSites(data,now,savedId) {
  const i18n=i18nOf(data),siteAreaOf=site=>siteArea(site.name,i18n);
  const {active}=rotation(data,now);
  const lastJab=[...data.jabs].filter(j=>jabRoute(data,j)!=='By mouth'&&Date.parse(j.occurred_at)<=now&&active.some(s=>s.id===j.site_id)).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at))[0];
  const last=active.find(s=>s.id===lastJab?.site_id),saved=data.sites.find(s=>s.id===savedId);
  const available=[...active];if(saved&&!available.some(s=>s.id===savedId))available.push(saved);
  available.sort((a,b)=>a.position-b.position||a.name.localeCompare(b.name));
  const areas=[...new Set(available.map(siteAreaOf))].filter(area=>area!=='Other');
  const preferred=last&&siteAreaOf(last);
  if(preferred&&preferred!=='Other'){areas.splice(areas.indexOf(preferred),1);areas.unshift(preferred);}
  const groups=last?[{label:i18n.t('values.area.lastUsed'),sites:[last]}]:[];
  for(const area of [...areas,'Other']){
    const sites=available.filter(s=>s.id!==last?.id&&siteAreaOf(s)===area);
    if(sites.length)groups.push({label:areaLabel(area,i18n),sites});
  }
  return {groups,sites:groups.flatMap(group=>group.sites),lastId:last?.id};
}
export function thresholdVisible(data,substance,now) {
  const plans=(data.plans??[]).filter(p=>componentsOf(data,p).includes(substance));
  if(!plans.length)return true;
  const scoped={...data,plans};
  const next=occurrences(scoped,now,now+UPCOMING_DAYS*DAY).some(o=>o.status==='planned'&&o.at!=null&&o.at>=now);
  if(!next)return true;
  const latest=engineJabs(data).filter(j=>j.substance===substance&&j.at<=now).reduce((at,j)=>Math.max(at,j.at),-Infinity);
  // Search the supplied plan history in the planner's permitted window sizes.
  // Include moved-in dates, and preserve linked/revision suppression rules.
  const first=Math.min(...plans.map(p=>Date.parse(p.start_date)-DAY),...(data.occurrence_overrides??[]).filter(o=>plans.some(p=>p.id===o.plan_id)&&o.scheduled_at).map(o=>Date.parse(o.scheduled_at)));
  for(let end=now;end>=first;) {
    const start=Math.max(first,end-PROJECTION_DAYS*DAY);
    if(occurrences(scoped,start,end).some(o=>o.status==='planned'&&o.at!=null&&o.at>latest&&o.at<now&&!o.logged_jab_id))return true;
    end=start-1;
  }
  return false;
}
// 420a: each level medicine card shows its own newest dose (with its own site),
// whatever was logged later, including a usage-only medicine.
export function newestDose(data,substance,now) {
  return data.jabs.filter(j=>componentsOf(data,j).includes(substance)&&Date.parse(j.occurred_at)<=now).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at))[0]??null;
}
// Where a logged dose went: "By mouth", or its site's name, undefined without one.
const doseSite=(data,jab)=>jabRoute(data,jab)==='By mouth'?routeLabel('By mouth',i18nOf(data)):siteName(data.sites.find(s=>s.id===jab.site_id),i18nOf(data));
function lastJabLine(data,last,now) {
  if(!last)return '';
  const at=Date.parse(last.occurred_at),settings=entrySettings(last,data.settings);
  const site=doseSite(data,last)??'';
  return `<p class="last-jab-line"><span class="jab-summary-unit">${i18nOf(data).th('overview.level.lastDose',{},{dose:pairedDose(data,last,mg(last.dose,medicationUnit(data,last))),name:keepMg(data.choices.find(m=>m.id===(last.brand_id??last.custom_id))?.name??'')})}</span><span class="jab-summary-break"> · </span><span class="jab-summary-details"><span class="jab-summary-unit">${e(formatDay(at,settings,now,true))} ${e(formatClock(at,settings))} ${e(shortZone(at,settings.timezone))}</span>${site?`<span class="jab-summary-unit"><span class="jab-summary-separator" aria-hidden="true"> · </span>${e(site)}</span>`:''}</span></p>`;
}
// 411a: the per-medicine "This week · last 7 days" strips (usageWeek, renderUsageWeek)
// are replaced by Overview's one Last 7 days row (planner-ui renderLastDays).
// overview-zone-2: the next dose is on its plan's clock and names that zone when the account's clock shows another time then.
export function renderUsage(data,now) {
  const next=occurrences(data,now,now+UPCOMING_DAYS*DAY).filter(o=>o.status==='planned');
  const medicines=data.substances.filter(s=>!hasLevel(s)&&(data.jabs.some(j=>componentsOf(data,j).includes(s.id))||(data.plans??[]).some(p=>componentsOf(data,p).includes(s.id))));
  const i18n=i18nOf(data),{th}=i18n;
  return medicines.length?`<section class="usage-medicines" aria-label="${th('overview.usage.label')}"><p class="fine">${th('overview.usage.note')}</p><div class="levels-grid">${medicines.map(s=>{
    const last=[...data.jabs].filter(j=>componentsOf(data,j).includes(s.id)&&Date.parse(j.occurred_at)<=now).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at))[0];
    const planned=next.find(o=>o.substance===s.id||o.substance_id===s.id||o.custom_id===s.id||componentsOf(data,{medication_id:o.medication_id}).includes(s.id));
    return `<article class="level-card"><h3>${e(keepMg(s.name))}</h3><p class="fine">${e(routeLabel(s.route,i18n))}</p><p>${last?`${th('overview.usage.lastDose',{},{dose:pairedDose(data,last,mg(last.dose,doseUnit(s)))})} · ${entryStamp(last,data.settings,'jab',i18n.t)}`:th('overview.usage.noDose')}</p><p>${planned?`<a href="${planHref(data,planned)}">${th('overview.usage.nextDose',{},{dose:pairedDose(data,planned,mg(planned.dose,doseUnit(s))),time:planned.at==null?occurrenceLabel('Clock-change time unavailable',i18n):formatTime(planned.at,{...data.settings,timezone:planned.timezone})+zoneName(planned.at,planned.timezone,data.settings.timezone)})}</a>`:th('overview.usage.noPlan')}</p>${planned?renderDoseNotes(data,planned,{add:false}):''}</article>`;
  }).join('')}</div></section>`:'';
}
// Footer. Peakfade is published under AGPL-3.0 at public launch (owner decision 191a);
// the repository link works from then. The name and logo stay outside the licence.
export const REPOSITORY = 'https://github.com/CrankAddict/peakfade';
export function footer(signedIn=true,{th}=english) {
  return '<footer><p>'+th('shell.footer.notAdvice')+'</p><p class="footer-links"><span>'+th('shell.footer.free')+'</span>' + ext('https://www.gnu.org/licenses/agpl-3.0.html', th('shell.footer.licence')) + ext(REPOSITORY, th('shell.footer.sourceCode')) + '<span><a href="#sources/your-data">'+th('shell.footer.dataInEU')+'</a></span>'+(signedIn?'<span><a href="#support">'+th('shell.footer.support')+'</a></span>':'')+mailLink+ext(TIP_URL,th('shell.footer.tip'))+ext('https://peakfade.com/calculators/',th('shell.footer.calculators'))+ext('https://peakfade.com/privacy',th('shell.footer.privacy'))+ext('https://peakfade.com/terms',th('shell.footer.terms'))+'</p></footer>';
}
const MENU=[['home','shell.menu.overview'],['doses','shell.menu.logbook'],['plan','shell.menu.plan'],['settings','shell.menu.settings']];
export function shell(content, tab = 'home', {signedIn=true,subnav='',i18n=english}={}) {
  const {th}=i18n;
  const logs=['all-entries','jabs','wellness','weight','recap','vials'].includes(tab);
  if(['jabs','wellness','weight','recap','vials','settings'].includes(tab)||(tab==='plan'&&content.includes('class="month-grid"')))content=`<div class="page-layout page-${tab}">${content}</div>`;
  return `<div class="app-shell"><header class="sidebar"><div class="header-inner"><a href="#home" class="brand">${BRAND.logo}<span>${e(BRAND.name)}</span></a><nav aria-label="${th('shell.menu.label')}">${MENU.map(([id,key]) => `<a href="#${id}" ${tab===id||id==='doses'&&logs||id==='settings'&&['sources','support','report'].includes(tab)?'aria-current="page"':''}>${th(key)}</a>`).join('')}</nav></div></header><main><div class="main-body">${logs?logNavigation(tab,i18n):''}${subnav}${content}</div>${footer(signedIn,i18n)}</main></div>`;
}
export function renderHome(data, opts = {}) {
  const now = opts.now ?? Date.now(), jabs = engineJabs(data).filter(j => j.at <= now);
  const range = opts.range ?? rangeFor('1m', now, jabs), crosshair = opts.crosshair ?? null;
  const { substances, planned } = graphData(data, now, range.end);
  const usage=renderUsage(data,now);
  // Body status 3 (142a): today's Body status line opens today's day pop-up.
  const bodyStatus=overviewBodyStatusView(data,{now});
  // Garmin: one line under the title while the weight or today's Body status uses a Garmin value;
  // the Intervals.icu line (179) follows the same rule.
  const lines=titleLines(data,homeWeightSources(data,{now}),bodyStatus);
  const i18n=i18nOf(data),{th,tn}=i18n;
  const demo=data.reviewer_demo?`<p class="fine">${th('overview.demo')}</p>`:'';
  const title=lines||demo?`<div class="heading-title"><h1>${th('overview.title')}</h1>${lines}${demo}</div>`:`<h1>${th('overview.title')}</h1>`;
  // 430a: two columns, each stacking from the top. Left (.home-levels): Now, then the
  // check-in; right (.home-side): the phase card(s), then Last 7 days. The markup follows
  // that reading order; below 1000 px styles.css shows the phone order (434a) Now, phase
  // card(s), check-in, Last 7 days with `order`. Without a phase card (no level medicine,
  // or one only planned) the check-in follows Last 7 days on the right: the columns
  // balance better.
  const checkIn=renderFeelings(data,{now,overview:true});
  const phases=substances.length?renderPhases(data,now,{phasesOpen:opts.phasesOpen}):'',card=phases.includes('<article class="phase-row">');
  return `<header class="page-heading overview-heading">${title}${data.view_context?'':`<div class="overview-actions"><button class="primary" data-action="log">${th('overview.logDose')}</button>${renderOverviewLogMenu(opts.logMenuOpen,i18n)}</div>`}</header>
  <div id="due-card-slot">${data.view_context?'':renderDueCard(data,{now,...opts.due})}</div>
  <div class="home-summary${!substances.length?' usage-only':''}"><div class="home-levels">
  <section class="levels" aria-labelledby="level-now"><div class="level-heading"><h2 id="level-now">${th('overview.now')}</h2>${renderHomeWeight(data,{now})}</div>${bodyStatus.html}${substances.length ? `<div class="levels-grid">${substances.map(s => {
    const stat = summary(jabs, s.id, now, s);
    const days=Math.round(stat.daysBelow10);
    return `<article class="level-card"><h3>${e(keepMg(s.name))}</h3><p class="amount">${mg(levelText(stat.level,s),`<span>${doseUnit(s)}</span>`)}</p>${stat.peak?`<p>${th('overview.level.percent',{b:html=>`<strong>${html}</strong>`},{percent:stat.percent.toFixed(0)})}</p>${thresholdVisible(data,s.id,now)?`<p class="threshold-note">${e(stat.daysBelow10===0?i18n.t('overview.level.atThreshold'):days<1?i18n.t('overview.level.belowSoon'):tn('overview.level.belowIn',days))}</p>`:''}`:`<p>${th('overview.level.noDoses')}</p>`}${s.warning ? `<p class="fine">${e(s.warning)}</p>` : ''}${lastJabLine(data,newestDose(data,s.id,now),now)}</article>`;
  }).join('')}</div>` : usage?'':`<div class="empty${!opts.choosePerson&&!data.view_context?' overview-first-use':''}"><h3>${th('overview.empty.title')}</h3>${opts.choosePerson?`<p>${th('overview.empty.choosePerson')}</p>`:data.view_context?'':`<p>${th('overview.empty.start')}</p>`}</div>`}${renderNext({...data,plans:(data.plans??[]).filter(p=>componentsOf(data,p).some(id=>hasLevel(data.substances.find(s=>s.id===id))))},now)}${activePlans(data,now).length?`<p class="fine open-plan"><a href="#plan">${th('overview.plan.open')}</a></p>`:''}${usage}${activePlans(data,now).length?'':(data.view_context?`<p class="fine"><a href="#plan">${th('overview.plan.view')}</a></p>`:`<p class="fine"><a href="#plan/new">${th('overview.plan.new')}</a></p>`)}</section>
  ${card?checkIn:''}</div><div class="home-side">${phases}${renderLastDays(data,now)}${card?'':checkIn}</div></div>
  ${!substances.length?'':`<section class="panel graph-panel"><div class="section-heading"><h2>${th('overview.graph.title')}</h2></div>
  <div id="readout" class="readout" aria-live="polite">${renderReadout(crosshair ?? now,jabs,substances,data.settings,planned,i18n.t)}</div>
  ${renderKey(substances,data.settings,{say:i18n.t})}
  <div id="chart" class="chart" tabindex="0" role="group" aria-label="${th('common.inspectChart')}">${renderChart({ jabs, planned, substances, now, ...range, width: opts.chartWidth ?? 700, settings: data.settings, crosshair, say: i18n.t, doseTime: doseTime(data.settings) })}</div>
  <div class="chart-tools"><button data-action="pan-left" aria-label="${th('overview.graph.earlier')}">←</button><label class="scrubber">${th('overview.graph.range')}<input id="pan" type="range" min="-100" max="100" value="0" aria-label="${th('overview.graph.pan')}"></label><button data-action="pan-right" aria-label="${th('overview.graph.later')}">→</button><button data-action="zoom-out" aria-label="${th('overview.graph.zoomOut')}">−</button><button data-action="zoom-in" aria-label="${th('overview.graph.zoomIn')}">＋</button></div>
  <div class="range-buttons" aria-label="${th('overview.graph.ranges')}">${RANGES.map(([r,key]) => `<button data-range="${r}" aria-pressed="${(opts.label ?? '1m')===r}">${th(key)}</button>`).join('')}</div>
  <p class="fine">${th('overview.graph.includes')}</p><p class="fine">${th('overview.graph.estimate')}</p></section>`}`;
}
// The range buttons by their stored code; the button shows its label.
const RANGES=[['2w','overview.graph.range2w'],['1m','overview.graph.range1m'],['3m','overview.graph.range3m'],['All','overview.graph.rangeAll']];
export function renderJabs(data,{now=Date.now(),feelingDate,renamingEffect=null}={}) {
  const jabs=[...data.jabs].sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)||a.id.localeCompare(b.id));
  // i18n-3-3: the Doses tab through the catalog (logbook.doses.*), with the row stamp's `say`.
  const i18n=i18nOf(data),{th}=i18n;
  const row=j=>{
    const site=e(doseSite(data,j)),pain=jabRoute(data,j)!=='By mouth'&&j.pain?`<span class="entry-unit">${e(painLabel(j.pain,i18n))}</span>`:'';
    const details=[site,pain,j.notes?`<span class="notes">${e(keepMg(j.notes))}</span>`:''].filter(Boolean).join(' · ');
    return `<article class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><h2>${e(keepMg(data.choices.find(m => m.id === (j.brand_id ?? j.custom_id))?.name))} ${loggedDoseAmount(data,j,j.dose)}</h2><p class="entry-date">${entryStamp(j,data.settings,'jab',i18n.t)}</p></div>${details?`<p class="entry-details muted">${details}</p>`:''}</div><div class="row-actions"><button data-edit="${e(j.id)}">${th(data.view_context?'common.viewDetails':'common.edit')}</button><button data-delete="${e(j.id)}">${th('common.delete')}</button></div></article>`;
  };
  return `<header class="page-heading"><div><h1>${th('logbook.doses.title')}</h1><p class="muted">${i18n.tn('counts.entry',data.jabs.length)}</p></div><button class="primary" data-action="log">${th('overview.logDose')}</button></header>${renderPlanLine(data,now)}${renderEffects(data,{now})}<section class="panel jab-history"><h2>${th('logbook.doses.entries')}</h2>${jabs.length ? jabs.slice(0,5).map(row).join('')+(jabs.length>5?listRemainder('jab-entries-more',jabs.length,jabs.slice(5).map(row).join(''),{i18n}):'') : `<div class="empty"><h3>${th('logbook.doses.none')}</h3>${data.view_context?'':`<p>${th('logbook.doses.start')}</p>`}</div>`}</section>`;
}
const selected = (a,b) => a===b ? ' selected' : '';
const THEMES=[['system','settings.display.themeSystem'],['light','settings.display.themeLight'],['dark','settings.display.themeDark']];
export function installBody(state='hint',{th}=english) {
  if(state==='installed')return '<p>'+th('settings.install.installed')+'</p>';
  if(state==='ready')return '<p class="muted">'+th('settings.install.window')+'</p><button class="primary" data-install-app="prompt">'+th('settings.install.button')+'</button>';
  return '<p class="fine">'+th('settings.install.hint')+'</p>';
}
export function installSettings(state='hint',i18n=english) {
  return '<section class="panel"><h2>'+i18n.th('settings.install.title')+'</h2><div id="install-app">'+installBody(state,i18n)+'</div></section>';
}
export function settingsSources({th}=english) {
  return '<section class="panel settings-sources"><a href="#sources/medicine-values">'+th('medicines.sourcesLink')+'</a></section>';
}
// Settings tabs, each section in the order the tab lists it: General (Time &
// display, Profile, Install Peakfade), Reminders, Medicines (Medicines and lists),
// Connections (Garmin, Measurements and sources, Keys and AI connections,
// Coaching), Report (Report for your doctor or coach) and Account (Account, Your
// data, Support). Every tab the viewer has is on the page and all but the open one
// are hidden, so a section fill or rebind finds its section on any tab. A tab
// without content is left out.
export function settingsView(data,{tab='general',now=Date.now(),sitesOpen=false,effectsOpen=false,renamingEffect=null,install='hint',extra='',locale,i18n=i18nOf(data)}={}) {
  const {th}=i18n,owner=!data.view_context;
  const parts={
    general:owner?`<section class="panel settings-display"><h2>${th('settings.display.title')}</h2><form data-form="settings">${zoneSelect(data.settings.timezone,{at:now,label:th('settings.display.timeZone')})}<label>${th('settings.display.timeFormat')}<select name="time_format"><option value="24"${selected(data.settings.time_format,'24')}>${th('settings.display.time24')}</option><option value="12"${selected(data.settings.time_format,'12')}>${th('settings.display.time12')}</option></select></label><label>${th('settings.display.theme')}<select name="theme">${THEMES.map(([value,key])=>`<option value="${value}"${selected(data.settings.theme??'system',value)}>${th(key)}</option>`).join('')}</select></label>${weightSettings(data,i18n)}<button class="primary">${th('settings.display.save')}</button></form></section>${profileSettings(data,now,locale,i18n)}${installSettings(install,i18n)}`:'',
    reminders:renderReminders(data,{now,i18n}),
    medicines:renderMedicinesAndLists(data,{sitesOpen,effectsOpen,renamingEffect,sources:settingsSources(i18n),extra,locale,i18n}),
    // i18n-3-8: the Connections tab's sections, and the reviewer demo account's note, through the catalog.
    connections:owner?(data.reviewer_demo?`<section class="panel"><h2>${th('settings.demo.title')}</h2><p>${th('settings.demo.text')}</p></section>`:renderGarminSettings(data,{now,ui:data.garmin_ui,i18n})+renderIntervalsSettings(data,{now,ui:data.intervals_ui,i18n}))+renderMetricSettings(data,{now,i18n})+(data.api_enabled===true?renderKeySettings(data.api_keys,data.settings,{now,garmin:data.garmin_enabled===true,i18n}):'')+renderCoachSettings(data.coaching,data.settings,{now,apiEnabled:data.api_enabled===true,i18n}):'',
    report:owner?reportSettings(i18n):'',
    // The Account tab's sign-in and backup email (i18n-4-1, 69a) and its Support panel are the catalog's.
    account:renderAccountEmail(data,{now,i18n})+(owner?exportSettings(data.consent,{garmin:data.garmin_enabled===true&&(data.metric_sources??[]).some(s=>s.id==='garmin'),i18n})+`<section class="panel settings-support"><h2>${th('settings.support.title')}</h2><p>${th('settings.support.text',{link:html=>`<a href="#support">${html}</a>`})}</p></section>`:''),
  };
  const tabs=settingsTabs(i18n).filter(([id])=>parts[id]),shown=tabs.some(([id])=>id===tab)?tab:tabs[0]?.[0]??null;
  return {tab:shown,tabs,html:`<header class="page-heading"><h1>${th('settings.title')}</h1></header>${tabs.map(([id])=>`<div class="settings-tab" id="settings-tab-${id}" data-settings-tab="${id}"${id===shown?'':' hidden'}>${parts[id]}</div>`).join('')}`};
}
export function renderSettings(data,options={}){
  return settingsView(data,options).html;
}
// One Settings tab in the app shell with the Settings menu, as the app draws it.
export function settingsPage(data,options={},shellOptions={}) {
  const view=settingsView(data,options);
  return shell(view.html,'settings',{i18n:options.i18n,...shellOptions,subnav:settingsNavigation(view.tab,view.tabs,options.i18n)});
}
export function renderJabForm(data, { jab = null, occurrence = null, now = Date.now(), at = now, date = null, staticOpen = false, repeatDays = null, locale } = {}) {
  const r = rotation(data, now), settings=entrySettings(jab??occurrence,data.settings);
  // 438a item 2: from a planned dose the form shows now, or the planned time when catching up an earlier day.
  const shown = jab ? Date.parse(jab.occurred_at) : occurrence ? plannedFill(occurrence,settings.timezone,now) : at, input = nativeInput(shown, settings.timezone);
  const medId = jab?.brand_id ?? jab?.custom_id ?? occurrence?.medication_id ?? r.last?.brand_id ?? r.last?.custom_id ?? '';
  const choice = data.choices.find(m => m.id === medId), substance = data.substances.find(s=>s.id===choice?.substance_id);
  const siteId = jab?.site_id ?? occurrence?.site_id ?? '';
  // dose-prefill-1 (454a, 456b): the amount is always the person's own. A planned dose fills
  // the plan's amount; Edit dose its saved amount, every digit kept with the device's
  // decimal mark, as Edit plan (375a); a new Log dose their last amount for this medicine,
  // or empty before its first dose. planned-decimal-1 (462a): the plan's amount uses the
  // device's decimal mark too.
  const amount = occurrence ? decimalText(occurrence.dose,decimalMark(locale)) : jab ? decimalText(jab.dose,decimalMark(locale)) : lastAmount(data,medId,now,locale);
  // 438a: Log dose never plans. A time more than an hour ahead shows no replacement line.
  let timing=null;try{timing=repeatDays?jabTiming({occurred_at:new Date(at).toISOString()},repeatDays,data.settings,now):null;}catch{timing=null;}
  // i18n-3-3: the Log dose dialog through the catalog (logbook.dose.*); its date and time fields get `say`.
  // dose-entry-1: a combination product's field asks for the dose of each ingredient, with its preview under it.
  const i18n=i18nOf(data),{th}=i18n,unit=medicationUnit(data,medId),components=doseComponents(data,medId);
  return `<dialog id="jab-dialog"${staticOpen ? ' open class="static-dialog"' : ''} aria-labelledby="dialog-title"><form id="jab-form" data-id="${e(jab?.id ?? '')}">
    <div class="dialog-heading"><h2 id="dialog-title">${th(jab?'logbook.dose.editTitle':'logbook.dose.logTitle')}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div>
    ${detailSource(data,jab)}${occurrence?`<p class="fine">${plannedFillLine(shown,now,i18n)}</p>`+renderDoseNotes(data,occurrence,{controls:false}):''}
    ${timeFields({zone:settings.timezone,date:date??input.date,time:jab||occurrence?input.time:'',now:shown,timeFormat:settings.time_format,hintId:'jab-time-example',say:i18n.t})}${occurrence?plannedTimeHTML(data,occurrence,{date:input.date,time:input.time,timezone:settings.timezone},now):''}${plannedLinkHTML(data,jab,now)}
    ${medicationSelect(data.choices,medId,i18n)}<p id="med-warning" class="fine">${e(substance?.warning ?? '')}</p>
    ${doseLabel(unit,i18n,'',components)}<input type="text" inputmode="decimal" name="dose" required autocomplete="off"${occurrence||amount!==''?` value="${e(amount)}"`:''}></label>${dosePreview(amount,unit,components)}
    <div id="pen-field">${penField(data,medId,jab,false,now,amount)}</div>${usedSupplyField(data,medId,jab,false,now)}
    <div id="jab-site-field">${renderJabSite(data,medId,siteId,now)}</div>
    <div id="jab-pain-field">${renderJabPain(data,medId,jab?.pain)}</div><label>${th('logbook.dose.notes')} <span class="muted">${th('logbook.form.noteHint')}</span><textarea name="notes" maxlength="500" rows="3" placeholder="${th('logbook.dose.notes')}">${e(jab?.notes??occurrence?.notes??'')}</textarea></label>
    ${!jab&&!occurrence?`<div class="repeat-jab"><label>${th('logbook.dose.repeat')} <span class="muted">${th('logbook.form.optional')}</span><input name="repeat_days" type="number" min="1" max="90" step="1" inputmode="numeric"${repeatDays?` value="${repeatDays}"`:'' }></label><div id="repeat-plan">${timing?repeatPlanHTML(data,{medication_id:medId},timing,now):''}</div></div>`:''}
    <p class="form-error" id="jab-error" role="alert"></p><button class="primary full" type="submit">${th(jab?'logbook.dose.save':'logbook.dose.log')}</button></form></dialog>`;
}
export function renderJabSite(data,medId,siteId='',now=Date.now()) {
  const i18n=i18nOf(data),{th}=i18n;
  if(data.choices.find(m=>m.id===medId)?.route==='By mouth')return `<p class="fine">${th('logbook.dose.byMouth')}</p>`;
  const ordered=orderedJabSites(data,now,siteId),manage=text=>`<a href="#settings/sites" data-manage-sites>${text}</a>`;
  // 484: optional, and never preselected. site-guide-1: "Where is this?" opens the site guide (app.js, site-guide.js)
  // with the site chosen when it is pressed; outside the label, so the select keeps its own name.
  return `<label>${th('logbook.dose.site')} <span class="muted">${th('logbook.form.optional')}</span><select name="site_id"><option value=""${selected(siteId,'')}>${th('logbook.dose.noSite')}</option>${ordered.groups.map(group=>`<optgroup label="${e(group.label)}">${group.sites.map(s=>`<option value="${e(s.id)}"${selected(s.id,siteId)}>${e(keepMg(siteName(s,i18n)))}</option>`).join('')}</optgroup>`).join('')}</select></label><p class="fine"><a href="#sources/injection-sites" data-site-guide>${th('logbook.dose.whereIsThis')}</a><span aria-hidden="true"> · </span>${manage(th('logbook.dose.manageSites'))}</p>${ordered.sites.length?'':`<p class="fine">${th('logbook.dose.noActiveSites',{link:manage})}</p>`}`;
}
export function renderJabPain(data,medId,pain=null,planned=false) {
  if(data.choices.find(m=>m.id===medId)?.route==='By mouth')return '';
  const i18n=i18nOf(data),{th}=i18n;
  return `<label data-actual-only${planned?' hidden':''}>${th('logbook.dose.pain')} <span class="muted">${th('logbook.form.optional')}</span><select name="pain"${planned?' disabled':''}><option value="">${th('logbook.dose.painNotRecorded')}</option>${PAINS.map(p=>codeOption(p,painLabel(p,i18n),p===pain)).join('')}</select></label>`;
}
