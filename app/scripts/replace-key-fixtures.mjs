import { settingsPage } from '../public/lib/render.js';
import { apiKeysFixture,API_KEYS_NOW } from './api-keys-fixtures.mjs';
// Replace key review states on the whole Settings page: the confirmation inside its row, with an
// active, a paused, an expired key and an AI connection beside it, and the one-time new-key screen.
export const REPLACE_KEY_NOW=API_KEYS_NOW;
const kinds=['confirm','saved'];
export const REPLACE_KEY_VARIANTS=kinds.flatMap(kind=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({name:`keys-replace-${kind}-${width}-${theme}`,kind,width,theme}))));
export function replaceKeyFixture(kind) {
  const data=apiKeysFixture('with-keys'),model=data.api_keys.model,key=model.grants[0];
  model.grants.push({...key,id:'old-shortcut',name:'Old Shortcut',display_suffix:'91e0c2',expired:true,expires_at:Date.parse('2026-11-15T23:00Z'),last_used_at:API_KEYS_NOW-2*86400000,used:0,limited:0},
    {id:'ai-example',kind:'oauth',name:'ChatGPT',client_host:'chatgpt.com',can_read:1,can_write:0,can_delete:0,ceiling_read:1,ceiling_write:1,ceiling_delete:1,
      version:1,created_at:API_KEYS_NOW-86400000,expires_at:null,last_used_at:API_KEYS_NOW,used:0,limited:0,people:[{context:'self',label:'Your data'}]});
  if(kind==='confirm')data.api_keys.replace={id:key.id};
  if(kind==='saved'){
    // The fresh key's ending differs; Morgan withdrew API/AI access and is named, not carried over.
    Object.assign(key,{display_suffix:'3d9e51',version:2,last_used_at:null});
    data.api_keys.mode='once';data.api_keys.once='pfk_DEMO_NOT_A_REAL_KEY';data.api_keys.onceDetails=key;
    data.api_keys.onceReplaced={ending:'7c2a40',dropped:['Morgan']};
    model.events=[{id:'replaced',label:key.name,action:'created',before_json:JSON.stringify({key_ending:'7c2a40'}),after_json:JSON.stringify({replaced:true,key_ending:'3d9e51'}),occurred_at:API_KEYS_NOW}];
  }
  return data;
}
export function renderReplaceKeyPreview({kind}) {
  const html=settingsPage(replaceKeyFixture(kind),{now:REPLACE_KEY_NOW,tab:'connections'});
  return kind==='saved'?html.replace('<details><summary>Recent access changes</summary>','<details open><summary>Recent access changes</summary>'):html;
}
