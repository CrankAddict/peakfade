import { listRemainder } from './list-disclosure.js';
import { escapeHTML as e } from './chart.js';
import { CHECK_IN_ROWS, activeCheckIn, checkInDay } from './check-ins.js';
import { i18nOf, ratingText } from './i18n/labels.js';
import { localDate } from './planner.js';
import { formatClock, formatTime, dateFormat } from './time.js';
import { entrySettings, entryUnits, shortZone, timeFields, nativeInput } from './entry-time.js';

const dateLabel=(day,settings,now)=>dateFormat({timeZone:'UTC',day:'numeric',month:'short',...(day.slice(0,4)===localDate(now,settings.timezone).slice(0,4)?{}:{year:'numeric'})},settings.locale).format(new Date(day+'T12:00:00Z'));
export const checkInText=(row,i18n=i18nOf())=>CHECK_IN_ROWS.filter(({key})=>row[key]!=null).map(({key,label})=>`${label}: ${ratingText(row[key],i18n)}`).join(' · ');
export function checkInStamp(row,settings,now=Date.now()) {
  if(row.time_not_set)return `${dateLabel(row.local_date,settings,now)} · Time not set`;
  const s=entrySettings(row,settings),at=Date.parse(row.occurred_at);
  return `${formatTime(at,s)} ${shortZone(at,s.timezone)}`;
}
function checkInHistory(entries,row){
  const sorted=[...entries].sort((a,b)=>b.local_date.localeCompare(a.local_date)||(b.occurred_at??'').localeCompare(a.occurred_at??'')||a.id.localeCompare(b.id));
  return `<div class="checkin-history"><h3>Check-ins</h3>${sorted.length?`<div class="entry-list-container"><div class="entry-list">${sorted.slice(0,3).map(row).join('')}${sorted.length>3?listRemainder('check-ins-more',sorted.length,sorted.slice(3).map(row).join('')):''}</div></div>`:'<p>Nothing logged yet.</p>'}</div>`;
}
const checkInRow=(entry,data,now,owner)=>`<article class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><p class="entry-subject">${entryUnits(checkInText(entry,i18nOf(data)))}</p><p class="entry-date">${e(checkInStamp(entry,data.settings,now))}</p></div></div><div class="row-actions"><button ${owner?'data-log-edit':'data-view-entry'}="checkin" data-id="${e(entry.id)}">${owner?'Edit':'View details'}</button>${owner?`<button data-log-delete="checkin" data-id="${e(entry.id)}">Delete</button>`:''}</div></article>`;
// The same history markup as the panel's own, for pages that place it lower.
export function renderCheckInHistory(data,{now=Date.now()}={}) {
  return checkInHistory(data.check_ins??[],entry=>checkInRow(entry,data,now,!data.view_context));
}
export function renderCheckIns(data,{now=Date.now(),history=false,overview=false}={}) {
  const i18n=i18nOf(data),owner=!data.view_context,entries=data.check_ins??[],zone=data.settings.timezone,today=localDate(now,zone);
  const latest=entries.filter(row=>(!owner||!row.time_not_set&&row.occurred_at)&&checkInDay(row,zone)===today).sort((a,b)=>(b.occurred_at??'').localeCompare(a.occurred_at??'')||b.id.localeCompare(a.id))[0];
  const current=owner?activeCheckIn(entries,now,zone):latest;
  const latestTime=latest?(owner?`${formatClock(Date.parse(latest.occurred_at),data.settings)} ${shortZone(Date.parse(latest.occurred_at),zone)}`:checkInStamp(latest,data.settings,now)):null;
  const earlier='<button type="button" class="text-action" data-log-new="checkin">Log an earlier check-in</button>',latestLine=latest?`<p class="fine latest-checkin">Latest check-in today: ${e(latestTime)}</p>`:'';
  const row=entry=>checkInRow(entry,data,now,owner);
  return `<section class="feeling-panel checkin-panel"${overview?'':' data-checkin-layout="wide"'} aria-labelledby="feeling-title"><h2 id="feeling-title">${owner?'How do you feel right now?':'Latest check-in'}</h2><div class="checkin-controls">${CHECK_IN_ROWS.map(row=>`<div class="daily-rating" data-rating-kind="${row.key}"><span>${row.label}</span>${owner?`<div class="feeling-choices" role="group" aria-label="${row.label}"${row.key==='readiness'?' aria-describedby="readiness-panel-hint"':''}>${row.choices.map(value=>`<button type="button" data-checkin="${row.key}" data-rating="${value}" aria-pressed="${current?.[row.key]===value}">${e(ratingText(value,i18n))}</button>`).join('')}</div>`:`<span class="readonly-rating">${current?.[row.key]==null?'Not recorded':e(ratingText(current[row.key],i18n))}</span>`}</div>${owner&&row.key==='readiness'?'<p id="readiness-panel-hint" class="visually-hidden">Do you feel powerful?</p>':''}`).join('')}</div>${owner?`<div class="checkin-notes"><p class="fine">Tap a selected value to clear it. ${earlier}</p>${latestLine}</div>`:`<div class="checkin-notes">${latestLine}</div>`}${history?checkInHistory(entries,row):''}</section>`;
}
export function renderCheckInForm(data,{item=null,now=Date.now(),staticOpen=false}={}) {
  const settings=entrySettings(item,data.settings),input=nativeInput(item?.occurred_at?Date.parse(item.occurred_at):now,settings.timezone);
  const fields=timeFields({zone:settings.timezone,date:item?.time_not_set?item.local_date:input.date,time:item&&!item.time_not_set?input.time:'',optional:!!item?.time_not_set,now:item?.occurred_at?Date.parse(item.occurred_at):now,timeFormat:settings.time_format,hintId:'checkin-time-example'});
  return `<dialog id="log-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="log-title"><form><div class="dialog-heading"><h2 id="log-title">${item?'Edit check-in':'Log check-in'}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>${detailSource(data,item)}${fields}${item?.time_not_set?'<p class="fine">Time not set. Leave it blank if you do not know it.</p>':''}<p class="fine">Choose at least one value.</p>${CHECK_IN_ROWS.map(row=>`<label>${row.label}<select name="${row.key}"${row.key==='readiness'?' aria-describedby="readiness-hint"':''}><option value="">Not recorded</option>${row.choices.map(value=>`<option value="${value}"${item?.[row.key]===value?' selected':''}>${e(ratingText(value,i18nOf(data)))}</option>`).join('')}</select></label>${row.key==='readiness'?'<p id="readiness-hint" class="fine">Do you feel powerful?</p>':''}`).join('')}<p role="alert" class="form-error"></p><div class="button-row">${item?'<button type="button" data-checkin-delete>Delete</button>':''}<button class="primary" type="submit">Save</button></div></form></dialog>`;
}
import { detailSource } from './intervals-ui.js';
