import { weightPreviewFixture } from './fixtures.mjs';

// 155a: Weight with Section 11's 7-day average and 28-day trend shown, and with
// both below their minimums ("gated"). Synthetic values, read on Sat 21 Nov 2026.
export const WEIGHT_TREND_NOW=Date.parse('2026-11-21T12:00:00Z');
// 166a: also at 130% text size, as on a phone with a larger text setting: the
// preview frame is laid out at width / 1.3 CSS px and zoomed 1.3 (root zoom).
export const WEIGHT_TREND_TEXT_SCALE=1.3;
// 167a: the chart also with a single weigh-in ("one"), at 360, 390 and 1440 px;
// 172a: Overview at 130% text size at 360 px for the main navigation.
const STATES=['shown','gated','one'],THEMES=['light','dark'];
export const WEIGHT_TREND_VARIANTS=[
  ...STATES.flatMap(state=>[360,390,1440].flatMap(width=>THEMES.map(theme=>({name:`weight-trend-${state}-${width}-${theme}`,state,width,theme,scale:1,page:'weight'})))),
  ...STATES.flatMap(state=>[360,390].flatMap(width=>THEMES.map(theme=>({name:`weight-trend-${state}-text130-${width}-${theme}`,state,width,theme,scale:WEIGHT_TREND_TEXT_SCALE,page:'weight'})))),
  ...THEMES.map(theme=>({name:`overview-text130-360-${theme}`,state:'shown',width:360,theme,scale:WEIGHT_TREND_TEXT_SCALE,page:'home'})),
  // 175a: Overview at 130% also at 390 px. 174a: Wellness with the gated weights at 390 and 1440 px and at 130% at 360 px.
  ...THEMES.map(theme=>({name:`overview-text130-390-${theme}`,state:'shown',width:390,theme,scale:WEIGHT_TREND_TEXT_SCALE,page:'home'})),
  ...[[390,1],[1440,1],[360,WEIGHT_TREND_TEXT_SCALE]].flatMap(([width,scale])=>THEMES.map(theme=>({name:`wellness-weight-gated-${scale===1?'':'text130-'}${width}-${theme}`,state:'gated',width,theme,scale,page:'wellness'}))),
  // 184a: the check-in buttons at 130% text: Overview also at 364 px, and Wellness at 360, 364 and 390 px.
  ...THEMES.map(theme=>({name:`overview-text130-364-${theme}`,state:'shown',width:364,theme,scale:WEIGHT_TREND_TEXT_SCALE,page:'home'})),
  ...[360,364,390].flatMap(width=>THEMES.map(theme=>({name:`wellness-checkin-text130-${width}-${theme}`,state:'shown',width,theme,scale:WEIGHT_TREND_TEXT_SCALE,page:'wellness'}))),
];
// Days before 21 Nov with a weigh-in. Shown: 20 of the last 28 days, 5 of the
// last 7. Gated: 9 of the last 28 days and 2 of the last 7.
export const WEIGHT_TREND_DAYS=Object.freeze({shown:[27,26,24,23,22,20,19,17,16,15,13,12,10,9,8,6,5,3,1,0],gated:[27,24,20,16,12,9,8,2,0]});
// A slow downward trend with day-to-day water swings of a few hundred grams.
const SWING=[0.3,-0.2,0.1,-0.3,0.4,0,-0.1,0.2,-0.4,0.1];
const dayBefore=n=>new Date(Date.parse('2026-11-21T00:00:00Z')-n*86400000).toISOString().slice(0,10);
export function weightTrendFixture(state='shown') {
  const data=weightPreviewFixture();
  data.settings={...data.settings,timezone:'Europe/Copenhagen',time_format:'24',weight_unit:'kg'};
  // The first entry and one on 20 Oct (the 4-week anchor) lie before the 28-day window.
  data.weights=[{id:'trend-first',kg:88.6,occurred_at:'2026-09-05T05:50:00Z',timezone:'Europe/Copenhagen',date_only:0,source:'manual',notes:''},
    {id:'trend-anchor',kg:84.7,occurred_at:'2026-10-20T06:05:00Z',timezone:'Europe/Copenhagen',date_only:0,source:'manual',notes:''},
    ...(WEIGHT_TREND_DAYS[state]??[]).map((n,i)=>({id:`trend-${n}`,kg:Math.round((84.2-0.06*(27-n)+SWING[i%SWING.length])*10)/10,occurred_at:`${dayBefore(n)}T06:${String(10+i).padStart(2,'0')}:00Z`,timezone:'Europe/Copenhagen',date_only:0,source:'manual',notes:''}))];
  // 167a: a single weigh-in, on 21 Nov at 07:29 Copenhagen time.
  if(state==='one')data.weights=[{id:'trend-one',kg:82.7,occurred_at:'2026-11-21T06:29:00Z',timezone:'Europe/Copenhagen',date_only:0,source:'manual',notes:''}];
  // Several weigh-ins on one day count once: the evening entry on 20 Nov is that day's weight.
  if(state==='shown')data.weights.push({id:'trend-1-evening',kg:83.1,occurred_at:'2026-11-20T19:40:00Z',timezone:'Europe/Copenhagen',date_only:0,source:'manual',notes:''});
  data.jabs=data.jabs.slice(0,4).map((jab,i)=>({...jab,occurred_at:new Date(Date.parse('2026-10-31T07:30:00Z')+i*7*86400000).toISOString()}));
  return data;
}
