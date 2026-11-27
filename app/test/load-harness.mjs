// Bounded VM harness for the load sequence of a public/app.js. The fake API
// holds every request until the test answers it, one round trip ("wave") at a
// time. The string DOM finds sections by id, so a section fill and a full
// redraw can be told apart. It models no browser layout, focus or events
// beyond what the assertions name.
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appetiteFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
export const A='coach:11111111-1111-4111-8111-111111111111';
export const meta=(extra={})=>({id:A,shared_name:'Alex',coach_rename:null,picker_code:'K4P8',role:'watch',link_version:1,subject_revision:0,checked_at:FIXTURE_NOW,...extra});
export const settle=async(rounds=12)=>{for(let i=0;i<rounds;i++)await new Promise(resolve=>setImmediate(resolve));};
// End of the element whose start tag begins at `start` (its matching end tag).
function elementEnd(html,start){
  const name=/^<([a-z][a-z0-9]*)/i.exec(html.slice(start))?.[1];if(!name)return start;
  const tag=new RegExp(`<(/?)${name}\\b[^>]*>`,'gi');tag.lastIndex=start;let depth=0;
  for(let match;(match=tag.exec(html));){depth+=match[1]?-1:1;if(!depth)return match.index+match[0].length;}
  return html.length;
}
function stringRoot(){
  // One element object per key until its markup is replaced, like a DOM node.
  const root={_html:'',_elements:{},log:[],patches:0,listeners:{},hidden:false,layout:{},anchors:{},
    get innerHTML(){return this._html;},set innerHTML(html){this._html=html;this._elements={};this.log.push(html);},
    _replace(start,end,html){
      for(const [key,el] of Object.entries(this._elements)){const at=el._find();if(at>=start&&at<Math.max(end,start+1))delete this._elements[key];}
      this._html=this._html.slice(0,start)+html+this._html.slice(end);this.log.push(this._html);this.patches++;
    },
    _element(key,find){return this._elements[key]??=element(this,key,find);},
    addEventListener(type,listener){(this.listeners[type]??=[]).push(listener);},
    dispatch(type,event={}){for(const listener of this.listeners[type]??[])listener({target:{closest:()=>null},...event});},
    querySelectorAll:()=>[],
    insertAdjacentHTML(where,html){if(where==='afterbegin')this._replace(0,0,html);},
    querySelector(selector){
      const html=()=>this._html;
      if(/^#[\w-]+$/.test(selector))return this._html.includes(` id="${selector.slice(1)}"`)?this._element(selector,()=>{const at=html().indexOf(` id="${selector.slice(1)}"`);return at<0?-1:html().lastIndexOf('<',at);}):null;
      if(selector==='.mode-bar')return this._html.includes('<section class="mode-bar')?this._element(selector,()=>html().indexOf('<section class="mode-bar')):null;
      if(selector==='.boot')return this._html.includes('<div class="boot"')?this._element(selector,()=>html().indexOf('<div class="boot"')):null;
      if(selector==='.app-shell')return this._html.includes('<div class="app-shell"')?this._element(selector,()=>html().indexOf('<div class="app-shell"')):null;
      if(selector==='h1'){const text=(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(this._html)?.[1]??'').replace(/<[^>]+>/g,'');return {textContent:text,focus(){},scrollIntoView(){},tabIndex:0};}
      if(selector==='[data-mode-open]')return this._html.includes('data-mode-open')?{dataset:{},setAttribute(){},focus(){},closest:()=>null,getBoundingClientRect:()=>({})}:null;
      return null;
    }};
  return root;
}
function element(root,key,find){
  return {key,_find:find,
    get isConnected(){return find()>=0;},
    get outerHTML(){const start=find();return start<0?'':root._html.slice(start,elementEnd(root._html,start));},
    set outerHTML(html){const start=find();if(start>=0)root._replace(start,elementEnd(root._html,start),html);},
    remove(){this.outerHTML='';},
    insertAdjacentHTML(where,html){const start=find();if(start<0||where!=='afterbegin')return;const open=root._html.indexOf('>',start)+1;root._replace(open,open,html);},
    contains(node){return !!node&&node.within===key;},
    getBoundingClientRect(){return {top:root.layout[key]??0};},
    get nextElementSibling(){return root.anchors[key]??null;},firstElementChild:null,
    querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},focus(){},scrollIntoView(){}};
}
// Answers a request path in a context ('self' or a coach id). An object becomes
// a 200 JSON response; {status,body} another status; an Error a network failure.
export function respond(path,context,{following=[],pages=false,coach={},self={}}={}){
  const followed=context!=='self',paging=pages?{metric_version:'mv1',metric_weights_cursor:'w1',wellness_cursor:'v1'}:{};
  if(path==='bootstrap'){
    const data=appetiteFixture();Object.assign(data,{api_enabled:true,auth_mode:'own',account_email:'alex@example.test',...paging});
    if(followed)data.view_context=meta(coach.bootstrap);else if(typeof self==='function')self(data);else Object.assign(data,self);
    return data;
  }
  const view=followed?{view_context:meta(coach.history)}:{};
  if(path==='measurements?cursor=w1')return {metric_version:'mv1',daily_metric_values:[],metric_weights_cursor:null,...(followed?{view_context:meta(coach.bootstrap)}:{})};
  if(path==='measurements?wellness_cursor=v1')return {metric_version:'mv1',wellness_values:[],wellness_cursor:null,...(followed?{view_context:meta(coach.bootstrap)}:{})};
  if(path==='access-grants')return {keys:[],people:[],access_changes:[],usage:{available:false}};
  if(path==='coaches')return {invites:[],links:[],last_shared_name:''};
  if(path==='coach-inbox')return {invitations:[]};
  if(path==='following')return {following};
  if(path==='reminders')return {preferences:{},plans:[],devices:[],email_capped:false};
  if(path==='account-email')return {email:'alex@example.test',backup_email:null,pending:[],backup_login:false,cooldown_until:0};
  if(path.startsWith('coach-changes'))return {events:[],next_cursor:null,...view};
  if(path==='coach-context')return {view_context:followed?meta():{id:'self',checked_at:FIXTURE_NOW}};
  return {};
}
// Runs app.js (the file at appUrl, with its own sibling modules) until it has
// issued its first requests. Nothing is answered until the test calls wave().
// `initial` is #app's markup before app.js runs; `startedAt` is how long the page
// has existed by then (performance.now()).
export async function bootApp(appUrl,{hash='#home',answer=respond,options={},initial='',startedAt=0}={}){
  const source=readFileSync(appUrl,'utf8'),bindings={};
  for(const match of source.matchAll(/^import\s+(.+?)\s+from\s+'([^']+)';$/gm)){
    const module=await import(new URL(match[2],appUrl)),clause=match[1].trim();
    if(clause.startsWith('* as '))bindings[clause.slice(5).trim()]=module;
    else for(const part of clause.replace(/^\{|\}$/g,'').split(',')){const [name,alias=name]=part.trim().split(/\s+as\s+/);if(name)bindings[alias.trim()]=module[name.trim()];}
  }
  const pending=[],issued=[],timers=new Map(),scrolls=[],windows={};let waves=0,timerId=0,clock=startedAt;
  const root=stringRoot();root._html=initial;const body={within:null},message={textContent:'',hidden:true},connection={innerHTML:'',hidden:true};
  const dialogRoot={innerHTML:'',hidden:false,open:null,addEventListener(){},querySelector(s){return /dialog/.test(s)&&this.open?this.open:null;},querySelectorAll(s){return /dialog\[open\]/.test(s)&&this.open?[this.open]:[];},contains(node){return node===this.open;}};
  const nodes={'#app':root,'#dialog-root':dialogRoot,'#message':message,'#connection-state':connection};
  const visibilityListeners=[];
  const document={title:'',visibilityState:'visible',body,activeElement:body,documentElement:{dataset:{theme:'light'}},
    querySelector:s=>nodes[s]??null,querySelectorAll:()=>[],addEventListener(type,fn,options){
      if(type==='visibilitychange')visibilityListeners.push({fn,capture:options===true||options?.capture===true});
    },removeEventListener(){},createElement:()=>({innerHTML:'',dataset:{},addEventListener(){},querySelector:()=>null,remove(){}})};
  const location={hash,assign(value){this.assigned=value;},replace(value){this.assigned=value;},reload(){this.reloaded=true;}};
  const history={replaceState(state,title,value){location.hash=value.includes('#')?'#'+value.split('#')[1]:'';}};
  const context=createContext({...bindings,document,location,history,navigator:{onLine:true},
    window:{PeakfadeTheme:{apply(){}},addEventListener(type,listener){windows[type]=listener;},removeEventListener(){},matchMedia:()=>({matches:false}),scrollBy(x,y){scrolls.push([x,y]);}},
    Date:class extends Date{static now(){return FIXTURE_NOW;}},performance:{now:()=>clock},
    setTimeout(fn,delay=0){timers.set(++timerId,{fn,at:clock+delay});return timerId;},clearTimeout(id){timers.delete(id);},
    setInterval(fn,delay){timers.set(++timerId,{fn,at:clock+delay,repeat:true});return timerId;},clearInterval(id){timers.delete(id);},
    BroadcastChannel:class{postMessage(){}close(){}},
    fetch(url,init){
      const path=url.replace(/^\/api\//,''),entry={path,context:init.headers['X-Peakfade-Context']??'self',method:init.method,body:init.body,wave:waves};
      issued.push(entry);return new Promise((resolve,reject)=>pending.push({...entry,resolve,reject}));
    }});
  context.coachContext={...bindings.coachContext,createViewContext:options=>bindings.coachContext.createViewContext({timer:context.setTimeout,cancel:context.clearTimeout,...options})};
  context.remindersUI={...bindings.remindersUI,readPushDevice:state=>bindings.remindersUI.readPushDevice(state,context),clearLocalPush:()=>bindings.remindersUI.clearLocalPush(context)};
  runInContext(source.replace(/^import .*;\n/gm,''),context);
  // Count full redraws; a section fill does not call draw().
  runInContext('var __draws=0;const __draw=draw;draw=function(){__draws++;return __draw.apply(this,arguments);};',context);
  const run=code=>runInContext(code,context);
  const h={root,dialogRoot,document,location,message,windows,scrolls,issued,pending,run,
    visible(show){document.visibilityState=show?'visible':'hidden';
      for(const {fn} of [...visibilityListeners].sort((a,b)=>Number(b.capture)-Number(a.capture)))fn({type:'visibilitychange'});},
    get waves(){return waves;},draws:()=>run('__draws'),
    pendingPaths:()=>pending.map(entry=>entry.path),
    // Answer the requests waiting now (or those matching `which`) as one round trip.
    async wave(which=()=>true,override=answer){
      const due=pending.filter(which);waves++;
      for(const entry of due){
        pending.splice(pending.indexOf(entry),1);
        const result=await override(entry.path,entry.context,options,entry);
        if(result instanceof Error)entry.reject(result);
        else if(result?.status)entry.resolve(Response.json(result.body??{},{status:result.status}));
        else entry.resolve(Response.json(result));
      }
      await settle();return due;
    },
    async tick(ms=0){clock+=ms;for(const [id,timer] of [...timers])if(timer.at<=clock&&timers.has(id)){timers.delete(id);timer.fn();}await settle();},
    shown:()=>root.innerHTML.includes('class="main-body"'),
    section:id=>{const at=root.innerHTML.indexOf(` id="${id}"`);if(at<0)return '';const start=root.innerHTML.lastIndexOf('<',at);return root.innerHTML.slice(start,elementEnd(root.innerHTML,start));},
    async finish(limit=12){let count=0;while(pending.length&&count<limit){await h.wave();count++;}return count;},
  };
  await settle();
  return h;
}
// Round trips before the first draw, as one number per scenario, for any app.js.
export async function measureFirstDraw(appUrl){
  const result={};
  for(const [name,{pages=false,followed=false}] of Object.entries({own:{},'own with weight and wellness pages':{pages:true},coach:{followed:true},'coach with weight and wellness pages':{pages:true,followed:true}})){
    const h=await bootApp(appUrl,{hash:'#home',options:{pages:false,following:[{...meta(),id:A.slice(6),can_plan:0}]}});
    if(followed){
      await h.finish();h.run(`viewer.select(${JSON.stringify(A)})`);await settle();
    }
    const options={pages,following:[{...meta(),id:A.slice(6),can_plan:0}]},waves=[];let count=0;
    while(!(followed?h.root.innerHTML.includes('Coach mode · Alex'):h.shown())&&count<12){
      waves.push(h.pending.map(entry=>entry.path));await h.wave(()=>true,(path,context)=>respond(path,context,options));count++;
    }
    await h.finish();
    result[name]={roundTrips:count,waves};
  }
  return result;
}
