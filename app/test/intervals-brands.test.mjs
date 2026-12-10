import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderIntervalsSettings } from '../public/lib/intervals-ui.js';
import { INTERVALS_GARMIN_NOTE } from '../server/intervals/core.js';
import { intervalsStatus, INTERVALS_NOW } from '../scripts/intervals-fixtures.mjs';
import { renderSources } from '../public/lib/sources.js';
import { oralFixture } from '../scripts/fixtures.mjs';

// 514a/517a/520a/521a: before connecting, Settings > Intervals.icu says which devices reach it.
const settings={timezone:'Europe/Copenhagen',time_format:'24'};
const section=(state,extra={})=>renderIntervalsSettings({intervals_enabled:true,intervals_note:INTERVALS_GARMIN_NOTE,settings,intervals:intervalsStatus(state,extra)},{now:INTERVALS_NOW,ui:{}});

test('Intervals.icu Works with line: shown before connecting, first fact, companion app named as not Peakfade',()=>{
  const none=section('none');
  assert.match(none,/Works with/);
  for(const brand of ['Garmin','Polar','Suunto','COROS','Huawei','Amazfit','Oura','WHOOP','Apple Health','Fitbit','Samsung Health','Intervals.icu Android app','IntervalsWellnessSync','HealthFit','SmartScaleSync','Withings','Renpho','Eufy','Xiaomi'])assert.ok(none.includes(brand),brand);
  // Round 5 part 2a: the approved Works with text, exactly; Health Sync is no longer named.
  assert.ok(none.includes('<dt>Works with</dt><dd>Anything that reaches your Intervals.icu wellness records. Garmin, Polar, Suunto, COROS, Huawei, Amazfit, Oura and WHOOP sync there directly. Companion apps cover the rest: the Intervals.icu Android app for Samsung Health, Fitbit and others, IntervalsWellnessSync or HealthFit for Apple Health, and SmartScaleSync for smart scales such as Withings, Renpho, Eufy and Xiaomi. These apps are not made by Peakfade. Which values arrive depends on the device.</dd>'));
  assert.doesNotMatch(none,/Health Sync/);
  assert.match(none,/not made by Peakfade/);
  assert.ok(none.indexOf('Works with')<none.indexOf('What Peakfade reads'));
  // 521a: IntervalsWellnessSync, HealthFit and SmartScaleSync named; Google Fit left out (its API ends with 2026).
  assert.doesNotMatch(none,/Google Fit/);
  assert.equal(none.split('Works with').length-1,1);
});

test('Intervals.icu Works with line: not repeated once connected or importing',()=>{
  for(const state of ['connected','importing'])assert.doesNotMatch(section(state),/Works with/,state);
});

// 524a: connected accounts get one Devices row that links to the homepage list.
test('Intervals.icu Devices row: only once connected, links to the homepage device list in a new tab',()=>{
  const connected=section('connected');
  assert.match(connected,/<dt>Devices<\/dt><dd><a href="https:\/\/peakfade\.com\/#devices" target="_blank" rel="noreferrer">See what works via Intervals\.icu<\/a><\/dd>/);
  assert.ok(connected.indexOf('<dt>Devices</dt>')>connected.indexOf('Imported so far')&&connected.indexOf('<dt>Devices</dt>')<connected.indexOf('Keys and AI connections'));
  assert.equal(connected.split('<dt>Devices</dt>').length-1,1);
  for(const state of ['none','importing'])assert.doesNotMatch(section(state),/<dt>Devices<\/dt>/,state);
});

// 525a: Facts and sources > Wellness names weight and both connections and links to the device list.
test('Facts and sources Wellness sentence: weight, Garmin or Intervals.icu, link to the homepage device list',()=>{
  // i18n-3-9: the sentence is the catalog's (sources.wellness.sources, its link a tag); sources.js supplies the address.
  const src=readFileSync(new URL('../public/lib/sources.js',import.meta.url),'utf8'),catalog=readFileSync(new URL('../public/lib/i18n/en/sources.js',import.meta.url),'utf8');
  assert.ok(catalog.includes("'sources.wellness.sources':'Weight, resting heart rate, HRV and sleep can be entered by hand or come from Garmin or Intervals.icu. <link>See which devices work</link>.'"));
  assert.ok(src.includes('<a href="https://peakfade.com/#devices" target="_blank" rel="noreferrer">${html}</a>'));
  assert.ok(renderSources(oralFixture()).includes('<p>Weight, resting heart rate, HRV and sleep can be entered by hand or come from Garmin or Intervals.icu. <a href="https://peakfade.com/#devices" target="_blank" rel="noreferrer">See which devices work</a>.</p>'));
  assert.ok(!src.includes('come from a connected source')&&!catalog.includes('come from a connected source'));
});
