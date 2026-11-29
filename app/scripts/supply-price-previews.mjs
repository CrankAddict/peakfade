import { plannerFixture, withLogs, FIXTURE_NOW } from './fixtures.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';
import { shell, renderJabs, renderJabForm } from '../public/lib/render.js';
import { renderLogForm, renderVials } from '../public/lib/logs-ui.js';
import { nativeInput } from '../public/lib/entry-time.js';

export function supplyPriceFixture() {
  const data=withLogs(plannerFixture(true));
  const [pen,vial]=data.vials;
  Object.assign(vial,{name:'Travel vial',total_mg:10,total_ml:1,price:'250.00',currency:'DKK',price_order:1});
  Object.assign(pen,{name:'Weekly pen',price:'200.00',currency:'DKK',price_order:2});
  data.vials=[vial,pen,{id:'sample-pack',type:'Pack',name:'Tablet pack',active:1,brand_id:'rybelsus-3-7-14',tablets_per_pack:30,mg_per_tablet:3,total_mg:90}];
  return data;
}
export function buildSupplyPricePreviews(css,captureCss) {
  const data=supplyPriceFixture(),[vial]=data.vials,opts={now:FIXTURE_NOW,staticOpen:true,locale:'en-GB'};
  const stock=shell(renderVials(data,opts),'vials'),list=shell(renderJabs(data,opts),'jabs');
  // Show the existing Log dose dialog for a planned dose being recorded as taken.
  const at=FIXTURE_NOW-3600000, occurrence={id:'sample-plan:2030-03-14',plan_id:'sample-plan',original_date:nativeInput(at,data.settings.timezone).date,
    at,scheduled_at:new Date(at).toISOString(),medication_id:vial.brand_id,timezone:data.settings.timezone,dose:2.5};
  const overlay=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
  writeReviewPages(new URL('../../previews/supply-prices/',import.meta.url),[
    ['01-log-dose-vial-units-phone',390,'light',overlay(list,renderJabForm(data,{...opts,occurrence}))],
    ['02-supplies-price-phone',390,'light',stock],
    ['03-supply-edit-price-phone',390,'light',overlay(stock,renderLogForm('vial',data,{...opts,item:vial}))],
    ['04-supplies-desktop-dark',1440,'dark',stock],
    ['05-dose-rows-units-phone',390,'light',list]
  ],css,captureCss);
}
