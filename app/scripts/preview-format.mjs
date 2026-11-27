// Wellness signals 1: a page without signal markup keeps its earlier inlined
// stylesheet bytes. Only the delimited signals block is omitted.
const SIGNAL_CSS=/\/\* Wellness signals: [\s\S]*?\/\* End wellness signals \*\/\n/;
export const signalCss=(css,body)=>/class="[^"]*(?:\bsignal-[a-z]|\bwellness-signals\b)/.test(body)?css:css.replace(SIGNAL_CSS,'');
// Reminders simple 1: the same for the delimited Reminders block, so pages
// without the Reminders section keep their earlier stylesheet bytes.
const REMINDER_CSS=/\/\* Reminders: [\s\S]*?\/\* End reminders \*\/\n/;
// Push devices 101a: inside it, the delimited other-devices block appears only
// on pages that show that list, so earlier Reminders pages keep their bytes too.
const DEVICE_LIST_CSS=/\/\* Push devices: [\s\S]*?\/\* End push devices \*\/\n/;
export const reminderCss=(css,body='')=>/class="panel reminders-panel"/.test(body)?(/class="reminder-others"/.test(body)?css:css.replace(DEVICE_LIST_CSS,'')):css.replace(REMINDER_CSS,'');
// Loading screen 104b: the delimited block lives only in the loading review pages.
export const LOADING_CSS=/\/\* Loading screen: [\s\S]*?\/\* End loading screen \*\/\n/;
export const withoutLoadingCss=css=>css.replace(LOADING_CSS,'');
// Static review pages have no scripts. Required tags, classes and IDs cannot
// appear later. Keep uncertain selectors and native disclosure state rules.
function pageTokens(html) {
  const tags=new Set(),classes=new Set(),ids=new Set(),attributes=new Map();let theme=null;
  for(const match of html.matchAll(/<([a-z][\w:-]*)\b([^<>]*)>/gi)){
    tags.add(match[1].toLowerCase());
    for(const attr of match[2].matchAll(/\b(class|id)="([^"]*)"/g)){
      if(attr[1]==='id')ids.add(attr[2]);else for(const name of attr[2].split(/\s+/))classes.add(name);
    }
    for(const attr of match[2].matchAll(/\s([a-zA-Z_][\w:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)){
      const name=attr[1].toLowerCase(),value=attr[2]??attr[3]??attr[4]??'';
      if(!attributes.has(name))attributes.set(name,new Set());attributes.get(name).add(value);
      if(match[1].toLowerCase()==='html'&&name==='data-theme')theme=value;
    }
  }
  return {tags,classes,ids,attributes,theme};
}
// Find punctuation outside strings/comments (and optionally parentheses).
function delimiters(text,wanted,skipParens=false) {
  const positions=[];let quote='',comment=false,parens=0;
  for(let i=0;i<text.length;i++){
    const char=text[i],next=text[i+1];
    if(comment){if(char==='*'&&next==='/'){comment=false;i++;}continue;}
    if(quote){if(char==='\\'){i++;continue;}if(char===quote)quote='';continue;}
    if(char==='/'&&next==='*'){comment=true;i++;continue;}
    if(char==='"'||char==="'"){quote=char;continue;}
    if(wanted.includes(char)&&(!skipParens||parens===0))positions.push(i);
    if(char==='('||char==='[')parens++;if(char===')'||char===']')parens--;
  }
  return positions;
}
function selectorList(header) {
  const cuts=[-1,...delimiters(header,',',true),header.length];
  return cuts.slice(1).map((end,i)=>header.slice(cuts[i]+1,end).trim());
}
function canMatch(selector,tokens,requiredTokens=false) {
  // Classes/IDs outside functions and attribute values are mandatory even in
  // descendant selectors. General :is/:not/:has arguments stay untouched.
  // Use this extra pruning only for added review families, preserving frozen
  // pages' line layout and avoiding removal diffs for their old stylesheets.
  if(requiredTokens&&!selector.includes('\\')){
    const excludedTheme=selector.match(/^:root:not\(\[data-theme="(light|dark)"\]\)/)?.[1];
    if(excludedTheme&&tokens.theme===excludedTheme)return false;
    for(const at of delimiters(selector,'.#',true)){
      const token=selector.slice(at).match(/^([.#])([a-zA-Z_][\w-]*)/);
      if(token&&!(token[1]==='.'?tokens.classes:tokens.ids).has(token[2]))return false;
    }
    for(const at of delimiters(selector,'[',true)){
      const attr=selector.slice(at).match(/^\[([\w-]+)(?:="([^"]*)")?\]/);
      if(!attr)continue;
      // Native details/dialog controls can change open without any script.
      if(attr[1].toLowerCase()==='open')continue;
      const values=tokens.attributes.get(attr[1].toLowerCase());
      if(!values||attr[1]==='data-theme'&&['light','dark'].includes(attr[2])&&!values.has(attr[2]))return false;
    }
  }
  const leading=selector.match(/^([.#]?)([a-zA-Z_][\w-]*)/);
  if(!leading)return true;
  // Escaped identifiers, namespaces and custom syntax are deliberately kept.
  if(selector[leading[0].length]==='\\'||selector[leading[0].length]==='|')return true;
  const [,kind,name]=leading;
  return kind==='.'?tokens.classes.has(name):kind==='#'?tokens.ids.has(name):tokens.tags.has(name.toLowerCase());
}
function pruneRules(css,tokens,requiredTokens) {
  const braces=delimiters(css,'{}'),out=[];let start=0;
  for(let i=0;i<braces.length;i++){
    const open=braces[i];if(css[open]!=='{')throw new Error('Unexpected CSS closing brace');
    let depth=1,j=i;
    while(depth&&++j<braces.length)depth+=css[braces[j]]==='{'?1:-1;
    if(depth)throw new Error('Unclosed CSS rule');
    const close=braces[j],header=css.slice(start,open).trim(),body=css.slice(open+1,close);
    if(/^@(?:media|container|supports)\b/.test(header)){
      const children=pruneRules(body,tokens,requiredTokens);if(children)out.push(`${header}{\n${children}\n}`);
    }else if(header.startsWith('@')||header.includes('/*')){
      // Preserve unfamiliar at-rules and commented headers without guessing.
      out.push(`${header}{${body}}`);
    }else{
      const selectors=selectorList(header).filter(selector=>canMatch(selector,tokens,requiredTokens));
      if(selectors.length)out.push(`${selectors.join(',')}{${body}}`);
    }
    start=close+1;i=j;
  }
  const tail=css.slice(start).trim();if(tail)out.push(tail);
  return out.join('\n');
}
export function formatReviewPreview(html,{requiredTokens=false}={}) {
  const style=html.match(/<style>([\s\S]*?)<\/style>/);
  if(!style)throw new Error('Expected an inline preview stylesheet');
  const tokens=pageTokens(html.slice(0,style.index)+html.slice(style.index+style[0].length));
  return html.slice(0,style.index)+`<style>\n${pruneRules(style[1],tokens,requiredTokens)}\n</style>`+html.slice(style.index+style[0].length);
}
