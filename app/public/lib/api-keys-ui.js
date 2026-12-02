import { escapeHTML as e } from './chart.js';
import { formatDay,formatClock,dateFormat,numberFormat } from './time.js';
import { english } from './i18n/translator.js';
import { zoneOptionLabel } from './entry-time.js';
import { DATA_LEAVES,WHOSE_DATA_LEAVES,UNVERIFIED_TAG,appTitle,appSentences } from './oauth-consent.js';
import { garminKeyControl,garminKeyConfirm,GARMIN_CREATE,GARMIN_LEAVES } from './garmin-ui.js';
const bits=['can_read','can_write','can_delete'];
const names=['Read','Write','Delete'];
const stamp=(at,settings,now)=>at==null?'Never':`${formatDay(at,settings,now)}, ${formatClock(at,settings)}`;
const expiryDay=(row,settings)=>dateFormat({timeZone:row.expiry_date?'UTC':settings.timezone,day:'numeric',month:'short',year:'numeric'},settings.locale).format(row.expiry_date?new Date(row.expiry_date+'T00:00Z'):new Date(new Date(row.expires_at).getTime()-1));
// "Expires: 5 Nov 2026, end of day", and beside its own "Expiry" heading without the first word.
const expiry=(row,settings,{heading=true}={})=>!row.expires_at&&!row.expiry_date?'No expiry':row.expired?`Expired: ${expiryDay(row,settings)}`:`${heading?'Expires: ':''}${expiryDay(row,settings)}, end of day`;
// A new key without a permission, by its code. The server's sentence stands in for the code
// until its errors carry one; what a person reads is the app's own text.
const keyErrorCode=error=>error.status===400&&error.message==='Choose at least one permission.'?'no_permission':'';
// "People" means whose data a key can reach; the form, key rows and the one-time summary share these words.
export const PEOPLE_LABEL='Whose data';
export const PEOPLE_HELP='Your data, plus any coaching client who has allowed API/AI access for you as their coach. New clients are never added to a key automatically.';
const count=n=>numberFormat().format(Number(n??0));
export function keyUIState(model={}) {return {model,mode:'list',once:null,onceDetails:null,onceReplaced:null,draft:null,createError:'',busy:false,error:'',notice:'',rowErrors:{},uncertain:false,remove:null,replace:null};}
export function clearKeySecret(state) {if(state){state.once=null;state.onceDetails=null;state.onceReplaced=null;if(state.mode==='once')state.mode='list';}}
// Replace is for API keys that can still be used and still reach someone; AI connections reconnect instead.
export const replaceable=row=>row.kind!=='oauth'&&!row.expired&&(row.people?.length??0)>0;
const andList=items=>items.join(', ').replace(/, ([^,]*)$/,' and $1');
const eventAction=v=>{try{if(v.action==='created'&&JSON.parse(v.after_json??'null')?.replaced)return 'key replaced';}catch{/* Older rows have no details. */}return v.action.replaceAll('_',' ');};
// Routing is hash based, so the guide is reached through a Settings route rather than its bare id.
export const CONNECT_GUIDE_ROUTE='#settings/connect';
function rights(row,{create=false,disabled=false}={}) {
  const above=bit=>row.kind==='oauth'&&!row[bit.replace('can_','ceiling_')];
  return `<fieldset class="key-rights"><legend>${create?'Allow this key to':`Permissions for ${e(row.name)}`}</legend>${bits.map((bit,i)=>`<label><input type="checkbox" name="${bit}"${row[bit]&&!above(bit)?' checked':''}${disabled||above(bit)?' disabled':''}${create?'':` data-key-right="${e(row.id)}"`}> ${names[i]}</label>`).join('')}</fieldset>${bits.some(above)?`<p class="fine"><a href="${CONNECT_GUIDE_ROUTE}">Reconnect</a> to allow ${bits.filter(above).map(bit=>names[bits.indexOf(bit)]).join(' or ')}.</p>`:''}`;
}
export function renderKeySettings(state=keyUIState(),settings={timezone:'UTC',time_format:'24'},{now=Date.now(),garmin=false}={}) {
  const {model,mode,busy,uncertain}=state,usage=model.usage,disabled=busy||uncertain||!!model.error;
  if(model.loading)return '<section class="panel api-keys" id="api-keys" aria-busy="true"><h2 tabindex="-1">Keys and AI connections</h2><p class="muted" role="status">Loading…</p></section>';
  const button=(action,label,style='')=>`<button type="button"${style?` class="${style}"`:''} data-key-action="${action}"${(busy||action==='create'&&disabled)?' disabled':''}>${label}</button>`;
  const reset=usage?.reset_at?stamp(usage.reset_at,settings,now):'';
  const draft=state.draft??{name:'',can_read:true,can_write:false,can_delete:false,people:['self'],expiry_date:''};
  const summary=state.onceDetails;
  let content='';
  if(mode==='create')content=`<form data-key-form><h3>New key</h3><p>For your own scripts, devices and Shortcuts.</p><label>Name<input name="name" maxlength="60" required autocomplete="off" value="${e(draft.name)}"></label>${rights(draft,{create:true,disabled})}${state.createError?`<p class="form-error" role="alert">${e(state.createError)}</p>`:''}${garmin?GARMIN_CREATE:''}<p class="fine">Read includes exports. Write saves records, plans and ordinary preferences. Delete removes individual items or resets overrides. Each permission is independent. Delete is off by default.</p><fieldset class="key-people" aria-describedby="key-people-help"><legend>${PEOPLE_LABEL} this key can reach</legend>${(model.available_people??[]).map(p=>`<label><input type="checkbox" name="people" value="${e(p.context)}"${draft.people?.includes(p.context)?' checked':''}> ${e(p.label)}</label>`).join('')}</fieldset><p class="fine" id="key-people-help">${PEOPLE_HELP}</p><label>Expiry date (optional)<input type="date" name="expiry_date" value="${e(draft.expiry_date??'')}"></label><p class="fine">Works through the chosen day in your current Settings time zone. Later time-zone changes do not move this expiry. Leave blank for no expiry.</p><div class="button-row"><button class="primary"${disabled?' disabled':''}>Create key</button>${button('cancel','Cancel')}</div></form>`;
  else if(mode==='once')content=`<section class="key-once"><h3>Save your key now</h3><p>This is the only time Peakfade will show the full key.</p>${state.onceReplaced?`<p>The old key${state.onceReplaced.ending?` ending ${e(state.onceReplaced.ending)}`:''} has stopped working. Update anything that used it.</p>${state.onceReplaced.dropped?.length?`<p class="notice" role="status">Not carried over: ${e(andList(state.onceReplaced.dropped))}, who no longer allow${state.onceReplaced.dropped.length>1?'':'s'} API/AI access for you as their coach.</p>`:''}`:''}<pre class="key-secret">${e(state.once??'')}</pre>${summary?`<dl class="key-facts"><dt>Name</dt><dd>${e(summary.name)}</dd><dt>Permissions</dt><dd>${e(bits.filter(bit=>summary[bit]).map(bit=>names[bits.indexOf(bit)]).join(', ')||'None')}</dd><dt>${PEOPLE_LABEL}</dt><dd>${e(summary.people.map(p=>p.label).join(', '))}</dd><dt>Expiry</dt><dd>${e(expiry(summary,settings,{heading:false}))}</dd></dl>`:''}<div class="button-row">${button('copy','Copy key')}${button('done','Done')}</div><p class="notice">Keep this key in your Shortcut or device's secure settings. Anyone with the key can use its permissions.</p></section>`;
  else content=`<div class="button-row key-create-actions">${button('create','New key')}</div>${model.grants?.length?model.grants.map(row=>`<article class="key-row" data-key-row="${e(row.id)}"><div><h3>${e(row.unverified?appTitle(row.name):row.name)}${row.unverified?UNVERIFIED_TAG:''}${row.expired?' <span class="pill">Expired</span>':''}</h3>${!bits.some(bit=>row[bit])?'<p class="fine">Paused: no permissions</p>':''}<p class="fine">${row.kind==='oauth'?`AI connection · ${e(row.client_host)}`:`API key${row.display_suffix?` · ending ${e(row.display_suffix)}`:''}`}<br>${PEOPLE_LABEL}: ${e(row.people.map(p=>p.label).join(', ')||'No selected people available')}</p></div><div>${rights(row,{disabled:disabled||row.expired})}${garmin?garminKeyControl(row,settings,{disabled:disabled||row.expired}):''}${state.rowErrors[row.id]?`<p class="form-error" role="alert">${e(state.rowErrors[row.id])}</p>`:''}</div><p>${count(row.used)} used<br><span class="fine">${count(row.limited)} refused at the limit</span></p><p class="fine">Last used: ${e(stamp(row.last_used_at,settings,now))}<br>${e(expiry(row,settings))}${row.kind==='oauth'?`<br>Created: ${e(stamp(row.created_at,settings,now))}`:''}</p><div class="button-row key-row-actions">${replaceable(row)?`<button type="button" data-key-replace="${e(row.id)}" aria-label="Replace ${e(row.name)}"${disabled?' disabled':''}>Replace key</button>`:''}<button type="button" data-key-remove="${e(row.id)}" aria-label="Remove ${e(row.name)}"${disabled?' disabled':''}>Remove</button></div>${state.remove?.id===row.id?`<section class="notice key-remove-confirm" role="region" aria-label="Confirm ${row.kind==='oauth'?'connection':'key'} removal"><p>Remove ${e(row.name)}? This stops future access. Existing copies held elsewhere are not removed.</p><div class="button-row">${button('confirm-remove',row.kind==='oauth'?'Remove connection':'Remove key','danger')}${button('cancel-remove','Go back')}</div></section>`:''}${state.replace?.id===row.id&&replaceable(row)?`<section class="notice key-replace-confirm" role="region" aria-label="Confirm key replacement"><p>Replace the key for ${e(row.name)}? Anything using the current key${row.display_suffix?`, ending ${e(row.display_suffix)},`:''} stops working now.</p><p>The new key keeps the same name, permissions, expiry and whose data it can reach, except coaching clients who have since withdrawn API/AI access. Peakfade shows the new key once.</p><div class="button-row">${button('confirm-replace','Replace key','danger')}${button('cancel-replace','Go back')}</div></section>`:''}${garmin&&state.garminConfirm?.id===row.id?appSentences(garminKeyConfirm(row.name)):''}</article>`).join(''):model.error?'<p class="muted">Access is unavailable until reloaded.</p>':'<p class="muted">No keys or AI connections yet. Create a key for your own script, device or Shortcut, or connect an AI service.</p>'}${model.removed_usage?.used||model.removed_usage?.limited?`<p class="fine">Removed keys and connections: ${count(model.removed_usage.used)} used · ${count(model.removed_usage.limited)} refused at the limit.</p>`:''}`;
  const last=model.last_limit,limitNames=last?['minute','hourly','daily'].filter((_,i)=>last.windows&(1<<i)):[];
  const limitLabel=limitNames.join(', ').replace(/, ([^,]*)$/,' and $1').replace(/^./,c=>c.toUpperCase());
  const limitTime=last?(formatDay(last.at,settings,now)===formatDay(now,settings,now)?formatClock(last.at,settings):stamp(last.at,settings,now)):'';
  return `<section class="panel api-keys" id="api-keys"><h2 tabindex="-1">Keys and AI connections</h2><p>Choose what each key or AI connection can do. Changes take effect when saved. Saves and deletions appear in Change history with the key or service name.</p><p id="api-connect-guide">To connect, add <code>https://api.peakfade.com/mcp</code> as a custom connector in Claude, ChatGPT or another app that supports MCP. To reconnect for more permissions, start again in that app and review the new consent screen.</p>
    <p class="fine">A key also works with AI tools that support MCP at <code>https://api.peakfade.com/mcp</code>; send the key as a Bearer token.</p>
    <div class="key-usage"><h3>Your request usage</h3><p class="fine">Times are in ${e(zoneOptionLabel(settings.timezone,now))}.</p>${usage?.reset_at?`<p><strong>API and AI usage today: ${count(usage.used)} of 2,000, resets at ${e(formatClock(usage.reset_at,settings))}</strong></p><p class="fine">${count(usage.remaining)} remaining today.</p><p class="fine">This minute: ${count(model.counters.minute)} of 100 · This hour: ${count(model.counters.hour)} of 1,000</p>${usage.remaining===0?`<p class="notice" role="status"><strong>Daily limit reached.</strong> Keys and AI connections are paused until ${e(reset)}. The Peakfade app works normally.</p>`:''}`:'<p class="muted">Usage is unavailable. Reload to check.</p>'}<p class="fine">Shared by all your keys and AI connections. Every request counts once, including a batch or retry. Using the Peakfade app does not count.</p>${model.zone_transition?'<p class="notice">Your time-zone change keeps the current usage until this reset.</p>':''}${last?`<p class="fine">${e(limitLabel)} limit${limitNames.length>1?'s':''} reached at ${e(limitTime)} by ${e(last.name)}.</p>`:''}</div>
    ${state.error||model.error?`<p class="form-error" role="alert">${e(state.error||model.error)}</p>`:''}${state.notice?`<p role="status">${e(state.notice)}</p>`:''}${busy?'<p role="status">Saving…</p>':''}${uncertain?'<p class="notice">The result is unconfirmed. Reload keys before making another change.</p>':''}${uncertain||model.error||!usage?button('refresh','Reload keys'):''}
    ${content}
    <p class="fine">Keys and AI connections cannot manage your account, coaches, keys or connections, delete all entries, or recover an account. Used includes requests within your allowance, even if they returned an error. Refused means a limit stopped the request; it did not use your allowance.</p><details><summary>What leaves Peakfade</summary><p>${DATA_LEAVES}</p><p>${WHOSE_DATA_LEAVES}</p>${garmin?GARMIN_LEAVES:''}</details>${model.events?.length?`<details><summary>Recent access changes</summary>${model.events.map(v=>`<p class="fine">${e(stamp(v.occurred_at,settings,now))} · ${e(v.label)} · ${e(eventAction(v))}</p>`).join('')}</details>`:''}</section>`;
}
export function keyController({state,api,redraw,current=()=>true,copy=key=>navigator.clipboard.writeText(key),i18n=english}) {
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
          state.onceReplaced={ending:old?.display_suffix??'',dropped:dropped.map(p=>p.label)};
          state.onceDetails=old?{...old,people:old.people.filter(p=>!dropped.some(d=>d.context===p.context))}:null;
        }
        else state.onceDetails={...body,name:body.name?.trim()??'',people:(body.people??[]).map(context=>({context,label:state.model.available_people?.find(p=>p.context===context)?.label??(context==='self'?'Your data':context)}))};
        state.replace=null;
        await refresh();if(current())state.onceDetails=state.model.grants?.find(g=>g.id===result.id)??state.onceDetails;
      }
      else state.model=result;
      state.remove=null;
    }catch(error){
      if(!current())return;
      const replacing=body?.action==='replace';
      const message=error.status===409?'This key changed. Review its confirmed permissions and try again.':!error.status&&replacing?'The replacement was not confirmed. If anything using this key has stopped working, replace it again.':error.message||'The change could not be confirmed.';
      if(rowId)state.rowErrors[rowId]=message;else state.error=message;
      if(replacing)state.replace=null;
      if(!error.status||error.status===409){try{await refresh();}catch{state.uncertain=true;}}
      if(method==='POST'&&!replacing&&!state.once){
        if(keyErrorCode(error)==='no_permission'){state.mode='create';state.createError=i18n.t('errors.keyPermission');state.error='';}
        else {state.mode='list';state.error='Key creation was not confirmed. Check the list, remove any uncertain new key, then create another.';}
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
      if(action==='refresh'){state.busy=true;redraw();try{await refresh();state.error='';}catch(error){state.error=error.message;}finally{state.busy=false;if(current())redraw();}return;}
      if(action==='done'||action==='cancel'){clearKeySecret(state);state.mode='list';state.draft=null;state.createError='';state.error='';redraw();return;}
      if(action==='copy'){try{await copy(state.once);state.notice='Key copied.';state.error='';}catch{state.error='Copy was unavailable. Select and copy the key before choosing Done.';}if(current())redraw();return;}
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
  const redraw=()=>{if(!active())return;host.outerHTML=renderKeySettings(state,settings,{garmin});host=root.querySelector('#api-keys');bind();};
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
