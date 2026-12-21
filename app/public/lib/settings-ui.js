import { keepMg, escapeHTML as e } from './chart.js';
import { hasLevel } from './catalog.js';
import { pkFields, customMedicationFields, referenceMedicationFields, combinationProducts, listedProduct } from './medication-ui.js';
import { renderReferenceSearch } from './reference-ui.js';
import { renderOwnEffects, scrollRow } from './logs-ui.js';
import { attribution } from './coach-history.js';
import { english } from './i18n/translator.js';
import { i18nOf, routeLabel, effectName, siteName } from './i18n/labels.js';
const selected=(a,b)=>a===b?' selected':'';
// Settings tabs (Daniel, 21 Nov 2026), each with its own address; #settings is General.
const TAB_KEYS=[['general','settings.tab.general'],['reminders','settings.tab.reminders'],['medicines','settings.tab.medicines'],['connections','settings.tab.connections'],['report','settings.tab.report'],['account','settings.tab.account']];
export const settingsTabs=({t}=english)=>TAB_KEYS.map(([id,key])=>[id,t(key)]);
export const SETTINGS_TABS=settingsTabs();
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
export function settingsNavigation(tab,tabs,i18n=english) {
  return scrollRow(`<nav class="log-navigation settings-navigation" data-scroll-strip data-settings-nav aria-label="${i18n.th('settings.title')}">${(tabs??settingsTabs(i18n)).map(([id,name])=>`<a href="${settingsHref(id)}"${id===tab?' aria-current="page"':''}>${e(name)}</a>`).join('')}</nav>`);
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
// dose-catalog-1 r2: `choices`, the person's catalog, decides which products the search finds (reference-ui.js).
export function renderReferenceAdd({query = '', picked = null, locale, i18n = english, choices} = {}) {
  return `<details data-reference-add${query || picked ? ' open' : ''}><summary>${i18n.th('medicines.add.summary')}</summary>
    ${renderReferenceSearch({query, picked, i18n, choices})}
    <form data-form="medication">${referenceMedicationFields(picked, locale, i18n)}<button class="primary">${i18n.th('medicines.add.submit')}</button></form></details>`;
}

// dose-catalog-1 (Glemway/CagriSema step 11): a default model's line, the product a substance comes with when only a
// combination contains it (medication-ui.js combinationProducts). r1: it is the first line of the opened row, not part of
// the row's summary, so the summary keeps every row's shape and the name keeps its width. Daniel's P5: a custom medicine
// made for the product before it was listed (medication-ui.js listedProduct) stays as it is; a note under it says so.
const withProduct=(data,s)=>s.custom?null:combinationProducts(data).find(p=>p.own.includes(s.id))?.name??null;
function medicine(data,s,locale,i18n) {
  const {th,tn}=i18n,owner=!data.view_context,planning=data.view_context?.role==='planning';
  const facts=!hasLevel(s)?`<p>${th('medicines.model.usageOnly')}</p>`:`<dl class="medicine-values"><dt>${th('medicines.values.halfLife')}</dt><dd>${e(tn('medicines.values.hours',s.halfLife))}</dd><dt>${th('medicines.values.peak')}</dt><dd>${e(tn('medicines.values.hours',s.tmax))}</dd><dt>${th('medicines.values.bioavailability')}</dt><dd>${s.F}</dd></dl>`;
  const edit=owner?`<form data-form="medication" data-id="${e(s.id)}">${s.custom?customMedicationFields(s,locale,i18n):pkFields(s,false,locale,i18n)}<div class="button-row"><button class="primary">${s.custom?th('medicines.model.saveMedication'):th('medicines.model.save')}</button><button type="button" data-med-delete="${e(s.id)}">${s.custom?th('medicines.model.delete'):th('medicines.model.reset')}</button></div></form>`:`${facts}${planning&&s.custom?`<button type="button" data-coach-medication="${e(s.id)}">${th('medicines.model.edit')}</button>`:''}`;
  const kind=!hasLevel(s)?th('medicines.model.usageOnly'):s.custom?th('medicines.model.custom'):s.overridden?(owner?th('medicines.model.yourOverride'):th('medicines.model.savedOverride')):th('medicines.model.default');
  const product=withProduct(data,s),listed=listedProduct(data,s);
  return `<details><summary>${e(keepMg(s.name))} <span class="muted">${kind} · ${e(routeLabel(s.route,i18n))}</span></summary>${product?`<p>${th('medicines.model.withProduct',{},{product})}</p>`:''}<p>${e(keepMg(s.source))} ${s.url?`<a href="${e(s.url)}" target="_blank" rel="noreferrer">${th('medicines.model.source')}</a>`:''}</p>${s.warning?`<p class="notice">${e(s.warning)}</p>`:''}${s.defaults?`<p class="fine">${th('medicines.model.defaults',{},{halfLife:s.defaults.halfLife,peak:s.defaults.tmax,bioavailability:s.defaults.F})}</p>`:''}${edit}${owner?'':attribution(data,'custom_medication',s.id)}</details>${listed?`<p class="notice">${th('medicines.custom.productListed',{},{product:listed})}</p>`:''}`;
}
// The owner's fields and a coach's rows show the display names (labels.js siteName). Round 5 part 2a (135a): saving a
// default site's display name unchanged sends back its stored name (labels.js storedSiteName, app.js).
export function renderSites(data,{sitesOpen=false,i18n=i18nOf(data)}={}) {
  const {th}=i18n,owner=!data.view_context,planning=data.view_context?.role==='planning';
  const rows=data.sites.map(s=>owner?`<form class="site-form" data-form="site" data-id="${e(s.id)}"><label>${th('medicines.sites.site')}<input name="name" maxlength="80" required value="${e(siteName(s,i18n))}"></label><label>${th('medicines.sites.order')}<input name="position" type="number" min="0" max="10000" required value="${s.position}"></label><label>${th('medicines.sites.use')}<select name="active"><option value="1"${selected(s.active,1)}>${th('medicines.sites.active')}</option><option value="0"${selected(s.active,0)}>${th('common.archived')}</option></select></label><button>${th('common.save')}</button></form>`:`<article class="list-name"><h3>${e(keepMg(siteName(s,i18n)))}${s.active?'':` <span class="pill">${th('common.archived')}</span>`}</h3>${attribution(data,'site',s.id)}</article>`).join('');
  const add=owner?`<form class="site-form" data-form="site"><label>${th('medicines.sites.new')}<input name="name" maxlength="80" required></label><label>${th('medicines.sites.order')}<input name="position" type="number" min="0" max="10000" required placeholder="${th('medicines.sites.orderExample',{},{number:Math.max(0,...data.sites.map(s=>s.position))+1})}"></label><button class="primary">${th('medicines.sites.add')}</button></form>`:planning?`<button type="button" data-coach-taxonomy="sites">${th('medicines.sites.addCoach')}</button>`:'';
  // site-guide-1: the site guide opens from here with nothing highlighted, for the owner and a coach alike (app.js).
  return `<section class="panel"><details id="injection-sites"${sitesOpen?' open':''}><summary class="disclosure-toggle">${th('medicines.sites.title',{},{count:data.sites.length})}</summary>${owner?`<p class="muted">${th('medicines.sites.note')}</p>`:''}<p class="fine"><a href="#sources/injection-sites" data-site-guide>${th('medicines.sites.guide.link')}</a></p>${rows}${add}</details></section>`;
}
export function renderMedicinesAndLists(data,options={}) {
  const i18n=options.i18n??i18nOf(data),{th}=i18n,owner=!data.view_context,planning=data.view_context?.role==='planning',custom=data.substances.filter(s=>s.custom),models=data.substances.filter(s=>!s.custom),standard=(data.effect_types??[]).filter(t=>t.builtin);
  const add=owner?renderReferenceAdd({locale:options.locale,i18n,choices:data.choices}):planning?`<button type="button" data-coach-medication="">${th('medicines.add.coach')}</button>`:'';
  return `<div class="settings-shared" aria-labelledby="medicines-lists-title"><h2 id="medicines-lists-title">${th('medicines.title')}</h2><section class="panel custom-medications"><h3>${th('medicines.custom.title')}</h3><p class="muted">${th('medicines.custom.note')}</p>${custom.map(s=>medicine(data,s,options.locale,i18n)).join('')||`<p>${th('medicines.custom.none')}</p>`}${add}<p class="fine">${th('medicines.custom.peakRule')}</p></section><div class="settings-lists">${renderSites(data,options)}${renderOwnEffects(data,options)}<section class="panel"><details id="standard-effects"><summary class="disclosure-toggle">${th('medicines.effects.standard',{},{count:standard.length})}</summary><ul>${standard.map(t=>`<li>${e(effectName(t,i18n))}${t.active?'':` · ${th('common.archived')}`}</li>`).join('')}</ul></details></section></div><section class="panel medicine-models"><h3>${th('medicines.model.title')}</h3>${options.sources??''}${models.map(s=>medicine(data,s,options.locale,i18n)).join('')}</section>${options.extra??''}</div>`;
}
