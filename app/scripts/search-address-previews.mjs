import { withLogs, plannerFixture, FIXTURE_NOW as now } from './fixtures.mjs';
import { coachFixture } from './coach-fixtures.mjs';
import { renderJabForm, renderJabs, settingsPage, shell } from '../public/lib/render.js';
import { renderPlanEditor } from '../public/lib/planner-ui.js';
import { renderMedicationDialog } from '../public/lib/medication-ui.js';
import { followedShell, medicationDialog } from '../public/lib/coach-view.js';
import { searchReference } from '../public/lib/reference.js';
import { writeReviewPages } from './weight-source-previews.mjs';

export function buildSearchAddressPreviews(css, captureCss) {
  const data = withLogs(plannerFixture()), links = coachFixture().following;
  const person = links.find(link => link.can_plan);
  const shared = {...data, view_context:{...person, id:'coach:' + person.id, role:'planning'}};
  const doses = shell(renderJabs(data, {now}), 'jabs');
  const editor = shell(renderPlanEditor(data, {now, date:'2030-03-14'}), 'plan');
  const medicines = followedShell(settingsPage(shared, {now, tab:'medicines'}),
    shared.view_context, links);
  const dialog = {staticOpen:true};
  const layer = html => `<div class="static-overlay">${html}</div>`;
  const scene = (page, ...dialogs) => `<div class="preview-scene medicine-scene">${page}${dialogs.map(layer).join('')}</div>`;
  // Only the foreground dialog sets the capture height. Keep the real calling
  // page and any open dose dialog visible through their modal backdrops.
  const overlayCss = '.medicine-scene{position:relative;overflow:hidden}.medicine-scene>.app-shell,.preview-frame .medicine-scene>.static-overlay:not(:last-child){position:absolute;inset:0;overflow:hidden}.preview-frame .medicine-scene>.static-overlay{background:var(--overlay)}.preview-frame .medicine-scene>.static-overlay:last-child{padding:64px 0 24px}';
  const query = 'testosterone cypionate', [picked] = searchReference(query);
  const pages = [
    ['01-log-dose-add-medication-search-phone', 390, 'light', scene(doses,
      renderJabForm(data, {now, ...dialog}), renderMedicationDialog({...dialog, query:'hcg'}))],
    ['02-plan-add-medication-filled-phone', 390, 'dark', scene(editor,
      renderMedicationDialog({...dialog, query, picked}))],
    ['03-coach-add-medication-search-desktop', 1440, 'light', scene(medicines,
      medicationDialog(shared, '', dialog))],
    ['04-doses-address-desktop', 1440, 'light', '<div class="preview-caption"><code>#doses</code></div>' + doses],
  ];
  writeReviewPages(new URL('../../previews/search-addresses/', import.meta.url), pages, css, captureCss + overlayCss);
}
