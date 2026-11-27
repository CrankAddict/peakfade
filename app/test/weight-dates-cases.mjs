import { createHash } from 'node:crypto';
import { manual, person, textWidth } from './weight-trend-fixtures.mjs';

export const now = Date.parse('2026-11-21T12:00Z');
const spans = [
  ['one', ['2026-11-21T06:15Z']],
  ['coincident', ['2026-11-21T06:15Z','2026-11-21T06:15Z']],
  ['one local date across UTC midnight', ['2026-11-20T23:30Z','2026-11-21T18:00Z']],
  ['adjacent local dates', ['2026-11-21T22:30Z','2026-11-21T23:30Z']],
  ['spring gap', ['2026-03-29T00:30Z','2026-03-29T01:30Z']],
  ['autumn fold', ['2026-10-25T00:30Z','2026-10-25T01:30Z']],
  ['previous year', ['2025-09-29T07:00Z','2025-09-30T07:00Z']],
  ['across years', ['2025-12-31T15:00Z','2026-01-05T19:00Z']],
  ['date only', ['2026-11-21T00:00Z']],
];
export function* cases(){
  for(const [name,stamps] of spans) for(const zone of ['Europe/Copenhagen','America/New_York'])
    for(const time_format of ['12','24']) for(const viewport of [360,390,768,1440]) for(const scale of [1,1.3]){
      const layout=viewport/scale;
      const width=Math.min(600,Math.round(layout<=760?layout-40:Math.min(layout,1200)-64));
      const rows=stamps.map((stamp,i)=>manual('w'+i,stamp.slice(0,10),72+i,{occurred_at:stamp,timezone:zone}));
      if(name==='date only')Object.assign(rows[0],{date_only:1,entry_date:'2026-11-21'});
      const data=person(rows,{settings:{timezone:zone,time_format,weight_unit:'kg'}});
      const calendar=t=>new Intl.DateTimeFormat('en-GB',{timeZone:zone,day:'numeric',month:'short',
        ...(new Date(t).getUTCFullYear()===2026?{}:{year:'numeric'})}).format(new Date(t));
      const dates=name==='date only'?['21 Nov','21 Nov']:[calendar(stamps[0]),calendar(stamps.at(-1))];
      const gap=width-74-textWidth(dates[0],14)-textWidth(dates[1],14);
      const distinct=dates[0]!==dates[1],fits=gap>=textWidth(' ',14);
      yield {name,viewport,scale,width,data,dates,distinct,fits};
    }
}
// These fingerprints cover complete SVG bytes, including paths, titles, markers and inspection.
export function frozenFingerprints(weight,level){
  const weights=createHash('sha256'),levels=createHash('sha256');
  let fitting=0,graphs=0;
  for(const c of cases()){
    if(c.distinct&&c.fits){
      weights.update(weight(c.data,{now,width:c.width,crosshair:'w0'})).update('\0');
      fitting++;
    }
    if(c.name==='autumn fold'||c.name==='adjacent local dates'){
      const start=Date.parse(c.data.weights[0].occurred_at),end=start+86400000;
      const options={settings:{...c.data.settings,level_average:c.scale===1?'on':'off'},start,end,now:start+3600000,
        width:c.width,crosshair:start+1800000,substances:[{id:'s',name:'Example 4 mg',halfLife:96,tmax:24,F:.75}],
        jabs:[{substance:'s',at:start,dose:.8}],planned:[{substance:'s',at:end,dose:1.25,planned:true}]};
      levels.update(level(options)).update('\0');
      graphs++;
    }
  }
  return {fitting,weight:weights.digest('hex'),graphs,level:levels.digest('hex')};
}
