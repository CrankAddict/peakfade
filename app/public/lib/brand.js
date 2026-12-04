export const BRAND = Object.freeze({
  name: 'Peakfade',
  logo: '<svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true"><rect width="36" height="36" rx="11" fill="var(--accent)"/><path d="M7 25C12 25 10 10 17 10S21 25 30 25" fill="none" stroke="var(--on-accent)" stroke-width="2.5" stroke-linecap="round"/></svg>',
});
// Two pages have a shorter title than their heading. The caller names the page; the heading's
// words are never compared.
// i18n-3-9: the titles' words (shell.title.*) come from the caller's translator (i18n). The Worker bundles this
// module (BRAND, on its sign-in, consent and undo pages) and reaches no catalog, so without a translator they are
// this English copy, which test/i18n.test.mjs holds equal to the catalog. The brand name stays as it is.
export const BRAND_TEXT = Object.freeze({'shell.title.login':'Sign in','shell.title.page':'{title} · {brand}','shell.title.setup':'Set up'});
const PAGE_TITLES = Object.freeze({ setup: 'shell.title.setup', login: 'shell.title.login' });
const englishTitle = (key, values = {}) => BRAND_TEXT[key].replace(/\{([a-z][A-Za-z]*)\}/g, (all, name) => Object.hasOwn(values, name) ? String(values[name]) : all);
export function pageTitle(heading, page = '', i18n) {
  const say=i18n?i18n.t:englishTitle;
  const title=Object.hasOwn(PAGE_TITLES,page)?say(PAGE_TITLES[page]):heading;
  return title && title!==BRAND.name ? say('shell.title.page',{title,brand:BRAND.name}) : BRAND.name;
}
