import { listRemainder } from './list-disclosure.js';
import { renderMedicinesAndLists, SETTINGS_TABS, settingsNavigation } from './settings-ui.js';
export { SETTINGS_TABS, settingsRoute, settingsHref, settingsNavigation, showSettingsTab } from './settings-ui.js';
import { renderDoseNotes } from './coach-notes.js';
import { BRAND } from './brand.js';
import { contactLinks, externalLink as ext } from './support.js';
export { pageTitle } from './brand.js';
import { doseUnit, levelText, medicationUnit, PAINS, DEFAULT_SITES, jabRoute, hasLevel } from './catalog.js';
import { medicationSelect, pkFields, customMedicationFields } from './medication-ui.js';
import { jabTiming } from './jab-flow.js';
import { repeatPlanHTML } from './jab-controller.js';
import { summary, DAY } from './engine.js';
import { entryStamp, entrySettings, nativeInput, timeFields, zoneSelect } from './entry-time.js';
import { mg, keepMg, escapeHTML as e, renderChart, renderReadout, renderKey, rangeFor } from './chart.js';
import { formatTime, localInput, formatDay, formatClock, countText } from './time.js';
import { shortZone } from './entry-time.js';
import { occurrences, localDate, addDays, occurrenceStatus, PROJECTION_DAYS, UPCOMING_DAYS } from './planner.js';
import { graphData, renderNext, renderPhases, activePlans, renderPlanLine, planHref, STATUS_MARKERS } from './planner-ui.js';
import { loggedDoseAmount, logNavigation, weightSettings, profileSettings, renderHomeWeight, homeWeightSources, exportSettings, penField, usedSupplyField, renderFeelings, renderOverviewLogMenu, renderEffects, renderOwnEffects } from './logs-ui.js';

import { renderDueCard } from './due-ui.js';
import { renderCoachSettings } from './coach-ui.js';
import { renderReminders } from './reminders-ui.js';
import { renderAccountEmail } from './account-email-ui.js';
import { renderKeySettings } from './api-keys-ui.js';
import { renderMetricSettings,overviewBodyStatusView } from './metric-ui.js';
import { renderGarminSettings } from './garmin-ui.js';
import { detailSource, renderIntervalsSettings, titleLines } from './intervals-ui.js';
export function engineJabs(data) { return data.jabs.filter(j=>hasLevel(data.substances.find(s=>s.id===(j.substance_id??j.custom_id)))).map(j => ({ ...j, at: Date.parse(j.occurred_at), substance: j.substance_id ?? j.custom_id })); }
export function rotation(data, now) {
  const last = data.jabs.filter(j => Date.parse(j.occurred_at) <= now).sort((a,b) => Date.parse(b.occurred_at)-Date.parse(a.occurred_at))[0];
  const active = data.sites.filter(s => s.active).sort((a,b) => a.position-b.position || a.name.localeCompare(b.name));
  const index = active.findIndex(s => s.id === last?.site_id);
  const oral=last&&jabRoute(data,last)==='By mouth';
  return { last, lastSite: oral?null:data.sites.find(s => s.id === last?.site_id), next: !oral&&active.length ? active[(index + 1) % active.length] : null, active };
}
const SITE_AREAS=[...new Set(DEFAULT_SITES.map(name=>name.split(' ')[0]))];
export function siteArea(name) {
  const words=name.trim().split(/\s+/);
  return words.length>1?SITE_AREAS.find(area=>area.toLowerCase()===words[0].toLowerCase())??'Other':'Other';
}
export function orderedJabSites(data,now,savedId) {
  const {active}=rotation(data,now);
  const lastJab=[...data.jabs].filter(j=>jabRoute(data,j)!=='By mouth'&&Date.parse(j.occurred_at)<=now&&active.some(s=>s.id===j.site_id)).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at))[0];
  const last=active.find(s=>s.id===lastJab?.site_id),saved=data.sites.find(s=>s.id===savedId);
  const available=[...active];if(saved&&!available.some(s=>s.id===savedId))available.push(saved);
  available.sort((a,b)=>a.position-b.position||a.name.localeCompare(b.name));
  const areas=[...new Set(available.map(s=>siteArea(s.name)))].filter(area=>area!=='Other');
  const preferred=last&&siteArea(last.name);
  if(preferred&&preferred!=='Other'){areas.splice(areas.indexOf(preferred),1);areas.unshift(preferred);}
  const groups=last?[{label:'Last used',sites:[last]}]:[];
  for(const area of [...areas,'Other']){
    const sites=available.filter(s=>s.id!==last?.id&&siteArea(s.name)===area);
    if(sites.length)groups.push({label:area,sites});
  }
  return {groups,sites:groups.flatMap(group=>group.sites),lastId:last?.id};
}
export function thresholdVisible(data,substance,now) {
  const plans=(data.plans??[]).filter(p=>(p.substance_id??p.custom_id)===substance);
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
function lastJabLine(data,r,now) {
  if(!r.last)return '';
  const at=Date.parse(r.last.occurred_at),settings=entrySettings(r.last,data.settings);
  const site=jabRoute(data,r.last)==='By mouth'?'By mouth':r.lastSite?.name??'';
  return `<p class="last-jab-line"><span class="jab-summary-unit">Last dose: ${mg(r.last.dose,medicationUnit(data,r.last))} ${e(keepMg(data.choices.find(m=>m.id===(r.last.brand_id??r.last.custom_id))?.name??''))}</span><span class="jab-summary-break"> · </span><span class="jab-summary-details"><span class="jab-summary-unit">${e(formatDay(at,settings,now,true))} ${e(formatClock(at,settings))} ${e(shortZone(at,settings.timezone))}</span>${site?`<span class="jab-summary-unit"><span class="jab-summary-separator" aria-hidden="true"> · </span>${e(site)}</span>`:''}</span></p>`;
}
// Calendar dates follow Settings, just like Plan. Actual logs stay on their
// actual day; fulfilled occurrences do not create a second logged mark.
export function usageWeek(data,substance,now) {
  const zone=data.settings.timezone,today=localDate(now,zone),first=addDays(today,-6);
  const days=Array.from({length:7},(_,i)=>({date:addDays(first,i),counts:{},clockGap:false}));
  const byDate=new Map(days.map(day=>[day.date,day]));
  const add=(date,status)=>{const day=byDate.get(date);if(day)day.counts[status]=(day.counts[status]??0)+1;};
  for(const j of data.jabs)if((j.substance_id??j.custom_id)===substance&&Date.parse(j.occurred_at)<=now)add(localDate(Date.parse(j.occurred_at),zone),'Logged');
  // Padding covers every plan zone, including midnight clock gaps. The final
  // date filter supplies the exact seven Settings days, not seven 24h windows.
  const scoped={...data,plans:(data.plans??[]).filter(p=>(p.substance_id??p.custom_id)===substance)};
  for(const o of occurrences(scoped,Date.parse(first)-2*DAY,Date.parse(today)+2*DAY)) {
    if(o.status==='done')continue;
    const date=o.at==null?o.original_date:localDate(o.at,zone),status=occurrenceStatus(o,now);
    add(date,status==='Moved'||status==='Clock-change time unavailable'?'Planned':status);
    if(o.clock_gap&&byDate.has(date))byDate.get(date).clockGap=true;
  }
  return days.map(day=>({...day,status:['Not logged','Logged','Planned','Skipped'].find(status=>day.counts[status])??null}));
}
export function renderUsageWeek(data,substance,now) {
  const days=usageWeek(data,substance.id,now);
  return `<div class="usage-week"><p class="fine">This week <span class="muted">· last 7 days</span></p><div class="usage-week-days" role="group" aria-label="${e(substance.name)}: last 7 days">${days.map(day=>{
    const date=new Date(day.date+'T12:00:00Z'),weekday=new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(date);
    const label=new Intl.DateTimeFormat('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(date);
    const details=Object.entries(day.counts).map(([status,count])=>`${count} ${status.toLowerCase()}`).join(', ')||'No entry';
    return `<a class="usage-week-day" href="#plan/${day.date}" aria-label="${e(substance.name)}: ${label}, ${details}${day.clockGap?', clock-change time unavailable':''}"${day.date===localDate(now,data.settings.timezone)?' aria-current="date"':''}><span aria-hidden="true">${weekday}</span><span class="calendar-status" aria-hidden="true">${day.status?STATUS_MARKERS[day.status]:'&nbsp;'}</span></a>`;
  }).join('')}</div></div>`;
}
export function renderUsage(data,now) {
  const next=occurrences(data,now,now+UPCOMING_DAYS*DAY).filter(o=>o.status==='planned');
  const medicines=data.substances.filter(s=>!hasLevel(s)&&(data.jabs.some(j=>(j.substance_id??j.custom_id)===s.id)||(data.plans??[]).some(p=>(p.substance_id??p.custom_id)===s.id)));
  return medicines.length?`<section class="usage-medicines" aria-label="Usage-only medicines"><p class="fine">Usage only, no level estimate</p><div class="levels-grid">${medicines.map(s=>{
    const last=[...data.jabs].filter(j=>(j.substance_id??j.custom_id)===s.id&&Date.parse(j.occurred_at)<=now).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at))[0];
    const planned=next.find(o=>o.substance===s.id||o.substance_id===s.id||o.custom_id===s.id||data.choices.find(m=>m.id===o.medication_id)?.substance_id===s.id);
    return `<article class="level-card"><h3>${e(keepMg(s.name))}</h3><p class="fine">${e(s.route??'Injection')}</p><p>${last?`Last dose: ${mg(last.dose,doseUnit(s))} · ${entryStamp(last,data.settings,'jab')}`:'No dose logged yet.'}</p><p>${planned?`<a href="${planHref(data,planned)}">Next dose: ${mg(planned.dose,doseUnit(s))} · ${planned.at==null?'Clock-change time unavailable':e(formatTime(planned.at,{...data.settings,timezone:planned.timezone}))}</a>`:'No dose planned.'}</p>${planned?renderDoseNotes(data,planned,{add:false}):''}${renderUsageWeek(data,s,now)}</article>`;
  }).join('')}</div><p class="usage-week-key fine">${['Logged','Skipped','Not logged','Planned'].map(status=>`<span><span aria-hidden="true">${STATUS_MARKERS[status]}</span> ${status}</span>`).join('')}</p></section>`:'';
}
// Footer. Peakfade is published under AGPL-3.0 at public launch (owner decision 191a);
// the repository link works from then. The name and logo stay outside the licence.
export const REPOSITORY = 'https://github.com/CrankAddict/peakfade';
export function footer(signedIn=true) {
  return '<footer><p>Not medical advice.</p><p class="footer-links"><span>Free and open source</span>' + ext('https://www.gnu.org/licenses/agpl-3.0.html', 'AGPL-3.0 licence') + ext(REPOSITORY, 'Source code') + '<span><a href="#sources/your-data">Data stored in the EU</a></span>'+(signedIn?'<span><a href="#support">Support</a></span>':'')+contactLinks+ext('https://peakfade.com/calculators/','Calculators')+ext('https://peakfade.com/privacy','Privacy')+ext('https://peakfade.com/terms','Terms')+'</p></footer>';
}
export function shell(content, tab = 'home', {signedIn=true,subnav=''}={}) {
  const logs=['all-entries','jabs','wellness','weight','recap','vials'].includes(tab);
  if(['jabs','wellness','weight','recap','vials','settings'].includes(tab)||(tab==='plan'&&content.includes('class="month-grid"')))content=`<div class="page-layout page-${tab}">${content}</div>`;
  return `<div class="app-shell"><header class="sidebar"><div class="header-inner"><a href="#home" class="brand">${BRAND.logo}<span>${e(BRAND.name)}</span></a><nav aria-label="Main navigation">${[['home','Overview'],['doses','Logbook'],['plan','Plan'],['settings','Settings']].map(([id,name]) => `<a href="#${id}" ${tab===id||id==='doses'&&logs||id==='settings'&&['sources','support'].includes(tab)?'aria-current="page"':''}>${name}</a>`).join('')}</nav></div></header><main><div class="main-body">${logs?logNavigation(tab):''}${subnav}${content}</div>${footer(signedIn)}</main></div>`;
}
export function renderHome(data, opts = {}) {
  const now = opts.now ?? Date.now(), jabs = engineJabs(data).filter(j => j.at <= now);
  const r = rotation(data, now), range = opts.range ?? rangeFor('1m', now, jabs), crosshair = opts.crosshair ?? null;
  const { substances, planned } = graphData(data, now, range.end);
  const usage=renderUsage(data,now),lastHasLevel=r.last&&hasLevel(data.substances.find(s=>s.id===(r.last.substance_id??r.last.custom_id)));
  // Body status 3 (142a): today's Body status line opens today's day pop-up.
  const bodyStatus=overviewBodyStatusView(data,{now});
  // Garmin: one line under the title while the weight or today's Body status uses a Garmin value;
  // the Intervals.icu line (179) follows the same rule.
  const lines=titleLines(data,homeWeightSources(data,{now}),bodyStatus);
  const demo=data.reviewer_demo?'<p class="fine">Demo account with made-up data. Resets every night.</p>':'';
  const title=lines||demo?`<div class="heading-title"><h1>Overview</h1>${lines}${demo}</div>`:'<h1>Overview</h1>';
  return `<header class="page-heading overview-heading">${title}${data.view_context?'':`<div class="overview-actions"><button class="primary" data-action="log">Add dose</button>${renderOverviewLogMenu(opts.logMenuOpen)}</div>`}</header>
  <div id="due-card-slot">${data.view_context?'':renderDueCard(data,{now,...opts.due})}</div>
  <div class="home-summary${!substances.length?' usage-only':''}"><div class="home-levels">
  <section class="levels" aria-labelledby="level-now"><div class="level-heading"><h2 id="level-now">Now</h2>${renderHomeWeight(data,{now})}</div>${bodyStatus.html}${substances.length ? `<div class="levels-grid">${substances.map(s => {
    const stat = summary(jabs, s.id, now, s);
    const days=Math.round(stat.daysBelow10);
    return `<article class="level-card"><h3>${e(keepMg(s.name))}</h3><p class="amount">${mg(levelText(stat.level,s),`<span>${doseUnit(s)}</span>`)}</p>${stat.peak?`<p><strong>${stat.percent.toFixed(0)}%</strong> of latest-dose peak</p>${thresholdVisible(data,s.id,now)?`<p class="threshold-note">${stat.daysBelow10===0?'The estimated level is at or below 10% of the latest-dose peak.':`Without another dose, the estimated level falls below 10% of the latest-dose peak ${days<1?'in less than a day':`in about ${days} ${days===1?'day':'days'}`}.`}</p>`:''}`:'<p>No doses logged for this substance.</p>'}${s.warning ? `<p class="fine">${e(s.warning)}</p>` : ''}</article>`;
  }).join('')}</div>` : usage?'':`<div class="empty${!opts.choosePerson&&!data.view_context?' overview-first-use':''}"><h3>No doses logged</h3>${opts.choosePerson?'<p>Choose a person in the bar above</p>':data.view_context?'':'<p>Add a dose of any medicine or supplement to start your record.</p>'}</div>`}${lastHasLevel?lastJabLine(data,r,now):''}${renderNext({...data,plans:(data.plans??[]).filter(p=>hasLevel(data.substances.find(s=>s.id===(p.substance_id??p.custom_id))))},now)}${activePlans(data,now).length?'<p class="fine open-plan"><a href="#plan">Open plan</a></p>':''}${usage}${activePlans(data,now).length?'':(data.view_context?'<p class="fine"><a href="#plan">View Plan</a></p>':'<p class="fine"><a href="#plan/new">Plan your doses</a></p>')}</section>
  ${renderFeelings(data,{now,overview:true})}</div>${substances.length?renderPhases(data,now,{phasesOpen:opts.phasesOpen===true}):''}</div>
  ${!substances.length?'':`<section class="panel graph-panel"><div class="section-heading"><h2>Level graph</h2></div>
  <div id="readout" class="readout" aria-live="polite">${renderReadout(crosshair ?? now,jabs,substances,data.settings,planned)}</div>
  ${renderKey(substances,data.settings)}
  <div id="chart" class="chart" tabindex="0" role="group" aria-label="Drag or hover to inspect. Arrow keys move the crosshair.">${renderChart({ jabs, planned, substances, now, ...range, width: opts.chartWidth ?? 700, settings: data.settings, crosshair })}</div>
  <div class="chart-tools"><button data-action="pan-left" aria-label="Earlier dates">←</button><label class="scrubber">Date range<input id="pan" type="range" min="-100" max="100" value="0" aria-label="Pan chart through time"></label><button data-action="pan-right" aria-label="Later dates">→</button><button data-action="zoom-out" aria-label="Zoom out">−</button><button data-action="zoom-in" aria-label="Zoom in">＋</button></div>
  <div class="range-buttons" aria-label="Chart range">${['2w','1m','3m','All'].map(r => `<button data-range="${r}" aria-pressed="${(opts.label ?? '1m')===r}">${r}</button>`).join('')}</div>
  <p class="fine">The graph includes future plans, excludes Not logged entries and keeps substances separate.</p><p class="fine">Estimate, not a measured blood level.</p></section>`}`;
}
export function renderJabs(data,{now=Date.now(),feelingDate,renamingEffect=null}={}) {
  const jabs=[...data.jabs].sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)||a.id.localeCompare(b.id));
  const row=j=>{
    const site=e(jabRoute(data,j)==='By mouth'?'By mouth':data.sites.find(s => s.id === j.site_id)?.name),pain=jabRoute(data,j)!=='By mouth'&&j.pain?`<span class="entry-unit">${e(j.pain)}</span>`:'';
    const details=[site,pain,j.notes?`<span class="notes">${e(keepMg(j.notes))}</span>`:''].filter(Boolean).join(' · ');
    return `<article class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><h2>${e(keepMg(data.choices.find(m => m.id === (j.brand_id ?? j.custom_id))?.name))} ${loggedDoseAmount(data,j,j.dose)}</h2><p class="entry-date">${entryStamp(j,data.settings,'jab')}</p></div>${details?`<p class="entry-details muted">${details}</p>`:''}</div><div class="row-actions"><button data-edit="${e(j.id)}">Edit</button><button data-delete="${e(j.id)}">Delete</button></div></article>`;
  };
  return `<header class="page-heading"><div><h1>Doses</h1><p class="muted">${countText(data.jabs.length,'entry','entries')}</p></div><button class="primary" data-action="log">Log dose</button></header>${renderPlanLine(data,now)}${renderEffects(data,{now})}<section class="panel jab-history"><h2>Dose entries</h2>${jabs.length ? jabs.slice(0,5).map(row).join('')+(jabs.length>5?listRemainder('jab-entries-more',jabs.length,jabs.slice(5).map(row).join('')):'') : `<div class="empty"><h3>No doses logged</h3>${data.view_context?'':'<p>Log a medicine to add an entry.</p>'}</div>`}</section>`;
}
const selected = (a,b) => a===b ? ' selected' : '';
export function installBody(state='hint') {
  if(state==='installed')return '<p>Peakfade is installed on this device.</p>';
  if(state==='ready')return '<p class="muted">Opens in its own window, like other apps.</p><button class="primary" data-install-app="prompt">Install Peakfade</button>';
  return '<p class="fine">Chrome or Edge: use the install icon in the address bar or the browser menu. Safari on a Mac: File › Add to Dock. iPhone or iPad: Share › Add to Home Screen. Firefox installs web apps only on Windows.</p>';
}
export function installSettings(state='hint') {
  return '<section class="panel"><h2>Install Peakfade</h2><div id="install-app">'+installBody(state)+'</div></section>';
}
export function settingsSources() {
  return '<section class="panel settings-sources"><a href="#sources/medicine-values">Facts and sources</a></section>';
}
// Settings tabs, each section in the order the tab lists it: General (Time &
// display, Profile, Install Peakfade), Reminders, Medicines (Medicines and lists),
// Connections (Garmin, Measurements and sources, Keys and AI connections,
// Coaching) and Account (Account, Your data, Support). Every tab the viewer has
// is on the page and all but the open one are hidden, so a section fill or
// rebind finds its section on any tab. A tab without content is left out.
export function settingsView(data,{tab='general',now=Date.now(),sitesOpen=false,effectsOpen=false,renamingEffect=null,install='hint',extra=''}={}) {
  const owner=!data.view_context;
  const parts={
    general:owner?`<section class="panel settings-display"><h2>Time &amp; display</h2><form data-form="settings">${zoneSelect(data.settings.timezone,{at:now})}<label>Time format<select name="time_format"><option value="24"${selected(data.settings.time_format,'24')}>24-hour · 14:30</option><option value="12"${selected(data.settings.time_format,'12')}>12-hour · 2:30 PM</option></select></label><label>Theme<select name="theme">${[['system','System'],['light','Light'],['dark','Dark']].map(([value,name])=>`<option value="${value}"${selected(data.settings.theme??'system',value)}>${name}</option>`).join('')}</select></label>${weightSettings(data)}<button class="primary">Save display settings</button></form></section>${profileSettings(data,now)}${installSettings(install)}`:'',
    reminders:renderReminders(data,{now}),
    medicines:renderMedicinesAndLists(data,{sitesOpen,effectsOpen,renamingEffect,sources:settingsSources(),extra}),
    connections:owner?(data.reviewer_demo?'<section class="panel"><h2>Garmin and Intervals.icu</h2><p>Device connections are unavailable in the demo account.</p></section>':renderGarminSettings(data,{now,ui:data.garmin_ui})+renderIntervalsSettings(data,{now,ui:data.intervals_ui}))+renderMetricSettings(data,{now})+(data.api_enabled===true?renderKeySettings(data.api_keys,data.settings,{now,garmin:data.garmin_enabled===true}):'')+renderCoachSettings(data.coaching,data.settings,{now,apiEnabled:data.api_enabled===true}):'',
    account:renderAccountEmail(data,{now})+(owner?exportSettings(data.consent,{garmin:data.garmin_enabled===true&&(data.metric_sources??[]).some(s=>s.id==='garmin')})+'<section class="panel settings-support"><h2>Support</h2><p>Send questions and ideas through our <a href="#support">Support page</a>.</p></section>':''),
  };
  const tabs=SETTINGS_TABS.filter(([id])=>parts[id]),shown=tabs.some(([id])=>id===tab)?tab:tabs[0]?.[0]??null;
  return {tab:shown,tabs,html:`<header class="page-heading"><h1>Settings</h1></header>${tabs.map(([id])=>`<div class="settings-tab" id="settings-tab-${id}" data-settings-tab="${id}"${id===shown?'':' hidden'}>${parts[id]}</div>`).join('')}`};
}
export function renderSettings(data,options={}){
  return settingsView(data,options).html;
}
// One Settings tab in the app shell with the Settings menu, as the app draws it.
export function settingsPage(data,options={},shellOptions={}) {
  const view=settingsView(data,options);
  return shell(view.html,'settings',{...shellOptions,subnav:settingsNavigation(view.tab,view.tabs)});
}
export function renderJabForm(data, { jab = null, occurrence = null, now = Date.now(), at = now, date = null, staticOpen = false, repeatDays = null } = {}) {
  const r = rotation(data, now), settings=entrySettings(jab??occurrence,data.settings), input = nativeInput(jab ? Date.parse(jab.occurred_at) : occurrence?.at ?? at, settings.timezone);
  const medId = jab?.brand_id ?? jab?.custom_id ?? occurrence?.medication_id ?? r.last?.brand_id ?? r.last?.custom_id ?? '';
  const choice = data.choices.find(m => m.id === medId), substance = data.substances.find(s=>s.id===choice?.substance_id);
  const siteId = jab?.site_id ?? occurrence?.site_id ?? '', planned = !jab && !occurrence && at > now;
  const timing=repeatDays?jabTiming({occurred_at:new Date(at).toISOString()},repeatDays,data.settings,now):null;
  return `<dialog id="jab-dialog"${staticOpen ? ' open class="static-dialog"' : ''} aria-labelledby="dialog-title"><form id="jab-form" data-id="${e(jab?.id ?? '')}">
    <div class="dialog-heading"><h2 id="dialog-title">${jab?'Edit dose':occurrence?'Log dose':'Add dose'}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>
    ${detailSource(data,jab)}${occurrence?'<p class="fine">Mark as taken. Filled from your plan; edit any field before saving.</p>'+renderDoseNotes(data,occurrence,{controls:false}):''}
    ${timeFields({zone:settings.timezone,date:date??input.date,time:jab||occurrence?input.time:'',now:jab?Date.parse(jab.occurred_at):occurrence?.at??at,timeFormat:settings.time_format,hintId:'jab-time-example'})}
    ${medicationSelect(data.choices,medId)}<p id="med-warning" class="fine">${e(substance?.warning ?? '')}</p>
    <label>Dose (${medicationUnit(data,medId)})<input type="text" inputmode="decimal" name="dose" required autocomplete="off"${occurrence?` value="${e(occurrence.dose)}"`:''}></label>
    <div id="pen-field">${penField(data,medId,jab,planned,now,occurrence?.dose)}</div>${usedSupplyField(data,medId,jab,planned,now)}
    <div id="jab-site-field">${renderJabSite(data,medId,siteId,now)}</div>
    <div id="jab-pain-field">${renderJabPain(data,medId,jab?.pain,planned)}</div><label>Notes <span class="muted">optional · up to 500 characters</span><textarea name="notes" maxlength="500" rows="3" placeholder="Notes">${e(jab?.notes??occurrence?.notes??'')}</textarea></label>
    ${!jab&&!occurrence?`<p id="planned-jab-note" class="fine"${planned?'':' hidden'}>This will be saved as a planned dose.</p><div class="repeat-jab"><label>Repeat every N days <span class="muted">optional</span><input name="repeat_days" type="number" min="1" max="90" step="1" inputmode="numeric"${repeatDays?` value="${repeatDays}"`:'' }></label><div id="repeat-plan">${timing?repeatPlanHTML(data,{medication_id:medId},timing,now):''}</div></div>`:''}
    <p class="form-error" id="jab-error" role="alert"></p><button class="primary full" type="submit">${jab?'Save changes':planned?'Plan dose':'Log dose'}</button></form></dialog>`;
}
export function renderJabSite(data,medId,siteId='',now=Date.now()) {
  if(data.choices.find(m=>m.id===medId)?.route==='By mouth')return '<p class="fine">Taken by mouth, no injection site.</p>';
  const ordered=orderedJabSites(data,now,siteId);
  return `<label>Injection site<select name="site_id" required><option value=""${selected(siteId,'')}>Choose site</option>${ordered.groups.map(group=>`<optgroup label="${e(group.label)}">${group.sites.map(s=>`<option value="${e(s.id)}"${selected(s.id,siteId)}>${e(keepMg(s.name))}</option>`).join('')}</optgroup>`).join('')}</select></label><p class="fine"><a href="#settings/sites" data-manage-sites>Manage sites</a></p>${ordered.sites.length?'':'<p class="fine">No active sites. <a href="#settings/sites" data-manage-sites>Add a site in Settings.</a></p>'}`;
}
export function renderJabPain(data,medId,pain=null,planned=false) {
  if(data.choices.find(m=>m.id===medId)?.route==='By mouth')return '';
  return `<label data-actual-only${planned?' hidden':''}>Pain <span class="muted">optional</span><select name="pain"${planned?' disabled':''}><option value="">Not recorded</option>${PAINS.map(p=>`<option${selected(p,pain)}>${p}</option>`).join('')}</select></label>`;
}
