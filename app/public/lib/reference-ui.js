import { escapeHTML as e } from './chart.js';
import { canSearch, matchingName, searchReference } from './reference.js';
import { decimalMark, decimalText, fillAmount } from './decimal.js';

const searchHint = 'Type at least two letters of a medicine or brand name. Peakfade is not affiliated with the brands listed.';
const fallback = 'Not listed? Enter the values from your label or prescriber.';
const builtInMessage = entry => `${entry.name} is already in the medicine list. Choose it there when logging a dose.`;
const matchMessage = (query, matches) => !canSearch(query) ? '' : matches.length
  ? `${matches.length} ${matches.length === 1 ? 'match' : 'matches'} shown.` : 'No matches.';

export function referenceRows(matches, query = '') {
  return matches.map(entry => {
    const term = matchingName(entry, query);
    const alias = term && term !== entry.name ? ` (${e(term)})` : '';
    return `<li><button type="button" data-reference-id="${e(entry.id)}">${e(entry.name)}${alias} · ${e(entry.route)}${entry.builtIn ? ' · Already in Peakfade' : ''}</button></li>`;
  }).join('');
}
export function referenceSource(entry) {
  if (!entry || entry.builtIn) return '';
  const links = entry.sources.map(({name, url}) => `<li><a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(name)}</a></li>`).join('');
  const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(entry.checked));
  return `<p class="fine"><strong>Reference for ${e(entry.name)}</strong> · ${e(entry.status)} · Checked <time datetime="${e(entry.checked)}">${e(date)}</time></p><p class="fine">${e(entry.sourceText)}</p>${entry.warning ? `<p class="fine"><strong>Note:</strong> ${e(entry.warning)}</p>` : ''}<ul class="source-links">${links}</ul>`;
}
export function renderReferenceSearch({query = '', picked = null} = {}) {
  const filled = picked && !picked.builtIn;
  const matches = filled ? [] : searchReference(query);
  const message = picked?.builtIn ? builtInMessage(picked) : filled ? 'Reference values filled. You can edit them before adding the medication.' : matchMessage(query, matches);
  return `<div data-reference-search><label for="medicine-reference-query">Fill from reference list</label><input type="search" id="medicine-reference-query" autocomplete="off" value="${e(query)}" aria-describedby="medicine-reference-hint" aria-controls="medicine-reference-results">
    <p class="fine" id="medicine-reference-hint">${searchHint}</p><p class="fine" role="status" data-reference-status>${e(message)}</p>
    <ul id="medicine-reference-results" aria-label="Matching medicines"${matches.length ? '' : ' hidden'}>${referenceRows(matches, query)}</ul>
    <p class="fine">${fallback}</p></div>`;
}

// The search is outside the form. Enter there can never implicitly save a draft.
export function bindReferenceAdd(section, current, locale) {
  const search = section.querySelector('[data-reference-search]');
  const input = search.querySelector('input');
  const results = search.querySelector('ul');
  const status = search.querySelector('[role="status"]');
  const form = section.querySelector('form');
  let matches = [];
  function list(items, message) {
    matches = items;
    results.innerHTML = referenceRows(items, input.value);
    results.hidden = !items.length;
    status.textContent = message;
  }
  function refresh() {
    if (!current()) return;
    const items = searchReference(input.value);
    list(items, matchMessage(input.value, items));
  }
  function pick(entry) {
    if (!current() || !entry) return;
    if (entry.builtIn) {
      status.textContent = builtInMessage(entry);
      return;
    }
    for (const key of ['name', 'route']) form.elements.namedItem(key).value = String(entry[key]);
    for (const key of ['halfLife', 'tmax', 'F']) fillAmount(form.elements.namedItem(key), decimalText(entry[key], decimalMark(locale)));
    form.elements.namedItem('dose_unit').value = entry.dose_unit ?? 'mg';
    form.querySelector('[data-reference-source]').innerHTML = referenceSource(entry);
    list([], 'Reference values filled. You can edit them before adding the medication.');
    const name = form.elements.namedItem('name');
    name.dispatchEvent(new Event('input', { bubbles: true }));
    name.focus();
  }
  input.addEventListener('input', refresh);
  results.addEventListener('click', event => {
    const button = event.target.closest('button[data-reference-id]');
    if (button) pick(matches.find(entry => entry.id === button.dataset.referenceId));
  });
  search.addEventListener('keydown', event => {
    if (!current() || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      list([], '');
      input.focus();
    } else if (event.key === 'Enter' && event.target === input) {
      event.preventDefault();
      if (matches.length) pick(matches[0]);
      else refresh();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!matches.length) refresh();
      const buttons = [...results.querySelectorAll('button')];
      if (!buttons.length) return;
      const index = buttons.indexOf(event.target);
      const next = event.key === 'ArrowDown' ? Math.min(index + 1, buttons.length - 1)
        : index < 0 ? buttons.length - 1 : index - 1;
      (next < 0 ? input : buttons[next]).focus();
    }
  });
}
