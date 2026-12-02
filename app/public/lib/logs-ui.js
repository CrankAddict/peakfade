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
import { medicationSelect } from './medication-ui.js';
import { matchesLogFilter } from './logs.js';
import { renderCheckIns, renderCheckInForm, checkInText, checkInStamp } from './check-ins-ui.js';
import { english } from './i18n/translator.js';
import { i18nOf, codeOption, effectName, entryEffect, occurrenceLabel, routeLabel, severityLabel, siteName, sourceLabel, supplyLabel, unitAttribute } from './i18n/labels.js';
// 140a: your own entry counts for its day; the imported value is kept.
export const MANUAL_CORRECTION_TEXT='Your own entry counts for this day. The imported value is kept.';
const selected=(a,b)=>a===b?' selected':'';
const number=v=>numberFormat({maximumFractionDigits:3}).format(Number(v.toFixed(3)));
// The words vialUnits shows; the search folds the space before them (logs.js searchText).
const unitWord=i18n=>count=>i18n.tn('counts.unit',count);
const unitWords=i18n=>[1,2].map(unitWord(i18n));
const signed=v=>`${v>0?'+':''}${Number(v.toFixed(1))===0?'0.0':v.toFixed(1)}`;
export const formatWeightChange=(kg,unit)=>kg==null?'':amountWithUnit(signed(kgToUnit(kg,unit)),unit);
export function weightRecency(weight,zone,now=Date.now(),{t,tn}=english) {
  const days=dateDistance(weightDate(weight,zone),localDate(now,zone));
  return days===0?t('common.today'):days===1?t('common.yesterday'):tn('common.daysAgo',days);
}
const fullDate=dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
function weightStartFields(setting,{th}){
  const chosen=Boolean(setting&&setting!=='first_weigh_in');
  const rule=chosen?'chosen_date':setting??'first_dose';
  return `<label>${th('settings.profile.fromLabel')}<select name="weight_start_rule"><option value="first_dose"${selected(rule,'first_dose')}>${th('settings.profile.fromFirstDose')}</option><option value="first_weigh_in"${selected(rule,'first_weigh_in')}>${th('settings.profile.fromFirstWeighIn')}</option><option value="chosen_date"${selected(rule,'chosen_date')}>${th('settings.profile.fromDate')}</option></select></label><label data-weight-start-date${chosen?'':' hidden'}>${th('settings.profile.startDate')}<input name="weight_start_date" type="date" min="1900-01-01" max="2199-12-31" value="${chosen?e(setting):''}"${chosen?' required':' disabled'}></label>`;
}
const medName=(data,id)=>data.choices.find(m=>m.id===id)?.name??id;
export const calendarLabel=(date,settings={timezone:'UTC'},now=Date.now())=>dateFormat({day:'numeric',month:'short',...(date.slice(0,4)!==localDate(now,settings.timezone).slice(0,4)?{year:'numeric'}:{}),timeZone:'UTC'},settings.locale).format(new Date(date));
export const logStamp=(at,settings,now)=>`${formatDay(at,settings,now)}, ${formatClock(at,settings)}`;
export const strengthText=(value,unit='mg')=>numberFormat({maximumFractionDigits:2,useGrouping:unit!=='IU'}).format(Number(value.toFixed(2)));
// Shared per-type marks in fixed order. Shapes remain distinct without colour.
export const LOG_MARKS = Object.freeze([
  {kind:'jab',label:'Doses',count:'counts.loggedDose',shape:'<circle cx="4" cy="4" r="3"/>'},
  {kind:'weight',label:'Weight',count:'counts.weightEntry',shape:'<path d="M4 0L8 8H0Z"/>'},
  {kind:'effect',label:'Side effects',count:'counts.sideEffect',shape:'<path d="M3 0H5V3H8V5H5V8H3V5H0V3H3Z"/>'},
  {kind:'checkin',label:'Check-ins',count:'counts.checkIn',shape:'<path d="M4 0L8 4L4 8L0 4Z"/>'},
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
export const calendarLogKey=()=>`<p class="calendar-log-key" aria-label="Entry types">${LOG_MARKS.map(mark=>`<span>${logMark(mark)} ${mark.label}</span>`).join('')}</p>`;
// Shared month shell; each page keeps its separate navigation and day actions.
const MONTH_SHORT=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export function monthLabel(month){return dateFormat({month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${month}-01`));}
// Quick month and year choice. The title button opens it in place of the day grid.
export function renderMonthPicker(shown,year,today,kind='month',{min='1900-01',max='2199-12'}={}){
  const f=` data-picker-for="${e(kind)}"`;
  const y=Math.min(2199,Math.max(1900,Math.trunc(year)));
  return `<div class="month-picker"${f} role="group" aria-label="Choose month and year"><div class="picker-year"><button type="button" data-picker-year="${y-1}"${f} aria-label="Previous year"${y<=Number(min.slice(0,4))?' disabled':''}>←</button><button type="button" class="picker-year-toggle" data-picker-years="${y}" data-picker-from="${y}"${f} aria-label="${y}, choose year">${y}<span class="month-title-caret" aria-hidden="true">▾</span></button><button type="button" data-picker-year="${y+1}"${f} aria-label="Next year"${y>=Number(max.slice(0,4))?' disabled':''}>→</button></div><div class="picker-months">${MONTH_SHORT.map((m,i)=>{const v=`${y}-${String(i+1).padStart(2,'0')}`;return `<button type="button" data-picker-month="${v}"${f} aria-label="${e(monthLabel(v))}"${v<min||v>max?' disabled':''}${v===shown?' aria-current="true"':''}${v===today?' class="picker-today"':''}>${m}</button>`;}).join('')}</div>${today?`<button type="button" class="text-action" data-picker-month="${e(today)}"${f}>This month</button>`:''}</div>`;
}
// Twelve years at a time, in fixed blocks from 1900 (2020-2031 holds 2026); 25 blocks cover 1900-2199.
export function renderYearPicker(shownYear,start,today,kind='month',{min='1900-01',max='2199-12'}={}){
  const f=` data-picker-for="${e(kind)}"`;
  const n=Math.min(2199,Math.max(1900,Math.trunc(Number(start)||1900))),s=n-(n-1900)%12;
  const thisYear=Number(String(today??'').slice(0,4));
  const years=Array.from({length:12},(_,i)=>s+i).map(y=>`<button type="button" data-picker-year="${y}"${f}${y<Number(min.slice(0,4))||y>Number(max.slice(0,4))?' disabled':''}${y===shownYear?' aria-current="true"':''}${y===thisYear?' class="picker-today"':''}>${y}</button>`).join('');
  return `<div class="month-picker"${f} role="group" aria-label="Choose year"><div class="picker-year"><button type="button" data-picker-years="${s-12}"${f} aria-label="Earlier years"${s<=Number(min.slice(0,4))?' disabled':''}>←</button><strong>${s}–${s+11}</strong><button type="button" data-picker-years="${s+12}"${f} aria-label="Later years"${s+12>Number(max.slice(0,4))?' disabled':''}>→</button></div><div class="picker-months picker-years">${years}</div>${today?`<button type="button" class="text-action" data-picker-month="${e(today)}"${f}>This month</button>`:''}</div>`;
}
const todaySuffix=({t})=>`, ${t('values.today')}`;
export function renderMonthCalendar(month,day,{monthAttribute='month',dayAttribute='calendar-day',today='',selected=()=>false,i18n=english}={}) {
  const first=`${month}-01`,gridFirst=addDays(first,-((new Date(first).getUTCDay()+6)%7));
  return `<div class="month-heading"><button data-${monthAttribute}="-1" aria-label="Previous month">←</button><h2><button type="button" class="month-title" data-month-picker="${monthAttribute}" data-shown-month="${e(month)}" aria-expanded="false">${e(monthLabel(month))}<span class="visually-hidden">, choose month and year</span><span class="month-title-caret" aria-hidden="true">▾</span></button></h2><button data-${monthAttribute}="1" aria-label="Next month">→</button></div><div class="month-grid">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>`<span class="weekday">${d}</span>`).join('')}${Array.from({length:42},(_,i)=>{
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
export function logNavigation(tab) {
  return scrollRow(`<nav class="log-navigation" data-scroll-strip aria-label="Logbook">${[['doses','Doses'],['wellness','Wellness'],['supplies',e(SUPPLIES_NAME)],['recap','Recap'],['all-entries','All entries']].map(([id,name])=>`<a href="#${id}"${(tab==='weight'?'wellness':tab)===logTab(id)?' aria-current="page"':''}>${name}</a>`).join('')}</nav>`);
}
export function logFilters(filter) {
  // One labelled dropdown, so the filter no longer looks like a second Logbook menu.
  return `<label class="log-filter">Show in the list<select name="log_filter">${LOG_FILTERS.map(([value,label])=>`<option value="${value}"${value===filter?' selected':''}>${value==='all'?'Everything':label}</option>`).join('')}</select></label>`;
}
export function logDayLabel(day,settings,now) {
  const today=localDate(now,settings.timezone);
  if(day===today)return 'Today';
  if(day===addDays(today,-1))return 'Yesterday';
  return dateFormat({timeZone:'UTC',weekday:'short',day:'numeric',month:'short',...(day.slice(0,4)!==today.slice(0,4)?{year:'numeric'}:{})},settings.locale).format(new Date(day)).replace(',','');
}
export function loggedDoseAmount(data,jab,amount,withoutUnits) {
  const units=loggedVialUnits(data,jab,unitWord(i18nOf(data))),text=mg(amount,medicationUnit(data,jab));
  if(!units && withoutUnits)return withoutUnits(text);
  return `<span class="pill">${e(text+units)}</span>`;
}

// dose-options-1 (488): the site of an injected dose, in the rows of All entries (showSite).
const rowSite=(data,item)=>jabRoute(data,item)==='By mouth'?'':siteName(data.sites?.find(s=>s.id===item.site_id),i18nOf(data))??'';
// The imported source a searched row shows (Garmin, Intervals.icu, a connection); your own entries show none.
const rowSource=item=>{const source=entrySource(item);return source==='Manual'?'':source;};
// The text of a row in All entries while searching, never more than renderLogRow shows there:
// its title and value, the site, the notes and an imported source. Not the date or time, which
// the calendar finds. An amount is also matched without its thousands mark ("1250" for 1,250 IU).
export function logRowText(data,row) {
  const {kind,item}=row,i18n=i18nOf(data),unit=data.settings.weight_unit??'kg',words=[];
  if(kind==='jab')words.push(medName(data,medicationOf(item)),mg(number(item.dose),medicationUnit(data,item))+loggedVialUnits(data,item,unitWord(i18n)),mg(Number(item.dose.toFixed(3)),medicationUnit(data,item)),jabRoute(data,item)==='By mouth'?routeLabel('By mouth',i18n):rowSite(data,item));
  if(kind==='weight')words.push('Weight',amountWithUnit(number(kgToUnit(item.kg,unit)),unit));
  if(kind==='effect')words.push(entryEffect(data,item,i18n),severityLabel(item.severity,i18n,'values.severity.recorded'));
  if(kind==='checkin')words.push('Check-in',checkInText(item,i18n));
  if(kind==='vial')words.push('Started using',item.name||supplyLabel(item.type,i18n));
  return [...words,rowSource(item),item.notes].filter(Boolean).join(' · ');
}
export const searchRows=(data,search)=>{const matches=logMatcher(search,unitWords(i18nOf(data)));return matches&&(row=>matches(logRowText(data,row)));};
export function renderLogRow(data,row,{now=Date.now(),showSource=false,showSite=false}={}) {
  const {kind,item,id}=row,i18n=i18nOf(data),settings=entrySettings(item,data.settings),unit=data.settings.weight_unit??'kg';
  let label,value,action,valueHTML;
  if(kind==='jab'){
    label=medName(data,medicationOf(item));
    const amount=loggedDoseAmount(data,item,number(item.dose),entryUnits);
    valueHTML=` · ${amount}${jabRoute(data,item)==='By mouth'?' · '+entryUnits(routeLabel('By mouth',i18n)):''}`;
    action=`data-edit="${e(id)}"`;
  }
  if(kind==='weight'){label='Weight';value=` · ${amountWithUnit(number(kgToUnit(item.kg,unit)),unit)}`;action=`data-log-edit="weight" data-id="${e(id)}"`;}
  if(kind==='effect'){label=entryEffect(data,item,i18n);value=` · ${severityLabel(item.severity,i18n,'values.severity.recorded')}`;action=`data-log-edit="effect" data-id="${e(id)}"`;}
  if(kind==='checkin'){label='Check-in';value=` · ${checkInText(item,i18n)}`;action=`data-log-edit="checkin" data-id="${e(id)}"`;}
  if(kind==='vial'){label='Started using';value=` ${item.name||supplyLabel(item.type,i18n)}`;action=`data-log-edit="vial" data-id="${e(id)}"`;}
  if(kind==='occurrence'){label=medName(data,item.medication_id);value=` · ${mg(number(item.dose),medicationUnit(data,item))}`;action=`data-log-day="${e(row.day)}"`;}
  // Untimed entries show their date too, so every row has the same date line (Daniel 55003).
  const stamp=kind==='checkin'&&item.time_not_set?checkInStamp(item,data.settings,now):row.at==null?calendarLabel(row.day,data.settings,now):`${logStamp(row.at,settings,now)} ${shortZone(row.at,settings.timezone)}`;
  const state=kind==='occurrence'?occurrenceStatus(item,now):'';
  const status=kind==='occurrence'&&item.moved?`${state==='Moved'?'':`${occurrenceLabel(state,i18n)} · `}Moved from ${calendarLabel(item.original_date,data.settings,now)}`:occurrenceLabel(state,i18n);
  valueHTML??=kind==='vial'?e(value):value.startsWith(' · ')?` · ${entryUnits(value.slice(3))}`:entryUnits(value);
  const details=[showSite&&kind==='jab'?e(keepMg(rowSite(data,item))):'',item.notes?`<span class="notes">${e(keepMg(item.notes))}</span>`:''].filter(Boolean).join(' · ');
  return `<button type="button" class="log-entry" data-compact-entry data-log-kind="${kind}" ${action}><span class="entry-heading"><span class="log-entry-title"><strong>${e(keepMg(label))}</strong>${valueHTML}${showSource?' · '+e(sourceLabel(entrySource(item),item,i18n)):''}</span>${stamp?`<span class="entry-date fine">${e(stamp)}</span>`:''}${status?`<span class="entry-status fine log-state">${entryUnits(status)}</span>`:''}</span>${details?`<span class="entry-details muted">${details}</span>`:''}</button>`;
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
export const logSearchCount=(search,total,{tn}=english)=>!logMatcher(search)?'':total?tn('counts.matchingEntry',total):'No matching entries.';
export function logSearchField(search='',total=0,i18n=english) {
  return `<div class="log-search"><label for="log-search">Search entries</label><span class="log-search-field"><input id="log-search" name="log_search" type="search" value="${e(search)}" maxlength="${SEARCH_LENGTH}" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search" aria-controls="logs-list" aria-describedby="log-search-count"><button type="button" data-logs-clear aria-label="Clear search"${search?'':' hidden'}>×</button></span><p class="fine" id="log-search-count" role="status">${e(logSearchCount(search,total,i18n))}</p></div>`;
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
  const i18n=i18nOf(data),match=searchRows(data,search),page=logPage(data,{now,filter,date,limit,match});
  month=(month||date||match&&page.newest||localDate(now,data.settings.timezone)).slice(0,7);
  const missing=filter==='all'&&!match?'Nothing logged':'No matching entries';
  const notice=page.missing?(page.target?`${missing} on ${calendarLabel(date,data.settings,now)}. Showing ${calendarLabel(page.target,data.settings,now)}.`:`${missing} on or before ${calendarLabel(date,data.settings,now)}.`):'';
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
  return `${lines?`<header class="page-heading"><div class="heading-title"><h1>All entries</h1>${lines}</div></header>`:'<header class="page-heading"><h1>All entries</h1></header>'}<div class="all-logs-layout"${match?' data-searching':''}>${logSearchField(search,page.total,i18n)}${logFilters(filter)}<section class="panel logs-calendar" id="logs-calendar" aria-label="Entry calendar">${calendar}${calendarLogKey()}</section><div class="logs-list" id="logs-list">${date?'<button class="text-action" data-logs-newest>Show newest</button>':''}<p role="status" class="fine">${e(notice)}</p>${page.groups.map(group=>`<section class="log-day" id="logs-${group.day}" tabindex="-1"><h2>${e(logDayLabel(group.day,data.settings,now))}</h2>${group.entries.map(row=>renderLogRow(data,row,{now,showSite:true,showSource:group.day===date||!!match&&!!rowSource(row.item)})).join('')}</section>`).join('')||(!notice&&!match?'<p>No entries logged.</p>':'')}${page.more?`<button type="button" class="disclosure-toggle" data-logs-more aria-controls="logs-list" aria-expanded="${limit>LOG_BATCH_SIZE}">Show more</button>`:''}</div></div>${data.view_context||data.change_history?historyPanel(data):''}`;
}
export function refreshLogHeadings(root,settings,now=Date.now(),i18n=english) {
  for(const section of root.querySelectorAll('.log-day'))section.querySelector('h2').textContent=logDayLabel(section.id.slice(5),settings,now);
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
  const zone=data.settings.timezone,unit=data.settings.weight_unit??'kg',facts=weightFacts(data.weights??[],now,zone,data.settings,firstDoseDate(data.jabs,zone)),last=facts.last;
  return `<div class="home-weight">${last?`<p class="weight-now" aria-label="Latest weight">${amountWithUnit(kgToUnit(last.kg,unit).toFixed(1),unit)}</p><p class="weight-context fine">${facts.sinceFirst==null?'':`${formatWeightChange(facts.sinceFirst,unit)} since start · `}${weightRecency(last,zone,now)}</p>`:''}<button class="text-action" data-quick-weight="true">Log weight</button></div>`;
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
export function exportSettings(consent,{garmin=false}={}) {
  return `<section class="panel your-data"><h2>Your data</h2>${consentLine(consent)}<h3>Download your data</h3><p class="muted">JSON includes all your saved data. CSV files contain individual entries, supplies and coach notes.</p><div class="download-links"><a href="/api/export/data.json" download>All data · JSON</a><a href="/api/export/jabs.csv" download>Doses · CSV</a><a href="/api/export/weights.csv" download>Weights · CSV</a><a href="/api/export/side-effects.csv" download>Side effects · CSV</a><a href="/api/export/check-ins.csv" download>Check-ins · CSV</a><a href="/api/export/daily-metrics.csv" download>Daily measurements · CSV</a><a href="/api/export/supplies.csv" download>Supplies · CSV</a><a href="/api/export/coach-notes.csv" download>Coach notes · CSV</a></div>${garmin?'<p class="fine">Downloads include values from Garmin, each marked Garmin. Cycle and pregnancy data from Garmin is in All data · JSON.</p>':''}<div class="button-row"><button type="button" class="danger" data-delete-data="entries">Delete all entries</button><button type="button" class="danger" data-delete-data="account">Delete account</button></div></section>`;
}
export function renderDeleteDialog(kind,{staticOpen=false}={}) {
  const account=kind==='account',title=account?'Delete account':'Delete all entries';
  return `<dialog id="delete-data-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="delete-data-title" aria-describedby="delete-data-description"><form id="delete-data-form">
    <div class="dialog-heading"><h2 id="delete-data-title">${title}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>
    <p id="delete-data-description">${account?'This removes all your Peakfade data: everything you have logged or planned, including doses, weights, side effects, check-ins (Feel, Hunger, Cravings and Readiness), supplies and plans, plus your settings, profile, injection sites, your own medications, side effect names, phase texts and level settings.':'This removes everything you have logged or planned: doses, weights, side effects, check-ins (Feel, Hunger, Cravings and Readiness), supplies and plans, including moved or skipped doses. What you set up stays: your settings, injection sites, your own medications, side effect names, phase texts and level settings, so you can start logging again.'}</p>
    ${account?'<p>Your support messages are removed from Peakfade\'s database too. Emails already sent remain in the support inbox and your own inbox.</p><p>You will be signed out.</p>':'<p>Your support messages stay, so our correspondence is kept.</p><p>Your coaches keep access to entries you log later.</p>'}
    <p><a href="/api/export/data.json" download>Download your data first</a></p>
    <p>Your backup email, pending email changes and undo links will also be removed.</p>
    <p class="fine">${e(DELETED_DATA)}</p>
    <p>This cannot be undone.</p><label>Type DELETE to confirm<input name="confirmation" autocomplete="off" autocapitalize="off" spellcheck="false" required pattern="DELETE" aria-describedby="delete-data-description"></label>
    <p class="form-error" role="alert"></p><div class="button-row"><button type="button" data-action="close">Cancel</button><button type="submit" class="danger" disabled>${title}</button></div>
  </form></dialog>`;
}
function weightChartGeometry(data,width=350,height=202) {
  data=withEffectiveWeights(data);
  const weights=[...(data.weights??[])].sort((a,b)=>compareWeights(a,b,data.settings.timezone));
  const unit=data.settings.weight_unit??'kg',values=weights.map(w=>kgToUnit(w.kg,unit));
  const times=weights.map(w=>w.date_only?wallInstant(w.entry_date,'12:00',data.settings.timezone):Date.parse(w.occurred_at));
  const start=Math.min(...times),end=Math.max(...times),min=Math.min(...values)-.5,max=Math.max(...values)+.5;
  const x=t=>end===start?(width+42)/2:58+(t-start)/(end-start)*(width-74),y=v=>16+(max-v)/(max-min)*(height-74);
  return {weights,unit,values,times,start,end,min,max,x,y};
}
// Keep entry identity, including coincident points, rather than selecting a day.
export function hitTestWeight(data,position,width,{height=202,y:vertical=null}={}) {
  if(!(width>74)||!Number.isFinite(position))return null;
  const g=weightChartGeometry(data,width,height);
  let nearest=null,distance=Infinity,verticalDistance=Infinity;
  g.weights.forEach((w,i)=>{
    const dx=Math.abs(g.x(g.times[i])-position),dy=vertical==null?0:Math.abs(g.y(g.values[i])-vertical);
    if(dx<distance||(dx===distance&&dy<verticalDistance)){nearest=w.id;distance=dx;verticalDistance=dy;}
  });
  return nearest;
}
export function stepWeight(data,id,key) {
  if(!['ArrowLeft','ArrowRight'].includes(key))return id;
  const {weights}=weightChartGeometry(data);
  if(!weights.length)return null;
  const found=weights.findIndex(w=>w.id===id),index=found<0?weights.length-1:found;
  return weights[Math.max(0,Math.min(weights.length-1,index+(key==='ArrowRight'?1:-1)))].id;
}
export function renderWeightReadout(data,id=null) {
  const {weights,unit}=weightChartGeometry(data),w=weights.find(w=>w.id===id)??weights.at(-1);
  if(!w)return 'No weights logged.';
  const settings=entrySettings(w,data.settings),at=Date.parse(w.occurred_at);
  const weekday=dateFormat({weekday:'short',timeZone:w.date_only?'UTC':settings.timezone},settings.locale).format(new Date(w.date_only?w.entry_date:at));
  const stamp=w.date_only?`${weekday} ${dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},settings.locale).format(new Date(w.entry_date))}`:`${weekday} ${formatTime(at,settings)} ${shortZone(at,settings.timezone)}`;
  // 167a: that day's 7-day average, when the day meets its minimum.
  const zone=data.settings.timezone,average=sevenDayAverage(dayWeights(weights,zone),weightDate(w,zone)).kg;
  const averagePart=average==null?'':`<span><span class="weight-readout-sep"> · </span>7-day average ${e(amountWithUnit(kgToUnit(average,unit).toFixed(1),unit))}</span>`;
  // One line where it fits. Each separator leads its part and is clipped
  // by the readout's overflow when that part wraps to its own line.
  return `<span class="weight-readout-parts"><span>${e(amountWithUnit(number(kgToUnit(w.kg,unit)),unit))}</span>${averagePart}<span><span class="weight-readout-sep"> · </span>${e(stamp)}</span></span>`;
}
// 167a: the chart's legend, in the Level graph's style; only series the chart draws.
export function renderWeightKey(data){
  data=withEffectiveWeights(data);
  if(!data.weights?.length)return '';
  const line=dailyAverages(data.weights,data.settings.timezone).some(a=>a.kg!=null);
  const symbol=shape=>`<svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true">${shape}</svg>`;
  return `<div class="legend weight-key">${line?`<span class="series-0">${symbol('<line x1="1" x2="27" y1="6" y2="6" stroke="var(--series-0)" stroke-width="2.5"/>')}7-day average</span>`:''}<span class="muted">${symbol('<circle cx="14" cy="6" r="3" fill="var(--series-0)" fill-opacity=".5"/>')}Weigh-ins</span></div>`;
}
// Bind once to the host, which survives SVG paints. Disposal also guards queued events.
export function bindWeightChart(host,{data,getSelection,onInspect,canInspect=()=>true}={}) {
  if(!host||!data.weights?.length)return ()=>{};
  let active=true,pointer=null;
  const current=()=>active&&canInspect();
  const inspect=event=>{
    const svg=host.querySelector('svg');if(!svg)return;
    const rect=svg.getBoundingClientRect();if(!(rect.width>0&&rect.height>0))return;
    const box=svg.viewBox.baseVal,scale=Math.min(rect.width/box.width,rect.height/box.height);
    // SVG uses xMidYMid meet, including letterboxing on a stretched laptop graph.
    const x=(event.clientX-rect.left-(rect.width-box.width*scale)/2)/scale;
    const y=(event.clientY-rect.top-(rect.height-box.height*scale)/2)/scale;
    const id=hitTestWeight(data,x,box.width,{height:box.height,y});
    if(id!=null&&id!==getSelection())onInspect(id);
  };
  const stop=()=>{if(pointer!=null&&host.hasPointerCapture?.(pointer))host.releasePointerCapture(pointer);pointer=null;};
  const listeners={
    pointerdown:event=>{if(!current())return;stop();pointer=event.pointerId;host.setPointerCapture(pointer);inspect(event);},
    pointermove:event=>{if(current()&&(event.pointerType==='mouse'||pointer===event.pointerId))inspect(event);},
    pointerup:stop,pointercancel:stop,lostpointercapture:()=>{pointer=null;},
    keydown:event=>{if(current()&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();onInspect(stepWeight(data,getSelection(),event.key));}},
  };
  for(const [name,listener] of Object.entries(listeners))host.addEventListener(name,listener);
  return ()=>{active=false;stop();for(const [name,listener] of Object.entries(listeners))host.removeEventListener(name,listener);};
}
export function renderWeightChart(data,{now=Date.now(),width=350,height=202,crosshair=null}={}) {
  const {weights,unit,values,times,start,end,min,max,x,y}=weightChartGeometry(data,width,height);
  if(!weights.length)return '<p>No weights logged.</p>';
  const index=weights.findIndex(w=>w.id===crosshair);
  const inspection=index<0?'':`<g data-weight-crosshair="${e(weights[index].id)}"><line x1="${x(times[index])}" x2="${x(times[index])}" y1="16" y2="${height-58}" stroke="var(--crosshair)"/><circle cx="${x(times[index])}" cy="${y(values[index])}" r="4.5" stroke="var(--paper)" stroke-width="2" fill="var(--series-0)"/></g>`;
  // 167a: the 7-day average is the line: one point per weigh-in day that meets its
  // minimum, at that day's local noon (as date-only entries; kept within the plotted
  // span), straight segments. 167b: a day below its minimum breaks the line; a lone
  // point is a round dot of the line's width. Weigh-ins are lighter dots, unconnected.
  const zone=data.settings.timezone,runs=[[]];
  for(const a of dailyAverages(weights,zone)){
    if(a.kg==null){if(runs.at(-1).length)runs.push([]);continue;}
    const t=Math.min(end,Math.max(start,wallInstant(a.day,'12:00',zone)));
    runs.at(-1).push(`${x(t).toFixed(2)},${y(kgToUnit(a.kg,unit)).toFixed(2)}`);
  }
  const average=runs.filter(r=>r.length).map(r=>`M${r.join(' L')}${r.length===1?' l0,0':''}`).join(' ');
  const label=average?'the 7-day average as a line and weigh-ins as dots':'weigh-ins as dots';
  const first=formatDay(start,data.settings,now),last=formatDay(end,data.settings,now);
  let dates;
  const middle=start+(end-start)/2;
  // A rollback across midnight can put the midpoint on yesterday's date.
  if(first===last && (start===end || formatDay(middle,data.settings,now)===first)){
    dates=`<text class="axis" x="${x(middle)}" y="${height-10}" text-anchor="middle">${e(first)}</text>`;
  }else{
    dates=`<text class="axis" x="58" y="${height-10}">${e(first)}</text>`;
    // Both endpoints already face inward. Any other anchor extends beyond the plot.
    if(first!==last && endpointDatesFit(first,last,width-74))dates+=`<text class="axis" x="${width-16}" y="${height-10}" text-anchor="end">${e(last)}</text>`;
  }
  return `<svg class="weight-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Weight in ${unit} over time: ${label}. Circles along the bottom mark logged doses."><title>Weight history: ${average?'7-day average and weigh-ins':'weigh-ins'}, with logged dose markers</title>${[min,(min+max)/2,max].map(v=>`<line class="gridline" x1="58" x2="${width-16}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="52" y="${y(v)+4}" text-anchor="end">${v.toFixed(1)}</text>`).join('')}<text class="axis" x="5" y="10">${unit}</text>${weights.map((w,i)=>`<circle cx="${x(times[i])}" cy="${y(values[i])}" r="3" fill="var(--series-0)" fill-opacity=".5"><title>${e(weightDate(w,data.settings.timezone))}: ${amountWithUnit(number(values[i]),unit)}</title></circle>`).join('')}${average?`<path class="weight-average" d="${average}" fill="none" stroke="var(--series-0)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`:''}${inspection}<text class="axis weight-jab-label" x="4" y="${height-34}">Doses</text>${data.jabs.filter(j=>Date.parse(j.occurred_at)>=start&&Date.parse(j.occurred_at)<=end).map(j=>`<circle data-weight-jab="${e(j.id)}" cx="${x(Date.parse(j.occurred_at))}" cy="${height-38}" r="3" fill="var(--text)"><title>${e(logStamp(Date.parse(j.occurred_at),data.settings,now))} · ${e(medName(data,medicationOf(j)))}</title></circle>`).join('')}${dates}</svg>`;
}
export function renderWeight(data,{now=Date.now(),chartWidth=350,chartHeight=202,crosshair=null,section=false}={}) {
  data=withEffectiveWeights(data);
  const unit=data.settings.weight_unit??'kg',facts=weightFacts(data.weights??[],now,data.settings.timezone,data.settings,firstDoseDate(data.jabs,data.settings.timezone));
  // 166a: the number and its unit ("kg", "lb", "kg/week", "lb/week") are passed apart; see weightFactLink.
  const delta=kg=>kg==null?'':signed(kgToUnit(kg,unit)),perWeek=unit+'/week',perWeekSpoken=unit+' per week';
  const date=w=>calendarLabel(weightDate(w,data.settings.timezone),data.settings,now);
  const span=(from,to)=>from&&to?`From ${date(from)} to ${date(to)}`:'';
  const result=(title,key,value,text,dates,reason='',valueUnit='',spokenUnit=valueUnit)=>`<div><dt>${title}</dt><dd${value==null?' class="no-value"':''}>${value==null?'Not enough entries':weightFactLink(key,text,title,valueUnit,spokenUnit)}</dd>${value!=null&&dates?`<p class="fine">${e(dates)}</p>`:value==null&&reason?`<p class="fine">${e(reason)}</p>`:''}</div>`;
  const startLabel=facts.start_date?fullDate.format(new Date(facts.start_date)):'';
  const allDates=startLabel&&facts.last?`From ${startLabel} to ${fullDate.format(new Date(weightDate(facts.last,data.settings.timezone)))}`:'';
  const setting=data.settings.weight_change_start;
  const coachStart=data.view_context?`<p class="fine">Count weight change from: ${setting==='first_weigh_in'?'First weigh-in':setting?startLabel:'First dose'}</p>`:'';
  // 155a: Section 11's 7-day average and 28-day trend, with their coverage or (162a) the missing days.
  const {average,trend}=weightTrend(data.weights??[],now,data.settings.timezone);
  const coverage=w=>`Weigh-ins on ${w.count} of the last ${w.length} days`,needs=w=>facts.last?`Needs ${w.minimum} of ${w.length} days (${w.count} so far).`:'';
  // 165a: two columns read row by row: Since start | Percent since start,
  // Average per week | Trend (28 days), Over the last 4 weeks | 7-day average.
  const changeResults=[
    result('Since start','weight-since-first',facts.sinceFirst,delta(facts.sinceFirst),allDates,'',unit),
    result('Percent since start','weight-percent',facts.percent,facts.percent==null?'':`${signed(facts.percent)}%`,allDates),
    result('Average per week','weight-weekly',facts.perWeek,delta(facts.perWeek),allDates,'',perWeek,perWeekSpoken),
    result('Trend (28 days)','weight-trend-28d',trend.kgPerWeek,delta(trend.kgPerWeek),coverage(trend),needs(trend),perWeek,perWeekSpoken),
    result('Over the last 4 weeks','weight-four-weeks',facts.fourWeeks,delta(facts.fourWeeks),facts.fourWeeks!=null?span(facts.anchor,facts.last):'',facts.last?(facts.anchor?`Needs an entry after ${calendarLabel(facts.cutoff,data.settings,now)}`:`Needs an entry from ${calendarLabel(facts.cutoff,data.settings,now)} or earlier`):'',unit),
    result('7-day average','weight-average-7d',average.kg,average.kg==null?'':kgToUnit(average.kg,unit).toFixed(1),coverage(average),needs(average),unit),
  ].join('');
  const goal=facts.goal==null?'':`<div class="weight-goal"><dt>Goal</dt><dd>${weightFactLink('weight-goal',kgToUnit(facts.goal,unit).toFixed(1),'Goal weight',unit)}</dd><p class="fine">${facts.toGoal==null?'Not enough entries':weightFactLink('weight-goal',facts.toGoal===0?'Goal reached':`${amountWithUnit(kgToUnit(facts.toGoal,unit).toFixed(1),unit)} to go`,'Goal difference')}</p></div>`;
  const bmiResults=data.settings.height_cm==null?(data.view_context?'<p class="fine weight-bmi">Height not set</p>':'<p class="fine weight-bmi"><a class="source-link" href="#settings">Add your height in Settings to see BMI</a></p>'):`<dl class="weight-facts weight-bmi">${result('Current BMI','weight-bmi',facts.currentBMI,facts.currentBMI?.toFixed(1),facts.last?date(facts.last):'')}${result('Start BMI','weight-bmi',facts.startBMI,facts.startBMI?.toFixed(1),startLabel)}${result('BMI change','weight-bmi',facts.bmiChange,facts.bmiChange==null?'':signed(facts.bmiChange),allDates)}${goal}</dl>`;
  const inspection=data.weights?.length?`<div class="weight-inspection"><div id="weight-readout" class="weight-readout" aria-live="polite" aria-atomic="true">${renderWeightReadout(data,crosshair)}</div></div>`:'';
  const chartAccess=data.weights?.length?' class="chart" tabindex="0" role="group" aria-label="Drag or hover to inspect. Arrow keys move the crosshair." aria-describedby="weight-readout"':'';
  // As a section, the host page (Wellness) groups logging near its top.
  // An empty section has no graph area: the History Weight list there says No weights logged.
  return garminWeight(data,section,`<header class="page-heading"><${section?'h2':'h1'}>Weight</${section?'h2':'h1'}>${section?'':'<button class="primary" data-log-new="weight">Log weight</button>'}</header><section class="panel"><div class="weight-summary"><div class="weight-results"><h2>Change</h2><dl class="weight-facts">${changeResults}${data.settings.height_cm==null?goal:''}</dl>${bmiResults}${coachStart}</div>${section&&!data.weights?.length?'':`<div class="weight-history">${facts.last?`<p class="weight-latest" aria-label="Latest weight">${amountWithUnit(number(kgToUnit(facts.last.kg,unit)),unit)}</p>`:''}<div id="weight-chart"${chartAccess}>${renderWeightChart(data,{now,width:chartWidth,height:chartHeight,crosshair})}</div>${renderWeightKey(data)}</div>`}</div>${inspection}</section>${section?'':renderWeightEntries(data,{now})}`);
}
// In a coach's view the Edit button opens the entry's details (coach-view.js readOnlyMarkup).
const editWord=(data,own='Edit')=>data.view_context?'View details':own;
const rowActions=(kind,id,data)=>`<div class="row-actions"><button data-log-edit="${kind}" data-id="${e(id)}">${editWord(data)}</button><button data-log-delete="${kind}" data-id="${e(id)}">Delete</button></div>`;
// The weight rows with their empty text and disclosure; Entries (Weight page) and Wellness History share them.
// In a list under its own heading (Wellness History) the value is the row subject, like the other History rows.
export function weightEntryList(data,{now=Date.now(),id='weight-entries-more',subject=false}={}) {
  const unit=data.settings.weight_unit??'kg',weights=weightEntries(data);
  const row=w=>{
    const details=w.notes?`<span class="notes">${e(keepMg(w.notes))}</span>`:'';
    const actions=w.daily_metric?`<div class="row-actions"><button data-log-edit="weight" data-id="${e(w.id)}">${editWord(data,'Manual correction')}</button><button data-metric-delete="${e(w.id)}">Delete</button></div>`:rowActions('weight',w.id,data);
    return `<article class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading">${subject?`<p class="entry-subject">${entryUnits(amountWithUnit(number(kgToUnit(w.kg,unit)),unit))}</p>`:`<h3 class="log-value">${entryUnits(amountWithUnit(number(kgToUnit(w.kg,unit)),unit))}</h3>`}<p class="entry-date">${w.date_only?e(calendarLabel(w.entry_date,data.settings,now)):entryStamp(w,data.settings,'weight')}</p></div>${details?`<p class="entry-details muted">${details}</p>`:''}</div>${actions}</article>`;
  };
  const more=weights.length>3?listRemainder(id,weights.length,weights.slice(3).map(row).join('')):'';
  return `<div class="entry-list-container"><div class="entry-list">${weights.slice(0,3).map(row).join('')||'<p>No weights logged.</p>'}${more}</div></div>`;
}
export function renderWeightEntries(data,{now=Date.now()}={}) {
  return `<section class="panel weight-entries"><h2>Entries</h2>${weightEntryList(data,{now})}</section>`;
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
  const i18n=i18nOf(data);
  const row=s=>`<article class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><h3>${e(entryEffect(data,s,i18n))} <span class="pill">${e(severityLabel(s.severity,i18n))}</span></h3><p class="entry-date">${entryStamp(s,data.settings,'effect')}</p></div>${s.notes?`<p class="entry-details muted"><span class="notes">${e(keepMg(s.notes))}</span></p>`:''}</div>${rowActions('effect',s.id,data)}</article>`;
  return `<section class="panel jabs-effects"><div class="section-heading"><h2>Side effects</h2>${data.view_context?'':'<button type="button" class="primary" data-log-new="effect">Log side effect</button>'}</div>${entries.slice(0,3).map(row).join('')||'<p>No side effects logged.</p>'}${entries.length>3?listRemainder('side-effects-more',entries.length,entries.slice(3).map(row).join('')):''}<p class="fine"><a href="#sources/side-effects">Common side effects and tips</a></p>${data.view_context?'':'<p class="fine"><a href="#settings/effects" data-manage-effects>Manage custom effects</a></p>'}</section>`;
}
export function renderOwnEffects(data,{renamingEffect=null,effectsOpen=false,i18n=i18nOf(data)}={}) {
  const {th}=i18n,owner=!data.view_context,planning=data.view_context?.role==='planning';
  const own=(data.effect_types??[]).filter(t=>!t.builtin);
  return `<section class="panel own-effects"><details id="custom-effects"${effectsOpen?' open':''}><summary class="disclosure-toggle">${th('medicines.effects.title',{},{count:own.length})}</summary>${owner?`<p class="fine">${th('medicines.effects.note')}</p><form class="new-effect" data-form="effect-type"><label>${th('medicines.effects.addLabel')}<input name="name" required maxlength="80"></label><button>${th('medicines.effects.add')}</button></form>`:planning?`<button type="button" data-coach-taxonomy="effects">${th('medicines.effects.addCoach')}</button>`:''}<div class="entry-list-container"><div class="entry-list">${own.map(t=>renderOwnEffectRow(t,{data,renaming:t.id===renamingEffect,i18n})).join('')}</div></div></details></section>`;
}
const money = numberFormat({minimumFractionDigits:2, maximumFractionDigits:2});
function dosePrice(v, basis, unit) {
  const total = v.type === 'Pack' ? v.tablets_per_pack * v.mg_per_tablet : supplyTotal(v);
  if (!(Number(v.price) > 0 && basis > 0 && total > 0) || !v.currency) return '';
  const cost = Number(v.price) * basis / total;
  return Number.isFinite(cost) ? `<p class="fine">≈ ${money.format(cost)} ${e(v.currency)} per ${mg(basis,unit)} dose</p>` : '';
}
export function renderVials(data,{now=Date.now()}={}) {
  const i18n=i18nOf(data),{tn}=i18n,edit=editWord(data);
  const list=data.vials??[],item=v=>{
    if(v.type==='Other'){
      const f=otherSupplyFacts(v,data,now);
      return `<article class="vial-row"><h2>${e(keepMg(v.name))}</h2><p class="muted">${e(supplyLabel('Other',i18n))}</p><p>${e(tn('counts.piece',v.pieces))} total</p>${v.active?`<p class="vial-remaining">about ${e(tn('counts.piece',f.piecesLeft))} left (estimate)</p>`:''}<p>${f.firstUsed?`First used ${e(calendarLabel(f.firstUsed,data.settings,now))}, ${e(tn('counts.day',f.daysUsed))} ago`:'First used: no linked dose yet'}</p><div class="button-row"><button data-log-edit="vial" data-id="${e(v.id)}">${edit}</button><button data-vial-status="${e(v.id)}">${v.active?'Mark empty':'Reopen'}</button></div></article>`;
    }
    const f=vialFacts(v,data,now),unit=medicationUnit(data,v);
    const amounts=v.type==='Pack'?`<p>${e(tn('counts.tablet',number(v.tablets_per_pack)))} per pack · ${mg(number(v.mg_per_tablet))} per tablet</p>`:`<p>${mg(strengthText(f.strength,unit),unit)}/mL · ${mg(number(supplyTotal(v)),unit)} / ${number(v.total_ml)} mL total</p>`;
    const remaining=v.active?(v.type==='Pack'?`<p class="vial-remaining">about ${e(tn('counts.tablet',number(f.tablets)))} left (estimate)</p>`:`<p class="vial-remaining">about ${mg(number(f.mg),unit)} / ${f.ml.toFixed(2)} mL left (estimate)</p>`):'';
    const doses=f.lastDose?(v.active?`<p>About ${e(tn('counts.dose',f.dosesLeft))} left at ${data.view_context?'the':'your'} last dose (${mg(number(f.lastDose),unit)})</p>`:''):'<p class="fine">No linked dose yet.</p>';
    const coverage=v.active?(f.until?`<p>Enough for planned doses until about ${e(formatDay(f.until,data.settings,now,true))}.</p>`:f.plannedCount?'<p>No full planned doses fit in the remaining estimate.</p>':''):'';
    return `<article class="vial-row"><h2>${e(keepMg(v.name||supplyLabel(v.type,i18n)))}</h2><p class="muted">${e(supplyLabel(v.type,i18n))} · ${e(keepMg(medName(data,medicationOf(v))))}</p>${amounts}${remaining}${v.type==='Pen'?'<p class="fine">Pens hold a little extra for priming.</p>':''}${doses}${data.view_context?'':dosePrice(v,f.priceBasis,unit)}${coverage}<p>${f.firstUsed?`First used ${e(calendarLabel(f.firstUsed,data.settings,now))}, ${e(tn('counts.day',f.daysUsed))} ago`:'First used: no linked dose yet'}</p><div class="button-row"><button data-log-edit="vial" data-id="${e(v.id)}">${edit}</button><button data-link-jabs="${e(v.id)}">Link earlier doses</button><button data-vial-status="${e(v.id)}">${v.active?'Mark empty':'Reopen'}</button></div></article>`;
  };
  return `<header class="page-heading"><h1>${e(SUPPLIES_NAME)}</h1><button class="primary" data-log-new="vial">Add</button></header><section class="panel">${list.filter(v=>v.active).map(item).join('')||'<p>No active pens, vials or packs.</p>'}</section><details class="empty-vials"><summary class="disclosure-toggle">Empty (${list.filter(v=>!v.active).length})</summary>${list.filter(v=>!v.active).map(item).join('')||'<p>No empty items.</p>'}</details>`;
}
export function fromOptions(data,medication,original=null,now=Date.now()) {
  const chosen=original?original.vial_id:preferredVial(data,medication,now),type=v=>supplyLabel(v.type,i18nOf(data));
  return `<option value="">None</option>${compatibleSupplies(data,medication,original).map(v=>`<option value="${e(v.id)}"${selected(v.id,chosen)}>${e(keepMg(v.name||type(v)))} · ${e(type(v))}${v.active?'':' · Empty'}</option>`).join('')}`;
}
export function linkableJabs(data,supply,{now=Date.now()}={}) {
  const medication=medicationOf(supply);
  if(!supply.active)return [];
  if(!compatibleSupplies(data,medication).some(v=>v.id===supply.id))return [];
  return data.jabs.filter(j=>j.vial_id==null&&medicationOf(j)===medication&&Date.parse(j.occurred_at)<=now)
    .sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)||a.id.localeCompare(b.id));
}
export function supplyLinkTotal(supply,data,ids,{now=Date.now()}={}) {
  const selected=linkableJabs(data,supply,{now}).filter(j=>ids.includes(j.id)).reduce((sum,j)=>sum+j.dose,0);
  const facts=vialFacts(supply,data,now),used=facts.used;
  const over=selected>facts.mg+1e-10,unit=medicationUnit(data,supply);
  return `<p>Selected: ${mg(number(selected),unit)} · supply holds ${mg(number(supplyTotal(supply)),unit)}</p><p class="fine">${mg(number(used),unit)} already linked · ${mg(number(facts.mg),unit)} remaining before this selection.</p>${over?'<p class="notice">This is more than the remaining amount. Pens may hold extra. You can still save.</p>':''}`;
}
export function renderSupplyLinkDialog(data,supply,{now=Date.now(),selectedIds=[],staticOpen=false}={}) {
  const i18n=i18nOf(data),jabs=linkableJabs(data,supply,{now});
  const reason=!supply.active?'Reopen this supply before linking earlier doses. You can mark it empty again afterwards.':!compatibleSupplies(data,medicationOf(supply)).some(v=>v.id===supply.id)?'Choose a pack for a medicine taken by mouth, or a pen or vial for an injection.':'No unlinked doses for this medicine.';
  return `<dialog id="supply-link-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="supply-link-title"><form><div class="dialog-heading"><h2 id="supply-link-title">Link earlier doses</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div><p>${e(keepMg(supply.name||supplyLabel(supply.type,i18n)))} · ${e(keepMg(medName(data,medicationOf(supply))))}</p>${jabs.length?`<fieldset><legend>Choose doses</legend>${jabs.map(j=>`<label class="supply-jab-choice"><input type="checkbox" name="jab_ids" value="${e(j.id)}"${selectedIds.includes(j.id)?' checked':''}><span>${e(logStamp(Date.parse(j.occurred_at),entrySettings(j,data.settings),now))} ${e(shortZone(Date.parse(j.occurred_at),entrySettings(j,data.settings).timezone))}<span>${mg(number(j.dose),medicationUnit(data,j))}</span>${jabRoute(data,j)==='By mouth'?`<span class="fine">${e(routeLabel('By mouth',i18n))}</span>`:`<span class="fine">${e(siteName(data.sites.find(s=>s.id===j.site_id),i18n)??'')}</span>`}</span></label>`).join('')}</fieldset>`:`<p>${reason}</p>`}<div data-link-total aria-live="polite">${supplyLinkTotal(supply,data,selectedIds,{now})}</div><p class="fine">Link up to 50 doses at a time.</p><p role="alert"></p><div class="button-row"><button type="button" data-action="close">Cancel</button><button type="submit" class="primary"${selectedIds.length&&jabs.length?'':' disabled'}>Link selected doses</button></div></form></dialog>`;
}
export function formVialUnits(data,dose,id,original) {
  const word=unitWord(i18nOf(data));
  if (dose==='' && original && original.vial_id===id) {
    const saved=vialUnits(data,original.dose,[id],word);
    return saved ? `Logged: ${mg(original.dose,medicationUnit(data,original))} ${saved}` : '';
  }
  return vialUnits(data,dose,[id],word);
}
export function penField(data,medication,original=null,planned=false,now=Date.now(),dose='') {
  const choices=compatibleSupplies(data,medication,original),available=choices.length;
  const units=!planned && choices.some(v=>v.type==='Vial') ? formVialUnits(data,dose,original?original.vial_id:preferredVial(data,medication,now),original) : '';
  const readout=choices.some(v=>v.type==='Vial') ? `<p class="fine" data-vial-units title="U-100 syringe scale" aria-live="polite"${units?'':' hidden'}>${e(units)}</p>` : '';
  return `<div data-actual-only${planned?' hidden':''}>${available?`<label>${e(SUPPLIES_NAME)} <span class="muted">optional</span><select name="vial_id"${planned?' disabled':''}>${fromOptions(data,medication,original,now)}</select></label>${readout}<p class="fine"><a href="#supplies" data-manage-supplies>Manage ${e(SUPPLIES_NAME.toLowerCase())}</a></p>`:'<p class="fine">Track how much is left in a pen, vial or pack. <a href="#supplies" data-add-pen>Add one</a></p>'}</div>`;
}
export function usedSupplyField(data,medication,original=null,planned=false,now=Date.now()) {
  const choices=otherSupplyChoices(data,original);
  if(!choices.length)return '';
  const checked=original?usedSupplyIds(data,original.id):preferredOtherSupplies(data,medication,now);
  return `<fieldset id="used-supplies" data-actual-only${planned?' hidden disabled':''}><legend>Used</legend>${choices.map(v=>`<label class="supply-jab-choice"><input type="checkbox" name="used_supply_ids" value="${e(v.id)}"${checked.includes(v.id)?' checked':''}><span>${e(keepMg(v.name))}${v.active?` (about ${otherSupplyFacts(v,data,now).piecesLeft} left)`:' · Empty'}</span></label>`).join('')}</fieldset>`;
}
const notes=value=>`<label>Note <span class="muted">optional · up to 500 characters</span><textarea name="notes" maxlength="500" rows="3">${e(value??'')}</textarea></label>`;
export function effectPicker(data,item=null,{addOpen=false}={}) {
  const effects=(data.effect_types??[]).filter(t=>t.active||t.id===item?.effect_id);
  const ordered=[...QUICK_EFFECT_IDS.map(id=>effects.find(t=>t.id===id)).filter(Boolean),...effects.filter(t=>!QUICK_EFFECT_IDS.includes(t.id))],quick=ordered.slice(0,6),more=ordered.slice(6);
  const i18n=i18nOf(data);
  const option=t=>`<label><input type="radio" name="effect_id" value="${e(t.id)}" required${t.id===item?.effect_id?' checked':''}>${e(effectName(t,i18n))}${t.active?'':' · Archived'}</label>`;
  return `<fieldset class="effect-picker"><legend>Effect</legend><div class="quick-effects">${quick.map(option).join('')}</div>${more.length?listRemainder('effect-options-more',effects.length,'<div class="quick-effects">'+more.map(option).join('')+'</div>',{expanded:more.some(t=>t.id===item?.effect_id)}):''}<button type="button" class="text-action" data-effect-add-toggle aria-expanded="${addOpen}" aria-controls="effect-add">Not in the list? Add it</button><div id="effect-add" data-effect-add${addOpen?'':' hidden'}><div class="effect-add-fields"><label>Add new effect<input name="new_effect_name" maxlength="80" aria-required="true" aria-describedby="effect-add-error"${addOpen?'':' disabled'}></label><button type="button" data-effect-add-save>Add</button></div><p id="effect-add-error" data-effect-add-error class="form-error" role="alert"></p></div>${data.view_context?'':'<p class="fine"><a href="#settings/effects" data-manage-effects>Manage custom effects</a></p>'}</fieldset>`;
}
export function renderFeelings(data,{now=Date.now(),date=localDate(now,data.settings.timezone),history=false,overview=false}={}) {
  return renderCheckIns(data,{now,history,overview});
}
function dateFields(data,item,now,optional=false) {
  const settings=entrySettings(item,data.settings),at=item&&Number.isFinite(Date.parse(item.occurred_at))?Date.parse(item.occurred_at):now,input=nativeInput(at,settings.timezone);
  return timeFields({zone:settings.timezone,date:item?.date_only?item.entry_date:input.date,time:item&&!item.date_only?input.time:'',optional,now:at,timeFormat:settings.time_format,hintId:'log-time-example'});
}
export function renderEntryZoneForm(kind,data,item,now=Date.now()) {
  return `<dialog id="entry-zone-dialog" aria-labelledby="entry-zone-title"><form><div class="dialog-heading"><h2 id="entry-zone-title">Entry time zone</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div><p class="fine">Changing the zone keeps this local date and time.</p>${dateFields(data,item,now,kind==='weight')}<p role="alert"></p><button class="primary" type="submit">Save</button></form></dialog>`;
}
export function renderLogForm(kind,data,{item=null,now=Date.now(),quick=false,staticOpen=false,supplyType=null,effectAddOpen=false,effectId=null,locale}={}) {
  if(kind==='checkin')return renderCheckInForm(data,{item,now,staticOpen});
  const i18n=i18nOf(data),unit=data.settings.weight_unit??'kg',mark=decimalMark(locale);let fields='',title='',lines=detailSource(data,item);
  if(kind==='weight') {
    title=item?.daily_metric?'Manual correction':item?'Edit weight':'Log weight';fields=(item?.daily_metric?`<p>${MANUAL_CORRECTION_TEXT}</p>`:'')+dateFields(data,item,now,true)+`<label>Weight (${unit})<input name="weight" type="text" inputmode="decimal" required value="${item?decimalText(kgToUnit(item.kg,unit),mark):''}"></label>`+notes(item?.notes);
    // The example weight can be a Garmin (Intervals.icu) value: the dialog then carries the one line (116c, 179).
    if(quick&&!item){const last=weightFacts(data.weights??[],now,data.settings.timezone).last;lines=titleLines(data,valueSources(data,[last]));fields=`<label>Weight (${unit})<input name="weight" type="text" inputmode="decimal" required value="" placeholder="e.g. ${last?kgToUnit(last.kg,unit).toFixed(1):unit==='kg'?'84.9':'187.2'}"></label>${dateFields(data,null,now)}`;}
  }
  if(kind==='effect') {
    title=item?'Edit side effect':'Log side effect';fields=dateFields(data,item,now)+`${effectPicker(data,effectId?{effect_id:effectId}:item,{addOpen:effectAddOpen})}<label>Severity<select name="severity" required><option value="">Choose severity</option>${SEVERITIES.map((_,i)=>`<option value="${i+1}"${selected(i+1,item?.severity)}>${e(severityLabel(i+1,i18n))}</option>`).join('')}</select></label>`+notes(item?.notes);
  }
  if(kind==='vial') {
    const type=item?.type??supplyType,other=type==='Other',unit=medicationUnit(data,item??latestMedication(data,now));
    title=item?'Edit supply':'Add supply';fields=`<label>Type<select name="type" required><option value="">Choose type</option>${['Vial','Pen','Pack','Other'].filter(t=>t!=='Pack'||unit!=='IU').map(t=>codeOption(t,supplyLabel(t,i18n),t===type)).join('')}</select></label><label><span id="supply-name-label">${other?'Name':'Name (optional)'}</span><input name="name" maxlength="80"${other?' required':''} value="${e(item?.name??'')}"></label><div id="supply-medicine"${other?' hidden':''}>${medicationSelect(data.choices,item?medicationOf(item):latestMedication(data,now),i18n).replace('<select ',`<select ${other?'disabled ':''}`)}</div><div id="supply-amounts">${supplyFields(type,item,unit,mark)}${supplyPriceFields(data,type,item,mark)}</div><label>First used override (optional)<input name="first_used_override" type="date" value="${e(item?.first_used_override??'')}"></label><p class="fine">Leave blank to use the date of the first linked dose.</p>`;
  }
  if(kind==='vial'&&!item)fields+='<label>How many<input name="how_many" type="number" inputmode="numeric" min="1" max="50" step="1" required value="1"></label><p class="fine">Identical supplies, each started and marked empty separately.</p>';
  return `<dialog id="log-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="log-title"><form><div class="dialog-heading"><h2 id="log-title">${title}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>${lines}${fields}<p role="alert" class="form-error"></p><button class="primary full" type="submit">Save</button></form></dialog>`;
}
// decimal-fields-1 (467a): a saved supply fills with the device's decimal mark. Without a
// mark (the form's own draft, after a change of type or medicine) the fields keep the text
// as typed. The price is stored as exact two-place text, so its digits are kept as text.
const amountText=(value,mark)=>typeof value==='string'?value:decimalText(value,mark);
export function supplyPriceFields(data,type,item,mark='.') {
  if (data.view_context || !['Vial','Pen','Pack'].includes(type)) return '';
  const recent = (data.vials ?? []).filter(v=>v.price && v.currency).sort((a,b)=>b.price_order-a.price_order)[0];
  const currency = item?.currency ?? recent?.currency ?? '';
  return `<div class="form-grid supply-price"><label>Price <span class="muted">optional</span><input name="price" type="text" inputmode="decimal" value="${e(String(item?.price??'').replace('.',mark))}"></label><label>Currency<input name="currency" type="text" value="${e(currency)}"></label></div>`;
}
export function supplyFields(type,item=null,unit='mg',mark='.') {
  if(type==='Other')return `<label>Pieces<input name="pieces" type="number" inputmode="numeric" min="0" max="100000" step="1" required value="${e(item?.pieces??'')}"></label>`;
  if(type==='Pack')return `<p class="fine">Blister pack or bottle</p><label>Tablets per pack<input name="tablets_per_pack" type="text" inputmode="decimal" required value="${e(item?.tablets_per_pack??'')}"></label><label>mg per tablet<input name="mg_per_tablet" type="text" inputmode="decimal" required value="${e(amountText(item?.mg_per_tablet,mark))}"></label><p class="fine">Each linked dose uses dose mg divided by mg per tablet. Fractions are accounting estimates, not tablet-splitting advice.</p>`;
  const total=parseDecimal(supplyTotal(item)),fluid=parseDecimal(item?.total_ml),strength=total/fluid,valid=total>0&&fluid>0&&Number.isFinite(strength);
  return `<label>${unit==='IU'?'Total medicine (IU)':'Total medication (mg)'}<input name="${unit==='IU'?'total_iu':'total_mg'}" type="text" inputmode="decimal" required value="${e(amountText(supplyTotal(item),mark))}"></label><label>Total fluid (mL)<input name="total_ml" type="text" inputmode="decimal" required value="${e(amountText(item?.total_ml,mark))}"></label><p id="strength-readout" aria-live="polite">${valid?`Strength: ${mg(strengthText(strength,unit),unit)}/mL`:'Enter totals to show strength.'}</p>`;
}
export function renderOverviewLogMenu(open=false) {
  return `<div class="overview-log"><button type="button" id="overview-log-toggle" aria-haspopup="menu" aria-expanded="${open}" aria-controls="overview-log-menu">Log ▾</button><div id="overview-log-menu" role="menu" aria-labelledby="overview-log-toggle"${open?'':' hidden'}>${[['weight','Weight'],['effect','Side effect'],['vial','Supply']].map(([kind,label])=>`<button type="button" role="menuitem" tabindex="-1" data-log-new="${kind}">${label}</button>`).join('')}</div></div>`;
}
