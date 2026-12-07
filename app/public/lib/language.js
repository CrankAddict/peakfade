// Round 4 part 3: which language Peakfade speaks to a person (decision 42a; the plan's "Choosing a language").
// No catalog here: the Worker bundles this module (the saved language, the sign-in email, its own drawn pages, and the
// email and push texts by language), and the sign-in and undo pages use it before anyone is signed in.

// The languages the app ships. Spanish joins here with its catalog (i18n/labels.js CATALOGS) and its email and push
// texts (server/email.js EMAIL_TEXT, reminders.js REMINDER_WORDS).
export const LANGUAGES=Object.freeze(['en']);
// This device's remembered choice, kept like the theme (theme.js): needed before sign-in, cleared at sign-out.
export const LANGUAGE_KEY='peakfade.language';

// The shipped language a value names: its exact code, or the language part of a tag ("en-GB" is "en"); null for
// anything else (no value, an unknown or retired language, or not a language tag at all).
export function languageCode(value,languages=LANGUAGES) {
  if(typeof value!=='string'||value.length>35)return null;
  const tag=value.trim().toLowerCase().replaceAll('_','-');
  if(languages.includes(tag))return tag;
  const primary=tag.split('-')[0];
  return primary&&languages.includes(primary)?primary:null;
}
// The browser's languages from an Accept-Language header (the Worker's drawn pages), most preferred first.
export function headerLanguages(header) {
  return String(header??'').split(',').slice(0,20).map((part,index)=>{
    const [tag,...params]=part.trim().split(';'),q=params.map(p=>/^\s*q\s*=\s*([0-9.]+)\s*$/.exec(p)?.[1]).find(Boolean);
    return {tag:tag.trim(),q:q===undefined?1:Number(q),index};
  }).filter(entry=>entry.tag&&entry.tag!=='*'&&Number.isFinite(entry.q)&&entry.q>0).sort((a,b)=>b.q-a.q||a.index-b.index).map(entry=>entry.tag);
}
// The browser's languages in the app: navigator.languages, then navigator.language.
export function browserLanguages(navigator=globalThis.navigator) {
  const list=Array.isArray(navigator?.languages)?navigator.languages:[];
  return [...list,...(typeof navigator?.language==='string'?[navigator.language]:[])].filter(value=>typeof value==='string');
}
// 42a's order: the saved preference, then this device's remembered choice, then the browser's languages, then English.
// A value the app does not ship is passed over, so an unknown or unsupported one never shows.
export function chooseLanguage({saved=null,device=null,browser=[]}={},languages=LANGUAGES) {
  for(const value of [saved,device,...browser]){const lang=languageCode(value,languages);if(lang)return lang;}
  return 'en';
}
// Before sign-in (the sign-in and undo pages): this device's remembered choice, then the browser's, then English.
export function deviceLanguage({storage=null,navigator=null}={},languages=LANGUAGES) {
  return chooseLanguage({device:rememberedLanguage(storage),browser:browserLanguages(navigator)},languages);
}
export function rememberedLanguage(storage) {
  try{return storage?.getItem(LANGUAGE_KEY)??null;}catch{return null;}
}
// A language to remember on this device, or none (sign-out and deletion forget it, as they forget the theme).
export function rememberLanguage(storage,lang) {
  try{if(lang)storage?.setItem(LANGUAGE_KEY,lang);else storage?.removeItem(LANGUAGE_KEY);}catch{/* Storage may be unavailable. */}
}
// A translator over one language's flat table of page texts, for the pages the Worker draws (it reaches no catalog): t
// and th as translate.js writes them (th escapes the text but keeps its apostrophes, takes each <tag> from the code with
// its escaped text inside, and escapes the values). A key the table lacks is empty, as the catalog's would be.
const MARKS={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
export function textsTranslator(lang,locale,texts) {
  const text=key=>typeof texts[key]==='string'&&Object.hasOwn(texts,key)?texts[key]:'';
  const fill=(value,values,write)=>value.replace(/\{([a-z][A-Za-z]*)\}/g,(all,name)=>Object.hasOwn(values,name)?write(values[name]):all);
  const tagged=(html,tags)=>html.replace(/&lt;([a-z][A-Za-z]*)&gt;([\s\S]*?)&lt;\/\1&gt;/g,(all,tag,inner)=>Object.hasOwn(tags,tag)?tags[tag](inner):inner);
  const rules=new Intl.PluralRules(lang);
  return Object.freeze({lang,locale,t:(key,values={})=>fill(text(key),values,value=>String(value??'')),
    th:(key,tags={},values={})=>fill(tagged(text(key).replace(/[&<>"]/g,c=>MARKS[c]),tags),values,value=>String(value??'').replace(/[&<>"']/g,c=>MARKS[c])),
    tn(key,count,values={}){const entry=Object.hasOwn(texts,key)?texts[key]:null;if(!entry||typeof entry!=='object')return '';
      return fill(entry[Number(count)<0?'other':rules.select(Number(count))]??entry.other??'',{count,...values},value=>String(value??''));}});
}
// The translator for a page the Worker draws: the account's saved language, else the browser's (Accept-Language), where
// the Worker has that language's page texts (pages: {lang:{locale,texts}}); none (each page's own English) otherwise.
export function pageTranslator({saved=null,acceptLanguage=null}={},pages={}) {
  const lang=chooseLanguage({saved,browser:headerLanguages(acceptLanguage)},['en',...Object.keys(pages)]);
  return lang==='en'?undefined:textsTranslator(lang,pages[lang].locale,pages[lang].texts);
}
// Texts kept by language (email, push): the language's own, else English.
export const textsFor=(table,lang)=>Object.hasOwn(table,lang??'')?table[lang]:table.en;
// Fills {name} from values as a template literal would (String(value)); a name without a value keeps its brace.
export const fillText=(text,values={})=>text.replace(/\{([a-z][A-Za-z]*)\}/g,(all,name)=>Object.hasOwn(values,name)?String(values[name]):all);
