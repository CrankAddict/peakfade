import { shell } from '../public/lib/render.js';
import { renderPlan } from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { EARLY_GRAPH_CSS, EARLY_JAB, overview } from './early-dose-previews.mjs';
import { overviewZoneFixture } from './overview-zone-previews.mjs';
import { awayAccountFixture } from './overview-zone-2-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// plan-zone-1 review pages, with the made-up accounts of the two releases before it. 01: the Plan page of an account in
// Copenhagen with weekly tirzepatide on Fridays at 17:00 in New York; the dose of 8 Jan was moved to the next day and the
// one of 15 Jan skipped. 02: the other way round, a plan on Copenhagen's clock in an account set to New York: Fri 1 Jan
// 2027, opened from Plan's calendar. 03: the dose of Fri 25 Dec 2026 was logged on New York's clock, in the account of 01.
export const PLAN_ZONE_PAGES=['01-plan-upcoming-zone','02-day-planned-zone-dark','03-overview-answered-plan-clock'];
const NY='America/New_York',MORNING=Date.parse('2026-12-26T09:00:00Z'),NOON=Date.parse('2026-12-26T17:00:00Z'),EVENING=Date.parse('2026-12-25T22:05:00Z'),DAY='2027-01-01',LOGGED=Date.parse('2026-12-25T21:52:00Z');
export function planZoneFixture() {
  const data=overviewZoneFixture({linked:true}),[plan]=data.plans,change=(original_date,status,scheduled_at=null)=>({plan_id:plan.id,original_date,scheduled_at,status,logged_jab_id:null});
  data.occurrence_overrides=[...data.occurrence_overrides,change('2027-01-08','planned','2027-01-09T23:00:00.000Z'),change('2027-01-15','skipped')];
  return data;
}
export function planClockDoseFixture() {
  const data=overviewZoneFixture({linked:true});
  data.jabs=data.jabs.map(jab=>jab.id===EARLY_JAB?{...jab,timezone:NY}:jab);
  return data;
}
const caption=(theme,when,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${when} · ${text}</div>`;
export function planZonePages() {
  const o={id:'sample-early-plan:2026-12-25',plan_id:'sample-early-plan',medication_id:'tirzepatide',at:Date.parse('2026-12-25T22:00:00Z'),timezone:NY,dose:2.5,original_date:'2026-12-25'};
  const day=`<div class="preview-scene">${shell('<header class="page-heading"><h1>Plan</h1></header>','plan')}<div class="static-overlay">${renderDayView(awayAccountFixture(),DAY,{now:NOON,staticOpen:true})}</div></div>`;
  const pages=[
    [PLAN_ZONE_PAGES[0],1440,'light',caption('light','Sat 26 Dec 2026, 10:00 in Copenhagen','The plan is on New York’s clock, the account on Copenhagen’s; one dose was moved and one skipped')+shell(renderPlan(planZoneFixture(),{now:MORNING}),'plan')],
    [PLAN_ZONE_PAGES[1],1440,'dark',caption('dark','Sat 26 Dec 2026, 12:00 in New York','The plan is on Copenhagen’s clock, the account on New York’s; 1 Jan opened from Plan’s calendar')+day],
    [PLAN_ZONE_PAGES[2],1440,'light',caption('light','Fri 25 Dec 2026, 23:05 in Copenhagen','The dose was logged on New York’s clock, the plan’s; after Yes, that was it')+overview(planClockDoseFixture(),{receipts:[{kind:'linked',o,jabId:EARLY_JAB,loggedAt:LOGGED}]},EVENING)],
  ];
  const date=text=>`<span class="entry-date">${text}</span>`,texts=[['1 Jan 2027, 17:00 EST','9 Jan 2027, 18:00 EST','15 Jan 2027, 17:00 EST'].map(date),[date('1 Jan 2027, 17:00 CET')],['Tirzepatide · Logged · 16:52 EST<']];
  pages.forEach(([name,,,html],i)=>{const missing=texts[i].find(text=>!html.includes(text));if(missing)throw Error(`Plan zone preview: ${name} should have "${missing}".`);});
  return pages;
}
export function buildPlanZonePreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),planZonePages(),css+EARLY_GRAPH_CSS,captureCss);
  for(const name of PLAN_ZONE_PAGES)console.log(`Generated previews/${name}.html`);
}
