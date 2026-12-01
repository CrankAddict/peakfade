import { settingsPage } from '../public/lib/render.js';
import { renderTextSettings } from '../public/lib/planner-ui.js';
import { settingsLayoutFixture, SETTINGS_LAYOUT_NOW } from './settings-layout-fixtures.mjs';
import { settingsData, intervalsStatus, INTERVALS_NOW } from './intervals-fixtures.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// settings-fixes-1 (29a) review pages: the six Settings tabs on phones, and Settings > Connections with
// Garmin and Intervals.icu connected and a key that sent values too, with the API switch off and on.
export const SETTINGS_FIXES_PAGES=Object.freeze([
  ['01-tabs-360-general',360,'light','general'],['02-tabs-360-account-dark',360,'dark','account'],
  ['03-tabs-390-account',390,'light','account'],['04-tabs-390-report-dark',390,'dark','report'],
  ['05-tabs-320-connections',320,'light','connections'],['06-tabs-768-account',768,'light','account'],
  ['07-connections-switch-off-390',390,'light','off'],['08-connections-switch-off-390-dark',390,'dark','off'],
  ['09-connections-switch-off-1440',1440,'light','off'],['10-connections-switch-on-390',390,'light','on'],
]);
const KEY_SOURCE=Object.freeze({id:'key:morning',kind:'api_key',label:'Morning Shortcut',hrv_type:'SDNN',created_at:Date.parse('2026-11-10T07:00:00Z')});
// The key's values are the newest of all, so with the switch off they would stand out if they were listed.
export function switchFixture(on,{main=null}={}){
  const data=settingsData(intervalsStatus('active')),row=(metric,value,unit)=>({id:'key-'+metric,source_id:KEY_SOURCE.id,source_kind:'api_key',source_label:KEY_SOURCE.label,metric,local_date:'2026-11-20',timezone:'Europe/Copenhagen',observed_at:null,value,unit,
    original_value:value,original_unit:unit,hrv_type:metric==='hrv'?'SDNN':null,scale_max:null,manual_override:0,provider_revision:null,provider_event_id:null,created_at:INTERVALS_NOW,updated_at:INTERVALS_NOW});
  return {...data,api_enabled:on,garmin_ui:{},intervals_ui:{},metric_sources:[...data.metric_sources,KEY_SOURCE],
    metric_preferences:main?['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:main,updated_at:INTERVALS_NOW-86400000})):[],
    daily_metric_values:[...data.daily_metric_values,row('weight',80.1,'kg'),row('hrv',61,'ms'),row('resting_hr',49,'bpm'),row('sleep_hours',8.25,'h')]};
}
export function settingsFixesPages(){
  const tabs=tab=>{const data=settingsLayoutFixture('tabs');return settingsPage(data,{now:SETTINGS_LAYOUT_NOW,extra:renderTextSettings(data),tab});};
  return SETTINGS_FIXES_PAGES.map(([name,width,theme,what])=>[name,width,theme,['on','off'].includes(what)?settingsPage(switchFixture(what==='on'),{now:INTERVALS_NOW,tab:'connections'}):tabs(what)]);
}
export function buildSettingsFixesPreviews(css,captureCss){
  writeReviewPages(new URL('../../previews/settings-fixes-1/',import.meta.url),settingsFixesPages(),css,captureCss);
  for(const [name] of SETTINGS_FIXES_PAGES)console.log(`Generated previews/settings-fixes-1/${name}.html`);
}
