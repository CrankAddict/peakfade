import { zoneSelect } from './entry-time.js';
import { profilePayload } from './logs-controller.js';
import { kgToUnit, unitToKg } from './logs.js';
import { parseDecimal } from './decimal.js';
import { numberFormat } from './time.js';
import { english } from './i18n/translator.js';
import { unitAttribute } from './i18n/labels.js';
// i18n-3-9: first-run setup says its words through the catalog (shell.setup.*, and the Settings fields' own
// labels), in the translator passed as i18n; without one they are English. A label that does not show its unit
// in brackets names it in data-unit, as the app's other amount labels do.
// A placeholder's example number, written in the translator's locale.
const exampleNumber=(number,{th,locale})=>th('shell.setup.example',{},{number:numberFormat(undefined,locale).format(number)});
export const needsSetup=settings=>settings.setup_completed_at===null;
export function deviceDefaults() {
  const zone=new Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
  const {hourCycle}=new Intl.DateTimeFormat(undefined,{hour:'numeric'}).resolvedOptions();
  return {timezone:zone,time_format:['h11','h12'].includes(hourCycle)?'12':'24',weight_unit:'kg'};
}
export function setupProfileFields(unit='kg',{t,th,locale}=english) {
  const example=number=>exampleNumber(number,{th,locale});
  const field=(key,unitCode,input,values={})=>{const text=t(key,values);return `<label${text.includes(`(${unitCode}`)?'':unitAttribute(unitCode,text)}>${th(key,{},values)}${input}</label>`;};
  return `${unit==='kg'?field('shell.setup.heightCm','cm',`<input name="height_cm" type="text" inputmode="decimal" placeholder="${example(175)}">`):`<div class="form-grid"><label>${th('shell.setup.heightFt')}<input name="height_feet" type="number" min="0" max="8" step="1" placeholder="${example(5)}"></label>${field('shell.setup.heightIn','in',`<input name="height_inches" type="text" inputmode="decimal" placeholder="${example(9)}">`)}</div>`}${[['current_weight','shell.setup.currentWeight'],['goal_weight','shell.setup.goalWeight']].map(([name,key])=>field(key,unit,`<input name="${name}" type="text" inputmode="decimal" placeholder="${example(unit==='kg'?84.9:187.2)}">`,{unit})).join('')}`;
}
export function renderSetup(defaults=deviceDefaults(),{now=Date.now(),i18n=english}={}) {
  const {th}=i18n;
  return `<header class="page-heading"><h1>${th('shell.setup.title')}</h1></header><form class="panel" data-form="setup">${zoneSelect(defaults.timezone,{at:now,label:th('settings.display.timeZone')})}<label>${th('settings.display.timeFormat')}<select name="time_format"><option value="24"${defaults.time_format==='24'?' selected':''}>${th('shell.setup.time24')}</option><option value="12"${defaults.time_format==='12'?' selected':''}>${th('shell.setup.time12')}</option></select></label><label>${th('settings.display.weightUnit')}<select name="weight_unit"><option value="kg"${defaults.weight_unit==='kg'?' selected':''}>kg</option><option value="lb"${defaults.weight_unit==='lb'?' selected':''}>lb</option></select></label><div data-setup-profile>${setupProfileFields(defaults.weight_unit,i18n)}</div><p class="fine">${th('shell.setup.note')}</p><p role="alert"></p><div class="button-row"><button class="primary" type="submit">${th('common.save')}</button><button type="submit" name="skip" value="true" formnovalidate>${th('shell.setup.skip')}</button></div></form>`;
}
export function setupPayload(fields,skip=false) {
  const base={timezone:fields.timezone,time_format:fields.time_format,weight_unit:fields.weight_unit,skip};
  if(skip)return base;
  return {...base,...profilePayload(fields,{weight_unit:fields.weight_unit,height_cm:null,goal_weight_kg:null}),current_weight_kg:fields.current_weight.trim()===''?null:unitToKg(parseDecimal(fields.current_weight),fields.weight_unit)};
}
