import { keepMg, escapeHTML as e } from './chart.js';
import { readableZone } from './entry-time.js';
import { formatClock,formatDay,dateFormat } from './time.js';
import { i18nOf } from './i18n/labels.js';
import { english } from './i18n/translator.js';
import { occurrences } from './planner.js';
import { BRAND } from './brand.js';
import { medicationUnit } from './catalog.js';
import { doseComponents } from './composition.js';
import { reminderPreferences,neutralReminder,pushBody,reminderWords,REMINDER_WORDS } from './reminders.js';
import { errorText } from './session.js';
// i18n-4-2b: the server's refusals on this panel are said by their codes (session.js errorText).
// i18n-3-8: Settings > Reminders says its words through the catalog (settings.reminders.*), in the
// translator the loaded data carries; without one they are English. What a reminder itself says (the
// push text, the email's subject, text and link in the preview) is push and email: round 4.
export const REMINDER_UNCONFIRMED=english.t('settings.reminders.unconfirmed');
// The extra reminder comes this long after the planned time (AGAIN_MS in
// server/reminders.js; a test keeps the two equal).
export const PREVIEW_AGAIN_MS=2*60*60*1000;
export const PREVIEW_DAYS=60;
const LEADS=[[0,'settings.reminders.lead.atTime'],[15,'settings.reminders.lead.minutes15'],[60,'settings.reminders.lead.hour1']];
const CHANNELS=[['push','settings.reminders.channel.push'],['email','settings.reminders.channel.email'],['both','settings.reminders.channel.both']];
const OFF=Object.freeze({state:'off',message:english.t('settings.reminders.push.off')});
const LOGO=BRAND.logo.replace('width="36" height="36"','width="32" height="32"');
const checked=value=>value?' checked':'';
const options=(values,current,{t})=>values.map(([value,key])=>`<option value="${value}"${value===current?' selected':''}>${e(t(key))}</option>`).join('');
const strong={b:html=>`<strong>${html}</strong>`};
// Another push device by the browser family the server names it with (reminders.js PUSH_DEVICE_LABELS
// in English, which the catalog equals); an unknown code reads as another browser.
const DEVICE_KINDS=Object.freeze({google:'settings.reminders.kind.google',mozilla:'settings.reminders.kind.mozilla',apple:'settings.reminders.kind.apple',microsoft:'settings.reminders.kind.microsoft',other:'settings.reminders.kind.other'});
const deviceName=(kind,{t})=>t(DEVICE_KINDS[Object.hasOwn(DEVICE_KINDS,kind)?kind:'other']);
const toggle=(name,label,value,field='')=>`<label class="reminder-check"><input type="checkbox" name="${name}"${checked(value)}${field?` data-reminder-field="${field}"`:''}> <span>${label}</span></label>`;
// Each preference saves on its own; its "Saved" and its error sit right below it.
const note=key=>`<p class="reminder-saved" role="status" aria-live="polite" data-reminder-saved="${key}"></p><p class="form-error" role="alert" data-reminder-error="${key}"></p>`;
const currentPlans=(data,now)=>(data.plans??[]).filter(p=>p.valid_until_at?Date.parse(p.valid_until_at)>now:p.active);
const planOn=(state,id)=>state.plans?.find(p=>p.plan_id===id)?.enabled??1;
const medicineName=(data,id)=>data.choices?.find(c=>c.id===id)?.name??id;
function planRow(data,state,plan,{th}) {
  const settings=data.settings??{},zone=plan.timezone&&plan.timezone!==settings.timezone?readableZone(plan.timezone):'';
  const time=formatClock(Date.parse('2000-01-01T'+plan.local_time+':00Z'),{timezone:'UTC',time_format:settings.time_format,locale:settings.locale});
  const date=dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},settings.locale).format(new Date(plan.start_date+'T12:00:00Z'));
  const when=zone?th('settings.reminders.planZone',{},{time,zone,date}):th('settings.reminders.plan',{},{time,date});
  return `<div class="reminder-plan" data-plan-id="${e(plan.id)}">${toggle('enabled',`${e(keepMg(medicineName(data,plan.medication_id)))}<small>${when}</small>`,planOn(state,plan.id))}<p class="reminder-saved" role="status" aria-live="polite"></p><p class="form-error" role="alert"></p></div>`;
}
// This device's push block, shown while Push is chosen. A warning (bold
// problem, then what happens and what to do) appears only when something is on.
function renderDevice(state,p,device,{th,tn}) {
  const warn=Boolean(p.enabled||p.coach_changes||p.supply_low),both=p.channel==='both';
  const others=Math.max(0,(state.devices?.length??0)-(device.state==='on'?1:0));
  const other=e(tn('counts.otherDevice',others)),still=th('settings.reminders.device.emailStill');
  const box=(warning,html)=>`<div class="reminder-device${warning?' reminder-warning':''}">${html}</div>`;
  const error='<p class="form-error" role="alert" data-reminder-error="device"></p>';
  const button=(label,primary=false)=>`<button${primary?' class="primary"':''} type="button" data-reminder-device="${device.state==='on'?'off':'on'}">${label}</button>`;
  if(!state.vapid_public_key)return box(warn,`<p>${th('settings.reminders.device.notSetUp',strong)} ${both?still:th('settings.reminders.device.chooseEmail')}</p>`);
  if(device.state==='on')return box(false,`<p>${th('settings.reminders.device.on',strong)}</p>${button(th('settings.reminders.device.turnOff'))}${error}`);
  if(device.state==='denied')return box(warn,`<p>${th('settings.reminders.device.blocked',strong)} ${others?other:both?still:th('settings.reminders.device.allowOrEmail')}</p>${others||both?`<p class="fine">${th('settings.reminders.device.allowHere')}</p>`:''}`);
  if(device.state==='unavailable')return box(warn,device.reason==='home-screen'?`<p>${th('settings.reminders.device.homeScreen',strong)}</p>`
    :`<p>${th('settings.reminders.device.notWorking',strong)} ${others?other:both?still:th('settings.reminders.device.emailOrOther')}</p>`);
  if(!warn)return box(false,`<p>${th('settings.reminders.device.off',strong)}</p>${button(th('settings.reminders.device.turnOn'))}${error}`);
  return box(true,`<p>${th('settings.reminders.device.notOn',strong)} ${others?other:both?still:th('settings.reminders.device.nothingReaches')}</p>${button(th('settings.reminders.device.turnOn'),true)}${error}<p class="fine">${th('settings.reminders.device.browserAsks')}</p>`);
}
// The account's other push devices, named by the browser family the server
// derives from the push service and the date added. They are the devices the
// sentence above counts: this device, while on, keeps its own button instead.
const otherDevices=(state,device)=>(state.device_list??[]).filter(d=>!(device.state==='on'&&d.id===device.id));
const addedOn=(at,settings)=>{
  const time=typeof at==='number'?at:typeof at==='string'?Date.parse(at):NaN;
  return Number.isFinite(time)?dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:settings.timezone},settings.locale).format(new Date(time)):'';
};
function otherDeviceRow(d,settings,i18n) {
  const {t,th}=i18n,name=deviceName(d.kind,i18n),date=addedOn(d.created_at,settings);
  return `<li class="reminder-other" data-push-device="${e(d.id)}"><div class="reminder-other-row"><span>${e(date?t('settings.reminders.deviceAdded',{name,date}):name)}</span><button type="button" data-reminder-remove="${e(d.id)}" aria-label="${e(date?t('settings.reminders.removeAdded',{name,date}):t('settings.reminders.removeDevice',{name}))}">${th('common.remove')}</button></div><p class="reminder-saved" role="status" aria-live="polite"></p><p class="form-error" role="alert"></p></li>`;
}
function renderOthers(state,device,settings,i18n) {
  const list=otherDevices(state,device),{th}=i18n;
  if(!state.vapid_public_key||!list.length)return '';
  return `<div class="reminder-others"><h4>${th('settings.reminders.otherDevices')}</h4><ul class="reminder-other-list">${list.map(d=>otherDeviceRow(d,settings,i18n)).join('')}</ul><p class="fine">${th('settings.reminders.removeNote')}</p></div>`;
}
// The device box's first paragraph carries the other-devices sentence. When only
// that paragraph changes, its text is replaced and this device's button stays.
const MESSAGE=/^(<div class="[^"]*"><p>)([\s\S]*?)(<\/p>[\s\S]*)$/;
function patchMessage(slot,before='',after='') {
  const a=MESSAGE.exec(before),b=MESSAGE.exec(after),p=slot.querySelector?.('.reminder-device>p');
  if(!a||!b||!p||a[1]!==b[1]||a[3]!==b[3])return false;
  p.innerHTML=b[2];return true;
}
const limitNotice=(state,p,{th})=>state.email_capped&&p.channel!=='push'?`<p class="notice" role="status">${th('settings.reminders.emailLimit')}${p.channel==='both'?' '+th('settings.reminders.pushKeeps'):''}</p>`:'';
function nextReminder(data,p,now) {
  const state=data.reminders??{},lead=p.lead_minutes*60000;
  const ids=new Set(currentPlans(data,now).filter(plan=>planOn(state,plan.id)).map(plan=>plan.id));
  if(!ids.size)return null;
  // The same occurrences the scheduler reminds about: planned, not logged, with a time.
  return occurrences(data,now,now+lead+PREVIEW_DAYS*86400000).find(o=>ids.has(o.plan_id)&&o.status==='planned'&&!o.logged_jab_id&&o.at!=null&&o.at-lead>=now)??null;
}
// The exact texts the next reminder would carry: pushMessage's body and reminderEmail's subject, message and link.
// i18n-4-3: in the account's saved language (data.language, from the bootstrap; English for none), as the server sends
// them; texts lets a test supply another language through the same choice.
export function reminderPreview(data,prefs,now=Date.now(),texts=REMINDER_WORDS) {
  const p=reminderPreferences(prefs),settings=data.settings??{},next=nextReminder(data,p,now),medicine=next?medicineName(data,next.medication_id):'';
  const language=data.language??null,words=reminderWords(language,texts);
  return {next:next&&{plan_id:next.plan_id,medicine,at:next.at,due:next.at-p.lead_minutes*60000,again:p.again?next.at+PREVIEW_AGAIN_MS:null},
    // dose-text-1: a combination plan's preview states its pen's pair, as the server's push does.
    push:pushBody({kind:'reminder',dose:next?.dose,scheduled_at:next?.at},p,next?{medicine,dose_unit:medicationUnit(data,next),time_format:settings.time_format,timezone:next.timezone,language,texts,parts:doseComponents(data,next.medication_id).length||1}:{language,texts}),
    email:{subject:words.subject,body:neutralReminder('reminder',p,language,texts),link:words.open}};
}
function renderPreview(data,p,now,{t,th},texts) {
  const settings=data.settings??{},v=reminderPreview(data,p,now,texts),n=v.next,lead=LEADS.find(([minutes])=>minutes===p.lead_minutes)?.[1];
  const lock=`<div class="lock-note">${LOGO}<div><p class="lock-head"><strong>Peakfade</strong>${n?`<span>${e(formatClock(n.due,settings))}</span>`:''}</p><p>${e(keepMg(v.push))}</p></div></div>`;
  const mail=`<div class="mail-note"><p><strong>${e(v.email.subject)}</strong></p><p>${e(v.email.body)}</p><p><span class="mail-link">${e(v.email.link)}</span></p></div>`;
  const day=n&&formatDay(n.due,settings,now,true),time=n&&formatClock(n.due,settings),medicine=n&&keepMg(n.medicine);
  const when=n?(p.lead_minutes?th('settings.reminders.nextLead',{},{day,time,medicine,lead:t(lead)}):th('settings.reminders.next',{},{day,time,medicine}))+(n.again?' '+th('settings.reminders.again',{},{time:formatClock(n.again,settings)}):''):th('settings.reminders.none',{},{days:PREVIEW_DAYS});
  if(p.channel==='email')return `${mail}<p class="fine">${th('settings.reminders.emailNeutral')} ${when}</p>`;
  if(p.channel==='push')return `${lock}<p class="fine">${when}${n?' '+th('settings.reminders.exactPhone'):''}</p>`;
  return `<p class="preview-label">${th('settings.reminders.channel.push')}</p>${lock}<p class="preview-label">${th('settings.reminders.channel.email')}</p>${mail}<p class="fine">${when}${n?' '+th('settings.reminders.exactBoth'):''}</p>`;
}
const slotParts=(data,p,now,i18n=i18nOf(data))=>{const state=data.reminders??{},device=data.reminder_device??OFF;return {device:p.channel==='email'?'':renderDevice(state,p,device,i18n),
  devices:p.channel==='email'?'':renderOthers(state,device,data.settings??{},i18n),limit:limitNotice(state,p,i18n),preview:renderPreview(data,p,now,i18n)};};
export function renderReminders(data,{now=Date.now(),i18n=i18nOf(data)}={}) {
  if(data.view_context)return '';
  const state=data.reminders??{},{th}=i18n,title=th('settings.reminders.title');
  if(state.loading)return `<section class="panel reminders-panel" id="reminders" aria-busy="true"><h2>${title}</h2><p class="muted" role="status">${th('common.loading')}</p></section>`;
  if(state.error)return `<section class="panel reminders-panel" id="reminders"><h2>${title}</h2>
    <p role="alert">${e(state.error)}</p><button type="button" data-reminder-reload>${th('settings.reminders.reload')}</button><p class="fine" data-reminder-status role="status"></p></section>`;
  const p=reminderPreferences(state.preferences),parts=slotParts(data,p,now,i18n),plans=currentPlans(data,now);
  // The other-devices slot exists while the account has another device, so it
  // shows and hides in place with Push; its Saved line stays after the last row goes.
  const others=otherDevices(state,data.reminder_device??OFF).length?`<div data-reminder-slot="devices">${parts.devices}</div><p class="reminder-saved" role="status" aria-live="polite" data-reminder-saved="devices"></p>`:'';
  const small={small:html=>`<small>${html}</small>`};
  return `<section class="panel reminders-panel" id="reminders"><h2>${title}</h2>
    <div class="reminder-form">
      <div class="reminder-group"><h3>${th('settings.reminders.howNotified')}</h3>
        <label>${th('settings.reminders.sendBy')}<select name="channel" data-reminder-field="channel">${options(CHANNELS,p.channel,i18n)}</select></label>${note('channel')}
        <p class="fine">${th('settings.reminders.channelNote')}</p>
        <div data-reminder-slot="device">${parts.device}</div>${others}<div data-reminder-slot="limit">${parts.limit}</div>
      </div>
      <div class="reminder-group"><h3>${th('settings.reminders.doses')}</h3>
        ${toggle('enabled',th('settings.reminders.remind'),p.enabled,'enabled')}${note('enabled')}
        <div data-reminder-dose${p.enabled?'':' hidden'}>
          <label>${th('settings.reminders.when')}<select name="lead_minutes" data-reminder-field="lead_minutes">${options(LEADS,p.lead_minutes,i18n)}</select></label>${note('lead_minutes')}
          ${toggle('again',th('settings.reminders.again2h'),p.again,'again')}${note('again')}
          <div id="reminder-plans"><h4>${th('settings.reminders.plans')}</h4>${plans.map(plan=>planRow(data,state,plan,i18n)).join('')}<p class="fine">${th(plans.length?'settings.reminders.plansNote':'settings.reminders.noPlans')}</p></div>
          <h4>${th('settings.reminders.whatItSays')}</h4>
          <div data-reminder-details${p.channel==='email'?' hidden':''}>${toggle('full_details',th('settings.reminders.fullDetails'),p.full_details,'full_details')}<p class="fine">${th('settings.reminders.pushOnly')}</p>${note('full_details')}</div>
          <div class="reminder-preview" data-reminder-slot="preview">${parts.preview}</div>
        </div>
      </div>
      <div class="reminder-group"><h3>${th('settings.reminders.other')}</h3>
        <p class="fine">${th('settings.reminders.otherNote')}</p>
        ${toggle('coach_changes',th('settings.reminders.coachChanges',small),p.coach_changes,'coach_changes')}${note('coach_changes')}
        ${toggle('supply_low',th('settings.reminders.supplyLow',small),p.supply_low,'supply_low')}${note('supply_low')}
      </div>
    </div></section>`;
}
export function pushAvailability(scope=globalThis,{t}=english) {
  const nav=scope.navigator,iphone=/iPhone|iPad|iPod/.test(nav?.userAgent??'')||nav?.platform==='MacIntel'&&nav?.maxTouchPoints>1;
  if(iphone&&!nav?.standalone&&!scope.matchMedia?.('(display-mode: standalone)')?.matches)return {state:'unavailable',reason:'home-screen',message:t('settings.reminders.push.homeScreen')};
  if(!scope.isSecureContext||!nav?.serviceWorker||!scope.PushManager||!scope.Notification)return {state:'unavailable',reason:'browser',message:t('settings.reminders.push.browser')};
  if(scope.Notification.permission==='denied')return {state:'denied',message:t('settings.reminders.push.denied')};
  return {state:'off',message:t('settings.reminders.push.off')};
}
const DEVICE_KEY='peakfade.push-device';
let memoryDevice='';
const deviceId=scope=>{try{return scope.localStorage?.getItem(DEVICE_KEY)??memoryDevice;}catch{return memoryDevice;}};
const remember=(scope,id)=>{memoryDevice=id;try{if(id)scope.localStorage?.setItem(DEVICE_KEY,id);else scope.localStorage?.removeItem(DEVICE_KEY);}catch{/* In-memory state still works. */}};
export async function readPushDevice(state,scope=globalThis,i18n=english) {
  const available=pushAvailability(scope,i18n);if(available.state!=='off')return available;
  const registration=await scope.navigator.serviceWorker.getRegistration('/'),sub=await registration?.pushManager?.getSubscription(),id=deviceId(scope);
  // The id keeps this device out of the list of other devices.
  return sub&&state.devices?.includes(id)?{state:'on',message:i18n.t('settings.reminders.push.on'),id}:available;
}
export async function removeDevicePush(api,scope=globalThis) {
  const id=deviceId(scope);if(id)await api('push-subscriptions/'+encodeURIComponent(id),'DELETE');
  await clearLocalPush(scope);
}
export async function clearLocalPush(scope=globalThis) {
  remember(scope,'');
  try{const registration=await scope.navigator?.serviceWorker?.getRegistration('/');const sub=await registration?.pushManager?.getSubscription();await sub?.unsubscribe();}catch{/* Server deletion remains authoritative. */}
}
export async function enableDevicePush(state,api,scope=globalThis,current=()=>true,i18n=english) {
  const available=pushAvailability(scope,i18n);if(available.state!=='off')throw new Error(available.message);
  // Called directly from the user's click, before any other asynchronous work.
  const permission=await scope.Notification.requestPermission();
  if(permission!=='granted')throw new Error(i18n.t('settings.reminders.push.notGranted'));
  if(!current())return;
  const registration=await scope.navigator.serviceWorker.getRegistration('/');
  if(!registration?.active)throw new Error(i18n.t('settings.reminders.push.preparing'));
  let sub=await registration.pushManager.getSubscription();
  if(sub){await removeDevicePush(api,scope);sub=null;}
  const key=Uint8Array.from(atob(state.vapid_public_key.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  sub=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  if(!current()){await sub.unsubscribe();return;}
  const result=await api('push-subscriptions','POST',sub.toJSON());if(current())remember(scope,result.id);
}
// Every reminder write on the page goes through one queue, also across
// redraws: a save starts only after the previous one has settled, and builds
// its body when it starts, from the values the server last confirmed.
const writes={queue:Promise.resolve(),paint:null};
const enqueue=task=>(writes.queue=writes.queue.then(task).catch(()=>{}));
// After an unknown outcome nothing more is sent until fresh state is loaded.
const unconfirmed=new WeakMap();
// A control's status line: "Saving…", "Saved" or nothing. Which lines say it was saved is kept
// here, never read back from the word.
const SAVE_KEYS={saving:'common.saving',saved:'settings.reminders.saved'},confirmed=new WeakSet();
const showSave=(line,state='',{t}=english)=>{line.textContent=Object.hasOwn(SAVE_KEYS,state)?t(SAVE_KEYS[state]):'';if(state==='saved')confirmed.add(line);else confirmed.delete(line);};
// A refusal from the server (4xx) means nothing was saved; anything else may have been.
const refused=error=>Number.isInteger(error?.status)&&error.status>=400&&error.status<500;
export function bindReminders(root,{data,api,reload,current=()=>true,scope=globalThis,now=()=>Date.now()}) {
  if(data.view_context)return;
  const panel=root.querySelector('#reminders');if(!panel)return;
  const retry=panel.querySelector('[data-reminder-reload]');if(retry)retry.onclick=()=>current()&&reload();
  const state=data.reminders;if(!state||state.error||state.loading)return;
  const i18n=i18nOf(data),UNCONFIRMED=i18n.t('settings.reminders.unconfirmed'),say=(line,word='')=>showSave(line,word,i18n);
  if(!unconfirmed.has(state))unconfirmed.set(state,{preferences:false,plans:new Set(),devices:new Set()});
  const stop=unconfirmed.get(state),pending=new Map(),shown=new Map();
  const find=(attr,key)=>panel.querySelector(`[${attr}="${key}"]`);
  const tell=(key,state,error='')=>{const s=find('data-reminder-saved',key),a=find('data-reminder-error',key);if(s)say(s,state);if(a)a.textContent=error;};
  // One "Saved" at a time: a newer confirmation replaces the older ones.
  const clearSaved=()=>{for(const s of panel.querySelectorAll('.reminder-saved'))if(confirmed.has(s))say(s);};
  const fields=[...panel.querySelectorAll('[data-reminder-field]')];
  const read=c=>c.type==='checkbox'?(c.checked?1:0):c.name==='lead_minutes'?Number(c.value):c.value;
  const write=(c,v)=>{if(c.type==='checkbox')c.checked=v===1;else if(c.value!==String(v))c.value=String(v);};
  const bindDevice=()=>{
    const button=panel.querySelector('[data-reminder-device]');if(!button)return;
    button.onclick=async()=>{
      if(!current()||button.disabled)return;button.disabled=true;
      const error=find('data-reminder-error','device');if(error)error.textContent='';
      try{
        // Called directly from the click, so the browser can ask for permission.
        if(button.dataset.reminderDevice==='on')await enableDevicePush(state,api,scope,current,i18n);else await removeDevicePush(api,scope);
        await writes.queue;
        if(current()){await reload();root.querySelector?.('[data-reminder-device]')?.focus?.();}
      }catch(failure){if(current()&&error)error.textContent=errorText(failure,i18n);}
      finally{if(current())button.disabled=false;}
    };
  };
  // Remove on another device: one DELETE in the same queue, saved like any
  // other control. After success only its row leaves and the device sentence
  // updates; the other rows, this device's button and every field stay.
  const removing=new Set();
  const deviceRow=id=>[...panel.querySelectorAll('[data-push-device]')].find(r=>r.dataset.pushDevice===id)??null;
  const rowNote=r=>({status:r?.querySelector('[role="status"]'),error:r?.querySelector('[role="alert"]')});
  const dropRow=id=>{
    const r=deviceRow(id),parts=slotParts(data,reminderPreferences(state.preferences),now()),active=scope.document?.activeElement;
    const buttons=[...panel.querySelectorAll('[data-reminder-remove]')],at=buttons.findIndex(b=>r?.contains?.(b));
    const focused=at>=0&&Boolean(active&&r.contains?.(active));
    // While other rows remain, the list slot keeps them; an empty list is cleared by paint.
    if(r&&parts.devices){r.remove();shown.set('devices',parts.devices);}
    const device=find('data-reminder-slot','device');
    if(device&&patchMessage(device,shown.get('device'),parts.device))shown.set('device',parts.device);
    return {focused,next:parts.devices?buttons[at+1]??buttons[at-1]:null};
  };
  const removeOther=id=>{
    if(!current()||removing.has(id))return writes.queue;
    removing.add(id);
    const shownNote=rowNote(deviceRow(id));if(shownNote.status)say(shownNote.status,'saving');if(shownNote.error)shownNote.error.textContent='';
    return enqueue(async()=>{
      let saved=false,message='';
      try{
        if(!current())return;
        if(stop.devices.has(id)){message=UNCONFIRMED;return;}
        await api('push-subscriptions/'+encodeURIComponent(id),'DELETE');
        if(!current())return;
        state.devices=(state.devices??[]).filter(d=>d!==id);state.device_list=(state.device_list??[]).filter(d=>d.id!==id);saved=true;
      }catch(failure){
        if(!current()||failure?.stale)return;
        if(refused(failure))message=errorText(failure,i18n);else{stop.devices.add(id);message=UNCONFIRMED;}
      }finally{
        removing.delete(id);
        if(current()){
          let moved=null;
          if(saved){clearSaved();tell('devices','saved');moved=dropRow(id);}
          else{const n=rowNote(deviceRow(id));if(n.status)say(n.status);if(n.error)n.error.textContent=message;}
          repaint();
          if(moved?.focused)(moved.next??panel.querySelector('[data-reminder-device]')??find('data-reminder-field','channel'))?.focus?.();
        }
      }
    });
  };
  const bindRemove=()=>{for(const button of panel.querySelectorAll('[data-reminder-remove]'))button.onclick=()=>removeOther(button.dataset.reminderRemove);};
  // Show what is confirmed without redrawing the controls, so focus stays put.
  const paint=()=>{
    if(!current())return;
    const p=reminderPreferences(state.preferences);
    // A refused change returns to its confirmed value; after an unknown outcome
    // the controls keep what the person chose, next to the error.
    if(!stop.preferences)for(const c of fields)if(!pending.get(c.dataset.reminderField))write(c,p[c.dataset.reminderField]);
    const dose=panel.querySelector('[data-reminder-dose]'),details=panel.querySelector('[data-reminder-details]');
    if(dose)dose.hidden=!p.enabled;if(details)details.hidden=p.channel==='email';
    for(const [name,html] of Object.entries(slotParts(data,p,now()))){
      const slot=find('data-reminder-slot',name);if(!slot||shown.get(name)===html)continue;
      const active=scope.document?.activeElement,inside=Boolean(active&&slot.contains?.(active));
      slot.innerHTML=html;shown.set(name,html);
      if(name==='device'){bindDevice();if(inside)slot.querySelector('[data-reminder-device]')?.focus?.();}
      if(name==='devices'){
        bindRemove();
        if(inside){const buttons=[...slot.querySelectorAll('[data-reminder-remove]')];(buttons.find(b=>b.dataset.reminderRemove===active.dataset?.reminderRemove)??buttons[0])?.focus?.();}
      }
    }
  };
  for(const [name,html] of Object.entries(slotParts(data,reminderPreferences(state.preferences),now())))shown.set(name,html);
  writes.paint=paint;bindDevice();bindRemove();
  const repaint=()=>{paint();if(writes.paint!==paint)writes.paint?.();};
  for(const control of fields)control.addEventListener('change',()=>{
    const key=control.dataset.reminderField,value=read(control);
    if(!current())return writes.queue;
    pending.set(key,(pending.get(key)??0)+1);tell(key,'saving');
    return enqueue(async()=>{
      let saved='',error='';
      try{
        if(!current())return;
        if(stop.preferences){error=UNCONFIRMED;return;}
        // PUT /reminders replaces every field: send the confirmed set plus this one change.
        const body={...reminderPreferences(state.preferences),[key]:value};
        const result=await api('reminders','PUT',body);
        if(!current())return;
        Object.assign(state,result?.preferences?result:{preferences:body});saved='saved';
      }catch(failure){
        if(!current()||failure?.stale)return;
        if(refused(failure))error=errorText(failure,i18n);else{stop.preferences=true;error=UNCONFIRMED;}
      }finally{
        pending.set(key,pending.get(key)-1);
        if(current()){
          if(saved)clearSaved();
          if(error)tell(key,'',error);else if(!pending.get(key))tell(key,saved);
          repaint();
        }
      }
    });
  });
  for(const row of panel.querySelectorAll('[data-plan-id]')){
    const input=row.querySelector('input'),status=row.querySelector('[role="status"]'),error=row.querySelector('[role="alert"]'),id=row.dataset.planId;
    let waiting=0;
    input.addEventListener('change',()=>{
      if(!current())return writes.queue;
      const enabled=input.checked?1:0;waiting++;say(status,'saving');error.textContent='';
      return enqueue(async()=>{
        let saved=false;
        try{
          if(!current())return;
          if(stop.plans.has(id)){say(status);error.textContent=UNCONFIRMED;return;}
          await api('plan-reminders/'+encodeURIComponent(id),'PUT',{enabled});
          if(!current())return;
          const setting=state.plans?.find(p=>p.plan_id===id);if(setting)setting.enabled=enabled;saved=true;
        }catch{if(current()){stop.plans.add(id);say(status);error.textContent=UNCONFIRMED;}}
        finally{
          waiting--;
          if(current()&&saved){if(!waiting){clearSaved();say(status,'saved');}repaint();}
        }
      });
    });
  }
}
