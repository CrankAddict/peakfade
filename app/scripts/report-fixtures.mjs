import { DEFAULT_SITES } from '../public/lib/catalog.js';
import { defaultEffects } from '../public/lib/logs.js';
// dose-catalog-1: the catalog as the Worker sends it with the combination switch off (fixtures.mjs).
import { RELEASED_SUBSTANCES as SUBSTANCES, RELEASED_MEDICATIONS as MEDICATIONS } from './fixtures.mjs';
import { addDays } from '../public/lib/planner.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';

// pdf-report-1: made-up people in Europe/Copenhagen (CEST from Sun 29 Mar until Sun 25 Oct 2026), seen on
// Mon 30 Nov 2026 at 20:15. `full` covers every section: weekly Ozempic on Saturdays since 8 Aug
// (0.25, 0.5 and 1 mg) with one skipped, one moved and one dose not logged, weights, side effects,
// check-ins, and HRV, resting heart rate and sleep from Garmin. `two` adds a daily tablet, pounds
// and the 12-hour clock. `sparse` is two logged doses and nothing else. `year` is a year of daily
// Rybelsus tablets (3, 7 and 14 mg, planned at 07:00, all linked): 14 Feb and 3 to 4 Apr not logged,
// 8 to 10 Jun skipped, and 23 Aug taken late in the evening, with a note.
export const REPORT_NOW=Date.parse('2026-11-30T20:15:00+01:00');
export const REPORT_ZONE='Europe/Copenhagen';
export const at=(day,time)=>new Date(Date.parse(`${day}T${time}:00${day>='2026-03-29'&&day<'2026-10-25'?'+02:00':'+01:00'}`)).toISOString();
const base=()=>({settings:{timezone:REPORT_ZONE,time_format:'24',weight_unit:'kg',theme:'system',height_cm:178,goal_weight_kg:80,level_average:'off',weight_change_start:null},
  sites:DEFAULT_SITES.map((name,i)=>({id:`site-${i+1}`,name,position:i,active:1})),substances:SUBSTANCES.map(s=>({...s})),choices:MEDICATIONS,
  jabs:[],plans:[],occurrence_overrides:[],legacy_jab_links:[],weights:[],side_effects:[],check_ins:[],vials:[],coach_notes:[],effect_types:defaultEffects(),
  metric_sources:[],metric_preferences:[],daily_metric_values:[],wellness_values:[]});
export const reportDose=(day,time,dose,site,values={})=>({id:`dose-${day}`,occurred_at:at(day,time),timezone:REPORT_ZONE,substance_id:'semaglutide',brand_id:'ozempic',custom_id:null,dose,site_id:site?`site-${site}`:null,pain:null,notes:'',vial_id:null,...values});
const DOSES=[['2026-08-08',.25],['2026-08-15',.25],['2026-08-22',.25],['2026-08-29',.25],['2026-09-05',.5],['2026-09-12',.5],['2026-09-19',.5],['2026-09-26',.5],['2026-10-03',.5],['2026-10-10',.5],['2026-10-17',.5],['2026-10-24',.5],['2026-10-31',1],['2026-11-07',1],['2026-11-22',1],['2026-11-28',1]];
export const REPORT_NOTES=['Left side felt tender','After a late dinner','Morning, before coffee'];
export function reportFixture(kind='full'){
  const data=base();
  if(kind==='empty')return withEffectiveWeights(data);
  if(kind==='sparse'){
    data.settings.height_cm=null;data.settings.goal_weight_kg=null;
    data.jabs=[reportDose('2026-11-27','08:30',2.5,null,{substance_id:'tirzepatide',brand_id:'mounjaro'}),reportDose('2026-11-20','08:30',2.5,9,{substance_id:'tirzepatide',brand_id:'mounjaro'})];
    return withEffectiveWeights(data);
  }
  if(kind==='year'){
    const skipped=['2026-06-08','2026-06-09','2026-06-10'],missed=['2026-02-14','2026-04-03','2026-04-04'],tablet={substance_id:'semaglutide-oral-3-7-14',brand_id:'rybelsus-3-7-14'};
    for(let i=0,day='2025-12-01';day<='2026-11-30';i++,day=addDays(day,1)){
      if(skipped.includes(day)||missed.includes(day))continue;
      data.jabs.push(reportDose(day,day==='2026-08-23'?'21:40':['07:00','07:05','06:55','07:10'][i%4],day<'2025-12-31'?3:day<'2026-01-30'?7:14,null,{...tablet,notes:day==='2026-08-23'?REPORT_NOTES[1]:''}));
    }
    data.plans=[{id:'plan-rybelsus',active:1,medication_id:'rybelsus-3-7-14',substance_id:tablet.substance_id,custom_id:null,rule:'interval',interval_days:1,local_time:'07:00',timezone:REPORT_ZONE,start_date:'2025-12-01',end_date:null,max_count:null,
      dose:3,weekdays:[],dates:[],steps:[{from_date:'2025-12-31',dose:7},{from_date:'2026-01-30',dose:14}],fold:'earlier',valid_from_at:null,valid_until_at:null,replaces_id:null}];
    data.occurrence_overrides=[...data.jabs.map(j=>({plan_id:'plan-rybelsus',original_date:j.id.slice(5),scheduled_at:null,status:'done',logged_jab_id:j.id})),...skipped.map(day=>({plan_id:'plan-rybelsus',original_date:day,scheduled_at:null,status:'skipped',logged_jab_id:null}))];
    data.jabs.reverse();
    for(let i=0,day='2025-12-01';day<='2026-11-30';i++,day=addDays(day,7))data.weights.unshift({id:`weight-${day}`,occurred_at:at(day,'07:20'),timezone:REPORT_ZONE,kg:Math.round((101.2-i*.21+[0,.3,-.2][i%3])*10)/10,date_only:0,source:'manual',notes:''});
    return withEffectiveWeights({...data,raw_weights:undefined});
  }
  data.jabs=DOSES.map(([day,dose],i)=>reportDose(day,day==='2026-11-22'?'10:40':'09:10',dose,i%8+1,day==='2026-11-07'?{notes:REPORT_NOTES[0]}:{})).reverse();
  data.plans=[{id:'plan-ozempic',active:1,medication_id:'ozempic',substance_id:'semaglutide',custom_id:null,rule:'interval',interval_days:7,local_time:'09:10',timezone:REPORT_ZONE,start_date:'2026-08-08',end_date:null,max_count:null,
    dose:.25,weekdays:[],dates:[],steps:[{from_date:'2026-09-05',dose:.5},{from_date:'2026-10-31',dose:1},{from_date:'2027-01-02',dose:2}],fold:'earlier',valid_from_at:null,valid_until_at:null,replaces_id:null}];
  data.occurrence_overrides=DOSES.filter(([day])=>!['2026-11-22','2026-10-10'].includes(day)).map(([day])=>({plan_id:'plan-ozempic',original_date:day,scheduled_at:null,status:'done',logged_jab_id:`dose-${day}`}));
  data.occurrence_overrides.push({plan_id:'plan-ozempic',original_date:'2026-11-14',scheduled_at:null,status:'skipped',logged_jab_id:null},
    {plan_id:'plan-ozempic',original_date:'2026-11-21',scheduled_at:at('2026-11-22','10:40'),status:'done',logged_jab_id:'dose-2026-11-22'});
  // Two early doses were logged without a link (10 Oct), and one planned dose was never logged (19 Sep).
  data.jabs=data.jabs.filter(j=>j.id!=='dose-2026-09-19');data.occurrence_overrides=data.occurrence_overrides.filter(o=>o.original_date!=='2026-09-19');
  for(let i=0,day='2026-08-06';day<='2026-11-30';i++,day=addDays(day,1)){
    if(i%9===4||i%13===7)continue;
    const kg=93.4-i*.062+[0,.4,-.2,.3,-.4,.1,.2][i%7];
    data.weights.push({id:`weight-${day}`,occurred_at:at(day,'07:05'),timezone:REPORT_ZONE,kg:Math.round(kg*10)/10,date_only:0,source:'manual',notes:day==='2026-11-23'?REPORT_NOTES[2]:''});
  }
  data.weights.reverse();
  const effect=(day,time,id,type,severity,notes='')=>({id:`effect-${day}-${id}`,occurred_at:at(day,time),timezone:REPORT_ZONE,effect_id:id,type,severity,notes});
  data.side_effects=[effect('2026-09-06','19:00','effect-1','Nausea',2),effect('2026-09-07','09:00','effect-1','Nausea',1),effect('2026-09-27','19:00','effect-1','Nausea',1),effect('2026-10-31','21:30','effect-1','Nausea',3),
    effect('2026-11-01','08:00','effect-1','Nausea',3),effect('2026-11-02','12:00','effect-1','Nausea',2),effect('2026-11-08','20:15','effect-1','Nausea',2,REPORT_NOTES[1]),effect('2026-11-09','08:15','effect-1','Nausea',1),effect('2026-11-23','18:00','effect-1','Nausea',1),
    effect('2026-11-04','10:00','effect-4','Constipation',1),effect('2026-11-11','10:00','effect-4','Constipation',2),effect('2026-11-25','10:00','effect-4','Constipation',1),effect('2026-11-12','15:00','effect-11','Headache',1),
    effect('2026-11-24','15:00','effect-10','Tiredness',2),effect('2026-11-29','16:00','effect-9','Heartburn',0),effect('2026-11-08','22:00','effect-8','Burping',1)].reverse();
  for(let i=0,day='2026-11-02';day<='2026-11-30';i++,day=addDays(day,1)){
    if(i%4===3)continue;
    data.check_ins.push({id:`checkin-${day}`,occurred_at:at(day,'18:30'),local_date:day,timezone:REPORT_ZONE,time_not_set:0,first_saved_at:at(day,'18:30'),quick:0,
      feeling:['Good','OK','Good','Poor'][i%4===0&&i%3?3:i%3],hunger:['none','some','none','strong'][i%4],cravings:['none','none','some'][i%3],readiness:['high','ok','ok','low'][i%5%4]});
  }
  const WAVE={hrv:[0,3,-2,2,-1,4,-3],resting_hr:[0,1,-1,0,1,-1,0],sleep_hours:[0,.3,-.2,.1,-.4,.25,-.1]};
  const OFF={'2026-11-01':{hrv:33,resting_hr:63,sleep_hours:5.9},'2026-11-08':{hrv:40},'2026-11-09':{hrv:36,resting_hr:62},'2026-11-18':{sleep_hours:4.7,resting_hr:64},'2026-11-23':{hrv:43}};
  for(let i=0,day='2026-09-28';day<='2026-11-30';i++,day=addDays(day,1)){
    for(const [metric,center,unit] of [['hrv',48,'ms'],['resting_hr',57,'bpm'],['sleep_hours',7.4,'h']]){
      if(metric==='hrv'&&i%17===5)continue;
      const value=OFF[day]?.[metric]??Math.round((center+WAVE[metric][i%7])*100)/100;
      data.wellness_values.push({id:`${day}-${metric}`,source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric,local_date:day,timezone:REPORT_ZONE,observed_at:null,value,unit,hrv_type:metric==='hrv'?'RMSSD':null,scale_max:null,created_at:REPORT_NOW,updated_at:REPORT_NOW});
    }
  }
  data.wellness_values.reverse();data.api_enabled=true;data.garmin_enabled=true;
  data.metric_sources=[{id:'garmin',kind:'provider',label:'Garmin',hrv_type:'RMSSD',created_at:REPORT_NOW-90*86400000}];
  if(kind==='two'){
    Object.assign(data.settings,{weight_unit:'lb',time_format:'12'});
    const custom={id:'custom-metformin',name:'Metformin',route:'By mouth',custom:true,halfLife:null,tmax:null,F:null,source:'Usage only, no level estimate',warning:'',dose_unit:'mg'};
    data.substances.push(custom);data.choices=[...data.choices,{id:custom.id,name:custom.name,substance_id:custom.id,route:custom.route,custom:true,dose_unit:'mg'}];
    for(let day='2026-11-02';day<='2026-11-30';day=addDays(day,1))data.jabs.push({id:`tablet-${day}`,occurred_at:at(day,'07:30'),timezone:REPORT_ZONE,substance_id:null,brand_id:null,custom_id:custom.id,dose:500,site_id:null,pain:null,notes:'',vial_id:null});
    data.jabs.sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));
    data.plans.push({id:'plan-metformin',active:1,medication_id:custom.id,substance_id:null,custom_id:custom.id,rule:'interval',interval_days:1,local_time:'07:30',timezone:REPORT_ZONE,start_date:'2026-11-02',end_date:null,max_count:null,dose:500,weekdays:[],dates:[],steps:[],fold:'earlier',valid_from_at:null,valid_until_at:null,replaces_id:null});
    data.occurrence_overrides.push(...data.jabs.filter(j=>j.id.startsWith('tablet-')).map(j=>({plan_id:'plan-metformin',original_date:j.id.slice(7),scheduled_at:null,status:'done',logged_jab_id:j.id})));
  }
  return withEffectiveWeights(data);
}
