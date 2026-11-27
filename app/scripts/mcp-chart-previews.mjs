import { writeFileSync,mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FIXTURE_NOW,plannerFixture } from './fixtures.mjs';
import { DAY } from '../public/lib/engine.js';
import { chartData } from '../server/mcp-chart.js';
import { chartMarkup } from '../mcp-ui/charts.js';
import { documentHtml } from './build-mcp-chart.mjs';
import chartHtml from '../mcp-ui/resource.json' with {type:'json'};

export function sampleResult(){
  const model=plannerFixture(true);
  model.raw={weight_history:Array.from({length:13},(_,i)=>({id:'sample-weight-'+i,kg:83.4-i*.09+Math.sin(i)*.22,
    occurred_at:new Date(FIXTURE_NOW-(13-i)*DAY).toISOString(),date_only:0,timezone:model.settings.timezone}))};
  const {plot,text,summary}=chartData(model,new URLSearchParams(),FIXTURE_NOW,true);
  return {content:[{type:'text',text}],structuredContent:summary,_meta:{'peakfade/plot':plot}};
}

function proxyPage(){
  const frame=document.createElement('iframe');
  frame.title='Peakfade charts';frame.setAttribute('sandbox','allow-scripts');
  window.addEventListener('message',event=>{
    const msg=event.data;if(msg?.jsonrpc!=='2.0')return;
    if(event.source===parent){
      if(msg.method==='ui/notifications/sandbox-resource-ready'){
        frame.srcdoc=msg.params.html;document.body.append(frame);
      }else if(!msg.method?.startsWith('ui/notifications/sandbox-'))frame.contentWindow?.postMessage(msg,'*');
    }else if(event.source===frame.contentWindow&&!msg.method?.startsWith('ui/notifications/sandbox-'))parent.postMessage(msg,'*');
  });
  parent.postMessage({jsonrpc:'2.0',method:'ui/notifications/sandbox-proxy-ready',params:{}},'*');
}
function hostPage(resource,sample,proxy){
  const frame=document.querySelector('iframe'),size=document.querySelector('#size'),theme=document.querySelector('#theme');
  let ready=false;
  const send=msg=>frame.contentWindow.postMessage({jsonrpc:'2.0',...msg},'*');
  function context(){return {theme:theme.value,displayMode:'inline',containerDimensions:{width:frame.clientWidth}};}
  function resize(){
    frame.style.width=size.value+'px';
    if(ready)send({method:'ui/notifications/host-context-changed',params:context()});
  }
  size.onchange=theme.onchange=resize;
  window.addEventListener('resize',resize);
  window.addEventListener('message',event=>{
    if(event.source!==frame.contentWindow||event.data?.jsonrpc!=='2.0')return;
    const {method,id,params}=event.data;
    if(method==='ui/notifications/sandbox-proxy-ready')send({method:'ui/notifications/sandbox-resource-ready',params:{html:resource,csp:{connectDomains:[],resourceDomains:[]}}});
    if(method==='ui/initialize')send({id,result:{protocolVersion:'2026-01-26',hostInfo:{name:'Local chart preview',version:'1'},hostCapabilities:{},hostContext:context()}});
    if(method==='ui/notifications/initialized'){
      ready=true;send({method:'ui/notifications/tool-input',params:{arguments:{}}});send({method:'ui/notifications/tool-result',params:sample});
    }
    if(method==='ui/notifications/size-changed'&&ready&&Number.isFinite(params.height))frame.style.height=params.height+'px';
  });
  resize();
  frame.src='data:text/html;charset=utf-8,'+encodeURIComponent(proxy);
}
const safe=value=>JSON.stringify(value).replaceAll('<','\\u003c');
export function harness(sample){
  const proxy='<!doctype html><meta charset="utf-8"><style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}</style><body><script>('+proxyPage.toString()+')()</script>';
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Peakfade chart host</title><style>body{margin:0;font:16px system-ui}header{display:flex;gap:1em;flex-wrap:wrap;padding:8px}iframe{display:block;max-width:100%;border:0;height:160px}</style><header><label>Width <select id="size">'+
    [320,390,600,760].map(n=>'<option>'+n+'</option>').join('')+'</select></label><label>Theme <select id="theme"><option>light</option><option>dark</option></select></label></header><iframe title="Chart sandbox" sandbox="allow-scripts allow-same-origin"></iframe><script>('+hostPage.toString()+')('+safe(chartHtml)+','+safe(sample)+','+safe(proxy)+')</script></html>';
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const dest=new URL('../../previews/',import.meta.url),sample=sampleResult();
  mkdirSync(dest,{recursive:true});writeFileSync(new URL('harness.html',dest),harness(sample));
  for(const width of [320,390,600,760])for(const theme of ['light','dark']){
    const content=chartMarkup(sample._meta['peakfade/plot'],sample.content[0].text,width-28);
    writeFileSync(new URL('chart-'+width+'-'+theme+'.html',dest),documentHtml({theme,width,content}));
  }
  console.log('Built the two-frame host harness and eight script-free chart previews.');
}
