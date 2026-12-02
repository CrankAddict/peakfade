import { medicationUnit } from './catalog.js';
import { mg, keepMg, escapeHTML as e } from './chart.js';
import { formatTime, formatClock, dateFormat } from './time.js';
import { i18nOf, effectName, entryEffect, painLabel, phaseLabel, ratingText, routeLabel, siteName, supplyLabel } from './i18n/labels.js';
import { readableZone } from './entry-time.js';
import { METRICS,METRIC_LABELS } from './daily-metrics.js';
import { sleepText } from './metric-ui.js';
import { focusListToggle } from './list-disclosure.js';
const verbs={note_added:'Added note to',note_changed:'Changed note on',note_removed:'Removed note from',created:'Created',edited:'Edited',ended:'Ended',deleted:'Deleted',moved:'Moved',skipped:'Skipped',reset:'Reset',added:'Added',archived:'Archived'};
const kinds={plan:'Plan',occurrence:'Planned dose',custom_medication:'Custom medication',site:'Injection site',effect:'Side-effect type',doses:'Dose',weights:'Weight','side-effects':'Side effect','check-ins':'Check-in',supplies:'Supply',sites:'Injection site',effects:'Side-effect type',medications:'Medication','medication-model':'Medication model',plans:'Plan',occurrences:'Planned dose','phase-texts':'Phase text',settings:'Settings',reminders:'Reminders','plan-reminders':'Plan reminder'};
const labels={coach_note:'Coach note',name:'Name',route:"How it's taken",half_life:'Half-life (hours)',tmax:'Time to peak (hours)',bioavailability:'Bioavailability',rule:'Schedule',interval_days:'Days between doses',local_time:'Time',timezone:'Time zone',start_date:'Start date',end_date:'End date',dose:'Dose',max_count:'Number of doses',fold:'Repeated clock hour',active:'Active',valid_from_at:'Revision starts',valid_until_at:'Revision ends',weekdays:'Weekdays',dates:'Chosen dates',steps:'Later doses',jab_notes:'Notes',original_date:'Original date',scheduled_at:'Planned time',status:'Status',moved:'Moved'};
const calendarDate=value=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(value+'T12:00:00Z'));
verbs.imported='Imported';Object.assign(kinds,{imports:'Daily measurements',metrics:'Measurement','metric-preferences':'Preferred source'});
Object.assign(labels,{entry_timezone:'Time zone',metric:'Measurement',value:'Value',unit:'Unit',hrv_type:'HRV type',source_label:'Source',source_id:'Source',original_value:'Original value',original_unit:'Original unit',manual_override:'Manual correction',observed_at:'Observed time'});
const aliases={plan:'plans',occurrence:'occurrences',custom_medication:'medications',site:'sites',effect:'effects'};
const parse=value=>{try{return JSON.parse(value)??{};}catch{return {};}};
const find=(rows,id)=>(rows??[]).find(row=>row.id===id);
const medicine=(data,value)=>{
  const id=value.medication_id??value.brand_id??value.custom_id??value.substance_id??value.substance_key;
  return find(data.choices,id)?.name??find(data.substances,id)?.name??'Removed medication';
};
function recordTime(value,settings){
  const date=value.date_only?value.entry_date:value.time_not_set?value.local_date:null;
  if(date)return calendarDate(date);
  const at=Date.parse(value.scheduled_at??value.occurred_at);
  if(Number.isFinite(at))return formatTime(at,{...settings,timezone:value.timezone??settings.timezone});
  return value.local_date?calendarDate(value.local_date):value.original_date?calendarDate(value.original_date):'';
}
function doseIdentity(value,data){
  return [medicine(data,value)+(Number.isFinite(value.dose)?` ${mg(value.dose,medicationUnit(data,value))}`:''),recordTime(value,data.settings)].filter(Boolean).join(', ');
}
function planIdentity(value,data){
  const weekdays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],{tn}=i18nOf(data);
  const schedule=value.rule==='interval'?`Every ${tn('counts.day',value.interval_days)}`:value.rule==='weekdays'?(value.weekdays??[]).map(day=>weekdays[day]).join(', ')||'Fixed weekdays':value.rule==='single'?((value.dates??[]).length?calendarDate(value.dates[0])+((value.dates.length>1)?` and ${tn('counts.moreDate',value.dates.length-1)}`:''):'Chosen dates'):'';
  const clock=value.local_time?formatClock(Date.parse('2000-01-01T'+value.local_time+':00Z'),{...data.settings,timezone:'UTC'}):'';
  return [medicine(data,value)+(Number.isFinite(value.dose)?` ${mg(value.dose,medicationUnit(data,value))}`:''),schedule+(clock?` at ${clock}`:''),value.start_date?`from ${calendarDate(value.start_date)}`:''].filter(Boolean).join(', ');
}
export function historyIdentity(event,data){
  const kind=aliases[event.entity_kind]??event.entity_kind,label=kinds[event.entity_kind]??'Record',i18n=i18nOf(data);
  if(event.purged)return `Deleted ${label.toLowerCase()}`;
  const table={doses:'jabs',weights:'weights','side-effects':'side_effects','check-ins':'check_ins',supplies:'vials',sites:'sites',effects:'effect_types',medications:'substances',plans:'plans','plan-reminders':'plans'}[kind];
  const current=table?find(data[table],event.entity_id):null,identity=parse(event.identity_json);
  const value=Object.keys(identity).length?identity:current??{...parse(event.before_json),...parse(event.after_json)};
  if(kind==='imports')return `${(value.metrics??[]).filter(m=>METRICS.includes(m)).map(m=>METRIC_LABELS[m]).join(', ')} for ${i18n.tn('counts.day',value.days)}`;
  if(kind==='metrics')return [METRIC_LABELS[value.metric]??'Measurement',value.local_date?calendarDate(value.local_date):'',value.hrv_type].filter(Boolean).join(', ');
  if(kind==='metric-preferences')return event.entity_id==='main'?'All measurements':METRIC_LABELS[event.entity_id]??'Measurement';
  if(kind==='doses')return value.occurred_at?doseIdentity(value,data):'Deleted dose';
  if(['weights','check-ins'].includes(kind))return recordTime(value,data.settings)||`Deleted ${label.toLowerCase()}`;
  if(kind==='side-effects')return [entryEffect(data,value,i18n)??'Removed side-effect type',recordTime(value,data.settings)].filter(Boolean).join(', ');
  if(['plans','plan-reminders'].includes(kind))return value.rule?planIdentity(value,data):'Deleted plan';
  if(kind==='occurrences'){
    const plan=find(data.plans,event.entity_id?.split(':')[0]);
    return [medicine(data,{...plan,...value}),recordTime(value,data.settings)].filter(Boolean).join(', ');
  }
  if(kind==='phase-texts')return [medicine(data,value),phaseLabel(value.phase,i18n)].filter(Boolean).join(', ');
  if(kind==='medication-model')return value.name??find(data.substances,event.entity_id)?.name??'Removed medication';
  if(['sites','effects','supplies','medications'].includes(kind))return value.name??`Removed ${label.toLowerCase()}`;
  return label;
}
function referenceName(key,value,data){
  if(['site_id','jab_site_id'].includes(key))return siteName(find(data.sites,value),i18nOf(data))??'Removed site';
  if(['supply_id','vial_id'].includes(key))return find(data.vials,value)?.name??'Removed supply';
  if(key==='effect_id')return effectName(find(data.effect_types,value),i18nOf(data))??'Removed side-effect type';
  if(key==='brand_id')return find(data.choices,value)?.name??'Removed product';
  if(['custom_id','medication_id','substance_id'].includes(key))return medicine(data,{medication_id:value});
  if(['jab_id','logged_jab_id'].includes(key)){const row=find(data.jabs,value);return row?doseIdentity(row,data):'Removed dose';}
  return null;
}
function factValue(key,value,settings,data,unit,kind){
  const i18n=i18nOf(data);
  if(key==='dose_unit')return value??'mg';
  if(key==='weight_change_start')return value==null?'First dose':value==='first_weigh_in'?'First weigh-in':calendarDate(value);
  if(value==null||value==='')return 'Not set';
  if(['timezone','entry_timezone'].includes(key))return readableZone(value);
  if(key==='metric')return METRIC_LABELS[value]??value;
  if(key==='source_id')return value==='manual'?i18n.t('values.source.manual'):find(data.metric_sources,value)?.label??'Removed source';
  if(key==='observed_at')return formatTime(Date.parse(value),settings);
  const reference=referenceName(key,value,data);if(reference!==null)return reference;
  if(['feeling','hunger','cravings','readiness'].includes(key))return ratingText(value,i18n);
  if(key==='route')return routeLabel(value,i18n);
  if(key==='pain')return painLabel(value,i18n);
  if(key==='phase')return phaseLabel(value,i18n);
  // A supply's type is one of the app's words; a side effect's is the name it was saved with.
  if(key==='type'&&kind==='supplies')return supplyLabel(value,i18n);
  if(['start_date','end_date','original_date'].includes(key))return calendarDate(value);
  if(['valid_from_at','valid_until_at','scheduled_at','occurred_at'].includes(key))return formatTime(Date.parse(value),settings);
  if(key==='dates')return value.map(calendarDate).join(', ');
  if(key==='weekdays')return value.map(n=>['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][n]).join(', ');
  if(key==='steps')return value.map(s=>`${calendarDate(s.from_date)}: ${mg(s.dose,unit)}`).join('; ');
  if(key==='active'||key==='moved')return value?'Yes':'No';
  if(key==='rule')return {interval:'Every N days',weekdays:'Fixed weekdays',single:'Chosen dates'}[value]??value;
  return String(value);
}
function eventFacts(event,data){
  const settings=data.settings;
  if(event.purged)return event.purged===2?'<p>Deleted values are available only in the owner’s history during the review period.</p>':'<p>Deleted values were removed after 30 days.</p>';
  if(event.entity_kind==='imports'){
    const value=parse(event.after_json);
    return `<ul>${(value.metrics??[]).filter(metric=>METRICS.includes(metric)).map(metric=>{const n=value.counts?.[metric]??{};return `<li>${e(METRIC_LABELS[metric])}: ${n.created??0} created, ${n.updated??0} updated, ${n.unchanged??0} unchanged</li>`;}).join('')}</ul>`;
  }
  const sleep=['before_json','after_json','identity_json'].some(key=>parse(event[key]).metric==='sleep_hours');
  // 390b: a plan's Dose and Later doses use its own unit, also when the event carries no identity facts.
  const plan=['plan','plans','plan-reminders','occurrence','occurrences'].includes(event.entity_kind)?find(data.plans,String(event.entity_id??'').split(':')[0]):null;
  const sides=['before_json','after_json'].map(key=>parse(event[key]));
  return ['before_json','after_json'].map((key,i)=>{let value;try{value=JSON.parse(event[key]);}catch{value=null;}
    const identity={...plan,...parse(event.identity_json),...value};
    const unit=value?.dose_unit??sides.find(side=>side.dose_unit)?.dose_unit??medicationUnit(data,identity);
    const extra={dose_unit:'Dose unit',occurred_at:'Recorded time',kg:'Weight (kg)',notes:'Notes',local_date:'Date',feeling:'Feel',hunger:'Hunger',cravings:'Cravings',readiness:'Readiness',site_id:'Site',jab_site_id:'Site',pain:'Pain',severity:'Severity',type:'Type',pieces:'Pieces',total_mg:'Total medication (mg)',total_iu:'Total medicine (IU)',total_ml:'Total fluid (mL)',tablets_per_pack:'Tablets per pack',mg_per_tablet:'mg per tablet',enabled:'Enabled',channel:'Channel',lead_minutes:'Minutes before',again:'Repeat reminder',text_index:'Reminder text',full_details:'Full details',coach_changes:'Coach changes',supply_low:'Supply notice',time_format:'Time format',theme:'Theme',weight_unit:'Weight unit',height_cm:'Height (cm)',goal_weight_kg:'Goal weight (kg)',weight_change_start:'Count weight change from',now_text:'Now text',watch_text:'Watch text',tip_text:'Tip text',phase:'Phase',weekday:'Weekday',from_date:'From date',supply_id:'Supply',vial_id:'Supply',jab_id:'Dose',logged_jab_id:'Linked dose',brand_id:'Product',custom_id:'Medication',medication_id:'Medication',substance_id:'Substance',effect_id:'Side-effect type',first_used_override:'First used',position:'Order'};
    // 391a: a side without later doses shows no empty "Later doses" line.
    return `<h4>${i?'After':'Before'}</h4>${value?`<dl>${Object.entries(value).filter(([key,item])=>(labels[key]||extra[key])&&!(sleep&&['unit','original_unit'].includes(key))&&!(key==='steps'&&Array.isArray(item)&&!item.length)).map(([key,item])=>`<dt>${e(key==='dose'?`Dose (${unit})`:key==='total_mg'&&unit==='IU'?'Total medicine (IU)':labels[key]??extra[key])}</dt><dd class="notes">${e(sleep&&['value','original_value'].includes(key)&&Number.isFinite(item)?sleepText(item):keepMg(factValue(key,item,{...settings,timezone:value.timezone??settings.timezone},data,unit,event.entity_kind)))}</dd>`).join('')}</dl>`:'<p>Not present</p>'}`;
  }).join('');
}
export function changeLabel(event,settings,{owner=false}={}){
  const actor=owner&&event.actor_kind==='coach'?(event.actor_label||`Coach ${event.actor_ref}`):event.attribution;
  return `${verbs[event.action]??'Changed'} ${['api_key','oauth'].includes(event.actor_kind)?'':'by '}${actor} · ${formatTime(event.occurred_at,settings)}`;
}
export function attribution(data,kind,id){
  const event=(data.change_attribution??[]).find(e=>e.entity_kind===kind&&e.entity_id===id);
  if(!event||!data.view_context&&!['coach','deleted_coach'].includes(event.actor_kind))return '';
  const text=['api_key','oauth'].includes(event.actor_kind)?`${verbs[event.action]??'Changed'} · ${formatTime(event.occurred_at,data.settings)}`:changeLabel(event,data.settings,{owner:!data.view_context});
  return `<p class="fine change-attribution">${e(text)}</p>`;
}
// The panel's visibility rule. The server's first-page total applies the same
// rule in SQL (server/change-history.js), so N matches what Show all reveals.
export const historyVisible=event=>event.entity_kind==='metric-preferences'?METRICS.includes(event.entity_id)||event.entity_id==='main':!['before_json','after_json','identity_json'].some(key=>{const metric=parse(event[key]).metric;return metric&&!METRICS.includes(metric);})&&!(event.entity_kind==='imports'&&parse(event.after_json).metrics?.every(metric=>!METRICS.includes(metric)));
// 495a: the own view and coach view (app.js) both read the 10 newest changes first.
// The total does not depend on the limit, and toggleHistory's older pages keep 50.
export const HISTORY_FIRST_PAGE='coach-changes?limit=10';
// Folded, the panel shows the first page as before. "Show all N" and "Show
// fewer" use the list-disclosure.js control. Older events stay siblings of the
// first page's events, so the existing divider between events still applies.
export function historyPanel(data){
  const history=data.change_history,owner=!data.view_context,events=history?.events??[],first=history?.first_page??events.length,open=!!history?.expanded;
  if(history?.loading)return '<section class="panel change-history" id="change-history" aria-busy="true"><h2>Change history</h2><p class="muted" role="status">Loading…</p></section>';
  if(owner&&!events.length)return '';
  const shown=events.slice(0,first).filter(historyVisible),rest=events.slice(first).filter(historyVisible);
  // N is the server's count until every page is loaded, then the loaded events.
  const total=history?.next_cursor?history.total:shown.length+rest.length,counted=Number.isSafeInteger(total);
  const more=!history?.error&&(counted?total>shown.length:!!history?.next_cursor);
  const article=(event,older)=>{
    const automatic=['api_key','oauth'].includes(event.actor_kind),byline=e(changeLabel(event,data.settings,{owner}));
    return `<article class="change-event"${older?` data-history-rest${open?'':' hidden'}`:''}><h3>${e(event.entity_kind==='metric-preferences'&&event.entity_id==='main'?'Main source':kinds[event.entity_kind]??'Change')} · ${e(verbs[event.action]??'Changed')}</h3><p class="change-identity">${e(keepMg(historyIdentity(event,data)))}</p><p class="fine">${automatic?e(formatTime(event.occurred_at,data.settings)):byline}</p><details><summary>Change details</summary>${automatic?`<p class="fine">${byline}</p>`:''}${owner&&event.actor_kind==='coach'&&event.actor_email?`<p class="fine">Coach email: ${e(event.actor_email)}</p>`:''}${eventFacts(event,data)}</details></article>`;
  };
  return `<section class="panel change-history" id="change-history"><h2>Change history</h2>${history?.error?'<p>Change history could not be loaded.</p>':[...shown.map(event=>article(event,false)),...rest.map(event=>article(event,true))].join('')||(more?'':'<p>No changes recorded yet.</p>')}${more?`<button type="button" class="disclosure-toggle" data-history-more="${counted?total:''}" aria-controls="change-history" aria-expanded="${open}">${open?'Show fewer':counted?`Show all ${total}`:'Show all'}</button>`:''}</section>`;
}
const cursorParts=value=>{const match=/^(\d+):(.+)$/.exec(value??'');return match&&[Number(match[1]),match[2]];};
// Each page cursor must be strictly older than the one before, as the server orders them.
const olderCursor=(next,previous)=>{const a=cursorParts(next),b=cursorParts(previous);return !!a&&!!b&&(a[0]<b[0]||a[0]===b[0]&&a[1]<b[1]);};
// Show all first loads the older pages: one request at a time, at most 50
// events each, until the history ends. Afterwards the panel folds and unfolds
// in place without requests. accept() keeps the caller's coach revision check.
export async function toggleHistory(root,button,{data,api,current,accept,draw}){
  const history=data.change_history,open=button.getAttribute('aria-expanded')!=='true';
  if(!history.next_cursor||!open){
    const panel=root.querySelector('#'+button.getAttribute('aria-controls'));if(!panel)return;
    for(const row of panel.querySelectorAll('[data-history-rest]'))row.hidden=!open;
    button.setAttribute('aria-expanded',String(open));button.textContent=open?'Show fewer':`Show all ${button.dataset.historyMore}`;
    history.expanded=open;focusListToggle(button);return;
  }
  let next={...history,first_page:history.first_page??history.events.length};
  button.disabled=true;
  try{
    while(next.next_cursor){
      const page=await api('coach-changes?before='+encodeURIComponent(next.next_cursor));
      if(!current()||!accept(page))return;
      if(page.next_cursor!==null&&!olderCursor(page.next_cursor,next.next_cursor))throw new Error('Change history could not be loaded.');
      // Keep each loaded page, so Show all resumes here after a failed request.
      next={...next,events:[...next.events,...page.events],next_cursor:page.next_cursor};data.change_history=next;
    }
  }catch(error){if(current())button.disabled=false;throw error;}
  data.change_history={...next,expanded:true};draw();
  focusListToggle(root.querySelector('[data-history-more]'));
}
export function ownerAttribution(html,data){
  return html.replace(/(<form\b[^>]*data-form="(medication|site|effect-type)"[^>]*>[\s\S]*?<\/form>)/g,(whole,form,kind)=>{
    const id=/data-id="([^"]+)"/.exec(form)?.[1];return whole+(id?attribution(data,{medication:'custom_medication',site:'site','effect-type':'effect'}[kind],id):'');
  });
}
