import { round5Fixture } from './entries-round5-fixtures.mjs';
export const ROUND7_NOW=Date.parse('2026-11-14T11:00:00.000Z');
export const ROUND7_VARIANTS=[
  ...[364,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind:'overview',width,theme,name:`entries-r7-overview-${width}-${theme}`}))),
];
// Synthetic saved history and schedules exercise both sides of the cutoff.
export function round7Fixture() {
  const data=round5Fixture(),zone=data.settings.timezone,plan=data.plans[0],jab=data.jabs[0],weight=data.weights[0],check=data.check_ins[0];
  data.plans=[{...plan,id:'round7-plan',rule:'single',start_date:'2026-10-03',local_time:'17:00',dates:['2026-10-03','2026-10-10','2026-10-17','2026-11-07','2026-11-12','2026-11-13','2026-11-14','2026-11-15','2026-11-16','2026-11-21','2026-12-05']}];
  data.occurrence_overrides=[
    {plan_id:'round7-plan',original_date:'2026-10-10',status:'skipped'},
    {plan_id:'round7-plan',original_date:'2026-11-12',status:'skipped'},
    {plan_id:'round7-plan',original_date:'2026-11-13',status:'planned',scheduled_at:'2026-11-14T08:00:00.000Z'},
    {plan_id:'round7-plan',original_date:'2026-11-15',status:'skipped'},
    {plan_id:'round7-plan',original_date:'2026-11-16',status:'planned',scheduled_at:'2026-11-17T16:00:00.000Z'},
  ];
  data.jabs=[jab,{...jab,id:'round7-jab-today',occurred_at:'2026-11-14T10:00:00.000Z'},{...jab,id:'round7-jab-october',occurred_at:'2026-10-04T10:00:00.000Z'}];
  data.weights=[...data.weights,{...weight,id:'round7-weight-today',occurred_at:'2026-11-14T10:30:00.000Z'},
    {...weight,id:'round7-date-only',occurred_at:'2026-11-14T12:00:00.000Z',date_only:1,entry_date:'2026-11-14',entry_timezone:zone},
    {...weight,id:'round7-weight-october',occurred_at:'2026-10-05T10:00:00.000Z'}];
  data.side_effects=[{id:'round7-effect',occurred_at:'2026-11-14T09:00:00.000Z',effect_id:'effect-1',type:'Nausea',severity:1,notes:''}];
  data.check_ins=[check,{...check,id:'round7-checkin-now',occurred_at:new Date(ROUND7_NOW).toISOString(),local_date:'2026-11-14',first_saved_at:new Date(ROUND7_NOW).toISOString()},
    {...check,id:'round7-checkin-untimed',occurred_at:null,time_not_set:1,local_date:'2026-11-14',quick:0,first_saved_at:null},
    {...check,id:'round7-checkin-october',occurred_at:'2026-10-06T10:00:00.000Z',local_date:'2026-10-06',quick:0}];
  data.vials=[{id:'round7-pen',type:'Pen',name:'Current pen',brand_id:jab.brand_id,total_mg:6,total_ml:1.2,active:1,first_used_override:'2026-11-14'}];
  return data;
}
