export const BRAND = Object.freeze({
  name: 'Peakfade',
  logo: '<svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true"><rect width="36" height="36" rx="11" fill="var(--accent)"/><path d="M7 25C12 25 10 10 17 10S21 25 30 25" fill="none" stroke="var(--on-accent)" stroke-width="2.5" stroke-linecap="round"/></svg>',
});
// Two pages have a shorter title than their heading. The caller names the page; the heading's
// words are never compared.
const PAGE_TITLES = Object.freeze({ setup: 'Set up', login: 'Sign in' });
export function pageTitle(heading, page = '') {
  const title=Object.hasOwn(PAGE_TITLES,page)?PAGE_TITLES[page]:heading;
  return title && title!==BRAND.name ? `${title} · ${BRAND.name}` : BRAND.name;
}
