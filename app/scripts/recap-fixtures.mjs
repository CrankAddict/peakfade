import { appetiteFixture } from './fixtures.mjs';
import { addDays } from '../public/lib/planner.js';

export const RECAP_NOW=Date.parse('2026-11-14T20:00:00Z');
export function recapFixture(kind='heavy') {
  const data=appetiteFixture();
  data.settings={...data.settings,timezone:'Europe/Copenhagen',weight_unit:'kg'};
  data.check_ins=[];data.side_effects=[];data.weights=[];data.jabs=[];data.plans=[];data.occurrence_overrides=[];
  data.effect_types.push({id:'own-dry',name:'Dry mouth',active:0,builtin:0});
  data.choices=[{id:'weekly-a',substance_id:'semaglutide',name:'Weekly medicine',route:'Injection'},
    {id:'weekly-b',substance_id:'tirzepatide',name:'Second weekly medicine',route:'Injection'},
    {id:'daily-pill',substance_id:'pill',name:'Daily pill',route:'By mouth'}];
  data.substances.push({id:'pill',name:'Daily pill',route:'By mouth',custom:true});
  const jab=(day,medicine,i)=>({id:`jab-${medicine.id}-${i}`,occurred_at:`${day}T08:00:00Z`,substance_id:medicine.substance_id,brand_id:medicine.id,dose:1,timezone:'Europe/Copenhagen',notes:'Synthetic saved entry',site_id:data.sites[0]?.id});
  for(let i=0;i<14;i++){
    const day=addDays('2026-11-01',i);
    data.check_ins.push({id:`check-${i}`,occurred_at:`${day}T07:00:00Z`,local_date:day,timezone:'Europe/Copenhagen',time_not_set:0,feeling:['Good','OK','Poor'][i%3],hunger:['none','some','strong'][i%3],cravings:i%2?'none':'some',readiness:i%3?'high':'low',first_saved_at:`${day}T07:00:00Z`});
    for(let n=0;n<2;n++)data.side_effects.push({id:`effect-${i}-${n}`,occurred_at:`${day}T${n?'18':'09'}:00:00Z`,effect_id:n?'own-dry':'effect-1',type:n?'Dry mouth':'Nausea',severity:1+i%3,timezone:'Europe/Copenhagen',notes:i===12?'An exact note for review.':''});
    data.jabs.push(jab(day,data.choices[2],i));
    if([1,8].includes(i))data.jabs.push(jab(day,data.choices[0],i));
    if([3,10].includes(i))data.jabs.push(jab(day,data.choices[1],i));
  }
  data.check_ins.push({...data.check_ins.at(-1),id:'conflicting-answer',occurred_at:'2026-11-14T18:00:00Z',hunger:'strong',feeling:null,cravings:null,readiness:null});
  data.weights=[{id:'w1',occurred_at:'2026-11-02T07:00:00Z',kg:72.1,timezone:'Europe/Copenhagen'},
    {id:'w2',occurred_at:'2026-11-13T07:00:00Z',kg:71.4,timezone:'Europe/Copenhagen'}];
  if(kind==='empty'){data.check_ins=[];data.side_effects=[];data.weights=[];}
  if(kind==='sparse'){
    data.check_ins=[{...data.check_ins[8],feeling:null,hunger:'none',cravings:null,readiness:null},
      {...data.check_ins[12],feeling:'Good',hunger:'some',cravings:null,readiness:null}];
    data.side_effects=data.side_effects.slice(-1);data.weights=[];
  }
  data.jabs.sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));
  return data;
}
export const previewName=name=>{
  const slash=name.lastIndexOf('/')+1;
  return name.slice(0,slash)+name.slice(slash).replaceAll('all-logs','all-entries').replace('logs-scroll','logbook-scroll')
  .replace(/^(coach-read-(?:watch|planning))-effects-/,'$1-recap-')
  .replace(/^(coach-read-(?:watch|planning))-logs-/,'$1-jabs-')
  .replace(/^side-effects-/,'jabs-effects-').replace(/^compact-effects-/,'compact-jabs-effects-')
  .replace(/^entries-r8-effects-/,'entries-r8-jabs-effects-').replace(/^coach-write-owner-effects-/,'coach-write-owner-jabs-effects-');
};
export const retiredPreview=name=>name.startsWith('appetite-cycle-')||name==='side-effects-days-phone';

