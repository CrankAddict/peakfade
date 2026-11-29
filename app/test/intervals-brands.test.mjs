import test from 'node:test';
import assert from 'node:assert/strict';
import { renderIntervalsSettings } from '../public/lib/intervals-ui.js';
import { INTERVALS_GARMIN_NOTE } from '../server/intervals/core.js';
import { intervalsStatus, INTERVALS_NOW } from '../scripts/intervals-fixtures.mjs';

// 514a/517a/520a/521a: before connecting, Settings > Intervals.icu says which devices reach it.
const settings={timezone:'Europe/Copenhagen',time_format:'24'};
const section=(state,extra={})=>renderIntervalsSettings({intervals_enabled:true,intervals_note:INTERVALS_GARMIN_NOTE,settings,intervals:intervalsStatus(state,extra)},{now:INTERVALS_NOW,ui:{}});

test('Intervals.icu Works with line: shown before connecting, first fact, companion app named as not Peakfade',()=>{
  const none=section('none');
  assert.match(none,/Works with/);
  for(const brand of ['Garmin','Polar','Suunto','COROS','Huawei','Amazfit','Oura','WHOOP','Apple Health','Fitbit','Samsung Health','Health Sync','IntervalsWellnessSync','HealthFit','SmartScaleSync','Withings','Renpho','Eufy','Xiaomi'])assert.ok(none.includes(brand),brand);
  assert.match(none,/not made by Peakfade/);
  assert.ok(none.indexOf('Works with')<none.indexOf('What Peakfade reads'));
  // 521a: IntervalsWellnessSync, HealthFit and SmartScaleSync named; Google Fit left out (its API ends with 2026).
  assert.doesNotMatch(none,/Google Fit/);
  assert.equal(none.split('Works with').length-1,1);
});

test('Intervals.icu Works with line: not repeated once connected or importing',()=>{
  for(const state of ['connected','importing'])assert.doesNotMatch(section(state),/Works with/,state);
});
