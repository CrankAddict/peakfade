import { doseUnit, hasLevel, orderedMedications } from '../public/lib/catalog.js';
import { withLinkedHistory } from '../public/lib/planner.js';
import { components } from './combination.js';

// Pure read models shared by owner queries and the guarded coach snapshot. The caller's catalog query
// decides which combination rows are visible (combination.js catalogFilter); a combination product's
// choice carries its ordered components, and every other choice keeps exactly its fields.
export function medicationModel(defaults,overrides,custom,brands) {
  const convert = p => ({ halfLife: p.half_life, tmax: p.tmax, F: p.bioavailability });
  const substances = defaults.map(d => ({ id: d.id, name: d.name, route: d.route, dose_unit:'mg', ...convert(overrides.find(o => o.substance_id === d.id) ?? d),
    defaults: convert(d), overridden: overrides.some(o => o.substance_id === d.id), source: d.source, url: d.source_url, warning: d.warning }));
  for (const c of custom) substances.push({ id: c.id, name: c.name, route: c.route, ...convert(c), custom: true, dose_unit:doseUnit(c), unit_locked:!!c.unit_locked,
    source: hasLevel(convert(c))?'User-entered PK':'Usage only, no level estimate',
    warning: hasLevel(convert(c))?`Custom model parameters; not independently verified.${c.route==='By mouth'?" A pill's level estimate is less certain, because how much is absorbed varies from dose to dose.":''}`:'' });
  return { substances, choices: orderedMedications([...brands.map(b => ({ id: b.id, name: b.name, substance_id: b.substance_id, route: b.route, dose_unit:'mg', ...components(b.id) })),
    ...custom.map(c => ({ id: c.id, name: c.name, substance_id: c.id, route: c.route, dose_unit:doseUnit(c), custom: true }))]) };
}
export function planModel(plans,weekdays,dates,steps,occurrence_overrides,phase_text_overrides,details) {
  return { plans: withLinkedHistory(plans.map(p => ({ ...p, medication_id: p.brand_id ?? p.custom_id ?? p.substance_id,
    jab_site_id:details.find(d=>d.plan_id===p.id)?.site_id??null,jab_notes:details.find(d=>d.plan_id===p.id)?.notes??'',
    weekdays: weekdays.filter(w => w.plan_id === p.id).map(w => w.weekday),
    dates: dates.filter(d => d.plan_id === p.id).map(d => d.local_date), steps: steps.filter(s => s.plan_id === p.id).map(s => ({ from_date: s.from_date, dose: s.dose })) })),occurrence_overrides), occurrence_overrides, phase_text_overrides };
}
