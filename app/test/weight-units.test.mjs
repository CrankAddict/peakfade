import test from 'node:test';
import assert from 'node:assert/strict';
import { weightTrendFixture, WEIGHT_TREND_NOW as now } from '../scripts/weight-trend-fixtures.mjs';
import { keepAmountUnits } from '../public/lib/chart.js';
import { renderHome } from '../public/lib/render.js';
import { renderWeight, renderAllLogs, settingsWeight, renderLogForm } from '../public/lib/logs-ui.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now});
import { renderWellness } from '../public/lib/wellness.js';
import { detail } from '../public/lib/coach-view.js';
import { weightParts } from '../mcp-ui/charts.js';

const breakable = /\d[ \r\n\t]+(?:kg|lb)\b/;
for (const unit of ['kg', 'lb']) {
  test('270a: visible weight amounts keep their units in ' + unit, () => {
    const data = weightTrendFixture();
    data.settings.weight_unit = unit;
    data.settings.goal_weight_kg = 75;
    const recent = data.weights.find(row => row.id === 'trend-0');
    recent.notes = 'From 85\tkg to 180\nlb.';
    const original = JSON.stringify(data);
    const options = { now, chartWidth: 320 };
    const coach = { ...data, view_context: {role: 'watch', shared_name: 'Alex'} };
    const chart = weightParts({weight: data, now}, 362, recent.id);
    const views = [
      renderHome(data, options), settingsWeight(data, now), renderWeight(data, {...options, crosshair:recent.id}),
      renderAllLogs(data, {...options, filter:'weight'}), renderWellness(data, options),
      renderRecap(data, options), recapDay(data, '2026-11-21', options),
      detail(coach, 'weight', recent.id), chart.graph, chart.readout,
    ];
    for (const html of views) {
      const text = html.replace(/<\/?(?:span|b|strong)\b[^>]*>/g, '').replace(/<[^>]+>/g, '|');
      assert.match(text, new RegExp('\\d\\u00a0' + unit + '\\b'));
      assert.doesNotMatch(text, breakable);
    }
    assert.match(views[2], new RegExp('\\u00a0' + unit + '/week'));
    assert.match(views[2], new RegExp('\\u00a0' + unit + ' to go'));
    assert.match(views[6], /From 85\u00a0kg to 180\u00a0lb/);
    assert.match(chart.graph, new RegExp('<title>[^<]+\\d\\u00a0' + unit));
    assert.match(chart.readout, new RegExp('7-day average [\\d.]+\\u00a0' + unit));
    const quick = renderLogForm('weight', data, {now, quick:true});
    assert.ok(quick.includes('Weight (' + unit + ')'));
    assert.match(quick, /value="" placeholder="e\.g\. [\d.]+"/);
    assert.equal(JSON.stringify(data), original);
  });
}

test('270a: only recognised unit boundaries attach and number precision survives', () => {
  const raw = '80.000 kg, -0.50 lb/week, 1 mg, 2 kgs, 2 lbs, 30 min.';
  assert.match(raw, breakable);
  assert.equal(keepAmountUnits(raw), '80.000\u00a0kg, -0.50\u00a0lb/week, 1\u00a0mg, 2 kgs, 2 lbs, 30 min.');
  assert.equal(keepAmountUnits('12\tmg'), '12\tmg');
  assert.equal(keepAmountUnits(keepAmountUnits(raw)), keepAmountUnits(raw));
});
