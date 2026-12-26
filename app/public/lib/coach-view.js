import { amountWithUnit, mg, keepMg, escapeHTML as e } from './chart.js';
import { modeBar, roleLine } from './view-mode.js';
import { entrySettings, entryStamp, readableZone } from './entry-time.js';
import { formatTime } from './time.js';
import { kgToUnit, medicationOf } from './logs.js';
import { otherPlannedMedicine } from './jab-flow.js';
import { plannedLink, plannedWhen } from './jab-controller.js';
import { CHECK_IN_ROWS } from './check-ins.js';
import { i18nOf, checkInRowLabel, entryEffect, painLabel, ratingText, siteName, sourceLabel, supplyLabel } from './i18n/labels.js';
import { checkInStamp } from './check-ins-ui.js';
import { BRAND } from './brand.js';
import { medicationUnit } from './catalog.js';
import { doseParts, pairedDose } from './composition.js';
import { dosePartsHTML } from './logs-ui.js';
import { renderReferenceSearch } from './reference-ui.js';
import { customMedicationFields, referenceMedicationFields } from './medication-ui.js';
import { attribution } from './coach-history.js';
import { weightEntries } from './daily-metrics.js';
import { renderPlanEditor, renderMoveForm } from './planner-ui.js';
import { entrySource, valueSources, titleLines } from './intervals-ui.js';

// i18n-3-5: the coach view's words are the catalog's (coach.*). Functions drawn before a person's data
// is loaded take the viewer's translator; without one they are English. A coach's name, label and code are data.
export const viewedName=c=>`${c.coach_rename||c.shared_name} · ${c.picker_code}`;
export const viewedRole=(c,{t}=i18nOf())=>t(c.role==='planning'?'coach.role.planning':'coach.role.watch');
export const readPage=page=>['home','jabs','all-entries','wellness','weight','recap','vials','plan','settings','sources'].includes(page);
export function banner(context,i18n=i18nOf()){
  const {th}=i18n;
  return `<aside class="view-banner" aria-label="${th('coach.banner.label')}"><p><strong>${th('coach.banner.viewing',{},{name:viewedName(context)})}</strong></p><p class="fine">${th('coach.banner.shared',{},{name:context.shared_name,role:viewedRole(context,i18n)})}</p><button type="button" class="text-action" data-view-self>${th('coach.banner.back')}</button></aside>`;
}
// The neutral states while a shared view loads, ends, or its save is unconfirmed or offline: a title and its explanation.
const NEUTRAL={loading:['coach.state.loadingTitle','coach.state.loadingText'],unavailable:['coach.state.unavailableTitle','coach.state.unavailableText'],unknown:['coach.state.unknownTitle','coach.state.unknownText'],connect:['coach.state.connectTitle','coach.state.connectText']};
export function neutral(state,{th}=i18nOf()){
  const [label,explanation]=NEUTRAL[['loading','unavailable','unknown'].includes(state)?state:'connect'];
  return `<div class="app-shell"><header class="sidebar"><div class="header-inner"><div class="brand">${BRAND.logo}<span>${e(BRAND.name)}</span></div></div></header><main><section class="view-neutral"><h1>${th(label)}</h1><p>${th(explanation)}</p><div class="button-row">${state!=='loading'?`<button type="button"${['connect','unknown'].includes(state)?' class="primary"':''} data-view-retry>${th(state==='unknown'?'coach.state.reload':'coach.state.retry')}</button>`:''}<button type="button"${!['connect','unknown'].includes(state)?' class="primary"':''} data-view-self>${th('coach.state.myData')}</button></div></section></main></div>`;
}
export function coverView(checking=true,{th}=i18nOf()){return `<section class="view-neutral" role="status"><h1>${th(checking?'coach.cover.checking':'coach.cover.covered')}</h1><p>${th('coach.cover.text')}</p><div class="button-row"><button type="button" data-view-self>${th('coach.state.myData')}</button></div></section>`;}
export function coverDialog(staticOpen=false,checking=true,i18n=i18nOf()){return `<dialog aria-label="${i18n.th('coach.cover.label')}"${staticOpen?' open class="static-dialog"':''}>${coverView(checking,i18n)}</dialog>`;}
// app.js names both views ({current}, {next}) in its own words (round 4).
export function switchConfirmation(current,next,{th}=i18nOf()){
  return `<dialog id="view-switch-dialog" aria-labelledby="view-switch-title"><h2 id="view-switch-title">${th('coach.switch.title')}</h2><p>${th('coach.switch.text',{},{current,next})}</p><div class="button-row"><button type="button" class="primary" data-view-confirm>${th('coach.switch.confirm')}</button><button type="button" data-view-cancel>${th('coach.switch.cancel')}</button></div></dialog>`;
}
// A presentation allowlist for trusted, escaped renderer output. Only view
// navigation/chart controls survive. New owner controls are absent by default;
// the server independently enforces the operation inventory on every request.
// Markup is matched by attributes and structure only. A page's renderer chooses the words of
// its controls by data.view_context (View details, End plan and so on), in any language.
const viewAttributes=['data-level-average','data-view-entry','data-recap-period','data-recap-step','data-recap-current','data-recap-picker','data-recap-picker-month','data-recap-pick-day','data-recap-day','data-range','data-month','data-plans-all','data-list-toggle','data-calendar-day','data-log-day','data-logs-day','data-day-view','data-month-picker','data-picker-years','data-picker-year','data-picker-month','data-logs-month','data-logs-more','data-logs-newest','data-logs-clear','data-history-more'];
export const viewAction=button=>viewAttributes.some(name=>button.hasAttribute(name))||['close','pan-left','pan-right','zoom-in','zoom-out'].includes(button.dataset.action);
export const planningAction=button=>['data-note-action','data-plan-edit','data-plan-replace','data-plan-end','data-day-plan','data-editor-add','data-editor-remove','data-plan-save','data-coach-medication','data-coach-taxonomy'].some(name=>button.hasAttribute(name))||['plan-new','plan-cancel'].includes(button.dataset.action)||['move','skip','reset'].includes(button.dataset.occAction);
export function readOnlyMarkup(html,planning=false,i18n=i18nOf()){
  return html.replace(/<span><a href="#support">[^<]*<\/a><\/span>/,'')
    .replace('<div id="due-card-slot"></div>','')
    .replace(/<form\b[^>]*>[\s\S]*?<\/form>/g,'')
    
    .replace(/ aria-describedby="appetite-clear-hint"/g,'')
    .replace(/<p\b[^>]*id="appetite-clear-hint"[^>]*>[\s\S]*?<\/p>/g,'')
    .replace(/<button\b([^>]*)>([\s\S]*?)<\/button>/g,(whole,attrs,body)=>{
      if(planning&&/data-plan-delete="/.test(attrs))return whole.replace('data-plan-delete','data-plan-end');
      if(planning&&(/data-(?:note-action|plan-edit|plan-replace|day-plan|coach-medication|coach-taxonomy)=/.test(attrs)||/data-action="plan-new"/.test(attrs)||/data-occ-action="(?:move|skip|reset)"/.test(attrs)))return whole;
      if(viewAttributes.some(name=>new RegExp('\\b'+name+'(?:=|\\s|$)').test(attrs))||/data-action="(?:close|pan-left|pan-right|zoom-in|zoom-out)"/.test(attrs))return whole;
      if(/data-plan-edit=/.test(attrs)&&/plan-laptop-zone/.test(attrs))return `<span class="plan-laptop-zone">${body}</span>`;
      if(/data-entry-zone/.test(attrs))return `<span>${body}</span>`;
      if(/data-quick-weight="true"/.test(attrs))return `<span class="home-weight-label fine">${i18n.th('coach.readOnly.weight')}</span>`;
      const jab=/data-edit="([^"]+)"/.exec(attrs),log=/data-log-edit="([^"]+)"/.exec(attrs),id=/data-id="([^"]+)"/.exec(attrs),day=/data-feeling-edit="([^"]+)"/.exec(attrs);
      if(jab||log||day)return `<button type="button"${/class="log-entry"/.test(attrs)?' class="log-entry"':''}${/data-compact-entry/.test(attrs)?' data-compact-entry':''} data-view-entry="${jab?'jab':day?'day':log[1]}" data-id="${jab?.[1]??day?.[1]??id?.[1]??''}">${body}</button>`;
      if(/data-(feeling|appetite)=/.test(attrs))return /aria-pressed="true"/.test(attrs)?`<span class="readonly-rating">${body}</span>`:'';
      return '';
    })
    .replace(/<a\b([^>]*?)href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g,(whole,before,href,after,body)=>{
      if(/(?:^\/api\/|^#(?:support|invitations)|^#plan\/new)/.test(href))return '';
      if(/^#plan\/\d{4}-\d{2}-\d{2}$/.test(href))return `<a${before}href="#plan" data-view-plan="${href.slice(6)}"${after}>${body}</a>`;
      if(/^#all-entries\//.test(href))return `<a${before}href="#all-entries"${after}>${body}</a>`;
      return whole;
    }).replace(/<(div|p)\b[^>]*class="(?:button-row|row-actions|overview-actions|fine|muted)"[^>]*>\s*<\/\1>/g,'');
}
export function followedShell(html,context,links,busy=false,planData=null,invitations=[],i18n=i18nOf()) {
  const body=readOnlyMarkup(html,context.role==='planning',i18n)
    .replace(/(<header class="page-heading[^"]*">[\s\S]*?)(<\/header>)/,'$1<p class="role-line fine">'+e(roleLine(context,i18n))+'</p>$2');
  return body.replace('<div class="app-shell">','<div class="app-shell">'+modeBar({links,invitations,context,busy,i18n}));
}
const savingFor=data=>`<p class="fine">${i18nOf(data).th('coach.dialog.savingFor',{},{name:viewedName(data.view_context)})}</p>`;
export function planningDialog(data,content,{id='coach-edit-dialog',staticOpen=false}={}){
  return `<dialog id="${id}"${staticOpen?' open class="static-dialog"':''}>${banner(data.view_context,i18nOf(data))}${content}${savingFor(data)}</dialog>`;
}
export function planDialog(data,editor={},options={}){
  const content=renderPlanEditor(data,{plan:data.plans.find(p=>p.id===editor.id),replace:editor.replace,date:editor.date,rule:editor.rule,...options})
    .replaceAll('<h1>','<h2>').replaceAll('</h1>','</h2>').replace('data-action="plan-cancel"','data-action="close"')
    .replace(/<p class="fine"><a href="#add-medication"[\s\S]*?<\/p>/,'');
  return planningDialog(data,content,{id:'coach-plan-dialog',...options});
}
export function moveDialog(data,occurrence,{staticOpen=false}={}){
  return renderMoveForm(data,occurrence).replace('<dialog id="move-dialog"',`<dialog id="move-dialog"${staticOpen?' open class="static-dialog"':''}`)
    .replace('<form>',`<form>${banner(data.view_context,i18nOf(data))}`).replace('</form>',`${savingFor(data)}</form>`);
}
export function medicationDialog(data,id='',options={}){
  const medication=data.substances.find(s=>s.custom&&s.id===id),i18n=i18nOf(data),{th}=i18n;
  const heading=`<div class="dialog-heading"><h2>${th(id?'coach.medication.edit':'coach.medication.add')}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div>`;
  const form=`<form data-coach-form="medication" data-id="${e(id)}">`;
  return planningDialog(data,`${id ? form+heading+customMedicationFields(medication,options.locale,i18n) : heading+renderReferenceSearch({i18n,...options})+form+referenceMedicationFields(options.picked,options.locale,i18n)}<p class="fine">${th('coach.medication.note')}</p><p role="alert"></p><div class="button-row"><button class="primary" type="submit">${th('coach.medication.save')}</button><button type="button" data-action="close">${th('common.cancel')}</button></div></form>`,options);
}
export function taxonomyDialog(data,resource,options={}){
  const {th}=i18nOf(data);
  return planningDialog(data,`<form data-coach-form="${resource}"><div class="dialog-heading"><h2>${th(resource==='sites'?'coach.taxonomy.site':'coach.taxonomy.effect')}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div><label>${th('coach.taxonomy.name')}<input name="name" maxlength="80" required></label><p role="alert"></p><div class="button-row"><button class="primary" type="submit">${th('coach.taxonomy.add')}</button><button type="button" data-action="close">${th('common.cancel')}</button></div></form>`,options);
}
export { renderPlanDetails as planDetails } from './planner-ui.js';
const DETAIL_TITLES={jab:'coach.detail.titleDose',weight:'coach.detail.titleWeight',effect:'coach.detail.titleEffect',vial:'coach.detail.titleSupply',day:'coach.detail.titleDay',checkin:'coach.detail.titleCheckIn'};
export function detail(data,kind,id,{staticOpen=false,now=Date.now()}={}){
  const item=kind==='jab'?data.jabs.find(r=>r.id===id):kind==='weight'?weightEntries(data).find(r=>r.id===id):kind==='effect'?data.side_effects.find(r=>r.id===id):kind==='vial'?data.vials.find(r=>r.id===id):kind==='checkin'?data.check_ins.find(r=>r.id===id):null;
  const i18n=i18nOf(data),{t,th}=i18n,pair=(key,value)=>value==null||value===''?'':`<dt>${e(t(key))}</dt><dd class="notes">${e(keepMg(value))}</dd>`;
  // A check-in's answers are named as the check-in rows name them (labels.js checkInRowLabel).
  const answer=(name,value)=>value==null||value===''?'':`<dt>${e(name)}</dt><dd class="notes">${e(keepMg(value))}</dd>`;
  // dose-text-1 (P7): an entry's detail has room for a combination dose's substances, under its pair.
  const dose=item=>{const one=mg(item.dose,medicationUnit(data,item));return `<dt>${e(t('coach.detail.dose'))}</dt><dd class="notes">${e(keepMg(pairedDose(data,item,one)))}${dosePartsHTML(doseParts(data,item,one))}</dd>`;};
  // coach-link-1: the planned dose this dose counts as, by the link and with the day and time the person's Edit dose shows
  // (jab-controller.js). Text only: a coach cannot remove the link. A dose without one has no such row. The planned
  // medicine is named when the dose has another one; another name of the same medicine is not another one (jab-flow.js).
  // link-details-1: the plan's zone is named when its clock differs from the one of the Date row above (entryStamp).
  const countsAs=jab=>{
    const o=plannedLink(data,jab);if(!o)return '';
    const {day,time}=plannedWhen(data,o,now,entrySettings(jab,data.settings).timezone),medicine=otherPlannedMedicine(data.choices,o.medication_id,medicationOf(jab));
    return pair('coach.detail.countsAs',medicine?t('coach.detail.plannedDoseOther',{day,time,medicine}):t('coach.detail.plannedDose',{day,time}));
  };
  let body='',title=Object.hasOwn(DETAIL_TITLES,kind)?DETAIL_TITLES[kind]:'coach.detail.entry';
  if(kind==='checkin'&&item){
    body=pair('coach.detail.date',checkInStamp(item,data.settings,undefined,i18n))+pair('coach.detail.timeZone',item.timezone)+CHECK_IN_ROWS.map(row=>answer(checkInRowLabel(row.key,i18n),item[row.key]==null?null:ratingText(item[row.key],i18n))).join('');
  }else if(kind==='day'){
    const feeling=data.feelings.find(r=>r.local_date===id),appetite=data.daily_appetite.find(r=>r.local_date===id);
    body=pair('coach.detail.date',id)+answer(checkInRowLabel('feeling',i18n),ratingText(feeling?.feeling,i18n))+pair('coach.detail.feelTimeZone',feeling?.timezone)+answer(checkInRowLabel('hunger',i18n),ratingText(appetite?.hunger,i18n))+answer(checkInRowLabel('cravings',i18n),ratingText(appetite?.cravings,i18n))+pair('coach.detail.appetiteTimeZone',appetite?.timezone)+pair('coach.detail.source',feeling||appetite?t('values.source.manual'):null);
  }else if(item){
    if(kind!=='vial')body+=kind==='weight'&&item.date_only?pair('coach.detail.date',item.entry_date):`<dt>${th('coach.detail.date')}</dt><dd>${readOnlyMarkup(entryStamp(item,data.settings,kind,t),false,i18n)}</dd>`;
    if(kind==='jab')body+=countsAs(item)+pair('coach.detail.medication',data.choices.find(m=>m.id===(item.brand_id??item.custom_id))?.name)+dose(item)+pair('coach.detail.site',siteName(data.sites.find(s=>s.id===item.site_id),i18n))+pair('coach.detail.pain',painLabel(item.pain,i18n))+pair('coach.detail.supply',data.vials.find(v=>v.id===item.vial_id)?.name)+pair('coach.detail.otherSupplies',(data.jab_supply_uses??[]).filter(u=>u.jab_id===id).map(u=>data.vials.find(v=>v.id===u.supply_id)?.name).filter(Boolean).join(', '));
    if(kind==='weight')body+=pair('coach.detail.weight',amountWithUnit(kgToUnit(item.kg,data.settings.weight_unit).toFixed(1),data.settings.weight_unit));
    if(kind==='effect')body+=pair('coach.detail.effect',entryEffect(data,item,i18n))+pair('coach.detail.severity',item.severity);
    if(kind==='vial')body+=pair('coach.detail.name',item.name)+pair('coach.detail.type',supplyLabel(item.type,i18n))+pair('coach.detail.firstUsed',item.first_used_override);
    body+=pair('coach.detail.notes',item.notes);
  }
  if(item)body+=pair('coach.detail.source',sourceLabel(entrySource(item),item,i18n));
  return `<dialog id="view-detail-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="view-detail-title">${banner(data.view_context,i18n)}<div class="dialog-heading"><h2 id="view-detail-title">${th(title)}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div>${titleLines(data,valueSources(data,[item]))}<dl class="view-details">${body}</dl></dialog>`;
}
