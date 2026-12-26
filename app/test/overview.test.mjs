import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DAY,HOUR,summary} from '../public/lib/engine.js';
import {phaseAt,phaseTexts,phaseDuration,nextPhaseChange,ownDayPattern,recentEffectTip,DEFAULT_TIPS,WATCH} from '../public/lib/phases.js';
import {sideEffectDays} from '../public/lib/logs.js';
import {renderPhases,graphData,phaseTextPayload,renderTextSettings,renderPlan} from '../public/lib/planner-ui.js';
import {renderHome,renderJabForm,orderedJabSites,thresholdVisible,engineJabs} from '../public/lib/render.js';
import {renderReadout,renderChart,renderKey,escapeHTML as e,COLORS} from '../public/lib/chart.js';
import {renderLogRow,renderHomeWeight} from '../public/lib/logs-ui.js';
import {zoneOptionLabel} from '../public/lib/entry-time.js';
import {renderSources,sourceTarget,REFERENCES,TIP_SOURCES} from '../public/lib/sources.js';
import {localDate,wallInstant} from '../public/lib/planner.js';
import {withLogs,plannerFixture,phaseDaysFixture,FIXTURE_NOW} from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const now=FIXTURE_NOW,opts={now};
const clean=()=>({...withLogs(plannerFixture()),plans:[],occurrence_overrides:[],phase_text_overrides:[],side_effects:[],feelings:[]});
const state=(data,at=now)=>{const g=graphData(data,at,at+730*DAY);return phaseAt(g.jabs,g.planned,data.substances[0],at,data.settings);};
const plan=(data,date,changes={})=>({...plannerFixture().plans[0],rule:'single',start_date:date,dates:[date],...changes});
const effect=(data,jab,day,id='effect-4',extra={})=>({id:`${jab.id}-${day}-${id}`,effect_id:id,type:data.effect_types.find(t=>t.id===id)?.name,severity:1,occurred_at:new Date(Date.parse(jab.occurred_at)+day*DAY).toISOString(),...extra});

test('O1 weight belongs at the top right of Now, with its own existing quick action and empty state',()=>{
  const data=clean(),html=renderHome(data,opts),level=html.split('<section class="levels"')[1].split('</section>')[0];
  assert.match(level,/class="level-heading"[\s\S]*Now[\s\S]*class="home-weight"/);
  assert.match(level,/<p class="weight-now" aria-label="Latest weight">84\.9\u00a0kg<\/p><p class="weight-context fine">[^<]+<\/p><button[^>]*data-quick-weight="true">Log weight<\/button>/);
  assert.equal((html.match(/data-quick-weight=/g)||[]).length,1);
  data.weights=[];data.jabs=[];const empty=renderHome(data,opts);
  assert.match(empty,/Now[\s\S]*data-quick-weight="true">Log weight/);assert.doesNotMatch(empty,/class="weight-now"|Last dose:/);
  data.weights=clean().weights;data.settings.weight_unit='lb';assert.match(renderHomeWeight(data,opts),/187\.2\u00a0lb/);
  const css=read('../public/styles.css'),heading=css.match(/\.level-heading\{([^}]+)\}/)[1],weight=css.match(/\.weight-now\{([^}]+)\}/)[1];
  const fits=rule=>/display:flex/.test(rule)&&/justify-content:space-between/.test(rule)&&!/min-width:[1-9]/.test(rule);
  assert.ok(fits(heading));assert.equal(fits(heading+';min-width:500px'),false);
  assert.match(weight,/font-size:22px/);assert.match(weight,/overflow-wrap:anywhere/);
  for(const width of [360,390])assert.ok(width-40-16-120>=160,'space for the weight beside the heading; not a pixel proof');
});
test('O2 threshold sentence is conditional on overdue or no next occurrence of the same substance',()=>{
  const data=clean();assert.equal(thresholdVisible(data,'semaglutide',now),true);
  assert.match(renderHome(data,opts),/Without another dose, the estimated level falls below 10% of the latest-dose peak in about \d+ days\./);
  data.plans=[plan(data,'2030-03-15')];assert.equal(thresholdVisible(data,'semaglutide',now),false);
  assert.doesNotMatch(renderHome(data,opts),/10%|10% estimate assumes/);
  data.plans[0].dates.unshift('2030-03-13');data.plans[0].start_date='2030-03-13';
  assert.equal(thresholdVisible(data,'semaglutide',now),true);
  for(const status of ['done','skipped']) {
    data.occurrence_overrides=[{plan_id:data.plans[0].id,original_date:'2030-03-13',status,logged_jab_id:status==='done'?'saved':null}];
    assert.equal(thresholdVisible(data,'semaglutide',now),false,status);
  }
  data.occurrence_overrides=[{plan_id:data.plans[0].id,original_date:'2030-03-13',status:'planned',scheduled_at:'2030-03-16T16:00:00Z'}];
  assert.equal(thresholdVisible(data,'semaglutide',now),false,'moved into the future');
  data.plans[0].substance_id='tirzepatide';assert.equal(thresholdVisible(data,'semaglutide',now),true);
  data.plans=[plan(data,'2030-03-14',{local_time:'12:00'})];assert.equal(thresholdVisible(data,'semaglutide',now),false,'equal to now is not overdue');
});
test('O2 missed occurrence followed by a later logged dose and a future plan is not overdue',()=>{
  for(const switching of [false,true]) {
    const data=withLogs(plannerFixture(switching)),substance=switching?'tirzepatide':'semaglutide';
    assert.equal(thresholdVisible(data,substance,now),false,'8 Mar missed, 11 Mar logged, 15 Mar planned');
    const name=data.substances.find(s=>s.id===substance).name;
    const card=[...renderHome(data,opts).matchAll(/<article class="level-card">[^]*?<\/article>/g)].find(([html])=>html.includes(`<h3>${name}</h3>`))[0];
    assert.doesNotMatch(card,/class="threshold-note"/);
    assert.match(renderHome(data,opts),/class="next-plans"><p><span class="jab-summary-unit"><strong><a href="#plan\/2030-03-15">Next dose[^<]+<\/a><\/strong><\/span><span class="jab-summary-break"> · <\/span><span class="jab-summary-details"><span class="jab-summary-unit">[^<]+<\/span><span class="jab-summary-unit"><span class="jab-summary-separator" aria-hidden="true"> · <\/span>in 1 day/);
    data.plans[0]={...data.plans[0],rule:'single',start_date:'2030-03-08',dates:['2030-03-08']};
    assert.equal(thresholdVisible(data,substance,now),true,'no next planned dose still shows the sentence');
  }
});
test('O2 overdue cutoff is strictly after the latest actual jab of the same substance',()=>{
  const data=clean(),last=Date.parse(data.jabs[0].occurred_at);
  data.plans=[plan(data,'2030-03-11',{dates:['2030-03-11','2030-03-15'],local_time:'12:00'})];
  assert.equal(thresholdVisible(data,'semaglutide',now),false,'occurrence equal to the last jab is not overdue');
  data.occurrence_overrides=[{plan_id:data.plans[0].id,original_date:'2030-03-11',status:'planned',scheduled_at:new Date(last+1).toISOString()}];
  assert.equal(thresholdVisible(data,'semaglutide',now),true,'past occurrence after the last jab is overdue');
  data.jabs.unshift({...data.jabs[0],id:'other-substance',substance_id:'tirzepatide',occurred_at:new Date(now-1).toISOString()},
    {...data.jabs[0],id:'future-jab',occurred_at:new Date(now+DAY).toISOString()});
  assert.equal(thresholdVisible(data,'semaglutide',now),true,'other substances and future jabs do not reset the cutoff');
  data.occurrence_overrides[0].logged_jab_id='saved';
  assert.equal(thresholdVisible(data,'semaglutide',now),false,'linked occurrence is excluded even if still marked planned');
});
test('O2 singular threshold and graph fine print retain the existing estimate',()=>{
  const data=clean();data.jabs=[data.jabs[0]];
  const original=summary(engineJabs(data),'semaglutide',now,data.substances[0]);
  const at=now+(original.daysBelow10-1)*DAY,html=renderHome(data,{now:at});
  assert.match(html,/below 10% of the latest-dose peak in about 1 day\./);assert.doesNotMatch(html,/days\*|10% estimate assumes/);
  assert.match(html,/The graph includes future plans, excludes Not logged entries and keeps substances separate\./);
});
test('O3 top line separates local calendar day from elapsed time, with a plan-only slim progress bar',()=>{
  const {data,times}=phaseDaysFixture(),at=times[0]+18*HOUR,html=renderPhases(data,at);
  assert.match(html,/Day 2 since dose · 1 d 18 h/);assert.match(html,/Day 2 of 7/);assert.match(html,/<progress max="7" value="2"/);
  data.plans=[];assert.doesNotMatch(renderPhases(data,at),/<progress|Day \d+ of/);
  data.jabs=[{...data.jabs[0],occurred_at:'2030-10-26T22:30:00Z'}];
  const after=Date.parse('2030-10-27T23:00:00Z');assert.match(renderPhases(data,after),/Day 1 since dose · 1 d 30 min/);
  assert.equal(phaseDuration(4*DAY+18*HOUR),'4 d 18 h');assert.equal(phaseDuration(10*60000),'10 min');
});
test('O3 next phase countdown comes from the next curve crossing and disappears in final Low',()=>{
  const data=clean(),s=state(data),html=renderPhases(data,now);
  assert.match(html,new RegExp(`Next: ${s.nextChange.phase} in about `));
  assert.ok(html.includes(phaseDuration(s.nextChange.at-now,true)));
  const at=now+100*DAY;assert.equal(state(data,at).phase,'Low');assert.doesNotMatch(renderPhases(data,at),/class="next-phase"/);
  assert.match(html,/>All phases<|Day 0 is the dose day/);
});
test('O3 all four Now lines use the current curve and change as it changes',()=>{
  const data=clean();data.jabs=[data.jabs[0]];const start=Date.parse(data.jabs[0].occurred_at);
  for(const [hours,phase,pattern] of [[1,'Rising',/^Rising, \d+% of peak$/],[48,'Peak',/^100% of peak, near the top/],[120,'Falling',/^\d+% of peak and falling$/],[700,'Low',/^\d+% of peak, in the lowest/]]) {
    const at=start+hours*HOUR,s=state(data,at),text=phaseTexts(data,'semaglutide',s,at).now_text;
    assert.equal(s.phase,phase);assert.match(text,pattern);
  }
  const at=start+120*HOUR;assert.notEqual(phaseTexts(data,'semaglutide',state(data,at),at).now_text,phaseTexts(data,'semaglutide',state(data,at+DAY),at+DAY).now_text);
});
test('O3 Rising Now matches Now even when the next plan truncates the cycle peak',()=>{
  const data=clean();data.jabs=data.jabs.slice(0,1);
  const last=Date.parse(data.jabs[0].occurred_at),at=last+HOUR;
  data.plans=[plan(data,'2030-03-11',{local_time:'18:00'})];
  const s=state(data,at),percent=summary(engineJabs(data),'semaglutide',at,data.substances[0]).percent.toFixed(0);
  assert.equal(s.phase,'Rising');assert.notEqual(s.percent.toFixed(0),percent,'cycle peak differs from latest-dose peak');
  const html=renderHome(data,{now:at});
  assert.ok(html.includes(`<strong>${percent}%</strong> of latest-dose peak`));
  assert.ok(html.includes(`<dt>Now</dt><dd>Rising, ${percent}% of peak`));assert.doesNotMatch(html,/Rising, peak in about/);
  assert.ok(html.includes(`Next: Peak in about ${phaseDuration(s.nextChange.at-at,true)}`));
  const {data:days,times}=phaseDaysFixture(),dayState=state(days,times[0]);
  assert.equal(dayState.phase,'Rising');assert.match(renderPhases(days,times[0]),/Next: Peak in about 1 h/);
  const dayPercent=summary(engineJabs(days),'semaglutide',times[0],days.substances[0]).percent.toFixed(0);
  assert.equal(phaseTexts(days,'semaglutide',dayState,times[0]).now_text,`Rising, ${dayPercent}% of peak`);
});
test('O3 a planned dose can begin the next phase, including after Low',()=>{
  const data=clean();data.plans=[plan(data,'2030-03-15')];
  const at=wallInstant('2030-03-15','16:59',data.settings.timezone),g=graphData(data,at,at+30*DAY),s=state(data,at);
  const change=nextPhaseChange(g.jabs,g.planned,data.substances[0],s,at,data.settings);
  assert.ok(change);assert.equal(change.at,g.planned[0].at);assert.equal(change.phase,'Rising');
  const late=now+100*DAY;data.plans=[plan(data,localDate(late+DAY,data.settings.timezone))];
  assert.equal(state(data,late).phase,'Low');assert.match(renderPhases(data,late),/Next: Rising in about/);
});
test('O3 Watch uses at least three completed cycles and two exact-day matches, selecting the most frequent',()=>{
  const data=clean(),jabs=[...data.jabs].reverse(),day=3;
  data.side_effects=[effect(data,jabs[0],day),effect(data,jabs[1],day),effect(data,jabs[0],day,'effect-1')];
  let text=phaseTexts(data,'semaglutide',state(data),now);
  assert.equal(text.watch_text,'After your recent doses you logged constipation on day 3, 2 of 3 times.');
  assert.doesNotMatch(renderPhases(data,now),/Your logs: constipation/);
  data.side_effects.push(effect(data,jabs[0],day,'effect-4',{id:'duplicate'}));
  assert.equal(ownDayPattern(sideEffectDays(data,opts),'semaglutide',day).count,2);
  data.side_effects.push(effect(data,jabs[1],day,'effect-1'),effect(data,jabs[2],day,'effect-1'));
  assert.match(phaseTexts(data,'semaglutide',state(data),now).watch_text,/nausea.*3 of 3/);
  // 405c: without an own pattern Overview shows no Watch at all (the default list stays in Facts and sources).
  data.jabs=data.jabs.slice(0,3);assert.equal(phaseTexts(data,'semaglutide',state(data),now).watch_text,'');assert.doesNotMatch(renderPhases(data,now),/<dt>Watch<\/dt>|The most common side effects/);
  assert.equal(ownDayPattern(sideEffectDays(data,opts),'tirzepatide',day),null);
});
test('O3 long gaps keep exact-day patterns; last-eight and fixed two-match threshold are reused',()=>{
  const data=clean(),base=data.jabs[0],start=now-350*DAY;
  data.jabs=Array.from({length:5},(_,i)=>({...base,id:'long'+i,occurred_at:new Date(start+(i-1)*100*DAY).toISOString()}));
  data.side_effects=[effect(data,data.jabs[1],91),effect(data,data.jabs[2],92)];
  const days=sideEffectDays(data,opts);assert.equal(days[0].days,undefined);assert.deepEqual(days[0].exactDays.map(row=>row.day),[91,92]);
  assert.equal(ownDayPattern(days,'semaglutide',90),null);assert.equal(ownDayPattern(days,'semaglutide',91),null);
  data.side_effects.push(effect(data,data.jabs[2],91));assert.equal(ownDayPattern(sideEffectDays(data,opts),'semaglutide',91).count,2);
  data.jabs=Array.from({length:10},(_,i)=>({...base,id:'weekly'+i,occurred_at:new Date(now-(9-i)*7*DAY-3*DAY).toISOString()}));
  data.side_effects=[effect(data,data.jabs[0],3),effect(data,data.jabs[1],3),effect(data,data.jabs[2],3)];
  assert.equal(ownDayPattern(sideEffectDays(data,opts),'semaglutide',3).count,2);
  assert.equal(ownDayPattern(sideEffectDays(data,opts),'semaglutide',3).total,8);
});
test('O3 405c: a Tip only reacts to a side effect logged today or yesterday; the own pattern and a dose increase give none',()=>{
  const data=clean(),s=state(data),history=[...data.jabs].reverse();
  data.jabs[0].dose=1.2;
  // Negative controls: a dose increase and an own pattern no longer pick a tip.
  assert.equal(recentEffectTip(data,'semaglutide',now),null);assert.deepEqual(phaseTexts(data,'semaglutide',s,now).tips,[]);
  for(const [id,index]of [['effect-1',0],['effect-4',1],['effect-2',2],['effect-3',2],['effect-7',3]]) {
    data.side_effects=[effect(data,data.jabs[0],3,id)];assert.equal(recentEffectTip(data,'semaglutide',now),DEFAULT_TIPS[index]);
  }
  data.side_effects=[effect(data,history[0],1,'effect-1')];assert.equal(recentEffectTip(data,'semaglutide',now),null,'23 days ago is not recent');
  data.side_effects=[effect(data,data.jabs[0],3,'effect-1',{occurred_at:new Date(now+1).toISOString()})];
  assert.equal(recentEffectTip(data,'semaglutide',now),null,'future observations excluded');
  assert.doesNotMatch(renderPhases({...data,side_effects:[]},now),/class="tip-lines"|<dt>Tip<\/dt>/);
  const html=renderPhases({...data,side_effects:[effect(data,data.jabs[0],3,'effect-1')]},now).split('class="tip-lines">')[1].split('</dd>')[0];assert.equal((html.match(/<p>/g)||[]).length,1);
});
test('O3 recent effects use today/yesterday in Settings across DST, are substance-attributed, and newest match wins',()=>{
  const data=clean(),at=Date.parse('2030-10-28T12:00:00Z');data.settings.timezone='Europe/Copenhagen';
  data.jabs=[{...data.jabs[0],occurred_at:'2030-10-25T12:00:00Z'}];
  data.side_effects=[effect(data,data.jabs[0],0,'effect-1',{occurred_at:'2030-10-26T22:10:00Z'})];
  assert.equal(recentEffectTip(data,'semaglutide',at),DEFAULT_TIPS[0],'previous local day began over 24 hours ago');
  data.side_effects.push({...data.side_effects[0],id:'new',effect_id:'effect-4',occurred_at:'2030-10-28T11:59:00Z'});
  assert.equal(recentEffectTip(data,'semaglutide',at),DEFAULT_TIPS[1]);
  data.jabs[0].substance_id='tirzepatide';assert.equal(recentEffectTip(data,'semaglutide',at),null,'another medicine\'s effect gives no tip');
  data.side_effects=[{...data.side_effects[0],occurred_at:'2030-10-26T21:50:00Z'}];data.jabs[0].substance_id='semaglutide';
  assert.equal(recentEffectTip(data,'semaglutide',at),null,'two local days ago (26 Oct, 23:50 CEST) is outside the last 2 days');
});
test('O3 405c: a dose increase no longer shows the fluid tip, before or after seven days',()=>{
  const data=clean(),increase=Date.parse(data.jabs[0].occurred_at);data.jabs[0].dose=1.2;data.jabs[0].brand_id='wegovy';
  data.jabs.unshift({...data.jabs[0],id:'later',occurred_at:new Date(increase+DAY).toISOString()});
  for(const at of [increase+DAY,increase+7*DAY-1,increase+7*DAY])assert.equal(recentEffectTip(data,'semaglutide',at),null);
  assert.doesNotMatch(renderPhases(data,increase+2*DAY),/Keep drinking through the day/);
});
test('O3 405c: no daily rotation; without a recent effect no local day shows a tip',()=>{
  const data=clean();data.settings.timezone='Pacific/Kiritimati';const midnight=wallInstant('2030-03-14','00:00',data.settings.timezone);
  for(let i=0;i<5;i++){assert.equal(recentEffectTip(data,'semaglutide',midnight+i*DAY),null);assert.doesNotMatch(renderPhases(data,midnight+i*DAY),/<dt>Tip<\/dt>/);}
});
test('O3 saved fields remain Your text, a blank Watch stays empty without an own pattern and no payload is synthesized',()=>{
  const data=clean(),s=state(data),saved={substance_key:'semaglutide',phase:s.phase,now_text:'My note',watch_text:'',tip_text:'First saved line\nSecond saved line'};
  data.phase_text_overrides=[saved];const before=structuredClone(data),text=phaseTexts(data,'semaglutide',s,now),html=renderPhases(data,now);
  assert.equal(text.now_text,saved.now_text);assert.equal(text.watch_text,'');assert.deepEqual(text.tips.map(t=>t.text),saved.tip_text.split('\n'));
  assert.equal((html.match(/<small>Your text<\/small>/g)||[]).length,2);assert.deepEqual(data,before);
  const fields={phase:s.phase,now_text:'Mine',watch_text:'',tip_text:''};assert.deepEqual(phaseTextPayload({...data,phase_text_overrides:[]},'semaglutide',fields),fields);
  assert.match(renderTextSettings(data),/First saved line/);
});
test('O4 405c: Retatrutide shows no default Watch or Tip on Overview; its exact Watch, all five tips and supplied sources stay in Facts',()=>{
  const data=clean();data.jabs=data.jabs.map(j=>({...j,substance_id:'retatrutide',brand_id:'retatrutide'}));
  const g=graphData(data,now,now+7*DAY),s=phaseAt(g.jabs,[],data.substances[2],now,data.settings),text=phaseTexts(data,'retatrutide',s,now);
  assert.equal(text.watch_text,'');assert.deepEqual(text.tips,[]);
  data.side_effects=[effect(data,data.jabs[0],3,'effect-1')];assert.deepEqual(phaseTexts(data,'retatrutide',s,now).tips,[DEFAULT_TIPS[0]]);data.side_effects=[];
  const html=renderSources(data),reta=html.split('id="source-side-effects-retatrutide"')[1].split('</div>')[0];
  assert.ok(reta.includes(e(WATCH.retatrutide)));for(const key of ['triumph1','retaPhase2','retaResults'])assert.ok(reta.includes(e(REFERENCES[key].url)));
  assert.match(reta,/Checked 12 Nov 2026/);assert.doesNotMatch(reta,/%|approved|press release/i);
  assert.equal(sourceTarget('sources/side-effects-retatrutide'),'source-side-effects-retatrutide');
  for(const [i,tip]of DEFAULT_TIPS.entries()){assert.ok(html.includes(e(tip.text)));for(const [key]of TIP_SOURCES[i])assert.ok(html.includes(e(REFERENCES[key].url)));}
});
test('O5 key uses the series line and circle, logged circle, planned outline and projected dash geometry',()=>{
  const data=clean(),substances=data.substances,g=graphData(data,now,now+7*DAY),key=renderKey(substances),graph=renderChart({...g,substances,now,start:now-7*DAY,end:now+7*DAY,settings:data.settings});
  for(const color of COLORS.slice(0,3))assert.ok(key.includes(`stroke="${color}" stroke-width="2.5"`));
  assert.match(key,/<line[^>]+\/><circle[^>]+r="4"/);assert.match(key,/<rect[^>]+width="8" height="8" fill="var\(--paper\)"[^>]+stroke-width="2"/);
  assert.ok(key.includes('stroke-dasharray="5 3"'));assert.ok(graph.includes('stroke-dasharray="5 3"'));assert.doesNotMatch(key,/class="dot"/);
});
test('O6 readout is above the graph and reserves the same per-series layout before and after a planned dose',()=>{
  const data=clean();data.plans=[plan(data,'2030-03-15')];const home=renderHome(data,opts);
  assert.ok(home.indexOf('class="chart-tools"')<home.indexOf('class="range-buttons"'));assert.ok(home.indexOf('id="readout"')<home.indexOf('id="chart"'));assert.match(home,/id="readout" class="readout" aria-live="polite"/);
  const g=graphData(data,now,now+7*DAY),before=renderReadout(now,g.jabs,g.substances,data.settings,g.planned),after=renderReadout(now+3*DAY,g.jabs,g.substances,data.settings,g.planned);
  const tags=html=>html.match(/<\/?[a-z]+/g);assert.deepEqual(tags(before),tags(after));assert.match(before,/readout-spacer/);assert.doesNotMatch(after,/readout-spacer/);
  // dose-readout-1: under the level, the dose behind the curve; the logged one at now, the planned one after it.
  assert.match(before,/<\/small><small class="readout-note readout-dose">Dose: 0\.8 mg · Mon 11 Mar<\/small><small class="readout-note readout-spacer" aria-hidden="true"><\/small><\/strong>/);
  assert.match(after,/<\/small><small class="readout-note readout-dose">Planned dose: 0\.8 mg · Fri 15 Mar<\/small><small class="readout-note">Planned estimate<\/small><\/strong>/);
  const css=read('../public/styles.css');assert.match(css,/\.readout-spacer\{visibility:hidden\}/);assert.match(css,/\.readout-note\{[^}]*min-height:1\.5em/);assert.match(css,/\.readout-values b\{white-space:nowrap/);
});
test('O7 last jab is a single Now line in entry-local time; no rotation section remains',()=>{
  const data=clean();data.jabs[0].timezone='America/New_York';const html=renderHome(data,opts),level=html.split('<section class="levels"')[1].split('</section>')[0];
  assert.match(level,/Last dose: 0\.8\u00a0mg Ozempic<\/span><span class="jab-summary-break"> · <\/span><span class="jab-summary-details"><span class="jab-summary-unit">Mon 11 Mar 07:00 EDT<\/span><span class="jab-summary-unit"><span class="jab-summary-separator" aria-hidden="true"> · <\/span>Abdomen Right of Navel/);assert.doesNotMatch(level,/View doses/);
  assert.doesNotMatch(html,/<h2>Last dose|Next site|Suggested:/);assert.equal((html.match(/Last dose:/g)||[]).length,1);
});
test('O7 site order uses area groups, Settings order for others, and never preselects a new site',()=>{
  const data=clean();data.sites=[['arm-r','Arm Right'],['lower-r','Abdomen Lower Right'],['solo','Single'],['lower-l','Abdomen Lower Left'],['lower-m','Abdomen Lower Mid'],['upper-l','Abdomen Upper Left']].map(([id,name],position)=>({id,name,position,active:1}));
  data.jabs[0].site_id='lower-l';assert.deepEqual(orderedJabSites(data,now).sites.map(s=>s.id),['lower-l','lower-r','lower-m','upper-l','arm-r','solo']);
  const site=renderJabForm(data,opts).match(/<select name="site_id"[^>]*>[\s\S]*?<\/select>/)[0];assert.doesNotMatch(site,/required/);assert.match(site,/<option value="" selected>No site/);assert.match(site,/<optgroup label="Last used"><option value="lower-l">Abdomen Lower Left<\/option><\/optgroup>/);assert.equal((site.match(/ selected/g)||[]).length,1);
  data.jabs[0].site_id='solo';assert.deepEqual(orderedJabSites(data,now).sites.map(s=>s.id),['solo','arm-r','lower-r','lower-l','lower-m','upper-l']);
  data.sites[2].active=0;assert.equal(orderedJabSites(data,now).sites[0].id,'arm-r');
  for(const extra of [{jab:data.jabs[0]},{occurrence:{at:now,dose:0.8,medication_id:'ozempic',site_id:'solo'}}])assert.match(renderJabForm(data,{...opts,...extra}),/<option value="solo" selected>Single/);
  data.jabs=[];assert.deepEqual(orderedJabSites(data,now).sites.map(s=>s.id),['arm-r','lower-r','lower-l','lower-m','upper-l']);
});
test('O8 moved labels and offset fallbacks do not repeat',()=>{
  const data=clean();
  const item={id:'moved',status:'planned',at:now+DAY,medication_id:'ozempic',dose:.8,moved:true,original_date:'2030-03-15',timezone:'Europe/Copenhagen'};
  const row=renderLogRow(data,{kind:'occurrence',id:'moved',day:'2030-03-16',at:item.at,item},opts);assert.match(row,/Moved from 15 Mar/);assert.doesNotMatch(row,/Moved · Moved/);
  assert.match(renderLogRow(data,{kind:'occurrence',id:'moved',day:'2030-03-16',at:item.at,item:{...item,at:now-DAY}},opts),/Not logged<\/span> · <span class="entry-unit">Moved from/);
  assert.equal(zoneOptionLabel('America/St_Johns',Date.parse('2030-01-14T12:00Z')),'St Johns (UTC-3:30)');assert.equal(zoneOptionLabel('UTC',now),'UTC');assert.equal(zoneOptionLabel('Europe/Copenhagen',now),'Copenhagen, CET (UTC+1)');
});
test('round 3 previews use shared outputs and the same synthetic history changes top line, Now and the own-pattern Watch',()=>{
  const {data,times}=phaseDaysFixture(),views=times.map(at=>renderPhases(data,at));
  for(const pattern of [/Day \d+ since dose · [^<]+/,/<dt>Now<\/dt><dd>[^<]+/,/<dt>Watch<\/dt><dd class="watch-lines"><p>After your recent doses[^<]+/])assert.notEqual(views[0].match(pattern)[0],views[1].match(pattern)[0]);
  // 405c: neither day has a side effect logged in the last 2 days, so neither shows a Tip.
  for(const html of views)assert.doesNotMatch(html,/<dt>Tip<\/dt>/);
  const preview=read('../../preview/home-phase-days-phone.html');for(const html of views)assert.ok(preview.includes(html.replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>')));
  const files=readdirSync(new URL(previewName('../../preview/'),import.meta.url)).filter(f=>f.endsWith('.html'));assert.equal(files.length,2430);
  for(const file of files){const html=read('../../preview/'+file);assert.equal((html.match(/<h1(?:\s|>)/g)||[]).length,1,file);assert.doesNotMatch(html,/<script|<form|<(?:img|link|iframe)[^>]+(?:src|href)="https?:/);}
});
import { previewName } from '../scripts/recap-fixtures.mjs';

// dose-graph-1 (Glemway/CagriSema step 5, PLAN CP6), with the switch on as in CP3 to CP5 (test/combination-fixture.mjs).
import { combinationAccount } from './combination-fixture.mjs';
import { createTranslator } from '../public/lib/i18n/translator.js';
import { pseudoCatalog } from './i18n-check.mjs';
test('dose-graph-1: the Now cards and phase rows are named by line, each with its own level, percent and 10% note',async t=>{
  const T0=Date.parse('2026-11-02T08:00:00.000Z'),at=T0+20*DAY;
  const doses=[0,7,14].map(week=>['glemway',new Date(T0+week*DAY).toISOString(),1.7]);
  const a=await combinationAccount(t,{now:at,doses,plans:[]}),home=renderHome(a.data,{now:at});
  const cards=[...home.matchAll(/<article class="level-card"><h3>([^<]+)<\/h3><p class="amount">([^<]+)<span>mg<\/span><\/p><p>([\s\S]*?)<\/p><p class="threshold-note">([^<]+)<\/p>/g)].map(m=>m.slice(1));
  assert.deepEqual(cards.map(c=>c[0]),['Semaglutide (CagriSema)','Cagrilintide (CagriSema)']);
  const jabs=engineJabs(a.data),lines=graphData(a.data,at,at+21*DAY).substances;
  for(const [i,s] of lines.entries()){
    const stat=summary(jabs,s.id,at,s);
    assert.equal(cards[i][1].trim(),stat.level.toFixed(2));assert.ok(cards[i][2].includes(`${stat.percent.toFixed(0)}%`),s.id);
  }
  assert.notEqual(cards[0][1],cards[1][1],'two levels, never their sum');
  assert.doesNotMatch(home,new RegExp(`>${(summary(jabs,'semaglutide',at,lines[0]).level+summary(jabs,'cagrilintide',at,lines[1]).level).toFixed(2)}\\u00a0`));
  // Each card names its own last dose as on the pen; the phase rows follow the same line names.
  assert.equal((home.match(/Last dose: 1\.7 mg\/1\.7 mg Glemway/g)??[]).length,2);
  assert.deepEqual([...renderPhases(a.data,at).matchAll(/<article class="phase-row"><h2>([^·]+) · /g)].map(m=>m[1].trim()),['Semaglutide (CagriSema)','Cagrilintide (CagriSema)']);
  // With the switch off, a Wegovy history is named and drawn as before.
  const off=await combinationAccount(t,{now:at,enabled:false,doses:[['wegovy',doses[0][1],2.4]],plans:[]});
  assert.match(renderHome(off.data,{now:at}),/<article class="level-card"><h3>Semaglutide<\/h3>/);assert.doesNotMatch(renderHome(off.data,{now:at}),/CagriSema|Cagrilintide/);
});
test('dose-graph-1: a redraw of the graph and readout says the viewer\'s words, as the first drawing does',()=>{
  const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),paint=app.slice(app.indexOf('function paintGraph()'),app.indexOf('function paintWeightChart()'));
  assert.match(paint,/const say=i18nOf\(data\)\.t;/);
  assert.match(paint,/renderChart\(\{ \.\.\.graphData\(\), now, \.\.\.range, width: host\.clientWidth, settings: data\.settings, crosshair, say, doseTime: plannerUI\.doseTime\(data\.settings\) \}\)/);
  assert.match(paint,/renderReadout\(crosshair \?\? now,g\.jabs,g\.substances,data\.settings,g\.planned,say\)/);
  // The words it passes are the ones the first drawing uses: the readout and graph change with the translator.
  const data=withLogs(plannerFixture()),g=graphData(data,now,now+30*DAY),pseudo=createTranslator('xx',pseudoCatalog(),'en-GB');
  const english=renderReadout(now,g.jabs,g.substances,data.settings,g.planned),said=renderReadout(now,g.jabs,g.substances,data.settings,g.planned,pseudo.t);
  assert.notEqual(said,english);assert.ok(said.includes('ō'));
  assert.ok(renderChart({...g,now,start:now-14*DAY,end:now+14*DAY,width:700,settings:data.settings,say:pseudo.t}).includes('ō'));
});
