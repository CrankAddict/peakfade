import { overviewCorrectionFixture, OVERVIEW_NOW, LONGEST_MEDICINE } from './compact-fixtures.mjs';
import { plannerFixture, withLogs } from './fixtures.mjs';
export const ROUND5_NOW=OVERVIEW_NOW;
export const ROUND5_VARIANTS=[
  ...['weight-three','weight-expanded'].flatMap(kind=>[1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`entries-r5-${kind}-${width}-${theme}`})))),
  ...['checkin-log','checkin-edit'].flatMap(kind=>[364,390].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`entries-r5-${kind}-${width}-${theme}`})))),
];
export const ROW_ACTION_VARIANTS=[
  ...['plans-actions','supply-actions'].flatMap(kind=>[360,364,390].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`entries-r5-${kind}-${width}-${theme}`})))),
  ...[1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind:'upcoming-actions',width,theme,name:`entries-r5-upcoming-actions-${width}-${theme}`}))),
];
export function supplyActionsFixture() {
  const data=withLogs(plannerFixture());
  data.vials=data.vials.filter(v=>v.type==='Pen'&&v.active);
  return data;
}
export function round5Fixture(kind='weight-three') {
  const data=overviewCorrectionFixture();
  data.settings.weight_unit='kg';
  data.weights=Array.from({length:kind==='weight-expanded'?6:3},(_,i)=>({
    ...data.weights[0],id:`round5-weight-${i}`,kg:72.1+i/10,date_only:0,source:'manual',notes:'',
    occurred_at:`2026-11-${String(13-i).padStart(2,'0')}T13:26:00.000Z`,timezone:data.settings.timezone,
  }));
  if(kind==='plans-two')data.plans.push({...data.plans[0],id:'round5-earlier-plan',medication_id:LONGEST_MEDICINE.id,substance_id:LONGEST_MEDICINE.substance_id,start_date:'2026-10-01',valid_until_at:'2026-11-01T00:00:00.000Z',active:0});
  return data;
}
