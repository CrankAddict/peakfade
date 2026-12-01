// A small DOM for running the app's real forms in Node: markup parsing, selectors (lines-model.mjs),
// input and default values, focus, events with capture and bubbling, dialogs and FormData with its
// formdata event. It models no layout, no styles and no native form validation.
import { matches as matchesOne, splitTop } from './lines-model.mjs';

const VOID=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const ENTITIES={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
const decode=text=>text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi,(all,dec,hex,name)=>dec?String.fromCodePoint(Number(dec)):hex?String.fromCodePoint(parseInt(hex,16)):ENTITIES[name]??all);
const encode=text=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const kebab=name=>name.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());

export class MiniEvent {
  constructor(type,{bubbles=false,cancelable=true,...rest}={}){Object.assign(this,{type,bubbles,cancelable,defaultPrevented:false,target:null,currentTarget:null,isTrusted:false,stopped:false,stoppedNow:false},rest);}
  preventDefault(){if(this.cancelable)this.defaultPrevented=true;}
  stopPropagation(){this.stopped=true;}
  stopImmediatePropagation(){this.stopped=this.stoppedNow=true;}
}
class Target {
  listeners=[];
  addEventListener(type,fn,options){this.listeners.push({type,fn,capture:options===true||options?.capture===true,once:options?.once===true});}
  removeEventListener(type,fn){this.listeners=this.listeners.filter(l=>l.type!==type||l.fn!==fn);}
  dispatchEvent(source){
    const event=source instanceof MiniEvent?source:new MiniEvent(source.type,{bubbles:source.bubbles,cancelable:source.cancelable});
    event.target=this;const path=[];for(let node=this;node;node=node.parentNode??(node.isRoot?node.document:null))path.push(node);
    const run=(node,capture)=>{event.currentTarget=node;for(const l of [...node.listeners])if(l.type===event.type&&l.capture===capture&&!event.stoppedNow){if(l.once)node.removeEventListener(l.type,l.fn);l.fn.call(node,event);}};
    for(const node of [...path].reverse()){if(event.stopped)break;run(node,true);}
    for(const node of path){if(event.stopped||node!==this&&!event.bubbles)break;run(node,false);}
    event.currentTarget=null;return !event.defaultPrevented;
  }
}
class Text {
  constructor(data){this.nodeValue=data;this.parentNode=null;}
  get textContent(){return this.nodeValue;}
}
export class Element extends Target {
  constructor(document,tag){super();Object.assign(this,{document,ownerDocument:document,tag,attrs:{},childNodes:[],parentNode:null,dirtyValue:null,dirtyChecked:null,style:{},scrollTop:0,clientWidth:360,offsetWidth:360});
    this.dataset=new Proxy({},{get:(_,name)=>typeof name==='string'?this.attrs['data-'+kebab(name)]:undefined,set:(_,name,value)=>{this.attrs['data-'+kebab(name)]=String(value);return true;},deleteProperty:(_,name)=>{delete this.attrs['data-'+kebab(name)];return true;},has:(_,name)=>'data-'+kebab(name) in this.attrs,ownKeys:()=>Object.keys(this.attrs).filter(k=>k.startsWith('data-')),getOwnPropertyDescriptor:()=>({enumerable:true,configurable:true})});
    this.classList={add:c=>this.setClasses([...new Set([...this.classes,c])]),remove:c=>this.setClasses(this.classes.filter(x=>x!==c)),contains:c=>this.classes.includes(c),toggle:(c,on=!this.classes.includes(c))=>{this.classList[on?'add':'remove'](c);return on;}};
  }
  [Symbol.for('nodejs.util.inspect.custom')](){return this.outerHTML;}
  setClasses(list){this.attrs.class=list.join(' ');}
  get tagName(){return this.tag.toUpperCase();} get nodeName(){return this.tagName;} get localName(){return this.tag;}
  get parent(){return this.parentNode instanceof Element?this.parentNode:null;} get parentElement(){return this.parent;}
  get classes(){return (this.attrs.class??'').split(/\s+/).filter(Boolean);} get className(){return this.attrs.class??'';}
  get id(){return this.attrs.id??'';} set id(value){this.attrs.id=value;}
  get text(){return this.childNodes.some(n=>n instanceof Text&&/\S/.test(n.nodeValue));}
  get children(){return this.childNodes.filter(n=>n instanceof Element);}
  get firstChild(){return this.childNodes[0]??null;} get firstElementChild(){return this.children[0]??null;} get lastElementChild(){return this.children.at(-1)??null;}
  get nextElementSibling(){const all=this.parent?.children??[];return all[all.indexOf(this)+1]??null;}
  get isConnected(){for(let n=this;n;n=n.parentNode)if(n.isRoot)return true;return false;}
  contains(node){for(let n=node;n;n=n.parentNode)if(n===this)return true;return false;}
  getAttribute(name){return this.attrs[name]??null;} hasAttribute(name){return name in this.attrs;}
  setAttribute(name,value){this.attrs[name]=String(value);} removeAttribute(name){delete this.attrs[name];}
  toggleAttribute(name,on=!this.hasAttribute(name)){if(on)this.attrs[name]='';else delete this.attrs[name];}
  matches(selector){return splitTop(selector).some(one=>matchesOne(this,one));}
  closest(selector){for(let n=this;n instanceof Element;n=n.parentNode)if(n.matches(selector))return n;return null;}
  *all(){for(const child of this.children){yield child;yield* child.all();}}
  querySelectorAll(selector){return [...this.all()].filter(n=>n.matches(selector.replace(/^:scope > /,'')));}
  querySelector(selector){for(const n of this.all())if(n.matches(selector.replace(/^:scope > /,'')))return n;return null;}
  get textContent(){return this.childNodes.map(n=>n.textContent).join('');}
  set textContent(value){this.replaceChildren(value==null||value===''?[]:[new Text(String(value))]);}
  replaceChildren(nodes=[]){for(const n of this.childNodes)n.parentNode=null;this.childNodes=nodes;for(const n of nodes)n.parentNode=this;}
  get innerHTML(){return this.childNodes.map(n=>n instanceof Text?encode(n.nodeValue):n.outerHTML).join('');}
  set innerHTML(html){this.replaceChildren(parse(this.document,html));}
  get outerHTML(){return `<${this.tag}${Object.entries(this.attrs).map(([k,v])=>v===''?` ${k}`:` ${k}="${encode(v).replace(/"/g,'&quot;')}"`).join('')}>`+(VOID.has(this.tag)?'':`${this.innerHTML}</${this.tag}>`);}
  set outerHTML(html){const nodes=parse(this.document,html);this.place(nodes,0);this.remove();}
  place(nodes,after){const list=this.parentNode.childNodes,at=list.indexOf(this)+after;list.splice(at,0,...nodes);for(const n of nodes)n.parentNode=this.parentNode;}
  insertAdjacentHTML(where,html){
    const nodes=parse(this.document,html);
    if(where==='beforebegin')this.place(nodes,0);else if(where==='afterend')this.place(nodes,1);
    else{this.childNodes.splice(where==='afterbegin'?0:this.childNodes.length,0,...nodes);for(const n of nodes)n.parentNode=this;}
  }
  append(...nodes){for(const n of nodes){this.childNodes.push(n);n.parentNode=this;}}
  prepend(...nodes){this.childNodes.unshift(...nodes);for(const n of nodes)n.parentNode=this;}
  after(...nodes){this.place(nodes,1);}
  insertBefore(node,before){const at=this.childNodes.indexOf(before);this.childNodes.splice(at<0?this.childNodes.length:at,0,node);node.parentNode=this;}
  remove(){if(!this.parentNode)return;const list=this.parentNode.childNodes;list.splice(list.indexOf(this),1);this.parentNode=null;if(this.contains(this.document.activeElement))this.document.activeElement=this.document.body;}
  get hidden(){return 'hidden' in this.attrs;} set hidden(on){this.toggleAttribute('hidden',!!on);}
  get disabled(){return 'disabled' in this.attrs;} set disabled(on){this.toggleAttribute('disabled',!!on);}
  get required(){return 'required' in this.attrs;} set required(on){this.toggleAttribute('required',!!on);}
  get open(){return 'open' in this.attrs;} set open(on){this.toggleAttribute('open',!!on);}
  get name(){return this.attrs.name??'';} set name(value){this.attrs.name=value;}
  get type(){return this.attrs.type??(this.tag==='button'?'submit':this.tag==='input'?'text':this.tag);} set type(value){this.attrs.type=value;}
  get formNoValidate(){return 'formnovalidate' in this.attrs;}
  get form(){return this.closest('form');}
  get defaultValue(){return this.tag==='textarea'?this.textContent:this.attrs.value??'';} set defaultValue(value){if(this.tag==='textarea')this.textContent=value;else this.attrs.value=String(value);}
  get value(){
    if(this.tag==='select'){const chosen=this.options.find(o=>o.isChosen)??this.options.find(o=>'selected' in o.attrs)??this.options[0];return chosen?.value??'';}
    if(this.tag==='option')return this.attrs.value??this.textContent;
    return this.dirtyValue??this.defaultValue;
  }
  set value(value){
    if(this.tag==='select'){for(const o of this.options)o.isChosen=o.value===String(value);return;}
    if(this.tag==='input'&&this.type==='number'&&!/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value)))value='';
    if(['input','textarea'].includes(this.tag))this.dirtyValue=String(value??'');else this.attrs.value=String(value);
  }
  get checked(){return this.dirtyChecked??'checked' in this.attrs;} set checked(on){this.dirtyChecked=!!on;}
  get selected(){return this.closest('select')?.value===this.value;}
  get options(){return [...this.all()].filter(n=>n.tag==='option');}
  add(option,before){if(before)this.insertBefore(option,before);else this.append(option);}
  get elements(){
    const list=[...this.all()].filter(n=>['input','select','textarea','button'].includes(n.tag));
    return new Proxy(list,{get:(target,name)=>name==='namedItem'?key=>target.find(n=>n.name===key)??null:name in target?target[name]:target.find(n=>n.name===name)});
  }
  get validity(){return {badInput:false};} setCustomValidity(){} checkValidity(){return true;}
  focus(){
    const document=this.document,last=document.activeElement;if(last===this||!this.isConnected||this.disabled)return;
    document.activeElement=this;
    if(last&&last!==document.body){last.dispatchEvent(new MiniEvent('blur'));last.dispatchEvent(new MiniEvent('focusout',{bubbles:true,relatedTarget:this}));}
    this.dispatchEvent(new MiniEvent('focus'));this.dispatchEvent(new MiniEvent('focusin',{bubbles:true}));
  }
  blur(){if(this.document.activeElement!==this)return;this.document.activeElement=this.document.body;this.dispatchEvent(new MiniEvent('blur'));this.dispatchEvent(new MiniEvent('focusout',{bubbles:true,relatedTarget:null}));}
  click(){
    if(this.disabled)return;
    const event=new MiniEvent('click',{bubbles:true});this.dispatchEvent(event);
    if(!event.defaultPrevented&&this.tag==='button'&&this.type==='submit')this.form?.requestSubmit(this);
  }
  requestSubmit(submitter=null){this.dispatchEvent(new MiniEvent('submit',{bubbles:true,submitter}));}
  showModal(){this.open=true;} close(){if(!this.open)return;this.open=false;this.dispatchEvent(new MiniEvent('close'));}
  scrollIntoView(){} scrollTo(){} getBoundingClientRect(){return {top:0,left:0,width:360,height:20,bottom:20,right:360};} setPointerCapture(){} releasePointerCapture(){} animate(){}
}
export function parse(document,html){
  const host=new Element(document,'#host');let current=host,last=0,m;
  const tags=/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g,text=end=>{if(end>last)current.append(new Text(decode(html.slice(last,end))));};
  while((m=tags.exec(html))){
    text(m.index);last=tags.lastIndex;if(m[0].startsWith('<!--'))continue;
    const [,close,raw,rest]=m,tag=raw.toLowerCase();
    if(close){let open=current;while(open&&open.tag!==tag)open=open.parent;if(open?.parent)current=open.parent;continue;}
    const el=new Element(document,tag);
    for(const a of rest.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))el.attrs[a[1]]=decode(a[2]??a[3]??a[4]??'');
    current.append(el);if(!VOID.has(tag)&&!rest.trim().endsWith('/'))current=el;
  }
  text(html.length);const nodes=host.childNodes;for(const n of nodes)n.parentNode=null;return nodes;
}
export class MiniDocument extends Target {
  constructor(body=''){
    super();this.title='';this.visibilityState='visible';this.documentElement=new Element(this,'html');this.documentElement.isRoot=true;
    this.body=new Element(this,'body');this.documentElement.append(this.body);this.body.innerHTML=body;this.activeElement=this.body;
  }
  querySelector(selector){return this.documentElement.querySelector(selector);}
  querySelectorAll(selector){return this.documentElement.querySelectorAll(selector);}
  getElementById(id){return this.querySelector('#'+id);}
  createElement(tag){return new Element(this,tag);}
  contains(node){return this.documentElement.contains(node);}
}
// The successful controls of a form, and the formdata event that lets the page change them.
export class MiniFormData {
  list=[];
  constructor(form){
    if(!form)return;
    for(const el of form.elements){
      if(!el.name||el.disabled||el.tag==='button'||['checkbox','radio'].includes(el.type)&&!el.checked)continue;
      this.append(el.name,el.type==='checkbox'&&!el.hasAttribute('value')?'on':el.value);
    }
    form.dispatchEvent(new MiniEvent('formdata',{bubbles:true,cancelable:false,formData:this}));
  }
  append(name,value){this.list.push([name,String(value)]);}
  delete(name){this.list=this.list.filter(([key])=>key!==name);}
  set(name,value){this.delete(name);this.append(name,value);}
  get(name){return this.list.find(([key])=>key===name)?.[1]??null;}
  getAll(name){return this.list.filter(([key])=>key===name).map(([,value])=>value);}
  has(name){return this.list.some(([key])=>key===name);}
  entries(){return this.list[Symbol.iterator]();}
  [Symbol.iterator](){return this.list[Symbol.iterator]();}
}
// What a person does in a field: one input event per typed character, or one for a paste.
export function type(input,text,{append=false}={}){
  input.focus();if(!append)input.value='';
  for(const char of text){input.value+=char;input.dispatchEvent(new MiniEvent('input',{bubbles:true,inputType:'insertText'}));}
}
export function paste(input,text){input.focus();input.value=text;input.dispatchEvent(new MiniEvent('input',{bubbles:true,inputType:'insertFromPaste'}));}
export function choose(select,value){select.focus();select.value=value;select.dispatchEvent(new MiniEvent('input',{bubbles:true}));select.dispatchEvent(new MiniEvent('change',{bubbles:true}));}
