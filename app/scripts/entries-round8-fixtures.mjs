import { round7Fixture, ROUND7_NOW } from './entries-round7-fixtures.mjs';
export const ROUND8_NOW=ROUND7_NOW;
export const ROUND8_VARIANTS=[
  ...['plans-one','plans-five'].flatMap(kind=>[364,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`entries-r8-${kind}-${width}-${theme}`})))),
  ...['jabs','effects-none','effects-two'].flatMap(kind=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`entries-r8-${kind}-${width}-${theme}`})))),
];
export function round8Fixture(kind='plans-five') {
  const data=round7Fixture(),plan=data.plans[0];
  if(kind==='plans-five')data.plans=[
    {...plan,id:'later',dates:['2026-11-20']},
    {...plan,id:'ended',dates:['2026-10-03'],valid_until_at:'2026-11-01T00:00:00Z',active:0},
    {...plan,id:'soonest',dates:['2026-11-14']},
    {...plan,id:'second',dates:['2026-11-16']},
    {...plan,id:'third',dates:['2026-11-18']},
  ];
  if(kind.startsWith('effects')){
    data.jabs=['2026-10-30','2026-11-06','2026-11-13'].map((date,i)=>({...data.jabs[0],id:`cycle-${i}`,occurred_at:`${date}T13:50:00.000Z`}));
    data.effect_types=(data.effect_types??[]).filter(t=>t.builtin);
    if(kind==='effects-two')data.effect_types.push({id:'own-one',name:'Dry mouth',active:1,builtin:0},{id:'own-two',name:'Restless sleep',active:0,builtin:0});
  }
  return data;
}
