import { settingsPage,SETTINGS_TABS } from '../public/lib/render.js';
import { renderTextSettings } from '../public/lib/planner-ui.js';
import { apiKeysFixture,API_KEYS_NOW } from './api-keys-fixtures.mjs';
// Settings pages for the layout review: an owner with coach links, keys and an
// AI connection, an empty owner, and the key form and one-time key states. The
// owner and empty pages open on General; the key states on Connections.
export const SETTINGS_LAYOUT_NOW=API_KEYS_NOW;
const kinds=['owner','empty','key-form','key-saved'];
export const SETTINGS_LAYOUT_VARIANTS=kinds.flatMap(kind=>[390,768,1440].flatMap(width=>['light','dark'].map(theme=>({name:`settings-layout-${kind}-${width}-${theme}`,kind,width,theme}))));
// One page per Settings tab at phone and laptop width: the owner page, with Garmin
// available but not yet connected so Connections shows all four of its sections.
// The Report tab's page is previews/report/10 (report-previews.mjs).
export const SETTINGS_TAB_VARIANTS=SETTINGS_TABS.filter(([tab])=>tab!=='report').flatMap(([tab])=>[390,1440].map(width=>({name:`settings-tab-${tab}-${width}`,kind:'tabs',tab,width,theme:'light'})));
const people=[{context:'self',label:'Your data'},{context:'coach:example',label:'Morgan'}];
export function settingsLayoutFixture(kind) {
  if(kind==='empty'){
    const data=apiKeysFixture('empty');
    for(const key of ['jabs','weights','side_effects','feelings','check_ins','vials','plans','occurrence_overrides'])data[key]=[];
    data.settings.height_cm=null;data.settings.goal_weight_kg=null;
    return data;
  }
  const data=apiKeysFixture('coach-on'),model=data.api_keys.model;
  data.coaching.links[0].shared_name='Alex';model.available_people=people;
  model.grants[0].people=people;
  model.grants.push({id:'ai-example',kind:'oauth',name:'ChatGPT',client_host:'chatgpt.com',can_read:1,can_write:0,can_delete:0,ceiling_read:1,ceiling_write:1,ceiling_delete:1,
    version:1,created_at:API_KEYS_NOW-86400000,expires_at:null,last_used_at:API_KEYS_NOW,used:0,limited:0,people:[people[0]]});
  data.coaching.invites=[{id:'example-invite',email:'second.coach@example.test',private_label:'',shared_name:'Alex',can_plan:false,state:'pending',email_state:'sent',expires_at:API_KEYS_NOW+14*86400000,version:1}];
  if(kind==='key-form'){
    data.api_keys.mode='create';
    data.api_keys.draft={name:'Evening Shortcut',can_read:true,can_write:false,can_delete:false,people:['self'],expiry_date:''};
  }
  if(kind==='key-saved'){
    data.api_keys.mode='once';data.api_keys.once='pfk_DEMO_NOT_A_REAL_KEY';
    data.api_keys.onceDetails={...model.grants[0],name:'Evening Shortcut',can_read:true,can_write:false,can_delete:false,people,expires_at:null};
  }
  if(kind==='tabs')Object.assign(data,{garmin_enabled:true,garmin:{state:'none'},garmin_ui:{}});
  return data;
}
export function renderSettingsLayoutPreview({kind,tab}) {
  const data=settingsLayoutFixture(kind);
  return settingsPage(data,{now:SETTINGS_LAYOUT_NOW,extra:renderTextSettings(data),tab:tab??(kind.startsWith('key-')?'connections':'general')});
}
