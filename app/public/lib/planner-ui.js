import { listRemainder } from './list-disclosure.js';
import { DAY } from './engine.js';
import { parseDecimal, decimalMark, decimalText, isOpenAmount } from './decimal.js';
import { mg, keepMg, escapeHTML as e, renderChart, renderReadout, renderKey, chartBounds, COLORS } from './chart.js';
import { formatTime, localInput, formatDay, formatClock, formatPhaseTime, formatCurveTime, dateFormat } from './time.js';
import { UPCOMING_DAYS, PROJECTION_DAYS, localDate, validDate, addDays, dateDistance, occurrence, occurrences, withLinkedHistory, occurrenceStatus, projectedJabs, validatePlan, wallInstant, carryOverrides } from './planner.js';
import { firstMinute } from './jab-flow.js';
import { phaseAt, phaseTexts, phaseDuration, nextPhaseChange, defaultPhaseTexts, overridePhaseTexts, watchProduct, latestDose, PHASES, WATCH_LIMIT, WATCH_LINES, TIP_LINES } from './phases.js';
import { yourLogs, sideEffectDays, monthLogEntries } from './logs.js';
import { dosePartsHTML, renderLogRow, renderMonthCalendar, calendarLogDays, calendarLogLabel, calendarLogMarks, calendarLogKey, calendarLabel } from './logs-ui.js';
import { valueSources, titleLines } from './intervals-ui.js';
import { phaseSourceLink } from './sources.js';
import { hasLevel, customDoseUnit, doseUnit, medicationUnit } from './catalog.js';
import { componentsOf, doseComponents, doseParts, expandDoses, lineName, lineOrder, pairedDose } from './composition.js';
import { medicationSelect, doseLabel, dosePreview, refreshDosePreviews } from './medication-ui.js';
import { renderCoachNote, renderDoseNotes, noteField, savedDoseNotes } from './coach-notes.js';
import { attribution } from './coach-history.js';
import { nativeInput, timeFields, clockInstant, entrySettings, entryStamp, offsetMinutes, shortZone, readableZone } from './entry-time.js';
import { i18nOf, effectNames, occurrenceLabel, phaseLabel, siteName } from './i18n/labels.js';

// overview-zone-2: the one rule for naming a zone. What to write after a time on the clock of `zone`: its short name, " EST",
// when one of the other zones shows another time at that very moment, and nothing when they all show the same or aren't known.
export const zoneName=(at,zone,...others)=>others.some(other=>other&&other!==zone&&offsetMinutes(at,other)!==offsetMinutes(at,zone))?` ${shortZone(at,zone)}`:'';
// For a logged or planned dose whose time is on the account's clock: the account's zone, by the dose's own zone. A dose
// without one has the account's, as in its own row (entrySettings), so nothing is named.
const accountZoneName=(dose,settings)=>zoneName(dose.at,settings.timezone,entrySettings(dose,settings).timezone);
// The date and time in the title of a dose's dot in Overview's level graph and, since plan-zone-1, in the plan editor's
// (draftChart; chart.js doseTime). Overview's is on the account's clock. The editor's is on the clock the editor works in
// (plan-edit-zone-1) and names it also where one of the `others` shows another time (draftPlot's zones).
export const doseTime=(settings,...others)=>dose=>formatTime(dose.at,settings)+zoneName(dose.at,settings.timezone,entrySettings(dose,settings).timezone,...others);
// plan-edit-zone-1: the zone the plan editor works in. A saved plan keeps its own until the person chooses to move it to the
// account's (moved); a new plan has the account's. The form, Next doses, the graph, the notice and the save all read it here.
export const editorZone=(data,plan,moved=false)=>!moved&&plan?.timezone||data.settings.timezone;
const savedZone=(data,oldId)=>data.plans?.find(v=>v.id===oldId)?.timezone;
// Whether two zones ever show another time in the year from now, looked at once a day: New York and Copenhagen do, Phoenix and
// Denver do in summer, Copenhagen and Oslo never do.
const clocksDiffer=(a,b,now)=>Array.from({length:366},(_,day)=>now+day*DAY).some(at=>zoneName(at,a,b));

// dose-graph-1 (Glemway/CagriSema step 5): each line is named by composition.js lineName, "Semaglutide (CagriSema)"
// while a CagriSema or Glemway dose, logged or planned, feeds it; any other line keeps its substance's name. The Now
// cards, the phase rows, the readout and the key all read the line's name from here. A renamed line keeps its
// substance's own name (substance_name), which a single product's marker still shows, as before.
export function graphData(data, now, end) {
  const jabs = expandDoses(data, data.jabs).filter(j => j.at <= now);
  const planned = expandDoses(data, projectedJabs(data,now,end));
  const feeding=s=>[...new Set([...jabs,...planned].filter(j=>j.substance===s.id).map(j=>j.medication_id??j.brand_id??j.custom_id))];
  const named=s=>{const name=lineName(data,s,feeding(s));return name===s.name?s:{...s,name,substance_name:s.name};};
  const medications=[...new Set([...jabs,...planned].map(j=>j.medication_id??j.brand_id??j.custom_id))];
  const substances=lineOrder(data,data.substances.filter(s => hasLevel(s)&&[...jabs,...planned].some(j => j.substance === s.id)),medications).map(named),ids=new Set(substances.map(s=>s.id));
  return { jabs:jabs.filter(j=>ids.has(j.substance)), planned:planned.filter(j=>ids.has(j.substance)), substances };
}
const medName = (data, id) => data.choices.find(m => m.id === id)?.name ?? id;
// plan-zone-1: a planned dose's time on its plan's clock, in the day view and Upcoming. It names the plan's zone when the
// account's clock shows another time then. A dose without a moment (clock change) has none to compare the clocks at.
const shownTime = (data, o) => o.at == null ? `${o.original_date} ${o.local_time}` : formatTime(o.at,{...data.settings,timezone:o.timezone})+zoneName(o.at,o.timezone,data.settings.timezone);
export const activePlans=(data,now)=>(data.plans??[]).filter(p=>p.active&&(!p.valid_until_at||Date.parse(p.valid_until_at)>now));
// 391a item 2: an active plan's own entries include those still held by the
// revisions it replaced once they have ended (a dose moved past an edit).
export function ownRevisions(data,plan,now) {
  const ids=new Set([plan.id]);
  for(let v=data.plans?.find(x=>x.id===plan.replaces_id);v&&!ids.has(v.id);v=data.plans.find(x=>x.id===v.replaces_id))
    if(v.valid_until_at&&Date.parse(v.valid_until_at)<=now)ids.add(v.id);
  return ids;
}
export const planHref=(data,o)=>`#plan/${o.at==null?o.original_date:localDate(o.at,data.settings.timezone)}`;
export function planRoute(hash) {
  if(hash==='#plan/new')return {create:true};
  const date=hash.startsWith('#plan/')?hash.slice(6):'';
  return validDate(date)?{date,month:date.slice(0,7)}:{};
}
export function renderNext(data, now) {
  const i18n = i18nOf(data);
  const upcoming = occurrences(data,now,now+UPCOMING_DAYS*DAY).filter(o => o.status === 'planned');
  const active = activePlans(data,now);
  // No active plan: render nothing, so Overview shows no empty bordered block.
  if (!active.length) return '';
  return `<div class="next-plans">${active.map(p => {
    const own=ownRevisions(data,p,now),o=upcoming.find(o=>own.has(o.plan_id));
    const days=o?.at==null?null:dateDistance(localDate(now,o.timezone),localDate(o.at,o.timezone));
    const name=keepMg(medName(data,p.medication_id)),settings={...data.settings,timezone:p.timezone},title=o?i18n.th('overview.next.title',{},{dose:pairedDose(data,o,mg(o.dose,medicationUnit(data,o))),name}):i18n.th('overview.next.titleName',{},{name});
    const stamp=o?.at==null?e(o?shownTime(data,o):''): `${e(formatDay(o.at,settings,now,true))} ${e(formatClock(o.at,settings))} ${e(shortZone(o.at,p.timezone))}`;
    return `<p><span class="jab-summary-unit"><strong>${o?`<a href="${planHref(data,o)}">${title}</a>`:title}</strong></span><span class="jab-summary-break"> · </span><span class="jab-summary-details">${o ? `<span class="jab-summary-unit">${stamp}</span><span class="jab-summary-unit"><span class="jab-summary-separator" aria-hidden="true"> · </span>${days==null ? e(occurrenceLabel('Clock-change time unavailable',i18n)) : e(i18n.tn('overview.next.inDays',days))}</span>` : `<span class="jab-summary-unit">${i18n.th('overview.next.none')}</span>`}</span></p>${o?renderDoseNotes(data,o,{add:false}):renderCoachNote(data,'plan',p.id,{add:false})}`;
  }).join('')}</div>`;
}
// Daniel 58542 (322a): Plan stays in the top menu, and the Doses page names the
// soonest planned dose with a plain text link to Plan, so "Log dose" stays the only button.
// Without an active plan the owner gets the same "Plan your doses" link as Overview (326a);
// someone viewing another person's data gets nothing extra.
export function renderPlanLine(data, now) {
  const active = activePlans(data, now), {th} = i18nOf(data);
  // i18n-3-3: the Doses tab's plan line through the catalog.
  if (!active.length) return data.view_context ? '' : `<p class="plan-line"><a href="#plan/new">${th('overview.plan.new')}</a></p>`;
  const open = `<a href="#plan">${th('overview.plan.open')}</a>`;
  const own = new Map(active.map(p => [p, ownRevisions(data, p, now)]));
  const o = occurrences(data, now, now + UPCOMING_DAYS * DAY).find(o => o.status === 'planned' && active.some(p => own.get(p).has(o.plan_id)));
  if (!o) return `<p class="plan-line">${open}</p>`;
  const plan = active.find(p => own.get(p).has(o.plan_id)), settings = { ...data.settings, timezone: plan.timezone };
  const time = o.at == null ? shownTime(data, o) : `${formatDay(o.at, settings, now, true)} ${formatClock(o.at, settings)} ${shortZone(o.at, plan.timezone)}`;
  return `<p class="plan-line">${th('logbook.doses.nextPlanned',{b:text=>`<strong>${text}</strong>`,open:text=>`<a href="#plan">${text}</a>`},{dose:pairedDose(data,o,mg(o.dose,medicationUnit(data,o))),name:keepMg(medName(data, plan.medication_id)),time})}</p>`;
}
// 405c: Watch and Tip appear only when personal (phases.js phaseTexts).
// 432a (all widths): heading, day line and progress, Next, Now, All phases, Watch with
// its "Your logs" line, Tip, the Day 0 note and Facts and sources. All phases sits
// directly under Now; it is open when the card shows neither Watch nor Tip and folded
// when it shows either, saved texts included, decided per card. `phasesOpen` true or
// false sets every card; an object keyed by medicine holds the person's own fold or
// unfold for this page load (app.js), and other cards follow the rule.
// 431a: a Tip from a side effect logged today or yesterday says why, in the "Your text" style.
export const phasesOpenByRule=t=>!(t.watch_text||t.tips.length);
// i18n-3-2: the card's own sentences. phases.js and logs.js (the Worker and the website use them) give
// the facts; the words are the catalog's. Saved texts and the sourced tips are shown as they are.
const DURATION_KEYS={d:'overview.phases.days',h:'overview.phases.hours',min:'overview.phases.minutes'};
export const durationText=(ms,approximate,{tn}=i18nOf())=>phaseDuration(ms,approximate,(unit,count)=>tn(DURATION_KEYS[unit],count));
const NOW_KEYS={Rising:'overview.phases.nowRising',Peak:'overview.phases.nowPeak',Falling:'overview.phases.nowFalling',Low:'overview.phases.nowLow'};
export function nowText(phase,state,{t}=i18nOf()) {
  if(state.peakAt==null)return t('overview.phases.nowCurve');
  return t(NOW_KEYS[phase]??NOW_KEYS.Low,{percent:phase==='Rising'?state.latestJabPercent.toFixed(0):Math.round(state.percent)});
}
// The person's day pattern (phases.js ownDayPattern) and the "Your logs" line (logs.js yourLogs); label is the shown name.
export const patternText=(pattern,{tn}=i18nOf())=>tn('overview.phases.pattern',pattern.total,{name:pattern.label,day:pattern.day,hits:pattern.count});
export const yourLogsLine=(log,{tn}=i18nOf())=>tn(log.count===log.total?'overview.phases.yourLogsEach':'overview.phases.yourLogsSome',log.total,{name:log.label,day:log.day,hits:log.count});
// dose-reports-1: the day pattern, "Your logs" and the Tip read the history phases.js historyKey gives the row (t.history):
// the product of the row's latest dose, or none on a combination's later line.
export function renderPhases(data, now, {phasesOpen=null}={}) {
  const g=graphData(data,now,now+UPCOMING_DAYS*DAY),days=sideEffectDays(data,{now}),i18n=i18nOf(data),{th}=i18n,shown=effectNames(data,i18n);
  return `<section class="phase-list" aria-label="${th('overview.phases.label')}">${g.substances.map(s=>{
    const state=phaseAt(g.jabs,g.planned,s,now,data.settings); if(!state)return '';
    const t=phaseTexts(data,s.id,state,now,days,shown),own=key=>t.customizedFields[key]?`<small>${th('overview.phases.yourText')}</small>`:'';
    const plan=state.next?.planned?activePlans(data,now).find(p=>ownRevisions(data,p,now).has(state.next.plan_id)):null;
    const interval=plan?Math.max(1,dateDistance(localDate(state.last.at,data.settings.timezone),localDate(state.next.at,data.settings.timezone))):null;
    const change=nextPhaseChange(g.jabs,g.planned,s,state,now,data.settings);
    // A Watch that is the person's own day pattern, the Now line and the Tip's reason are said here.
    const watch=t.customizedFields.watch_text||!t.pattern?t.watch_text:patternText(t.pattern,i18n);
    const now_text=t.customizedFields.now_text?t.now_text:nowText(state.phase,state,i18n);
    const reason=t.tip_recent?i18n.t(t.tip_recent.when==='today'?'overview.phases.reasonToday':'overview.phases.reasonYesterday',{name:t.tip_recent.name}):t.tip_reason;
    const dayOf=interval?th('overview.phases.dayOf',{},{day:state.day,total:interval}):'';
    return `<article class="phase-row"><h2>${e(keepMg(s.name))} · ${e(phaseLabel(state.phase,i18n))}</h2><p>${th('overview.phases.sinceDose',{},{day:state.day,duration:durationText(now-state.last.at,false,i18n)})}</p>
      ${interval?`<div class="phase-progress"><span>${dayOf}</span><progress max="${interval}" value="${Math.min(interval,state.day)}" aria-label="${dayOf}"></progress></div>`:''}
      ${change?`<p class="next-phase">${th('overview.phases.next',{},{phase:phaseLabel(change.phase,i18n),duration:durationText(change.at-now,true,i18n)})}</p>`:''}
      <dl class="phase-texts phase-now"><dt>${th('overview.phases.nowLabel')}</dt><dd>${e(keepMg(now_text))}${own('now_text')}</dd></dl>
      ${renderAllPhases(state,data.settings,now,{open:typeof phasesOpen==='boolean'?phasesOpen:phasesOpen?.[s.id]??phasesOpenByRule(t),id:s.id,i18n})}
      ${t.watch_text?`<dl class="phase-texts phase-watch"><dt>${th('overview.phases.watch')}</dt><dd class="watch-lines">${watch.split('\n').map(line=>`<p>${e(keepMg(line))}</p>`).join('')}${own('watch_text')}</dd></dl>`:''}
      ${(t.history==null?[]:yourLogs(data,t.history,state.day,now,8,shown)).slice(0,1).filter(log=>t.watch_text!==t.pattern?.text||log.effect!==t.pattern?.name).map(log=>`<p class="your-logs">${e(keepMg(yourLogsLine(log,i18n)))}</p>`).join('')}
      ${t.tips.length?`<dl class="phase-texts phase-tip"><dt>${th('overview.phases.tip')}</dt><dd class="tip-lines">${t.tips.map(tip=>`<p>${e(keepMg(tip.text))}</p>`).join('')}${own('tip_text')}${reason?`<small class="tip-reason">${e(reason)}</small>`:''}</dd></dl>`:''}
      <div class="phase-notes"><p class="fine">${th('overview.phases.dayZero')}</p>${phaseSourceLink(s.id,i18n,t.product)}</div></article>`;
  }).join('')}</section>`;
}
// overview-zone-2: every row is on the account's clock. Only the next dose names it, when the dose's own zone shows another time:
// Overview also gives that dose's time on its plan's clock. The other rows are estimates to the hour that no plan gives a time for.
export function renderAllPhases(state,settings,now,{open=false,id='',i18n=i18nOf()}={}) {
  const {t,th}=i18n,around=(day,clock)=>t('overview.phases.around',{day,time:clock});
  const time=(at,curve=false,zone='')=>`<time datetime="${new Date(at).toISOString()}">${e((curve?formatCurveTime(at,settings,now,around):formatPhaseTime(at,settings,now))+zone)}</time>`;
  return `<details class="all-phases"${id?` data-phases="${e(id)}"`:''}${open?' open':''}><summary class="disclosure-toggle">${th('overview.phases.all',{},{count:state.phaseStarts.length})}</summary><ol>${state.phaseStarts.map(p=>`<li${p.phase===state.phase?' aria-current="step"':''}><span class="phase-name"><strong>${e(phaseLabel(p.phase,i18n))}</strong>${p.phase===state.phase?` <span>${th('overview.phases.current')}</span>`:''}</span>${time(p.at,true)}</li>`).join('')}${state.next?`<li><span class="phase-name">${th(state.next.planned?'overview.phases.nextPlanned':'overview.phases.nextLogged')}</span>${time(state.next.at,false,accountZoneName(state.next,settings))}</li>`:''}</ol></details>`;
}
// By the status codes of planner.js occurrenceStatus.
export const STATUS_MARKERS={'Logged':'●','Planned':'□','Moved':'↗','Skipped':'×','Not logged':'·','Clock-change time unavailable':'◇'};
// One Plan calendar day: the log marks and each planned entry with its dose and
// status mark. The Plan month calendar and Overview's Last 7 days (411a) share it.
export function planDayCell(data,date,{now,entries,logDays,showUnits}) {
  const i18n=i18nOf(data),daily=entries.filter(o=>o.status!=='done'&&(o.at==null?o.original_date:localDate(o.at,data.settings.timezone))===date),counts=logDays.get(date);
  return {attributes:date<'1900-01-01'||date>'2199-12-31'?' disabled':'',label:`${calendarLogLabel(counts,i18n)}${daily.length?`, ${i18n.tn('counts.plannedEntry',daily.length)}: ${daily.map(o=>`${medName(data,o.medication_id)} ${pairedDose(data,o,mg(o.dose,medicationUnit(data,o)))}, ${occurrenceLabel(occurrenceStatus(o,now),i18n)}`).join('; ')}`:''}`,
    // dose-text-1: a cell stays one line; a combination shows its pair, "1.7/1.7" where the cell leaves the unit out.
    content:`${calendarLogMarks(counts)}${daily.map(o=>{const code=occurrenceStatus(o,now),status=e(occurrenceLabel(code,i18n));return `<span class="calendar-entry" title="${e(keepMg(medName(data,o.medication_id)))}: ${pairedDose(data,o,mg(o.dose,medicationUnit(data,o)))}, ${status}"><span class="calendar-dose">${pairedDose(data,o,showUnits?mg(o.dose,medicationUnit(data,o)):o.dose)}</span> <span class="calendar-status" role="img" aria-label="${status}">${STATUS_MARKERS[code]}</span></span>`;}).join('')}`};
}
// The Plan calendar's status key: every mark but Logged (the log marks show doses).
export const planLegend=(entries,i18n=i18nOf())=>`<p class="calendar-log-key calendar-legend">${Object.entries(STATUS_MARKERS).filter(([status])=>status!=='Logged'&&(status!=='Clock-change time unavailable'||entries.some(o=>o.clock_gap))).map(([status,mark])=>`<span><span class="calendar-status" aria-hidden="true">${mark}</span> ${e(status==='Clock-change time unavailable'?i18n.t('values.occurrence.gapShort'):occurrenceLabel(status,i18n))}</span>`).join('')}</p>`;
// 411a: one Last 7 days row on Overview for every account with data: the 7 local
// days ending today in the Settings zone, drawn like the Plan month calendar. A day
// opens the shared day view in place (data-day-view, app.js).
export const LAST_DAYS=7;
export function hasEntries(data) {
  return ['jabs','plans','weights','side_effects','check_ins'].some(key=>(data[key]??[]).length>0);
}
export function renderLastDays(data,now) {
  if(!hasEntries(data))return '';
  const zone=data.settings.timezone,today=localDate(now,zone),first=addDays(today,-(LAST_DAYS-1));
  const days=Array.from({length:LAST_DAYS},(_,i)=>addDays(first,i)),shown=new Set(days);
  // Padding covers every plan zone and midnight clock gaps; the date filter picks the exact days.
  const entries=occurrences(data,Date.parse(first)-2*DAY,Date.parse(today)+2*DAY).filter(o=>shown.has(o.at==null?o.original_date:localDate(o.at,zone)));
  const showUnits=entries.some(o=>o.status!=='done'&&medicationUnit(data,o)==='IU'),logDays=calendarLogDays(data,{now});
  const i18n=i18nOf(data),weekday=date=>dateFormat({weekday:'short',timeZone:'UTC'},data.settings.locale).format(new Date(date+'T12:00:00Z'));
  const long=date=>dateFormat({weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'},data.settings.locale).format(new Date(date+'T12:00:00Z'));
  return `<section class="last-days" aria-labelledby="last-days-title"><h2 id="last-days-title">${i18n.th('overview.lastDays.title')}</h2><div class="month-grid last-days-grid">${days.map(date=>`<span class="weekday" aria-hidden="true">${weekday(date)}</span>`).join('')}${days.map(date=>{
    const cell=planDayCell(data,date,{now,entries,logDays,showUnits});
    return `<button type="button" data-day-view="${date}" class="month-day${date===today?' today':''}" aria-haspopup="dialog" aria-label="${e(long(date))}${e(cell.label)}${date===today?`, ${e(i18n.t('values.today'))}`:''}"${date===today?' aria-current="date"':''}><span>${Number(date.slice(-2))}</span>${cell.content}</button>`;
  }).join('')}</div>${calendarLogKey(i18n)}${planLegend(entries,i18n)}<p class="fine">${showUnits?'':i18n.th('overview.lastDays.mg')+' '}${i18n.th('overview.lastDays.tap')}</p></section>`;
}
// The day view says "Log as done"; a coach's view opens a logged dose to read it.
// dose-text-1 (P7): its rows (Plan's upcoming doses and the day view) have room for a combination dose's substances.
export function occurrenceRow(data,o,now,{showPlan=true,dayView=false}={}) {
  const i18n=i18nOf(data),{th}=i18n;
  const controls=o.status==='done' ? `<button data-edit="${e(o.logged_jab_id)}">${th(data.view_context?'overview.occurrence.viewLogged':'overview.occurrence.editLogged')}</button>` : `<button data-occurrence="${e(o.id)}" data-occ-action="move">${th('overview.occurrence.move')}</button>${o.status==='skipped'||o.moved?`<button data-occurrence="${e(o.id)}" data-occ-action="reset">${th(o.status==='skipped'?'overview.occurrence.restore':'overview.occurrence.reset')}</button>`:''}${o.status!=='skipped'?`<button data-occurrence="${e(o.id)}" data-occ-action="skip">${th('overview.occurrence.skip')}</button>${!o.clock_gap?`<button data-occurrence="${e(o.id)}" data-occ-action="taken">${th(dayView?'overview.occurrence.logDone':'overview.occurrence.markTaken')}</button>`:''}`:''}`;
  const status=occurrenceStatus(o,now),original=o.moved?formatDay(wallInstant(o.original_date,'12:00',o.timezone),{...data.settings,timezone:o.timezone},now,true):'';
  const labels=o.moved?[status==='Moved'?'':occurrenceLabel(status,i18n),i18n.t('logbook.row.movedFrom',{date:original})].filter(Boolean):[occurrenceLabel(status,i18n)];
  return `<article class="occurrence-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><strong class="entry-subject">${e(keepMg(medName(data,o.medication_id)))} · <span class="entry-unit">${pairedDose(data,o,mg(o.dose,medicationUnit(data,o)))}</span></strong><span class="entry-date">${e(shownTime(data,o))}</span>${labels.map(label=>`<span class="entry-status muted">${e(label)}</span>`).join('')}</div>${dosePartsHTML(doseParts(data,o,mg(o.dose,medicationUnit(data,o))))}${attribution(data,'occurrence',o.id)}${renderDoseNotes(data,o,{showPlan})}</div><div class="button-row">${controls}</div></article>`;
}
export function orderedPlans(data,now) {
  const overrides=data.occurrence_overrides??[];
  const rows=withLinkedHistory(data.plans??[],overrides).map((plan,index)=>{
    let next=Infinity;
    const consider=date=>{
      const o=occurrence(plan,date,overrides);
      if(o?.status==='planned'&&o.at>=now&&o.at!=null)next=Math.min(next,o.at);
    };
    if(plan.active){
      // Moved slots can originate before today or outside the regular schedule.
      for(const o of overrides)if(o.plan_id===plan.id&&o.scheduled_at)consider(o.original_date);
      if(plan.rule==='single')for(const date of plan.dates)consider(date);
      else{
        let first=localDate(Math.max(now,Date.parse(plan.valid_from_at??'')||now),plan.timezone);
        if(first<plan.start_date)first=plan.start_date;
        let last=plan.end_date??'2199-12-31';
        if(plan.valid_until_at)last=[last,localDate(Date.parse(plan.valid_until_at),plan.timezone)].sort()[0];
        if(plan.max_count)last=[last,addDays(plan.start_date,plan.rule==='interval'?(plan.max_count-1)*plan.interval_days:plan.max_count*7)].sort()[0];
        for(let date=first;date<=last;date=addDays(date,1)){
          if(next!==Infinity&&date>localDate(next,plan.timezone))break;
          consider(date);
        }
      }
    }
    return {plan:(data.plans??[])[index],next,index};
  });
  // plan-tidy-1 (398a item 1): a plan also sorts by a dose still held by a revision
  // it replaced (391a), the dose Overview names as its next one.
  const soonest=new Map(rows.map(row=>[row.plan.id,row.next]));
  for(const row of rows)for(const id of ownRevisions(data,row.plan,now))row.next=Math.min(row.next,soonest.get(id)??Infinity);
  return rows.sort((a,b)=>a.next-b.next||a.index-b.index).map(row=>row.plan);
}
// plan-tidy-1 (398a item 1): the Plans list has one line per plan. A revision that
// another revision replaced is no line of its own, also while it holds a kept moved
// dose; that dose stays in Upcoming, the calendar and the other planned-dose views,
// and Plan details and history still lists every revision.
export function planLines(data,now) {
  const replaced=new Set((data.plans??[]).map(p=>p.replaces_id).filter(Boolean));
  return orderedPlans(data,now).filter(p=>!replaced.has(p.id));
}
// i18n-3-7: the Plan tab page (the plan rows, the calendar's note, the month's entries, Upcoming and the plan
// details) says its words through the catalog (plan.*). Weekday names follow the locale; without one they are
// the same English names. A plan's recurrence reads the same in its row and in its details.
const WEEKDAY_NAMES=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const weekdayName=(n,locale)=>!locale?WEEKDAY_NAMES[n]:dateFormat({weekday:'long',timeZone:'UTC'},locale).format(new Date(Date.UTC(2000,0,2+n)));
const recurrence=(p,{t,tn})=>p.rule==='interval'?tn('plan.row.every',p.interval_days):t(p.rule==='weekdays'?'plan.rule.weekdays':'plan.rule.single');
// A plan's stored wall-clock time (16:00) in the time-format setting, as change history writes it (76a).
const planClock=(p,settings)=>{const at=Date.parse('2000-01-01T'+p.local_time+':00Z');return Number.isFinite(at)?formatClock(at,{...settings,timezone:'UTC'}):p.local_time;};
// The stored fold codes; another stored value is shown as it is stored.
const FOLDS={earlier:'plan.details.foldEarlier',later:'plan.details.foldLater'};
export function renderPlanDetails(data){
  const i18n=i18nOf(data),{t,th,tn}=i18n;
  const time=(value,zone)=>value?formatTime(Date.parse(value),{...data.settings,timezone:zone}):t('plan.details.notSet');
  // Stored plan dates are calendar days in the plan's zone, not UTC instants.
  const date=value=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},data.settings.locale).format(new Date(value+'T12:00:00Z'));
  const fold=p=>{const code=p.fold??'earlier';return Object.hasOwn(FOLDS,code)?t(FOLDS[code]):code;};
  return `<section class="panel plan-history"><h2>${th('plan.details.title')}</h2>${data.plans.map(p=>`<details><summary>${e(keepMg(data.choices.find(m=>m.id===p.medication_id)?.name??p.medication_id))} · ${e(date(p.start_date))}${p.valid_until_at?` · ${th('plan.row.earlierRevision')}`:''}</summary><p>${th('plan.details.period',{},{from:date(p.start_date),to:p.end_date?date(p.end_date):t('plan.details.noEnd')})} · ${e(planClock(p,data.settings))} · ${e(readableZone(p.timezone))}</p><p>${e(recurrence(p,i18n))}${p.active?'':` · ${th('plan.details.ended')}`} · ${th('plan.details.fold',{},{fold:fold(p)})}</p><p>${pairedDose(data,p,mg(p.dose,medicationUnit(data,p)))}${p.max_count?` · ${e(tn('plan.details.upTo',p.max_count))}`:''}</p>${dosePartsHTML(doseParts(data,p,mg(p.dose,medicationUnit(data,p))))}${p.weekdays?.length?`<p>${th('plan.details.weekdays',{},{days:p.weekdays.map(n=>weekdayName(n,data.settings.locale)).join(', ')})}</p>`:''}${p.dates?.length?`<p>${th('plan.details.chosenDates',{},{dates:p.dates.map(d=>date(d)).join(', ')})}</p>`:''}${p.steps?.length?`<ul>${p.steps.map(s=>`<li>${th('plan.details.step',{},{date:date(s.from_date),dose:pairedDose(data,p,mg(s.dose,medicationUnit(data,p)))})}${dosePartsHTML(doseParts(data,p,mg(s.dose,medicationUnit(data,p))))}</li>`).join('')}</ul>`:''}<p>${th('plan.details.revisionStarts',{},{time:time(p.valid_from_at,p.timezone)})}<br>${th('plan.details.revisionEnds',{},{time:time(p.valid_until_at,p.timezone)})}</p>${p.jab_site_id?`<p>${th('plan.details.site',{},{site:siteName(data.sites.find(s=>s.id===p.jab_site_id),i18n)??''})}</p>`:''}${p.jab_notes?`<p class="notes">${e(keepMg(p.jab_notes))}</p>`:''}${renderCoachNote(data,'plan',p.id,{controls:!p.active||!!p.valid_until_at})}${savedDoseNotes(data,p.id)}</details>`).join('')||`<p>${th('plan.page.none')}</p>`}</section>`;
}
export function renderPlan(data, { now = Date.now(), month = localDate(now,data.settings.timezone).slice(0,7), selectedDay = '' } = {}) {
  const first=`${month}-01`,i18n=i18nOf(data),{th}=i18n;
  const monthStart=wallInstant(first,'00:00',data.settings.timezone), nextMonth=new Date(Date.parse(first));nextMonth.setUTCMonth(nextMonth.getUTCMonth()+1);
  const monthEnd=wallInstant(nextMonth.toISOString().slice(0,10),'00:00',data.settings.timezone)-1;
  const entries=occurrences(data,monthStart,monthEnd), upcoming=occurrences(data,now,now+UPCOMING_DAYS*DAY).filter(o=>o.status==='planned'||o.status==='skipped');
  const showUnits=entries.some(o=>o.status!=='done'&&medicationUnit(data,o)==='IU');
  const logDays=calendarLogDays(data,{now}),plans=planLines(data,now),notedPlans=new Set();
  const upcomingRows=upcoming.map(o=>{const showPlan=!notedPlans.has(o.plan_id);notedPlans.add(o.plan_id);return occurrenceRow(data,o,now,{showPlan});});
  // Garmin: one line under the title while Logged in shows a Garmin weight; the Intervals.icu line (179) likewise.
  const logged=monthEntriesView(data,month,{now}),lines=titleLines(data,logged);
  const title=`<h1>${th('plan.page.title')}</h1>`;
  return `<header class="page-heading">${lines?`<div class="heading-title">${title}${lines}</div>`:title}<button class="primary" data-action="plan-new">${th('plan.page.new')}</button></header>
    <section class="panel plan-plans"><h2>${th('plan.page.plans')}</h2><div id="plans-list" class="plans-list${plans.length>3?' has-more-laptop':''}">${plans.map(p=>`<article class="occurrence-row plan-row"><div class="plan-content"><p class="plan-heading"><strong class="plan-name">${e(keepMg(medName(data,p.medication_id)))}</strong> · <span class="plan-recurrence">${e(recurrence(p,i18n))}</span><br class="plan-phone-break"><span class="plan-laptop-separator" aria-hidden="true"> · </span><span class="plan-time">${e(planClock(p,data.settings))} <span class="plan-phone-zone">${e(shortZone(now,p.timezone))}</span>${p.active&&!p.valid_until_at?`<button type="button" class="text-action zone-button plan-laptop-zone" data-plan-edit="${e(p.id)}" aria-label="${th('plan.row.editTime',{},{time:planClock(p,data.settings),zone:readableZone(p.timezone)})}">${e(shortZone(now,p.timezone))}</button>`:`<span class="plan-laptop-zone">${e(shortZone(now,p.timezone))}</span>`}</span>${p.valid_until_at?`<br class="plan-phone-break"><span class="plan-revision">${th('plan.row.earlierRevision')}</span>`:''}</p>${attribution(data,'plan',p.id)}${renderCoachNote(data,'plan',p.id)}</div>${p.active&&!p.valid_until_at?`<div class="button-row"><button data-plan-edit="${e(p.id)}">${th('plan.editor.titleEdit')}</button><button data-plan-replace="${e(p.id)}">${th('plan.editor.replaceFrom')}</button><button data-plan-delete="${e(p.id)}">${th(data.view_context?'plan.page.end':'plan.page.delete')}</button></div>`:''}</article>`).join('')||`<p>${th('plan.page.none')}</p>`}${plans.length>3?`<button class="disclosure-toggle" data-plans-all="${plans.length}" aria-controls="plans-list" aria-expanded="false">${th('common.list.showAll',{},{count:plans.length})}</button>`:''}</div>${data.view_context?'':`<p class="fine"><a href="#report/plan">${th('plan.page.report')}</a></p>`}</section>
    <section class="panel plan-calendar">${renderMonthCalendar(month,date=>planDayCell(data,date,{now,entries,logDays,showUnits}),{today:localDate(now,data.settings.timezone),selected:day=>day===selectedDay,i18n})}${calendarLogKey(i18n)}${planLegend(entries,i18n)}<p class="fine">${showUnits?'':th('overview.lastDays.mg')+' '}${th('overview.lastDays.tap')} ${th('plan.calendar.dates',{},{zone:readableZone(data.settings.timezone)})} ${th('plan.calendar.planZones')}</p></section>
    <div class="panel plan-logged">${logged.html}</div>
    <section class="panel plan-upcoming"><h2>${th('plan.page.upcoming')}</h2>${upcoming.length?upcomingRows.slice(0,5).join(''):`<p>${th('plan.next.none')}</p>`}${upcoming.length>5?listRemainder('upcoming-more',upcoming.length,upcomingRows.slice(5).join(''),{i18n}):''}</section>${renderPlanDetails(data)}`;
}
const selected=(a,b)=>a===b?' selected':'';
export function monthEndDate(month) {
  const next=new Date(`${month}-01T00:00:00Z`);next.setUTCMonth(next.getUTCMonth()+1);
  return addDays(next.toISOString().slice(0,10),-1);
}
// {html, garmin, intervals}: garmin (intervals) when a shown row is a Garmin (Intervals.icu) weight.
function monthEntriesView(data,month,{now=Date.now()}={}) {
  const entries=monthLogEntries(data,month,{now}).filter(row=>row.kind!=='occurrence'),shown=entries.slice(0,3),{th}=i18nOf(data);
  const label=dateFormat({month:'long',timeZone:'UTC'},data.settings.locale).format(new Date(`${month}-01`));
  return {...valueSources(data,shown.map(row=>row.item)),html:`<section class="month-entries"><h2>${th('plan.logged.title',{},{month:label})}</h2>${shown.map(row=>renderLogRow(data,row,{now})).join('')||`<p>${th('plan.logged.none',{},{month:label})}</p>`}${entries.length>3?`<a class="disclosure-link" href="#all-entries/${monthEndDate(month)}" data-see-logs="${monthEndDate(month)}">${th('plan.logged.all',{},{month:label})}</a>`:''}</section>`};
}
export const renderMonthEntries=(data,month,options)=>monthEntriesView(data,month,options).html;
// 375a: Edit plan and Replace from date open with the user's own saved amounts,
// with these helpers (decimal.js since decimal-fields-1, so the other forms can use
// them too). New plans stay empty: no dose is ever suggested.
export { decimalMark, decimalText };
// dose-entry-1 (Glemway/CagriSema step 3): a combination product's dose rows ask for the dose of each ingredient
// (medication-ui.js doseLabel), with their preview inside the label; app.js relabels them by these components.
export { doseComponents };
// 386a: one Doses list. The first row is the start date with the saved main dose;
// later rows are the saved steps. Accessible names follow each row's date.
// i18n-3-5: the plan editor, Next doses, the save notice, the comparison chart and the move dialog say
// their words through the catalog (plan.*). The exported English constants (NEXT_DOSES_PENDING and the
// like) are the catalog's English, kept for the code that still names them (app.js, previews).
// each: the row's field is a combination product's dose of each ingredient (dose-entry-1).
export function doseNames(date,unit='mg',{settings={timezone:'UTC'},now=Date.now(),start=false,each=false,i18n=i18nOf()}={}) {
  const {t}=i18n,shown=validDate(date)?calendarLabel(date,settings,now):'';
  const dose=each?(shown?t('plan.dose.fromEach',{date:shown,unit}):start?t('plan.dose.fromStartEach',{unit}):t('plan.dose.newEach',{unit}))
    :shown?t('plan.dose.from',{date:shown,unit}):start?t('plan.dose.fromStart',{unit}):t('plan.dose.new',{unit});
  return {date:shown||t('plan.editor.startDate'),dose,remove:shown?t('plan.dose.remove',{date:shown}):t('plan.dose.removeNew')};
}
// options.components: the medicine's doseComponents, none for a product of one substance.
function startDoseRow(date,dose,unit,options) {
  const components=options.components??[],names=doseNames(date,unit,{...options,start:true,each:components.length>1});
  return `<li class="dose-row" data-dose-row="start"><p class="dose-date"><span class="dose-date-label">${options.i18n.th('plan.dose.fromLabel')}</span><span class="dose-start" data-dose-start>${e(names.date)}</span></p>${doseLabel(unit,options.i18n,'dose-amount',components)}<input name="dose" type="text" inputmode="decimal" required autocomplete="off"${dose!==''?` value="${e(dose)}"`:''} aria-label="${e(names.dose)}">${dosePreview(dose,unit,components,true)}</label></li>`;
}
// The rule's names, and the weekday choices: the locale's names, or the English ones without a locale.
const RULES=[['interval','plan.rule.interval'],['weekdays','plan.rule.weekdays'],['single','plan.rule.single']];
const WEEKDAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const weekdayChoice=(i,locale)=>!locale?WEEKDAYS[i]:dateFormat({weekday:'short',timeZone:'UTC'},locale).format(new Date(Date.UTC(2000,0,2+i)));
export const nextDosesPending=({th}=i18nOf())=>`<p class="fine">${th('plan.next.pending')}</p>`;
export const saveButton=({th}=i18nOf())=>`<button class="primary" type="submit">${th('plan.editor.save')}</button>`;
// plan-edit-zone-1: under the time fields of a plan whose zone isn't the account's, which zone it is saved in and, where the
// clocks ever differ, the choice to move it to the account's. The form sends no zone: app.js reads the choice through
// editorZone. Nothing is written for a new plan or a plan in the account's zone.
function planZoneChoice(data,plan,{moved,now,coach,i18n:{th}}) {
  const own=plan?.timezone,account=data.settings.timezone;
  if(!own||own===account)return '';
  const from=readableZone(own),to=readableZone(account);
  if(!clocksDiffer(own,account,now))return `
    <p class="fine">${th(coach?'plan.editor.zoneSameClockCoach':'plan.editor.zoneSameClockOwn',{},{plan:from,account:to})}</p>`;
  return `
    <p class="fine">${th(coach?'plan.editor.zoneDiffersCoach':'plan.editor.zoneDiffersOwn',{},{plan:from,account:to})}</p>
    <label class="supply-jab-choice"><input type="checkbox" name="account_zone" value="1" aria-describedby="plan-zone-hint"${moved?' checked':''}><span>${th('plan.editor.zoneMove',{},{account:to})}</span></label>
    <p id="plan-zone-hint" class="fine">${th('plan.editor.zoneMoveHint')}</p>`;
}
// moved: the plan is drawn as after choosing the account's zone (previews; in the app the checkbox is off when the editor opens).
export function renderPlanEditor(data,{ plan = null, draft = false, replace = false, now = Date.now(), chartWidth = 700, date = null, rule = 'interval', locale, moved = false }={}) {
  const p=plan??{start_date:date??localDate(now,data.settings.timezone),rule,dates:rule==='single'?[date??localDate(now,data.settings.timezone)]:[]},zone=editorZone(data,plan,moved);
  const time=p.local_time??'',unit=medicationUnit(data,p.medication_id),mark=decimalMark(locale),coach=!!data.view_context,names={settings:{...data.settings,timezone:zone},now,i18n:i18nOf(data),components:doseComponents(data,p.medication_id)},{t,th}=names.i18n;
  const zoneChoice=planZoneChoice(data,plan,{moved,now,coach,i18n:names.i18n});
  return `<header class="page-heading"><h1>${th(replace?'plan.editor.titleReplace':plan?'plan.editor.titleEdit':'plan.editor.titleNew')}</h1><button data-action="plan-cancel">${th(coach?'common.cancel':'plan.editor.back')}</button></header>
    <form id="plan-form" class="panel" data-plan-id="${e(p.id??'')}" data-replace="${replace}"><p class="fine">${th(plan?'plan.editor.introEdit':coach?'plan.editor.introCoach':'plan.editor.introOwn')}</p>${replace?`<label>${th('plan.editor.replaceFrom')}<input name="from_date" type="date" required></label>`:''}
    ${medicationSelect(data.choices,p.medication_id,names.i18n)}
    <label>${th('plan.editor.recurrence')}<select name="rule">${RULES.map(([v,key])=>`<option value="${v}"${selected(v,p.rule??'interval')}>${th(key)}</option>`).join('')}</select></label>
    <div data-rule-section="interval"${p.rule&&p.rule!=='interval'?' hidden':''}><label>${th('plan.editor.intervalDays')}<input name="interval_days" type="number" min="1" max="90" value="${e(p.interval_days??'')}"></label></div>
    <fieldset data-rule-section="weekdays"${p.rule!=='weekdays'?' hidden':''}><legend>${th('plan.editor.weekdays')}</legend><div class="weekday-choices">${WEEKDAYS.map((d,i)=>`<label><input type="checkbox" name="weekdays" value="${i}"${p.weekdays?.includes(i)?' checked':''}>${e(weekdayChoice(i,data.settings.locale))}</label>`).join('')}</div></fieldset>
    <div data-rule-section="single"${p.rule!=='single'?' hidden':''}><div id="plan-dates">${(p.dates?.length?p.dates:['']).map(d=>dateRow(d,names.i18n)).join('')}</div><button type="button" data-editor-add="date">${th('plan.editor.addDate')}</button></div>
    ${timeFields({zone,date:p.start_date??'',time,timeName:'local_time',dateName:'start_date',dateLabel:th('plan.editor.startDate'),editableZone:false,now,fold:p.fold??'reject',timeFormat:data.settings.time_format,say:t})}${zoneChoice}
    <h2 id="plan-doses-title">${th('plan.editor.doses')}</h2><p class="fine">${th('plan.editor.dosesNote')}</p>
    <ol id="plan-doses" class="dose-list" aria-labelledby="plan-doses-title">${startDoseRow(p.start_date??'',decimalText(p.dose,mark),unit,names)}${(p.steps??[]).map(s=>stepRow(s.from_date,decimalText(s.dose,mark),unit,names)).join('')}</ol><button type="button" data-editor-add="step">${th('plan.editor.addStep')}</button>
    <section class="next-doses" aria-labelledby="plan-next-doses-title"><h3 id="plan-next-doses-title">${th('plan.next.title')}</h3><div id="plan-next-doses">${draft?renderNextDoses(data,p,{now,replace,locale}):nextDosesPending(names.i18n)}</div></section>
    <div class="form-grid date-time-grid"><label>${th('plan.editor.endDate')}<input name="end_date" type="date" value="${e(p.end_date??'')}"></label><div><label>${th('plan.editor.maxCount')}<input name="max_count" type="number" min="1" max="10000" value="${e(p.max_count??'')}" aria-describedby="plan-count-hint"></label><p id="plan-count-hint" class="fine">${th('plan.editor.maxCountHint')}</p></div></div>
    <p class="fine">${th(zoneChoice?'plan.editor.gaps':coach?'plan.editor.zoneCoach':'plan.editor.zoneOwn')}</p>
    ${data.view_context?.role==='planning'?noteField('',names.i18n):''}<p id="plan-error" role="alert"></p>${saveButton(names.i18n)}</form>
    <section class="panel"><h2>${th('plan.preview.title')}</h2><p class="fine">${th('plan.preview.note')}</p><div id="plan-preview">${draft?renderDraftCurve(data,p,{now,chartWidth,replace}):`<p>${th('plan.preview.empty')}</p>`}</div></section>`;
}
export const dateRow=(date='',{th}=i18nOf())=>`<div class="editor-row"><label>${th('plan.editor.date')}<input type="date" name="dates" value="${e(date)}"></label><button type="button" data-editor-remove>${th('plan.editor.remove')}</button></div>`;
export const stepRow=(date='',dose='',unit='mg',options={})=>{
  const components=options.components??[],names=doseNames(date,unit,{...options,each:components.length>1}),{th}=options.i18n??i18nOf();
  return `<li class="dose-row" data-dose-row><label class="dose-date">${th('plan.dose.fromLabel')}<input type="date" name="step_date" value="${e(date)}"></label>${doseLabel(unit,options.i18n,'dose-amount',components)}<input type="text" inputmode="decimal" name="step_dose" autocomplete="off"${dose!==''?` value="${e(dose)}"`:''} aria-label="${e(names.dose)}">${dosePreview(dose,unit,components,true)}</label><button type="button" data-editor-remove aria-label="${e(names.remove)}">${th('plan.editor.remove')}</button></li>`;
};
// Row names follow the dates while editing; the first row follows Start date.
// dose-entry-1: a row's name says "each ingredient" while its label does (updateDoseLabels), and a combination
// product's previews follow their amounts.
export function syncDoseRows(form,{settings={timezone:'UTC'},now=Date.now(),unit='mg',i18n=i18nOf()}={}) {
  for(const row of form?.querySelectorAll?.('[data-dose-row]')??[]){
    const start=row.dataset.doseRow==='start',date=(start?form.querySelector('[name="start_date"]'):row.querySelector('[name="step_date"]'))?.value??'';
    const input=row.querySelector('[name="dose"],[name="step_dose"]'),each=!!input?.closest?.('label')?.dataset?.doseEach;
    const names=doseNames(date,unit,{settings,now,start,each,i18n}),shown=row.querySelector('[data-dose-start]');
    if(shown)shown.textContent=names.date;
    input?.setAttribute('aria-label',names.dose);
    row.querySelector('[data-editor-remove]')?.setAttribute('aria-label',names.remove);
  }
  refreshDosePreviews(form);
}
// 391a: the amount field of the Doses row already on a date (the first row follows Start date), or null.
export function doseInputFor(form,date) {
  if(form?.querySelector?.('[name="start_date"]')?.value===date)return form.querySelector('[name="dose"]');
  for(const row of form?.querySelectorAll?.('[data-dose-row]')??[])if(row.dataset.doseRow!=='start'&&row.querySelector('[name="step_date"]')?.value===date)return row.querySelector('[name="step_dose"]');
  return null;
}
// The shared plan check names stored steps; the editor names the same rule for its later doses.
function laterDoseError(steps,start,{t}) {
  if(steps.length>100)return t('errors.laterDoses.count');
  if(steps.some(s=>!validDate(s.from_date)))return t('errors.laterDoses.date');
  if(steps.some(s=>s.from_date<start))return t('errors.laterDoses.start');
  if(steps.some(s=>!(s.dose>0&&s.dose<=1e6)))return t('errors.laterDoses.dose');
  return t('errors.laterDoses.different');
}
export function readPlanFields(f, settings, data={}) {
  const value=k=>String(f.get(k)??''), time=value('local_time').trim();
  const i18n=i18nOf(data),local_time=canonicalTime(time,'24',i18n),dates=value('rule')==='single'?f.getAll('dates').map(String):[value('start_date')];
  for(const date of dates)clockInstant(date,local_time,settings.timezone,value('fold')||'reject',i18n.t);
  const fields={medication_id:value('medication_id'),...customDoseUnit(data,value('medication_id')),rule:value('rule'),interval_days:value('rule')==='interval'?+value('interval_days'):null,
    start_date:value('start_date'),local_time,timezone:settings.timezone,end_date:value('end_date')||null,max_count:value('max_count')?+value('max_count'):null,dose:parseDecimal(value('dose'),{min:.000001}),fold:['earlier','later'].includes(value('fold'))?value('fold'):'earlier',
    weekdays:f.getAll('weekdays').map(Number),dates:value('rule')==='single'?f.getAll('dates').map(String):[],
    steps:f.getAll('step_date').map((d,i)=>({from_date:String(d),dose:parseDecimal(f.getAll('step_dose')[i],{min:.000001})}))};
  // The curve and Next doses wait until a typed amount with two readings is answered.
  if([value('dose'),...f.getAll('step_dose')].some(isOpenAmount))throw new RangeError(i18n.t('plan.editor.chooseAmount'));
  try{return validatePlan(fields,i18n);}
  catch(error){if(error.code==='plan_steps')throw new RangeError(laterDoseError(fields.steps,fields.start_date,i18n));throw error;}
}
// 375a: saving an untouched Edit plan or Replace from date changes nothing. Every
// field the editor shows is compared as validatePlan stores it (rule-specific fields
// only for their rule). plan-edit-zone-1: so is the zone, which only the choice to move the plan changes.
const EDITOR_FIELDS=['medication_id','rule','interval_days','local_time','timezone','start_date','end_date','max_count','dose','fold','weekdays','dates'];
const RULE_FIELDS={interval_days:'interval',weekdays:'weekdays',dates:'single'};
export function samePlan(saved,next) {
  if(!saved||!next)return false;
  const value=(p,k)=>RULE_FIELDS[k]&&p.rule!==RULE_FIELDS[k]?null:['weekdays','dates'].includes(k)?[...(p[k]??[])].sort().join():k==='end_date'?p[k]||null:k==='fold'?p[k]??'earlier':p[k]??null;
  const steps=p=>[...(p.steps??[])].sort((a,b)=>a.from_date.localeCompare(b.from_date)).map(s=>`${s.from_date}:${s.dose}`).join();
  return EDITOR_FIELDS.every(k=>value(saved,k)===value(next,k))&&steps(saved)===steps(next);
}
// 375a Replace from date: rows dated on or before the replace date already apply
// through the current revision until then. The amount in effect on that date
// becomes the dose and those rows are not repeated; later rows stay. Start date,
// recurrence and count are kept, so every dose day and amount from then on is unchanged
// unless the user changed it.
export function replacementDoses(p,fromDate) {
  if(!validDate(fromDate))return p;
  const applied=[{from_date:p.start_date,dose:p.dose},...p.steps].filter(row=>row.from_date<=fromDate);
  return applied.length?{...p,dose:applied.at(-1).dose,steps:p.steps.filter(s=>s.from_date>fromDate)}:p;
}
// i18n-4-2: canonicalTime and planCarry say their refusals through the catalog with their codes, English without a translator.
export function canonicalTime(time,format,{t}=i18nOf()) {
  if(format!=='12')return time.trim();
  const m=/^(0?[1-9]|1[012]):([0-5]\d)\s*(AM|PM)$/i.exec(time.trim());
  if(!m)throw Object.assign(new Error(t('errors.check.time12')),{code:'time_12'});
  return `${String(+m[1]%12+(m[3].toUpperCase()==='PM'?12:0)).padStart(2,'0')}:${m[2]}`;
}
export function renderMoveForm(data,o) {
  const input=o.at==null?{date:o.original_date,time:o.local_time}:nativeInput(o.at,o.timezone),i18n=i18nOf(data),{th}=i18n;
  return `<dialog id="move-dialog" aria-labelledby="move-title"><form><div class="dialog-heading"><h2 id="move-title">${th('plan.move.title')}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div><p>${e(keepMg(medName(data,o.medication_id)))} · ${mg(o.dose,medicationUnit(data,o))}</p>${timeFields({zone:o.timezone,date:input.date,time:input.time,editableZone:false,timeFormat:data.settings.time_format,say:i18n.t})}${data.view_context?.role==='planning'?noteField((data.coach_notes??[]).find(n=>`${n.plan_id}:${n.original_date}`===o.id)?.text??'',i18n):''}<p role="alert"></p><button class="primary" type="submit">${th('plan.move.save')}</button></form></dialog>`;
}
// 410a: the Plan day pop-up (renderDayMenu) is replaced by the shared day view (day-view.js).
// 390a: the cutoff a save would use and the moves and skips it carries or removes
// (server/planner-api.js applies the same carryOverrides at save time).
export function planCarry(data, p, {now=Date.now(), oldId, fromDate}={}) {
  const old=data.plans?.find(v=>v.id===oldId);
  // 128f: a replace date whose midnight the clocks skip starts at its first existing minute, as the server does.
  const boundary=fromDate?firstMinute(fromDate,old?.timezone??p.timezone):now;
  const from=old?new Date(Math.max(now,boundary,old.valid_from_at?Date.parse(old.valid_from_at):-Infinity)).toISOString():null;
  return {old,from,...(old?carryOverrides(old,{...p,id:'draft'},data.occurrence_overrides,Date.parse(from)):{carried:[],removed:[]})};
}
export function draftData(data, p, now, oldId, fromDate) {
  const med=data.choices.find(m=>m.id===p.medication_id),{from,carried}=planCarry(data,p,{now,oldId,fromDate});
  return {...data,plans:[...(data.plans??[]).map(v=>v.id===oldId?{...v,valid_until_at:from}:v),{...p,id:'draft',replaces_id:oldId??null,substance_id:med.substance_id,valid_from_at:from}],
    occurrence_overrides:[...(data.occurrence_overrides??[]),...carried.map(o=>({...o,plan_id:'draft'}))]};
}
// 391a: Next doses in the plan editor. It reads the draft projection the curve
// uses (draftData) and the carry the save uses (planCarry), with the plan a save
// sends (Replace from date folds its earlier rows), so it computes no schedule of
// its own. It starts at the save's cutoff (now, or the replace date) and lists the
// next 5 planned or skipped slots of the edited plan (the draft and the revisions
// it replaces); logged slots stay out, as on the Plan page's Upcoming. Moves and
// skips the save would remove are placed by time within that range, uncounted.
export const NEXT_DOSES_COUNT=5;
export const NEXT_DOSES_PENDING=nextDosesPending();
export function nextDoses(data,p,{now=Date.now(),oldId,fromDate=null,replace=false}={}) {
  const plan=replace?replacementDoses(p,fromDate):p,{old,from,removed}=planCarry(data,plan,{now,oldId,fromDate});
  const start=old?Date.parse(from):now,preview=draftData(data,plan,now,oldId,fromDate),own=new Set(['draft']);
  for(let v=old;v&&!own.has(v.id);v=data.plans.find(x=>x.id===v.replaces_id))own.add(v.id);
  const time=o=>o.at??wallInstant(o.original_date,'12:00',o.timezone);
  // Only the edited plan's revisions are expanded; other plans cannot change them.
  const slots=occurrences({...preview,plans:preview.plans.filter(v=>own.has(v.id))},start,start+UPCOMING_DAYS*DAY).filter(o=>['planned','skipped'].includes(o.status)).slice(0,NEXT_DOSES_COUNT);
  const last=slots.length<NEXT_DOSES_COUNT?Infinity:time(slots.at(-1));
  const lost=removed.map(o=>({...o,at:o.scheduled_at?Date.parse(o.scheduled_at):wallInstant(o.original_date,old.local_time,old.timezone,old.fold)??wallInstant(o.original_date,'12:00',old.timezone),timezone:old.timezone}))
    .filter(o=>o.at>=start&&o.at<=last).map(o=>({kind:'removed',o}));
  const rows=slots.map(o=>({kind:o.status==='skipped'?'skipped':o.clock_gap?'gap':o.moved?'moved':'planned',o,change:o.plan_id==='draft'}));
  return {start,rows:[...rows,...lost].sort((a,b)=>time(a.o)-time(b.o))};
}
// plan-tidy-1 (398a item 4): Replace from date shows neither Next doses nor the
// curve until a replace date a save accepts (today or later) is chosen.
export const replaceCurvePending=({th}=i18nOf())=>`<p>${th('plan.preview.replacePending')}</p>`;
export const REPLACE_CURVE_PENDING=replaceCurvePending();
export function replaceDatePending(data,{now=Date.now(),oldId,fromDate=null,replace=false}={}) {
  const old=data.plans?.find(v=>v.id===oldId);
  return !!replace&&(!validDate(fromDate)||!!old&&fromDate<localDate(now,old.timezone));
}
// plan-tidy-1 (398a item 3): the visible label is the short one because "Change dose
// from here" does not fit beside an ordinary row at 360 px; the accessible name keeps the day.
export const CHANGE_FROM_HERE=i18nOf().t('plan.next.changeFromHere');
export function renderNextDoses(data,p,{now=Date.now(),oldId,fromDate=null,replace=false,locale}={}) {
  const i18n=i18nOf(data),{t,th}=i18n;
  if(replaceDatePending(data,{now,oldId,fromDate,replace}))return nextDosesPending(i18n);
  let list;try{list=nextDoses(data,p,{now,oldId,fromDate,replace});}catch{return nextDosesPending(i18n);}
  if(!list.rows.length)return `<p>${th('plan.next.none')}</p>`;
  const mark=decimalMark(locale),status=code=>`<span class="next-dose-status">${e(occurrenceLabel(code,i18n))}</span>`;
  const row=({kind,o,change})=>{
    if(kind==='removed')return `<li class="next-dose-row" data-next-dose="removed"><p class="next-dose-text"><span>${e(removedItemText(data,o,now))}</span> <span class="next-dose-status">${th('plan.next.removed')}</span></p></li>`;
    const settings={...data.settings,timezone:o.timezone},day=formatDay(wallInstant(o.original_date,'12:00',o.timezone),settings,now,true);
    // dose-text-1 (P7): a combination dose's pair, with its substances under it where it is shown (not when skipped).
    const one=mg(e(decimalText(o.dose,mark)),medicationUnit(data,o)),amount=pairedDose(data,o,one);
    const parts=kind==='skipped'?'':dosePartsHTML(doseParts(data,o,mg(decimalText(o.dose,mark),medicationUnit(data,o))),{inline:true});
    // plan-zone-1: a time names its zone when the account's clock shows another time then. plan-edit-zone-1: the form's own
    // times are on the clock of the zone the editor works in, and once the plan is moved to the account's zone they name that
    // zone where the clock the plan was saved on shows another time.
    const clock=o.at==null?'':formatClock(o.at,settings)+zoneName(o.at,o.timezone,data.settings.timezone,savedZone(data,oldId));
    // A moved dose names its new time, and its new day when that differs.
    const moved=kind==='moved'?localDate(o.at,o.timezone)===o.original_date?t('plan.next.movedTo',{time:clock}):t('plan.next.movedToDay',{day:formatDay(o.at,settings,now,true),time:clock}):'';
    const text=kind==='skipped'?` ${status('Skipped')}`:kind==='gap'?`, ${amount} ${status('Clock-change time unavailable')}`:`, ${e(moved||clock)}, ${amount}`;
    return `<li class="next-dose-row" data-next-dose="${kind}"><p class="next-dose-text"><strong>${e(day)}</strong>${text}${parts?`<br>${parts}`:''}</p>${change?`<button type="button" data-editor-add="step" data-step-date="${e(o.original_date)}" aria-label="${th('plan.next.changeFrom',{},{day})}">${th('plan.next.changeFromHere')}</button>`:''}</li>`;
  };
  return `<ol class="next-dose-list" aria-labelledby="plan-next-doses-title">${list.rows.map(row).join('')}</ol>`;
}
// 390a: the save flow names moves and skips that no longer fit, by original date, before anything is sent.
export const carryKey=removed=>removed.map(o=>`${o.plan_id}:${o.original_date}:${o.status}:${o.scheduled_at??''}`).join();
// One removed move or skip as the notice names it; Next doses uses the same words (391a). A moved time is on the saved
// plan's clock and names its zone by zoneName (plan-zone-1).
export function removedItemText(data,o,now=Date.now(),{kind=true}={}) {
  const settings=data.settings,zone=data.plans?.find(p=>p.id===o.plan_id)?.timezone??settings.timezone,day=calendarLabel(o.original_date,settings,now),{t}=i18nOf(data);
  if(o.status==='skipped')return kind?t('plan.removed.skipped',{day}):day;
  const at=Date.parse(o.scheduled_at),to=localDate(at,zone)===o.original_date?formatClock(at,{...settings,timezone:zone})+zoneName(at,zone,settings.timezone):calendarLabel(localDate(at,zone),settings,now);
  return t('plan.removed.moved',{day,to});
}
// One whole sentence for moved, skipped, or moved and skipped doses, by their number.
export function saveNoticeText(data,removed,now=Date.now()) {
  const moved=removed.filter(o=>o.status!=='skipped').length,mixed=moved&&moved<removed.length,n=removed.length;
  return i18nOf(data).tn(mixed?'plan.notice.mixed':moved?'plan.notice.moved':'plan.notice.skipped',n,{items:removed.map(o=>removedItemText(data,o,now,{kind:!!mixed})).join(', ')});
}
export function renderSaveNotice(data,removed,now=Date.now()) {
  const {th}=i18nOf(data);
  return `<section class="notice plan-save-notice" role="region" aria-label="${th('plan.notice.label')}" tabindex="-1" data-plan-save-notice><p id="plan-save-notice-text">${e(saveNoticeText(data,removed,now))}</p><div class="button-row"><button type="button" class="primary" data-plan-save="anyway" aria-describedby="plan-save-notice-text">${th('plan.notice.saveAnyway')}</button><button type="button" data-plan-save="cancel">${th('common.cancel')}</button></div></section>`;
}
// The notice takes the Save plan button's place in the form until Save anyway or Cancel. withSaveNotice
// finds the button by its markup, never by its words, so it works in any language.
export const SAVE_BUTTON=saveButton();
export const withSaveNotice=(html,notice)=>html.replace(/<button class="primary" type="submit">/,()=>notice+'<button class="primary" type="submit" hidden>');
export function showSaveNotice(form,notice,key) {
  clearSaveNotice(form);
  const button=form.querySelector('[type="submit"]');
  button.insertAdjacentHTML('beforebegin',notice);button.hidden=true;form.dataset.saveNotice=key;
  form.querySelector('[data-plan-save-notice]')?.focus();
}
// Cancel, Save anyway and any change to the form close the notice; it returns the key it showed.
export function clearSaveNotice(form) {
  const key=form?.dataset?.saveNotice;if(!key)return '';
  form.querySelector('[data-plan-save-notice]')?.remove();delete form.dataset.saveNotice;
  const button=form.querySelector('[type="submit"]');if(button)button.hidden=false;
  return key;
}
export function draftPlot(data,p,{now=Date.now(),chartWidth=700,oldId,fromDate}={}) {
  const medicines=componentsOf(data,{medication_id:p.medication_id}).map(id=>data.substances.find(s=>s.id===id));
  if(medicines.some(medicine=>medicine&&!hasLevel(medicine)))return null;
  const preview=draftData(data,p,now,oldId,fromDate),end=now+30*DAY,g=graphData(preview,now,end);
  const compare=planComparison(data,p,{now,end,oldId,fromDate});
  // A change that leaves the medicine without doses in the window still shows it, at 0. dose-plans-1: each compared
  // line it leaves so, under its name in the saved plan's graph.
  const missing=(compare?.lines??[]).filter(line=>!g.substances.some(s=>s.id===line.id));
  const substances=missing.length?lineOrder(data,data.substances.filter(s=>g.substances.some(x=>x.id===s.id)||missing.some(line=>line.id===s.id)),[p.medication_id]).map(s=>g.substances.find(x=>x.id===s.id)??missing.find(line=>line.id===s.id)):g.substances;
  // The plot carries the viewer's translator, so app.js redraws its chart, readout and key in the same words.
  // plan-edit-zone-1: it is on the clock of the zone the form's plan has, as Next doses is, and names it by the same two
  // zones: the account's and the one the plan was saved in.
  return {...g,substances,now,start:now-14*DAY,end,width:chartWidth,settings:{...data.settings,timezone:p.timezone??data.settings.timezone},zones:[data.settings.timezone,savedZone(data,oldId)],i18n:i18nOf(data),...(compare?{compare}:{})};
}
// 459a: Edit plan and Replace from date also draw the plan as it is saved now
// ("Current plan") as a fainter line beside the draft ("With this change"), for the
// edited plan's medicine only. Both lines are graphData projections, of the saved
// data and of the draft (draftData), so no schedule is computed twice; the logged
// doses are the same under both. The comparison starts at the save's cutoff
// (planCarry: now, or the replace date), where the two lines still meet. An untouched
// draft (samePlan, as the save), a new plan, a change to another medicine and a
// medicine without a level estimate draw one line, as before. A new plan beside
// another plan of the same medicine has no comparison yet (deferred).
export const CURRENT_PLAN=i18nOf().t('plan.compare.current'),WITH_CHANGE=i18nOf().t('plan.compare.change');
const plotI18n=plot=>plot?.i18n??i18nOf();
// dose-plans-1 (Glemway/CagriSema step 6): a line is compared when both the saved plan's medicine and the change's feed it,
// so a CagriSema or Glemway plan compares both its lines, each with its own values and never a sum; a change between Wegovy
// and Glemway compares the semaglutide line alone. A product of one substance compares its one line, as before.
// `substance` is the first compared line, `lines` every compared line as the saved plan's graph names it.
export function planComparison(data,p,{now=Date.now(),end=now+30*DAY,oldId,fromDate}={}) {
  const saved=data.plans?.find(v=>v.id===oldId),parts=id=>componentsOf(data,{medication_id:id}).filter(Boolean);
  const changed=parts(p.medication_id),shared=saved?parts(saved.medication_id).filter(id=>changed.includes(id)):[];
  if(!shared.length||samePlan(saved,p))return null;
  const current=graphData(data,now,end),from=Date.parse(planCarry(data,p,{now,oldId,fromDate}).from);
  const lines=current.substances.filter(s=>shared.includes(s.id)),ids=lines.map(s=>s.id);
  if(!lines.length||!(from<end))return null;
  return {substance:ids[0],lines,from,jabs:current.jabs.filter(j=>ids.includes(j.substance)),planned:current.planned.filter(j=>ids.includes(j.substance))};
}
// The saved plan is drawn by renderChart itself as a twin of the medicine, placed first
// so that it lies under the draft and fits the same scale. Only the twin's projection
// from the cutoff is kept, as a fainter dashed line; its history and 7-day average
// would repeat the draft's, and it adds no dose markers (its doses are flagged planned).
const TWIN='plan-current:';
// dose-plans-1: one twin for each compared line (planComparison), in the plot's line order; one line as before.
function compareLines(plot) {
  const ids=plot.compare.lines?.map(line=>line.id)??[plot.compare.substance];
  return plot.substances.flatMap((s,k)=>ids.includes(s.id)?[{k,s,color:COLORS[k%COLORS.length],series:`series-${k%COLORS.length}`,twin:{...s,id:TWIN+s.id}}]:[]);
}
function pathFrom(d,x) {
  const points=d.split(' ').map(step=>step.slice(1).split(',').map(Number)),i=points.findIndex(([px])=>px>=x);
  if(i<0)return '';
  const kept=points.slice(i);
  if(i>0&&kept[0][0]>x){const [x0,y0]=points[i-1],[x1,y1]=kept[0];kept.unshift([x,y0+(y1-y0)*(x-x0)/(x1-x0)]);}
  return kept.length<2?'':kept.map(([px,py],j)=>`${j?'L':'M'}${px.toFixed(2)},${py.toFixed(2)}`).join(' ');
}
export function draftChart(plot,crosshair=null) {
  const {t}=plotI18n(plot),titles=doseTime(plot.settings,...plot.zones??[]);
  if(!plot.compare)return renderChart({...plot,crosshair,say:t,doseTime:titles});
  const {compare,substances,start,end,now,width}=plot,lines=compareLines(plot),twinOf=id=>TWIN+id;
  // The chart's note is said once for each unit's chart, by its first twin.
  const units=new Set(),notes=Object.fromEntries(lines.filter(l=>!units.has(doseUnit(l.s))&&units.add(doseUnit(l.s))).map(l=>[l.twin.id,t('plan.compare.note')]));
  const svg=renderChart({...plot,crosshair,say:t,doseTime:titles,jabs:[...compare.jabs,...compare.planned].map(j=>({...j,substance:twinOf(j.substance),planned:true})).concat(plot.jabs),
    substances:[...lines.map(l=>l.twin),...substances],colors:[...lines.map(l=>l.k),...substances.keys()].map(i=>COLORS[i%COLORS.length]),notes});
  const b=chartBounds(width),cut=b.left+(compare.from-start)/(end-start)*(b.right-b.left);
  const marked=crosshair!=null&&Math.min(end,Math.max(start,crosshair))>=compare.from;
  return svg.split(/(?<=<\/svg>)/).map(part=>{
    const mine=lines.filter(l=>part.includes(`data-substance="${e(l.twin.id)}"`));
    if(!mine.length)return part;
    let n=0;
    return part.replace(/<path class="([^"]+)" data-substance="([^"]*)" d="([^"]*)"([^>]*)\/>/g,(path,kind,substance,d,rest)=>{
      const l=mine.find(l=>e(l.twin.id)===substance);if(!l)return path;
      const shown=kind==='projection'?(compare.from>now?pathFrom(d,cut):d):'';
      return shown?`<path class="projection plan-current" data-plan-current="${e(l.s.id)}" d="${shown}"${rest}/>`:'';
    })
    // The twins' crosshair points are the first (their series are first): hollow, and only from the cutoff.
    .replace(/<circle cx="([^"]*)" cy="([^"]*)" r="4\.5" stroke="var\(--paper\)" stroke-width="2" fill="[^"]*"\/>/g,(circle,cx,cy)=>{
      const l=mine[n++];if(!l)return circle;
      return marked?`<circle data-plan-current="${e(l.s.id)}" cx="${cx}" cy="${cy}" r="4.5" stroke="${l.color}" stroke-width="2" fill="var(--paper)"/>`:'';
    });
  }).join('');
}
// Both values from the cutoff on, the current plan first; before it the one line has one value.
// plan-edit-zone-1: the time above them names its zone as the dots do.
export function draftReadout(plot,time) {
  const name=zoneName(time,plot.settings.timezone,...plot.zones??[]),html=readoutValues(plot,time);
  return name?html.replace('</span>',()=>`${e(name)}</span>`):html;
}
function readoutValues(plot,time) {
  const {jabs,planned,substances,settings,compare}=plot,{t}=plotI18n(plot);
  if(!compare||time<compare.from)return renderReadout(time,jabs,substances,settings,planned,t);
  // The medicine's name and which line, as the chart's own key pairs them; each compared line its own two values.
  const lines=compareLines(plot),named=(s,key)=>({...s,name:t('plan.compare.line',{name:s.name,line:t(key)})});
  const current=new Map(lines.map(({k,s,series})=>[k,renderReadout(time,compare.jabs,[named(s,'plan.compare.current')],settings,compare.planned,t).match(/<strong class="series-0">[\s\S]*<\/strong>/)[0].replace('series-0',series)]));
  let i=-1;
  return renderReadout(time,jabs,substances.map(x=>lines.some(l=>l.s===x)?named(x,'plan.compare.change'):x),settings,planned,t).replace(/<strong class="series-\d+">/g,entry=>current.has(++i)?current.get(i)+entry:entry);
}
export function draftKey(plot) {
  const {t,th}=plotI18n(plot),key=renderKey(plot.substances,plot.settings,{say:t});
  if(!plot.compare)return key;
  // dose-plans-1: with two or more compared lines the two line styles are named once, in the key's neutral colour.
  const lines=compareLines(plot),one=lines.length===1,color=one?lines[0].color:'var(--muted)',kind=one?lines[0].series:'muted';
  const line=current=>`<svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true"><line x1="1" x2="27" y1="6" y2="6" stroke="${color}" stroke-width="2.5" class="projection${current?' plan-current':''}" stroke-dasharray="5 3"/></svg>`;
  return key+`<div class="legend plan-compare"><span class="${kind}">${line(true)}${th('plan.compare.current')}</span><span class="${kind}">${line(false)}${th('plan.compare.change')}</span></div>`;
}
export function draftPlotMarkup(plot, time = null, i18n = plotI18n(plot)) {
  const {th}=i18n;
  if(!plot)return `<p>${th('plan.preview.usageOnly')}</p>`;
  const {now,substances}=plot;
  return (substances.length?draftKey(plot):'')+
    `<div class="chart" data-draft-graph tabindex="0" role="group" aria-label="${th('plan.preview.inspect')}">`+draftChart(plot,time)+'</div>'+
    '<div class="readout" data-draft-readout aria-live="polite">'+draftReadout(plot,time??now+14*DAY)+'</div>'+
    (substances.length?`<p class="fine">${th('plan.preview.estimate')}</p>`:'');
}
export function renderDraftCurve(data,p,options={}) {
  return replaceDatePending(data,options)?replaceCurvePending(i18nOf(data)):draftPlotMarkup(draftPlot(data,p,options),null,i18nOf(data));
}
// i18n-3-7: Settings > Medicines' phase texts through the catalog (medicines.phaseTexts.*). Now, Tip and
// "Your text" are the phase card's own words, and the default Now text is the card's sentence for a curve
// without a peak yet (nowText), which is what phases.js gives here. The default Watch and Tip texts are
// phases.js's medical texts and saved texts are the person's own; both are shown as they are.
export function renderTextSettings(data) {
  const i18n=i18nOf(data),{th,tn}=i18n;
  const labels=edit=>[['now_text',th('overview.phases.nowLabel')],['watch_text',e(tn('medicines.phaseTexts.watchLines',WATCH_LINES))],['tip_text',edit?e(tn('medicines.phaseTexts.tipLines',TIP_LINES)):th('overview.phases.tip')]];
  // dose-plans-1: a substance's default Watch is its latest logged dose's product's when that has its own (phases.js watchProduct).
  return `<section class="panel phase-text-settings"><h2>${th('medicines.phaseTexts.title')}</h2>${data.view_context?`<p class="fine">${th('medicines.phaseTexts.noteCoach')}</p>`:`<p class="fine">${th('medicines.phaseTexts.noteOwn',{},{limit:120})}</p>`}${data.substances.filter(hasLevel).map(s=>`<details><summary>${e(keepMg(s.name))}</summary>${PHASES.map(phase=>{
    const product=watchProduct(data,latestDose(data,s.id),s.id);
    const override=(data.phase_text_overrides??[]).find(o=>o.substance_key===s.id&&o.phase===phase),t=override?overridePhaseTexts(override):{...defaultPhaseTexts(s.id,phase,{product}),now_text:nowText(phase,{peakAt:null},i18n)};
    const heading=e(phaseLabel(phase,i18n));
    if(data.view_context)return `<div class="phase-text-values"><h3>${heading}</h3>${labels(false).map(([key,label])=>`<h4>${label}</h4><p class="notes">${e(keepMg(t[key]))}</p>`).join('')}<p class="fine">${th(override?'medicines.phaseTexts.saved':'medicines.phaseTexts.default')}</p></div>`;
    return `<form data-form="phase-text" data-id="${e(s.id)}"><h3>${heading}</h3><input type="hidden" name="phase" value="${phase}">${labels(true).map(([k,label])=>`<label>${label}<textarea name="${k}" maxlength="${k==='tip_text'?TIP_LINES*120+TIP_LINES-1:k==='watch_text'?WATCH_LINES*WATCH_LIMIT+WATCH_LINES-1:120}" rows="${k==='tip_text'?10:k==='watch_text'?4:2}"${override?'':` placeholder="${e(t[k])}"`}>${override?e(t[k]):''}</textarea></label>`).join('')}<p class="fine">${th(override?'overview.phases.yourText':'medicines.phaseTexts.blank')}</p><div class="button-row"><button>${th('medicines.phaseTexts.save')}</button><button type="button" data-text-reset="${e(s.id)}" data-phase="${phase}">${th('medicines.phaseTexts.reset')}</button></div></form>`;
  }).join('')}</details>`).join('')}</section>`;
}
export function phaseTextPayload(data,id,fields) {
  // Empty fields retain dynamic defaults. Existing nonempty saved text is kept.
  return fields;
}
