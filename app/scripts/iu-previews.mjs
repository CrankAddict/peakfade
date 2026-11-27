import { plannerFixture, withLogs, FIXTURE_NOW as now } from './fixtures.mjs';
import { shell, renderHome, renderJabs, renderJabForm, settingsPage } from '../public/lib/render.js';
import { REFERENCE } from '../public/lib/reference.js';
import { renderReferenceAdd } from '../public/lib/settings-ui.js';
import { writeReviewPages } from './weight-source-previews.mjs';

export function iuFixture() {
  const data=withLogs(plannerFixture()), ref=REFERENCE.find(s=>s.id==='hcg');
  const medicine={id:'sample-hcg',name:ref.name,route:ref.route,halfLife:ref.halfLife,tmax:ref.tmax,F:ref.F,
    dose_unit:'IU',unit_locked:true,custom:true,source:'User-entered PK'};
  data.substances=[...data.substances,medicine];
  data.choices=[...data.choices,{...medicine,substance_id:medicine.id}];
  const vial={id:'sample-hcg-vial',type:'Vial',name:'Example vial',custom_id:medicine.id,total_iu:5000,total_ml:1,dose_unit:'IU',active:1,price:'100.00',currency:'DKK'};
  data.vials.unshift(vial);
  const jab={...data.jabs[0],id:'sample-iu-dose',brand_id:null,substance_id:null,custom_id:medicine.id,occurred_at:'2030-03-14T09:00:00.000Z',
    dose:250,dose_unit:'IU',vial_id:vial.id,notes:''};
  data.jabs.unshift(jab);
  const plan={...data.plans[0],id:'sample-iu-plan',medication_id:medicine.id,custom_id:medicine.id,brand_id:null,substance_id:null,
    dose:250,dose_unit:'IU',start_date:'2030-03-14',local_time:'11:00'};
  data.plans.push(plan);
  return {data,medicine,vial,plan,jab};
}
export function buildIUPreviews(css,captureCss) {
  const {data,medicine,plan}=iuFixture(), options={now,tab:'medicines'};
  const settings=settingsPage(data,options), emptySettings=settingsPage(withLogs(plannerFixture()),options);
  const picked=REFERENCE.find(s=>s.id==='hcg'), add=renderReferenceAdd({query:'hCG',picked});
  const at=now-3600000,occurrence={id:plan.id+':2030-03-14',plan_id:plan.id,original_date:'2030-03-14',at,scheduled_at:new Date(at).toISOString(),
    medication_id:medicine.id,dose:250,timezone:data.settings.timezone};
  const log=`<div class="preview-scene">${shell(renderJabs(data,{now}),'jabs')}<div class="static-overlay">${renderJabForm(data,{occurrence,now,staticOpen:true})}</div></div>`;
  const locked=settings.replace('<details><summary>'+medicine.name+' ', '<details open><summary>'+medicine.name+' ');
  if(locked===settings||!emptySettings.includes(renderReferenceAdd()))throw Error('Medicine preview disclosure missing.');
  writeReviewPages(new URL('../../previews/iu-dosing/',import.meta.url),[
    ['01-add-medicine-unit-phone',390,'light',emptySettings.replace(renderReferenceAdd(),()=>add)],
    ['02-log-dose-iu-vial-phone',390,'light',log],
    ['03-overview-iu-desktop-dark',1440,'dark',shell(renderHome(data,{now,chartWidth:1120}),'home')],
    ['04-unit-locked-phone',390,'light',locked],
  ],css,captureCss);
}
