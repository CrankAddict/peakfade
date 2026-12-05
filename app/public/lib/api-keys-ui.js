import { escapeHTML as e } from './chart.js';
import { formatDay,formatClock,dateFormat,numberFormat } from './time.js';
import { english } from './i18n/translator.js';
import { zoneOptionLabel } from './entry-time.js';
import { unverifiedTag,appTitle,appName,appSentences,DEVICE_APP } from './oauth-consent.js';
import { garminKeyControl,garminKeyConfirm,garminCreate,garminLeaves } from './garmin-ui.js';
import { errorText } from './session.js';
// i18n-4-2b: the server's other refusals here are said by their codes too (session.js errorText), and a replaced key's
// coaching client without a shared name by the server's label_code (coaching_client).
// i18n-3-8: Settings > Keys and AI connections says its words through the catalog (settings.keys.*), in the
// translator passed as option i18n; without one they are English. i18n-4-1: so does the Garmin sharing consent (79a),
// in unchanged words. i18n-4-2: the access events' actions by their codes, an app on this device and a removed key by
// the server's codes (label_code, name_code), your own data by its context (self), and the refusals by their codes.
// i18n-3-9: What leaves Peakfade's texts, an unverified connection's tag and an app on this device are the
// catalog's too, shared with the AI connection approval page (oauth-consent.js). An unverified connection that
// returns to this device has a stored label, shown by its label as a title and inside a sentence.
const named=(row,i18n)=>row.unverified?appName(row.name,i18n):row.name;
const bits=['can_read','can_write','can_delete'];
const RIGHTS=['settings.keys.right.read','settings.keys.right.write','settings.keys.right.delete'];
const LIMITS={minute:'settings.keys.limit.minute',hourly:'settings.keys.limit.hourly',daily:'settings.keys.limit.daily'};
const MCP_ADDRESS='https://api.peakfade.com/mcp';
const strong={b:html=>`<strong>${html}</strong>`},code={code:html=>`<code>${html}</code>`};
const stamp=(at,settings,now,{t}=english)=>at==null?t('settings.keys.never'):`${formatDay(at,settings,now)}, ${formatClock(at,settings)}`;
const expiryDay=(row,settings)=>dateFormat({timeZone:row.expiry_date?'UTC':settings.timezone,day:'numeric',month:'short',year:'numeric'},settings.locale).format(row.expiry_date?new Date(row.expiry_date+'T00:00Z'):new Date(new Date(row.expires_at).getTime()-1));
// "Expires: 5 Nov 2026, end of day", and beside its own "Expiry" heading without the first word.
const expiry=(row,settings,{heading=true}={},{t}=english)=>!row.expires_at&&!row.expiry_date?t('settings.keys.noExpiry'):row.expired?t('settings.keys.expired',{date:expiryDay(row,settings)}):t(heading?'settings.keys.expires':'settings.keys.endOfDay',{date:expiryDay(row,settings)});
// A new key without a permission, by the server's code; what a person reads is the app's own text.
const keyErrorCode=error=>error.status===400&&error.code==='no_permission'?'no_permission':'';
// Whose data: your own by its context; a coaching client by the name they share (data).
const personLabel=(p,{t}=english)=>p.context==='self'?t('settings.keys.yourData'):p.label;
// "People" means whose data a key can reach; the form, key rows and the one-time summary share these words.
export const PEOPLE_LABEL=english.t('settings.keys.people');
export const PEOPLE_HELP=english.t('settings.keys.peopleHelp');
const count=n=>numberFormat().format(Number(n??0));
export function keyUIState(model={}) {return {model,mode:'list',once:null,onceDetails:null,onceReplaced:null,draft:null,createError:'',busy:false,error:'',notice:'',rowErrors:{},uncertain:false,remove:null,replace:null};}
export function clearKeySecret(state) {if(state){state.once=null;state.onceDetails=null;state.onceReplaced=null;if(state.mode==='once')state.mode='list';}}
// Replace is for API keys that can still be used and still reach someone; AI connections reconnect instead.
export const replaceable=row=>row.kind!=='oauth'&&!row.expired&&(row.people?.length??0)>0;
// "A, B and C": the language's "and" (settings.keys.and) joins the last item to the others, as before. The
// items are joined as a list, so a name holding ", " ("Smith, Ann") stays one name (80a). i18n-4-2 (90b): "Whose
// data" and the one-time key summary join every list of names this way too, as "Not carried over" does.
const andList=(items,{t}=english)=>items.length>1?t('settings.keys.and',{list:items.slice(0,-1).join(', '),last:items.at(-1)}):items.join(', ');
// The access event table's six actions, and a replaced key (a created event that replaced one). Any other stored
// action shows as stored.
const EVENT_ACTIONS=Object.freeze({created:'settings.keys.event.created',rights_changed:'settings.keys.event.rightsChanged',removed:'settings.keys.event.removed',
  recovery_revoked:'settings.keys.event.recoveryRevoked',coach_permission:'settings.keys.event.coachPermission',coach_removed:'settings.keys.event.coachRemoved'});
const eventAction=(v,{t}=english)=>{try{if(v.action==='created'&&JSON.parse(v.after_json??'null')?.replaced)return t('settings.keys.event.replaced');}catch{/* Older rows have no details. */}return Object.hasOwn(EVENT_ACTIONS,v.action)?t(EVENT_ACTIONS[v.action]):v.action.replaceAll('_',' ');};
// An event's or the limit line's name: an app on this device or a removed key by the server's code, otherwise the stored name.
const storedName=(name,code,i18n)=>code==='device_app'?appName(DEVICE_APP,i18n):code==='removed_key'?i18n.t('settings.keys.removedKey'):name;
// Routing is hash based, so the guide is reached through a Settings route rather than its bare id.
export const CONNECT_GUIDE_ROUTE='#settings/connect';
function rights(row,{create=false,disabled=false}={},{t,th}=english) {
  const above=bit=>row.kind==='oauth'&&!row[bit.replace('can_','ceiling_')];
  const missing=()=>bits.filter(above).map(bit=>t(RIGHTS[bits.indexOf(bit)])).reduce((first,second)=>t('settings.keys.or',{first,second}));
  return `<fieldset class="key-rights"><legend>${create?th('settings.keys.allow'):th('settings.keys.permissionsFor',{},{name:named(row,{t})})}</legend>${bits.map((bit,i)=>`<label><input type="checkbox" name="${bit}"${row[bit]&&!above(bit)?' checked':''}${disabled||above(bit)?' disabled':''}${create?'':` data-key-right="${e(row.id)}"`}> ${th(RIGHTS[i])}</label>`).join('')}</fieldset>${bits.some(above)?`<p class="fine">${th('settings.keys.reconnectFor',{link:html=>`<a href="${CONNECT_GUIDE_ROUTE}">${html}</a>`},{rights:missing()})}</p>`:''}`;
}
export function renderKeySettings(state=keyUIState(),settings={timezone:'UTC',time_format:'24'},{now=Date.now(),garmin=false,i18n=english}={}) {
  const {model,mode,busy,uncertain}=state,usage=model.usage,disabled=busy||uncertain||!!model.error,{t,th,tn}=i18n,title=`<h2 tabindex="-1">${th('settings.keys.title')}</h2>`;
  if(model.loading)return `<section class="panel api-keys" id="api-keys" aria-busy="true">${title}<p class="muted" role="status">${th('common.loading')}</p></section>`;
  const button=(action,label,style='')=>`<button type="button"${style?` class="${style}"`:''} data-key-action="${action}"${(busy||action==='create'&&disabled)?' disabled':''}>${label}</button>`;
  const reset=usage?.reset_at?stamp(usage.reset_at,settings,now,i18n):'';
  const draft=state.draft??{name:'',can_read:true,can_write:false,can_delete:false,people:['self'],expiry_date:''};
  const summary=state.onceDetails,goBack=action=>button(action,th('common.goBack'));
  // "12 used" and "3 refused at the limit", with the number as numberFormat writes it.
  const used=n=>tn('settings.keys.used',Number(n??0),{count:count(n)}),refused=n=>tn('settings.keys.refused',Number(n??0),{count:count(n)});
  const dropped=state.onceReplaced?.dropped??[];
  let content='';
  if(mode==='create')content=`<form data-key-form><h3>${th('settings.keys.new')}</h3><p>${th('settings.keys.newFor')}</p><label>${th('settings.keys.name')}<input name="name" maxlength="60" required autocomplete="off" value="${e(draft.name)}"></label>${rights(draft,{create:true,disabled},i18n)}${state.createError?`<p class="form-error" role="alert">${e(state.createError)}</p>`:''}${garmin?garminCreate(i18n):''}<p class="fine">${th('settings.keys.rightsHelp')}</p><fieldset class="key-people" aria-describedby="key-people-help"><legend>${th('settings.keys.peopleReach')}</legend>${(model.available_people??[]).map(p=>`<label><input type="checkbox" name="people" value="${e(p.context)}"${draft.people?.includes(p.context)?' checked':''}> ${e(personLabel(p,i18n))}</label>`).join('')}</fieldset><p class="fine" id="key-people-help">${th('settings.keys.peopleHelp')}</p><label>${th('settings.keys.expiryDate')}<input type="date" name="expiry_date" value="${e(draft.expiry_date??'')}"></label><p class="fine">${th('settings.keys.expiryHelp')}</p><div class="button-row"><button class="primary"${disabled?' disabled':''}>${th('settings.keys.create')}</button>${button('cancel',th('common.cancel'))}</div></form>`;
  else if(mode==='once')content=`<section class="key-once"><h3>${th('settings.keys.saveNow')}</h3><p>${th('settings.keys.onlyTime')}</p>${state.onceReplaced?`<p>${state.onceReplaced.ending?th('settings.keys.oldEnding',{},{ending:state.onceReplaced.ending}):th('settings.keys.old')}</p>${dropped.length?`<p class="notice" role="status">${e(tn('settings.keys.notCarried',dropped.length,{names:andList(dropped,i18n)}))}</p>`:''}`:''}<pre class="key-secret">${e(state.once??'')}</pre>${summary?`<dl class="key-facts"><dt>${th('settings.keys.name')}</dt><dd>${e(summary.name)}</dd><dt>${th('settings.keys.permissions')}</dt><dd>${e(bits.filter(bit=>summary[bit]).map(bit=>t(RIGHTS[bits.indexOf(bit)])).join(', ')||t('settings.keys.none'))}</dd><dt>${th('settings.keys.people')}</dt><dd>${e(andList(summary.people.map(p=>personLabel(p,i18n)),i18n))}</dd><dt>${th('settings.keys.expiry')}</dt><dd>${e(expiry(summary,settings,{heading:false},i18n))}</dd></dl>`:''}<div class="button-row">${button('copy',th('settings.keys.copy'))}${button('done',th('settings.keys.done'))}</div><p class="notice">${th('settings.keys.keepSafe')}</p></section>`;
  else content=`<div class="button-row key-create-actions">${button('create',th('settings.keys.new'))}</div>${model.grants?.length?model.grants.map(row=>`<article class="key-row" data-key-row="${e(row.id)}"><div><h3>${e(row.unverified?appTitle(row.name,i18n):row.name)}${row.unverified?unverifiedTag(i18n):''}${row.expired?` <span class="pill">${th('settings.keys.expiredTag')}</span>`:''}</h3>${!bits.some(bit=>row[bit])?`<p class="fine">${th('settings.keys.paused')}</p>`:''}<p class="fine">${row.kind==='oauth'?th('settings.keys.aiConnection',{},{host:row.client_host}):row.display_suffix?th('settings.keys.apiKeyEnding',{},{ending:row.display_suffix}):th('settings.keys.apiKey')}<br>${th('settings.keys.peopleList',{},{names:andList(row.people.map(p=>personLabel(p,i18n)),i18n)||t('settings.keys.noPeople')})}</p></div><div>${rights(row,{disabled:disabled||row.expired},i18n)}${garmin?garminKeyControl(row.unverified?{...row,name:named(row,i18n)}:row,settings,{disabled:disabled||row.expired,i18n}):''}${state.rowErrors[row.id]?`<p class="form-error" role="alert">${e(state.rowErrors[row.id])}</p>`:''}</div><p>${e(used(row.used))}<br><span class="fine">${e(refused(row.limited))}</span></p><p class="fine">${th('settings.keys.lastUsed',{},{time:stamp(row.last_used_at,settings,now,i18n)})}<br>${e(expiry(row,settings,{},i18n))}${row.kind==='oauth'?`<br>${th('settings.keys.created',{},{time:stamp(row.created_at,settings,now,i18n)})}`:''}</p><div class="button-row key-row-actions">${replaceable(row)?`<button type="button" data-key-replace="${e(row.id)}" aria-label="${th('settings.keys.replaceName',{},{name:row.name})}"${disabled?' disabled':''}>${th('settings.keys.replace')}</button>`:''}<button type="button" data-key-remove="${e(row.id)}" aria-label="${th('settings.keys.removeName',{},{name:named(row,i18n)})}"${disabled?' disabled':''}>${th('common.remove')}</button></div>${state.remove?.id===row.id?`<section class="notice key-remove-confirm" role="region" aria-label="${th(row.kind==='oauth'?'settings.keys.confirmRemoveConnection':'settings.keys.confirmRemoveKey')}"><p>${th('settings.keys.removeQuestion',{},{name:named(row,i18n)})}</p><div class="button-row">${button('confirm-remove',th(row.kind==='oauth'?'settings.keys.removeConnection':'settings.keys.removeKey'),'danger')}${goBack('cancel-remove')}</div></section>`:''}${state.replace?.id===row.id&&replaceable(row)?`<section class="notice key-replace-confirm" role="region" aria-label="${th('settings.keys.confirmReplace')}"><p>${row.display_suffix?th('settings.keys.replaceQuestionEnding',{},{name:row.name,ending:row.display_suffix}):th('settings.keys.replaceQuestion',{},{name:row.name})}</p><p>${th('settings.keys.replaceKeeps')}</p><div class="button-row">${button('confirm-replace',th('settings.keys.replace'),'danger')}${goBack('cancel-replace')}</div></section>`:''}${garmin&&state.garminConfirm?.id===row.id?appSentences(garminKeyConfirm(named(row,i18n),i18n)):''}</article>`).join(''):model.error?`<p class="muted">${th('settings.keys.unavailable')}</p>`:`<p class="muted">${th('settings.keys.empty')}</p>`}${model.removed_usage?.used||model.removed_usage?.limited?`<p class="fine">${th('settings.keys.removedUsage',{},{used:used(model.removed_usage.used),refused:refused(model.removed_usage.limited)})}</p>`:''}`;
  const last=model.last_limit,limitNames=last?['minute','hourly','daily'].filter((_,i)=>last.windows&(1<<i)):[];
  const limitLabel=andList(limitNames.map(name=>t(LIMITS[name])),i18n).replace(/^./,c=>c.toUpperCase());
  const limitTime=last?(formatDay(last.at,settings,now)===formatDay(now,settings,now)?formatClock(last.at,settings):stamp(last.at,settings,now,i18n)):'';
  return `<section class="panel api-keys" id="api-keys">${title}<p>${th('settings.keys.intro')}</p><p id="api-connect-guide">${th('settings.keys.connectGuide',code,{address:MCP_ADDRESS})}</p>
    <p class="fine">${th('settings.keys.keyMcp',code,{address:MCP_ADDRESS})}</p>
    <div class="key-usage"><h3>${th('settings.keys.usage')}</h3><p class="fine">${th('settings.keys.timesIn',{},{zone:zoneOptionLabel(settings.timezone,now)})}</p>${usage?.reset_at?`<p><strong>${th('settings.keys.usageToday',{},{used:count(usage.used),time:formatClock(usage.reset_at,settings)})}</strong></p><p class="fine">${th('settings.keys.remaining',{},{remaining:count(usage.remaining)})}</p><p class="fine">${th('settings.keys.counters',{},{minute:count(model.counters.minute),hour:count(model.counters.hour)})}</p>${usage.remaining===0?`<p class="notice" role="status">${th('settings.keys.dailyLimit',strong,{time:reset})}</p>`:''}`:`<p class="muted">${th('settings.keys.usageUnavailable')}</p>`}<p class="fine">${th('settings.keys.shared')}</p>${model.zone_transition?`<p class="notice">${th('settings.keys.zoneChange')}</p>`:''}${last?`<p class="fine">${th(limitNames.length>1?'settings.keys.limitsReached':'settings.keys.limitReached',{},{limits:limitLabel,time:limitTime,name:storedName(last.name,last.name_code,i18n)})}</p>`:''}</div>
    ${state.error||model.error?`<p class="form-error" role="alert">${e(state.error||model.error)}</p>`:''}${state.notice?`<p role="status">${e(state.notice)}</p>`:''}${busy?`<p role="status">${th('common.saving')}</p>`:''}${uncertain?`<p class="notice">${th('settings.keys.unconfirmed')}</p>`:''}${uncertain||model.error||!usage?button('refresh',th('settings.keys.reload')):''}
    ${content}
    <p class="fine">${th('settings.keys.cannot')}</p><details><summary>${th('settings.keys.leaves')}</summary><p>${th('settings.keys.dataLeaves')}</p><p>${th('settings.keys.whoseDataLeaves')}</p>${garmin?garminLeaves(i18n):''}</details>${model.events?.length?`<details><summary>${th('settings.keys.accessChanges')}</summary>${model.events.map(v=>`<p class="fine">${e(stamp(v.occurred_at,settings,now,i18n))} · ${e(storedName(v.label,v.label_code,i18n))} · ${e(eventAction(v,i18n))}</p>`).join('')}</details>`:''}</section>`;
}
export function keyController({state,api,redraw,current=()=>true,copy=key=>navigator.clipboard.writeText(key),i18n=english}) {
  const {t}=i18n;
  const refresh=async()=>{state.model=await api('access-grants');state.uncertain=false;};
  async function mutate(path,method,body,rowId=null) {
    if(state.busy||state.uncertain||state.model.error||!current())return;
    state.busy=true;state.error='';state.notice='';state.rowErrors={};redraw();
    try {
      const result=await api(path,method,body);if(!current())return;
      if(method==='POST'){
        state.once=result.key;state.mode='once';
        if(body.action==='replace'){
          // The summary starts from the replaced row; withdrawn clients are named, not kept.
          const old=state.model.grants?.find(g=>g.id===rowId),dropped=result.dropped??[];
          state.onceReplaced={ending:old?.display_suffix??'',dropped:dropped.map(p=>p.label_code==='coaching_client'?t('settings.keys.coachingClient'):p.label)};
          state.onceDetails=old?{...old,people:old.people.filter(p=>!dropped.some(d=>d.context===p.context))}:null;
        }
        else state.onceDetails={...body,name:body.name?.trim()??'',people:(body.people??[]).map(context=>({context,label:state.model.available_people?.find(p=>p.context===context)?.label??(context==='self'?t('settings.keys.yourData'):context)}))};
        state.replace=null;
        await refresh();if(current())state.onceDetails=state.model.grants?.find(g=>g.id===result.id)??state.onceDetails;
      }
      else state.model=result;
      state.remove=null;
    }catch(error){
      if(!current())return;
      const replacing=body?.action==='replace';
      const message=error.status===409?t('settings.keys.changed'):!error.status&&replacing?t('settings.keys.replaceUnconfirmed'):errorText(error,i18n)||t('settings.keys.notConfirmed');
      if(rowId)state.rowErrors[rowId]=message;else state.error=message;
      if(replacing)state.replace=null;
      if(!error.status||error.status===409){try{await refresh();}catch{state.uncertain=true;}}
      if(method==='POST'&&!replacing&&!state.once){
        if(keyErrorCode(error)==='no_permission'){state.mode='create';state.createError=i18n.t('errors.keyPermission');state.error='';}
        else {state.mode='list';state.error=t('settings.keys.createUnconfirmed');}
      }
    }finally{state.busy=false;if(current())redraw();}
  }
  return {
    async rights(id,bit,value){const row=state.model.grants?.find(g=>g.id===id);if(!row||!bits.includes(bit))return;
      return mutate('access-grants/'+id,'PUT',{version:row.version,...Object.fromEntries(bits.map(k=>[k,k===bit?value:!!row[k]]))},id);},
    create(values){
      if(state.busy||state.uncertain||state.model.error||!current())return;
      state.draft={...values,people:[...(values.people??[])]};state.createError='';
      if(!bits.some(bit=>values[bit]===true)){state.mode='create';state.createError=i18n.t('errors.keyPermission');redraw();return;}
      return mutate('access-grants','POST',values);
    },
    // Turning on asks first; turning off takes effect straight away.
    garmin(id,on){
      if(state.busy||state.uncertain||state.model.error||!current())return;
      const row=state.model.grants?.find(g=>g.id===id);if(!row)return;
      if(on){state.garminConfirm={id};state.remove=null;state.replace=null;redraw();return;}
      return mutate('access-grants/'+id,'PUT',{version:row.version,share_garmin:false},id);
    },
    remove(id){if(state.busy||state.uncertain||!current())return;state.remove=state.model.grants.find(g=>g.id===id);state.replace=null;redraw();},
    replace(id){
      if(state.busy||state.uncertain||state.model.error||!current())return;
      const row=state.model.grants?.find(g=>g.id===id);if(!row||!replaceable(row))return;
      state.replace={id};state.remove=null;redraw();
    },
    async action(action){
      if(state.busy||!current())return;
      if(action==='refresh'){state.busy=true;redraw();try{await refresh();state.error='';}catch(error){state.error=errorText(error,i18n);}finally{state.busy=false;if(current())redraw();}return;}
      if(action==='done'||action==='cancel'){clearKeySecret(state);state.mode='list';state.draft=null;state.createError='';state.error='';redraw();return;}
      if(action==='copy'){try{await copy(state.once);state.notice=t('settings.keys.copied');state.error='';}catch{state.error=t('settings.keys.copyFailed');}if(current())redraw();return;}
      if(state.uncertain||state.model.error)return;
      if(action==='create'){state.mode='create';state.draft=null;state.createError='';state.error='';redraw();}
      if(action==='cancel-remove'){state.remove=null;redraw();}
      if(action==='confirm-remove'&&state.remove)return mutate('access-grants/'+state.remove.id,'DELETE',{version:state.remove.version},state.remove.id);
      if(action==='cancel-replace'){state.replace=null;redraw();}
      // Garmin: an explicit confirmation before a key or connection receives Garmin data.
      if(action==='cancel-garmin'){state.garminConfirm=null;redraw();}
      if(action==='confirm-garmin'&&state.garminConfirm){
        const row=state.model.grants?.find(g=>g.id===state.garminConfirm.id);state.garminConfirm=null;
        if(!row){redraw();return;}
        return mutate('access-grants/'+row.id,'PUT',{version:row.version,share_garmin:true},row.id);
      }
      if(action==='confirm-replace'&&state.replace){
        // Use the row as last loaded, so a reload between asking and confirming sends its current version.
        const row=state.model.grants?.find(g=>g.id===state.replace.id);
        if(!row||!replaceable(row)){state.replace=null;redraw();return;}
        return mutate('access-grants/'+row.id,'POST',{action:'replace',version:row.version},row.id);
      }
    },
  };
}
export function bindKeys(root,{state,settings,api,current,garmin=false,i18n}) {
  let host=root.querySelector('#api-keys');if(!host)return;
  const active=()=>current()&&host.isConnected;
  const redraw=()=>{if(!active())return;host.outerHTML=renderKeySettings(state,settings,{garmin,i18n});host=root.querySelector('#api-keys');bind();};
  const controller=keyController({state,api,redraw,current:active,i18n});
  function bind(){
    for(const b of host.querySelectorAll('[data-key-action]'))b.onclick=()=>controller.action(b.dataset.keyAction);
    for(const b of host.querySelectorAll('[data-key-remove]'))b.onclick=()=>controller.remove(b.dataset.keyRemove);
    for(const b of host.querySelectorAll('[data-key-replace]'))b.onclick=()=>controller.replace(b.dataset.keyReplace);
    for(const input of host.querySelectorAll('[data-key-right]'))input.onchange=()=>controller.rights(input.dataset.keyRight,input.name,input.checked);
    for(const input of host.querySelectorAll('[data-key-garmin]'))input.onchange=()=>{const on=input.checked;input.checked=!on;controller.garmin(input.dataset.keyGarmin,on);};
    const form=host.querySelector('[data-key-form]');if(form)form.onsubmit=event=>{
      event.preventDefault();event.stopPropagation();const f=new FormData(form);
      controller.create({name:f.get('name'),...Object.fromEntries(bits.map(k=>[k,f.has(k)])),people:f.getAll('people'),expiry_date:f.get('expiry_date'),...(f.has('share_garmin')?{share_garmin:true}:{})});
    };
  }
  bind();
}
