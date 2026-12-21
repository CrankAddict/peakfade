// Runs the real app.js (its own modules, its own listeners) in the small DOM of mini-dom.mjs against
// the real server and an in-memory database, so a form's whole way is tested: typing, the question,
// the submit, the request and the stored row. One app per call; each has its own document.
import { createApp } from '../server/worker.js';
import { APP_CAPABILITIES } from '../public/lib/session.js';
import { database } from './d1.mjs';
import { MiniDocument, MiniEvent, MiniFormData, Element } from './mini-dom.mjs';

const BODY='<div id="connection-state" hidden></div><div id="app"></div><div id="message" class="message" role="status" hidden></div><div id="dialog-root"></div>';
export const settle=async(rounds=30)=>{for(let i=0;i<rounds;i++)await new Promise(resolve=>setImmediate(resolve));};
const timeout=setTimeout;
export const sleep=ms=>new Promise(resolve=>timeout(resolve,ms));
// The device's own number format for calls without a locale: comma or point.
const IntlNumberFormat=Intl.NumberFormat;let device='en-GB';
Intl.NumberFormat=function(locale,options){return new IntlNumberFormat(locale??device,options);};
Intl.NumberFormat.prototype=IntlNumberFormat.prototype;Intl.NumberFormat.supportedLocalesOf=IntlNumberFormat.supportedLocalesOf;
export const setDevice=locale=>{device=locale;};

const put=(name,value)=>Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
let boots=0;
export async function bootApp(t,{now=Date.parse('2026-12-01T12:00:00Z'),locale='en-GB',setup=true,seed=async()=>{},hash='#jabs',coach=false,app={}}={}) {
  const DB=database();t.after(()=>DB.close());setDevice(locale);
  const realNow=Date.now;Date.now=()=>now;t.after(()=>{Date.now=realNow;setDevice('en-GB');});
  const server=user=>createApp({authenticate:async()=>({email:`${user}@example.test`,verified:true}),now:()=>now,...app});
  const servers={owner:server('owner'),coach:server('coach')},origin='https://peakfade.test';
  // dose-enable-1: seeding goes through the app's own route, with its capability header (session.js).
  const call=async(path,method='GET',body,{user='owner',headers={}}={})=>{
    const response=await servers[user].fetch(new Request(origin+'/api/'+path,{method,headers:{'X-Peakfade-Capabilities':APP_CAPABILITIES,...headers,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  };
  if(setup)await call('setup','POST',{timezone:'Europe/Copenhagen',time_format:'24',weight_unit:'kg',skip:true});
  await seed({call,DB});
  const requests=[],document=new MiniDocument(BODY),windowListeners=new MiniDocument();
  const location={hash,href:origin+'/',origin,assign(){},replace(){},reload(){}};
  put('document',document);put('location',location);put('FormData',MiniFormData);put('Event',MiniEvent);
  put('history',{replaceState(state,title,value){location.hash=value.includes('#')?'#'+value.split('#')[1]:'';}});
  put('navigator',{onLine:true,userAgent:'mini-dom'});put('BroadcastChannel',undefined);put('confirm',()=>true);put('sessionStorage',undefined);
  put('Option',function(text,value){const option=new Element(document,'option');option.textContent=text;option.attrs.value=value;return option;});
  put('window',{PeakfadeTheme:{apply(){}},addEventListener:(...args)=>windowListeners.addEventListener(...args),removeEventListener(){},scrollBy(){}});
  put('fetch',async(path,init={})=>{
    const request={path:String(path).replace(/^\/api\//,''),method:init.method??'GET',body:init.body?JSON.parse(init.body):undefined};requests.push(request);
    const response=await servers[coach?'coach':'owner'].fetch(new Request(origin+path,{method:request.method,headers:init.headers,body:init.body}),{DB});
    request.status=response.status;return response;
  });
  // Timers would keep a finished test's app alive: they end with the test, and none keeps Node running.
  const timers=new Set(),real={setTimeout:globalThis.setTimeout,setInterval:globalThis.setInterval};
  for(const name of ['setTimeout','setInterval'])globalThis[name]=(fn,delay,...args)=>{const timer=real[name](fn,delay,...args);timer.unref?.();timers.add(timer);return timer;};
  t.after(()=>{Object.assign(globalThis,real);for(const timer of timers)clearTimeout(timer);});
  await import('../public/app.js?amount-app='+(++boots));
  const h={DB,call,document,location,requests,
    $:(selector,host=document)=>host.querySelector(selector),
    writes:()=>requests.filter(r=>r.method!=='GET'),
    go:async next=>{location.hash=next;windowListeners.dispatchEvent(new MiniEvent('hashchange'));await settle();},
    fire:async type=>{windowListeners.dispatchEvent(new MiniEvent(type));await settle();},
    message:()=>document.querySelector('#message').textContent,
    settle};
  await settle();
  return h;
}
