// Lines 2type: a bounded border cascade over rendered markup, not a browser. It evaluates width media and
// preview container conditions, selector matching (tag, class, id, attribute, the four combinators and the
// structural and logical pseudo-classes the stylesheet uses), specificity, source order and !important, and
// resolves border shorthands into per-side width, style and colour. Interaction states (:hover, :focus...) are
// taken as inactive. Elements that are hidden, closed (details, dialog) or display:none draw nothing.
export const THICK='2px solid var(--muted)',THIN='1px solid var(--border)';
const SIDES=['top','right','bottom','left'];
const STYLES=new Set(['none','hidden','solid','dashed','dotted','double','groove','ridge','inset','outset']);
const VOID=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const SKIP=new Set(['head','style','script','template','title','noscript']);

// Split at top-level separators, outside brackets and quotes.
export function splitTop(text,separator=','){
  const out=[];let depth=0,quote='',start=0;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quote){if(c==='\\')i++;else if(c===quote)quote='';continue;}
    if(c==='"'||c==="'")quote=c;else if(c==='('||c==='[')depth++;else if(c===')'||c===']')depth--;
    else if(!depth&&(separator===' '?/\s/.test(c):c===separator)){out.push(text.slice(start,i));start=i+1;}
  }
  out.push(text.slice(start));return out.map(s=>s.trim()).filter(Boolean);
}

// ---- Markup ----
export function parseHTML(html){
  const root={tag:'#root',classes:[],id:null,attrs:{},children:[],parent:null,text:false};
  let current=root;
  const tags=/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;let m,last=0;
  while((m=tags.exec(html))){
    if(/\S/.test(html.slice(last,m.index)))current.text=true;last=tags.lastIndex;
    if(m[0].startsWith('<!--'))continue;
    const [,close,raw,rest]=m,tag=raw.toLowerCase();
    if(close){let open=current;while(open&&open.tag!==tag)open=open.parent;if(open&&open.parent)current=open.parent;continue;}
    const attrs=Object.fromEntries([...rest.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].map(a=>[a[1].toLowerCase(),a[2]??a[3]??a[4]??'']));
    const el={tag,classes:(attrs.class??'').split(/\s+/).filter(Boolean),id:attrs.id??null,attrs,children:[],parent:current,text:false};
    current.children.push(el);
    if(SKIP.has(tag)){const end=html.indexOf('</'+tag,tags.lastIndex);if(end>=0){tags.lastIndex=end;last=end;}}
    if(!VOID.has(tag)&&!rest.trim().endsWith('/'))current=el;
  }
  return root;
}
export function* descendants(el){for(const child of el.children){yield child;yield* descendants(child);}}
const siblings=el=>el.parent?el.parent.children:[el];

// ---- Selectors ----
const cache=new Map();
function parseCompound(text){
  const comp={tag:null,ids:[],classes:[],attrs:[],pseudos:[],pseudoElement:false};let i=0;
  const name=/^-?[a-zA-Z_][\w-]*/;
  if(text[0]==='*')i=1;else{const t=name.exec(text);if(t){comp.tag=t[0].toLowerCase();i=t[0].length;}}
  while(i<text.length){
    const c=text[i],rest=text.slice(i+1);
    if(c==='.'||c==='#'){const t=name.exec(rest);if(!t)throw new Error('Selector outside the model: '+text);(c==='.'?comp.classes:comp.ids).push(t[0]);i+=1+t[0].length;}
    else if(c==='['){
      let j=i+1,quote='';for(;j<text.length;j++){const d=text[j];if(quote){if(d===quote)quote='';}else if(d==='"'||d==="'")quote=d;else if(d===']')break;}
      const a=/^\[\s*([\w-]+)\s*(?:([~^$*|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\s*\]$/.exec(text.slice(i,j+1));
      if(!a)throw new Error('Selector outside the model: '+text);
      comp.attrs.push([a[1].toLowerCase(),a[2]??null,a[3]??a[4]??a[5]??null]);i=j+1;
    }else if(c===':'){
      const element=text[i+1]===':',t=name.exec(text.slice(i+(element?2:1)));if(!t)throw new Error('Selector outside the model: '+text);
      i+=(element?2:1)+t[0].length;let arg=null;
      if(text[i]==='('){let depth=0,j=i;for(;j<text.length;j++){if(text[j]==='(')depth++;else if(text[j]===')'&&!--depth)break;}arg=text.slice(i+1,j);i=j+1;}
      if(element)comp.pseudoElement=true;else comp.pseudos.push({name:t[0].toLowerCase(),arg});
    }else throw new Error('Selector outside the model: '+text);
  }
  return comp;
}
// Steps left to right; each step's combinator joins it to the previous one.
function parseComplex(selector,relative=false){
  const key=(relative?'rel:':'')+selector;if(cache.has(key))return cache.get(key);
  const text=selector.trim(),steps=relative?[{comb:null,comp:{anchor:true}}]:[];let i=0,comb=relative?' ':null;
  while(i<text.length){
    let space=false;while(i<text.length&&/\s/.test(text[i])){space=true;i++;}
    if('>+~'.includes(text[i])){comb=text[i++];while(/\s/.test(text[i]??''))i++;}else if(space&&steps.length)comb=comb??' ';
    let start=i,depth=0,quote='';
    for(;i<text.length;i++){const c=text[i];if(quote){if(c===quote)quote='';continue;}if(c==='"'||c==="'"){quote=c;continue;}
      if(c==='('||c==='[')depth++;else if(c===')'||c===']')depth--;else if(!depth&&(/\s/.test(c)||'>+~'.includes(c)))break;}
    if(i>start){steps.push({comb:steps.length?(comb??' '):null,comp:parseCompound(text.slice(start,i))});comb=null;}
  }
  const parsed={steps,specificity:specificity(steps)};cache.set(key,parsed);return parsed;
}
function specificity(steps){
  const total=[0,0,0];
  const add=s=>{total[0]+=s[0];total[1]+=s[1];total[2]+=s[2];};
  for(const {comp} of steps){
    if(comp.anchor)continue;
    add([comp.ids.length,comp.classes.length+comp.attrs.length,(comp.tag?1:0)+(comp.pseudoElement?1:0)]);
    for(const p of comp.pseudos){
      if(p.name==='where')continue;
      if(['is','not','has','matches'].includes(p.name))add(splitTop(p.arg).map(s=>parseComplex(s,p.name==='has').specificity).reduce((a,b)=>greater(b,a)?b:a,[0,0,0]));
      else add([0,1,0]);
    }
  }
  return total;
}
const greater=(a,b)=>a[0]!==b[0]?a[0]>b[0]:a[1]!==b[1]?a[1]>b[1]:a[2]>b[2];
function nth(formula,index){
  const f=formula.trim().toLowerCase().replace(/\s+/g,'');
  if(f==='odd')return index%2===1;if(f==='even')return index%2===0;
  const m=/^([+-]?\d*)n([+-]\d+)?$/.exec(f);if(!m)return index===Number(f);
  const a=m[1]===''||m[1]==='+'?1:m[1]==='-'?-1:Number(m[1]),b=Number(m[2]??0);
  return a===0?index===b:(index-b)/a>=0&&(index-b)%a===0;
}
function pseudo(el,{name,arg},anchor){
  const peers=siblings(el),typed=peers.filter(s=>s.tag===el.tag);
  switch(name){
    case 'is':case 'where':case 'matches':return splitTop(arg).some(s=>matches(el,s));
    case 'not':return !splitTop(arg).some(s=>matches(el,s));
    case 'has':return splitTop(arg).some(s=>{const {steps}=parseComplex(s,true);for(const c of descendants(el.parent??el))if(c!==el&&at(c,steps,steps.length-1,el))return true;return false;});
    case 'first-child':return peers[0]===el;
    case 'last-child':return peers.at(-1)===el;
    case 'only-child':return peers.length===1;
    case 'first-of-type':return typed[0]===el;
    case 'last-of-type':return typed.at(-1)===el;
    case 'only-of-type':return typed.length===1;
    case 'nth-child':return nth(arg,peers.indexOf(el)+1);
    case 'nth-of-type':return nth(arg,typed.indexOf(el)+1);
    case 'empty':return !el.children.length&&!el.text;
    case 'root':return el.tag==='html';
    case 'disabled':return 'disabled' in el.attrs;
    case 'checked':return el.checked??'checked' in el.attrs;
    case 'hover':case 'focus':case 'focus-visible':case 'focus-within':case 'active':case 'visited':case 'target':case 'placeholder-shown':case 'autofill':case '-webkit-autofill':return false;
    default:throw new Error('Pseudo-class outside the model: :'+name);
  }
}
function attribute(el,[name,op,value]){
  if(!(name in el.attrs))return false;const v=el.attrs[name];
  return !op||(op==='='?v===value:op==='~='?v.split(/\s+/).includes(value):op==='^='?v.startsWith(value):op==='$='?v.endsWith(value):op==='*='?v.includes(value):v===value||v.startsWith(value+'-'));
}
function compound(el,comp,anchor){
  if(comp.anchor)return el===anchor;
  if(el.tag==='#root'||comp.pseudoElement)return false;
  return (!comp.tag||el.tag===comp.tag)&&comp.classes.every(c=>el.classes.includes(c))&&comp.ids.every(id=>el.id===id)&&comp.attrs.every(a=>attribute(el,a))&&comp.pseudos.every(p=>pseudo(el,p,anchor));
}
function at(el,steps,i,anchor){
  if(!el||!compound(el,steps[i].comp,anchor))return false;if(!i)return true;
  const comb=steps[i].comb,peers=siblings(el),index=peers.indexOf(el);
  if(comb==='>')return at(el.parent,steps,i-1,anchor);
  if(comb===' '){for(let p=el.parent;p;p=p.parent)if(at(p,steps,i-1,anchor))return true;return false;}
  if(comb==='+')return index>0&&at(peers[index-1],steps,i-1,anchor);
  for(let j=index-1;j>=0;j--)if(at(peers[j],steps,i-1,anchor))return true;return false;
}
export const matches=(el,selector)=>{const {steps}=parseComplex(selector);return at(el,steps,steps.length-1,null);};

// ---- Stylesheet ----
const RELEVANT=/^(?:border(?:-(?:top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?(?:-(?:width|style|color))?|display)$/;
export function cssModel(source,width){
  const rules=[],conditional=[];let order=0;
  const visit=(text,into)=>{
    text=text.replace(/\/\*[\s\S]*?\*\//g,'');let start=0;
    while(start<text.length){
      const open=text.indexOf('{',start);if(open<0)break;
      let end=open+1,depth=1;while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;else if(c==='}')depth--;}
      const head=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(head.startsWith('@')){
        if(/^@media\s*\(prefers-|^@keyframes/.test(head))continue;
        if(/^@(?:media\s*|container preview\s*)(?:\((?:min|max)-width:\s*\d+px\)\s*(?:and\s*)?)+$/.test(head)){
          const ok=[...head.matchAll(/(min|max)-width:\s*(\d+)px/g)].every(([,kind,px])=>kind==='min'?width>=+px:width<=+px);
          if(ok)visit(body,into);
        }else visit(body,conditional);
        continue;
      }
      // Other conditions (named containers) only matter here if they could set a border.
      const decls=splitTop(body,';').map(d=>{const i=d.indexOf(':');let value=d.slice(i+1).trim();const important=/!\s*important$/.test(value);if(important)value=value.replace(/\s*!\s*important$/,'');return {prop:d.slice(0,i).trim().toLowerCase(),value,important};}).filter(d=>RELEVANT.test(d.prop)&&(into===rules||d.prop!=='display'));
      if(decls.length)into.push({selectors:splitTop(head).map(s=>({text:s,...parseComplex(s)})),decls,order:order++});
    }
  };
  visit(source,rules);return {rules,conditional};
}

// Every style rule at any width or condition, with its border declarations: [{selectors,decls:[{prop,value}]}].
export function borderRules(source){
  const out=[];
  const visit=text=>{
    text=text.replace(/\/\*[\s\S]*?\*\//g,'');let start=0;
    while(start<text.length){
      const open=text.indexOf('{',start);if(open<0)break;
      let end=open+1,depth=1;while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;else if(c==='}')depth--;}
      const head=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(head.startsWith('@')){if(!head.startsWith('@keyframes'))visit(body);continue;}
      const decls=splitTop(body,';').map(d=>({prop:d.slice(0,d.indexOf(':')).trim().toLowerCase(),value:d.slice(d.indexOf(':')+1).trim()})).filter(d=>/^border/.test(d.prop)&&!/radius|collapse|spacing|image/.test(d.prop));
      if(decls.length)out.push({selectors:splitTop(head),decls});
    }
  };
  visit(source);return out;
}

// ---- Borders ----
export function side(value){
  if(value==='0'||value==='none')return {width:value==='0'?'0':'medium',style:'none',color:'currentcolor'};
  const out={width:'medium',style:'none',color:'currentcolor'},colour=[];
  for(const t of splitTop(value,' ')){if(STYLES.has(t))out.style=t;else if(/^(?:\d*\.?\d+(?:px|em|rem)?|thin|medium|thick)$/.test(t))out.width=t;else colour.push(t);}
  if(colour.length)out.color=colour.join(' ');return out;
}
const box=values=>{const v=splitTop(values,' ');return [v[0],v[1]??v[0],v[2]??v[0],v[3]??v[1]??v[0]];};
const PAIRS={block:['top','bottom'],inline:['left','right'],'block-start':['top'],'block-end':['bottom'],'inline-start':['left'],'inline-end':['right']};
// The longhands one declaration sets, as [side, part, value].
function longhands({prop,value}){
  if(prop==='display')return [['display','',value]];
  const m=/^border(?:-(top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?(?:-(width|style|color))?$/.exec(prop);
  const where=m[1],part=m[2];
  if(!where&&!part){const s=side(value);return SIDES.flatMap(d=>['width','style','color'].map(p=>[d,p,s[p]]));}
  if(!where){const v=box(value);return SIDES.map((d,i)=>[d,part,v[i]]);}
  const sides=SIDES.includes(where)?[where]:PAIRS[where];
  if(!part){const s=side(value);return sides.flatMap(d=>['width','style','color'].map(p=>[d,p,s[p]]));}
  const v=splitTop(value,' ');return sides.map((d,i)=>[d,part,v[i]??v[0]]);
}
// Importance, specificity, then source order: the first difference decides.
const beats=(a,b)=>{for(let i=0;i<a.length;i++)if(a[i]!==b[i])return a[i]>b[i];return true;};
// The winning value of every longhand on one element.
function cascade(el,model){
  const best=new Map();
  for(const rule of model.rules)for(const s of rule.selectors){
    if(!at(el,s.steps,s.steps.length-1,null))continue;
    rule.decls.forEach((d,index)=>{for(const [d1,p,v] of longhands(d)){
      const key=d1+':'+p,rank=[d.important?1:0,...s.specificity,rule.order,index],old=best.get(key);
      if(!old||beats(rank,old.rank))best.set(key,{rank,value:v,selector:s.text});
    }});
  }
  return best;
}
const shown=(w,s)=>!['none','hidden'].includes(s)&&!/^0(?:px)?$/.test(w);
// Every visible line drawn by a rendered element: [{el,side,line,selector}], where line is THICK, THIN or the
// raw "width style colour" of any other line.
export function lines(root,model){
  const out=[];
  const visit=el=>{
    for(const child of el.children){
      if(SKIP.has(child.tag)||'hidden' in child.attrs||child.tag==='dialog'&&!('open' in child.attrs))continue;
      const values=cascade(child,model),display=values.get('display:')?.value;
      if(display==='none')continue;
      for(const rule of model.conditional)for(const s of rule.selectors)if(at(child,s.steps,s.steps.length-1,null))throw new Error('A conditional rule may set a border: '+s.text);
      if(display!=='contents')for(const d of SIDES){
        const w=values.get(d+':width')?.value??'medium',s=values.get(d+':style')?.value??'none',c=values.get(d+':color')?.value??'currentcolor';
        if(!shown(w,s))continue;
        const line=`${w} ${s} ${c}`;out.push({el:child,side:d,line,selector:(values.get(d+':width')??values.get(d+':style')).selector});
      }
      if(child.tag==='details'&&!('open' in child.attrs)){for(const s of child.children)if(s.tag==='summary')visit({children:[s]});continue;}
      visit(child);
    }
  };
  visit(root);return out;
}
// Not dividers: controls, chips, swatches and accent callouts keep their own borders. A log entry is a row
// drawn as a button; its bottom line divides entries, so it counts as a divider.
const CONTROLS=new Set(['button','input','select','textarea']);
const ACCENTS=['notice','view-banner','your-logs','reminder-warning','recap-swatch','signal-chip','signal-badge'];
export const isDivider=el=>(!CONTROLS.has(el.tag)||el.classes.includes('log-entry'))&&!el.classes.some(c=>ACCENTS.includes(c));
export const signature=el=>el.tag+(el.classes.length?'.'+el.classes.join('.'):'');
