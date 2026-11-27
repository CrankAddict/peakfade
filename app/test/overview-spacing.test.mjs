import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderHome} from '../public/lib/render.js';
import {renderNext} from '../public/lib/planner-ui.js';
import {logNavigation,logFilters} from '../public/lib/logs-ui.js';
import {plannerFixture,withLogs,FIXTURE_NOW} from '../scripts/fixtures.mjs';

const opts={now:FIXTURE_NOW};

test('Overview omits the Next dose block when no plan is active',()=>{
  const none=withLogs(plannerFixture(false));none.plans=[];
  assert.equal(renderNext(none,FIXTURE_NOW),'');
  assert.doesNotMatch(renderHome(none,opts),/next-plans/);
  const inactive=withLogs(plannerFixture(false));
  assert.ok((inactive.plans??[]).length>0,'fixture has a plan');
  inactive.plans=inactive.plans.map(p=>({...p,active:false}));
  assert.equal(renderNext(inactive,FIXTURE_NOW),'');
  const planned=withLogs(plannerFixture(false));
  assert.match(renderNext(planned,FIXTURE_NOW),/class="next-plans"><p><span class="jab-summary-unit"><strong><a href="#plan\/2030-03-15">Next dose/);
});

test('Phone Overview tightens the Now gap and keeps the 44 px Log weight target',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.ok(css.includes('@media(max-width:760px){.levels .levels-grid{margin-top:4px}}'));
  assert.ok(css.includes('.home-summary .weight-now{margin:0}'));
  assert.doesNotMatch(css,/\.home-weight button\{[^}]*min-height:0/);
});

test('Logs sub-navigation lists All entries last',()=>{
  const ids=[...logNavigation('all-entries').matchAll(/href="#([a-z-]+)"/g)].map(m=>m[1]);
  assert.deepEqual(ids,['doses','wellness','supplies','recap','all-entries']);
  assert.match(logNavigation('all-entries'),/href="#all-entries" aria-current="page">All entries<\/a><\/nav>/);
});

test('All entries filter is one labelled dropdown, not a second button row',()=>{
  const html=logFilters('all');
  assert.match(html,/^<label class="log-filter">Show in the list<select name="log_filter">/);
  assert.deepEqual([...html.matchAll(/<option value="([a-z]+)"/g)].map(m=>m[1]),['all','jab','weight','effect','checkin','feeling','hunger','cravings','readiness']);
  assert.match(html,/<option value="all" selected>Everything<\/option>/);
  assert.match(logFilters('weight'),/<option value="weight" selected>Weight<\/option>/);
  assert.doesNotMatch(html,/<button|data-scroll-row|aria-pressed/);
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.match(css,/\.log-filter select\{width:auto;max-width:100%/);
});

test('Logs sub-menu lines span the content width, items sit inset and centred between them and Good/OK/Poor clear the line below',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  // The negative top margins cancel main's top padding, so both lines frame the 48 px row evenly.
  assert.ok(css.includes('main{min-width:0;padding:32px 40px 24px}'));
  assert.ok(css.includes('main{padding:22px 20px 18px}'));
  assert.ok(css.includes('main{max-width:1200px;margin:auto;padding:24px 32px}'));
  assert.ok(css.includes('.scroll-row:has(>.log-navigation){position:relative;display:block;margin:-22px 0 20px;border-bottom:2px solid var(--muted)}'));
  assert.ok(css.includes('@media(min-width:761px){\n  .scroll-row:has(>.log-navigation){margin-top:-24px}\n  .log-navigation{justify-content:flex-start;gap:28px;padding:2px 16px;font-size:15px}\n}'));
  assert.ok(css.includes('.log-navigation{justify-content:space-between;gap:8px;margin:0;border-bottom:0;padding:3px 12px 1px;font-size:14px}'));
  assert.ok(css.includes('.log-navigation a{display:flex;align-items:center;min-height:44px;padding:0}'));
  assert.match(css,/\.scroll-row:has\(>\.log-navigation\)>\.scroll-cue\{position:absolute;/);
  assert.ok(css.includes('.scroll-row:has(>.log-navigation)>.log-navigation{max-width:none}'));
  assert.ok(css.includes('.feeling-choices+details{margin-top:16px}'));
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(html,/<link rel="icon" href="\/icons\/icon-192.png" sizes="192x192" type="image\/png">/);
});

test('Time zones are grouped by UTC offset, west to east, with places alphabetical inside each offset',async()=>{
  const {zoneSelect,zoneOptionLabel,offsetMinutes,utcOffset}=await import('../public/lib/entry-time.js');
  for(const at of [FIXTURE_NOW,Date.parse('2030-07-14T12:00:00Z')]){
    const html=zoneSelect('Europe/Copenhagen',{at});
    const groups=[...html.matchAll(/<optgroup label="([^"]+)">([\s\S]*?)<\/optgroup>/g)].map(m=>({heading:m[1],options:[...m[2].matchAll(/<option value="([^"]+)"(?: selected)?>([^<]+)<\/option>/g)].map(o=>({value:o[1],label:o[2].replaceAll('&amp;','&')}))}));
    assert.ok(groups.length>20);
    const seen=new Set();let previous=-Infinity;
    for(const group of groups){
      assert.ok(!seen.has(group.heading),group.heading);seen.add(group.heading);
      const offsets=new Set(group.options.map(o=>offsetMinutes(at,o.value)));
      assert.equal(offsets.size,1,group.heading);const [offset]=offsets;
      assert.ok(offset>previous,group.heading);previous=offset;
      for(const o of group.options){assert.equal(utcOffset(at,o.value),group.heading);assert.equal(o.label,zoneOptionLabel(o.value,at));}
      const labels=group.options.map(o=>o.label);
      assert.deepEqual(labels,[...labels].sort((a,b)=>a.localeCompare(b,'en',{sensitivity:'base'})),group.heading);
    }
    assert.equal((html.match(/ selected>/g)||[]).length,1);
    const home=groups.find(g=>g.options.some(o=>o.value==='Europe/Copenhagen'));
    assert.equal(home.heading,at===FIXTURE_NOW?'UTC+1':'UTC+2');
    assert.ok(home.options.some(o=>o.value.startsWith('Africa/')),'Africa and Europe share an offset group');
    assert.ok(groups.find(g=>g.heading==='UTC').options.some(o=>o.value==='UTC'));
  }
});
