import test from 'node:test';
import assert from 'node:assert/strict';
import { historyAccount, SWITCHER, nauseaAfter, PLAN_NOW, COMBO_ZONE } from './combination-fixture.mjs';
import { attributeEffect, cycleGrid, sideEffectDays, yourLogs, productOf, productKeys } from '../public/lib/logs.js';
import { historyKey, recentEffect, phaseAt, DEFAULT_TIPS } from '../public/lib/phases.js';
import { renderPhases, graphData } from '../public/lib/planner-ui.js';
import { escapeHTML } from '../public/lib/chart.js';

// dose-reports-1 (Glemway/CagriSema step 7, PLAN CP8), with the switch on (test/combination-fixture.mjs historyAccount):
// symptom attribution and history are keyed by product (logs.js productOf), never by one substance of a combination. The
// switcher takes Wegovy 2.4 mg weekly from 13 Oct to 3 Nov, then Glemway 2.4 mg/2.4 mg weekly from 10 Nov; nausea is logged
// on day 2 after each Wegovy dose, on day 1 after each Glemway dose, and this morning. Seen on Wed 2 Dec 2026 at 13:00.
const switcher=t=>historyAccount(t,{doses:SWITCHER,nausea:nauseaAfter(SWITCHER,{wegovy:2,glemway:1})});
const GLEMWAY='semaglutide+cagrilintide';
const cards=html=>html.split('<article class="phase-row">').slice(1).map(c=>c.split('</article>')[0]);
const nauseaOn=(data,key,day)=>cycleGrid(data,key,{now:PLAN_NOW}).rows.find(r=>r.name==='Nausea')?.exact.get(day)?.cycles.size??0;

test('dose-reports-1: a Wegovy to Glemway switcher has a symptom history per product, each with its own cycles and days',async t=>{
  const {data}=await switcher(t);
  assert.deepEqual(data.jabs.map(j=>productOf(data,j)).sort(),[...Array(4).fill('semaglutide'),...Array(4).fill(GLEMWAY)],'CagriSema and Glemway are one product key, Wegovy keeps its substance');
  assert.deepEqual(sideEffectDays(data,{now:PLAN_NOW}).map(r=>[r.substance,r.name,r.count]),[['semaglutide','Semaglutide',3],[GLEMWAY,'CagriSema',3]]);
  // Wegovy's nausea on day 2, Glemway's on day 1: neither product's history holds the other's cycles.
  assert.deepEqual([nauseaOn(data,'semaglutide',2),nauseaOn(data,'semaglutide',1),nauseaOn(data,GLEMWAY,1),nauseaOn(data,GLEMWAY,2)],[3,0,3,0]);
  assert.deepEqual(yourLogs(data,GLEMWAY,1,PLAN_NOW).map(l=>[l.effect,l.count,l.total]),[['Nausea',3,3]]);
  // Nausea on 11 Nov: day 8 after the last Wegovy dose and day 1 after the first Glemway dose, one attribution to each product.
  const entry=data.side_effects.find(s=>s.occurred_at.startsWith('2026-11-11'));
  assert.deepEqual(attributeEffect(entry,data.jabs,COMBO_ZONE,productKeys(data,data.jabs)).map(a=>[a.substance,a.day]),[['semaglutide',8],[GLEMWAY,1]]);
  // Nearby: keyed by stored substance (as the download still is, CP10) the two products would be one semaglutide history.
  assert.deepEqual(attributeEffect(entry,data.jabs,COMBO_ZONE).map(a=>[a.substance,a.day]),[['semaglutide',1]]);
  assert.equal(cycleGrid({...data,choices:data.choices.filter(c=>!c.components)},'semaglutide',{now:PLAN_NOW}).count,7,'by stored substance: one history of 7 cycles');
});

test('dose-reports-1: after the switch the phase card reads Glemway\'s own history; nothing on the cagrilintide row',async t=>{
  const {data}=await switcher(t),html=renderPhases(data,PLAN_NOW),[sema,cagri]=cards(html);
  assert.match(sema,/^<h2>Semaglutide \(CagriSema\) · /);assert.match(cagri,/^<h2>Cagrilintide \(CagriSema\) · /);
  // Glemway's 3 of its 3 cycles, not 3 of the 7 Wegovy and Glemway cycles together.
  assert.ok(sema.includes('<dt>Watch</dt><dd class="watch-lines"><p>After your recent doses you logged nausea on day 1, 3 of 3 times.</p></dd>'));
  assert.ok(sema.includes(`<p>${escapeHTML(DEFAULT_TIPS[0].text)}</p>`));assert.match(sema,/<small class="tip-reason">Because you logged nausea today\.<\/small>/);
  assert.equal((html.match(/<dt>Watch<\/dt>/g)??[]).length,1);assert.equal((html.match(/<dt>Tip<\/dt>/g)??[]).length,1);
  assert.doesNotMatch(cagri,/<dt>(?:Watch|Tip)<\/dt>|your-logs|tip-reason|Feeling sick/);
  // The key each row reads: Glemway's for semaglutide, none for cagrilintide.
  const g=graphData(data,PLAN_NOW,PLAN_NOW),[s,c]=g.substances,last=line=>phaseAt(g.jabs,g.planned,line,PLAN_NOW,data.settings).last;
  assert.deepEqual([historyKey(data,last(s),s.id),historyKey(data,last(c),c.id)],[GLEMWAY,null]);
  assert.equal(recentEffect(data,GLEMWAY,PLAN_NOW)?.name,'nausea');assert.equal(recentEffect(data,'cagrilintide',PLAN_NOW),null);
});

test('dose-reports-1: back to Wegovy, the semaglutide row reads Wegovy\'s history again; cagrilintide still has nothing',async t=>{
  const doses=[...SWITCHER.filter(d=>d[0]==='glemway').slice(0,3),['wegovy','2026-12-01T08:00:00.000Z',2.4]];
  const {data}=await historyAccount(t,{doses,nausea:nauseaAfter(doses,{glemway:1})}),[sema,cagri]=cards(renderPhases(data,PLAN_NOW));
  // Wegovy has one dose, so no cycle and no day pattern yet; today's nausea is after Wegovy, so the Tip is Wegovy's.
  assert.doesNotMatch(sema,/<dt>Watch<\/dt>/);assert.match(sema,/<dt>Tip<\/dt>/);
  assert.match(cagri,/^<h2>Cagrilintide \(CagriSema\) · /);assert.doesNotMatch(cagri,/<dt>(?:Watch|Tip)<\/dt>|your-logs/);
  const wegovy=data.jabs.find(j=>j.brand_id==='wegovy');assert.equal(historyKey(data,wegovy,'semaglutide'),'semaglutide');
});
