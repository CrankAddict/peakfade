import { round8Fixture, ROUND8_NOW } from './entries-round8-fixtures.mjs';
import { DAY } from '../public/lib/engine.js';
export const LISTS_NOW=ROUND8_NOW;
export const LISTS_KINDS=['settings-closed','settings-open','settings-rename','jabs','jabs-open','effect-form','effect-form-add','plan','plan-open','entries','recap-picker','coach-watch','coach-planning'];
export const LISTS_VARIANTS=LISTS_KINDS.flatMap(kind=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`lists-${kind}-${width}-${theme}`}))));
export function listsFixture(role='self') {
  const data=round8Fixture('effects-two'),base=data.plans[0];
  data.plans=Array.from({length:4},(_,i)=>({...base,id:`list-plan-${i}`,rule:'interval',interval_days:1,start_date:'2026-11-01',dates:[],end_date:'2026-11-20',valid_from_at:'2026-11-01T00:00:00Z',valid_until_at:null,active:1,local_time:`${String(14+i).padStart(2,'0')}:00`}));
  data.occurrence_overrides=[];
  data.jabs=Array.from({length:7},(_,i)=>({...data.jabs[0],id:`list-jab-${i}`,occurred_at:new Date(LISTS_NOW-i*DAY-3600000).toISOString()}));
  data.weights=Array.from({length:6},(_,i)=>({...data.weights[0],id:`list-weight-${i}`,kg:80+i/10,date_only:0,occurred_at:new Date(LISTS_NOW-i*DAY-7200000).toISOString()}));
  data.side_effects=Array.from({length:6},(_,i)=>({...data.side_effects[0],id:`list-effect-${i}`,effect_id:'effect-1',severity:i%3+1,occurred_at:new Date(LISTS_NOW-i*DAY-7200000).toISOString()}));
  data.check_ins=Array.from({length:6},(_,i)=>({id:`list-checkin-${i}`,local_date:`2026-11-${String(14-i).padStart(2,'0')}`,timezone:'Europe/Copenhagen',occurred_at:new Date(LISTS_NOW-i*DAY-7200000).toISOString(),time_not_set:0,feeling:'ok',hunger:'some',cravings:null,readiness:'high'}));
  if(role!=='self')data.view_context={id:'lists-coach',role,shared_name:'Preview person',picker_code:'L1S7',coach_rename:null,subject_revision:1};
  return data;
}
