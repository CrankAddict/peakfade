import { settingsPage } from '../public/lib/render.js';
import { renderTextSettings } from '../public/lib/planner-ui.js';
import { oauthPreviewData } from './oauth-fixtures.mjs';
import { API_KEYS_NOW } from './api-keys-fixtures.mjs';
// Settings fixes round: an AI connection below its consent ceiling (its Reconnect
// link), on the Connections tab that holds Keys and AI connections.
export const SETTINGS_FIX_NOW=API_KEYS_NOW;
export const SETTINGS_FIX_VARIANTS=[390,768,1440].flatMap(width=>['light','dark'].map(theme=>({name:`settings-reconnect-${width}-${theme}`,kind:'reconnect',width,theme})));
export function settingsFixFixture() {
  return oauthPreviewData('settings-owner-reconnect');
}
export function renderSettingsFixPreview() {
  const data=settingsFixFixture();
  return settingsPage(data,{now:SETTINGS_FIX_NOW,extra:renderTextSettings(data),tab:'connections'});
}
