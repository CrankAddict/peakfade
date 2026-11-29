import { amountWithUnit, mg, keepMg, escapeHTML as e } from './chart.js';
import { modeBar, roleLine } from './view-mode.js';
import { entryStamp, readableZone } from './entry-time.js';
import { formatTime } from './time.js';
import { kgToUnit, APPETITE_RATINGS } from './logs.js';
import { CHECK_IN_ROWS, ratingLabel } from './check-ins.js';
import { checkInStamp } from './check-ins-ui.js';
import { BRAND } from './brand.js';
import { medicationUnit } from './catalog.js';
import { renderReferenceSearch } from './reference-ui.js';
import { customMedicationFields, referenceMedicationFields } from './medication-ui.js';
import { attribution } from './coach-history.js';
import { weightEntries } from './daily-metrics.js';
import { renderPlanEditor, renderMoveForm } from './planner-ui.js';
import { entrySource, valueSources, titleLines } from './intervals-ui.js';

export const viewedName=c=>`${c.coach_rename||c.shared_name} · ${c.picker_code}`;
export const viewedRole=c=>c.role==='planning'?'Planning coach':'Watch only';
export const readPage=page=>['home','jabs','all-entries','wellness','weight','recap','vials','plan','settings','sources'].includes(page);
export function banner(context){
  return `<aside class="view-banner" aria-label="Whose data you are viewing"><p><strong>Viewing ${e(viewedName(context))}</strong></p><p class="fine">Shared as ${e(context.shared_name)} · ${viewedRole(context)}</p><button type="button" class="text-action" data-view-self>Back to my data</button></aside>`;
}
export function neutral(state){
  const label=state==='loading'?'Loading selected data…':state==='unavailable'?'Access is no longer available':state==='unknown'?'Save not confirmed':'Connect to check access';
  const explanation=state==='loading'?'Checking access to the selected data.':state==='unavailable'?'This person may have stopped sharing, or you left.':state==='unknown'?'The change may have saved. Reload shared data and review Change history before trying again.':'Check your connection, then try again.';
  return `<div class="app-shell"><header class="sidebar"><div class="header-inner"><div class="brand">${BRAND.logo}<span>${e(BRAND.name)}</span></div></div></header><main><section class="view-neutral"><h1>${label}</h1><p>${explanation}</p><div class="button-row">${state!=='loading'?`<button type="button"${['connect','unknown'].includes(state)?' class="primary"':''} data-view-retry>${state==='unknown'?'Reload shared data':'Retry'}</button>`:''}<button type="button"${!['connect','unknown'].includes(state)?' class="primary"':''} data-view-self>My data</button></div></section></main></div>`;
}
export function coverView(checking=true){return `<section class="view-neutral" role="status"><h1>${checking?'Checking access…':'Shared view covered'}</h1><p>The shared view is covered until access is checked.</p><div class="button-row"><button type="button" data-view-self>My data</button></div></section>`;}
export function coverDialog(staticOpen=false,checking=true){return `<dialog aria-label="Shared view access check"${staticOpen?' open class="static-dialog"':''}>${coverView(checking)}</dialog>`;}
export function switchConfirmation(current,next){
  return `<dialog id="view-switch-dialog" aria-labelledby="view-switch-title"><h2 id="view-switch-title">Discard unsaved changes?</h2><p>Leave ${e(current)} and switch to ${e(next)}? Your unsaved edit will be discarded.</p><div class="button-row"><button type="button" class="primary" data-view-confirm>Discard and switch</button><button type="button" data-view-cancel>Keep editing</button></div></dialog>`;
}
// A presentation allowlist for trusted, escaped renderer output. Only view
// navigation/chart controls survive. New owner controls are absent by default;
// the server independently enforces the operation inventory on every request.
const viewAttributes=['data-level-average','data-view-entry','data-recap-period','data-recap-step','data-recap-current','data-recap-picker','data-recap-picker-month','data-recap-pick-day','data-recap-day','data-range','data-month','data-plans-all','data-list-toggle','data-calendar-day','data-log-day','data-logs-day','data-day-view','data-month-picker','data-picker-years','data-picker-year','data-picker-month','data-logs-month','data-logs-more','data-logs-newest','data-logs-clear','data-history-more'];
export const viewAction=button=>viewAttributes.some(name=>button.hasAttribute(name))||['close','pan-left','pan-right','zoom-in','zoom-out'].includes(button.dataset.action);
export const planningAction=button=>['data-note-action','data-plan-edit','data-plan-replace','data-plan-end','data-day-plan','data-editor-add','data-editor-remove','data-plan-save','data-coach-medication','data-coach-taxonomy'].some(name=>button.hasAttribute(name))||['plan-new','plan-cancel'].includes(button.dataset.action)||['move','skip','reset'].includes(button.dataset.occAction);
export function readOnlyMarkup(html,planning=false){
  return html.replace('<span><a href="#support">Support</a></span>','')
    .replace('<div id="due-card-slot"></div>','')
    .replace('Log a check-in to see your daily range here.','No check-ins in this range.')
    .replace(/<form\b[^>]*>[\s\S]*?<\/form>/g,'')
    
    .replace(/ aria-describedby="appetite-clear-hint"/g,'')
    .replace(/<p\b[^>]*id="appetite-clear-hint"[^>]*>[\s\S]*?<\/p>/g,'')
    .replace(/<button\b([^>]*)>([\s\S]*?)<\/button>/g,(whole,attrs,body)=>{
      if(planning&&/data-plan-delete="/.test(attrs))return whole.replace('data-plan-delete','data-plan-end').replace('Delete plan','End plan');
      if(planning&&(/data-(?:note-action|plan-edit|plan-replace|day-plan|coach-medication|coach-taxonomy)=/.test(attrs)||/data-action="plan-new"/.test(attrs)||/data-occ-action="(?:move|skip|reset)"/.test(attrs)))return whole;
      if(viewAttributes.some(name=>new RegExp('\\b'+name+'(?:=|\\s|$)').test(attrs))||/data-action="(?:close|pan-left|pan-right|zoom-in|zoom-out)"/.test(attrs))return whole;
      if(/data-plan-edit=/.test(attrs)&&/plan-laptop-zone/.test(attrs))return `<span class="plan-laptop-zone">${body}</span>`;
      if(/data-entry-zone/.test(attrs))return `<span>${body}</span>`;
      if(/data-quick-weight="true"/.test(attrs))return '<span class="home-weight-label fine">Weight</span>';
      const jab=/data-edit="([^"]+)"/.exec(attrs),log=/data-log-edit="([^"]+)"/.exec(attrs),id=/data-id="([^"]+)"/.exec(attrs),day=/data-feeling-edit="([^"]+)"/.exec(attrs);
      if(jab||log||day)return `<button type="button"${/class="log-entry"/.test(attrs)?' class="log-entry"':''}${/data-compact-entry/.test(attrs)?' data-compact-entry':''} data-view-entry="${jab?'jab':day?'day':log[1]}" data-id="${jab?.[1]??day?.[1]??id?.[1]??''}">${['Edit','Manual correction'].includes(body)?'View details':body==='Edit logged dose'?'View logged dose':body}</button>`;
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
export function followedShell(html,context,links,busy=false,planData=null,invitations=[]) {
  const body=readOnlyMarkup(html,context.role==='planning')
    .replace(/(<header class="page-heading[^"]*">[\s\S]*?)(<\/header>)/,'$1<p class="role-line fine">'+e(roleLine(context))+'</p>$2');
  return body.replace('<div class="app-shell">','<div class="app-shell">'+modeBar({links,invitations,context,busy}));
}
export function planningDialog(data,content,{id='coach-edit-dialog',staticOpen=false}={}){
  return `<dialog id="${id}"${staticOpen?' open class="static-dialog"':''}>${banner(data.view_context)}${content}<p class="fine">Saving for ${e(viewedName(data.view_context))} · Planning coach</p></dialog>`;
}
export function planDialog(data,editor={},options={}){
  const content=renderPlanEditor(data,{plan:data.plans.find(p=>p.id===editor.id),replace:editor.replace,date:editor.date,rule:editor.rule,...options})
    .replace('Enter your own schedule and every dose.','Enter the schedule and every dose.')
    .replace('Plans use the time zone in Settings.',"Plans use this person's time zone.")
    .replaceAll('<h1>','<h2>').replaceAll('</h1>','</h2>').replace('data-action="plan-cancel"','data-action="close"').replace('Back to plan','Cancel')
    .replace(/<p class="fine"><a href="#add-medication"[\s\S]*?<\/p>/,'');
  return planningDialog(data,content,{id:'coach-plan-dialog',...options});
}
export function moveDialog(data,occurrence,{staticOpen=false}={}){
  return renderMoveForm(data,occurrence).replace('<dialog id="move-dialog"',`<dialog id="move-dialog"${staticOpen?' open class="static-dialog"':''}`)
    .replace('<form>',`<form>${banner(data.view_context)}`).replace('</form>',`<p class="fine">Saving for ${e(viewedName(data.view_context))} · Planning coach</p></form>`);
}
export function medicationDialog(data,id='',options={}){
  const medication=data.substances.find(s=>s.custom&&s.id===id);
  const heading=`<div class="dialog-heading"><h2>${id?'Edit':'Add'} custom medication</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>`;
  const form=`<form data-coach-form="medication" data-id="${e(id)}">`;
  return planningDialog(data,`${id ? form+heading+customMedicationFields(medication,options.locale) : heading+renderReferenceSearch(options)+form+referenceMedicationFields(options.picked,options.locale)}<p class="fine">Level fields recalculate the entire history for that medicine.</p><p role="alert"></p><div class="button-row"><button class="primary" type="submit">Save medication</button><button type="button" data-action="close">Cancel</button></div></form>`,options);
}
export function taxonomyDialog(data,resource,options={}){
  return planningDialog(data,`<form data-coach-form="${resource}"><div class="dialog-heading"><h2>Add ${resource==='sites'?'injection site':'side-effect type'}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div><label>Name<input name="name" maxlength="80" required></label><p role="alert"></p><div class="button-row"><button class="primary" type="submit">Add name</button><button type="button" data-action="close">Cancel</button></div></form>`,options);
}
export { renderPlanDetails as planDetails } from './planner-ui.js';
export function detail(data,kind,id,{staticOpen=false}={}){
  const item=kind==='jab'?data.jabs.find(r=>r.id===id):kind==='weight'?weightEntries(data).find(r=>r.id===id):kind==='effect'?data.side_effects.find(r=>r.id===id):kind==='vial'?data.vials.find(r=>r.id===id):kind==='checkin'?data.check_ins.find(r=>r.id===id):null;
  const pair=(label,value)=>value==null||value===''?'':`<dt>${e(label)}</dt><dd class="notes">${e(keepMg(value))}</dd>`;
  let body='',title={jab:'Dose',weight:'Weight',effect:'Side effect',vial:'Supply',day:'Daily check-in',checkin:'Check-in'}[kind]??'Entry';
  if(kind==='checkin'&&item){
    body=pair('Date',checkInStamp(item,data.settings))+pair('Time zone',item.timezone)+CHECK_IN_ROWS.map(row=>pair(row.label,item[row.key]==null?null:ratingLabel(item[row.key]))).join('');
  }else if(kind==='day'){
    const feeling=data.feelings.find(r=>r.local_date===id),appetite=data.daily_appetite.find(r=>r.local_date===id);
    body=pair('Date',id)+pair('Feel',feeling?.feeling)+pair('Feel time zone',feeling?.timezone)+pair('Hunger',APPETITE_RATINGS[appetite?.hunger])+pair('Cravings',APPETITE_RATINGS[appetite?.cravings])+pair('Hunger and cravings time zone',appetite?.timezone)+pair('Source',feeling||appetite?'Manual':null);
  }else if(item){
    if(kind!=='vial')body+=kind==='weight'&&item.date_only?pair('Date',item.entry_date):`<dt>Date</dt><dd>${readOnlyMarkup(entryStamp(item,data.settings,kind))}</dd>`;
    if(kind==='jab')body+=pair('Medication',data.choices.find(m=>m.id===(item.brand_id??item.custom_id))?.name)+pair('Dose',`${mg(item.dose,medicationUnit(data,item))}`)+pair('Site',data.sites.find(s=>s.id===item.site_id)?.name)+pair('Pain',item.pain)+pair('Supply',data.vials.find(v=>v.id===item.vial_id)?.name)+pair('Other supplies',(data.jab_supply_uses??[]).filter(u=>u.jab_id===id).map(u=>data.vials.find(v=>v.id===u.supply_id)?.name).filter(Boolean).join(', '));
    if(kind==='weight')body+=pair('Weight',amountWithUnit(kgToUnit(item.kg,data.settings.weight_unit).toFixed(1),data.settings.weight_unit));
    if(kind==='effect')body+=pair('Effect',data.effect_types.find(t=>t.id===item.effect_id)?.name??item.type)+pair('Severity',item.severity);
    if(kind==='vial')body+=pair('Name',item.name)+pair('Type',item.type)+pair('First used override',item.first_used_override);
    body+=pair('Notes',item.notes);
  }
  if(item)body+=pair('Source',entrySource(item));
  return `<dialog id="view-detail-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="view-detail-title">${banner(data.view_context)}<div class="dialog-heading"><h2 id="view-detail-title">${title}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>${titleLines(data,valueSources(data,[item]))}<dl class="view-details">${body}</dl></dialog>`;
}
