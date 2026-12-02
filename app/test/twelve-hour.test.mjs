import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { formatTime, formatClock, localInput } from '../public/lib/time.js';
import { entryStamp } from '../public/lib/entry-time.js';
import { checkInStamp } from '../public/lib/check-ins-ui.js';
import { renderHome, renderJabs, renderSettings } from '../public/lib/render.js';
import { renderAllLogs, renderWeight, renderWeightReadout, renderVials } from '../public/lib/logs-ui.js';
import { renderPlan, renderPlanDetails } from '../public/lib/planner-ui.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderWellness } from '../public/lib/wellness.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderChart } from '../public/lib/chart.js';
import { mcpUsageLine } from '../server/mcp.js';
import { appetiteFixture, logsFixture, oralFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';

// 8b (Daniel, 1 Dec 2026): every 12-hour time reads "7:30 am", without a leading zero. 24-hour
// times keep theirs ("07:30"). Made-up data.
const PADDED=/\b0\d:\d\d\s?[ap]\.?m/i;
const settings=time_format=>({timezone:'Europe/Copenhagen',time_format});
const hours=Array.from({length:24},(_,h)=>Date.parse(`2026-11-05T${String(h).padStart(2,'0')}:05:00+01:00`));

test('8b: formatTime writes the clock as formatClock does, at every hour; 24-hour text is unchanged',()=>{
  for(const [h,at] of hours.entries()){
    const twelve=formatTime(at,settings('12')),twentyFour=formatTime(at,settings('24'));
    assert.equal(twelve,`5 Nov 2026, ${formatClock(at,settings('12'))}`);assert.match(twelve,new RegExp(`^5 Nov 2026, ${h%12||12}:05\\s${h<12?'am':'pm'}$`));assert.doesNotMatch(twelve,PADDED);
    assert.equal(twentyFour,`5 Nov 2026, ${String(h).padStart(2,'0')}:05`);
    assert.equal(formatTime(at,settings('12'),true),'5 Nov');assert.equal(formatTime(at,settings('24'),true),'5 Nov');
  }
  assert.match(formatTime(Date.parse('2026-11-05T06:30:00Z'),settings('12')),/^5 Nov 2026, 7:30\sam$/);assert.equal(formatTime(Date.parse('2026-11-05T06:30:00Z'),settings('24')),'5 Nov 2026, 07:30');
  assert.equal(localInput(Date.parse('2026-11-05T06:30:00Z'),settings('12')).time,'7:30 AM');
});
test('8b: entry rows, check-ins, the weight readout, the level graph and the MCP usage line have no leading zero',()=>{
  const item={id:'x',occurred_at:'2026-11-05T06:30:00Z',timezone:'Europe/Copenhagen'};
  for(const html of [entryStamp(item,settings('12'),'jab'),checkInStamp(item,settings('12'))])assert.match(html,/5 Nov 2026, 7:30\sam/);
  for(const html of [entryStamp(item,settings('24'),'jab'),checkInStamp(item,settings('24'))])assert.match(html,/5 Nov 2026, 07:30/);
  const weight={settings:{...settings('12'),weight_unit:'kg'},jabs:[],choices:[],substances:[],weights:[{...item,kg:80,date_only:0}],api_enabled:false};
  assert.match(renderWeightReadout(weight),/Thu 5 Nov 2026, 7:30\sam CET/);
  const s={id:'s',name:'Sample',halfLife:96,tmax:24,F:1},at=Date.parse(item.occurred_at),chart=format=>renderChart({jabs:[{at,dose:1,substance:'s'}],planned:[],substances:[s],now:at+86400000,start:at-86400000,end:at+86400000,settings:settings(format)});
  assert.match(chart('12'),/<title>Sample: 1 mg, 5 Nov 2026, 7:30\sam<\/title>/);assert.match(chart('24'),/<title>Sample: 1 mg, 5 Nov 2026, 07:30<\/title>/);
  const usage={status:'available',used:12,remaining:1988,reset_at:'2026-11-05T06:30:00Z',timezone:'Europe/Copenhagen'};
  assert.match(mcpUsageLine(usage,'12'),/resets 7:30\sam Europe\/Copenhagen \(5 Nov\)\.$/);assert.match(mcpUsageLine(usage,'24'),/resets 07:30 Europe\/Copenhagen \(5 Nov\)\.$/);
});
test('8b: whole pages with the 12-hour clock have no padded time, and have times at all',()=>{
  for(const [name,make] of [['appetite',appetiteFixture],['logs',logsFixture],['oral',oralFixture]]){
    const data=make(),opts={now:FIXTURE_NOW,staticOpen:true};data.settings.time_format='12';
    // Entries in the early morning and early afternoon, where a zero would show.
    data.jabs.forEach((j,i)=>{j.occurred_at=j.occurred_at.slice(0,11)+(i%2?'06:30:00.000Z':'12:05:00.000Z');});
    const pages={home:renderHome(data,opts),doses:renderJabs(data,opts),entries:renderAllLogs(data,opts),weight:renderWeight(data,opts),supplies:renderVials(data,opts),plan:renderPlan(data,opts),details:renderPlanDetails(data),recap:renderRecap(data,opts),wellness:renderWellness(data,{...opts,periodNow:FIXTURE_NOW}),day:renderDayView(data,'2030-03-11',opts),settings:renderSettings(data,opts)};
    for(const [page,html] of Object.entries(pages))assert.doesNotMatch(html,PADDED,`${name} ${page}: ${PADDED.exec(html)?.[0]}`);
    assert.match(pages.doses,/\b[1-9]:\d\d\s[ap]m/,name);
  }
});
test('8b: no formatter pads a 12-hour hour: each one that can write 12-hour times asks for a plain hour there',()=>{
  const files=[...readdirSync(new URL('../public/lib/',import.meta.url),{recursive:true}).filter(n=>n.endsWith('.js')).map(n=>'../public/lib/'+n),'../public/app.js',...readdirSync(new URL('../server/',import.meta.url)).filter(n=>n.endsWith('.js')).map(n=>'../server/'+n),'../mcp-ui/charts.js','../mcp-ui/view.js'];
  let found=0;
  for(const file of files){
    const source=readFileSync(new URL(file,import.meta.url),'utf8');
    for(const match of source.matchAll(/(?:new Intl\.DateTimeFormat|dateFormat)\([\s\S]*?\)\s*\.format/g))if(/'h12'|hour12/.test(match[0])){found++;assert.match(match[0],/\?\s*'numeric'\s*:\s*'2-digit'/,file+': '+match[0]);}
  }
  assert.equal(found,3,'formatTime, formatClock and the MCP usage line');
});
