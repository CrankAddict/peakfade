import { overviewCorrectionFixture, OVERVIEW_NOW } from './compact-fixtures.mjs';
import { shell, renderHome, renderJabs } from '../public/lib/render.js';
import { renderPlan } from '../public/lib/planner-ui.js';
import { followedShell } from '../public/lib/coach-view.js';

export const OVERVIEW_ALL_NOW=OVERVIEW_NOW;
export const OVERVIEW_ALL_KINDS=['glp1','testosterone','testosterone-no-plan','tablets','mixed','first-use','doses','plan','watch-tablets','planning-tablets'];
export const OVERVIEW_ALL_VARIANTS=OVERVIEW_ALL_KINDS.flatMap(kind=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`overview-all-${kind}-${width}-${theme}`}))));

// Synthetic saved entries only. These amounts and model values are fixtures,
// never catalog defaults, product advice or validated medicine references.
export function overviewAllFixture(kind='glp1') {
  const data=overviewCorrectionFixture(),base=data.jabs[0],plan=data.plans[0];
  data.choices=[...data.choices];data.auth_mode='own';data.account_email='alex@example.test';
  if(kind==='first-use') {
    for(const key of ['jabs','plans','weights','check_ins','side_effects','vials','jab_supply_uses'])data[key]=[];
    data.settings.height_cm=null;data.settings.goal_weight_kg=null;
    return data;
  }
  const custom=(id,name,route,pk={halfLife:null,tmax:null,F:null})=>{
    const s={id,name,route,custom:true,warning:'',source:'Synthetic preview',...pk};
    data.substances.push(s);data.choices.push({id,name,route,custom:true,substance_id:id});return s;
  };
  if(kind.startsWith('testosterone')) {
    const s=custom('overview-testosterone','Testosterone cypionate','Injection',{halfLife:192,tmax:48,F:1});
    data.jabs=['2026-10-30','2026-11-06','2026-11-13'].map((date,i)=>({...base,id:`testosterone-${i}`,brand_id:null,substance_id:null,custom_id:s.id,dose:100,occurred_at:date+'T07:30:00.000Z'}));
    data.plans=kind==='testosterone-no-plan'?[]:[{...plan,id:'testosterone-plan',medication_id:s.id,substance_id:null,custom_id:s.id,dose:100,local_time:'08:30'}];
    return data;
  }
  if(['tablets','mixed','doses','plan','watch-tablets','planning-tablets'].includes(kind)) {
    if(kind!=='mixed'){data.jabs=[];data.plans=[];}
    for(const [id,name,dose,dates,time] of [
      ['enclomiphene','Enclomiphene',12.5,['08','10','13'],'08:00'],
      ['vitamin-d','Vitamin D',.025,['08','10','12'],'20:00'],
    ]) {
      const s=custom(id,name,'By mouth'),p={...plan,id:`${id}-plan`,medication_id:s.id,substance_id:null,custom_id:s.id,dose,rule:'interval',interval_days:1,start_date:'2026-11-08',local_time:time};
      data.plans.push(p);
      for(const day of dates){
        const j={...base,id:`${id}-${day}`,brand_id:null,substance_id:null,custom_id:s.id,dose,site_id:null,pain:null,vial_id:null,occurred_at:`2026-11-${day}T07:00:00.000Z`};
        data.jabs.push(j);data.occurrence_overrides.push({plan_id:p.id,original_date:`2026-11-${day}`,status:'done',logged_jab_id:j.id,scheduled_at:null});
      }
      data.occurrence_overrides.push({plan_id:p.id,original_date:'2026-11-11',status:'skipped',scheduled_at:null});
    }
    if(kind.endsWith('-tablets'))data.view_context={id:'coach:overview-person',role:kind.startsWith('planning')?'planning':'watch',shared_name:'Alex',picker_code:'A7',revision:1,version:1};
  }
  return data;
}
export function renderOverviewAllPreview({kind,width}) {
  const data=overviewAllFixture(kind),options={now:OVERVIEW_ALL_NOW,chartWidth:width<=760?width-40:1136};
  const tab=kind==='doses'?'jabs':kind==='plan'?'plan':'home';
  const content=tab==='jabs'?renderJabs(data,options):tab==='plan'?renderPlan(data,{...options,month:'2026-11'}):renderHome(data,options);
  const html=shell(content,tab);
  return data.view_context?followedShell(html,data.view_context,[]):html;
}
