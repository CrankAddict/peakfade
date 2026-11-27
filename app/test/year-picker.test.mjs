import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderMonthPicker, renderYearPicker, renderLogRow, calendarLabel } from '../public/lib/logs-ui.js';
import { allLogEntries } from '../public/lib/logs.js';
import { calendarLogsFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
test('Coach: the month picker year opens a twelve-year choice', () => {
  const p = renderMonthPicker('2030-03', 2030, '2026-11');
  assert.match(p, /<button type="button" class="picker-year-toggle" data-picker-years="2030" data-picker-from="2030" data-picker-for="month" aria-label="2030, choose year">2030</);
  assert.equal((p.match(/aria-current/g) || []).length, 1);
  const y = renderYearPicker(2026, 2026, '2026-11', 'logs-month');
  assert.match(y, /^<div class="month-picker" data-picker-for="logs-month" role="group" aria-label="Choose year">/);
  assert.deepEqual([...y.matchAll(/data-picker-year="(\d+)"/g)].map(m => +m[1]), Array.from({ length: 12 }, (_, i) => 2020 + i));
  assert.match(y, /<strong>2020–2031<\/strong>/);
  assert.match(y, /data-picker-year="2026" data-picker-for="logs-month" aria-current="true" class="picker-today">2026</);
  assert.equal((y.match(/aria-current/g) || []).length, 1);
  assert.match(y, /data-picker-years="2008" data-picker-for="logs-month" aria-label="Earlier years">/);
  assert.match(y, /data-picker-years="2032" data-picker-for="logs-month" aria-label="Later years">/);
  assert.match(y, /data-picker-month="2026-11" data-picker-for="logs-month">This month</);
  assert.doesNotMatch(renderYearPicker(2040, 2026, '2026-11'), /aria-current/);
  assert.match(renderYearPicker(1900, 1850, '2026-11'), /data-picker-years="1888" data-picker-for="month" aria-label="Earlier years" disabled/);
  const last = renderYearPicker(2199, 2400, '2026-11');
  assert.match(last, /<strong>2188–2199<\/strong>/); assert.match(last, /aria-label="Later years" disabled/);
  assert.match(renderYearPicker(2030, 2036, ''), /<strong>2032–2043<\/strong>/);
  assert.match(renderYearPicker(2030, 'x', ''), /<strong>1900–1911<\/strong>/);
  const app = read('../public/app.js');
  for (const part of ['function openYearPicker', 'button.dataset.pickerYears', 'logsUI.renderYearPicker(']) assert.ok(app.includes(part), part);
});
test('Coach: every All entries row has a date line, untimed rows show the day without a zone', () => {
  const data = calendarLogsFixture(), opts = { now: FIXTURE_NOW };
  for (const row of allLogEntries(data, opts)) {
    const html = renderLogRow(data, row, { ...opts, dayHeading: true });
    assert.match(html, /<span class="entry-date fine">[^<]+<\/span>/, row.kind + ' ' + row.id);
    if (row.at == null) { assert.ok(html.includes('<span class="entry-date fine">' + calendarLabel(row.day, data.settings, FIXTURE_NOW) + (row.kind==='checkin'?' · Time not set':'') + '</span>')); assert.doesNotMatch(html, /CET|CEST|GMT|UTC/); }
  }
});
