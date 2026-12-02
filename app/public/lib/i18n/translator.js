import { EN } from './en/index.js';
import { translate } from './translate.js';

// The string catalog's three functions (t, th, tn; see translate.js). One translator per language,
// and no current language in this module: the Worker serves many people at once, so a shared
// function takes a translator and uses English without one.
// A key the language lacks shows English (test/i18n.test.mjs fails on it); nobody sees a key.
export function createTranslator(lang,catalog=EN,locale=lang==='en'?'en-GB':lang) {
  return translate(lang,catalog,locale,EN);
}
export const english=createTranslator('en');
