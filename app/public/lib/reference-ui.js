import { escapeHTML as e } from './chart.js';
import { canSearch, matchingName, searchReference } from './reference.js';
import { decimalMark, decimalText, fillAmount } from './decimal.js';
import { english } from './i18n/translator.js';
import { routeLabel, statusLabel } from './i18n/labels.js';
import { dateFormat } from './time.js';

const builtInMessage = (entry, {t}) => t('medicines.reference.builtIn', {name: entry.name});
const matchMessage = (query, matches, {t, tn}) => !canSearch(query) ? '' : matches.length
  ? tn('medicines.reference.matches', matches.length) : t('medicines.reference.none');

export function referenceRows(matches, query = '', i18n = english) {
  const {th} = i18n;
  return matches.map(entry => {
    const term = matchingName(entry, query);
    const alias = term && term !== entry.name ? ` (${e(term)})` : '';
    return `<li><button type="button" data-reference-id="${e(entry.id)}">${e(entry.name)}${alias} · ${e(routeLabel(entry.route, i18n))}${entry.builtIn ? ` · ${th('medicines.reference.inList')}` : ''}</button></li>`;
  }).join('');
}
export function referenceSource(entry, i18n = english) {
  const {th} = i18n;
  if (!entry || entry.builtIn) return '';
  const links = entry.sources.map(({name, url}) => `<li><a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(name)}</a></li>`).join('');
  const date = dateFormat({ dateStyle: 'medium', timeZone: 'UTC' }, i18n.locale).format(new Date(entry.checked));
  const tags = { b: text => `<strong>${text}</strong>`, time: text => `<time datetime="${e(entry.checked)}">${text}</time>` };
  return `<p class="fine">${th('medicines.reference.checked', tags, {name: entry.name, status: statusLabel(entry.status, i18n), date})}</p><p class="fine">${e(entry.sourceText)}</p>${entry.warning ? `<p class="fine"><strong>${th('medicines.reference.note')}</strong> ${e(entry.warning)}</p>` : ''}<ul class="source-links">${links}</ul>`;
}
export function renderReferenceSearch({query = '', picked = null, i18n = english} = {}) {
  const {t, th} = i18n, filled = picked && !picked.builtIn;
  const matches = filled ? [] : searchReference(query);
  const message = picked?.builtIn ? builtInMessage(picked, i18n) : filled ? t('medicines.reference.filled') : matchMessage(query, matches, i18n);
  return `<div data-reference-search><label for="medicine-reference-query">${th('medicines.reference.fill')}</label><input type="search" id="medicine-reference-query" autocomplete="off" value="${e(query)}" aria-describedby="medicine-reference-hint" aria-controls="medicine-reference-results">
    <p class="fine" id="medicine-reference-hint">${th('medicines.reference.hint')}</p><p class="fine" role="status" data-reference-status>${e(message)}</p>
    <ul id="medicine-reference-results" aria-label="${th('medicines.reference.results')}"${matches.length ? '' : ' hidden'}>${referenceRows(matches, query, i18n)}</ul>
    <p class="fine">${th('medicines.reference.notListed')}</p></div>`;
}

// The search is outside the form. Enter there can never implicitly save a draft.
export function bindReferenceAdd(section, current, locale, i18n = english) {
  const search = section.querySelector('[data-reference-search]');
  const input = search.querySelector('input');
  const results = search.querySelector('ul');
  const status = search.querySelector('[role="status"]');
  const form = section.querySelector('form');
  let matches = [];
  function list(items, message) {
    matches = items;
    results.innerHTML = referenceRows(items, input.value, i18n);
    results.hidden = !items.length;
    status.textContent = message;
  }
  function refresh() {
    if (!current()) return;
    const items = searchReference(input.value);
    list(items, matchMessage(input.value, items, i18n));
  }
  function pick(entry) {
    if (!current() || !entry) return;
    if (entry.builtIn) {
      status.textContent = builtInMessage(entry, i18n);
      return;
    }
    for (const key of ['name', 'route']) form.elements.namedItem(key).value = String(entry[key]);
    for (const key of ['halfLife', 'tmax', 'F']) fillAmount(form.elements.namedItem(key), decimalText(entry[key], decimalMark(locale)));
    form.elements.namedItem('dose_unit').value = entry.dose_unit ?? 'mg';
    form.querySelector('[data-reference-source]').innerHTML = referenceSource(entry, i18n);
    list([], i18n.t('medicines.reference.filled'));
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
