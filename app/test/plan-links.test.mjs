import test from 'node:test';
import assert from 'node:assert/strict';
import {renderHome, renderJabs, footer} from '../public/lib/render.js';
import {plannerFixture, FIXTURE_NOW as now} from '../scripts/fixtures.mjs';

// Daniel 58542 (322a): Plan stays in the top menu and gets a plain text link on
// Overview and on the Doses page. "Log dose" stays the only button on Doses.
test('Overview links to Plan under the next dose when a plan is active', () => {
  const data = plannerFixture(), html = renderHome(data, {now});
  assert.match(html, /<\/div><p class="fine open-plan"><a href="#plan">Open plan<\/a><\/p>/);
  assert.ok(html.indexOf('class="next-plans"') < html.indexOf('class="fine open-plan"'));
  assert.doesNotMatch(html, /Plan your doses/);
  const none = renderHome({...data, plans: []}, {now});
  assert.doesNotMatch(none, /Open plan/);
  assert.match(none, /<a href="#plan\/new">Plan your doses<\/a>/);
});

test('Doses names the soonest planned dose with a text link and keeps one button', () => {
  const data = plannerFixture(), html = renderJabs(data, {now}), head = html.slice(0, html.indexOf('</header>')), after = html.slice(html.indexOf('</header>'));
  assert.match(after, /^<\/header><p class="plan-line">Next planned dose: <strong>0\.8\smg\sOzempic<\/strong>, Fri\s15\sMar\s17:00\sCET · <a href="#plan">Open plan<\/a><\/p>/);
  assert.equal((head.match(/<button/g) || []).length, 1);
  const none = renderJabs({...data, plans: []}, {now});
  assert.match(none, /<p class="plan-line"><a href="#plan\/new">Plan your doses<\/a><\/p>/);
});

test('Doses shows no plan prompt when viewing someone else without a plan, and escapes names', () => {
  const data = plannerFixture();
  assert.doesNotMatch(renderJabs({...data, plans: [], view_context: {role: 'watch'}}, {now}), /plan-line/);
  const custom = {...data, choices: data.choices.map(c => c.id === data.plans[0].medication_id ? {...c, name: '<b>x</b>'} : c)};
  const html = renderJabs(custom, {now});
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>x<\/b>/);
});

// Daniel 58570 (327b): one quiet Calculators link in the app footer, signed in and out.
test('The app footer links once to the website calculators, before Privacy', () => {
  for (const signedIn of [true, false]) {
    const html = footer(signedIn), links = [...html.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(m => [m[1], m[2]]);
    const at = links.findIndex(([, label]) => label === 'Calculators');
    assert.ok(at >= 0);
    assert.equal(links.filter(([, label]) => label === 'Calculators').length, 1);
    assert.equal(links[at][0], 'https://peakfade.com/calculators/');
    assert.equal(links[at + 1][1], 'Privacy');
  }
});
