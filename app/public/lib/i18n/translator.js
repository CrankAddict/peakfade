import { EN } from './en/index.js';

// The string catalog's three functions. One translator per language, and no current
// language in this module: the Worker serves many people at once, so a shared function
// takes a translator and uses English without one.
//   t(key,values)         plain text. The caller escapes it.
//   th(key,tags,values)   HTML. The catalog's text and the values are escaped here. The
//                         catalog holds only <name>...</name>; the code supplies each tag
//                         as a function of the HTML inside it, so no address is in a catalog.
//   tn(key,count,values)  plain text in the plural form for the count, which fills {count}.
// A key the language lacks shows English (test/i18n.test.mjs fails on it); nobody sees a key.
const TOKEN=/<(\/?)([a-z][A-Za-z]*)>|\{([a-z][A-Za-z]*)\}/g;
const ENTITIES={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
// Catalog text keeps its apostrophes, which are safe in text and in double-quoted attributes.
const escapeText=text=>text.replace(/[&<>"]/g,c=>ENTITIES[c]);
const escapeValue=value=>String(value??'').replace(/[&<>"']/g,c=>ENTITIES[c]);
const plain=(text,values)=>text.replace(TOKEN,(all,close,tag,name)=>name&&Object.hasOwn(values,name)?String(values[name]??''):all);
function html(text,tags,values) {
  // One level per open tag. A tag without a function keeps its text, a missing value its name.
  const levels=[{tag:'',html:''}];let at=0;
  for(const match of text.matchAll(TOKEN)){
    const [all,close,tag,name]=match,top=levels.at(-1);
    top.html+=escapeText(text.slice(at,match.index));at=match.index+all.length;
    if(name)top.html+=Object.hasOwn(values,name)?escapeValue(values[name]):all;
    else if(!close)levels.push({tag,html:''});
    else if(levels.length>1&&top.tag===tag){levels.pop();levels.at(-1).html+=Object.hasOwn(tags,tag)?tags[tag](top.html):top.html;}
  }
  levels.at(-1).html+=escapeText(text.slice(at));
  return levels.map(level=>level.html).join('');
}
// The locale writes dates and numbers (time.js dateFormat); the text language need not name it.
export function createTranslator(lang,catalog=EN,locale=lang==='en'?'en-GB':lang) {
  const rules=new Intl.PluralRules(lang),english=new Intl.PluralRules('en');
  // An entry comes with its own language's plural rules, so a fallback is whole English.
  const find=key=>Object.hasOwn(catalog,key)?[catalog[key],rules]:[EN[key],english];
  const text=key=>{const [entry]=find(key);return typeof entry==='string'?entry:'';};
  return Object.freeze({lang,locale,
    t:(key,values={})=>plain(text(key),values),
    th:(key,tags={},values={})=>html(text(key),tags,values),
    tn(key,count,values={}) {
      // "-1 pieces": a count below zero has the general form, where plural rules would say one.
      const [entry,plural]=find(key),form=Number(count)<0?'other':plural.select(Number(count));
      return entry&&typeof entry==='object'?plain(entry[form]??entry.other,{count,...values}):'';
    },
  });
}
export const english=createTranslator('en');
