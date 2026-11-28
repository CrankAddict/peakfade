import { shell } from '../public/lib/render.js';
import { renderPlanEditor, renderNextDoses, draftPlot, draftPlotMarkup, NEXT_DOSES_PENDING } from '../public/lib/planner-ui.js';
import { editedPlan } from './plan-moves-previews.mjs';
import { overviewDayFixture } from './overview-day-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// plan-compare-1 (459a) review pages. Made-up data in Europe/Copenhagen (CET), all seen
// on Sat 28 Nov 2026 at 14:00. 2026 puts every date on the weekday named.
// - A weekly semaglutide plan (the plain semaglutide choice): 1 mg every 7 days on
//   Saturdays at 09:00 from Sat 3 Oct 2026. Every dose up to today, Sat 28 Nov, is
//   logged at 09:10 and linked to its slot.
// - The change: 0.5 mg every 3.5 days. Every N days takes whole days, so the person
//   enters it as Fixed weekdays, Wednesday and Saturday (4 and 3 days apart).
const ZONE='Europe/Copenhagen';
const at=(day,time)=>new Date(Date.parse(`${day}T${time}:00${day<'2026-10-25'?'+02:00':'+01:00'}`)).toISOString();
export const PLAN_COMPARE_NOW=Date.parse('2026-11-28T14:00:00+01:00');
export const PLAN_COMPARE_PAGES=['01-edit-plan-compare-phone','02-replace-plan-compare-dark','03-edit-plan-untouched-phone','04-edit-plan-compare-laptop'];
export const SPLIT_CHANGE={rule:'weekdays',interval_days:null,weekdays:[3,6],dose:0.5};
export const REPLACE_DATE='2026-12-07';
// 04: the readout at an inspected time, Sat 5 Dec 08:00, an hour before that day's dose in both schedules.
export const INSPECTED_AT=Date.parse('2026-12-05T08:00:00+01:00');
const SATURDAYS=['2026-10-03','2026-10-10','2026-10-17','2026-10-24','2026-10-31','2026-11-07','2026-11-14','2026-11-21','2026-11-28'];
export function weeklySemaglutideFixture() {
  const data=overviewDayFixture();
  data.side_effects=[];data.check_ins=[];
  data.plans=[{id:'sample-weekly-semaglutide',active:1,medication_id:'semaglutide',substance_id:'semaglutide',custom_id:null,rule:'interval',interval_days:7,local_time:'09:00',timezone:ZONE,start_date:SATURDAYS[0],end_date:null,max_count:null,
    dose:1,weekdays:[],dates:[],steps:[],fold:'earlier',valid_from_at:null,valid_until_at:null,replaces_id:null}];
  data.jabs=SATURDAYS.map((day,i)=>({id:`sample-semaglutide-${day}`,user_id:'synthetic-review',occurred_at:at(day,'09:10'),timezone:ZONE,substance_id:'semaglutide',brand_id:'semaglutide',custom_id:null,
    dose:1,site_id:data.sites[i%6].id,pain:'None',notes:'',vial_id:null})).reverse();
  data.occurrence_overrides=SATURDAYS.map(day=>({plan_id:data.plans[0].id,original_date:day,scheduled_at:null,status:'done',logged_jab_id:`sample-semaglutide-${day}`}));
  return data;
}
const EMPTY_CURVE='<p>Complete the schedule and dose to see the curve.</p>';
// The editor as the app shows it once its preview has run: the same list and curve calls as
// previewPlan, with the fields showing the change; `time` is an inspected time, as after a tap.
export function compareEditor(data,change,{now=PLAN_COMPARE_NOW,replace=false,fromDate=null,chartWidth=350,time=null}={}) {
  const plan=data.plans[0],shown={...plan,...change},draft=editedPlan(plan,change),options={now,oldId:plan.id,fromDate,replace};
  let form=renderPlanEditor(data,{plan:shown,replace,now,chartWidth,locale:'en-GB'});
  if(!form.includes(EMPTY_CURVE)||!form.includes(NEXT_DOSES_PENDING))throw Error('Plan compare preview: the editor placeholders changed.');
  if(replace){
    const empty='<input name="from_date" type="date" required>';
    if(!form.includes(empty))throw Error('Plan compare preview: the replace date field changed.');
    form=form.replace(empty,()=>`<input name="from_date" type="date" required value="${fromDate}">`);
  }
  const plot=draftPlot(data,draft,{...options,chartWidth});
  return {draft,plot,html:form.replace(NEXT_DOSES_PENDING,()=>renderNextDoses(data,draft,{...options,locale:'en-GB'})).replace(EMPTY_CURVE,()=>draftPlotMarkup(plot,time))};
}
const caption=(theme,width,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · Sat 28 Nov 2026, 14:00 · ${text}</div>`;
export function planComparePages() {
  const data=weeklySemaglutideFixture();
  const edit=compareEditor(data,SPLIT_CHANGE),replace=compareEditor(data,SPLIT_CHANGE,{replace:true,fromDate:REPLACE_DATE});
  const untouched=compareEditor(data,{},{chartWidth:320}),laptop=compareEditor(data,SPLIT_CHANGE,{chartWidth:1136,time:INSPECTED_AT});
  if(!edit.plot.compare||!replace.plot.compare||!laptop.plot.compare||untouched.plot.compare)throw Error('Plan compare preview: the comparison is not in the states asked for.');
  const weekly='1 mg every 7 days',split='0.5 mg every 3.5 days (Fixed weekdays, Wed and Sat)';
  return [
    [PLAN_COMPARE_PAGES[0],390,'light',caption('light',390,`Edit plan changed from ${weekly} to ${split}`)+shell(edit.html,'plan')],
    [PLAN_COMPARE_PAGES[1],390,'dark',caption('dark',390,`Replace from date, from Mon 7 Dec, to ${split}`)+shell(replace.html,'plan')],
    [PLAN_COMPARE_PAGES[2],360,'light',caption('light',360,`Edit plan as it opens, untouched (${weekly})`)+shell(untouched.html,'plan')],
    [PLAN_COMPARE_PAGES[3],1440,'light',caption('light',1440,`Edit plan changed from ${weekly} to ${split}; inspected at Sat 5 Dec, 08:00`)+shell(laptop.html,'plan')],
  ];
}
export function buildPlanComparePreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),planComparePages(),css,captureCss);
  for(const name of PLAN_COMPARE_PAGES)console.log(`Generated previews/${name}.html`);
}
