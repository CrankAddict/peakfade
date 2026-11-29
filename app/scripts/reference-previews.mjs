import { mkdirSync, writeFileSync } from 'node:fs';
import { settingsPage } from '../public/lib/render.js';
import { REFERENCE } from '../public/lib/reference.js';
import { renderReferenceAdd } from '../public/lib/settings-ui.js';
import { SETTINGS_LAYOUT_NOW, settingsLayoutFixture } from './settings-layout-fixtures.mjs';
import { formatReviewPreview } from './preview-format.mjs';

// Keep these seven standalone review files together in ../previews/.
const frames = [
  ['01-search-typing-phone', 390, 'light', 'cyp'],
  ['02-filled-enanthate-phone', 390, 'light', 'enanthate', 'testosterone-enanthate'],
  ['03-built-in-ozempic-phone', 390, 'light', 'ozem', 'semaglutide'],
  ['04-not-listed-dark-phone', 390, 'dark', 'unlisted'],
  ['05-filled-dulaglutide-desktop', 1440, 'light', 'Trulicity', 'dulaglutide'],
  ['06-search-estradiol-phone', 390, 'light', 'estradiol'],
  ['07-filled-enclomiphene-phone', 390, 'light', 'enclomiphene', 'enclomiphene'],
];
export function buildReferencePreviews(css, captureCss) {
  const dir = new URL('../../previews/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  // A device with a decimal point, whatever the machine that builds the pages.
  const locale = 'en-GB';
  const settings = settingsPage(settingsLayoutFixture('empty'), { now: SETTINGS_LAYOUT_NOW, tab: 'medicines', locale });
  const empty = renderReferenceAdd();
  if (!settings.includes(empty)) throw Error('Owner Settings add form is missing.');
  // Inert form divs retain the live form selectors, including the maximum width.
  const styles = css.replace(/(?<![\w-])form(?=[\s.:{[>,])/g, '[data-preview-form]');
  for (const [name, width, theme, query, id] of frames) {
    const picked = id ? REFERENCE.find(entry => entry.id === id) : null;
    if (id && !picked) throw Error('Missing preview reference: ' + id);
    const scene = settings.replace(empty, () => renderReferenceAdd({ query, picked, locale }))
      .replace(/<form\b/g, '<div data-preview-form').replace(/<\/form>/g, '</div>')
      .replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g, '<span$1$2 data-preview-link>$3</span>');
    const html = `<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Medicines · Settings · Peakfade</title><style>:where([data-preview-link]){color:var(--accent);text-decoration:underline}${styles}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${width}px">${scene}</div></body></html>`;
    writeFileSync(new URL(name + '.html', dir), formatReviewPreview(html, { requiredTokens: true }));
    console.log(`Generated previews/${name}.html (${width}px, ${theme})`);
  }
}
