import { escapeHTML as e } from './chart.js';
import { numberFormat } from './time.js';
import { SHELL_VERSION } from './shell-cache.js';
import { SUPPORT_TOPICS, SUPPORT_FAILED, SUPPORT_WAIT, SUPPORT_NOTE, appDetailsText, supportValidation, tipLink } from './support.js';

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
export function renderSupport(email,state=newSupportDraft()) {
  const saved=state.saved,status=saved?.email_state;
  const contact='<p class="fine support-contact">Prefer email? Write to <a href="mailto:support@peakfade.com">support@peakfade.com</a>.</p><p class="fine">Support cannot restore accounts. Add a confirmed backup email in Settings for access if you lose your sign-in email.</p>';
  let content;
  if(saved){
    const text=status==='sent'?`Thanks. Your message is sent. We reply to ${email}.${saved.copy_sent?` A copy was sent to ${email}.`:''}`:status==='failed'?SUPPORT_FAILED:SUPPORT_WAIT;
    content=`<section class="panel support-result"><p role="status" tabindex="-1" data-support-result>${e(text)}</p><p class="form-error" role="alert">${e(state.error)}</p><div class="button-row">${status==='sent'?'<button type="button" data-support-new>Write another message</button>':`<button type="button" class="primary" data-support-retry${state.busy?' disabled':''}>${state.busy?'Sending…':'Try again'}</button>`}</div></section>`;
  }else{
    const length=Array.from(state.message.trim()).length,locked=state.busy||state.uncertain;
    content=`<section class="panel"><p class="support-reply">Replies and a copy of your message are sent to ${e(email)}.</p><form id="support-form" novalidate>
      <label>What is it about?<select name="topic" required${locked?' disabled':''}><option value=""${!state.topic?' selected':''}>Choose a topic</option>${Object.entries(SUPPORT_TOPICS).map(([key,label])=>`<option value="${key}"${key===state.topic?' selected':''}>${e(label)}</option>`).join('')}</select></label>
      <label>Message <span class="muted">10 to 4,000 characters</span><textarea name="message" rows="8" required aria-describedby="support-count"${locked?' readonly':''}>${e(state.message)}</textarea></label>
      <p id="support-count" class="fine support-count"${length<3500?' hidden':''}>${numberFormat().format(length)} / 4,000 characters</p>
      <label class="support-check"><input type="checkbox" name="include_app_details" aria-describedby="support-details"${state.includeDetails?' checked':''}${locked?' disabled':''}>Include app details</label>
      <p id="support-details" class="fine">${state.details?e(appDetailsText(state.details)):''}</p>
      <p class="form-error" id="support-error" role="alert" tabindex="-1">${e(state.error)}</p>
      <p class="fine support-note">${e(SUPPORT_NOTE)}</p><button type="submit" class="primary"${state.busy?' disabled':''}>${state.busy?'Sending…':state.uncertain?'Try again':'Send message'}</button>
    </form></section>`;
  }
  const tip = `<section class="panel tip-section"><h2>Leave a tip</h2><p>Like Peakfade? You can leave a tip on Ko-fi. It helps keep the lights on.</p><p>${tipLink}</p></section>`;
  return `<div class="support-page"><header class="page-heading"><h1>Support</h1></header>${content}${contact}${tip}</div>`;
}
export function bindSupport(host,{state,api,redraw,canSubmit=()=>true,uuid=()=>crypto.randomUUID()}) {
  const form=host.querySelector('#support-form');
  const repaint=()=>{redraw();host.querySelector('[data-support-result]')?.focus();};
  const readDraft=()=>{
    if(state.uncertain||state.busy)return;
    state.topic=form.elements.topic.value;state.message=form.elements.message.value;state.includeDetails=form.elements.include_app_details.checked;
    const count=host.querySelector('#support-count'),length=Array.from(state.message.trim()).length;
    count.hidden=length<3500;count.textContent=`${numberFormat().format(length)} / 4,000 characters`;
  };
  async function send(retry=false) {
    if(state.busy||!canSubmit())return;
    if(!retry&&!state.uncertain){
      readDraft();state.error=supportValidation(state.topic,state.message);
      if(state.error){const error=host.querySelector('#support-error');error.textContent=state.error;error.focus();return;}
      state.request={id:uuid(),topic:state.topic,message:state.message.trim(),include_app_details:state.includeDetails,...(state.includeDetails?{app_details:state.details}:{})};
    }
    state.busy=true;state.error='';redraw();
    try{
      const saved=await api(retry?`support/${state.saved.id}`:'support','POST',retry?{}:state.request);
      state.saved=saved;state.uncertain=false;
      if(saved.retry_after)state.error='Wait a minute before trying again.';
      // Do not retain the typed message after an acknowledged save.
      state.message='';state.topic='';state.includeDetails=false;state.request=null;
    }catch(error){
      if(!retry){
        // 4xx rejections did not accept this create. Unknown outcomes keep the
        // original immutable request/reference for an explicit retry.
        state.uncertain=!(error.status>=400&&error.status<500);
        if(!state.uncertain)state.request=null;
      }
      state.error=state.uncertain?"We couldn't confirm whether your message was saved. Try again to check the same message.":error.message;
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
