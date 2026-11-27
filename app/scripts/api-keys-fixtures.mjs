import { settingsPage,shell } from '../public/lib/render.js';
import { keyUIState } from '../public/lib/api-keys-ui.js';
import { newCoachState } from '../public/lib/coach-ui.js';
import { plannerFixture,withLogs } from './fixtures.mjs';
import { renderAllLogs } from '../public/lib/logs-ui.js';
export const API_KEYS_NOW=Date.parse('2026-11-16T11:42:00Z');
const kinds=['empty','with-keys','limit-reached','save-error','create','show-once','remove','expired','coach-off','coach-on','disabled','history','history-open'];
export const API_KEYS_VARIANTS=kinds.flatMap(kind=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({name:`keys-${kind}-${width}-${theme}`,kind,width,theme}))));
export function apiKeysFixture(kind) {
  const data=withLogs(plannerFixture());data.api_enabled=true;data.auth_mode='own';data.account_email='alex@example.test';data.settings.timezone='Europe/Copenhagen';data.settings.time_format='24';
  data.account_email_state={email:data.account_email,backup_email:null,pending:[]};
  const limit=kind==='limit-reached',key={id:'example',kind:'key',name:'Morning Shortcut',can_read:false,can_write:true,can_delete:false,version:1,people:[{context:'self',label:'Your data'}],display_suffix:'7c2a40',created_at:API_KEYS_NOW-86400000,expires_at:Date.parse('2026-12-01T23:00Z'),last_used_at:API_KEYS_NOW,used:330,limited:7};
  const model={grants:kind==='empty'?[]:[key,{...key,id:'reader',name:'Daily review',display_suffix:'48b91f',can_read:true,can_write:false,used:limit?1670:42,limited:18}],
    available_people:[{context:'self',label:'Your data'},{context:'coach:example',label:'Morgan'}],
    usage:{used:kind==='empty'?0:limit?2000:372,remaining:kind==='empty'?2000:limit?0:1628,reset_at:'2026-11-16T23:00:00Z'},counters:{minute:kind==='empty'?0:limit?80:4,hour:kind==='empty'?0:limit?920:72},
    last_limit:limit?{at:API_KEYS_NOW,windows:4,name:'Daily review'}:null,events:[]};
  data.api_keys=keyUIState(model);
  if(kind==='save-error')data.api_keys.rowErrors.example='This key changed. Review its confirmed permissions and try again.';
  if(kind==='create')data.api_keys.mode='create';
  if(kind==='show-once'){data.api_keys.mode='once';data.api_keys.once='pfk_DEMO_NOT_A_REAL_KEY';data.api_keys.onceDetails=key;}
  if(kind==='remove')data.api_keys.remove=key;
  if(kind==='expired'){
    key.expired=true;key.expires_at=Date.parse('2026-11-15T23:00Z');key.last_used_at=API_KEYS_NOW-86400000;key.used=0;key.limited=0;
    model.usage.used=42;model.usage.remaining=1958;model.counters.hour=12;
  }
  if(kind==='with-keys')model.grants.push({...key,id:'paused',name:'Paused Shortcut',display_suffix:'05ad73',can_read:false,can_write:false,can_delete:false,used:0,limited:0,last_used_at:null,expires_at:null});
  data.coaching=newCoachState();data.coaching.loaded=true;
  if(kind.startsWith('coach-')||kind==='disabled'){
    const allowed=kind!=='coach-off';data.coaching.links=[{id:'example-link',email:'coach@example.test',private_label:'Taylor',shared_name:'Morgan',can_plan:true,allow_api:allowed,version:1}];
    if(allowed){data.coaching.accessHistoryOpen=true;data.coaching.access_events=[{id:'event',label:'Taylor',action:'coach_permission',after_json:'{"allow_api":1}',occurred_at:API_KEYS_NOW}];}
  }
  return data;
}
export function renderApiKeysPreview({kind}) {
  const data=apiKeysFixture(kind);if(kind==='disabled')data.api_enabled=false;
  if(kind==='history'||kind==='history-open'){
    const base={actor_kind:'api_key',attribution:'via Morning Shortcut <demo>',occurred_at:API_KEYS_NOW,entity_id:'example-item',purged:0};
    data.change_history={events:[
      {...base,id:'edited',action:'edited',entity_kind:'doses',entity_id:'history-dose',identity_json:JSON.stringify({brand_id:'ozempic',dose:0.8,occurred_at:'2026-11-11T07:00:00.000Z',timezone:'Europe/Copenhagen'}),before_json:JSON.stringify({site_id:'site-1'}),after_json:JSON.stringify({site_id:'site-2'})},
      {...base,id:'created',action:'created',entity_kind:'weights',entity_id:'history-weight',identity_json:JSON.stringify({occurred_at:'2026-11-15T07:30:00.000Z',timezone:'Europe/Copenhagen'}),before_json:null,after_json:JSON.stringify({kg:81.4,notes:'Saved from my device'})},
      {...base,id:'deleted',action:'deleted',entity_kind:'check-ins',before_json:JSON.stringify({occurred_at:'2026-11-14T18:30:00.000Z',timezone:'Europe/Copenhagen',feeling:'OK',hunger:'some',cravings:'strong',readiness:'low'}),after_json:null},
      {...base,id:'purged',action:'deleted',entity_kind:'weights',before_json:null,after_json:null,purged:1,occurred_at:API_KEYS_NOW-31*86400000},
      {...base,id:'coach-edited',actor_kind:'coach',actor_label:'Taylor',actor_email:'coach@example.test',attribution:'Taylor',action:'edited',entity_kind:'plan',entity_id:'history-plan',identity_json:JSON.stringify({medication_id:'ozempic',dose:0.8,rule:'interval',interval_days:7,local_time:'08:00',start_date:'2026-11-11'}),before_json:JSON.stringify({dose:0.7}),after_json:JSON.stringify({dose:0.8})},
    ]};
    if(kind==='history'){
      const [edited,created,deleted,purged]=data.change_history.events;
      data.change_history.events=[created,{...edited,before_json:JSON.stringify({notes:''}),after_json:JSON.stringify({notes:'Added my note'})},deleted,purged];
    }
    const html=shell(renderAllLogs(data,{now:API_KEYS_NOW,month:'2026-11'}),'all-entries');
    return kind==='history-open'?html.replaceAll('<details><summary>Change details</summary>','<details open><summary>Change details</summary>'):html;
  }
  return settingsPage(data,{now:API_KEYS_NOW,tab:'connections'});
}
