import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import chartHtml from '../mcp-ui/resource.json' with {type:'json'};
import { chartMarkup } from '../mcp-ui/charts.js';
import { sampleResult } from '../scripts/mcp-chart-previews.mjs';

// Minimal DOM/transport for the actual bundled script, no browser or server.
function fixture(width){
  const calls=[],parent={postMessage:(msg,target)=>calls.push({msg,target})},ids=new Map();
  const element=()=>Object.assign(new EventTarget(),{style:{setProperty(){}},dataset:{},clientWidth:width-28,
    contains(target){return target===this;},getBoundingClientRect:()=>({width:width-28,height:202,left:0,top:0})});
  const root=element(),body=element(),html=element(),window=new EventTarget();
  const delegated=new Map();
  root.addEventListener=(name,fn)=>delegated.set(name,fn);
  root.removeEventListener=name=>delegated.delete(name);
  let markup='',plain='',disconnected=false;
  Object.defineProperties(root,{
    innerHTML:{get:()=>markup,set(value){markup=value;ids.clear();for(const m of value.matchAll(/ id="([^"]+)"/g))ids.set(m[1],element());}},
    textContent:{get:()=>plain,set(value){plain=value;markup='';ids.clear();}},
  });
  body.getBoundingClientRect=()=>({width,height:ids.has('weight')?830:100});
  window.parent=parent;
  const doc={body,documentElement:html,querySelector:()=>root,getElementById:id=>ids.get(id)??null};
  const ResizeObserver=class{observe(){} disconnect(){disconnected=true;}};
  const script=chartHtml.split('<script>')[1].split('</script>')[0];
  runInNewContext(script,{document:doc,window,ResizeObserver,Intl,Date});
  const receive=(msg,source=parent,origin='https://host.example')=>window.dispatchEvent(Object.assign(new Event('message'),{source,origin,data:{jsonrpc:'2.0',...msg}}));
  return {root,body,html,calls,receive,ids,inspect:(type,fields)=>delegated.get(type)({type,target:ids.get('level'),...fields}),disconnected:()=>disconnected};
}
for(const width of [320,390,600,760])for(const theme of ['light','dark']){
  test('Bundled view lifecycle and renderer parity at '+width+' px, '+theme,()=>{
    const f=fixture(width),sample=sampleResult(),send=(method,params)=>f.receive({method,params});
    assert.equal(f.calls[0].msg.method,'ui/initialize');assert.equal(f.calls[0].msg.params.protocolVersion,'2026-01-26');
    send('ui/notifications/tool-result',sample);assert.equal(f.root.innerHTML,'');
    f.receive({id:1,result:{protocolVersion:'2026-01-26',hostContext:{theme,displayMode:'inline',containerDimensions:{width}}}});
    assert.equal(f.calls[1].msg.method,'ui/notifications/initialized');assert.equal(f.html.dataset.theme,theme);assert.equal(f.body.style.maxWidth,width+'px');
    const message={method:'ui/notifications/tool-result',params:sample};
    f.receive(message,{});f.receive(message,undefined,'https://different.example');assert.equal(f.root.innerHTML,'');
    f.receive(message);const plot=sample._meta['peakfade/plot'];
    assert.ok(f.root.innerHTML===chartMarkup(plot,sample.content[0].text,width-28));
    assert.equal(f.calls.at(-1).msg.params.height,830);
    // dose-readout-1: at first the readout is at now and names each medicine's latest dose; no ring until inspecting.
    const first=f.root.innerHTML.match(/<div class="readout" id="level-readout" aria-live="polite">([\s\S]*?)<\/div><div id="level"/)[1];
    assert.deepEqual([...first.matchAll(/<small class="readout-note readout-dose">([^<]*)<\/small>/g)].map(m=>m[1]),['Dose: 0.8 mg · Mon 4 Mar','Dose: 2.5 mg · Mon 11 Mar']);
    assert.doesNotMatch(f.root.innerHTML,/data-dose-ring/);
    f.inspect('pointerdown',{pointerType:'touch',clientX:width-30});const projected=f.ids.get('level-readout').innerHTML;
    assert.match(projected,/>Planned estimate</);assert.match(f.ids.get('level').innerHTML,/stroke="var\(--crosshair\)"/);
    assert.match(projected,/<small class="readout-note readout-dose">Planned dose: 2\.5 mg · Fri 22 Mar<\/small>/);
    assert.deepEqual([...f.ids.get('level').innerHTML.matchAll(/data-dose-ring="([^"]+)"/g)].map(m=>m[1]),['semaglutide','tirzepatide']);
    f.inspect('pointermove',{pointerType:'mouse',clientX:45});assert.notEqual(f.ids.get('level-readout').innerHTML,projected);
    const previous=f.ids.get('level-readout').innerHTML;
    f.inspect('keydown',{key:'ArrowRight',preventDefault(){}});assert.notEqual(f.ids.get('level-readout').innerHTML,previous);
    send('ui/notifications/host-context-changed',{displayMode:'fullscreen',containerDimensions:{maxWidth:600,maxHeight:480}});
    assert.equal(f.html.dataset.displayMode,'fullscreen');assert.equal(f.html.dataset.theme,theme);assert.equal(f.html.style.maxHeight,'480px');
    assert.equal(f.calls.at(-1).msg.params.height,480);
    send('ui/notifications/host-context-changed',{containerDimensions:{height:600,width}});assert.equal(f.html.style.height,'100vh');
    const weight=f.ids.get('weight');weight.dispatchEvent(Object.assign(new Event('keydown'),{key:'ArrowLeft'}));
    assert.match(weight.innerHTML,/data-weight-crosshair=/);assert.match(f.ids.get('weight-readout').innerHTML,/kg/);
    send('ui/notifications/tool-cancelled',{});assert.equal(f.root.textContent,'Chart request cancelled.');assert.equal(f.ids.size,0);
    send('ui/notifications/tool-result',{content:sample.content});assert.doesNotMatch(f.root.textContent,/\d (?:mg|kg|lb)\b/);assert.equal(f.root.textContent.replace(/\u00a0(?=mg\b|kg\b|lb\b)/g,' '),sample.content[0].text);
    f.receive({id:17,method:'ui/resource-teardown'});assert.ok(f.disconnected());assert.equal(f.calls.at(-1).msg.id,17);
    const count=f.calls.length;f.receive(message);assert.equal(f.calls.length,count);assert.equal(f.root.innerHTML,'');
    assert.ok(f.calls.every(({msg})=>!['tools/call','resources/read','ui/message','ui/update-model-context'].includes(msg.method)));
  });
}
test('270a: the bundled weight fallback joins each displayed unit and preserves the tool text',()=>{
  const f=fixture(390);
  f.receive({id:1,result:{protocolVersion:'2026-01-26',hostContext:{}}});
  const text='Latest weight: 180.250 lb. Change: -1.0 kg.';
  const result={content:[{type:'text',text}]};
  f.receive({method:'ui/notifications/tool-result',params:result});
  assert.equal(f.root.textContent,'Latest weight: 180.250\u00a0lb. Change: -1.0\u00a0kg.');
  assert.equal(result.content[0].text,text);
});
test('Embedded first weigh-in shares the app axis and formats the displayed tooltip',()=>{
  const f=fixture(390),sample=sampleResult(),plot=sample._meta['peakfade/plot'];
  plot.weight.weights=plot.weight.weights.slice(-1);
  const payload=JSON.stringify(sample);
  f.receive({id:1,result:{protocolVersion:'2026-01-26',hostContext:{}}});
  f.receive({method:'ui/notifications/tool-result',params:sample});
  const graph=f.root.innerHTML.match(/<svg class="weight-chart"[\s\S]*?<\/svg>/)[0];
  assert.equal((graph.match(/ y="192"/g)??[]).length,1);
  assert.match(graph,/ y="192" text-anchor="middle">/);
  const title={textContent:'Sample: 1.25 mg'};
  f.inspect('pointerover',{target:{matches:()=>true,querySelector:()=>title}});
  assert.equal(title.textContent,'Sample: 1.25\u00a0mg');
  assert.equal(JSON.stringify(sample),payload);
});
test('Embedded switch starts at the account value, stays local and resets with each result',()=>{
  const f=fixture(390),sample=sampleResult(),plot=sample._meta['peakfade/plot'];
  plot.settings.level_average='on';
  f.receive({id:1,result:{protocolVersion:'2026-01-26',hostContext:{}}});
  const show=()=>f.receive({method:'ui/notifications/tool-result',params:sample});
  show();assert.match(f.root.innerHTML,/data-level-average[^>]*aria-pressed="true"/);
  const button={lastElementChild:{},setAttribute(k,v){this[k]=v;},closest(){return this;}};
  const count=f.calls.length;f.inspect('click',{target:button});
  assert.equal(button['aria-pressed'],'false');assert.doesNotMatch(f.ids.get('level').innerHTML,/level-average/);
  assert.match(f.ids.get('level-readout').innerHTML,/7-day average<\/span> [\d.]+\u00a0mg/);
  f.inspect('click',{target:button});assert.match(f.ids.get('level-readout').innerHTML,/7-day average<\/span> [\d.]+\u00a0mg/);
  assert.equal(f.calls.length,count);assert.equal(plot.settings.level_average,'on');
  plot.settings.level_average='off';show();assert.match(f.root.innerHTML,/data-level-average[^>]*aria-pressed="false"/);
});
