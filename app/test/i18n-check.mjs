// The string catalog's checks (i18n-1, i18n-2), shared by test/i18n.test.mjs, test/i18n-codes.test.mjs
// and later rounds.
// Each returns its problems as text; an empty list means the check passes.
import { EN } from '../public/lib/i18n/en/index.js';
const isPlural=entry=>entry!==null&&typeof entry==='object';
const placeholders=text=>[...new Set([...text.matchAll(/\{([a-z][A-Za-z]*)\}/g)].map(m=>m[1]))].sort();
const tags=text=>[...text.matchAll(/<(\/?[a-z][A-Za-z]*)>/g)].map(m=>m[1]);
const tagNames=text=>tags(text).filter(tag=>!tag.startsWith('/')).sort();
// Catalog text holds flat <name>...</name> pairs and {name} placeholders, and nothing else of either kind.
function textProblems(text) {
  if(typeof text!=='string'||!text.trim())return ['no text'];
  const problems=[],list=tags(text);
  for(let i=0;i<list.length;i+=2)if(list[i].startsWith('/')||list[i+1]!=='/'+list[i])problems.push('tags not in flat pairs');
  if(/[<>{}]/.test(text.replace(/<\/?[a-z][A-Za-z]*>|\{[a-z][A-Za-z]*\}/g,'')))problems.push('a loose < > { or }');
  return [...new Set(problems)];
}
// The forms a language uses for 0 to 999. Spanish, French and Italian also have "many",
// for millions: 'other' is required of every language and covers it.
export function pluralForms(lang) {
  const rules=new Intl.PluralRules(lang);
  return {needed:new Set(['other',...Array.from({length:1000},(_,n)=>rules.select(n))]),known:new Set(rules.resolvedOptions().pluralCategories)};
}
// One language against English: keys, kinds, placeholders, tags and plural forms.
export function catalogProblems(catalog,lang,base=EN) {
  const problems=[],{needed,known}=pluralForms(lang);
  for(const key of Object.keys(base))if(!Object.hasOwn(catalog,key))problems.push(`missing ${key}`);
  for(const [key,entry] of Object.entries(catalog)) {
    if(!Object.hasOwn(base,key)){problems.push(`extra ${key}`);continue;}
    const source=base[key];
    if(isPlural(entry)!==isPlural(source)){problems.push(`kind ${key}`);continue;}
    const english=isPlural(source)?source.other:source;
    for(const [form,text] of isPlural(entry)?Object.entries(entry):[['',entry]]) {
      const at=form?`${key} (${form})`:key;
      for(const problem of textProblems(text))problems.push(`${problem} ${at}`);
      if(typeof text!=='string')continue;
      // A form other than 'other' may spell its number out ("un día") instead of {count}.
      const drop=names=>names.filter(name=>!(form&&form!=='other'&&name==='count'));
      if(drop(placeholders(text)).join()!==drop(placeholders(english)).join())problems.push(`placeholders ${at}`);
      if(tagNames(text).join()!==tagNames(english).join())problems.push(`tags ${at}`);
    }
    if(isPlural(entry)) {
      for(const form of needed)if(!Object.hasOwn(entry,form))problems.push(`plural form ${form} of ${key}`);
      for(const form of Object.keys(entry))if(!known.has(form))problems.push(`unknown plural form ${form} of ${key}`);
    }
  }
  return problems;
}
// The arguments of the call whose opening parenthesis is at `open`.
function callArguments(source,open) {
  let depth=0;
  for(let i=open;i<source.length;i++){if(source[i]==='(')depth++;else if(source[i]===')'&&--depth===0)return source.slice(open+1,i);}
  return source.slice(open+1);
}
// The code against English: unknown and unused keys, keys that are not written out (which
// no check could follow), the wrong function for a text, and values or tags not supplied.
export function usageProblems(sources,catalog=EN) {
  const problems=[],used=new Set(),areas=[...new Set(Object.keys(catalog).map(key=>key.split('.')[0]))];
  const literal=new RegExp(`(['"\`])((?:${areas.join('|')})(?:\\.[A-Za-z0-9]+)+)\\1`,'g');
  for(const [file,source] of Object.entries(sources)) {
    for(const [,,key] of source.matchAll(literal)){used.add(key);if(!Object.hasOwn(catalog,key))problems.push(`unknown ${key} in ${file}`);}
    for(const match of source.matchAll(/(?<![\w$])(tn|th|t)\(\s*(?:`|['"][^'"\n]*['"]\s*\+)/g))problems.push(`computed key in ${file}: ${source.slice(match.index,match.index+40)}`);
    for(const match of source.matchAll(/(?<![\w$])(tn|th|t)(\()\s*(['"])([\w.]+)\3/g)) {
      const [,call,,,key]=match,entry=catalog[key];
      if(!Object.hasOwn(catalog,key))continue;
      if(isPlural(entry)!==(call==='tn')){problems.push(`${call} for ${key} in ${file}`);continue;}
      const text=isPlural(entry)?entry.other:entry,args=callArguments(source,match.index+call.length).slice(match[0].length-call.length-1);
      for(const name of placeholders(text))if(!(call==='tn'&&name==='count')&&!new RegExp(`[{,]\\s*${name}\\s*[:,}]`).test(args))problems.push(`no value ${name} for ${key} in ${file}`);
      if(tagNames(text).length&&(call!=='th'||/^\s*(?:,\s*\{\s*\}|$)/.test(args)))problems.push(`no tags for ${key} in ${file}`);
    }
  }
  for(const key of Object.keys(catalog))if(!used.has(key))problems.push(`unused ${key}`);
  return problems;
}
// The pseudo-language: every English letter becomes a letter outside A-Z and each text
// grows by about 35%. Placeholders and tags stay, so an ASCII word on a page is English.
const LETTERS=Object.fromEntries([...'abcdefghijklmnopqrstuvwxyz'].map((c,i)=>[c,[...'áƀćđéƒǧĥíĵķĺḿńóṕʠŕśťúṽŵẋýž'][i]]));
const accent=c=>LETTERS[c]??(LETTERS[c.toLowerCase()]?.toUpperCase()??c);
export const pseudoText=text=>text.split(/(<\/?[a-z][A-Za-z]*>|\{[a-z][A-Za-z]*\})/).map((part,i)=>i%2?part:[...part].map(accent).join('')).join('')+'ō'.repeat(Math.ceil(text.length*.35));
export const pseudoCatalog=(catalog=EN)=>Object.fromEntries(Object.entries(catalog).map(([key,entry])=>[key,isPlural(entry)?Object.fromEntries(Object.entries(entry).map(([form,text])=>[form,pseudoText(text)])):pseudoText(entry)]));
// The places in the code that act on a text instead of a code (i18n-2): an error's or a server's
// sentence, the text of an element, a word inside markup. An allowed place is named with the line's
// own start, so it cannot grow unseen.
const ACTS=[
  ['an error text is compared',/\w(?:\?\.|\.)message\s*(?:===|!==)/],
  ['an error text is compared',/(?:===|!==)\s*\w+(?:\?\.|\.)message\b/],
  ['an error text is searched',/\.(?:test|exec)\(\s*\w+(?:\?\.|\.)message\b|\w(?:\?\.|\.)message(?:\?\.|\.)(?:includes|startsWith|endsWith|match|search|indexOf)\(/],
  // i18n-4-2 (3b): a table keyed by an error's sentence, as the time field's once was.
  ['an error text is looked up',/[\w)\]]\[[^\][]*\w(?:\?\.|\.)message\s*\]|\.(?:get|has)\(\s*[\w?.]*\w(?:\?\.|\.)message\s*\)/],
  ['an element\'s text is compared',/\b(?:textContent|innerText|nodeValue)\s*(?:===|!==)/],
  ['an element\'s text is searched',/\.(?:test|exec)\(\s*[\w.?]+\.(?:textContent|innerText|nodeValue)\)|\b(?:textContent|innerText|nodeValue)(?:\?\.|\.)(?:includes|startsWith|endsWith|match|search|indexOf)\(/],
  ['words in markup are replaced',/\.replace(?:All)?\(\s*(['"`])(?:(?!\1).)*>[A-Z][a-z]+(?:(?!\1).)*\1/],
  ['words in markup are replaced',/\.replace(?:All)?\(\s*(['"])[A-Z][a-z]+[^'"<=]*\1/],
  ['words in a text are replaced',/\.replace(?:All)?\(\/(?:[^/\\]|\\.)*\b[A-Z][a-z]{3,}\b(?:[^/\\]|\\.)*\/[a-z]*\s*,/],
  ['a word list is compared with a text',/\[\s*'[A-Z][a-z]+(?: [a-z]+)*'(?:\s*,\s*'[A-Z][a-z]+(?: [a-z]+)*')*\s*\]\.includes\((?:body|text|label|title|heading)\)/],
];
export function textLogic(sources,allowed=[]) {
  const problems=[];
  for(const [file,source] of Object.entries(sources))for(const line of source.split('\n')) {
    if(/^\s*\/\//.test(line)||allowed.some(([name,start])=>name===file&&line.trim().startsWith(start)))continue;
    for(const [what,pattern] of ACTS)if(pattern.test(line))problems.push(`${what} in ${file}: ${pattern.exec(line)[0].slice(0,60)}`);
  }
  return [...new Set(problems)];
}
// The English words a reader or a screen reader still meets on a page: text and the text
// attributes, without `data` (what people typed, medicine facts, stored words, units, addresses).
const ATTRIBUTES=/\s(?:aria-label|aria-description|placeholder|title|alt)="([^"]*)"/g;
export function leftoverEnglish(html,data=[]) {
  const texts=[...[...html.matchAll(ATTRIBUTES)].map(m=>m[1]),...html.replace(/<select name="timezone">[\s\S]*?<\/select>/g,'').replace(/<[^>]*>/g,'\n').split('\n')];
  const words=[],known=[...data].sort((a,b)=>b.length-a.length);
  for(let text of texts) {
    text=text.replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
    // Whole words only, so an allowed "IU" or "tea" never hides part of an English word.
    for(const item of known)if(text.includes(item))text=text.replace(new RegExp(`(?<![A-Za-z])${item.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?![A-Za-z])`,'g'),' ');
    words.push(...(text.match(/[A-Za-z]{2,}/g)??[]));
  }
  return words;
}
