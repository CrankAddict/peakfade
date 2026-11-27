import { renderConsent } from '../public/lib/oauth-consent.js';
import { settingsPage } from '../public/lib/render.js';
import { apiKeysFixture,API_KEYS_NOW } from './api-keys-fixtures.mjs';
const kinds=['consent-owner','consent-coach','consent-write-delete','consent-error','settings-owner-read','settings-owner-all','settings-owner-reconnect','settings-coach-read','settings-coach-all','settings-coach-reconnect','security-history','settings-off'];
for(const platform of ['mistral','grok'])for(const kind of ['consent-owner','consent-coach','settings-owner-read','settings-coach-read'])kinds.push(platform+'-'+kind);
export const OAUTH_VARIANTS=kinds.flatMap(kind=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`oauth-${kind}-${width}-${theme}`}))));
export function oauthPreviewData(kind){
  const data=apiKeysFixture(kind==='settings-off'?'disabled':kind.includes('coach')?'coach-on':'with-keys');
  if(kind==='settings-off'){data.api_enabled=false;return data;}
  const coach=kind.includes('coach'),all=kind.endsWith('-all'),ceiling=!kind.endsWith('-reconnect');
  const connection={id:'ai-example',kind:'oauth',name:'ChatGPT',client_host:'chatgpt.com',can_read:1,can_write:Number(all),can_delete:Number(all),ceiling_read:1,ceiling_write:Number(ceiling),ceiling_delete:Number(ceiling),
    version:1,created_at:API_KEYS_NOW-86400000,expires_at:null,last_used_at:API_KEYS_NOW,used:42,limited:0,people:coach?[{context:'coach:example',label:'Morgan'}]:[{context:'self',label:'Your data'}]};
  data.api_keys.model.grants=[data.api_keys.model.grants[0],connection];
  if(coach){data.api_keys.model.available_people=[{context:'self',label:'Your data'},{context:'coach:example',label:'Morgan'}];data.api_keys.model.grants[0].people=connection.people;}
  if(kind==='security-history')data.api_keys.model.events=[{label:'Claude',action:'removed',occurred_at:API_KEYS_NOW},{label:'ChatGPT',action:'created',occurred_at:API_KEYS_NOW-86400000}];
  return data;
}
export function renderOAuthPreview({kind}){
  const platform=/^(mistral|grok)-(.+)$/.exec(kind);
  if(platform){const label=platform[1]==='mistral'?'Mistral':'Grok';
    // Synthetic callback hosts only; actual callbacks are deliberately unpinned.
    return renderOAuthPreview({kind:platform[2]}).replaceAll('ChatGPT',label).replaceAll('Claude',label)
      .replaceAll('chatgpt.com',platform[1]+'.example.test').replaceAll('claude.ai',platform[1]+'.example.test');
  }
  if(kind.startsWith('consent-'))return renderConsent({client_label:kind==='consent-coach'?'Claude':'ChatGPT',client_host:kind==='consent-coach'?'claude.ai':'chatgpt.com',redirect_host:kind==='consent-coach'?'claude.ai':'chatgpt.com',
    scopes:kind==='consent-owner'?['peakfade:read']:['peakfade:read','peakfade:write','peakfade:delete'],selected:kind==='consent-coach'?['coach:example','coach:second']:['self'],
    people:[{context:'self',label:'Your data'},...(kind==='consent-coach'?[{context:'coach:example',label:'Morgan · Watch only'},{context:'coach:second',label:'Sam · Planning'}]:[])],timezone:'Europe/Copenhagen',email:'alex@example.test',now:API_KEYS_NOW,
    error:kind==='consent-error'?'The request is invalid, expired or unavailable. No access was granted.':null});
  let html=settingsPage(oauthPreviewData(kind),{now:API_KEYS_NOW,tab:'connections'});
  if(kind==='security-history')html=html.replace('<details><summary>Recent access changes</summary>','<details open><summary>Recent access changes</summary>');
  return html;
}
