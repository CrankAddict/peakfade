// Garmin round 1 in the app: Settings section, attribution, cycle and
// pregnancy displays, the per-key "Share Garmin data" switch. Texts follow
// the 1a3 mockups sent with Garmin's 30-day notice. Shown only while the
// server says garmin_enabled; nothing here renders otherwise.
import { escapeHTML as e } from './chart.js';
import { formatClock, dateFormat } from './time.js';
import { localDate } from './planner.js';
import { recapGridHeadings,recapGridOffset,recapDayNumber } from './recap.js';

// 50a: counted words follow the plural rules ("1 day", "1 weight"), as tn writes them. The Worker
// bundles this module (oauth-consent.js) and reaches no catalog, so the viewer's translator comes
// from the caller (option i18n, or data.i18n); without one these are the catalog's English forms,
// which test/i18n.test.mjs holds equal to it.
export const GARMIN_COUNTS=Object.freeze({
  'counts.cycle':Object.freeze({one:'{count} cycle',other:'{count} cycles'}),
  'counts.day':Object.freeze({one:'{count} day',other:'{count} days'}),
  'counts.dayOfValues':Object.freeze({one:'{count} day of sleep, HRV and resting heart rate',other:'{count} days of sleep, HRV and resting heart rate'}),
  'counts.periodDay':Object.freeze({one:'period {count} day',other:'period {count} days'}),
  'counts.weight':Object.freeze({one:'{count} weight',other:'{count} weights'}),
});
const ENGLISH_RULES=new Intl.PluralRules('en');
// i18n-3-2: the cycle day of the day view (renderCycleDay) and Garmin's phase names, likewise.
export const GARMIN_TEXT=Object.freeze({
  'wellness.cycle.day':'Day {day}',
  'wellness.cycle.dayIn':'Day in cycle',
  'wellness.cycle.dueDate':'Due date',
  'wellness.cycle.estimate':"{phase} (Garmin's estimate)",
  'wellness.cycle.noStart':'Start not recorded in Garmin Connect',
  'wellness.cycle.note':'As recorded in Garmin Connect. Context only; it never changes a colour. Peakfade shows no fertile days or predictions.',
  'wellness.cycle.notePregnancy':'As recorded in Garmin Connect. Context only; it never changes a colour.',
  'wellness.cycle.notRecorded':'Not recorded',
  'wellness.cycle.period':'Period',
  'wellness.cycle.periodDay':'Period day · started {date}',
  'wellness.cycle.phase':'Phase',
  'wellness.cycle.phaseFirstTrimester':'First trimester',
  'wellness.cycle.phaseFollicular':'Follicular',
  'wellness.cycle.phaseLuteal':'Luteal',
  'wellness.cycle.phaseMenstrual':'Menstrual',
  'wellness.cycle.phaseOvulation':'Ovulation',
  'wellness.cycle.phaseSecondTrimester':'Second trimester',
  'wellness.cycle.phaseThirdTrimester':'Third trimester',
  'wellness.cycle.pregnancy':'Pregnancy',
  'wellness.cycle.pregnant':'Pregnant',
  'wellness.cycle.source':'Source',
  'wellness.cycle.started':'Started {date}',
  'wellness.cycle.status':'Status',
  'wellness.cycle.title':'Menstrual cycle',
});
const fill=(text,values,value=String)=>text.replace(/\{([a-z][A-Za-z]*)\}/g,(all,name)=>Object.hasOwn(values,name)?value(values[name]):all);
// th as the translator writes it: the text keeps its apostrophes, the values are escaped.
const textHTML=text=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ENGLISH_COUNTS=Object.freeze({locale:undefined,t:(key,values={})=>fill(GARMIN_TEXT[key],values),th:(key,tags={},values={})=>fill(textHTML(GARMIN_TEXT[key]),values,e),
  tn:(key,count)=>{const entry=GARMIN_COUNTS[key],form=Number(count)<0?'other':ENGLISH_RULES.select(Number(count));return (entry[form]??entry.other).replace('{count}',count);}});
const counter=(data,i18n)=>i18n??data?.i18n??ENGLISH_COUNTS;

export const GARMIN_SOURCE='garmin';
// One line directly under the title of each screen or dialog that shows a
// Garmin value, raw or derived (116c). It covers every value on that view, so
// only open days and single-entry details identify individual measurements.
export const ATTRIBUTION='Includes data from Garmin';
export const attr=(label=ATTRIBUTION)=>`<p class="source-attribution">${e(label)}</p>`;
export const isGarmin=row=>row?.source_id===GARMIN_SOURCE;
export const garminOn=data=>data?.garmin_enabled===true;
// Settings states with a live Garmin connection.
export const CONNECTED_STATES=Object.freeze(['active','paused','needs_reconnect','checking']);
export const garminConnected=data=>garminOn(data)&&CONNECTED_STATES.includes(data.garmin?.state);
// True when a displayed value contributes to Garmin's title line.
export const garminValue=(data,row)=>garminOn(data)&&isGarmin(row);
export const hasCycle=data=>garminOn(data)&&(!!data.garmin_pregnancy||(data.garmin_cycle_days??[]).length>0||(data.garmin_cycles??[]).length>0);
const PRIVACY='https://peakfade.com/privacy#garmin';
const dateText=(d,year=true,locale)=>dateFormat({day:'numeric',month:'short',...(year?{year:'numeric'}:{}),timeZone:'UTC'},locale).format(new Date(d+'T12:00:00Z'));
const addDays=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const dayOf=(at,zone)=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:zone}).format(new Date(at));

// Garmin's phase value as Garmin's own label (70a): known values mapped,
// any other value shown in readable form, never hidden or guessed.
const PHASE_LABELS=Object.freeze({MENSTRUAL:'Menstrual',FOLLICULAR:'Follicular',OVULATION:'Ovulation',LUTEAL:'Luteal',
  FIRST_TRIMESTER:'First trimester',SECOND_TRIMESTER:'Second trimester',THIRD_TRIMESTER:'Third trimester'});
const PHASE_KEYS=Object.freeze({MENSTRUAL:'wellness.cycle.phaseMenstrual',FOLLICULAR:'wellness.cycle.phaseFollicular',OVULATION:'wellness.cycle.phaseOvulation',LUTEAL:'wellness.cycle.phaseLuteal',
  FIRST_TRIMESTER:'wellness.cycle.phaseFirstTrimester',SECOND_TRIMESTER:'wellness.cycle.phaseSecondTrimester',THIRD_TRIMESTER:'wellness.cycle.phaseThirdTrimester'});
// A known phase by its label (PHASE_LABELS in English); any other value as Garmin wrote it.
export function phaseLabel(type,i18n){
  if(typeof type!=='string'||!type)return '';
  if(Object.hasOwn(PHASE_LABELS,type))return i18n?i18n.t(PHASE_KEYS[type]):PHASE_LABELS[type];
  const words=type.replaceAll('_',' ').trim().toLowerCase();
  return words?words[0].toUpperCase()+words.slice(1):'';
}
const PHASE_NOTE="Phase is Garmin's estimate, shown as Garmin labels it.";
const PERIOD='MENSTRUAL';
const isPeriod=r=>!!r&&!r.predicted_cycle&&r.phase_type===PERIOD;

function facts(rows,cls='garmin-facts'){
  return `<dl class="${cls}">${rows.map(([k,v])=>`<dt>${e(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
}
// One explicit consent at connect (GDPR Art. 9(2)(a)) covers all Garmin data.
const CONSENT='I consent to Peakfade receiving and storing my health data from Garmin: resting heart rate, overnight HRV, sleep duration and weight from my Garmin scale and, if I allow cycle sharing in Garmin Connect, my menstrual cycle and pregnancy data, as described in the';
const consentBox=checked=>`<label class="consent-choice"><input type="checkbox" name="garmin_consent"${checked?' checked':''}><span>${e(CONSENT)} <a href="${PRIVACY}" target="_blank" rel="noreferrer">privacy policy</a>. I can disconnect at any time.</span></label>`;
const sends=['What Garmin sends','Resting heart rate, overnight HRV, sleep duration and scale weight, once a day after your watch or scale syncs'];
const cycleSends=['Cycle data',"Period dates, day in cycle, cycle length and Garmin's phase, and pregnancy status with due date, if you allow cycle sharing in Garmin Connect"];
const CYCLE_SHOWN="Shown as recorded in Garmin Connect: period dates, day in cycle, cycle length and Garmin's phase, and pregnancy status with due date. Peakfade shows no fertile days or predictions, and cycle data never changes a wellness signal.";
const AI_LINE='<p class="fine">Your keys and AI connections receive Garmin data only if you turn it on for each one in Keys and AI connections.</p>';
const KEYS_LINK='<a href="#settings/api-keys">Change in Keys and AI connections</a>';
const METRIC_WORDS={sleep_hours:'sleep',hrv:'HRV',resting_hr:'resting heart rate',weight:'weight'};

// "Today, 07:12" or "17 Nov 2026, 07:05" in the Settings zone and format.
function when(at,settings,now){
  const zone=settings.timezone??'UTC';
  return `${localDate(at,zone)===localDate(now,zone)?'Today':dayOf(at,zone)}, ${formatClock(at,settings)}`;
}
const lastReceived=(g,settings,now)=>`${when(g.last_received_at,settings,now)}${g.last_received?.length?' · '+['sleep_hours','hrv','resting_hr','weight'].filter(m=>g.last_received.includes(m)).map(m=>METRIC_WORDS[m]).join(', '):''}`;
const cycleLast=(g,settings,now)=>!g.cycle_received_at?'Nothing yet':localDate(g.cycle_received_at,settings.timezone??'UTC')===localDate(now,settings.timezone??'UTC')?'Today':dayOf(g.cycle_received_at,settings.timezone??'UTC');

function cycleSection(g,state,settings,now,{tn}=ENGLISH_COUNTS){
  const head='<h3 id="garmin-cycle-title">Menstrual cycle and pregnancy</h3>';
  if(state==='not-shared')return `${head}<p class="garmin-state">Not shared by Garmin</p><p>Garmin shares cycle data only if you allow cycle sharing for Peakfade in Garmin Connect. Once you do, Wellness and Recap show it next to your check-ins.</p><p class="fine">${e(CYCLE_SHOWN)}</p>`;
  const rows=[['Received so far',`${tn('counts.cycle',g.cycles)} · ${tn('counts.day',g.cycle_days)}`],['Last received',e(cycleLast(g,settings,now))]];
  if(state==='paused')return `${head}<p class="garmin-state">Paused</p><div class="notice" role="status"><p>Garmin is not sharing cycle data with Peakfade at the moment. Cycle sharing for Peakfade is turned off in Garmin Connect.</p><p>Turn it on there to continue. Cycle data already received stays.</p></div>${facts(rows)}`;
  return `${head}<p class="garmin-state">Receiving</p>${facts(rows)}<p class="fine">${e(CYCLE_SHOWN)}</p><p class="fine">To stop cycle data, turn off cycle sharing for Peakfade in Garmin Connect. Delete single cycles in Wellness, or all Garmin data below.</p>`;
}

// Settings > Garmin. ui: {mode:'connecting'|'disconnect'|null, error, notice}.
export function renderGarminSettings(data,{now=Date.now(),ui={},i18n}={}){
  if(!garminOn(data)||data.view_context)return '';
  const g=data.garmin??{state:'none'},settings=data.settings,count=counter(data,i18n),{tn}=count;
  const head='<section class="panel garmin-settings" id="garmin" aria-labelledby="garmin-title"><h2 id="garmin-title">Garmin</h2>';
  const intro='<p>Connect your Garmin account once. Garmin then sends your daily values to Peakfade and Wellness fills itself.</p>';
  const actions=({disconnect=true,del=true,connect=false,again=false}={})=>`<div class="button-row">${connect?`<button class="primary" type="submit"${connect==='disabled'?' disabled':''}>Connect Garmin</button>`:''}${again?'<button class="primary" type="button" data-garmin-again>Connect Garmin again</button>':''}${disconnect?'<button type="button" data-garmin-disconnect>Disconnect Garmin</button>':''}${del?'<button type="button" class="danger" data-garmin-delete>Delete my Garmin data</button>':''}</div>`;
  const received=`${tn('counts.dayOfValues',g.days)} · ${tn('counts.weight',g.weights)}`;
  const shared=`Shared with ${g.shared_with} of ${g.grants} · ${KEYS_LINK}`;
  const error=ui.error?`<p class="form-error" role="alert">${e(ui.error)}</p>`:'';
  const connectForm=(checked=false)=>`<form data-form="garmin-connect">${consentBox(checked||!!ui.consent)}${checked?'<div class="button-row"><button class="primary" type="submit" disabled>Opening Garmin…</button></div>':actions({disconnect:false,del:false,connect:ui.consent?true:'disabled'})}</form>`;
  if(['none','disconnected'].includes(g.state)&&ui.mode==='connecting')return `${head}${intro}${connectForm(true)}<p role="status">Opening Garmin Connect. Sign in there and allow sharing with Peakfade. You come back to this page when you are done.</p><p class="fine">You sign in at Garmin and choose what to share there. Peakfade never sees your Garmin password.</p></section>`;
  if(g.state==='none')return `${head}${ui.connectError?`<p class="notice" role="alert"><strong>Garmin was not connected.</strong> ${e(ui.connectError)}</p>`:''}${intro}${facts([sends,cycleSends,['From','The day you connect. Earlier days are not sent.'],['Shown as','Garmin, once under the title of each screen with Garmin values']])}<p class="fine">Peakfade keeps one value per day for each measurement. Your own entries always count first.</p>${connectForm(false)}${error}<p class="fine">You sign in at Garmin and choose what to share there. Peakfade never sees your Garmin password.</p>${AI_LINE}</section>`;
  if(g.state==='disconnected')return `${head}<p class="garmin-state">Not connected</p>${ui.notice?`<p role="status">${e(ui.notice)}</p>`:''}${facts([['Disconnected',e(g.disconnected_at?when(g.disconnected_at,settings,now):'Not recorded')],['Kept in Peakfade',`${received} · ${tn('counts.cycle',g.cycles)}, all marked Garmin`]])}<p class="fine">These values stay your data until you delete them. To connect again, tick the box and choose Connect Garmin.</p><form data-form="garmin-connect">${consentBox(!!ui.consent)}${actions({disconnect:false,del:true,connect:ui.consent?true:'disabled'})}</form>${error}</section>`;
  if(g.state==='needs_reconnect')return `${head}<p class="garmin-state">Connect again</p><div class="notice" role="status"><p>Peakfade can no longer reach your Garmin account, so new values are not arriving.</p><p>Connect again to continue. Values already received stay.</p></div>${facts([['Source','Garmin'],['Connected',e(dayOf(g.connected_at,settings.timezone??'UTC'))],['Last received',e(g.last_received_at?lastReceived(g,settings,now):'Nothing yet')],['Received so far',received]])}${actions({again:true})}${error}</section>`;
  // Permissions not confirmed by Garmin yet: never shown as Paused, no cycle state claimed.
  if(g.state==='checking')return `${head}<p class="garmin-state">Checking what Garmin shares</p><p role="status">Garmin connected. Peakfade is checking with Garmin what you chose to share. Values Garmin sends meanwhile are kept and added once Garmin confirms.</p>${facts([['Source','Garmin'],['Connected',e(when(g.connected_at,settings,now))],['Last received',e(g.last_received_at?lastReceived(g,settings,now):'Nothing yet')],sends,['Keys and AI connections',`${g.shared_with?`Shared with ${g.shared_with} of ${g.grants}`:'Not shared with any'} · ${KEYS_LINK}`]])}${ui.mode==='disconnect'?disconnectConfirm():actions()}${error}</section>`;
  const newOne=!g.last_received_at;
  if(newOne&&g.state==='active')return `${head}<p class="garmin-state">Connected</p><p role="status">Garmin connected. Values arrive after your watch or scale next syncs with Garmin Connect.</p>${facts([['Source','Garmin'],['Connected',e(when(g.connected_at,settings,now))],['Last received','Nothing yet'],sends,['From','Today. Earlier days are not sent.'],['Keys and AI connections',`${g.shared_with?`Shared with ${g.shared_with} of ${g.grants}`:'Not shared with any'} · ${KEYS_LINK}`]])}${ui.mode==='disconnect'?disconnectConfirm():actions()}${error}${cycleSection(g,g.cycle==='on'?'on':g.cycle==='paused'?'paused':'not-shared',settings,now,count)}</section>`;
  const rows=[['Source','Garmin'],['Connected',e(dayOf(g.connected_at,settings.timezone??'UTC'))],['Last received',e(g.last_received_at?lastReceived(g,settings,now):'Nothing yet')],['Received so far',received],['Keys and AI connections',shared]];
  const cycle=cycleSection(g,g.cycle==='on'?'on':g.cycle==='paused'?'paused':'not-shared',settings,now,count);
  if(g.state==='paused')return `${head}<p class="garmin-state">Paused</p><div class="notice" role="status"><p>Garmin is not sharing health data with Peakfade at the moment. Sharing for Peakfade is turned off in Garmin Connect.</p><p>Turn it back on in Garmin Connect to continue. Values already received stay.</p></div>${facts(rows)}${ui.mode==='disconnect'?disconnectConfirm():actions()}${error}${cycle}</section>`;
  const note=`<p class="fine">Garmin sends new values after your watch or scale syncs. Days before ${e(dayOf(g.connected_at,settings.timezone??'UTC'))} are not sent.</p>`;
  return `${head}<p class="garmin-state">Connected</p>${facts(rows)}${note}${ui.mode==='disconnect'?disconnectConfirm():actions()}${error}${ui.mode==='disconnect'?'':cycle}</section>`;
}
const disconnectConfirm=()=>'<section class="notice garmin-confirm" role="region" aria-label="Confirm disconnecting Garmin"><p><strong>Disconnect Garmin?</strong></p><p>Peakfade stops receiving new values, including cycle data, and ends its access at Garmin. Values already received stay in Peakfade as your data, still marked Garmin.</p><p>To remove them too, use Delete my Garmin data.</p><div class="button-row"><button type="button" class="danger" data-garmin-confirm-disconnect>Disconnect Garmin</button><button type="button" data-garmin-cancel>Go back</button></div></section>';

export function renderGarminDeleteDialog(g,{staticOpen=false,connected=true,i18n}={}){
  const {tn}=counter(null,i18n);
  return `<dialog id="garmin-delete-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="garmin-delete-title" aria-describedby="garmin-delete-description"><form>
    <div class="dialog-heading"><h2 id="garmin-delete-title">Delete my Garmin data</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>
    <p id="garmin-delete-description">This removes every value Peakfade received from Garmin: ${tn('counts.dayOfValues',g.days)}, ${tn('counts.weight',g.weights)}, and ${tn('counts.cycle',g.cycles)} of cycle data. Copies of them in your change history are removed too.</p>
    <p>Your own entries and values from other sources stay.</p>
    ${connected?'<p>Your Garmin connection stays, so new days keep arriving. To stop them, disconnect Garmin.</p>':''}
    <p><a href="/api/export/data.json" download>Download your data first</a></p>
    <p class="fine">Cloudflare keeps a recovery history of the database for up to 30 days, so deleted values can remain there until it expires. Copies you have downloaded or that another service has received cannot be recalled.</p>
    <p>This cannot be undone.</p><label>Type DELETE to confirm<input name="confirmation" autocomplete="off" autocapitalize="off" spellcheck="false" required pattern="DELETE"></label>
    <p class="form-error" role="alert"></p><div class="button-row"><button type="button" data-action="close">Cancel</button><button type="submit" class="danger" disabled>Delete my Garmin data</button></div>
  </form></dialog>`;
}

// Keys and AI connections: ONE Garmin switch per key or connection.
const WHAT='your resting heart rate, overnight HRV, sleep and scale weight from Garmin, wellness signals based on them, and your cycle and pregnancy data from Garmin';
const TERMS="Peakfade's terms forbid using Garmin data, or chats based on it, to train or evaluate AI models or build knowledge bases.";
export function garminKeyControl(row,settings,{disabled=false}={}){
  const reads=!!row.can_read,shared=reads&&row.share_garmin?row.share_garmin_at:null;
  const state=!reads?'Needs Read. Garmin data is only ever read.':shared?`Shared since ${dayOf(shared,settings.timezone??'UTC')}`:'Not shared';
  return `<fieldset class="key-rights key-garmin"><legend>Garmin data for ${e(row.name)}</legend><label><input type="checkbox" name="share_garmin" data-key-garmin="${e(row.id)}"${shared?' checked':''}${reads&&!disabled?'':' disabled'}> Share Garmin data</label></fieldset><p class="fine key-garmin-state">${e(state)}</p>`;
}
export const GARMIN_CREATE=`<fieldset class="key-rights key-garmin"><legend>Garmin data</legend><label><input type="checkbox" name="share_garmin"> Share my Garmin data with this key</label></fieldset><p class="fine">Off unless you tick it, and it needs Read. Anything that uses this key, including an AI tool, then receives ${e(WHAT)}, each marked Garmin. ${e(TERMS)}</p>`;
export function garminKeyConfirm(name){
  return `<section class="notice key-garmin-confirm" role="region" aria-label="Confirm sharing Garmin data"><p><strong>Share Garmin data with ${e(name)}?</strong></p><p>${e(name)} will be able to read ${e(WHAT)}. Each value is marked Garmin, and ${e(name)} is asked to keep that.</p><p>${e(name)} processes what it receives under its own terms and may store it outside the EU. ${e(TERMS)}</p><p>You can turn this off at any time. Copies ${e(name)} already has are not removed.</p><div class="button-row"><button type="button" class="primary" data-key-action="confirm-garmin">Share Garmin data</button><button type="button" data-key-action="cancel-garmin">Go back</button></div></section>`;
}
export const GARMIN_LEAVES='<p>Garmin data, including cycle and pregnancy data, is included only for keys and AI connections where you turned on Share Garmin data. Values from Garmin are marked Garmin.</p>';
export function garminConsentFieldset(client){
  return `<fieldset><legend>Garmin data</legend><label class="oauth-check"><input type="checkbox" name="share_garmin" value="1"><span><strong>Share my Garmin data with ${e(client)}</strong> Resting heart rate, overnight HRV, sleep and scale weight, wellness signals based on them, and cycle and pregnancy data, all from Garmin. Needs Read.</span></label></fieldset><p class="fine">Off unless you tick it. ${e(client)} receives Garmin values marked Garmin and is asked to keep that. ${e(TERMS)} You can turn this off at any time in Peakfade Settings.</p>`;
}

// Women's Health displays, as context next to check-ins and side effects.
const CYCLE_NOTE='As recorded in Garmin Connect. Peakfade shows no fertile days or predictions. Cycle data never changes a wellness signal.';
const dayRecord=(data,d)=>(data.garmin_cycle_days??[]).find(r=>r.local_date===d)??null;
const pregnancyText=p=>`Pregnant · ${phaseLabel(p.phase_type)}${p.due_date?` · due date ${dateText(p.due_date)}`:''}`;
const updatedDay=(p,data)=>p.updated_date??(p.updated_at?localDate(p.updated_at,data.settings?.timezone??'UTC'):null);
export function renderCyclePanel(data,{now=Date.now(),i18n}={}){
  if(!hasCycle(data))return '';
  const owner=!data.view_context,today=localDate(now,data.settings?.timezone??'UTC'),{tn}=counter(data,i18n);
  const preg=data.garmin_pregnancy,cycles=[...(data.garmin_cycles??[])].sort((a,b)=>b.period_start_date.localeCompare(a.period_start_date));
  if(preg){const updated=updatedDay(preg,data);return `<section class="panel garmin-cycle" id="wellness-cycle" aria-labelledby="wellness-cycle-title"><h2 id="wellness-cycle-title">Pregnancy</h2>${facts([['Status','Pregnant'],['Phase',e(phaseLabel(preg.phase_type)||'Not recorded')],['Due date',e(preg.due_date?dateText(preg.due_date):'Not recorded')],...(updated?[['Last updated',e(dateText(updated))]]:[])])}<p class="fine">As recorded in Garmin Connect. Cycle days are not shown during a pregnancy. Cycle and pregnancy data never change a wellness signal.</p></section>`;}
  if(!cycles.length&&!(data.garmin_cycle_days??[]).length)return '';
  const now0=dayRecord(data,today),current=cycles[0],last=cycles.find(c=>c.cycle_length_days);
  const periodDays=current?(data.garmin_cycle_days??[]).filter(r=>r.cycle_id===current.id&&isPeriod(r)&&r.local_date<=today).map(r=>r.local_date):[];
  const span=periodDays.length?(periodDays[0].slice(5,7)===periodDays.at(-1).slice(5,7)?`${Number(periodDays[0].slice(-2))} to ${dateText(periodDays.at(-1),false)}`:`${dateText(periodDays[0],false)} to ${dateText(periodDays.at(-1),false)}`):'';
  const row=c=>`<article class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><p class="entry-subject">${c.cycle_length_days?tn('counts.day',c.cycle_length_days):now0&&now0.cycle_id===c.id?`Current cycle · day ${now0.day_in_cycle}`:'Current cycle'}</p><p class="entry-date">Started ${e(dateText(c.period_start_date))}${c.period_length_days?` · ${tn('counts.periodDay',c.period_length_days)}`:''}</p></div></div>${owner?`<div class="row-actions"><button type="button" data-cycle-delete="${e(c.id)}">Delete</button></div>`:''}</article>`;
  const rows=[['Today',now0&&now0.day_in_cycle?`Day ${now0.day_in_cycle} · Garmin's phase: ${e(phaseLabel(now0.phase_type)||'Not recorded')}`:'Not recorded'],
    ...(current?[['Period',`Started ${e(dateText(current.period_start_date))}${span?` · period days ${e(span)}`:''}`]]:[]),
    ...(last?[['Last cycle',`${tn('counts.day',last.cycle_length_days)} · ${e(dateText(last.period_start_date,false))} to ${e(dateText(addDays(last.period_start_date,last.cycle_length_days-1)))}`]]:[])];
  return `<section class="panel garmin-cycle" id="wellness-cycle" aria-labelledby="wellness-cycle-title"><h2 id="wellness-cycle-title">Menstrual cycle</h2>${facts(rows)}<p class="fine">${e(CYCLE_NOTE)} ${e(PHASE_NOTE)}</p>${cycles.length?`<h3>Cycles</h3><div class="entry-list-container"><div class="entry-list">${cycles.map(row).join('')}</div></div>`:''}</section>`;
}
// A Recap row beside the check-in rows: day in cycle and Garmin's phase per day.
export function renderCycleRow(data,p){
  if(!hasCycle(data))return '';
  const preg=data.garmin_pregnancy;
  if(preg)return `<section class="recap-metric measurement-metric cycle-metric"><h3>Pregnancy</h3><p class="fine">${e(pregnancyText(preg))}</p></section>`;
  if(!(data.garmin_cycle_days??[]).length)return '';
  const {days,today}=p,weekdays=recapGridHeadings(p),offset=recapGridOffset(p);
  const cells=days.map(d=>{
    const future=d>today,r=future?null:dayRecord(data,d),period=isPeriod(r);
    const status=future?'Not reached yet':r?`day ${r.day_in_cycle}, phase ${phaseLabel(r.phase_type)}${period?', period day':''}`:'Not recorded';
    const label=`${dateText(d,false)}: Menstrual cycle, ${status}. View day details.`;
    return `<button type="button" class="measurement-day${future?' future':!r?' missing':''}${period?' cycle-period':''}" data-recap-day="${d}" aria-haspopup="dialog" aria-label="${e(label)}"${d===today?' aria-current="date"':''}><span class="measurement-date" aria-hidden="true">${recapDayNumber(d,p)}${period?'<span class="cycle-mark"> ●</span>':''}</span><span aria-hidden="true">${r?.day_in_cycle?'Day '+r.day_in_cycle:''}</span><span class="cycle-phase" aria-hidden="true">${r?e(phaseLabel(r.phase_type)):''}</span></button>`;
  }).join('');
  return `<section class="recap-metric measurement-metric cycle-metric" aria-labelledby="cycle-row-title"><h3 id="cycle-row-title">Menstrual cycle</h3><p class="fine">Day in cycle and Garmin's phase · <span class="cycle-mark" aria-hidden="true">●</span> period day · as recorded in Garmin Connect, no predictions</p><div class="measurement-weekdays" aria-hidden="true">${weekdays.map(w=>'<span>'+w+'</span>').join('')}</div><div class="measurement-grid" role="group" aria-label="Menstrual cycle by day">${'<span aria-hidden="true"></span>'.repeat(offset)}${cells}</div></section>`;
}
export function renderCycleDay(data,d){
  if(!hasCycle(data))return '';
  const preg=data.garmin_pregnancy,say=counter(data),{t}=say,locale=data.settings?.locale,phase=type=>phaseLabel(type,say)||t('wellness.cycle.notRecorded');
  if(preg)return `<section class="cycle-details"><h3>${e(t('wellness.cycle.pregnancy'))}</h3>${facts([[t('wellness.cycle.source'),'Garmin'],[t('wellness.cycle.status'),e(t('wellness.cycle.pregnant'))],[t('wellness.cycle.phase'),e(phase(preg.phase_type))],[t('wellness.cycle.dueDate'),e(preg.due_date?dateText(preg.due_date,true,locale):t('wellness.cycle.notRecorded'))]])}<p class="fine">${e(t('wellness.cycle.notePregnancy'))}</p></section>`;
  const r=dayRecord(data,d);if(!r)return '';
  const cycle=(data.garmin_cycles??[]).find(c=>c.id===r.cycle_id);
  const period=isPeriod(r)&&cycle?t('wellness.cycle.periodDay',{date:dateText(cycle.period_start_date,true,locale)}):cycle?t('wellness.cycle.started',{date:dateText(cycle.period_start_date,true,locale)}):t('wellness.cycle.noStart');
  return `<section class="cycle-details"><h3>${e(t('wellness.cycle.title'))}</h3>${facts([[t('wellness.cycle.source'),'Garmin'],...(r.day_in_cycle?[[t('wellness.cycle.dayIn'),e(t('wellness.cycle.day',{day:r.day_in_cycle}))]]:[]),[t('wellness.cycle.phase'),say.th('wellness.cycle.estimate',{},{phase:phase(r.phase_type)})],[t('wellness.cycle.period'),e(period)]])}<p class="fine">${e(t('wellness.cycle.note'))}</p></section>`;
}

// Settings controller: connect, disconnect, Delete my Garmin data.
export function bindGarmin(root,{data,api,reload,current=()=>true,state}){
  const host=()=>root.querySelector('#garmin');if(!host())return;
  const redraw=()=>{const h=host();if(!h||!current())return;h.outerHTML=renderGarminSettings(data,{ui:state});bind();};
  const fail=error=>{state.error=error.message||'Garmin could not be changed. Reload and try again.';state.mode=null;redraw();};
  function bind(){
    const h=host();if(!h)return;
    const form=h.querySelector('[data-form="garmin-connect"]'),box=form?.querySelector('[name="garmin_consent"]');
    if(box)box.onchange=()=>{state.consent=box.checked;state.error='';redraw();};
    if(form)form.onsubmit=async event=>{
      event.preventDefault();if(!state.consent||state.mode==='connecting')return;
      state.mode='connecting';redraw();
      try{const result=await api('garmin/connect','POST',{consent:true});if(current())location.assign(result.authorize_url);}catch(error){fail(error);}
    };
    h.querySelector('[data-garmin-again]')?.addEventListener('click',async()=>{try{const result=await api('garmin/connect','POST',{consent:true});if(current())location.assign(result.authorize_url);}catch(error){fail(error);}});
    h.querySelector('[data-garmin-disconnect]')?.addEventListener('click',()=>{state.mode='disconnect';state.error='';redraw();});
    h.querySelector('[data-garmin-cancel]')?.addEventListener('click',()=>{state.mode=null;redraw();});
    h.querySelector('[data-garmin-confirm-disconnect]')?.addEventListener('click',async()=>{
      try{data.garmin=await api('garmin/disconnect','POST',{version:data.garmin.version});state.mode=null;state.notice='Garmin disconnected. Peakfade no longer receives values or has access at Garmin.';await reload();}catch(error){fail(error);}
    });
    h.querySelector('[data-garmin-delete]')?.addEventListener('click',()=>openDelete());
  }
  function openDelete(){
    const holder=document.createElement('div');holder.innerHTML=renderGarminDeleteDialog(data.garmin,{connected:CONNECTED_STATES.includes(data.garmin.state),i18n:data.i18n});
    const dialog=holder.firstElementChild;document.body.append(dialog);
    const input=dialog.querySelector('[name="confirmation"]'),submit=dialog.querySelector('[type="submit"]'),error=dialog.querySelector('[role="alert"]');
    input.oninput=()=>{submit.disabled=input.value!=='DELETE';};
    for(const b of dialog.querySelectorAll('[data-action="close"]'))b.onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.querySelector('form').onsubmit=async event=>{
      event.preventDefault();if(input.value!=='DELETE')return;submit.disabled=true;
      try{await api('garmin/delete-data','POST',{confirmation:'DELETE'});dialog.close();await reload();}catch(e2){error.textContent=e2.message;submit.disabled=false;}
    };
    dialog.showModal();
  }
  bind();
}
// Wellness: delete one cycle (owner only).
export function bindCycleDelete(root,{api,reload,current=()=>true}){
  for(const b of root.querySelectorAll('[data-cycle-delete]'))b.onclick=async()=>{
    if(!current())return;b.disabled=true;
    try{await api('garmin-cycles/'+encodeURIComponent(b.dataset.cycleDelete),'DELETE');await reload();}catch{b.disabled=false;}
  };
}
// Errors from Garmin's redirect back (hash route), shown on the Settings section.
export function callbackMessage(hash){
  if(hash==='#settings/garmin-error')return 'Sharing was not allowed at Garmin, or the request expired. Nothing was saved. You can try again.';
  if(hash==='#settings/garmin-linked')return 'This Garmin account is already connected to another Peakfade account. Nothing was saved.';
  return '';
}
