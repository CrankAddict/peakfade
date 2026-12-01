import { keepMg, escapeHTML as e } from './chart.js';
import { hasLevel } from './catalog.js';
import { pkFields, customMedicationFields, referenceMedicationFields } from './medication-ui.js';
import { renderReferenceSearch } from './reference-ui.js';
import { renderOwnEffects, scrollRow } from './logs-ui.js';
import { attribution } from './coach-history.js';
const selected=(a,b)=>a===b?' selected':'';
// Settings tabs (Daniel, 21 Nov 2026), each with its own address; #settings is General.
export const SETTINGS_TABS=[['general','General'],['reminders','Reminders'],['medicines','Medicines'],['connections','Connections'],['report','Report'],['account','Account']];
// Older section links, Garmin's redirects back and the connection guide land on
// the tab that now holds their section.
const SECTION_TABS=new Map([['sites','medicines'],['effects','medicines'],['connect','connections'],['coaching','connections'],['api-keys','connections'],['measurements','connections'],['garmin','connections'],['garmin-error','connections'],['garmin-linked','connections'],
  ['intervals','connections'],['intervals-error','connections'],['intervals-scope','connections'],['intervals-linked','connections']]);
// The tab a #settings address opens, or null for another page. Any other
// #settings/... address opens General, the top of Settings, as before.
// #settings/report is the report's older address: app.js forwards it to #report.
export function settingsRoute(hash) {
  const [page,part]=String(hash??'').replace(/^#/,'').split('/');
  if(page!=='settings'||part==='report')return null;
  return SETTINGS_TABS.some(([id])=>id===part)?part:SECTION_TABS.get(part)??'general';
}
// The Report tab opens the report itself, under this menu (Daniel 60776: no extra click).
export const settingsHref=id=>id==='general'?'#settings':id==='report'?'#report':`#settings/${id}`;
// The Logbook menu's row, look and behaviour, with the tabs this viewer has.
export function settingsNavigation(tab,tabs=SETTINGS_TABS) {
  return scrollRow(`<nav class="log-navigation settings-navigation" data-scroll-strip data-settings-nav aria-label="Settings">${tabs.map(([id,name])=>`<a href="${settingsHref(id)}"${id===tab?' aria-current="page"':''}>${name}</a>`).join('')}</nav>`);
}
// Every tab stays on the page with all but one hidden, so switching tab in place
// redraws nothing and keeps what was typed on another tab. False when this page
// has no such tab, so the caller draws instead.
export function showSettingsTab(root,tab) {
  const panels=[...(root?.querySelectorAll?.('[data-settings-tab]')??[])];
  if(!panels.some(panel=>panel.dataset.settingsTab===tab))return false;
  for(const panel of panels)panel.hidden=panel.dataset.settingsTab!==tab;
  for(const link of root.querySelectorAll('[data-settings-nav] a')){
    if(link.getAttribute('href')===settingsHref(tab))link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  }
  return true;
}
export function renderReferenceAdd({query = '', picked = null, locale} = {}) {
  return `<details data-reference-add${query || picked ? ' open' : ''}><summary>＋ Add custom medication</summary>
    ${renderReferenceSearch({query, picked})}
    <form data-form="medication">${referenceMedicationFields(picked, locale)}<button class="primary">Add medication</button></form></details>`;
}

function medicine(data,s,locale) {
  const owner=!data.view_context,planning=data.view_context?.role==='planning';
  const facts=!hasLevel(s)?'<p>Usage only, no level estimate</p>':`<dl class="medicine-values"><dt>Half-life</dt><dd>${s.halfLife} hours</dd><dt>Time to peak</dt><dd>${s.tmax} hours</dd><dt>Bioavailability</dt><dd>${s.F}</dd></dl>`;
  const edit=owner?`<form data-form="medication" data-id="${e(s.id)}">${s.custom?customMedicationFields(s,locale):pkFields(s,false,locale)}<div class="button-row"><button class="primary">${s.custom?'Save medication':'Save model'}</button><button type="button" data-med-delete="${e(s.id)}">${s.custom?'Delete medication':'Reset defaults'}</button></div></form>`:`${facts}${planning&&s.custom?`<button type="button" data-coach-medication="${e(s.id)}">Edit medication</button>`:''}`;
  return `<details><summary>${e(keepMg(s.name))} <span class="muted">${!hasLevel(s)?'Usage only, no level estimate':s.custom?'Custom':s.overridden?(owner?'Your override':'Saved override'):'Default model'} · ${e(s.route??'Injection')}</span></summary><p>${e(keepMg(s.source))} ${s.url?`<a href="${e(s.url)}" target="_blank" rel="noreferrer">Source ↗</a>`:''}</p>${s.warning?`<p class="notice">${e(s.warning)}</p>`:''}${s.defaults?`<p class="fine">Defaults: half-life ${s.defaults.halfLife} h · peak ${s.defaults.tmax} h · F ${s.defaults.F}. Source ranges are population estimates.</p>`:''}${edit}${owner?'':attribution(data,'custom_medication',s.id)}</details>`;
}
export function renderSites(data,{sitesOpen=false}={}) {
  const owner=!data.view_context,planning=data.view_context?.role==='planning';
  const rows=data.sites.map(s=>owner?`<form class="site-form" data-form="site" data-id="${e(s.id)}"><label>Site<input name="name" maxlength="80" required value="${e(s.name)}"></label><label>Order<input name="position" type="number" min="0" max="10000" required value="${s.position}"></label><label>Use<select name="active"><option value="1"${selected(s.active,1)}>Active</option><option value="0"${selected(s.active,0)}>Archived</option></select></label><button>Save</button></form>`:`<article class="list-name"><h3>${e(keepMg(s.name))}${s.active?'':' <span class="pill">Archived</span>'}</h3>${attribution(data,'site',s.id)}</article>`).join('');
  const add=owner?`<form class="site-form" data-form="site"><label>New site<input name="name" maxlength="80" required></label><label>Order<input name="position" type="number" min="0" max="10000" required placeholder="e.g. ${Math.max(0,...data.sites.map(s=>s.position))+1}"></label><button class="primary">Add site</button></form>`:planning?'<button type="button" data-coach-taxonomy="sites">Add injection site</button>':'';
  return `<section class="panel"><details id="injection-sites"${sitesOpen?' open':''}><summary class="disclosure-toggle">Injection sites (${data.sites.length})</summary>${owner?'<p class="muted">Lower order numbers come first. Archiving a site preserves dose history. Renaming also updates its name in history.</p>':''}${rows}${add}</details></section>`;
}
export function renderMedicinesAndLists(data,options={}) {
  const owner=!data.view_context,planning=data.view_context?.role==='planning',custom=data.substances.filter(s=>s.custom),models=data.substances.filter(s=>!s.custom);
  const add=owner?renderReferenceAdd({locale:options.locale}):planning?'<button type="button" data-coach-medication="">Add custom medication</button>':'';
  return `<div class="settings-shared" aria-labelledby="medicines-lists-title"><h2 id="medicines-lists-title">Medicines and lists</h2><section class="panel custom-medications"><h3>Custom medications</h3><p class="muted">Level fields recalculate the entire history for that medicine.</p>${custom.map(s=>medicine(data,s,options.locale)).join('')||'<p>No custom medications.</p>'}${add}<p class="fine">Time to peak must be less than about 1.44 times the half-life.</p></section><div class="settings-lists">${renderSites(data,options)}${renderOwnEffects(data,options)}<section class="panel"><details id="standard-effects"><summary class="disclosure-toggle">Standard side-effect names (${(data.effect_types??[]).filter(t=>t.builtin).length})</summary><ul>${(data.effect_types??[]).filter(t=>t.builtin).map(t=>`<li>${e(t.name)}${t.active?'':' · Archived'}</li>`).join('')}</ul></details></section></div><section class="panel medicine-models"><h3>Medicine model details</h3>${options.sources??''}${models.map(s=>medicine(data,s,options.locale)).join('')}</section>${options.extra??''}</div>`;
}
