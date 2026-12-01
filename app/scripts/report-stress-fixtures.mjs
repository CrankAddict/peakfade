import { addDays } from '../public/lib/planner.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { reportFixture, reportDose, at, REPORT_NOW, REPORT_ZONE } from './report-fixtures.mjs';

// report-5-1 (17a): one made-up person with a heavy year, 1 Dec 2025 to 30 Nov 2026, for checking the report's
// printed pages. Weekly Mounjaro on Fridays (2.5 to 10 mg, one skipped, one moved), a daily Levothyroxine tablet
// (0.1, then 0.125 mg, some days not logged) and weekly Testosterone enanthate stopped after 7 Oct 2026; weights,
// daily HRV, resting heart rate and sleep from Garmin, 15 kinds of side effect, check-ins and long notes.
// `stressFixture` keeps only what a page is about. Nothing here comes from a real person.
export const STRESS_FROM='2025-12-01',STRESS_TO='2026-11-30',STRESS_STOPPED='2026-10-07';
const DAYS=Array.from({length:365},(_,i)=>addDays(STRESS_FROM,i));
const pick=(list,i)=>list[i%list.length];
const SENTENCES=['Woke once at about three and went back to sleep.','Long drive and late dinner the evening before.','Ate less than usual at lunch and was not hungry again until the evening.','Walked for an hour in the rain and felt fine afterwards.',
  'The left side was a little sore for two days, then nothing.','Back from a week away with different meal times and several late evenings.','Two cups of coffee, no breakfast.','Felt cold most of the afternoon.','Training was easier than last week, and the stairs were no problem.',
  'Had a cold from Monday to Thursday, with a sore throat and little sleep.','Drank more water than usual because of the heat.','Asked about this at the last visit and was told to write down when it happens.','Same breakfast as every day this week.','Very busy at work, so the meals were at odd times.'];
export const stressNote=(i,count)=>Array.from({length:count},(_,k)=>pick(SENTENCES,i*3+k*5)).join(' ').slice(0,500);
const TABLET='custom-levothyroxine',STOPPED='custom-testosterone-enanthate';
const custom=(id,name,route,halfLife,tmax,F)=>({id,name,route,custom:true,halfLife,tmax,F,source:'Own values',warning:'',dose_unit:'mg'});
const plan=(id,values)=>({id,active:1,medication_id:null,substance_id:null,custom_id:null,rule:'interval',interval_days:7,local_time:'07:00',timezone:REPORT_ZONE,start_date:STRESS_FROM,end_date:null,max_count:null,dose:1,weekdays:[],dates:[],steps:[],fold:'earlier',valid_from_at:null,valid_until_at:null,replaces_id:null,...values});
const amountOn=(steps,day)=>steps.findLast(([from])=>from<=day)[1];
const INJECTION=[['2025-12-05',2.5],['2026-01-02',5],['2026-02-27',7.5],['2026-05-22',10]],TABLETS=[[STRESS_FROM,.1],['2026-04-01',.125]];
const OWN=['Restless legs in the evening','Feeling cold after lunch','A short sharp headache behind the eyes'];

export function stressFixture({medicines=3,body=true,effects='many',notes=true,weights=true}={}){
  const data=reportFixture('empty'),jabs=[],overrides=[];
  const log=(planId,day,time,dose,site,values)=>{const jab=reportDose(day,time,dose,site,{id:`${planId}-${day}`,...values});jabs.push(jab);overrides.push({plan_id:planId,original_date:day,scheduled_at:null,status:'done',logged_jab_id:jab.id});return jab;};
  const injection={substance_id:'tirzepatide',brand_id:'mounjaro'},skipped='2026-07-10',moved='2026-09-18';
  data.plans.push(plan('mounjaro',{medication_id:'mounjaro',substance_id:'tirzepatide',local_time:'18:00',start_date:'2025-12-05',dose:2.5,steps:INJECTION.slice(1).map(([from_date,dose])=>({from_date,dose}))}));
  for(let i=0,day='2025-12-05';day<=STRESS_TO;i++,day=addDays(day,7)){
    if(day===skipped){overrides.push({plan_id:'mounjaro',original_date:day,scheduled_at:null,status:'skipped',logged_jab_id:null});continue;}
    const on=day===moved?addDays(day,2):day,jab=log('mounjaro',on,['18:00','18:20','17:50'][i%3],amountOn(INJECTION,day),i%10+1,{...injection,notes:notes&&i%6===2?stressNote(i,4):''});
    if(day===moved)Object.assign(overrides.at(-1),{original_date:day,scheduled_at:jab.occurred_at});
  }
  if(medicines>1){
    data.substances.push(custom(TABLET,'Levothyroxine','By mouth',168,3,.8));data.choices=[...data.choices,{id:TABLET,name:'Levothyroxine',substance_id:TABLET,route:'By mouth',custom:true,dose_unit:'mg'}];
    data.plans.push(plan('tablet',{medication_id:TABLET,custom_id:TABLET,interval_days:1,local_time:'06:45',dose:.1,steps:[{from_date:'2026-04-01',dose:.125}]}));
    DAYS.forEach((day,i)=>{if(i%61!==23)log('tablet',day,['06:45','06:50','06:40','07:05'][i%4],amountOn(TABLETS,day),null,{substance_id:null,brand_id:null,custom_id:TABLET,notes:notes&&i%90===12?stressNote(i,3):''});});
  }
  if(medicines>2){
    data.substances.push(custom(STOPPED,'Testosterone enanthate','Injection',108,36,1));data.choices=[...data.choices,{id:STOPPED,name:'Testosterone enanthate',substance_id:STOPPED,route:'Injection',custom:true,dose_unit:'mg'}];
    data.plans.push(plan('stopped',{medication_id:STOPPED,custom_id:STOPPED,local_time:'20:00',start_date:'2025-12-03',active:0,valid_until_at:at(addDays(STRESS_STOPPED,1),'08:00'),dose:100}));
    for(let i=0,day='2025-12-03';day<=STRESS_STOPPED;i++,day=addDays(day,7))log('stopped',day,'20:10',100,11+i%2,{substance_id:null,brand_id:null,custom_id:STOPPED});
  }
  data.jabs=jabs.sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));data.occurrence_overrides=overrides;
  if(weights)data.weights=DAYS.flatMap((day,i)=>i%7===3||i%11===6?[]:[{id:`weight-${day}`,occurred_at:at(day,'06:55'),timezone:REPORT_ZONE,kg:Math.round((104-i*.045+pick([0,.5,-.3,.4,-.5,.2,.1],i)+(i>250?(i-250)*.02:0))*10)/10,date_only:0,source:'manual',notes:notes&&i%24===5?stressNote(i+2,5):''}]).reverse();
  data.effect_types=[...data.effect_types,...OWN.map((name,i)=>({id:`own-${i}`,name,active:1,builtin:0}))];
  const kinds=effects==='many'?data.effect_types:data.effect_types.slice(0,3);
  data.side_effects=DAYS.flatMap((day,i)=>{
    const count=effects==='many'?[2,0,1,3,0,1,2][i%7]:i%26===4?1:0;
    return Array.from({length:count},(_,k)=>{const type=pick(kinds,i*4+k*7);return {id:`effect-${day}-${k}`,occurred_at:at(day,['09:00','14:30','20:15'][k]),timezone:REPORT_ZONE,effect_id:type.id,type:type.name,severity:(i+k)%9===0?0:(i+2*k)%3+1,notes:notes&&i%17===3&&k===0?stressNote(i+5,6):''};});
  }).reverse();
  data.check_ins=DAYS.flatMap((day,i)=>i%5===3?[]:[{id:`checkin-${day}`,occurred_at:at(day,'19:00'),local_date:day,timezone:REPORT_ZONE,time_not_set:0,first_saved_at:at(day,'19:00'),quick:0,feeling:pick(['Good','OK','Good','Poor','OK'],i),hunger:pick(['none','some','strong','some'],i),cravings:pick(['none','some','none'],i),readiness:pick(['high','ok','low','ok'],i)}]);
  if(body){
    const wave=[0,2,-3,4,-1,3,-4,1,-2];
    for(const [i,day] of DAYS.entries())for(const [metric,center,unit,scale] of [['hrv',52,'ms',1.2],['resting_hr',56,'bpm',.5],['sleep_hours',7.1,'h',.18]]){
      if(metric==='hrv'&&i%19===7||i%53===50)continue;
      const off=i%23===9?(metric==='hrv'?-12:metric==='resting_hr'?6:-1.6):i%47===30?(metric==='hrv'?-20:metric==='resting_hr'?10:-2.6):0,trend=metric==='hrv'?i*.015:metric==='resting_hr'?-i*.008:0;
      data.wellness_values.push({id:`${day}-${metric}`,source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric,local_date:day,timezone:REPORT_ZONE,observed_at:null,value:Math.round((center+trend+pick(wave,i*(metric==='hrv'?1:metric==='resting_hr'?2:4))*scale+off)*100)/100,unit,hrv_type:metric==='hrv'?'RMSSD':null,scale_max:null,created_at:REPORT_NOW,updated_at:REPORT_NOW});
    }
    data.wellness_values.reverse();data.api_enabled=true;data.garmin_enabled=true;
    data.metric_sources=[{id:'garmin',kind:'provider',label:'Garmin',hrv_type:'RMSSD',created_at:REPORT_NOW-400*86400000}];
  }
  return withEffectiveWeights({...data,raw_weights:undefined});
}
