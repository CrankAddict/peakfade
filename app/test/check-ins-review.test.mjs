import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {appetiteFixture,FIXTURE_NOW} from '../scripts/fixtures.mjs';
import {chartBounds,rangeFor} from '../public/lib/chart.js';
import {renderHome,renderJabs,engineJabs} from '../public/lib/render.js';
import {renderWellness} from '../public/lib/wellness.js';
import {renderCheckIns} from '../public/lib/check-ins-ui.js';
import {renderLogRow,renderEffects} from '../public/lib/logs-ui.js';
import {allLogEntries} from '../public/lib/logs.js';
const opts={now:FIXTURE_NOW};
test('Overview range previews retain the Level graph and omit Check-ins graph-only content',()=>{
  for(const [name,width,frame,label] of [['checkin-overview-3m-phone',320,360,'3m'],['checkin-overview-all-phone',320,360,'All'],['checkin-overview-all-desktop',1136,1280,'All']]){
    const html=readFileSync(new URL(previewName(`../../preview/${name}.html`),import.meta.url),'utf8');
    levelFits(html,width);assert.ok(html.includes(`--preview-width:${frame}px`));
    assert.ok(html.includes(`data-range="${label}" aria-pressed="true"`));
    assert.doesNotMatch(html,/checkin-graph|checkin-plot|data-checkin-summary|Daily values|Filled dot/);
  }
});
const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
function levelFits(html,width){
  const svg=html.slice(html.indexOf('id="chart"')).match(/<svg\b[\s\S]*?<\/svg>/)?.[0],b=chartBounds(width);
  assert.ok(svg);assert.equal(Number(svg.match(/viewBox="0 0 ([^ ]+)/)[1]),width);
  assert.ok(svg.includes(`x1="${b.left}" x2="${b.right}"`));
  assert.equal([...svg.matchAll(/<text x="[^"]+" y="250" text-anchor="[^"]+" class="axis">/g)].length,4);
}
test('Level selected ranges retain their width and date axis on phones/laptops, including All and DST',()=>{
  for(const width of [320,350,836,1136])for(const timezone of ['Europe/Copenhagen','America/New_York'])for(const label of ['2w','1m','3m','All']){
    const data=appetiteFixture();data.settings.timezone=timezone;
    if(label==='All')data.jabs.push({...data.jabs[0],id:'long-history',occurred_at:'2020-01-01T12:00:00Z'});
    const range=rangeFor(label,FIXTURE_NOW,engineJabs(data)),html=renderHome(data,{...opts,range,chartWidth:width});
    levelFits(html,width);assert.doesNotMatch(html,/level-plot|data-graph-scroll|Scroll the graph|checkin-graph/);
  }
  const html=renderHome(appetiteFixture(),{...opts,range:{start:Date.parse('2030-03-01T11:00:00Z'),end:Date.parse('2030-04-01T10:00:00Z')},chartWidth:320});
  levelFits(html,320);assert.throws(()=>levelFits(html.replace('viewBox="0 0 320 270"','viewBox="0 0 700 270"'),320));
});
test('Level keeps pan-y and no graph scroll overrides',()=>{
  const touch=source=>{
    assert.match(source,/\.chart\{[^}]*touch-action:pan-y/);
    assert.doesNotMatch(source,/\.chart[^{}]*\{[^}]*touch-action:auto|level-plot|direction:rtl/);
  };
  touch(css);assert.throws(()=>touch(css+'\n.chart{touch-action:auto}'));
});
test('Coach: timed check-ins use the neighbouring All entries date and clock format while Jabs keeps its year',()=>{
  const data=appetiteFixture(),rows=allLogEntries(data,opts),jab=rows.find(r=>r.kind==='jab'),check=rows.find(r=>r.kind==='checkin'&&r.at!=null);
  const stamp=html=>html.match(/<span class="entry-date fine">([^<]+)<\/span>/)[1];
  for(const time_format of ['12','24'])for(const occurred_at of ['2030-03-14T10:58:00Z','2029-11-04T06:30:00Z']){
    data.settings.time_format=time_format;
    const at=Date.parse(occurred_at),item={occurred_at,timezone:'America/New_York'};
    assert.equal(stamp(renderLogRow(data,{...check,at,item:{...check.item,...item}},opts)),stamp(renderLogRow(data,{...jab,at,item:{...jab.item,...item}},opts)));
  }
  const current=renderLogRow(data,check,opts);assert.doesNotMatch(stamp(current),/2030/);
  assert.match(renderWellness(data,opts),/14 Mar 2030, 11:58/);
  const unknown=renderLogRow(data,rows.find(r=>r.kind==='checkin'&&r.at==null),opts);assert.match(unknown,/Time not set/);
});
test('Coach: latest today is based only on timed check-ins; unknown copies remain visible in history',()=>{
  const data=appetiteFixture(),unknown={...data.check_ins.find(r=>r.time_not_set),local_date:'2030-03-14'};
  assert.doesNotMatch(renderCheckIns({...data,check_ins:[unknown]},opts),/Latest check-in today/);
  assert.match(renderCheckIns({...data,check_ins:[unknown]},{...opts,history:true}),/Time not set/);
  assert.match(renderCheckIns({...data,check_ins:[unknown,...data.check_ins]},opts),/Latest check-in today: 11:58 CET/);
  assert.doesNotMatch(renderCheckIns({...data,check_ins:data.check_ins.filter(r=>r.local_date<'2030-03-14')},opts),/Latest check-in today/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
