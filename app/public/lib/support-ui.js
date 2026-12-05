import { escapeHTML as e } from './chart.js';
import { numberFormat } from './time.js';
import { SHELL_VERSION } from './shell-cache.js';
import { english } from './i18n/translator.js';
import { errorText } from './session.js';
import { SUPPORT_TOPICS, TIP_URL, externalLink, supportProblem } from './support.js';

// i18n-3-9: the Support page says its words through the catalog (settings.support.*), in the translator passed
// as option i18n; without one they are English. The topics, refusals and app details line are named by their
// codes: support.js keeps their English for the server and the support emails.
// i18n-4-2: the server's own refusals (the 429 at the message limit, a 400 or 409) are said by their codes
// (session.js errorText); the demo account's refusal here is the support one.
const SUPPORT_REFUSALS = Object.freeze({demo_restricted:'errors.server.demoSupport'});
const TOPIC_KEYS = Object.freeze({feature:'settings.support.topic.feature',bug:'settings.support.topic.bug',privacy:'settings.support.topic.privacy',general:'settings.support.topic.general'});
const PROBLEM_KEYS = Object.freeze({topic:'settings.support.problem.topic',short:'settings.support.problem.short',long:'settings.support.problem.long',null:'settings.support.problem.null'});
// The stored values of the app details that are words: the rest are names, numbers and a zone.
const DETAIL_WORDS = Object.freeze({'Unknown browser':'settings.support.details.unknownBrowser','Unknown OS':'settings.support.details.unknownOs',
  'installed app':'settings.support.details.installed','browser tab':'settings.support.details.browserTab',light:'settings.support.details.light',dark:'settings.support.details.dark'});
// support.js appDetailsText, as the person reads it; the support email keeps support.js's English.
export function detailsText(d, {t} = english) {
  const word = value => Object.hasOwn(DETAIL_WORDS, value) ? t(DETAIL_WORDS[value]) : value;
  return t('settings.support.details.line', {version:d.app_version,browser:`${word(d.browser)}${d.browser_version ? ' '+d.browser_version : ''}`,os:word(d.os),
    width:d.screen_width,height:d.screen_height,mode:word(d.display_mode),theme:word(d.theme),zone:d.timezone});
}
const lengthText = (length, {t, locale}) => t('settings.support.count', {count:numberFormat(undefined, locale).format(length)});

// Read only the permitted device fields, never the bootstrap/account object.
// No raw user agent, model, URL, locale, identifiers or health fields are kept.
export function collectAppDetails({userAgent='',screen={},installed=false,theme='light',timezone='UTC'}={}) {
  const browsers=[['Firefox',/(?:Firefox|FxiOS)\/([\d.]+)/],['Edge',/(?:Edg|EdgA|EdgiOS)\/([\d.]+)/],['Opera',/(?:OPR|OPiOS)\/([\d.]+)/],['Samsung Internet',/SamsungBrowser\/([\d.]+)/],['Chrome',/(?:Chrome|CriOS)\/([\d.]+)/],['Safari',/Version\/([\d.]+).*Safari/]];
  const found=browsers.map(([name,re])=>[name,userAgent.match(re)?.[1]]).find(([,version])=>version);
  const os=/Android/.test(userAgent)?'Android':/iPhone|iPad|iPod/.test(userAgent)?'iOS':/Windows/.test(userAgent)?'Windows':/CrOS/.test(userAgent)?'ChromeOS':/Macintosh|Mac OS X/.test(userAgent)?'macOS':/Linux/.test(userAgent)?'Linux':'Unknown OS';
  const size=value=>Number.isInteger(value)&&value>=0&&value<=32768?value:0;
  return {app_version:SHELL_VERSION,browser:found?.[0]??'Unknown browser',browser_version:found?.[1]??'',os,
    screen_width:size(screen.width),screen_height:size(screen.height),display_mode:installed?'installed app':'browser tab',theme:theme==='dark'?'dark':'light',timezone};
}
export const newSupportDraft = () => ({topic:'',message:'',includeDetails:false,details:null,request:null,saved:null,error:'',busy:false,uncertain:false});
export function renderSupport(email,state=newSupportDraft(),{i18n=english}={}) {
  const saved=state.saved,status=saved?.email_state,{t,th}=i18n;
  const contact=`<p class="fine support-contact">${th('settings.support.preferEmail',{link:html=>`<a href="mailto:support@peakfade.com">${html}</a>`},{address:'support@peakfade.com'})}</p><p class="fine">${th('settings.support.noRestore')}</p>`;
  let content;
  if(saved){
    const text=status==='sent'?t(saved.copy_sent?'settings.support.sentCopy':'settings.support.sent',{email}):status==='failed'?t('settings.support.failed'):t('settings.support.wait');
    content=`<section class="panel support-result"><p role="status" tabindex="-1" data-support-result>${e(text)}</p><p class="form-error" role="alert">${e(state.error)}</p><div class="button-row">${status==='sent'?`<button type="button" data-support-new>${th('settings.support.another')}</button>`:`<button type="button" class="primary" data-support-retry${state.busy?' disabled':''}>${th(state.busy?'settings.support.sending':'settings.support.tryAgain')}</button>`}</div></section>`;
  }else{
    const length=Array.from(state.message.trim()).length,locked=state.busy||state.uncertain;
    content=`<section class="panel"><p class="support-reply">${th('settings.support.replies',{},{email})}</p><form id="support-form" novalidate>
      <label>${th('settings.support.about')}<select name="topic" required${locked?' disabled':''}><option value=""${!state.topic?' selected':''}>${th('settings.support.chooseTopic')}</option>${Object.keys(SUPPORT_TOPICS).map(key=>`<option value="${key}"${key===state.topic?' selected':''}>${th(TOPIC_KEYS[key])}</option>`).join('')}</select></label>
      <label>${th('settings.support.message')} <span class="muted">${th('settings.support.length')}</span><textarea name="message" rows="8" required aria-describedby="support-count"${locked?' readonly':''}>${e(state.message)}</textarea></label>
      <p id="support-count" class="fine support-count"${length<3500?' hidden':''}>${e(lengthText(length,i18n))}</p>
      <label class="support-check"><input type="checkbox" name="include_app_details" aria-describedby="support-details"${state.includeDetails?' checked':''}${locked?' disabled':''}>${th('settings.support.includeDetails')}</label>
      <p id="support-details" class="fine">${state.details?e(detailsText(state.details,i18n)):''}</p>
      <p class="form-error" id="support-error" role="alert" tabindex="-1">${e(state.error)}</p>
      <p class="fine support-note">${e(t('settings.support.note'))}</p><button type="submit" class="primary"${state.busy?' disabled':''}>${th(state.busy?'settings.support.sending':state.uncertain?'settings.support.tryAgain':'settings.support.send')}</button>
    </form></section>`;
  }
  const tip = `<section class="panel tip-section"><h2>${th('settings.support.tipTitle')}</h2><p>${th('settings.support.tipText')}</p><p>${externalLink(TIP_URL,th('shell.footer.tip'))}</p></section>`;
  return `<div class="support-page"><header class="page-heading"><h1>${th('settings.support.title')}</h1></header>${content}${contact}${tip}</div>`;
}
export function bindSupport(host,{state,api,redraw,canSubmit=()=>true,uuid=()=>crypto.randomUUID(),i18n=english}) {
  const form=host.querySelector('#support-form'),{t}=i18n;
  const repaint=()=>{redraw();host.querySelector('[data-support-result]')?.focus();};
  const readDraft=()=>{
    if(state.uncertain||state.busy)return;
    state.topic=form.elements.topic.value;state.message=form.elements.message.value;state.includeDetails=form.elements.include_app_details.checked;
    const count=host.querySelector('#support-count'),length=Array.from(state.message.trim()).length;
    count.hidden=length<3500;count.textContent=lengthText(length,i18n);
  };
  async function send(retry=false) {
    if(state.busy||!canSubmit())return;
    if(!retry&&!state.uncertain){
      readDraft();const problem=supportProblem(state.topic,state.message);state.error=problem?t(PROBLEM_KEYS[problem]):'';
      if(state.error){const error=host.querySelector('#support-error');error.textContent=state.error;error.focus();return;}
      state.request={id:uuid(),topic:state.topic,message:state.message.trim(),include_app_details:state.includeDetails,...(state.includeDetails?{app_details:state.details}:{})};
    }
    state.busy=true;state.error='';redraw();
    try{
      const saved=await api(retry?`support/${state.saved.id}`:'support','POST',retry?{}:state.request);
      state.saved=saved;state.uncertain=false;
      if(saved.retry_after)state.error=t('settings.support.waitMinute');
      // Do not retain the typed message after an acknowledged save.
      state.message='';state.topic='';state.includeDetails=false;state.request=null;
    }catch(error){
      if(!retry){
        // 4xx rejections did not accept this create. Unknown outcomes keep the
        // original immutable request/reference for an explicit retry.
        state.uncertain=!(error.status>=400&&error.status<500);
        if(!state.uncertain)state.request=null;
      }
      state.error=state.uncertain?t('settings.support.unconfirmed'):errorText(error,i18n,SUPPORT_REFUSALS);
    }finally{state.busy=false;repaint();}
  }
  form?.addEventListener('input',readDraft);form?.addEventListener('change',readDraft);
  form?.addEventListener('submit',event=>{event.preventDefault();return send();});
  host.querySelector('[data-support-retry]')?.addEventListener('click',()=>send(true));
  host.querySelector('[data-support-new]')?.addEventListener('click',()=>{
    if(!canSubmit())return;
    const details=state.details;Object.assign(state,newSupportDraft(),{details});redraw();host.querySelector('[name="topic"]')?.focus();
  });
}
