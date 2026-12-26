import { shell } from '../public/lib/render.js';
import { renderPlanEditor, renderNextDoses, draftPlot, draftPlotMarkup, draftChart, editorZone, NEXT_DOSES_PENDING } from '../public/lib/planner-ui.js';
import { followedShell, planDialog } from '../public/lib/coach-view.js';
import { coachFixture } from './coach-fixtures.mjs';
import { COACH_LINK_CONTEXT } from './coach-link-previews.mjs';
import { EARLY_GRAPH_CSS } from './early-dose-previews.mjs';
import { overviewZoneFixture } from './overview-zone-previews.mjs';
import { editedPlan } from './plan-moves-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// plan-edit-zone-1 review pages, with the made-up account of scripts/overview-zone-previews.mjs: weekly tirzepatide on Fridays
// at 17:00 in New York, in an account set to Copenhagen, seen on Sat 26 Dec 2026 at 10:00 in Copenhagen. 01: Edit plan as it
// opens. 02: the same plan after choosing the account's zone, before saving. 03: 01 as a coach who can change the plan sees it.
export const PLAN_EDIT_ZONE_PAGES=['01-edit-plan-own-zone','02-edit-plan-moved-zone-dark','03-coach-edit-plan-zone'];
const MORNING=Date.parse('2026-12-26T09:00:00Z'),EMPTY_CURVE='<p>Complete the schedule and dose to see the curve.</p>';
// The app draws the graph at the width it has (early-dose-previews.mjs): the pages hold it for a phone, a tablet and a laptop.
const GRAPHS=[['phone',350],['tablet',688],['laptop',1104]];
// The editor as the app shows it once its preview has run: the same zone, list and curve calls as previewPlan.
function filled(form,data,{moved=false,graphs=GRAPHS}={}) {
  if(!form.includes(EMPTY_CURVE)||!form.includes(NEXT_DOSES_PENDING))throw Error('Plan edit zone preview: the editor placeholders changed.');
  const [plan]=data.plans,draft=editedPlan(plan,{timezone:editorZone(data,plan,moved)}),options={now:MORNING,oldId:plan.id};
  const plots=graphs.map(([name,chartWidth])=>[name,draftPlot(data,draft,{...options,chartWidth})]),markup=draftPlotMarkup(plots[0][1]),chart=draftChart(plots[0][1]);
  if(!markup.includes(chart))throw Error('Plan edit zone preview: the graph is not in its place.');
  const drawn=graphs.length<2?chart:plots.map(([name,plot])=>`<div class="early-graph-${name}">${draftChart(plot)}</div>`).join('');
  return form.replace(NEXT_DOSES_PENDING,()=>renderNextDoses(data,draft,{...options,locale:'en-GB'})).replace(EMPTY_CURVE,()=>markup.replace(chart,()=>drawn));
}
const caption=(theme,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · Sat 26 Dec 2026, 10:00 in Copenhagen · ${text}</div>`;
export function planEditZonePages() {
  const data=overviewZoneFixture({linked:true}),[plan]=data.plans,options={now:MORNING,locale:'en-GB'};
  const own=moved=>shell(filled(renderPlanEditor(data,{plan,moved,...options}),data,{moved}),'plan');
  const shared={...data,view_context:{...COACH_LINK_CONTEXT,role:'planning'}},page=followedShell(shell('<header class="page-heading"><h1>Plan</h1></header>','plan'),shared.view_context,coachFixture().following);
  const coach=`<div class="preview-scene">${page}<div class="static-overlay">${filled(planDialog(shared,{id:plan.id},{...options,staticOpen:true}),shared,{graphs:GRAPHS.slice(0,1)})}</div></div>`;
  const pages=[
    [PLAN_EDIT_ZONE_PAGES[0],1440,'light',caption('light','Edit plan as it opens: the plan is on New York’s clock, the account on Copenhagen’s')+own(false)],
    [PLAN_EDIT_ZONE_PAGES[1],1440,'dark',caption('dark','The same plan after choosing the account’s time zone, before saving')+own(true)],
    [PLAN_EDIT_ZONE_PAGES[2],1440,'light',caption('light','The same plan as a coach who can change it sees it')+coach],
  ];
  const texts=[['</strong>, 17:00 EST, ','1 Jan 2027, 17:00 EST</title>','Your account is set to Copenhagen (Europe).'],['</strong>, 17:00 CET, ','1 Jan 2027, 17:00 CET</title>',' checked><span>Move this plan to Copenhagen (Europe)'],['</strong>, 17:00 EST, ','1 Jan 2027, 17:00 EST</title>',"This person's account is set to Copenhagen (Europe)."]];
  pages.forEach(([name,,,html],i)=>{const missing=texts[i].find(text=>!html.includes(text));if(missing)throw Error(`Plan edit zone preview: ${name} should have "${missing}".`);});
  return pages;
}
export function buildPlanEditZonePreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),planEditZonePages(),css+EARLY_GRAPH_CSS,captureCss);
  for(const name of PLAN_EDIT_ZONE_PAGES)console.log(`Generated previews/${name}.html`);
}
