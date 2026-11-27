import {round8Fixture,ROUND8_NOW} from './entries-round8-fixtures.mjs';
export const ROUND9_NOW=ROUND8_NOW;
export const ROUND9_VARIANTS=['log-add','log-added','own-effects'].flatMap(kind=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`entries-r9-${kind}-${width}-${theme}`}))));
export const RETIRED_PLAN_PREVIEWS=[
  ...['plans-one','plans-two'].flatMap(kind=>[1280,1440].flatMap(width=>['light','dark'].map(theme=>`entries-r5-${kind}-${width}-${theme}.html`))),
  ...['current','past','future'].flatMap(kind=>[364,1440].flatMap(width=>['light','dark'].map(theme=>`entries-r7-plan-${kind}-${width}-${theme}.html`))),
];
export function round9Fixture(kind='own-effects') {
  const data=round8Fixture('effects-two');
  if(kind==='own-effects')data.effect_types.push({id:'own-rename',name:'After-meal headache',active:1,builtin:0});
  if(kind==='log-added')data.effect_types.push({id:'own-added',name:'After-meal headache',active:1,builtin:0});
  return data;
}
