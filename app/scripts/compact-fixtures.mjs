import { appetiteFixture, dueMatchedFixture, FIXTURE_NOW } from './fixtures.mjs';
import { MEDICATIONS } from '../public/lib/catalog.js';
import { DAY } from '../public/lib/engine.js';

// Display stress fixtures only. Saved amounts are synthetic, never suggestions.
export const LONG_NOTE=('I recorded this after my evening walk, with a meal and water. The entry includes a longer description so I can compare how I felt on different days. ').repeat(4).slice(0,500);
export const LONG_SITE='Abdomen lower right, away from the previous injection site';
export const LONG_MEDICINE='My evening medicine with a long personal description';
export const LONGEST_MEDICINE=[...MEDICATIONS].sort((a,b)=>b.name.length-a.name.length||a.id.localeCompare(b.id))[0];
export const COMPACT_LISTS=['weight','effects','jabs','checkins','upcoming','month','all-logs','phases'];
export const COMPACT_WIDTHS=[360,364,390,768,1440];
export const COMPACT_VARIANTS=COMPACT_LISTS.flatMap(list=>COMPACT_WIDTHS.flatMap(width=>['light','dark'].map(theme=>({list,width,theme,name:`compact-${list}-${width}-${theme}`}))));
export const OVERVIEW_NOW=Date.parse('2026-11-13T15:00:00Z');
export const OVERVIEW_VARIANTS=['injection','oral','multi'].flatMap(kind=>(kind==='injection'?[360,364,390,1280,1440]:[390,1440]).flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`overview-summary-${kind}-${width}-${theme}`}))));
export const CHECKIN_VARIANTS=[360,364,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({width,theme,name:`jabs-checkin-${width}-${theme}`})));
export function overviewCorrectionFixture(kind='injection') {
  const data=dueMatchedFixture();
  data.jabs=[{...data.jabs[0],occurred_at:'2026-11-13T13:50:00.000Z',site_id:data.sites.find(s=>s.name==='Abdomen Lower Right').id}];
  data.plans=[{...data.plans[0],start_date:'2026-11-20',local_time:'17:00'}];
  data.weights=data.weights.map((w,i)=>({...w,occurred_at:i?'2026-11-13T08:00:00.000Z':'2026-11-01T08:00:00.000Z'}));
  data.check_ins=[{id:'summary-checkin',occurred_at:'2026-11-13T14:58:00.000Z',local_date:'2026-11-13',timezone:data.settings.timezone,time_not_set:0,first_saved_at:'2026-11-13T14:58:00.000Z',quick:1,feeling:'Good',hunger:'some',cravings:'some',readiness:'high'}];
  data.side_effects=[];data.feelings=[];data.daily_appetite=[];data.occurrence_overrides=[];
  if(kind==='multi'){
    data.jabs.push({...data.jabs[0],id:'summary-semaglutide',brand_id:'semaglutide',substance_id:'semaglutide',dose:.8,occurred_at:'2026-11-12T13:50:00.000Z'});
    data.plans.push({...data.plans[0],id:'summary-semaglutide-plan',medication_id:'semaglutide',substance_id:'semaglutide',dose:.8});
  }
  if(kind==='oral'){
    Object.assign(data.jabs[0],{brand_id:'semaglutide-oral',substance_id:'semaglutide-oral',dose:6,site_id:null,pain:null});
    Object.assign(data.plans[0],{medication_id:'semaglutide-oral',substance_id:'semaglutide-oral',dose:6});
    const custom={id:'summary-usage',name:'My daily medicine',route:'By mouth',custom:true,halfLife:null,tmax:null,F:null,warning:''};
    data.substances.push(custom);data.choices=[...data.choices,{...custom,substance_id:custom.id}];
    data.jabs.push({...data.jabs[0],id:'summary-usage-jab',brand_id:null,substance_id:null,custom_id:custom.id,dose:9,occurred_at:'2026-11-12T13:50:00.000Z'});
    data.plans.push({...data.plans[0],id:'summary-usage-plan',medication_id:custom.id,substance_id:null,custom_id:custom.id,dose:9});
  }
  return data;
}
export function compactFixture() {
  const data=appetiteFixture(),base=data.jabs[0],stamp=days=>new Date(FIXTURE_NOW-days*DAY).toISOString();
  data.auth_mode='own';data.account_email='alex@example.test';data.settings.weight_unit='lb';
  data.choices=[...data.choices,{id:'compact-custom',name:LONG_MEDICINE,custom:true,substance_id:'compact-custom',route:'Injection'}];
  data.sites=[...data.sites,{id:'compact-site',name:LONG_SITE,active:1,position:99}];
  data.jabs=[
    {...base,id:'compact-typical',brand_id:'tirzepatide',substance_id:'tirzepatide',dose:.6,occurred_at:stamp(0),notes:''},
    {...base,id:'compact-catalog',brand_id:LONGEST_MEDICINE.id,substance_id:LONGEST_MEDICINE.substance_id,dose:6,occurred_at:stamp(1),site_id:null,pain:null,notes:''},
    {...base,id:'compact-long',brand_id:null,custom_id:'compact-custom',substance_id:null,dose:1.25,occurred_at:stamp(2),site_id:'compact-site',pain:'Moderate',notes:LONG_NOTE},
  ];
  data.weights=[
    {...data.weights[0],id:'compact-weight',kg:86,occurred_at:stamp(0),date_only:0,source:'manual',notes:''},
    {...data.weights[0],id:'compact-weight-long',kg:85.8,occurred_at:stamp(1),date_only:0,source:'Imported scale',notes:LONG_NOTE},
    {...data.weights[0],id:'compact-weight-date',kg:85.7,occurred_at:stamp(2),date_only:1,entry_date:'2030-03-12',notes:''},
  ];
  data.side_effects=[
    {...data.side_effects[0],id:'compact-effect',occurred_at:stamp(0),notes:''},
    {...data.side_effects[0],id:'compact-effect-long',occurred_at:stamp(1),notes:LONG_NOTE},
  ];
  data.check_ins=[
    {...data.check_ins.find(row=>!row.time_not_set),id:'compact-checkin',feeling:'Good',hunger:null,cravings:null,readiness:null},
    {...data.check_ins.find(row=>!row.time_not_set),id:'compact-checkin-full',feeling:'Poor',hunger:'strong',cravings:'strong',readiness:'low'},
    {...data.check_ins.find(row=>row.time_not_set),id:'compact-checkin-unknown',feeling:'OK',hunger:null,cravings:null,readiness:null},
  ];
  const plan={...data.plans[0],rule:'single',start_date:'2030-03-15',dates:['2030-03-15','2030-03-20','2030-03-22'],local_time:'17:00',dose:1,medication_id:'tirzepatide',substance_id:'tirzepatide'};
  data.plans=[plan,{...plan,id:'compact-catalog-plan',medication_id:LONGEST_MEDICINE.id,substance_id:LONGEST_MEDICINE.substance_id,dates:['2030-03-16'],dose:6}];
  data.occurrence_overrides=[{plan_id:plan.id,original_date:'2030-03-20',scheduled_at:'2030-03-21T16:00:00.000Z',status:'planned'},{plan_id:plan.id,original_date:'2030-03-22',scheduled_at:null,status:'skipped'}];
  return data;
}
