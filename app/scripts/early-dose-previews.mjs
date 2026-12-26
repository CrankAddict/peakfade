import { shell, renderHome } from '../public/lib/render.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { historyProjection } from '../server/change-history.js';
import { addDoseDialog, dueMatchFixture } from './due-match-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// early-dose-1 review pages. The real case with made-up ids and data: weekly tirzepatide on Fridays at 17:00
// Copenhagen time, 2.5 mg on 27 Nov and 4, 11 and 18 Dec 2026, each logged and linked. On Fri 25 Dec a dose is
// logged at 14:34, before the planned 17:00. At 14:36 the plan is edited to 5 mg, so a new revision (replaces_id)
// owns the 17:00 dose. 2026 puts every date on the weekday named.
export const EARLY_DOSE_PAGES=['01-log-dose-early','02-overview-question','03-overview-linked','04-overview-question-dark','05-log-dose-choice','06-log-dose-choice-dark','07-history-no-answer'];
export const EARLY_LOG_NOW=Date.parse('2026-12-25T13:34:20Z');
export const LATE_LOG_NOW=Date.parse('2026-12-25T19:30:20Z');
export const EARLY_EDIT='2026-12-25T13:36:00.000Z';
export const EARLY_NOW=Date.parse('2026-12-25T13:37:00Z');
export const EARLY_SLOT='sample-early-plan-2:2026-12-25',EARLY_JAB='sample-dec-25';
export const earlyDoseFields=(date='2026-12-25',time='14:34',dose='5')=>({date,time,timezone:'Europe/Copenhagen',medication_id:'tirzepatide',dose,repeat_days:''});
export function earlyDoseFixture({logged=true,edited=true,linked=false}={}) {
  const data=dueMatchFixture(),{id:_id,...base}=data.plans[0],jab=data.jabs[0];
  const plan={...base,id:'sample-early-plan',medication_id:'tirzepatide',brand_id:'tirzepatide',substance_id:'tirzepatide',custom_id:null,rule:'interval',interval_days:7,weekdays:[],dates:[],steps:[],
    start_date:'2026-11-27',local_time:'17:00',dose:2.5,replaces_id:null,valid_from_at:null,valid_until_at:edited?EARLY_EDIT:null};
  data.plans=edited?[plan,{...plan,id:'sample-early-plan-2',dose:5,replaces_id:plan.id,valid_from_at:EARLY_EDIT,valid_until_at:null}]:[plan];
  const dose=(id,at,amount,site)=>({...jab,id,occurred_at:at,substance_id:'tirzepatide',brand_id:'tirzepatide',custom_id:null,dose:amount,site_id:site,pain:null,notes:'',vial_id:null});
  data.jabs=[['nov-27','2026-11-27'],['dec-04','2026-12-04'],['dec-11','2026-12-11'],['dec-18','2026-12-18']].map(([id,date],i)=>dose('sample-'+id,date+'T16:02:00.000Z',2.5,`site-${i+1}`)).reverse();
  data.occurrence_overrides=data.jabs.map(j=>({plan_id:plan.id,original_date:j.occurred_at.slice(0,10),scheduled_at:null,status:'done',logged_jab_id:j.id}));
  if(logged)data.jabs.unshift(dose(EARLY_JAB,'2026-12-25T13:34:00.000Z',5,'site-5'));
  if(linked)data.occurrence_overrides.push({plan_id:edited?'sample-early-plan-2':plan.id,original_date:'2026-12-25',scheduled_at:null,status:'done',logged_jab_id:EARLY_JAB});
  data.vials=[];data.jab_supply_uses=[];
  data.weights=[['2026-12-25',85.2],['2026-12-18',85.9]].map(([day,kg])=>({id:'sample-weight-'+day,occurred_at:day+'T07:30:00.000Z',kg,date_only:0,source:'manual',notes:''}));
  return data;
}
// The same account with a daily pill whose 08:00 dose has not been answered today.
export function earlyWithDueFixture() {
  const data=earlyDoseFixture();
  data.plans.push({...data.plans[0],id:'sample-pill-plan',medication_id:'rybelsus',brand_id:'rybelsus',substance_id:'semaglutide',interval_days:1,start_date:'2026-12-25',local_time:'08:00',dose:4,valid_until_at:null});
  return data;
}
// A daily pill at 08:00 since 1 Dec, taken every morning; today's dose was forgotten and is taken at 20:30, which is
// nearer to tomorrow's 08:00. forgotten: the latest mornings without an answer.
export const lateDoseFields=(time='20:30',date='2026-12-25')=>({...earlyDoseFields(date,time,'4'),medication_id:'rybelsus'});
export function lateDoseFixture({forgotten=1}={}) {
  const data=earlyDoseFixture({logged:false,edited:false}),days=Array.from({length:25-forgotten},(_,i)=>'2026-12-'+String(i+1).padStart(2,'0'));
  data.plans=[{...data.plans[0],id:'sample-pill-plan',medication_id:'rybelsus',brand_id:'rybelsus',substance_id:'semaglutide',interval_days:1,start_date:'2026-12-01',local_time:'08:00',dose:4}];
  data.jabs=days.map(day=>({...data.jabs[0],id:'sample-pill-'+day,occurred_at:day+'T07:05:00.000Z',substance_id:'semaglutide',brand_id:'rybelsus',dose:4,site_id:null})).reverse();
  data.occurrence_overrides=days.map(day=>({plan_id:'sample-pill-plan',original_date:day,scheduled_at:null,status:'done',logged_jab_id:'sample-pill-'+day}));
  return data;
}
// The weekly account with the dose of last Friday, 18 Dec, neither logged nor answered.
export function missedWeekFixture() {
  const data=earlyDoseFixture({logged:false,edited:false}),missed='sample-dec-18';
  data.jabs=data.jabs.filter(j=>j.id!==missed);data.occurrence_overrides=data.occurrence_overrides.filter(o=>o.logged_jab_id!==missed);
  return data;
}
// Two lines of the Change history, as the server stores and sends them: the No that an AI connection saved at 14:37, and
// the dose of a week earlier that the same connection linked to its planned dose.
export function noAnswerHistory() {
  const line=(n,plan,day,at,action,after)=>({id:`00000000-0000-4000-8000-00000000000${n}`,request_id:`10000000-0000-4000-8000-00000000000${n}`,actor_id:'sample-owner',actor_kind:'oauth',actor_email:null,actor_label:'Claude',actor_ref:'API',
    occurred_at:at,action,entity_kind:'occurrences',entity_id:plan+':'+day,before_json:null,after_json:JSON.stringify(after),purged:0,
    identity_json:JSON.stringify({brand_id:'tirzepatide',custom_id:null,substance_id:'tirzepatide',original_date:day,local_time:'17:00',timezone:'Europe/Copenhagen',scheduled_at:null})});
  return historyProjection([line(2,'sample-early-plan-2','2026-12-25',EARLY_NOW,'kept',{scheduled_at:'2026-12-25T16:00:00.000Z',jab_id:EARLY_JAB}),
    line(1,'sample-early-plan','2026-12-18',Date.parse('2026-12-18T16:05:00Z'),'created',{plan_id:'sample-early-plan',original_date:'2026-12-18',scheduled_at:null,status:'done',logged_jab_id:'sample-dec-18'})],10,{total:2});
}
const caption=(theme,time,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · Fri 25 Dec 2026, ${time} · ${text}</div>`;
// The app draws the graph at the width it has. These pages are looked at in several widths without JavaScript, so
// each holds the graph drawn for a phone, a tablet and a laptop, and the stylesheet shows the one that fits.
const GRAPHS=[['phone',350],['tablet',688],['laptop',1104]];
export const EARLY_GRAPH_CSS='.early-graph-tablet,.early-graph-laptop{display:none}@container preview (min-width:761px){.early-graph-phone{display:none}.early-graph-tablet{display:block}}@container preview (min-width:1100px){.early-graph-tablet{display:none}.early-graph-laptop{display:block}}';
export function overview(data,due,now=EARLY_NOW,options={}) {
  const chart=/(<div id="chart"[^>]*>)([\s\S]*?)(<\/div>\s*<div class="chart-tools">)/,drawn=GRAPHS.map(([name,chartWidth])=>[name,renderHome(data,{now,chartWidth,due,...options})]);
  const graphs=drawn.map(([name,html])=>`<div class="early-graph-${name}">${html.match(chart)[2]}</div>`).join('');
  return shell(drawn[0][1].replace(chart,(_,open,_graph,close)=>open+graphs+close),'home');
}
export function earlyDosePages() {
  // 01: Log dose with 14:34 entered, before the plan was edited: the 17:00 dose is offered and ticked.
  const {dose,form}=addDoseDialog(earlyDoseFixture({logged:false,edited:false}),earlyDoseFields(),EARLY_LOG_NOW);
  if(dose?.o?.id!=='sample-early-plan:2026-12-25'||!dose.checked)throw Error('Early dose preview: the 17:00 dose should be ticked.');
  // 05 and 06: an earlier dose is still unanswered, so the person says which planned dose it was; nothing is chosen in advance.
  const late=addDoseDialog(lateDoseFixture(),lateDoseFields(),LATE_LOG_NOW),missed=addDoseDialog(missedWeekFixture(),earlyDoseFields(),EARLY_LOG_NOW);
  for(const [name,{dose:asked},ids] of [['daily',late,['sample-pill-plan:2026-12-25','sample-pill-plan:2026-12-26']],['weekly',missed,['sample-early-plan:2026-12-18','sample-early-plan:2026-12-25']]])
    if(asked?.choices?.map(o=>o.id).join()!==ids.join())throw Error(`Early dose preview: the ${name} case should offer two planned doses.`);
  const logDose=form=>`<div class="preview-scene">${shell('<header class="page-heading"><h1>Overview</h1></header>','home')}<div class="static-overlay">${form}</div></div>`;
  // 07: the panel at the end of All entries. "via" and the name are under Change details, as for every client's line, so both are open.
  const history=historyPanel({...earlyDoseFixture(),change_history:noAnswerHistory()}).replaceAll('<details>','<details open>');
  if(!history.includes('was not this one'))throw Error('Early dose preview: the history should have the No.');
  const asked=earlyDoseFixture(),linked=earlyDoseFixture({linked:true}),o={id:EARLY_SLOT,plan_id:'sample-early-plan-2',medication_id:'tirzepatide',at:Date.parse('2026-12-25T16:00:00Z'),timezone:'Europe/Copenhagen',dose:5,original_date:'2026-12-25'};
  return [
    [EARLY_DOSE_PAGES[0],1440,'light',caption('light','14:34','Log dose with 14:34 entered; the dose is planned for 17:00')+logDose(form)],
    [EARLY_DOSE_PAGES[1],1440,'light',caption('light','14:37','A dose was logged at 14:34 without the tick and the plan was edited to 5 mg at 14:36; the graph counts both doses')+overview(asked,{})],
    [EARLY_DOSE_PAGES[2],1440,'light',caption('light','14:37','After Yes, that was it; the graph counts one dose')+overview(linked,{receipts:[{kind:'linked',early:true,o,jabId:EARLY_JAB,loggedAt:Date.parse('2026-12-25T13:34:00Z')}]})],
    [EARLY_DOSE_PAGES[3],1440,'dark',caption('dark','14:37','The same question while an ordinary due dose waits too')+overview(earlyWithDueFixture(),{})],
    [EARLY_DOSE_PAGES[4],1440,'light',caption('light','20:30','Log dose with 20:30 entered; a daily dose is planned for 08:00 and today’s is not answered yet')+logDose(late.form)],
    [EARLY_DOSE_PAGES[5],1440,'dark',caption('dark','14:34','Log dose with 14:34 entered; a weekly dose is planned for 17:00 and last Friday’s is not answered yet')+logDose(missed.form)],
    [EARLY_DOSE_PAGES[6],1440,'light',caption('light','14:37','Change history in All entries after an AI connection saved No, keep the planned dose; below it a dose the same connection linked a week earlier; Change details open')+shell('<header class="page-heading"><h1>All entries</h1></header>'+history,'all-entries')],
  ];
}
export function buildEarlyDosePreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),earlyDosePages(),css+EARLY_GRAPH_CSS,captureCss);
  for(const name of EARLY_DOSE_PAGES)console.log(`Generated previews/${name}.html`);
}
