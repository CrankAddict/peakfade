import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// 105a/107b: the manifest defaults to the dark theme colour (Daniel 107b: Firefox
// on Android colours the navigation bar from the plain manifest colours) and keeps
// the light theme through user_preferences.color_scheme.light (W3C Manifest
// Incubations). Browsers that do not know the member ignore it.
const read=path=>readFileSync(new URL('../public/'+path,import.meta.url),'utf8');
test('107b: the manifest is valid JSON with the dark default and the light entry, matching the page colours',()=>{
  const manifest=JSON.parse(read('manifest.webmanifest')),css=read('styles.css'),index=read('index.html');
  assert.equal(manifest.theme_color,'#1c1e20');assert.equal(manifest.background_color,'#1c1e20');
  assert.deepEqual(manifest.user_preferences,{color_scheme:{light:{background_color:'#faf9f6',theme_color:'#faf9f6'}}});
  const light=/:root\{color-scheme:light;--paper:(#[0-9a-f]{6});/.exec(css)[1],dark=/:root\[data-theme="dark"\]\{color-scheme:dark;--paper:(#[0-9a-f]{6});/.exec(css)[1];
  assert.equal(dark,manifest.theme_color);assert.equal(light,manifest.user_preferences.color_scheme.light.theme_color);
  assert.match(index,new RegExp(`<meta name="theme-color" media="\\(prefers-color-scheme: light\\)" content="${light}">`));
  assert.match(index,new RegExp(`<meta name="theme-color" media="\\(prefers-color-scheme: dark\\)" content="${dark}">`));
  // Only these colour keys changed; the installed identity stays the same.
  assert.deepEqual(Object.keys(manifest),['id','name','short_name','start_url','scope','display','lang','background_color','theme_color','user_preferences','icons']);
  assert.equal(manifest.id,'/');assert.equal(manifest.start_url,'/');assert.equal(manifest.display,'standalone');
});
