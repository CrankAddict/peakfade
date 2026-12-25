import { medicationUnit } from './catalog.js';
import { pairedDose, doseComponents } from './composition.js';
import { mg, keepMg, escapeHTML as e } from './chart.js';
import { formatTime, formatClock, dateFormat } from './time.js';
import { i18nOf, actorName, effectName, entryEffect, painLabel, phaseLabel, ratingText, routeLabel, siteName, supplyLabel } from './i18n/labels.js';
import { readableZone } from './entry-time.js';
import { METRICS } from './daily-metrics.js';
import { metricLabel, sleepText } from './metric-ui.js';
import { focusListToggle } from './list-disclosure.js';
// i18n-3-4: the panel's words are the catalog's (logbook.history.*), and so are the change lines that
// Logbook rows show (attribution). Each action has its word and its whole lines: "Edited by {actor} ·
// {time}", and "Edited {actor} · {time}" for a key or an AI connection, whose name the server gives
// with its "via". Who made a change is the server's text (server/change-history.js historyProjection).
const action=(word,by,via)=>({word,by,via});
const ACTIONS={
  note_added:action('logbook.history.action.noteAdded','logbook.history.by.noteAdded','logbook.history.via.noteAdded'),
  note_changed:action('logbook.history.action.noteChanged','logbook.history.by.noteChanged','logbook.history.via.noteChanged'),
  note_removed:action('logbook.history.action.noteRemoved','logbook.history.by.noteRemoved','logbook.history.via.noteRemoved'),
  created:action('logbook.history.action.created','logbook.history.by.created','logbook.history.via.created'),
  edited:action('logbook.history.action.edited','logbook.history.by.edited','logbook.history.via.edited'),
  ended:action('logbook.history.action.ended','logbook.history.by.ended','logbook.history.via.ended'),
  deleted:action('logbook.history.action.deleted','logbook.history.by.deleted','logbook.history.via.deleted'),
  moved:action('logbook.history.action.moved','logbook.history.by.moved','logbook.history.via.moved'),
  skipped:action('logbook.history.action.skipped','logbook.history.by.skipped','logbook.history.via.skipped'),
  reset:action('logbook.history.action.reset','logbook.history.by.reset','logbook.history.via.reset'),
  added:action('logbook.history.action.added','logbook.history.by.added','logbook.history.via.added'),
  archived:action('logbook.history.action.archived','logbook.history.by.archived','logbook.history.via.archived'),
  imported:action('logbook.history.action.imported','logbook.history.by.imported','logbook.history.via.imported'),
  // early-dose-1: "No, keep the planned dose", saved by a key or an AI connection (server/api-writes.js).
  kept:action('logbook.history.action.kept','logbook.history.by.kept','logbook.history.via.kept'),
};
const CHANGED=action('logbook.history.action.changed','logbook.history.by.changed','logbook.history.via.changed');
const actionOf=event=>Object.hasOwn(ACTIONS,event.action)?ACTIONS[event.action]:CHANGED;
// Each record kind has its name and the whole line for one that was deleted, and a named kind the line for
// one whose name is gone ("Deleted dose", "Removed supply"), so no line is built from the name.
const lines=(name,deleted,removed)=>({name,deleted,removed});
const PLAN=lines('logbook.history.kind.plan','logbook.history.deleted.plan'),PLANNED=lines('logbook.history.kind.plannedDose','logbook.history.deleted.plannedDose');
const SITE=lines('logbook.history.kind.injectionSite','logbook.history.deleted.injectionSite','logbook.history.removed.injectionSite');
const EFFECT=lines('logbook.history.kind.sideEffectType','logbook.history.deleted.sideEffectType','logbook.history.removed.sideEffectType');
const KINDS={plan:PLAN,occurrence:PLANNED,custom_medication:lines('logbook.history.kind.customMedication','logbook.history.deleted.customMedication','logbook.history.removed.customMedication'),site:SITE,effect:EFFECT,
  doses:lines('logbook.history.kind.dose','logbook.history.deleted.dose'),weights:lines('logbook.history.kind.weight','logbook.history.deleted.weight'),
  'side-effects':lines('logbook.history.kind.sideEffect','logbook.history.deleted.sideEffect'),'check-ins':lines('logbook.history.kind.checkIn','logbook.history.deleted.checkIn'),
  supplies:lines('logbook.history.kind.supply','logbook.history.deleted.supply','logbook.history.removed.supply'),sites:SITE,effects:EFFECT,
  medications:lines('logbook.history.kind.medication','logbook.history.deleted.medication','logbook.history.removed.medication'),
  'medication-model':lines('logbook.history.kind.medicationModel','logbook.history.deleted.medicationModel'),plans:PLAN,occurrences:PLANNED,
  'phase-texts':lines('logbook.history.kind.phaseText','logbook.history.deleted.phaseText'),settings:lines('logbook.history.kind.settings','logbook.history.deleted.settings'),
  reminders:lines('logbook.history.kind.reminders','logbook.history.deleted.reminders'),'plan-reminders':lines('logbook.history.kind.planReminder','logbook.history.deleted.planReminder'),
  imports:lines('logbook.history.kind.dailyMeasurements','logbook.history.deleted.dailyMeasurements'),metrics:lines('logbook.history.kind.measurement','logbook.history.deleted.measurement'),
  'metric-preferences':lines('logbook.history.kind.preferredSource','logbook.history.deleted.preferredSource')};
const RECORD=lines('logbook.history.kind.record','logbook.history.deleted.record');
const kindOf=event=>Object.hasOwn(KINDS,event.entity_kind)?KINDS[event.entity_kind]:RECORD;
// The facts' names by their stored field. A dose's name says its own unit (logbook.history.field.dose).
const FIELDS={coach_note:'logbook.history.field.coachNote',name:'logbook.history.field.name',route:'logbook.history.field.route',half_life:'logbook.history.field.halfLife',tmax:'logbook.history.field.tmax',
  bioavailability:'logbook.history.field.bioavailability',rule:'logbook.history.field.rule',interval_days:'logbook.history.field.intervalDays',local_time:'logbook.history.field.localTime',
  timezone:'logbook.history.field.timeZone',start_date:'logbook.history.field.startDate',end_date:'logbook.history.field.endDate',dose:'logbook.history.field.dose',max_count:'logbook.history.field.maxCount',
  fold:'logbook.history.field.fold',active:'logbook.history.field.active',valid_from_at:'logbook.history.field.validFrom',valid_until_at:'logbook.history.field.validUntil',weekdays:'logbook.history.field.weekdays',
  dates:'logbook.history.field.dates',steps:'logbook.history.field.steps',jab_notes:'logbook.history.field.notes',original_date:'logbook.history.field.originalDate',scheduled_at:'logbook.history.field.scheduledAt',
  status:'logbook.history.field.status',moved:'logbook.history.field.moved',entry_timezone:'logbook.history.field.timeZone',metric:'logbook.history.field.metric',value:'logbook.history.field.value',
  unit:'logbook.history.field.unit',hrv_type:'logbook.history.field.hrvType',source_label:'logbook.history.field.source',source_id:'logbook.history.field.source',original_value:'logbook.history.field.originalValue',
  original_unit:'logbook.history.field.originalUnit',manual_override:'logbook.history.field.manualOverride',observed_at:'logbook.history.field.observedAt',
  dose_unit:'logbook.history.field.doseUnit',occurred_at:'logbook.history.field.occurredAt',kg:'logbook.history.field.kg',notes:'logbook.history.field.notes',local_date:'logbook.history.field.localDate',
  feeling:'logbook.history.field.feeling',hunger:'logbook.history.field.hunger',cravings:'logbook.history.field.cravings',readiness:'logbook.history.field.readiness',site_id:'logbook.history.field.site',
  jab_site_id:'logbook.history.field.site',pain:'logbook.history.field.pain',severity:'logbook.history.field.severity',type:'logbook.history.field.type',pieces:'logbook.history.field.pieces',
  total_mg:'logbook.history.field.totalMg',total_iu:'logbook.history.field.totalIu',total_ml:'logbook.history.field.totalMl',tablets_per_pack:'logbook.history.field.tabletsPerPack',
  mg_per_tablet:'logbook.history.field.mgPerTablet',enabled:'logbook.history.field.enabled',channel:'logbook.history.field.channel',lead_minutes:'logbook.history.field.leadMinutes',
  again:'logbook.history.field.again',text_index:'logbook.history.field.textIndex',full_details:'logbook.history.field.fullDetails',coach_changes:'logbook.history.field.coachChanges',
  supply_low:'logbook.history.field.supplyLow',time_format:'logbook.history.field.timeFormat',theme:'logbook.history.field.theme',weight_unit:'logbook.history.field.weightUnit',
  height_cm:'logbook.history.field.heightCm',goal_weight_kg:'logbook.history.field.goalWeightKg',weight_change_start:'logbook.history.field.weightChangeStart',now_text:'logbook.history.field.nowText',
  watch_text:'logbook.history.field.watchText',tip_text:'logbook.history.field.tipText',phase:'logbook.history.field.phase',weekday:'logbook.history.field.weekday',from_date:'logbook.history.field.fromDate',
  supply_id:'logbook.history.field.supply',vial_id:'logbook.history.field.supply',jab_id:'logbook.history.field.doseRecord',logged_jab_id:'logbook.history.field.linkedDose',brand_id:'logbook.history.field.product',
  custom_id:'logbook.history.field.medication',medication_id:'logbook.history.field.medication',substance_id:'logbook.history.field.substance',effect_id:'logbook.history.field.sideEffectType',
  first_used_override:'logbook.history.field.firstUsed',position:'logbook.history.field.order',
  // dose-enable-1 (Daniel P31 a): a CagriSema or Glemway supply's pens (0041), in the supply form's words.
  pens:'logbook.history.field.pens',mg_per_pen:'logbook.history.field.mgPerPen'};
// dose-enable-1 (P31 a): a pen supply's totals add up its pens, so its facts leave them out (no summed number, G1a).
const PEN_TOTALS=['total_mg','total_iu','total_ml'];
// Stored codes a fact shows by their label: a plan's rule and repeated clock hour, a planned dose's status,
// the reminder channel and theme, the switches (stored 0 or 1) and the time format. Another code is shown
// as it is stored.
const SWITCH={0:'logbook.history.value.off',1:'logbook.history.value.on',false:'logbook.history.value.off',true:'logbook.history.value.on'};
const VALUES={rule:{interval:'logbook.history.value.ruleInterval',weekdays:'logbook.history.value.ruleWeekdays',single:'logbook.history.value.ruleSingle'},
  enabled:SWITCH,again:SWITCH,full_details:SWITCH,coach_changes:SWITCH,supply_low:SWITCH,manual_override:SWITCH,
  time_format:{12:'shell.setup.time12',24:'shell.setup.time24'},
  fold:{earlier:'logbook.history.value.foldEarlier',later:'logbook.history.value.foldLater'},
  status:{planned:'logbook.history.value.statusPlanned',skipped:'logbook.history.value.statusSkipped',done:'logbook.history.value.statusDone'},
  channel:{push:'logbook.history.value.channelPush',email:'logbook.history.value.channelEmail',both:'logbook.history.value.channelBoth'},
  theme:{system:'logbook.history.value.themeSystem',light:'logbook.history.value.themeLight',dark:'logbook.history.value.themeDark'}};
// A plan's schedule as one phrase, with its time and its start date when it has them: alone, "at {time}",
// "from {start}", and both. Weekdays or one date alone are data, without words.
const SCHEDULES={
  every:['logbook.history.plan.every','logbook.history.plan.everyAt','logbook.history.plan.everyFrom','logbook.history.plan.everyAtFrom'],
  weekdays:[null,'logbook.history.plan.weekdaysAt','logbook.history.plan.weekdaysFrom','logbook.history.plan.weekdaysAtFrom'],
  fixedWeekdays:['logbook.history.value.ruleWeekdays','logbook.history.plan.fixedWeekdaysAt','logbook.history.plan.fixedWeekdaysFrom','logbook.history.plan.fixedWeekdaysAtFrom'],
  date:[null,'logbook.history.plan.dateAt','logbook.history.plan.dateFrom','logbook.history.plan.dateAtFrom'],
  dates:['logbook.history.plan.dates','logbook.history.plan.datesAt','logbook.history.plan.datesFrom','logbook.history.plan.datesAtFrom'],
  chosenDates:['logbook.history.value.ruleSingle','logbook.history.plan.chosenDatesAt','logbook.history.plan.chosenDatesFrom','logbook.history.plan.chosenDatesAtFrom'],
  unknown:[null,'logbook.history.plan.at','logbook.history.plan.from','logbook.history.plan.atFrom'],
};
// Dates and weekday names follow the locale; without one they are British English, as before.
const calendarDate=(value,locale)=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},locale).format(new Date(value+'T12:00:00Z'));
const WEEKDAYS={short:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],long:['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']};
const weekdayName=(day,width,locale)=>!locale?WEEKDAYS[width][day]:Number.isInteger(day)&&day>=0&&day<7?dateFormat({weekday:width,timeZone:'UTC'},locale).format(new Date(Date.UTC(2000,0,2+day))):undefined;
const aliases={plan:'plans',occurrence:'occurrences',custom_medication:'medications',site:'sites',effect:'effects'};
const parse=value=>{try{return JSON.parse(value)??{};}catch{return {};}};
const find=(rows,id)=>(rows??[]).find(row=>row.id===id);
const medicine=(data,value)=>{
  const id=value.medication_id??value.brand_id??value.custom_id??value.substance_id??value.substance_key;
  return find(data.choices,id)?.name??find(data.substances,id)?.name??i18nOf(data).t('logbook.history.removed.medication');
};
function recordTime(value,settings){
  const date=value.date_only?value.entry_date:value.time_not_set?value.local_date:null;
  if(date)return calendarDate(date,settings?.locale);
  const at=Date.parse(value.scheduled_at??value.occurred_at);
  if(Number.isFinite(at))return formatTime(at,{...settings,timezone:value.timezone??settings.timezone});
  return value.local_date?calendarDate(value.local_date,settings?.locale):value.original_date?calendarDate(value.original_date,settings?.locale):'';
}
// dose-text-1: a combination dose or plan reads as its pen, "Glemway 1.7 mg/1.7 mg" (composition.js pairedDose).
function doseIdentity(value,data){
  return [medicine(data,value)+(Number.isFinite(value.dose)?` ${pairedDose(data,value,mg(value.dose,medicationUnit(data,value)))}`:''),recordTime(value,data.settings)].filter(Boolean).join(', ');
}
function planIdentity(value,data){
  const {t,tn}=i18nOf(data),locale=data.settings?.locale,dates=value.dates??[];
  const time=value.local_time?formatClock(Date.parse('2000-01-01T'+value.local_time+':00Z'),{...data.settings,timezone:'UTC'}):'';
  const start=value.start_date?calendarDate(value.start_date,locale):'',form=(time?1:0)+(start?2:0),values={time,start};
  const days=value.rule==='weekdays'?(value.weekdays??[]).map(day=>weekdayName(day,'short',locale)).join(', '):'',date=value.rule==='single'&&dates.length?calendarDate(dates[0],locale):'';
  const schedule=value.rule==='interval'?tn(SCHEDULES.every[form],value.interval_days,values)
    :value.rule==='weekdays'?(!days?t(SCHEDULES.fixedWeekdays[form],values):form?t(SCHEDULES.weekdays[form],{days,...values}):days)
    :value.rule==='single'?(!date?t(SCHEDULES.chosenDates[form],values):dates.length>1?tn(SCHEDULES.dates[form],dates.length-1,{date,...values}):form?t(SCHEDULES.date[form],{date,...values}):date)
    // A rule the app does not know (planner.js refuses one) has no schedule words; its time keeps the space before it.
    :form?(time?' ':'')+t(SCHEDULES.unknown[form],values):'';
  return [medicine(data,value)+(Number.isFinite(value.dose)?` ${pairedDose(data,value,mg(value.dose,medicationUnit(data,value)))}`:''),schedule].filter(Boolean).join(', ');
}
export function historyIdentity(event,data){
  const kind=aliases[event.entity_kind]??event.entity_kind,record=kindOf(event),i18n=i18nOf(data),{t}=i18n;
  if(event.purged)return t(record.deleted);
  const table={doses:'jabs',weights:'weights','side-effects':'side_effects','check-ins':'check_ins',supplies:'vials',sites:'sites',effects:'effect_types',medications:'substances',plans:'plans','plan-reminders':'plans'}[kind];
  const current=table?find(data[table],event.entity_id):null,identity=parse(event.identity_json);
  const value=Object.keys(identity).length?identity:current??{...parse(event.before_json),...parse(event.after_json)};
  if(kind==='imports')return i18n.tn('logbook.history.identity.imports',value.days,{metrics:(value.metrics??[]).filter(m=>METRICS.includes(m)).map(m=>metricLabel(m,i18n)).join(', ')});
  if(kind==='metrics')return [metricLabel(value.metric,i18n)??t('logbook.history.kind.measurement'),value.local_date?calendarDate(value.local_date,data.settings?.locale):'',value.hrv_type].filter(Boolean).join(', ');
  if(kind==='metric-preferences')return event.entity_id==='main'?t('logbook.history.identity.allMeasurements'):metricLabel(event.entity_id,i18n)??t('logbook.history.kind.measurement');
  if(kind==='doses')return value.occurred_at?doseIdentity(value,data):t('logbook.history.deleted.dose');
  if(['weights','check-ins'].includes(kind))return recordTime(value,data.settings)||t(record.deleted);
  if(kind==='side-effects')return [entryEffect(data,value,i18n)??t('logbook.history.removed.sideEffectType'),recordTime(value,data.settings)].filter(Boolean).join(', ');
  if(['plans','plan-reminders'].includes(kind))return value.rule?planIdentity(value,data):t('logbook.history.deleted.plan');
  if(kind==='occurrences'){
    const plan=find(data.plans,event.entity_id?.split(':')[0]),kept=event.action==='kept'?parse(event.after_json):null;
    const planned=[medicine(data,{...plan,...value}),recordTime({...value,...(kept?{scheduled_at:kept.scheduled_at}:{})},data.settings)].filter(Boolean).join(', ');
    if(!kept)return planned;
    // Kept: also the logged dose that was not this one, as it is now, or that it has been deleted.
    const dose=find(data.jabs,kept.jab_id);
    return dose?t('logbook.history.identity.kept',{planned,logged:recordTime(dose,data.settings)}):t('logbook.history.identity.keptRemoved',{planned});
  }
  if(kind==='phase-texts')return [medicine(data,value),phaseLabel(value.phase,i18n)].filter(Boolean).join(', ');
  if(kind==='medication-model')return value.name??find(data.substances,event.entity_id)?.name??t('logbook.history.removed.medication');
  // A default site or built-in side effect is named by its label while it keeps its own name (labels.js).
  if(kind==='sites')return siteName({id:event.entity_id,name:value.name},i18n)??t(record.removed);
  if(kind==='effects')return effectName({...find(data.effect_types,event.entity_id),id:event.entity_id,name:value.name},i18n)??t(record.removed);
  if(['supplies','medications'].includes(kind))return value.name??t(record.removed);
  return t(record.name);
}
function referenceName(key,value,data){
  const i18n=i18nOf(data),{t}=i18n;
  if(['site_id','jab_site_id'].includes(key))return siteName(find(data.sites,value),i18n)??t('logbook.history.removed.site');
  if(['supply_id','vial_id'].includes(key))return find(data.vials,value)?.name??t('logbook.history.removed.supply');
  if(key==='effect_id')return effectName(find(data.effect_types,value),i18n)??t('logbook.history.removed.sideEffectType');
  if(key==='brand_id')return find(data.choices,value)?.name??t('logbook.history.removed.product');
  if(['custom_id','medication_id','substance_id'].includes(key))return medicine(data,{medication_id:value});
  if(['jab_id','logged_jab_id'].includes(key)){const row=find(data.jabs,value);return row?doseIdentity(row,data):t('logbook.history.removed.dose');}
  return null;
}
// identity: the record the fact belongs to; a combination's dose and later doses are its pair (dose-text-1), "1.7/1.7"
// under a name that already says the unit.
function factValue(key,value,settings,data,unit,kind,identity={}){
  const i18n=i18nOf(data),{t}=i18n,locale=settings.locale;
  if(key==='dose_unit')return value??'mg';
  if(key==='weight_change_start')return value==null?t('logbook.history.value.firstDose'):value==='first_weigh_in'?t('logbook.history.value.firstWeighIn'):calendarDate(value,locale);
  if(value==null||value==='')return t('logbook.history.value.notSet');
  if(['timezone','entry_timezone'].includes(key))return readableZone(value);
  if(key==='metric')return metricLabel(value,i18n)??value;
  if(key==='source_id')return value==='manual'?t('values.source.manual'):find(data.metric_sources,value)?.label??t('logbook.history.removed.source');
  if(key==='observed_at')return formatTime(Date.parse(value),settings);
  const reference=referenceName(key,value,data);if(reference!==null)return reference;
  if(['feeling','hunger','cravings','readiness'].includes(key))return ratingText(value,i18n);
  if(key==='route')return routeLabel(value,i18n);
  if(key==='pain')return painLabel(value,i18n);
  if(key==='phase')return phaseLabel(value,i18n);
  // A supply's type is one of the app's words; a side effect's is the name it was saved with.
  if(key==='type'&&kind==='supplies')return supplyLabel(value,i18n);
  if(['start_date','end_date','original_date'].includes(key))return calendarDate(value,locale);
  if(['valid_from_at','valid_until_at','scheduled_at','occurred_at'].includes(key))return formatTime(Date.parse(value),settings);
  if(key==='dates')return value.map(date=>calendarDate(date,locale)).join(', ');
  if(key==='weekdays')return value.map(day=>weekdayName(day,'long',locale)).join(', ');
  if(key==='steps')return value.map(s=>`${calendarDate(s.from_date,locale)}: ${pairedDose(data,identity,mg(s.dose,unit))}`).join('; ');
  if(key==='dose'&&Number.isFinite(value))return pairedDose(data,identity,String(value));
  // dose-enable-1 (P31 a): a pen's strength as on the pen, "2.4/2.4" under "Strength per pen (mg)", as a dose is.
  if(key==='mg_per_pen'&&Number.isFinite(value))return pairedDose(data,identity,String(value));
  if(key==='active'||key==='moved')return t(value?'logbook.history.value.yes':'logbook.history.value.no');
  return Object.hasOwn(VALUES,key)&&Object.hasOwn(VALUES[key],value)?t(VALUES[key][value]):String(value);
}
function eventFacts(event,data){
  const settings=data.settings,i18n=i18nOf(data),{t,th}=i18n;
  if(event.purged)return `<p>${th(event.purged===2?'logbook.history.purgedReview':'logbook.history.purgedRemoved')}</p>`;
  if(event.entity_kind==='imports'){
    const value=parse(event.after_json);
    return `<ul>${(value.metrics??[]).filter(metric=>METRICS.includes(metric)).map(metric=>{const n=value.counts?.[metric]??{};return `<li>${th('logbook.history.importCounts',{},{metric:metricLabel(metric,i18n),created:n.created??0,updated:n.updated??0,unchanged:n.unchanged??0})}</li>`;}).join('')}</ul>`;
  }
  // early-dose-1: a kept planned dose is as it was, so its facts have no before and after.
  if(event.action==='kept'){
    const value=parse(event.after_json),planned={...settings,timezone:parse(event.identity_json).timezone??settings.timezone};
    return `<dl><dt>${th('logbook.history.field.scheduledAt')}</dt><dd class="notes">${e(factValue('scheduled_at',value.scheduled_at,planned,data))}</dd><dt>${th('logbook.history.field.notThisDose')}</dt><dd class="notes">${e(keepMg(factValue('jab_id',value.jab_id,settings,data)))}</dd></dl>`;
  }
  const sleep=['before_json','after_json','identity_json'].some(key=>parse(event[key]).metric==='sleep_hours');
  // 390b: a plan's Dose and Later doses use its own unit, also when the event carries no identity facts.
  const plan=['plan','plans','plan-reminders','occurrence','occurrences'].includes(event.entity_kind)?find(data.plans,String(event.entity_id??'').split(':')[0]):null;
  const sides=['before_json','after_json'].map(key=>parse(event[key]));
  // dose-enable-1 (P31 a): a CagriSema or Glemway supply, by its pens or its product on either side or as it is now (an
  // edit's sides hold only what changed). Only such a supply takes its current row into the facts' identity.
  const supply=event.entity_kind==='supplies'?{...find(data.vials,event.entity_id),...sides[0],...sides[1]}:null;
  const penSupply=!!supply&&(supply.pens!=null||supply.mg_per_pen!=null||doseComponents(data,supply.brand_id).length>0);
  return ['before_json','after_json'].map((key,i)=>{let value;try{value=JSON.parse(event[key]);}catch{value=null;}
    const identity={...plan,...(penSupply?supply:{}),...parse(event.identity_json),...value};
    const unit=value?.dose_unit??sides.find(side=>side.dose_unit)?.dose_unit??medicationUnit(data,identity);
    // 391a: a side without later doses shows no empty "Later doses" line.
    return `<h4>${th(i?'logbook.history.after':'logbook.history.before')}</h4>${value?`<dl>${Object.entries(value).filter(([key,item])=>Object.hasOwn(FIELDS,key)&&!(sleep&&['unit','original_unit'].includes(key))&&!(key==='steps'&&Array.isArray(item)&&!item.length)&&!(penSupply&&PEN_TOTALS.includes(key))).map(([key,item])=>`<dt>${e(key==='dose'?t('logbook.history.field.dose',{unit}):key==='total_mg'&&unit==='IU'?t('logbook.history.field.totalIu'):t(FIELDS[key]))}</dt><dd class="notes">${e(sleep&&['value','original_value'].includes(key)&&Number.isFinite(item)?sleepText(item,i18n):keepMg(factValue(key,item,{...settings,timezone:value.timezone??settings.timezone},data,unit,event.entity_kind,identity)))}</dd>`).join('')}</dl>`:`<p>${th('logbook.history.notPresent')}</p>`}`;
  }).join('');
}
// Who made a change: a coach by the owner's own label, otherwise the server's code (labels.js actorName). Its catalog line
// has the action, so "Edited by Anna · 14 Mar 2030, 10:00" is one sentence for a translator.
export function changeLabel(event,settings,{owner=false,i18n=i18nOf()}={}){
  const {t}=i18n,{by,via}=actionOf(event);
  const actor=owner&&event.actor_kind==='coach'?(event.actor_label||t('logbook.history.coach',{ref:String(event.actor_ref)})):actorName(event,i18n);
  return t(['api_key','oauth'].includes(event.actor_kind)?via:by,{actor:String(actor),time:formatTime(event.occurred_at,settings)});
}
export function attribution(data,kind,id){
  const event=(data.change_attribution??[]).find(e=>e.entity_kind===kind&&e.entity_id===id);
  if(!event||!data.view_context&&!['coach','deleted_coach'].includes(event.actor_kind))return '';
  const i18n=i18nOf(data),text=['api_key','oauth'].includes(event.actor_kind)?i18n.t('logbook.history.automatic',{action:i18n.t(actionOf(event).word),time:formatTime(event.occurred_at,data.settings)}):changeLabel(event,data.settings,{owner:!data.view_context,i18n});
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
  const history=data.change_history,owner=!data.view_context,events=history?.events??[],first=history?.first_page??events.length,open=!!history?.expanded,i18n=i18nOf(data),{t,th}=i18n;
  if(history?.loading)return `<section class="panel change-history" id="change-history" aria-busy="true"><h2>${th('logbook.history.title')}</h2><p class="muted" role="status">${th('logbook.history.loading')}</p></section>`;
  if(owner&&!events.length)return '';
  const shown=events.slice(0,first).filter(historyVisible),rest=events.slice(first).filter(historyVisible);
  // N is the server's count until every page is loaded, then the loaded events.
  const total=history?.next_cursor?history.total:shown.length+rest.length,counted=Number.isSafeInteger(total);
  const more=!history?.error&&(counted?total>shown.length:!!history?.next_cursor);
  const article=(event,older)=>{
    const automatic=['api_key','oauth'].includes(event.actor_kind),byline=e(changeLabel(event,data.settings,{owner,i18n}));
    const name=event.entity_kind==='metric-preferences'&&event.entity_id==='main'?'logbook.history.kind.mainSource':Object.hasOwn(KINDS,event.entity_kind)?KINDS[event.entity_kind].name:'logbook.history.kind.change';
    return `<article class="change-event"${older?` data-history-rest${open?'':' hidden'}`:''}><h3>${th('logbook.history.heading',{},{kind:t(name),action:t(actionOf(event).word)})}</h3><p class="change-identity">${e(keepMg(historyIdentity(event,data)))}</p><p class="fine">${automatic?e(formatTime(event.occurred_at,data.settings)):byline}</p><details><summary>${th('logbook.history.details')}</summary>${automatic?`<p class="fine">${byline}</p>`:''}${owner&&event.actor_kind==='coach'&&event.actor_email?`<p class="fine">${th('logbook.history.coachEmail',{},{email:event.actor_email})}</p>`:''}${eventFacts(event,data)}</details></article>`;
  };
  // The control's words are the list control's (common.list.*); a count not known yet says "Show all".
  return `<section class="panel change-history" id="change-history"><h2>${th('logbook.history.title')}</h2>${history?.error?`<p>${th('logbook.history.failed')}</p>`:[...shown.map(event=>article(event,false)),...rest.map(event=>article(event,true))].join('')||(more?'':`<p>${th('logbook.history.none')}</p>`)}${more?`<button type="button" class="disclosure-toggle" data-history-more="${counted?total:''}" aria-controls="change-history" aria-expanded="${open}">${open?th('common.list.showFewer'):counted?th('common.list.showAll',{},{count:total}):th('logbook.history.showAll')}</button>`:''}</section>`;
}
const cursorParts=value=>{const match=/^(\d+):(.+)$/.exec(value??'');return match&&[Number(match[1]),match[2]];};
// Each page cursor must be strictly older than the one before, as the server orders them.
const olderCursor=(next,previous)=>{const a=cursorParts(next),b=cursorParts(previous);return !!a&&!!b&&(a[0]<b[0]||a[0]===b[0]&&a[1]<b[1]);};
// Show all first loads the older pages: one request at a time, at most 50
// events each, until the history ends. Afterwards the panel folds and unfolds
// in place without requests. accept() keeps the caller's coach revision check.
export async function toggleHistory(root,button,{data,api,current,accept,draw}){
  const history=data.change_history,open=button.getAttribute('aria-expanded')!=='true',{t}=i18nOf(data);
  if(!history.next_cursor||!open){
    const panel=root.querySelector('#'+button.getAttribute('aria-controls'));if(!panel)return;
    for(const row of panel.querySelectorAll('[data-history-rest]'))row.hidden=!open;
    button.setAttribute('aria-expanded',String(open));button.textContent=open?t('common.list.showFewer'):t('common.list.showAll',{count:button.dataset.historyMore});
    history.expanded=open;focusListToggle(button);return;
  }
  let next={...history,first_page:history.first_page??history.events.length};
  button.disabled=true;
  try{
    while(next.next_cursor){
      const page=await api('coach-changes?before='+encodeURIComponent(next.next_cursor));
      if(!current()||!accept(page))return;
      if(page.next_cursor!==null&&!olderCursor(page.next_cursor,next.next_cursor))throw new Error(t('logbook.history.failed'));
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
