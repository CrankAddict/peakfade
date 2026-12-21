import { listRemainder } from './list-disclosure.js';
import { consentLine } from './consent.js';
import { parseDecimal, decimalMark, decimalText } from './decimal.js';
import { amountWithUnit, mg, keepMg, endpointDatesFit, escapeHTML as e } from './chart.js';
import { attribution, historyPanel } from './coach-history.js';
import { formatTime, formatDay, formatClock, localInput, dateFormat, numberFormat } from './time.js';
import { localDate, wallInstant, addDays, dateDistance, occurrenceStatus } from './planner.js';
import { supplyTotal, firstDoseDate, weightFacts, weightTrend, dayWeights, sevenDayAverage, dailyAverages, weightDate, compareWeights, kgToUnit, cmToFeetInches, allLogEntries, logPage, logMatcher, SEARCH_LENGTH, LOG_FILTERS, LOG_BATCH_SIZE, SEVERITIES, FEELINGS, APPETITE_RATINGS, QUICK_EFFECT_IDS, vialFacts, vialUnits, loggedVialUnits, medicationOf, preferredVial, compatibleSupplies, otherSupplyFacts, otherSupplyChoices, usedSupplyIds, preferredOtherSupplies } from './logs.js';
import { weightFactLink, DELETED_DATA } from './sources.js';
import { withEffectiveWeights,weightEntries } from './daily-metrics.js';
import { garminOn,isGarmin } from './garmin-ui.js';
import { detailSource,entrySource,valueSources,titleLines } from './intervals-ui.js';
export { withEffectiveWeights,loadMetricWeights } from './daily-metrics.js';
import { nativeInput, entrySettings, entryStamp, entryUnits, shortZone, timeFields, readableZone } from './entry-time.js';
import { medicationUnit, SUPPLIES_NAME, latestMedication, jabRoute } from './catalog.js';
import { pairedDose, doseParts, doseText, doseComponents, sameProduct } from './composition.js';
import { medicationSelect } from './medication-ui.js';
import { matchesLogFilter } from './logs.js';
import { renderCheckIns, renderCheckInForm, checkInText, checkInStamp } from './check-ins-ui.js';
import { english } from './i18n/translator.js';
import { i18nOf, checkInRowLabel, codeOption, effectName, entryEffect, occurrenceLabel, routeLabel, severityLabel, siteName, sourceLabel, supplyLabel, unitAttribute } from './i18n/labels.js';
import { logStamp, renderWeightChart, renderWeightKey, renderWeightReadout } from './weight-chart.js';
// The weight chart has its own module, which the AI chart inlines without the Logbook (i18n-3-1).
export { logStamp, hitTestWeight, stepWeight, renderWeightReadout, renderWeightKey, bindWeightChart, renderWeightChart } from './weight-chart.js';
// 140a: your own entry counts for its day; the imported value is kept.
export const MANUAL_CORRECTION_TEXT=english.t('logbook.form.manualNote');
const selected=(a,b)=>a===b?' selected':'';
// Numbers and dates follow the viewer's locale (settings.locale); without one they are British English.
const number=(v,locale)=>numberFormat({maximumFractionDigits:3},locale).format(Number(v.toFixed(3)));
// The words vialUnits shows; the search folds the space before them (logs.js searchText).
const unitWord=i18n=>count=>i18n.tn('counts.unit',count);
const unitWords=i18n=>[1,2].map(unitWord(i18n));
const signed=v=>`${v>0?'+':''}${Number(v.toFixed(1))===0?'0.0':v.toFixed(1)}`;
export const formatWeightChange=(kg,unit)=>kg==null?'':amountWithUnit(signed(kgToUnit(kg,unit)),unit);
export function weightRecency(weight,zone,now=Date.now(),{t,tn}=english) {
  const days=dateDistance(weightDate(weight,zone),localDate(now,zone));
  return days===0?t('common.today'):days===1?t('common.yesterday'):tn('common.daysAgo',days);
}
const fullDate=(date,locale)=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},locale).format(new Date(date));
function weightStartFields(setting,{th}){
  const chosen=Boolean(setting&&setting!=='first_weigh_in');
  const rule=chosen?'chosen_date':setting??'first_dose';
  return `<label>${th('settings.profile.fromLabel')}<select name="weight_start_rule"><option value="first_dose"${selected(rule,'first_dose')}>${th('settings.profile.fromFirstDose')}</option><option value="first_weigh_in"${selected(rule,'first_weigh_in')}>${th('settings.profile.fromFirstWeighIn')}</option><option value="chosen_date"${selected(rule,'chosen_date')}>${th('settings.profile.fromDate')}</option></select></label><label data-weight-start-date${chosen?'':' hidden'}>${th('settings.profile.startDate')}<input name="weight_start_date" type="date" min="1900-01-01" max="2199-12-31" value="${chosen?e(setting):''}"${chosen?' required':' disabled'}></label>`;
}
const medName=(data,id)=>data.choices.find(m=>m.id===id)?.name??id;
export const calendarLabel=(date,settings={timezone:'UTC'},now=Date.now())=>dateFormat({day:'numeric',month:'short',...(date.slice(0,4)!==localDate(now,settings.timezone).slice(0,4)?{year:'numeric'}:{}),timeZone:'UTC'},settings.locale).format(new Date(date));
export const strengthText=(value,unit='mg',locale)=>numberFormat({maximumFractionDigits:2,useGrouping:unit!=='IU'},locale).format(Number(value.toFixed(2)));
// Shared per-type marks in fixed order. Shapes remain distinct without colour.
export const LOG_MARKS = Object.freeze([
  {kind:'jab',label:'logbook.marks.jab',count:'counts.loggedDose',shape:'<circle cx="4" cy="4" r="3"/>'},
  {kind:'weight',label:'logbook.marks.weight',count:'counts.weightEntry',shape:'<path d="M4 0L8 8H0Z"/>'},
  {kind:'effect',label:'logbook.marks.effect',count:'counts.sideEffect',shape:'<path d="M3 0H5V3H8V5H5V8H3V5H0V3H3Z"/>'},
  {kind:'checkin',label:'logbook.marks.checkin',count:'counts.checkIn',shape:'<path d="M4 0L8 4L4 8L0 4Z"/>'},
]);
const logMark=mark=>`<svg class="log-mark" data-log-mark="${mark.kind}" viewBox="0 0 8 8" aria-hidden="true">${mark.shape}</svg>`;
export function calendarLogDays(data,{now=Date.now(),filter='all',match=null}={}) {
  const days=new Map();
  for(const row of allLogEntries(data,{now})) {
    if(!LOG_MARKS.some(mark=>mark.kind===row.kind)||!matchesLogFilter(row,filter)||match&&!match(row))continue;
    if(!days.has(row.day))days.set(row.day,{});
    const counts=days.get(row.day);counts[row.kind]=(counts[row.kind]??0)+1;
  }
  return days;
}
export const calendarLogLabel=(counts,{tn}=english)=>LOG_MARKS.filter(mark=>counts?.[mark.kind]).map(mark=>`, ${tn(mark.count,counts[mark.kind])}`).join('');
export const calendarLogMarks=counts=>counts?`<span class="calendar-log-marks" aria-hidden="true">${LOG_MARKS.filter(mark=>counts[mark.kind]).map(logMark).join('')}</span>`:'';
export const calendarLogKey=({th}=english)=>`<p class="calendar-log-key" aria-label="${th('logbook.marks.label')}">${LOG_MARKS.map(mark=>`<span>${logMark(mark)} ${th(mark.label)}</span>`).join('')}</p>`;
// Shared month shell; each page keeps its separate navigation and day actions.
// The picker's short month names are catalog texts: British English Intl writes September "Sept".
const MONTH_SHORT=['logbook.calendar.month.jan','logbook.calendar.month.feb','logbook.calendar.month.mar','logbook.calendar.month.apr','logbook.calendar.month.may','logbook.calendar.month.jun','logbook.calendar.month.jul','logbook.calendar.month.aug','logbook.calendar.month.sep','logbook.calendar.month.oct','logbook.calendar.month.nov','logbook.calendar.month.dec'];
export function monthLabel(month,locale){return dateFormat({month:'long',year:'numeric',timeZone:'UTC'},locale).format(new Date(`${month}-01`));}
// Quick month and year choice. The title button opens it in place of the day grid.
export function renderMonthPicker(shown,year,today,kind='month',{min='1900-01',max='2199-12',i18n=english}={}){
  const {th}=i18n,f=` data-picker-for="${e(kind)}"`;
  const y=Math.min(2199,Math.max(1900,Math.trunc(year)));
  return `<div class="month-picker"${f} role="group" aria-label="${th('logbook.calendar.picker')}"><div class="picker-year"><button type="button" data-picker-year="${y-1}"${f} aria-label="${th('logbook.calendar.previousYear')}"${y<=Number(min.slice(0,4))?' disabled':''}>←</button><button type="button" class="picker-year-toggle" data-picker-years="${y}" data-picker-from="${y}"${f} aria-label="${th('logbook.calendar.chooseYear',{},{year:y})}">${y}<span class="month-title-caret" aria-hidden="true">▾</span></button><button type="button" data-picker-year="${y+1}"${f} aria-label="${th('logbook.calendar.nextYear')}"${y>=Number(max.slice(0,4))?' disabled':''}>→</button></div><div class="picker-months">${MONTH_SHORT.map((m,i)=>{const v=`${y}-${String(i+1).padStart(2,'0')}`;return `<button type="button" data-picker-month="${v}"${f} aria-label="${e(monthLabel(v,i18n.locale))}"${v<min||v>max?' disabled':''}${v===shown?' aria-current="true"':''}${v===today?' class="picker-today"':''}>${th(m)}</button>`;}).join('')}</div>${today?`<button type="button" class="text-action" data-picker-month="${e(today)}"${f}>${th('logbook.calendar.thisMonth')}</button>`:''}</div>`;
}
// Twelve years at a time, in fixed blocks from 1900 (2020-2031 holds 2026); 25 blocks cover 1900-2199.
export function renderYearPicker(shownYear,start,today,kind='month',{min='1900-01',max='2199-12',i18n=english}={}){
  const {th}=i18n,f=` data-picker-for="${e(kind)}"`;
  const n=Math.min(2199,Math.max(1900,Math.trunc(Number(start)||1900))),s=n-(n-1900)%12;
  const thisYear=Number(String(today??'').slice(0,4));
  const years=Array.from({length:12},(_,i)=>s+i).map(y=>`<button type="button" data-picker-year="${y}"${f}${y<Number(min.slice(0,4))||y>Number(max.slice(0,4))?' disabled':''}${y===shownYear?' aria-current="true"':''}${y===thisYear?' class="picker-today"':''}>${y}</button>`).join('');
  return `<div class="month-picker"${f} role="group" aria-label="${th('logbook.calendar.yearPicker')}"><div class="picker-year"><button type="button" data-picker-years="${s-12}"${f} aria-label="${th('logbook.calendar.earlierYears')}"${s<=Number(min.slice(0,4))?' disabled':''}>←</button><strong>${s}–${s+11}</strong><button type="button" data-picker-years="${s+12}"${f} aria-label="${th('logbook.calendar.laterYears')}"${s+12>Number(max.slice(0,4))?' disabled':''}>→</button></div><div class="picker-months picker-years">${years}</div>${today?`<button type="button" class="text-action" data-picker-month="${e(today)}"${f}>${th('logbook.calendar.thisMonth')}</button>`:''}</div>`;
}
const todaySuffix=({t})=>`, ${t('values.today')}`;
// Monday to Sunday in the viewer's locale (1 January 2024 was a Monday).
const weekdays=locale=>Array.from({length:7},(_,i)=>dateFormat({weekday:'short',timeZone:'UTC'},locale).format(new Date(Date.UTC(2024,0,1+i))));
export function renderMonthCalendar(month,day,{monthAttribute='month',dayAttribute='calendar-day',today='',selected=()=>false,i18n=english}={}) {
  const {th}=i18n,first=`${month}-01`,gridFirst=addDays(first,-((new Date(first).getUTCDay()+6)%7));
  return `<div class="month-heading"><button data-${monthAttribute}="-1" aria-label="${th('logbook.calendar.previousMonth')}">←</button><h2><button type="button" class="month-title" data-month-picker="${monthAttribute}" data-shown-month="${e(month)}" aria-expanded="false">${e(monthLabel(month,i18n.locale))}<span class="visually-hidden">, ${th('logbook.calendar.chooseHint')}</span><span class="month-title-caret" aria-hidden="true">▾</span></button></h2><button data-${monthAttribute}="1" aria-label="${th('logbook.calendar.nextMonth')}">→</button></div><div class="month-grid">${weekdays(i18n.locale).map(d=>`<span class="weekday">${e(d)}</span>`).join('')}${Array.from({length:42},(_,i)=>{
    const date=addDays(gridFirst,i),cell=day(date);
    return `<button type="button" data-${dayAttribute}="${date}" class="month-day${date.slice(0,7)===month?'':' outside'}${date===today?' today':''}${selected(date)?' selected':''}" aria-label="${date}${e(cell.label??'')}${date===today?e(todaySuffix(i18n)):''}" aria-pressed="${selected(date)}"${date===today?' aria-current="date"':''}${cell.attributes??''}><span>${Number(date.slice(-2))}</span>${cell.content??''}</button>`;
  }).join('')}</div>`;
}
export function scrollRow(content,{start=false,end=false}={}) {
  return `<div class="scroll-row" data-scroll-row data-hidden-start="${start}" data-hidden-end="${end}"><span class="scroll-cue scroll-start" aria-hidden="true">←</span>${content}<span class="scroll-cue scroll-end" aria-hidden="true">→</span></div>`;
}
export function scrollEdges({scrollLeft,scrollWidth,clientWidth}) {
  const max=Math.max(0,scrollWidth-clientWidth),left=Math.max(0,Math.min(max,scrollLeft));
  return {start:left>1,end:max-left>1};
}
export function bindScrollRows(root,{viewport=globalThis.window,Observer=globalThis.ResizeObserver}={}) {
  const cleanups=[];
  for(const row of root.querySelectorAll?.('[data-scroll-row]')??[]){
    const strip=row.querySelector('[data-scroll-strip]');
    const update=()=>{const edges=scrollEdges(strip);row.dataset.hiddenStart=String(edges.start);row.dataset.hiddenEnd=String(edges.end);};
    const reveal=()=>{
      const current=strip.querySelector('[aria-current="page"], [aria-pressed="true"]');
      if(current){const box=strip.getBoundingClientRect(),item=current.getBoundingClientRect();
        if(item.left<box.left)strip.scrollLeft+=item.left-box.left;
        else if(item.right>box.right)strip.scrollLeft+=item.right-box.right;
      }
      update();
    };
    strip.addEventListener('scroll',update,{passive:true});
    // Resize covers orientation, system text and changes to individual labels.
    const observer=Observer?new Observer(reveal):null;
    observer?.observe(strip);for(const child of strip.children)observer?.observe(child);
    viewport?.addEventListener('resize',reveal);reveal();
    cleanups.push(()=>{observer?.disconnect();strip.removeEventListener('scroll',update);viewport?.removeEventListener('resize',reveal);});
  }
  return ()=>cleanups.forEach(cleanup=>cleanup());
}
export function canonicalLogHash(hash) {
  return hash.replace(/^#jabs(?=[/?]|$)/,'#doses').replace(/^#vials(?=[/?]|$)/,'#supplies')
    .replace(/^#effects(?=\/|$)/,'#recap').replace(/^#all-logs(?=\/|$)/,'#all-entries').replace(/^#weight(?=\/|$)/,'#wellness');
}
// Keep the existing view names and layout classes behind the public addresses.
export function logTab(page) {
  const [section] = page.split('?');
  return section === 'doses' ? 'jabs' : section === 'supplies' ? 'vials' : page;
}
const LOG_TABS=[['doses','logbook.nav.doses'],['wellness','logbook.nav.wellness'],['supplies','logbook.nav.supplies'],['recap','logbook.nav.recap'],['all-entries','logbook.nav.all']];
export function logNavigation(tab,{th}=english) {
  return scrollRow(`<nav class="log-navigation" data-scroll-strip aria-label="${th('logbook.nav.label')}">${LOG_TABS.map(([id,key])=>`<a href="#${id}"${(tab==='weight'?'wellness':tab)===logTab(id)?' aria-current="page"':''}>${th(key)}</a>`).join('')}</nav>`);
}
// The names of logs.js LOG_FILTERS by their value; the check-in questions have their labels.
const FILTER_NAMES={all:'logbook.filter.all',jab:'logbook.filter.jab',weight:'logbook.filter.weight',effect:'logbook.filter.effect',checkin:'logbook.filter.checkin'};
export function logFilters(filter,i18n=english) {
  const {th}=i18n;
  // One labelled dropdown, so the filter no longer looks like a second Logbook menu.
  return `<label class="log-filter">${th('logbook.filter.label')}<select name="log_filter">${LOG_FILTERS.map(([value])=>`<option value="${value}"${value===filter?' selected':''}>${Object.hasOwn(FILTER_NAMES,value)?th(FILTER_NAMES[value]):e(checkInRowLabel(value,i18n))}</option>`).join('')}</select></label>`;
}
export function logDayLabel(day,settings,now,{t}=english) {
  const today=localDate(now,settings.timezone);
  if(day===today)return t('values.today');
  if(day===addDays(today,-1))return t('logbook.day.yesterday');
  return dateFormat({timeZone:'UTC',weekday:'short',day:'numeric',month:'short',...(day.slice(0,4)!==today.slice(0,4)?{year:'numeric'}:{})},settings.locale).format(new Date(day)).replace(',','');
}
// dose-text-1: a combination dose reads as its pen, "1.7 mg/1.7 mg" (composition.js pairedDose).
export function loggedDoseAmount(data,jab,amount,withoutUnits) {
  const units=loggedVialUnits(data,jab,unitWord(i18nOf(data))),text=pairedDose(data,jab,mg(amount,medicationUnit(data,jab)));
  if(!units && withoutUnits)return withoutUnits(text);
  return `<span class="pill">${e(text+units)}</span>`;
}
// dose-text-1 (Daniel's P7): where there is room, a combination dose's substances as sub-items under its entry
// (composition.js doseParts). A list where the entry holds blocks; inside a button (the day view's logged rows) or a
// line of text, one line each. Nothing for any other medicine.
export function dosePartsHTML(parts,{inline=false}={}) {
  if(!parts.length)return '';
  return inline?`<span class="entry-details muted dose-parts">${parts.map(e).join('<br>')}</span>`:`<ul class="entry-details muted dose-parts">${parts.map(part=>`<li>${e(part)}</li>`).join('')}</ul>`;
}

// dose-options-1 (488): the site of an injected dose, in the rows of All entries (showSite).
const rowSite=(data,item)=>jabRoute(data,item)==='By mouth'?'':siteName(data.sites?.find(s=>s.id===item.site_id),i18nOf(data))??'';
// The imported source a searched row shows (Garmin, Intervals.icu, a connection); your own entries show none.
const rowSource=item=>{const source=entrySource(item);return source==='Manual'?'':source;};
// The text of a row in All entries while searching, never more than renderLogRow shows there:
// its title and value, the site, the notes and an imported source. Not the date or time, which
// the calendar finds. An amount is also matched without its thousands mark ("1250" for 1,250 IU).
export function logRowText(data,row) {
  const {kind,item}=row,i18n=i18nOf(data),{t}=i18n,locale=data.settings.locale,unit=data.settings.weight_unit??'kg',words=[];
  if(kind==='jab')words.push(medName(data,medicationOf(item)),pairedDose(data,item,mg(number(item.dose,locale),medicationUnit(data,item)))+loggedVialUnits(data,item,unitWord(i18n)),pairedDose(data,item,mg(Number(item.dose.toFixed(3)),medicationUnit(data,item))),jabRoute(data,item)==='By mouth'?routeLabel('By mouth',i18n):rowSite(data,item));
  if(kind==='weight')words.push(t('logbook.row.weight'),amountWithUnit(number(kgToUnit(item.kg,unit),locale),unit));
  if(kind==='effect')words.push(entryEffect(data,item,i18n),severityLabel(item.severity,i18n,'values.severity.recorded'));
  if(kind==='checkin')words.push(t('logbook.row.checkIn'),checkInText(item,i18n));
  if(kind==='vial')words.push(t('logbook.row.started'),item.name||supplyLabel(item.type,i18n));
  return [...words,rowSource(item),item.notes].filter(Boolean).join(' · ');
}
export const searchRows=(data,search)=>{const matches=logMatcher(search,unitWords(i18nOf(data)));return matches&&(row=>matches(logRowText(data,row)));};
// showParts: a combination dose's substances as sub-items (the day view, which has room for them).
export function renderLogRow(data,row,{now=Date.now(),showSource=false,showSite=false,showParts=false}={}) {
  const {kind,item,id}=row,i18n=i18nOf(data),{t}=i18n,locale=data.settings.locale,settings=entrySettings(item,data.settings),unit=data.settings.weight_unit??'kg';
  let label,value,action,valueHTML,parts='';
  if(kind==='jab'){
    label=medName(data,medicationOf(item));
    const amount=loggedDoseAmount(data,item,number(item.dose,locale),entryUnits);
    valueHTML=` · ${amount}${jabRoute(data,item)==='By mouth'?' · '+entryUnits(routeLabel('By mouth',i18n)):''}`;
    action=`data-edit="${e(id)}"`;
    if(showParts)parts=dosePartsHTML(doseParts(data,item,mg(number(item.dose,locale),medicationUnit(data,item))),{inline:true});
  }
  if(kind==='weight'){label=t('logbook.row.weight');value=` · ${amountWithUnit(number(kgToUnit(item.kg,unit),locale),unit)}`;action=`data-log-edit="weight" data-id="${e(id)}"`;}
  if(kind==='effect'){label=entryEffect(data,item,i18n);value=` · ${severityLabel(item.severity,i18n,'values.severity.recorded')}`;action=`data-log-edit="effect" data-id="${e(id)}"`;}
  if(kind==='checkin'){label=t('logbook.row.checkIn');value=` · ${checkInText(item,i18n)}`;action=`data-log-edit="checkin" data-id="${e(id)}"`;}
  if(kind==='vial'){label=t('logbook.row.started');value=` ${item.name||supplyLabel(item.type,i18n)}`;action=`data-log-edit="vial" data-id="${e(id)}"`;}
  if(kind==='occurrence'){label=medName(data,item.medication_id);value=` · ${pairedDose(data,item,mg(number(item.dose,locale),medicationUnit(data,item)))}`;action=`data-log-day="${e(row.day)}"`;}
  // Untimed entries show their date too, so every row has the same date line (Daniel 55003).
  const stamp=kind==='checkin'&&item.time_not_set?checkInStamp(item,data.settings,now,i18n):row.at==null?calendarLabel(row.day,data.settings,now):`${logStamp(row.at,settings,now)} ${shortZone(row.at,settings.timezone)}`;
  const state=kind==='occurrence'?occurrenceStatus(item,now):'';
  const moved=kind==='occurrence'&&item.moved?t('logbook.row.movedFrom',{date:calendarLabel(item.original_date,data.settings,now)}):'';
  const status=moved?`${state==='Moved'?'':`${occurrenceLabel(state,i18n)} · `}${moved}`:occurrenceLabel(state,i18n);
  valueHTML??=kind==='vial'?e(value):value.startsWith(' · ')?` · ${entryUnits(value.slice(3))}`:entryUnits(value);
  const details=[showSite&&kind==='jab'?e(keepMg(rowSite(data,item))):'',item.notes?`<span class="notes">${e(keepMg(item.notes))}</span>`:''].filter(Boolean).join(' · ');
  return `<button type="button" class="log-entry" data-compact-entry data-log-kind="${kind}" ${action}><span class="entry-heading"><span class="log-entry-title"><strong>${e(keepMg(label))}</strong>${valueHTML}${showSource?' · '+e(sourceLabel(entrySource(item),item,i18n)):''}</span>${stamp?`<span class="entry-date fine">${e(stamp)}</span>`:''}${status?`<span class="entry-status fine log-state">${entryUnits(status)}</span>`:''}</span>${parts}${details?`<span class="entry-details muted">${details}</span>`:''}</button>`;
}
// {html, garmin, intervals}: garmin (intervals) when the day's rows include a Garmin
// (Intervals.icu) weight; the dialog showing them then carries the line under its title.
export function dayLogsView(data,date,{now=Date.now()}={}) {
  data={...data,weights:weightEntries(data)};
  const rows=allLogEntries(data,{now}).filter(row=>row.day===date);
  return {...valueSources(data,rows.map(row=>row.item)),html:rows.map(row=>renderLogRow(data,row,{now,showSource:true})).join('')};
}
export const renderDayLogs=(data,date,options)=>dayLogsView(data,date,options).html;
// 488: the search field, its clear button and the result count. They stay on the page while a
// search redraws the results around them (app.js paintLogs), so typing never loses the field.
export const logSearchCount=(search,total,{t,tn}=english)=>!logMatcher(search)?'':total?tn('counts.matchingEntry',total):t('logbook.search.none');
export function logSearchField(search='',total=0,i18n=english) {
  const {th}=i18n;
  return `<div class="log-search"><label for="log-search">${th('logbook.search.label')}</label><span class="log-search-field"><input id="log-search" name="log_search" type="search" value="${e(search)}" maxlength="${SEARCH_LENGTH}" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search" aria-controls="logs-list" aria-describedby="log-search-count"><button type="button" data-logs-clear aria-label="${th('logbook.search.clear')}"${search?'':' hidden'}>×</button></span><p class="fine" id="log-search-count" role="status">${e(logSearchCount(search,total,i18n))}</p></div>`;
}
// The month the calendar shows: the one chosen, the jumped-to day's, the newest match's while
// searching, or this month.
export function shownLogsMonth(data,{now=Date.now(),filter='all',date='',search='',month=null}={}) {
  const match=!month&&!date?searchRows(data,search):null;
  const newest=match?logPage({...data,weights:weightEntries(data)},{now,filter,match}).newest:null;
  return (month||date||newest||localDate(now,data.settings.timezone)).slice(0,7);
}
export function renderAllLogs(data,{now=Date.now(),filter='all',date='',limit=LOG_BATCH_SIZE,month=null,search=''}={}) {
  data={...data,weights:weightEntries(data)};
  const i18n=i18nOf(data),{t,th}=i18n,match=searchRows(data,search),page=logPage(data,{now,filter,date,limit,match});
  month=(month||date||match&&page.newest||localDate(now,data.settings.timezone)).slice(0,7);
  const nothing=filter==='all'&&!match,day=value=>calendarLabel(value,data.settings,now);
  const notice=page.missing?(page.target?t(nothing?'logbook.all.nothingShowing':'logbook.all.noMatchShowing',{date:day(date),shown:day(page.target)}):t(nothing?'logbook.all.nothingBefore':'logbook.all.noMatchBefore',{date:day(date)})):'';
  // While searching the calendar marks only matching entries, as it does for the filter.
  const counts=calendarLogDays(data,{now,filter,match}),today=localDate(now,data.settings.timezone);
  const calendar=renderMonthCalendar(month,day=>({
    label:calendarLogLabel(counts.get(day),i18n),
    attributes:day<'1900-01-01'||day>'2199-12-31'?' disabled':'',
    content:calendarLogMarks(counts.get(day)),
  }),{monthAttribute:'logs-month',dayAttribute:'logs-day',today,selected:day=>day===date,i18n});
  // Garmin: the line under the title while the list and calendar can show Garmin weights.
  const garmin=garminOn(data)&&['all','weight'].includes(filter)&&data.weights.some(isGarmin);
  const listed=page.groups.flatMap(group=>group.entries.map(row=>row.item));
  const calendarWeights=['all','weight'].includes(filter)?data.weights.filter(w=>weightDate(w,data.settings.timezone).startsWith(month)):[];
  const lines=titleLines(data,{garmin},valueSources(data,[...listed,...calendarWeights]));
  const title=th('logbook.all.title');
  return `${lines?`<header class="page-heading"><div class="heading-title"><h1>${title}</h1>${lines}</div></header>`:`<header class="page-heading"><h1>${title}</h1></header>`}<div class="all-logs-layout"${match?' data-searching':''}>${logSearchField(search,page.total,i18n)}${logFilters(filter,i18n)}<section class="panel logs-calendar" id="logs-calendar" aria-label="${th('logbook.all.calendar')}">${calendar}${calendarLogKey(i18n)}</section><div class="logs-list" id="logs-list">${date?`<button class="text-action" data-logs-newest>${th('logbook.all.newest')}</button>`:''}<p role="status" class="fine">${e(notice)}</p>${page.groups.map(group=>`<section class="log-day" id="logs-${group.day}" tabindex="-1"><h2>${e(logDayLabel(group.day,data.settings,now,i18n))}</h2>${group.entries.map(row=>renderLogRow(data,row,{now,showSite:true,showSource:group.day===date||!!match&&!!rowSource(row.item)})).join('')}</section>`).join('')||(!notice&&!match?`<p>${th('logbook.all.none')}</p>`:'')}${page.more?`<button type="button" class="disclosure-toggle" data-logs-more aria-controls="logs-list" aria-expanded="${limit>LOG_BATCH_SIZE}">${th('logbook.all.more')}</button>`:''}</div></div>${data.view_context||data.change_history?historyPanel(data):''}`;
}
export function refreshLogHeadings(root,settings,now=Date.now(),i18n=english) {
  for(const section of root.querySelectorAll('.log-day'))section.querySelector('h2').textContent=logDayLabel(section.id.slice(5),settings,now,i18n);
  const today=localDate(now,settings.timezone);
  for(const button of root.querySelectorAll('[data-logs-day]')){
    const current=button.dataset.logsDay===today;
    if(current)button.setAttribute('aria-current','date');else button.removeAttribute('aria-current');
    button.classList?.toggle('today',current);
    const suffix=todaySuffix(i18n),label=button.getAttribute('aria-label');
    button.setAttribute('aria-label',(label.endsWith(suffix)?label.slice(0,-suffix.length):label)+(current?suffix:''));
  }
}
export function weightSettings(data,{th}=i18nOf(data)) {
  const unit=data.settings.weight_unit??'kg';
  return `<label>${th('settings.display.weightUnit')}<select name="weight_unit"><option value="kg"${selected(unit,'kg')}>kg</option><option value="lb"${selected(unit,'lb')}>lb</option></select></label>`;
}
export function profileSettings(data,now=Date.now(),locale,i18n=i18nOf(data)) {
  const {t,th}=i18n,s=data.settings,unit=s.weight_unit??'kg',height=cmToFeetInches(s.height_cm,2),mark=decimalMark(locale);
  return `<section class="panel profile-panel"><h2>${th('settings.profile.title')}</h2><form data-form="profile"><p class="fine">${th('settings.profile.note')}</p>${unit==='kg'?`<label>${th('settings.profile.heightCm')}<input name="height_cm" type="text" inputmode="decimal" value="${decimalText(s.height_cm,mark)}"></label>`:`<div class="form-grid"><label>${th('settings.profile.heightFt')}<input name="height_feet" type="number" min="0" max="8" step="1" value="${height.feet}"></label><label>${th('settings.profile.heightIn')}<input name="height_inches" type="text" inputmode="decimal" value="${height.inches===''?'':decimalText(Number(height.inches.toFixed(2)),mark)}"></label></div>`}<label${unitAttribute(unit,t('settings.profile.goal',{unit}))}>${th('settings.profile.goal',{},{unit})}<input name="goal_weight" type="text" inputmode="decimal" value="${s.goal_weight_kg==null?'':decimalText(Number(kgToUnit(s.goal_weight_kg,unit).toFixed(1)),mark)}"></label><p class="fine">${th('settings.profile.goalNote')}</p>${weightStartFields(s.weight_change_start,i18n)}<button>${th('settings.profile.save')}</button></form>${settingsWeight(data,now,i18n)}</section>`;
}
export function renderHomeWeight(data,{now=Date.now()}={}) {
  data=withEffectiveWeights(data);
  const i18n=i18nOf(data),{th}=i18n,zone=data.settings.timezone,unit=data.settings.weight_unit??'kg',facts=weightFacts(data.weights??[],now,zone,data.settings,firstDoseDate(data.jabs,zone)),last=facts.last;
  return `<div class="home-weight">${last?`<p class="weight-now" aria-label="${th('overview.weight.latest')}">${amountWithUnit(kgToUnit(last.kg,unit).toFixed(1),unit)}</p><p class="weight-context fine">${facts.sinceFirst==null?'':`${th('overview.weight.sinceStart',{},{change:formatWeightChange(facts.sinceFirst,unit)})} · `}${weightRecency(last,zone,now,i18n)}</p>`:''}<button class="text-action" data-quick-weight="true">${th('overview.weight.log')}</button></div>`;
}
// The Overview weight shows a Garmin value when the latest weight, or the first
// one behind "since start", comes from Garmin.
export function homeWeightSources(data,{now=Date.now()}={}) {
  const facts=weightFacts(withEffectiveWeights(data).weights??[],now,data.settings.timezone,data.settings,firstDoseDate(data.jabs,data.settings.timezone));
  return valueSources(data,facts.sinceFirst==null?[facts.last]:[facts.first,facts.last]);
}
export const homeWeightGarmin=(data,options)=>homeWeightSources(data,options).garmin;
export const homeWeightIntervals=(data,options)=>homeWeightSources(data,options).intervals;
export function settingsWeight(data,now=Date.now(),i18n=i18nOf(data)) {
  data=withEffectiveWeights(data);
  const {th}=i18n,zone=data.settings.timezone,unit=data.settings.weight_unit??'kg',last=weightFacts(data.weights??[],now,zone).last;
  return `<div class="profile-weight"><p>${last?th('settings.profile.latestWeight',{},{weight:amountWithUnit(kgToUnit(last.kg,unit).toFixed(1),unit),when:weightRecency(last,zone,now,i18n)}):th('settings.profile.noWeight')}</p><button type="button" data-log-new="weight">${th('settings.profile.logWeight')}</button></div>`;
}
const DOWNLOADS=[['data.json','logbook.export.all'],['jabs.csv','logbook.export.doses'],['weights.csv','logbook.export.weights'],['side-effects.csv','logbook.export.effects'],['check-ins.csv','logbook.export.checkIns'],['daily-metrics.csv','logbook.export.metrics'],['supplies.csv','logbook.export.supplies'],['coach-notes.csv','logbook.export.notes']];
export function exportSettings(consent,{garmin=false,i18n=english}={}) {
  const {th}=i18n;
  return `<section class="panel your-data"><h2>${th('logbook.export.title')}</h2>${consentLine(consent,i18n)}<h3>${th('logbook.export.download')}</h3><p class="muted">${th('logbook.export.note')}</p><div class="download-links">${DOWNLOADS.map(([file,key])=>`<a href="/api/export/${file}" download>${th(key)}</a>`).join('')}</div>${garmin?`<p class="fine">${th('logbook.export.garmin')}</p>`:''}<div class="button-row"><button type="button" class="danger" data-delete-data="entries">${th('logbook.delete.entries')}</button><button type="button" class="danger" data-delete-data="account">${th('logbook.delete.account')}</button></div></section>`;
}
// "DELETE" is what a person types to confirm (logs-controller.js bindDeleteDialog), never a translated word.
export const DELETE_WORD='DELETE';
export function renderDeleteDialog(kind,{staticOpen=false,i18n=english}={}) {
  const {th}=i18n,account=kind==='account',title=th(account?'logbook.delete.account':'logbook.delete.entries');
  return `<dialog id="delete-data-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="delete-data-title" aria-describedby="delete-data-description"><form id="delete-data-form">
    <div class="dialog-heading"><h2 id="delete-data-title">${title}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div>
    <p id="delete-data-description">${th(account?'logbook.delete.accountRemoves':'logbook.delete.entriesRemoves')}</p>
    ${account?`<p>${th('logbook.delete.accountSupport')}</p><p>${th('logbook.delete.signedOut')}</p>`:`<p>${th('logbook.delete.supportStays')}</p><p>${th('logbook.delete.coaches')}</p>`}
    <p><a href="/api/export/data.json" download>${th('logbook.delete.downloadFirst')}</a></p>
    <p>${th('logbook.delete.backup')}</p>
    <p class="fine">${e(DELETED_DATA)}</p>
    <p>${th('logbook.delete.undone')}</p><label>${th('logbook.delete.confirm',{},{word:DELETE_WORD})}<input name="confirmation" autocomplete="off" autocapitalize="off" spellcheck="false" required pattern="${DELETE_WORD}" aria-describedby="delete-data-description"></label>
    <p class="form-error" role="alert"></p><div class="button-row"><button type="button" data-action="close">${th('common.cancel')}</button><button type="submit" class="danger" disabled>${title}</button></div>
  </form></dialog>`;
}
export function renderWeight(data,{now=Date.now(),chartWidth=350,chartHeight=202,crosshair=null,section=false}={}) {
  data=withEffectiveWeights(data);
  const i18n=i18nOf(data),{t,th}=i18n,locale=data.settings.locale;
  const unit=data.settings.weight_unit??'kg',facts=weightFacts(data.weights??[],now,data.settings.timezone,data.settings,firstDoseDate(data.jabs,data.settings.timezone));
  // 166a: the number and its unit ("kg", "lb", "kg/week", "lb/week") are passed apart; see weightFactLink.
  const delta=kg=>kg==null?'':signed(kgToUnit(kg,unit)),perWeek=t('logbook.weight.unitPerWeek',{unit}),perWeekSpoken=t('logbook.weight.unitPerWeekSpoken',{unit});
  const date=w=>calendarLabel(weightDate(w,data.settings.timezone),data.settings,now);
  const span=(from,to)=>from&&to?t('logbook.weight.span',{from:date(from),to:date(to)}):'';
  const result=(title,key,value,text,dates,reason='',valueUnit='',spokenUnit=valueUnit)=>`<div><dt>${th(title)}</dt><dd${value==null?' class="no-value"':''}>${value==null?th('logbook.weight.notEnough'):weightFactLink(key,text,t(title),valueUnit,spokenUnit,i18n)}</dd>${value!=null&&dates?`<p class="fine">${e(dates)}</p>`:value==null&&reason?`<p class="fine">${e(reason)}</p>`:''}</div>`;
  const startLabel=facts.start_date?fullDate(facts.start_date,locale):'';
  const allDates=startLabel&&facts.last?t('logbook.weight.span',{from:startLabel,to:fullDate(weightDate(facts.last,data.settings.timezone),locale)}):'';
  const setting=data.settings.weight_change_start;
  const coachStart=data.view_context?`<p class="fine">${th('logbook.weight.countFrom',{},{start:setting==='first_weigh_in'?t('settings.profile.fromFirstWeighIn'):setting?startLabel:t('settings.profile.fromFirstDose')})}</p>`:'';
  // 155a: Section 11's 7-day average and 28-day trend, with their coverage or (162a) the missing days.
  const {average,trend}=weightTrend(data.weights??[],now,data.settings.timezone);
  const coverage=w=>t('logbook.weight.coverage',{count:w.count,length:w.length}),needs=w=>facts.last?t('logbook.weight.needs',{minimum:w.minimum,length:w.length,count:w.count}):'';
  const cutoff=()=>calendarLabel(facts.cutoff,data.settings,now);
  // 165a: two columns read row by row: Since start | Percent since start,
  // Average per week | Trend (28 days), Over the last 4 weeks | 7-day average.
  const changeResults=[
    result('logbook.weight.sinceStart','weight-since-first',facts.sinceFirst,delta(facts.sinceFirst),allDates,'',unit),
    result('logbook.weight.percent','weight-percent',facts.percent,facts.percent==null?'':`${signed(facts.percent)}%`,allDates),
    result('logbook.weight.perWeek','weight-weekly',facts.perWeek,delta(facts.perWeek),allDates,'',perWeek,perWeekSpoken),
    result('logbook.weight.trend','weight-trend-28d',trend.kgPerWeek,delta(trend.kgPerWeek),coverage(trend),needs(trend),perWeek,perWeekSpoken),
    result('logbook.weight.fourWeeks','weight-four-weeks',facts.fourWeeks,delta(facts.fourWeeks),facts.fourWeeks!=null?span(facts.anchor,facts.last):'',facts.last?(facts.anchor?t('logbook.weight.needsAfter',{date:cutoff()}):t('logbook.weight.needsFrom',{date:cutoff()})):'',unit),
    result('logbook.weight.average','weight-average-7d',average.kg,average.kg==null?'':kgToUnit(average.kg,unit).toFixed(1),coverage(average),needs(average),unit),
  ].join('');
  const goal=facts.goal==null?'':`<div class="weight-goal"><dt>${th('logbook.weight.goal')}</dt><dd>${weightFactLink('weight-goal',kgToUnit(facts.goal,unit).toFixed(1),t('logbook.weight.goalWeight'),unit,unit,i18n)}</dd><p class="fine">${facts.toGoal==null?th('logbook.weight.notEnough'):weightFactLink('weight-goal',facts.toGoal===0?t('logbook.weight.goalReached'):t('logbook.weight.toGo',{amount:amountWithUnit(kgToUnit(facts.toGoal,unit).toFixed(1),unit)}),t('logbook.weight.goalDifference'),'','',i18n)}</p></div>`;
  const bmiResults=data.settings.height_cm==null?(data.view_context?`<p class="fine weight-bmi">${th('logbook.weight.noHeight')}</p>`:`<p class="fine weight-bmi"><a class="source-link" href="#settings">${th('logbook.weight.addHeight')}</a></p>`):`<dl class="weight-facts weight-bmi">${result('logbook.weight.bmi','weight-bmi',facts.currentBMI,facts.currentBMI?.toFixed(1),facts.last?date(facts.last):'')}${result('logbook.weight.startBmi','weight-bmi',facts.startBMI,facts.startBMI?.toFixed(1),startLabel)}${result('logbook.weight.bmiChange','weight-bmi',facts.bmiChange,facts.bmiChange==null?'':signed(facts.bmiChange),allDates)}${goal}</dl>`;
  const inspection=data.weights?.length?`<div class="weight-inspection"><div id="weight-readout" class="weight-readout" aria-live="polite" aria-atomic="true">${renderWeightReadout(data,crosshair)}</div></div>`:'';
  const chartAccess=data.weights?.length?` class="chart" tabindex="0" role="group" aria-label="${th('common.inspectChart')}" aria-describedby="weight-readout"`:'';
  const heading=section?'h2':'h1';
  // As a section, the host page (Wellness) groups logging near its top.
  // An empty section has no graph area: the History Weight list there says No weights logged.
  return garminWeight(data,section,`<header class="page-heading"><${heading}>${th('logbook.weight.title')}</${heading}>${section?'':`<button class="primary" data-log-new="weight">${th('logbook.weight.log')}</button>`}</header><section class="panel"><div class="weight-summary"><div class="weight-results"><h2>${th('logbook.weight.change')}</h2><dl class="weight-facts">${changeResults}${data.settings.height_cm==null?goal:''}</dl>${bmiResults}${coachStart}</div>${section&&!data.weights?.length?'':`<div class="weight-history">${facts.last?`<p class="weight-latest" aria-label="${th('logbook.weight.latest')}">${amountWithUnit(number(kgToUnit(facts.last.kg,unit),locale),unit)}</p>`:''}<div id="weight-chart"${chartAccess}>${renderWeightChart(data,{now,width:chartWidth,height:chartHeight,crosshair})}</div>${renderWeightKey(data)}</div>`}</div>${inspection}</section>${section?'':renderWeightEntries(data,{now})}`);
}
// In a coach's view the Edit button opens the entry's details (coach-view.js readOnlyMarkup).
const editWord=(data,own='common.edit')=>i18nOf(data).th(data.view_context?'common.viewDetails':own);
const rowActions=(kind,id,data)=>`<div class="row-actions"><button data-log-edit="${kind}" data-id="${e(id)}">${editWord(data)}</button><button data-log-delete="${kind}" data-id="${e(id)}">${i18nOf(data).th('common.delete')}</button></div>`;
// The weight rows with their empty text and disclosure; Entries (Weight page) and Wellness History share them.
// In a list under its own heading (Wellness History) the value is the row subject, like the other History rows.
export function weightEntryList(data,{now=Date.now(),id='weight-entries-more',subject=false}={}) {
  const i18n=i18nOf(data),{th}=i18n,locale=data.settings.locale,unit=data.settings.weight_unit??'kg',weights=weightEntries(data);
  const row=w=>{
    const details=w.notes?`<span class="notes">${e(keepMg(w.notes))}</span>`:'';
    const actions=w.daily_metric?`<div class="row-actions"><button data-log-edit="weight" data-id="${e(w.id)}">${editWord(data,'logbook.weight.manualCorrection')}</button><button data-metric-delete="${e(w.id)}">${th('common.delete')}</button></div>`:rowActions('weight',w.id,data);
    return `<article class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading">${subject?`<p class="entry-subject">${entryUnits(amountWithUnit(number(kgToUnit(w.kg,unit),locale),unit))}</p>`:`<h3 class="log-value">${entryUnits(amountWithUnit(number(kgToUnit(w.kg,unit),locale),unit))}</h3>`}<p class="entry-date">${w.date_only?e(calendarLabel(w.entry_date,data.settings,now)):entryStamp(w,data.settings,'weight',i18n.t)}</p></div>${details?`<p class="entry-details muted">${details}</p>`:''}</div>${actions}</article>`;
  };
  const more=weights.length>3?listRemainder(id,weights.length,weights.slice(3).map(row).join(''),{i18n}):'';
  return `<div class="entry-list-container"><div class="entry-list">${weights.slice(0,3).map(row).join('')||`<p>${th('logbook.weight.none')}</p>`}${more}</div></div>`;
}
export function renderWeightEntries(data,{now=Date.now()}={}) {
  return `<section class="panel weight-entries"><h2>${i18nOf(data).th('logbook.weight.entries')}</h2>${weightEntryList(data,{now})}</section>`;
}
// Garmin weights: one line under the Weight page title covers the values, the
// change facts, BMI and the chart. As a Wellness section, Wellness carries it.
function garminWeight(data,section,html){
  // 179: Intervals.icu weights add their line under Garmin's.
  const lines=titleLines(data,valueSources(data,data.weights??[]));
  if(section||!lines)return html;
  return html.replace(/<header class="page-heading">(<h1>[^<]*<\/h1>)/,(_,title)=>`<header class="page-heading"><div class="heading-title">${title}${lines}</div>`);
}
export function renderOwnEffectRow(t,{renaming=false,data={},i18n=i18nOf(data)}={}) {
  const {th}=i18n,error='<p class="form-error" role="alert"></p>',stamp=attribution(data,'effect',t.id),archived=t.active?'':`<span class="pill">${th('common.archived')}</span>`;
  if(data.view_context)return `<article class="jab-row own-effect-row" data-compact-entry data-effect-type="${e(t.id)}"><div class="entry-content"><div class="entry-heading"><h3>${e(t.name)}</h3>${archived}</div>${stamp}</div></article>`;
  if(renaming)return `<form class="jab-row own-effect-row" data-compact-entry data-form="effect-rename" data-id="${e(t.id)}" data-effect-type="${e(t.id)}"><div class="entry-content"><label>${th('medicines.effects.name')}<input name="name" required maxlength="80" value="${e(t.name)}"></label>${stamp}${error}</div><div class="row-actions"><button type="submit">${th('common.save')}</button><button type="button" data-effect-cancel="${e(t.id)}">${th('common.cancel')}</button></div></form>`;
  return `<article class="jab-row own-effect-row" data-compact-entry data-effect-type="${e(t.id)}"><div class="entry-content"><div class="entry-heading"><h3>${e(t.name)}</h3>${archived}</div>${stamp}${error}</div><div class="row-actions"><button type="button" data-effect-rename="${e(t.id)}">${th('medicines.effects.rename')}</button><button type="button" data-effect-status="${e(t.id)}">${t.active?th('medicines.effects.archive'):th('medicines.effects.restore')}</button></div></article>`;
}
export function renderEffects(data,{now=Date.now()}={}) {
  const entries=[...(data.side_effects??[])].sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)||a.id.localeCompare(b.id));
  const i18n=i18nOf(data),{th}=i18n;
  const row=s=>`<article class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><h3>${e(entryEffect(data,s,i18n))} <span class="pill">${e(severityLabel(s.severity,i18n))}</span></h3><p class="entry-date">${entryStamp(s,data.settings,'effect',i18n.t)}</p></div>${s.notes?`<p class="entry-details muted"><span class="notes">${e(keepMg(s.notes))}</span></p>`:''}</div>${rowActions('effect',s.id,data)}</article>`;
  return `<section class="panel jabs-effects"><div class="section-heading"><h2>${th('logbook.effects.title')}</h2>${data.view_context?'':`<button type="button" class="primary" data-log-new="effect">${th('logbook.effects.log')}</button>`}</div>${entries.slice(0,3).map(row).join('')||`<p>${th('logbook.effects.none')}</p>`}${entries.length>3?listRemainder('side-effects-more',entries.length,entries.slice(3).map(row).join(''),{i18n}):''}<p class="fine"><a href="#sources/side-effects">${th('logbook.effects.tips')}</a></p>${data.view_context?'':`<p class="fine"><a href="#settings/effects" data-manage-effects>${th('logbook.effects.manage')}</a></p>`}</section>`;
}
export function renderOwnEffects(data,{renamingEffect=null,effectsOpen=false,i18n=i18nOf(data)}={}) {
  const {th}=i18n,owner=!data.view_context,planning=data.view_context?.role==='planning';
  const own=(data.effect_types??[]).filter(t=>!t.builtin);
  return `<section class="panel own-effects"><details id="custom-effects"${effectsOpen?' open':''}><summary class="disclosure-toggle">${th('medicines.effects.title',{},{count:own.length})}</summary>${owner?`<p class="fine">${th('medicines.effects.note')}</p><form class="new-effect" data-form="effect-type"><label>${th('medicines.effects.addLabel')}<input name="name" required maxlength="80"></label><button>${th('medicines.effects.add')}</button></form>`:planning?`<button type="button" data-coach-taxonomy="effects">${th('medicines.effects.addCoach')}</button>`:''}<div class="entry-list-container"><div class="entry-list">${own.map(t=>renderOwnEffectRow(t,{data,renaming:t.id===renamingEffect,i18n})).join('')}</div></div></details></section>`;
}
const money=(value,locale)=>numberFormat({minimumFractionDigits:2, maximumFractionDigits:2},locale).format(value);
function dosePrice(v, basis, unit, {th}=english, locale) {
  const total = v.type === 'Pack' ? v.tablets_per_pack * v.mg_per_tablet : supplyTotal(v);
  if (!(Number(v.price) > 0 && basis > 0 && total > 0) || !v.currency) return '';
  const cost = Number(v.price) * basis / total;
  return Number.isFinite(cost) ? `<p class="fine">${th('logbook.supplies.price',{},{price:money(cost,locale),currency:v.currency,dose:mg(basis,unit)})}</p>` : '';
}
// dose-pens-1: a CagriSema or Glemway supply's strength as on the pen, "2.4 mg/2.4 mg", never a sum.
const penStrength=(data,v,locale)=>doseText(v.mg_per_pen,doseComponents(data,medicationOf(v)),'mg',locale);
export function renderVials(data,{now=Date.now()}={}) {
  const i18n=i18nOf(data),{th,tn}=i18n,locale=data.settings.locale,edit=editWord(data);
  const firstUsed=f=>f.firstUsed?th('logbook.supplies.firstUsed',{},{date:calendarLabel(f.firstUsed,data.settings,now),days:tn('counts.day',f.daysUsed)}):th('logbook.supplies.notUsed');
  const status=v=>th(v.active?'logbook.supplies.markEmpty':'logbook.supplies.reopen');
  const list=data.vials??[],item=v=>{
    if(v.type==='Other'){
      const f=otherSupplyFacts(v,data,now);
      return `<article class="vial-row"><h2>${e(keepMg(v.name))}</h2><p class="muted">${e(supplyLabel('Other',i18n))}</p><p>${th('logbook.supplies.total',{},{amount:tn('counts.piece',v.pieces)})}</p>${v.active?`<p class="vial-remaining">${th('logbook.supplies.leftEstimate',{},{amount:tn('counts.piece',f.piecesLeft)})}</p>`:''}<p>${firstUsed(f)}</p><div class="button-row"><button data-log-edit="vial" data-id="${e(v.id)}">${edit}</button><button data-vial-status="${e(v.id)}">${status(v)}</button></div></article>`;
    }
    // dose-pens-1: pens and their strength, pens left, the planned doses they cover and the owner's price per pen. No
    // amount in mg or mL, no priming line and no partial pen.
    if(v.pens!=null){
      const f=vialFacts(v,data,now),price=!data.view_context&&f.penPrice>0&&Number.isFinite(f.penPrice)&&v.currency?`<p class="fine">${th('logbook.supplies.pricePen',{},{price:money(f.penPrice,locale),currency:v.currency})}</p>`:'';
      const coverage=v.active?(f.until?`<p>${th('logbook.supplies.until',{},{date:formatDay(f.until,data.settings,now,true)})}</p>`:f.plannedCount?`<p>${th('logbook.supplies.noPenFits')}</p>`:''):'';
      return `<article class="vial-row"><h2>${e(keepMg(v.name||supplyLabel(v.type,i18n)))}</h2><p class="muted">${e(supplyLabel(v.type,i18n))} · ${e(keepMg(medName(data,medicationOf(v))))}</p><p>${th('logbook.supplies.pens',{},{pens:tn('counts.pen',number(v.pens,locale)),strength:penStrength(data,v,locale)})}</p>${v.active?`<p class="vial-remaining">${th('logbook.supplies.pensLeft',{},{pens:tn('counts.pen',number(f.pensLeft,locale))})}</p>`:''}${f.used?'':`<p class="fine">${th('logbook.supplies.noLinked')}</p>`}${price}${coverage}<p>${firstUsed(f)}</p><div class="button-row"><button data-log-edit="vial" data-id="${e(v.id)}">${edit}</button><button data-link-jabs="${e(v.id)}">${th('logbook.supplies.link')}</button><button data-vial-status="${e(v.id)}">${status(v)}</button></div></article>`;
    }
    const f=vialFacts(v,data,now),unit=medicationUnit(data,v);
    const amounts=v.type==='Pack'?`<p>${th('logbook.supplies.perPack',{},{tablets:tn('counts.tablet',number(v.tablets_per_pack,locale)),amount:mg(number(v.mg_per_tablet,locale))})}</p>`:`<p>${th('logbook.supplies.fluid',{},{strength:mg(strengthText(f.strength,unit,locale),unit),total:mg(number(supplyTotal(v),locale),unit),ml:number(v.total_ml,locale)})}</p>`;
    const remaining=v.active?(v.type==='Pack'?`<p class="vial-remaining">${th('logbook.supplies.leftEstimate',{},{amount:tn('counts.tablet',number(f.tablets,locale))})}</p>`:`<p class="vial-remaining">${th('logbook.supplies.leftFluid',{},{amount:mg(number(f.mg,locale),unit),ml:f.ml.toFixed(2)})}</p>`):'';
    const doses=f.lastDose?(v.active?`<p>${th(data.view_context?'logbook.supplies.dosesLeftThe':'logbook.supplies.dosesLeftYour',{},{doses:tn('counts.dose',f.dosesLeft),amount:mg(number(f.lastDose,locale),unit)})}</p>`:''):`<p class="fine">${th('logbook.supplies.noLinked')}</p>`;
    const coverage=v.active?(f.until?`<p>${th('logbook.supplies.until',{},{date:formatDay(f.until,data.settings,now,true)})}</p>`:f.plannedCount?`<p>${th('logbook.supplies.noneFit')}</p>`:''):'';
    return `<article class="vial-row"><h2>${e(keepMg(v.name||supplyLabel(v.type,i18n)))}</h2><p class="muted">${e(supplyLabel(v.type,i18n))} · ${e(keepMg(medName(data,medicationOf(v))))}</p>${amounts}${remaining}${v.type==='Pen'?`<p class="fine">${th('logbook.supplies.priming')}</p>`:''}${doses}${data.view_context?'':dosePrice(v,f.priceBasis,unit,i18n,locale)}${coverage}<p>${firstUsed(f)}</p><div class="button-row"><button data-log-edit="vial" data-id="${e(v.id)}">${edit}</button><button data-link-jabs="${e(v.id)}">${th('logbook.supplies.link')}</button><button data-vial-status="${e(v.id)}">${status(v)}</button></div></article>`;
  };
  return `<header class="page-heading"><h1>${th('logbook.supplies.title')}</h1><button class="primary" data-log-new="vial">${th('logbook.supplies.add')}</button></header><section class="panel">${list.filter(v=>v.active).map(item).join('')||`<p>${th('logbook.supplies.noActive')}</p>`}</section><details class="empty-vials"><summary class="disclosure-toggle">${th('logbook.supplies.empty',{},{count:list.filter(v=>!v.active).length})}</summary>${list.filter(v=>!v.active).map(item).join('')||`<p>${th('logbook.supplies.noEmpty')}</p>`}</details>`;
}
export function fromOptions(data,medication,original=null,now=Date.now()) {
  const {th}=i18nOf(data),chosen=original?original.vial_id:preferredVial(data,medication,now),type=v=>supplyLabel(v.type,i18nOf(data));
  return `<option value="">${th('logbook.supplies.none')}</option>${compatibleSupplies(data,medication,original).map(v=>`<option value="${e(v.id)}"${selected(v.id,chosen)}>${e(keepMg(v.name||type(v)))} · ${e(type(v))}${v.active?'':` · ${th('logbook.supplies.emptyMark')}`}</option>`).join('')}`;
}
export function linkableJabs(data,supply,{now=Date.now()}={}) {
  const medication=medicationOf(supply);
  if(!supply.active)return [];
  if(!compatibleSupplies(data,medication).some(v=>v.id===supply.id))return [];
  // A CagriSema-logged dose may use a Glemway-logged pen, and the reverse (composition.js sameProduct).
  return data.jabs.filter(j=>j.vial_id==null&&sameProduct(data,medicationOf(j),medication)&&Date.parse(j.occurred_at)<=now)
    .sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)||a.id.localeCompare(b.id));
}
export function supplyLinkTotal(supply,data,ids,{now=Date.now()}={}) {
  // dose-pens-1: a pen supply counts the selected doses against its pens left. One of another strength, or more doses
  // than pens left, is refused when saved (link-jabs.js); the dialog says so first.
  if(supply.pens!=null){
    const {th,tn}=i18nOf(data),locale=data.settings.locale,facts=vialFacts(supply,data,now),chosen=linkableJabs(data,supply,{now}).filter(j=>ids.includes(j.id));
    return `<p>${th('logbook.link.pens',{},{doses:tn('counts.dose',number(chosen.length,locale)),pens:tn('counts.pen',number(facts.pensLeft,locale))})}</p>${chosen.length>facts.pensLeft?`<p class="notice">${th('logbook.link.overPens')}</p>`:''}${chosen.some(j=>j.dose!==supply.mg_per_pen)?`<p class="notice">${th('logbook.link.otherStrength',{},{strength:penStrength(data,supply,locale)})}</p>`:''}`;
  }
  const selected=linkableJabs(data,supply,{now}).filter(j=>ids.includes(j.id)).reduce((sum,j)=>sum+j.dose,0);
  const facts=vialFacts(supply,data,now),used=facts.used;
  const {th}=i18nOf(data),locale=data.settings.locale,amount=value=>mg(number(value,locale),unit);
  const over=selected>facts.mg+1e-10,unit=medicationUnit(data,supply);
  return `<p>${th('logbook.link.selected',{},{amount:amount(selected),total:amount(supplyTotal(supply))})}</p><p class="fine">${th('logbook.link.linked',{},{amount:amount(used),remaining:amount(facts.mg)})}</p>${over?`<p class="notice">${th('logbook.link.over')}</p>`:''}`;
}
export function renderSupplyLinkDialog(data,supply,{now=Date.now(),selectedIds=[],staticOpen=false}={}) {
  const i18n=i18nOf(data),{th}=i18n,jabs=linkableJabs(data,supply,{now});
  const reason=th(!supply.active?'logbook.link.reopen':!compatibleSupplies(data,medicationOf(supply)).some(v=>v.id===supply.id)?'logbook.link.wrongType':'logbook.link.noDoses');
  return `<dialog id="supply-link-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="supply-link-title"><form><div class="dialog-heading"><h2 id="supply-link-title">${th('logbook.supplies.link')}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div><p>${e(keepMg(supply.name||supplyLabel(supply.type,i18n)))} · ${e(keepMg(medName(data,medicationOf(supply))))}</p>${jabs.length?`<fieldset><legend>${th('logbook.link.choose')}</legend>${jabs.map(j=>`<label class="supply-jab-choice"><input type="checkbox" name="jab_ids" value="${e(j.id)}"${selectedIds.includes(j.id)?' checked':''}><span>${e(logStamp(Date.parse(j.occurred_at),entrySettings(j,data.settings),now))} ${e(shortZone(Date.parse(j.occurred_at),entrySettings(j,data.settings).timezone))}<span>${pairedDose(data,j,mg(number(j.dose,data.settings.locale),medicationUnit(data,j)))}</span>${jabRoute(data,j)==='By mouth'?`<span class="fine">${e(routeLabel('By mouth',i18n))}</span>`:`<span class="fine">${e(siteName(data.sites.find(s=>s.id===j.site_id),i18n)??'')}</span>`}</span></label>`).join('')}</fieldset>`:`<p>${reason}</p>`}<div data-link-total aria-live="polite">${supplyLinkTotal(supply,data,selectedIds,{now})}</div><p class="fine">${th('logbook.link.limit')}</p><p role="alert"></p><div class="button-row"><button type="button" data-action="close">${th('common.cancel')}</button><button type="submit" class="primary"${selectedIds.length&&jabs.length?'':' disabled'}>${th('logbook.link.submit')}</button></div></form></dialog>`;
}
export function formVialUnits(data,dose,id,original) {
  const i18n=i18nOf(data),word=unitWord(i18n);
  if (dose==='' && original && original.vial_id===id) {
    const saved=vialUnits(data,original.dose,[id],word);
    return saved ? i18n.t('logbook.form.logged',{amount:mg(original.dose,medicationUnit(data,original)),units:saved}) : '';
  }
  return vialUnits(data,dose,[id],word);
}
export function penField(data,medication,original=null,planned=false,now=Date.now(),dose='') {
  const {th}=i18nOf(data),choices=compatibleSupplies(data,medication,original),available=choices.length;
  const units=!planned && choices.some(v=>v.type==='Vial') ? formVialUnits(data,dose,original?original.vial_id:preferredVial(data,medication,now),original) : '';
  const readout=choices.some(v=>v.type==='Vial') ? `<p class="fine" data-vial-units title="${th('logbook.form.syringe')}" aria-live="polite"${units?'':' hidden'}>${e(units)}</p>` : '';
  return `<div data-actual-only${planned?' hidden':''}>${available?`<label>${th('logbook.supplies.title')} <span class="muted">${th('logbook.form.optional')}</span><select name="vial_id"${planned?' disabled':''}>${fromOptions(data,medication,original,now)}</select></label>${readout}<p class="fine"><a href="#supplies" data-manage-supplies>${th('logbook.form.manageSupplies')}</a></p>`:`<p class="fine">${th('logbook.form.addSupply',{link:html=>`<a href="#supplies" data-add-pen>${html}</a>`})}</p>`}</div>`;
}
export function usedSupplyField(data,medication,original=null,planned=false,now=Date.now()) {
  const {th}=i18nOf(data),choices=otherSupplyChoices(data,original);
  if(!choices.length)return '';
  const checked=original?usedSupplyIds(data,original.id):preferredOtherSupplies(data,medication,now);
  return `<fieldset id="used-supplies" data-actual-only${planned?' hidden disabled':''}><legend>${th('logbook.form.used')}</legend>${choices.map(v=>`<label class="supply-jab-choice"><input type="checkbox" name="used_supply_ids" value="${e(v.id)}"${checked.includes(v.id)?' checked':''}><span>${e(keepMg(v.name))}${v.active?` ${th('logbook.form.piecesLeft',{},{count:otherSupplyFacts(v,data,now).piecesLeft})}`:` · ${th('logbook.supplies.emptyMark')}`}</span></label>`).join('')}</fieldset>`;
}
const notes=(value,{th}=english)=>`<label>${th('logbook.form.note')} <span class="muted">${th('logbook.form.noteHint')}</span><textarea name="notes" maxlength="500" rows="3">${e(value??'')}</textarea></label>`;
export function effectPicker(data,item=null,{addOpen=false}={}) {
  const effects=(data.effect_types??[]).filter(t=>t.active||t.id===item?.effect_id);
  const ordered=[...QUICK_EFFECT_IDS.map(id=>effects.find(t=>t.id===id)).filter(Boolean),...effects.filter(t=>!QUICK_EFFECT_IDS.includes(t.id))],quick=ordered.slice(0,6),more=ordered.slice(6);
  const i18n=i18nOf(data),{th}=i18n;
  const option=t=>`<label><input type="radio" name="effect_id" value="${e(t.id)}" required${t.id===item?.effect_id?' checked':''}>${e(effectName(t,i18n))}${t.active?'':` · ${th('common.archived')}`}</label>`;
  return `<fieldset class="effect-picker"><legend>${th('logbook.form.effect')}</legend><div class="quick-effects">${quick.map(option).join('')}</div>${more.length?listRemainder('effect-options-more',effects.length,'<div class="quick-effects">'+more.map(option).join('')+'</div>',{expanded:more.some(t=>t.id===item?.effect_id),i18n}):''}<button type="button" class="text-action" data-effect-add-toggle aria-expanded="${addOpen}" aria-controls="effect-add">${th('logbook.form.notListed')}</button><div id="effect-add" data-effect-add${addOpen?'':' hidden'}><div class="effect-add-fields"><label>${th('logbook.form.newEffect')}<input name="new_effect_name" maxlength="80" aria-required="true" aria-describedby="effect-add-error"${addOpen?'':' disabled'}></label><button type="button" data-effect-add-save>${th('logbook.form.add')}</button></div><p id="effect-add-error" data-effect-add-error class="form-error" role="alert"></p></div>${data.view_context?'':`<p class="fine"><a href="#settings/effects" data-manage-effects>${th('logbook.effects.manage')}</a></p>`}</fieldset>`;
}
export function renderFeelings(data,{now=Date.now(),date=localDate(now,data.settings.timezone),history=false,overview=false}={}) {
  return renderCheckIns(data,{now,history,overview});
}
function dateFields(data,item,now,optional=false) {
  const settings=entrySettings(item,data.settings),at=item&&Number.isFinite(Date.parse(item.occurred_at))?Date.parse(item.occurred_at):now,input=nativeInput(at,settings.timezone);
  return timeFields({zone:settings.timezone,date:item?.date_only?item.entry_date:input.date,time:item&&!item.date_only?input.time:'',optional,now:at,timeFormat:settings.time_format,hintId:'log-time-example',say:i18nOf(data).t});
}
export function renderEntryZoneForm(kind,data,item,now=Date.now()) {
  const {th}=i18nOf(data);
  return `<dialog id="entry-zone-dialog" aria-labelledby="entry-zone-title"><form><div class="dialog-heading"><h2 id="entry-zone-title">${th('logbook.zone.title')}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div><p class="fine">${th('logbook.zone.note')}</p>${dateFields(data,item,now,kind==='weight')}<p role="alert"></p><button class="primary" type="submit">${th('common.save')}</button></form></dialog>`;
}
export function renderLogForm(kind,data,{item=null,now=Date.now(),quick=false,staticOpen=false,supplyType=null,effectAddOpen=false,effectId=null,locale}={}) {
  if(kind==='checkin')return renderCheckInForm(data,{item,now,staticOpen});
  const i18n=i18nOf(data),{t,th}=i18n,unit=data.settings.weight_unit??'kg',mark=decimalMark(locale);let fields='',title='',lines=detailSource(data,item);
  // The unit of a typed weight is in its label; data-unit says it where a language writes it otherwise.
  const weightLabel=`<label${unitAttribute(unit,t('logbook.form.weight',{unit}))}>${th('logbook.form.weight',{},{unit})}`;
  if(kind==='weight') {
    title=th(item?.daily_metric?'logbook.weight.manualCorrection':item?'logbook.form.editWeight':'logbook.weight.log');fields=(item?.daily_metric?`<p>${th('logbook.form.manualNote')}</p>`:'')+dateFields(data,item,now,true)+`${weightLabel}<input name="weight" type="text" inputmode="decimal" required value="${item?decimalText(kgToUnit(item.kg,unit),mark):''}"></label>`+notes(item?.notes,i18n);
    // The example weight can be a Garmin (Intervals.icu) value: the dialog then carries the one line (116c, 179).
    if(quick&&!item){const last=weightFacts(data.weights??[],now,data.settings.timezone).last;lines=titleLines(data,valueSources(data,[last]));fields=`${weightLabel}<input name="weight" type="text" inputmode="decimal" required value="" placeholder="${th('logbook.form.example',{},{weight:last?kgToUnit(last.kg,unit).toFixed(1):unit==='kg'?'84.9':'187.2'})}"></label>${dateFields(data,null,now)}`;}
  }
  if(kind==='effect') {
    title=th(item?'logbook.form.editEffect':'logbook.effects.log');fields=dateFields(data,item,now)+`${effectPicker(data,effectId?{effect_id:effectId}:item,{addOpen:effectAddOpen})}<label>${th('logbook.form.severity')}<select name="severity" required><option value="">${th('logbook.form.chooseSeverity')}</option>${SEVERITIES.map((_,i)=>`<option value="${i+1}"${selected(i+1,item?.severity)}>${e(severityLabel(i+1,i18n))}</option>`).join('')}</select></label>`+notes(item?.notes,i18n);
  }
  if(kind==='vial') {
    // dose-pens-1: CagriSema and Glemway come as pens: the type offers Pen (or Other), and the amounts are pens and a strength per pen.
    const parts=doseComponents(data,item?medicationOf(item):latestMedication(data,now)),pens=parts.length>1;
    const type=item?.type??supplyType??(pens?'Pen':null),other=type==='Other',unit=medicationUnit(data,item??latestMedication(data,now));
    title=th(item?'logbook.form.editSupply':'logbook.form.addSupplyTitle');fields=`<label>${th('logbook.form.type')}<select name="type" required><option value="">${th('logbook.form.chooseType')}</option>${['Vial','Pen','Pack','Other'].filter(t=>t!=='Pack'||unit!=='IU').filter(t=>!pens||['Pen','Other'].includes(t)).map(t=>codeOption(t,supplyLabel(t,i18n),t===type)).join('')}</select></label><label><span id="supply-name-label">${th(other?'logbook.form.name':'logbook.form.nameOptional')}</span><input name="name" maxlength="80"${other?' required':''} value="${e(item?.name??'')}"></label><div id="supply-medicine"${other?' hidden':''}>${medicationSelect(data.choices,item?medicationOf(item):latestMedication(data,now),i18n).replace('<select ',`<select ${other?'disabled ':''}`)}</div><div id="supply-amounts">${supplyFields(type,item,unit,mark,i18n,parts)}${supplyPriceFields(data,type,item,mark)}</div><label>${th('logbook.form.firstUsed')}<input name="first_used_override" type="date" value="${e(item?.first_used_override??'')}"></label><p class="fine">${th('logbook.form.firstUsedHint')}</p>`;
  }
  if(kind==='vial'&&!item)fields+=`<label>${th('logbook.form.howMany')}<input name="how_many" type="number" inputmode="numeric" min="1" max="50" step="1" required value="1"></label><p class="fine">${th('logbook.form.howManyHint')}</p>`;
  return `<dialog id="log-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="log-title"><form><div class="dialog-heading"><h2 id="log-title">${title}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div>${lines}${fields}<p role="alert" class="form-error"></p><button class="primary full" type="submit">${th('common.save')}</button></form></dialog>`;
}
// decimal-fields-1 (467a): a saved supply fills with the device's decimal mark. Without a
// mark (the form's own draft, after a change of type or medicine) the fields keep the text
// as typed. The price is stored as exact two-place text, so its digits are kept as text.
const amountText=(value,mark)=>typeof value==='string'?value:decimalText(value,mark);
export function supplyPriceFields(data,type,item,mark='.') {
  if (data.view_context || !['Vial','Pen','Pack'].includes(type)) return '';
  const recent = (data.vials ?? []).filter(v=>v.price && v.currency).sort((a,b)=>b.price_order-a.price_order)[0];
  const currency = item?.currency ?? recent?.currency ?? '';
  const {th} = i18nOf(data);
  return `<div class="form-grid supply-price"><label>${th('logbook.form.price')} <span class="muted">${th('logbook.form.optional')}</span><input name="price" type="text" inputmode="decimal" value="${e(String(item?.price??'').replace('.',mark))}"></label><label>${th('logbook.form.currency')}<input name="currency" type="text" value="${e(currency)}"></label></div>`;
}
// The strength line, also redrawn as the totals are typed (logs-controller.js).
export const strengthLine=(amount,fluid,unit,{t,locale}=english)=>{const strength=amount/fluid;return amount>0&&fluid>0&&Number.isFinite(strength)?t('logbook.form.strength',{strength:mg(strengthText(strength,unit,locale),unit)}):t('logbook.form.enterTotals');};
// dose-pens-1: the strength line of a CagriSema or Glemway supply, as on the pen ("2.4 mg/2.4 mg"), also redrawn as typed.
export const penLine=(perPen,parts,{t,locale}=english)=>perPen>0&&Number.isFinite(perPen)?t('logbook.form.penStrength',{strength:doseText(perPen,parts,'mg',locale)}):t('logbook.form.enterPenStrength');
// `parts` are the chosen medicine's components (composition.js doseComponents): two or more ask for pens and a strength
// per pen (mg of each), with no total or fluid field.
export function supplyFields(type,item=null,unit='mg',mark='.',i18n=english,parts=[]) {
  const {t,th}=i18n;
  if(type==='Other')return `<label>${th('logbook.form.pieces')}<input name="pieces" type="number" inputmode="numeric" min="0" max="100000" step="1" required value="${e(item?.pieces??'')}"></label>`;
  if(parts.length>1)return `<label>${th('logbook.form.pens')}<input name="pens" type="number" inputmode="numeric" min="1" max="100" step="1" required value="${e(item?.pens??'')}"></label><label${unitAttribute('mg',t('logbook.form.mgPerPen'))}>${th('logbook.form.mgPerPen')}<input name="mg_per_pen" type="text" inputmode="decimal" required value="${e(amountText(item?.mg_per_pen??'',mark))}"></label><p id="pen-readout" aria-live="polite">${e(penLine(parseDecimal(item?.mg_per_pen),parts,i18n))}</p><p class="fine">${th('logbook.form.penNote')}</p>`;
  if(type==='Pack')return `<p class="fine">${th('logbook.form.packKind')}</p><label>${th('logbook.form.tabletsPerPack')}<input name="tablets_per_pack" type="text" inputmode="decimal" required value="${e(item?.tablets_per_pack??'')}"></label><label>${th('logbook.form.mgPerTablet')}<input name="mg_per_tablet" type="text" inputmode="decimal" required value="${e(amountText(item?.mg_per_tablet,mark))}"></label><p class="fine">${th('logbook.form.packNote')}</p>`;
  const total=parseDecimal(supplyTotal(item)),fluid=parseDecimal(item?.total_ml),key=unit==='IU'?'logbook.form.totalIU':'logbook.form.totalMg';
  return `<label${unitAttribute(unit==='IU'?'IU':'mg',t(key))}>${th(key)}<input name="${unit==='IU'?'total_iu':'total_mg'}" type="text" inputmode="decimal" required value="${e(amountText(supplyTotal(item),mark))}"></label><label${unitAttribute('mL',t('logbook.form.totalMl'))}>${th('logbook.form.totalMl')}<input name="total_ml" type="text" inputmode="decimal" required value="${e(amountText(item?.total_ml,mark))}"></label><p id="strength-readout" aria-live="polite">${e(strengthLine(total,fluid,unit,i18n))}</p>`;
}
const LOG_MENU=[['weight','overview.logMenu.weight'],['effect','overview.logMenu.effect'],['vial','overview.logMenu.supply']];
export function renderOverviewLogMenu(open=false,{th}=english) {
  return `<div class="overview-log"><button type="button" id="overview-log-toggle" aria-haspopup="menu" aria-expanded="${open}" aria-controls="overview-log-menu">${th('overview.logMenu.open')} ▾</button><div id="overview-log-menu" role="menu" aria-labelledby="overview-log-toggle"${open?'':' hidden'}>${LOG_MENU.map(([kind,key])=>`<button type="button" role="menuitem" tabindex="-1" data-log-new="${kind}">${th(key)}</button>`).join('')}</div></div>`;
}
