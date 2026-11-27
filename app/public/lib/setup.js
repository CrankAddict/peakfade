import { zoneSelect } from './entry-time.js';
import { profilePayload } from './logs-controller.js';
import { kgToUnit, unitToKg } from './logs.js';
import { parseDecimal } from './decimal.js';
export const needsSetup=settings=>settings.setup_completed_at===null;
export function deviceDefaults() {
  const zone=new Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
  const {hourCycle}=new Intl.DateTimeFormat(undefined,{hour:'numeric'}).resolvedOptions();
  return {timezone:zone,time_format:['h11','h12'].includes(hourCycle)?'12':'24',weight_unit:'kg'};
}
export function setupProfileFields(unit='kg') {
  return `${unit==='kg'?'<label>Height (cm, optional)<input name="height_cm" type="text" inputmode="decimal" placeholder="e.g. 175"></label>':'<div class="form-grid"><label>Height (ft, optional)<input name="height_feet" type="number" min="0" max="8" step="1" placeholder="e.g. 5"></label><label>Height (in, optional)<input name="height_inches" type="text" inputmode="decimal" placeholder="e.g. 9"></label></div>'}${[['current_weight','Current weight'],['goal_weight','Goal weight']].map(([name,label])=>`<label>${label} (${unit}, optional)<input name="${name}" type="text" inputmode="decimal" placeholder="e.g. ${unit==='kg'?'84.9':'187.2'}"></label>`).join('')}`;
}
export function renderSetup(defaults=deviceDefaults(),{now=Date.now()}={}) {
  return `<header class="page-heading"><h1>Set up Peakfade</h1></header><form class="panel" data-form="setup">${zoneSelect(defaults.timezone,{at:now})}<label>Time format<select name="time_format"><option value="24"${defaults.time_format==='24'?' selected':''}>24-hour</option><option value="12"${defaults.time_format==='12'?' selected':''}>12-hour</option></select></label><label>Weight unit<select name="weight_unit"><option value="kg"${defaults.weight_unit==='kg'?' selected':''}>kg</option><option value="lb"${defaults.weight_unit==='lb'?' selected':''}>lb</option></select></label><div data-setup-profile>${setupProfileFields(defaults.weight_unit)}</div><p class="fine">Everything stays editable in Settings. Current weight is logged at the time you save.</p><p role="alert"></p><div class="button-row"><button class="primary" type="submit">Save</button><button type="submit" name="skip" value="true" formnovalidate>Skip for now</button></div></form>`;
}
export function setupPayload(fields,skip=false) {
  const base={timezone:fields.timezone,time_format:fields.time_format,weight_unit:fields.weight_unit,skip};
  if(skip)return base;
  return {...base,...profilePayload(fields,{weight_unit:fields.weight_unit,height_cm:null,goal_weight_kg:null}),current_weight_kg:fields.current_weight.trim()===''?null:unitToKg(parseDecimal(fields.current_weight),fields.weight_unit)};
}
