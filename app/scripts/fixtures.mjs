import { SUBSTANCES, MEDICATIONS, DEFAULT_SITES } from '../public/lib/catalog.js';
import { DAY } from '../public/lib/engine.js';
import { defaultEffects } from '../public/lib/logs.js';
import { released } from '../server/combination.js';
export const FIXTURE_NOW = Date.parse('2030-03-14T11:00:00Z');
// dose-catalog-1 (Glemway/CagriSema step 11): the catalog as the Worker sends it while the combination switch is off,
// without CagriSema, Glemway and cagrilintide. One shared list, as MEDICATIONS was before they joined it: a fixture
// that adds a medicine to its choices (coach-fixtures.mjs) still adds it here. dose-enable-1: released() follows the switch,
// which is on from the enable step, so these lists now hold every entry and the review pages show them; off, as before.
export const RELEASED_SUBSTANCES = SUBSTANCES.filter(s=>released(s.id));
export const RELEASED_MEDICATIONS = MEDICATIONS.filter(m=>released(m.id));
// Entirely synthetic; no screenshot values or identities are copied.
export function fixture(switchDrugs = false) {
  const sites = DEFAULT_SITES.map((name,i)=>({id:`site-${i+1}`,name,position:i,active:1}));
  const jabs = [24,17,10,3].map((days,i)=>({id:`sample-${i}`,user_id:'synthetic-review',
    occurred_at:new Date(FIXTURE_NOW-days*DAY).toISOString(),substance_id:'semaglutide',brand_id:'ozempic',custom_id:null,
    dose:0.8,site_id:sites[i].id,pain:'Mild',notes:''}));
  if(switchDrugs){jabs.at(-1).substance_id='tirzepatide';jabs.at(-1).brand_id='mounjaro';jabs.at(-1).dose=2.5;}
  return {settings:{timezone:'Europe/Copenhagen',time_format:'24'},sites,jabs:jabs.reverse(),
    substances:RELEASED_SUBSTANCES.map(s=>({...s,defaults:{halfLife:s.halfLife,tmax:s.tmax,F:s.F}})),choices:RELEASED_MEDICATIONS};
}
export function plannerFixture(switchDrugs = false) {
  const data=fixture(switchDrugs);
  data.plans=[{id:'synthetic-plan',active:1,medication_id:switchDrugs?'mounjaro':'ozempic',substance_id:switchDrugs?'tirzepatide':'semaglutide',
    rule:'interval',interval_days:7,local_time:'17:00',timezone:'Europe/Copenhagen',start_date:'2030-03-08',end_date:null,max_count:null,
    dose:switchDrugs?2.5:.8,weekdays:[],dates:[],steps:[],fold:'earlier',valid_from_at:null,valid_until_at:null}];
  data.occurrence_overrides=[];data.phase_text_overrides=[];
  return data;
}
export function withLogs(data) {
  data.settings.weight_unit='kg';
  data.settings.height_cm=180;data.settings.goal_weight_kg=80;
  data.effect_types=defaultEffects();
  data.weights=[35,28,21,14,7,1].map((days,i)=>({id:`weight-${i}`,occurred_at:new Date(FIXTURE_NOW-days*DAY).toISOString(),kg:86.4-i*.3,date_only:0,source:'manual',notes:i===5?'Morning entry':''})).reverse();
  data.side_effects=data.jabs.map((j,i)=>({id:`effect-entry-${i}`,occurred_at:new Date(Date.parse(j.occurred_at)+3*DAY).toISOString(),effect_id:'effect-1',type:'Nausea',severity:i%3+1,notes:''})).filter(s=>Date.parse(s.occurred_at)<=FIXTURE_NOW).sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));
  data.feelings=data.jabs.map(j=>({local_date:new Date(Date.parse(j.occurred_at)+DAY).toISOString().slice(0,10),feeling:'Poor',timezone:data.settings.timezone,updated_at:new Date(FIXTURE_NOW).toISOString()})).filter(f=>f.local_date<'2030-03-14');
  data.feelings.unshift({local_date:'2030-03-14',feeling:'OK',timezone:data.settings.timezone,updated_at:new Date(FIXTURE_NOW).toISOString()});
  data.check_ins=data.feelings.map(row=>({...row,id:`legacy:${row.local_date}`,occurred_at:null,time_not_set:1,first_saved_at:null,created_at:row.updated_at,quick:0,hunger:null,cravings:null,readiness:null}));
  data.vials=[{id:'synthetic-pen',type:'Pen',name:'Current pen',brand_id:'ozempic',total_mg:6.4,total_ml:1.2,active:1,first_used_override:null},
    {id:'synthetic-vial',type:'Vial',name:'Second medication',brand_id:'mounjaro',total_mg:18,total_ml:3,active:1,first_used_override:null},
    {id:'synthetic-empty',type:'Pen',name:'Previous pen',brand_id:'ozempic',total_mg:6.4,total_ml:1.2,active:0,first_used_override:'2030-01-15'}];
  data.jabs=data.jabs.map(j=>({...j,vial_id:j.brand_id==='ozempic'?'synthetic-pen':'synthetic-vial'}));
  return data;
}
export function logsFixture(switching=false) {
  const data=plannerFixture(switching),base=data.jabs[0];
  data.jabs=(switching?[-59,-52,-45,-38,-31,-29,-22,-15,-8,-1]:[-31,-24,-17,-10,-3]).map((days,i)=>({...base,id:`cycle-jab-${i}`,occurred_at:new Date(FIXTURE_NOW+days*DAY).toISOString(),substance_id:switching&&i>=5?'tirzepatide':'semaglutide',brand_id:switching&&i>=5?'mounjaro':'ozempic',dose:switching&&i>=5?2.4:.8})).reverse();
  withLogs(data);
  data.side_effects.push({id:'effect-extra',occurred_at:new Date(FIXTURE_NOW-9*DAY).toISOString(),effect_id:'effect-10',type:'Tiredness',severity:2,notes:'Logged in the evening.'});
  data.side_effects.sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));
  return data;
}
export function calendarLogsFixture() {
  const data=withLogs(plannerFixture());
  data.jabs.unshift({...data.jabs[0],id:'round2-jab',occurred_at:'2030-03-14T10:00:00.000Z'});
  data.weights.unshift({...data.weights[0],id:'round2-weight',occurred_at:'2030-03-14T10:50:00.000Z'});
  data.weights.push({...data.weights[0],id:'round4-date-only',date_only:1,entry_date:'2030-03-14',entry_timezone:'Europe/Copenhagen',timezone:'Europe/Copenhagen',occurred_at:'2030-03-13T23:00:00.000Z',notes:''});
  data.side_effects.unshift({...data.side_effects[0],id:'round2-effect',occurred_at:'2030-03-14T10:30:00.000Z',severity:1});
  data.vials[1].first_used_override='2030-03-14';
  data.plans=[{...data.plans[0],rule:'single',start_date:'2030-03-10',dates:['2030-03-10','2030-03-15']}];
  return data;
}
export function appetiteFixture() {
  const data=calendarLogsFixture();
  data.daily_appetite=[
    ['2030-03-14','some','strong'],['2030-03-13',null,'some'],
    ['2030-03-10','strong','strong'],['2030-03-07','none','some'],
    ['2030-03-03','strong',null],['2030-02-24',null,'strong'],
  ].map(([local_date,hunger,cravings])=>({local_date,hunger,cravings,timezone:data.settings.timezone,updated_at:new Date(FIXTURE_NOW).toISOString()}));
  for(const rating of data.daily_appetite){
    const old=data.check_ins.find(row=>row.local_date===rating.local_date);
    if(old)Object.assign(old,{hunger:rating.hunger,cravings:rating.cravings});
    else data.check_ins.push({...rating,id:`legacy:${rating.local_date}`,occurred_at:null,time_not_set:1,first_saved_at:null,created_at:rating.updated_at,quick:0,feeling:null,readiness:null});
  }
  data.check_ins.push(...[
    ['early','2030-03-14T08:00:00.000Z','Poor','strong','strong','low',0],
    ['current','2030-03-14T10:58:00.000Z','Good','some','strong','high',1],
    ['cycle-best','2030-03-10T08:00:00.000Z','Good','none','none','high',0],
    ['cycle-worst','2030-03-10T18:00:00.000Z','Poor','strong','strong','low',0],
  ].map(([id,occurred_at,feeling,hunger,cravings,readiness,quick])=>({id,occurred_at,local_date:occurred_at.slice(0,10),timezone:data.settings.timezone,feeling,hunger,cravings,readiness,quick,time_not_set:0,first_saved_at:occurred_at,created_at:occurred_at,updated_at:occurred_at})));
  return data;
}
export function phaseDaysFixture() {
  const data=withLogs(plannerFixture()),last=Date.parse(data.jabs[0].occurred_at);
  data.plans=[{...data.plans[0],start_date:'2030-03-18',local_time:'12:00'}];
  data.side_effects=data.jabs.slice(1).flatMap((jab,i)=>[
    {id:`phase-nausea-${i}`,effect_id:'effect-1',type:'Nausea',severity:1,occurred_at:new Date(Date.parse(jab.occurred_at)+DAY).toISOString()},
    {id:`phase-constipation-${i}`,effect_id:'effect-4',type:'Constipation',severity:2,occurred_at:new Date(Date.parse(jab.occurred_at)+5*DAY).toISOString()},
  ]);
  return {data,times:[last+DAY,last+5*DAY]};
}
export function weightPreviewFixture() {
  const data=withLogs(plannerFixture()),weight=data.weights.at(-1),date=weight.occurred_at.slice(0,10);
  Object.assign(weight,{date_only:1,entry_date:date,entry_timezone:data.settings.timezone,timezone:data.settings.timezone,occurred_at:new Date(Date.parse(date+'T00:00:00Z')-3600000).toISOString()});
  return data;
}
export function oralFixture() {
  const data=withLogs(plannerFixture());
  const custom={id:'custom-oral-preview',name:'My daily medicine',route:'By mouth',custom:true,halfLife:null,tmax:null,F:null,source:'Usage only, no level estimate',warning:''};
  data.substances.push(custom);data.choices=[...data.choices,{id:custom.id,name:custom.name,substance_id:custom.id,route:custom.route,custom:true}];
  data.jabs.unshift({id:'oral-preview',occurred_at:'2030-03-14T09:00:00.000Z',timezone:'Europe/Copenhagen',brand_id:'rybelsus',substance_id:'semaglutide-oral',custom_id:null,dose:6,site_id:null,pain:null,notes:'Synthetic oral entry',vial_id:'preview-pack'});
  data.jabs.push({...data.jabs[0],id:'usage-preview',occurred_at:'2030-03-14T08:00:00.000Z',brand_id:null,substance_id:null,custom_id:custom.id,dose:9,notes:'Synthetic usage-only entry',vial_id:null});
  data.plans.push({...data.plans[0],id:'oral-plan',medication_id:'rybelsus',substance_id:'semaglutide-oral',start_date:'2030-03-15',interval_days:1,dose:6});
  data.plans.push({...data.plans[0],id:'usage-plan',medication_id:custom.id,substance_id:null,custom_id:custom.id,start_date:'2030-03-15',interval_days:1,dose:9});
  data.vials.unshift({id:'preview-pack',name:'Current pack',type:'Pack',brand_id:'rybelsus',custom_id:null,total_mg:180,total_ml:null,tablets_per_pack:30,mg_per_tablet:6,active:1,first_used_override:null});
  return data;
}
export function otherSuppliesFixture() {
  const data=withLogs(plannerFixture());
  data.vials.push(...[
    ['needles','Pen needles',100,1],['swabs','Swabs',100,1],['old-needles','Earlier needles',1,0],
  ].map(([id,name,pieces,active])=>({id,name,pieces,active,type:'Other',brand_id:null,custom_id:null,total_mg:null,total_ml:null,tablets_per_pack:null,mg_per_tablet:null,first_used_override:null})));
  data.jab_supply_uses=[{jab_id:data.jabs[0].id,supply_id:'needles'},{jab_id:data.jabs[0].id,supply_id:'swabs'},{jab_id:data.jabs.at(-1).id,supply_id:'old-needles'}];
  return data;
}
export function dueFixture(kind='pill') {
  const data=oralFixture(),base={...data.plans.find(p=>p.id==='oral-plan'),start_date:'2030-03-14',local_time:'08:00',max_count:1};
  data.plans=[base];data.occurrence_overrides=[];
  if(kind==='jab')data.plans=[{...base,id:'due-injection',medication_id:'mounjaro',substance_id:'tirzepatide',dose:2.5}];
  if(kind==='group')data.plans=[{...base,start_date:'2030-03-10',max_count:5},{...base,id:'due-injection',medication_id:'mounjaro',substance_id:'tirzepatide',local_time:'09:00',dose:2.5}];
  return data;
}
export function dueMatchedFixture() {
  const data=appetiteFixture();
  data.plans=[{...data.plans[0],id:'matched-plan',medication_id:'tirzepatide',substance_id:'tirzepatide',rule:'interval',dates:[],start_date:'2030-03-14',local_time:'11:00',interval_days:7,dose:1}];
  data.jabs=[{...data.jabs[0],id:'matched-jab',brand_id:'tirzepatide',substance_id:'tirzepatide',occurred_at:'2030-03-14T09:50:00.000Z',dose:.6,timezone:'Europe/Copenhagen',site_id:'site-6',vial_id:null}];
  data.occurrence_overrides=[];
  data.weights=[{...data.weights[0],kg:73.1,occurred_at:'2030-03-01T08:00:00.000Z',date_only:0},{...data.weights.at(-1),id:'latest-weight',kg:72.1,occurred_at:'2030-03-14T08:00:00.000Z',date_only:0}];
  return data;
}
