import { renderConsent } from '../public/lib/oauth-consent.js';
import { settingsPage,shell } from '../public/lib/render.js';
import { renderKeySettings } from '../public/lib/api-keys-ui.js';
import { redirectIdentity } from '../server/oauth-redirects.js';
import { apiKeysFixture } from './api-keys-fixtures.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// oauth-open-1 (474a, 476a) review pages. Made-up data in Europe/Copenhagen (CET), all seen on
// Sat 28 Nov 2026 at 14:00. The unverified identities come from the server's own
// redirectIdentity, so a page shows exactly what that redirect would show.
export const OAUTH_OPEN_NOW=Date.parse('2026-11-28T14:00:00+01:00');
export const OAUTH_OPEN_PAGES=['01-consent-unverified-web-phone','02-consent-desktop-app-dark','03-consent-claude-desktop','04-settings-connections-phone','05-settings-guide-phone','06-oauth-error-phone'];
export const WEB_REDIRECT='https://assistant.example.net/oauth/callback',DEVICE_REDIRECT='http://127.0.0.1:52817/callback';
const hour=3600000,person={people:[{context:'self',label:'Your data'}],timezone:'Europe/Copenhagen',email:'alex@example.test',now:OAUTH_OPEN_NOW};
export function unverifiedConsent(redirect,scopes){
  const {label,host,address,device}=redirectIdentity(redirect);
  return renderConsent({...person,client_label:label,client_host:host,redirect_host:address,unverified:true,device,scopes});
}
export const claudeConsent=()=>renderConsent({...person,client_label:'Claude',client_host:'claude.ai',redirect_host:'claude.ai',scopes:['peakfade:read','peakfade:write','peakfade:delete']});
export function connectionsFixture(){
  const data=apiKeysFixture('empty'),{model}=data.api_keys,{label,host}=redirectIdentity(WEB_REDIRECT);
  const connection=values=>({kind:'oauth',can_delete:0,ceiling_delete:0,version:1,expires_at:null,limited:0,people:[{context:'self',label:'Your data'}],...values});
  model.grants=[
    connection({id:'ai-claude',name:'Claude',client_host:'claude.ai',can_read:1,can_write:1,ceiling_read:1,ceiling_write:1,created_at:OAUTH_OPEN_NOW-20*24*hour,last_used_at:OAUTH_OPEN_NOW-2*hour,used:38}),
    connection({id:'ai-open',name:label,client_host:host,unverified:true,can_read:1,can_write:0,ceiling_read:1,ceiling_write:1,created_at:OAUTH_OPEN_NOW-26*hour,last_used_at:OAUTH_OPEN_NOW-hour,used:4}),
  ];
  model.usage={used:42,remaining:1958,reset_at:'2026-11-28T23:00:00Z'};model.counters={minute:0,hour:3};
  return data;
}
// 476a: only the Keys and AI connections section, before any key or connection, so its intro is in view.
export function guidePage(){
  const data=apiKeysFixture('empty');data.api_keys.model.usage.reset_at='2026-11-28T23:00:00Z';
  return shell(`<header class="page-heading"><h1>Settings</h1></header>${renderKeySettings(data.api_keys,data.settings,{now:OAUTH_OPEN_NOW})}`,'settings');
}
export const errorPage=()=>renderConsent({error:'The request is invalid, expired or unavailable. No access was granted.'});
const caption=(theme,width,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · Sat 28 Nov 2026, 14:00 · ${text}</div>`;
export function oauthOpenPages(){
  return [
    [OAUTH_OPEN_PAGES[0],390,'light',caption('light',390,'Consent for an unverified web app at assistant.example.net that asks for Read and Write')+unverifiedConsent(WEB_REDIRECT,['peakfade:read','peakfade:write'])],
    [OAUTH_OPEN_PAGES[1],390,'dark',caption('dark',390,'Consent for an app on this device (loopback) that asks for Read')+unverifiedConsent(DEVICE_REDIRECT,['peakfade:read'])],
    [OAUTH_OPEN_PAGES[2],1440,'light',caption('light',1440,'Consent for Claude, unchanged')+claudeConsent()],
    [OAUTH_OPEN_PAGES[3],390,'light',caption('light',390,'Settings, Keys and AI connections: Claude and one unverified connection')+settingsPage(connectionsFixture(),{now:OAUTH_OPEN_NOW,tab:'connections'})],
    [OAUTH_OPEN_PAGES[4],390,'light',caption('light',390,'Settings, Keys and AI connections: the intro, before any key or connection')+guidePage()],
    [OAUTH_OPEN_PAGES[5],390,'dark',caption('dark',390,'The sign-in error page, reached from any app')+errorPage()],
  ];
}
export function buildOAuthOpenPreviews(css,captureCss){
  writeReviewPages(new URL('../../previews/',import.meta.url),oauthOpenPages(),css,captureCss);
  for(const name of OAUTH_OPEN_PAGES)console.log(`Generated previews/${name}.html`);
}
