import { bindWeightChart } from '../public/lib/weight-chart.js';
import { keepAmountUnits, formatChartTooltip, hitTest } from '../public/lib/chart.js';
import { levelParts,weightParts,chartMarkup } from './charts.js';

const version='2026-01-26',root=document.querySelector('main'),host=window.parent;
let ready=false,origin='*',context={},plot=null,time=null,weightId=null;
let cleanWeight=()=>{},lastWidth=0,lastSize='',observer=null;
const send=message=>host.postMessage({jsonrpc:'2.0',...message},origin);
const notify=(method,params)=>send({method,params});
const byId=id=>document.getElementById(id);
const width=()=>Math.max(80,Math.floor(root.clientWidth));
function reportSize(){
  if(!ready)return;
  const bounds=document.body.getBoundingClientRect(),dims=context.containerDimensions??{};
  const width=Math.ceil(Math.min(bounds.width,dims.width??dims.maxWidth??Infinity));
  const height=Math.ceil(dims.height??Math.min(bounds.height,dims.maxHeight??Infinity));
  const key=width+'x'+height;
  if(key!==lastSize){lastSize=key;notify('ui/notifications/size-changed',{width,height});}
}
function applyContext(update){
  context={...context,...update};
  if(['dark','light'].includes(context.theme))document.documentElement.dataset.theme=context.theme;
  document.documentElement.dataset.displayMode=context.displayMode??'inline';
  const dims=context.containerDimensions??{},px=n=>Number.isFinite(n)&&n>=0?n+'px':'';
  document.body.style.maxWidth=px(dims.width??dims.maxWidth);
  document.documentElement.style.width=Number.isFinite(dims.width)?'100%':'';
  document.documentElement.style.height=Number.isFinite(dims.height)?'100vh':'';
  document.documentElement.style.maxHeight=px(dims.height??dims.maxHeight);
  // The document scrolls inside a fixed or capped iframe.
  document.documentElement.style.overflowY='auto';
  for(const name of ['--font-sans','--color-text-primary','--color-background-primary']){
    const value=context.styles?.variables?.[name];
    if(typeof value==='string')document.documentElement.style.setProperty(name,value);
  }
}
function paintLevel(){
  const graph=byId('level');if(!graph)return;
  const part=levelParts(plot,width(),time);graph.innerHTML=part.graph;byId('level-readout').innerHTML=part.readout;
}
function paintWeight(){
  const graph=byId('weight');if(!graph)return;
  const part=weightParts(plot,width(),weightId);graph.innerHTML=part.graph;byId('weight-readout').innerHTML=part.readout;
}
function layout(){
  if(plot&&lastWidth!==width()){lastWidth=width();paintLevel();paintWeight();}
  reportSize();
}
function reset(message){
  cleanWeight();cleanWeight=()=>{};plot=null;time=null;weightId=null;
  root.textContent=keepAmountUnits(message);reportSize();
}
function show(result){
  const text=result?.content?.find(c=>c.type==='text')?.text??'Chart unavailable.';
  reset(text);
  const next=result?._meta?.['peakfade/plot'];
  if(result.isError||!next)return;
  // Only numeric and enumerated values reach raw SVG attributes in the app renderers.
  if(!Array.isArray(next.jabs)||!Array.isArray(next.planned)||![...next.jabs,...next.planned].every(j=>Number.isFinite(j.at)&&Number.isFinite(j.dose)))return;
  if(next.weight&&!['kg','lb'].includes(next.weight.settings?.weight_unit))return;
  try{
    plot={...next,settings:{...next.settings}};lastWidth=width();root.innerHTML=chartMarkup(plot,text,lastWidth);
    if(byId('weight'))cleanWeight=bindWeightChart(byId('weight'),{data:plot.weight,getSelection:()=>weightId,onInspect:id=>{weightId=id;paintWeight();}});
  }catch{reset(text);}
  reportSize();
}
function inspect(event){
  const graph=byId('level');if(!plot||!graph?.contains(event.target))return;
  if(event.type==='pointermove'&&event.pointerType!=='mouse'&&!event.buttons)return;
  const rect=graph.getBoundingClientRect();if(!rect.width)return;
  time=hitTest((event.clientX-rect.left)*width()/rect.width,width(),plot.start,plot.end,plot.jabs,plot.substances).time;
  paintLevel();
}
function step(event){
  if(event.target!==byId('level')||!['ArrowLeft','ArrowRight'].includes(event.key))return;
  event.preventDefault();const change=(plot.end-plot.start)/100*(event.key==='ArrowLeft'?-1:1);
  time=Math.max(plot.start,Math.min(plot.end,(time??Math.max(plot.start,Math.min(plot.now,plot.end)))+change));paintLevel();
}
function toggleAverage(event){
  const button=event.target.closest?.('[data-level-average]');
  if(!button||!plot)return;
  const on=plot.settings.level_average!=='on';
  plot.settings.level_average=on?'on':'off';
  button.setAttribute('aria-pressed',String(on));
  button.lastElementChild.textContent=on?'On':'Off';
  paintLevel();reportSize();
}
function receive(event){
  const message=event.data;if(event.source!==host||!message||message.jsonrpc!=='2.0'||(origin!=='*'&&event.origin!==origin))return;
  if(!ready){
    if(message.id!==1||message.method!==undefined)return;
    if(message.result?.protocolVersion!==version){reset('This host could not open the chart.');return;}
    if(event.origin&&event.origin!=='null')origin=event.origin;
    applyContext(message.result.hostContext??{});ready=true;
    notify('ui/notifications/initialized',{});layout();return;
  }
  if(message.method==='ui/resource-teardown'&&message.id!=null){
    ready=false;observer?.disconnect();window.removeEventListener('resize',layout);window.removeEventListener('message',receive);
    root.removeEventListener('pointerdown',inspect);root.removeEventListener('pointermove',inspect);root.removeEventListener('keydown',step);
    root.removeEventListener('click',toggleAverage);root.removeEventListener('pointerover',formatChartTooltip);
    reset('');context={};send({id:message.id,result:{}});return;
  }
  if(message.id!=null){
    if(message.method==='ping')send({id:message.id,result:{}});
    else if(message.method)send({id:message.id,error:{code:-32601,message:'Method not found'}});
    return;
  }
  if(message.method==='ui/notifications/tool-result')show(message.params??{});
  if(message.method==='ui/notifications/tool-cancelled')reset('Chart request cancelled.');
  if(message.method==='ui/notifications/host-context-changed'){applyContext(message.params??{});layout();}
}
window.addEventListener('message',receive);window.addEventListener('resize',layout);
root.addEventListener('pointerdown',inspect);root.addEventListener('pointermove',inspect);root.addEventListener('keydown',step);
root.addEventListener('click',toggleAverage);root.addEventListener('pointerover',formatChartTooltip);
if(typeof ResizeObserver==='function'){observer=new ResizeObserver(layout);observer.observe(document.body);observer.observe(root);}
send({id:1,method:'ui/initialize',params:{protocolVersion:version,appInfo:{name:'Peakfade charts',version:'1.0'},appCapabilities:{availableDisplayModes:['inline','fullscreen']}}});
