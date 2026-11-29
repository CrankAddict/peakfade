import { shell, settingsPage } from '../public/lib/render.js';
import { renderLogForm } from '../public/lib/logs-ui.js';
import { semaglutideFixture, VIAL_ID } from './dose-prefill-previews.mjs';
import { settingsLayoutFixture } from './settings-layout-fixtures.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// decimal-fields-1 (467a) review pages. Made-up data in Europe/Copenhagen (CET), seen on
// Sat 28 Nov 2026 at 14:00 on a device with a decimal comma (da-DK).
// - 01: Edit supply for a 5 mg / 2 mL semaglutide vial. Its price is 300.5; the app stores a
//   price as two-place text (300.50), so that is what the field shows.
// - 02: Edit weight for 84.9 kg, then Settings with a height of 172.5 cm and a goal of 74.5 kg.
export const DECIMAL_FIELDS_NOW=Date.parse('2026-11-28T14:00:00+01:00');
export const DECIMAL_FIELDS_PAGES=['01-supply-edit-comma-phone','02-weight-settings-comma-dark'];
const ZONE='Europe/Copenhagen',LOCALE='da-DK';
const weight=(day,kg)=>({id:`sample-weight-${day}`,occurred_at:new Date(Date.parse(`${day}T07:30:00+01:00`)).toISOString(),timezone:ZONE,kg,date_only:0,source:'manual',notes:''});
export function commaSupplyFixture() {
  const data=semaglutideFixture();
  Object.assign(data.vials.find(v=>v.id===VIAL_ID),{price:'300.50',currency:'DKK',price_order:1});
  return data;
}
export function commaSettingsFixture() {
  const data=settingsLayoutFixture('empty');
  data.settings={...data.settings,timezone:ZONE,time_format:'24',weight_unit:'kg',height_cm:172.5,goal_weight_kg:74.5};
  data.weights=[weight('2026-11-28',84.9),weight('2026-11-21',85.4),weight('2026-11-14',86)];data.raw_weights=data.weights;
  return data;
}
const caption=(theme,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · 390 px · Sat 28 Nov 2026, 14:00 · Device with a decimal comma (da-DK): ${text}</div>`;
export function decimalFieldsPages() {
  const now=DECIMAL_FIELDS_NOW,supply=commaSupplyFixture(),settings=commaSettingsFixture();
  const edit=(kind,data,item)=>renderLogForm(kind,data,{item,now,staticOpen:true,locale:LOCALE});
  const supplies=shell('<header class="page-heading"><h1>Supplies</h1></header>','vials');
  return [
    [DECIMAL_FIELDS_PAGES[0],390,'light',caption('light','Edit supply for a 5 mg / 2 mL semaglutide vial that cost 300.50 DKK')+
      `<div class="preview-scene">${supplies}<div class="static-overlay">${edit('vial',supply,supply.vials.find(v=>v.id===VIAL_ID))}</div></div>`],
    // Two places on one page: the dialog opens from Wellness, the fields below are Settings, General.
    [DECIMAL_FIELDS_PAGES[1],390,'dark',caption('dark','Edit weight for 84.9 kg, then Settings, General with a height of 172.5 cm and a goal of 74.5 kg')+
      `<div class="static-overlay">${edit('weight',settings,settings.weights[0])}</div>`+settingsPage(settings,{now,tab:'general',locale:LOCALE})],
  ];
}
export function buildDecimalFieldsPreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),decimalFieldsPages(),css,captureCss);
  for(const name of DECIMAL_FIELDS_PAGES)console.log(`Generated previews/${name}.html`);
}
