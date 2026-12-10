import test from 'node:test';
import { installCoachHarness } from './coach-client-harness.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createContext, runInContext } from 'node:vm';
import { hitTest, renderChart, renderReadout, rangeFor, escapeHTML } from '../public/lib/chart.js';
import { pageTitle, shell, engineJabs, renderHome, renderJabs, renderSettings, renderJabForm, rotation, settingsView, settingsNavigation, settingsRoute, showSettingsTab } from '../public/lib/render.js';
import { parseLocal, formatTime, editedInstant } from '../public/lib/time.js';
import { DAY, levelAt } from '../public/lib/engine.js';
import { MEDICATIONS } from '../public/lib/catalog.js';
import { fixture, plannerFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as sessionUI from '../public/lib/session.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import { siteName } from '../public/lib/i18n/labels.js';
const previews=['home-phone','plan-phone','plan-editor-phone','graph-desktop','log-jab','switch-drugs'];
const settings={timezone:'Europe/Copenhagen',time_format:'24'};
// dose-prefill-1 (454a, 456b): Peakfade never suggests a dose. The only amount a jab dialog
// may show is the person's own: Edit dose the dose's saved amount, a new Log dose their
// last amount for that medicine (empty before its first dose).
test('new and edited jab dialogs show only the person\'s own amount, with no suggestions or catalog strength lists',()=>{
  const verify=(html,amount='')=>{
    assert.doesNotMatch(html,/<datalist\b/i,'Dose datalists are forbidden');
    const field=/<label>Dose \(mg\)([\s\S]*?)<\/label>/.exec(html)?.[1];
    assert.ok(field,'Dose field is present');
    assert.doesNotMatch(field,/<option\b|<select\b/i,'Dose options are forbidden');
    const inputs=[...field.matchAll(/<input\b[^>]*>/gi)];assert.equal(inputs.length,1);
    const input=inputs[0][0];
    assert.match(input,/\bname="dose"/);assert.match(input,/\binputmode="decimal"/);
    assert.match(input,/\brequired\b/);assert.match(input,/\bautocomplete="off"/);
    assert.doesNotMatch(input,/\s(?:list|placeholder)\s*=/i,'Dose must have no hints');
    assert.deepEqual([...input.matchAll(/\svalue="([^"]*)"/g)].map(m=>m[1]),amount===''?[]:[amount],'Dose must be empty or the person\'s own amount');
    assert.doesNotMatch(html,/Choose a strength|Strengths are suggestions|Trial dose suggestions/i);
  };
  const empty='<label>Dose (mg)<input name="dose" inputmode="decimal" required autocomplete="off"></label>';
  verify(empty);
  assert.throws(()=>verify(empty+'<datalist id="strengths"></datalist>'),/datalists/);
  assert.throws(()=>verify(empty.replace('</label>','<option value="1">1 mg</option></label>')),/options/);
  for(const attribute of ['placeholder="0.8"','list="strengths"']){
    assert.throws(()=>verify(empty.replace('name="dose"','name="dose" '+attribute)),/no hints/);
  }
  assert.throws(()=>verify(empty.replace('name="dose"','name="dose" value="0.8"')),/own amount/);verify(empty.replace('name="dose"','name="dose" value="0.8"'),'0.8');
  assert.throws(()=>verify(empty.replace('name="dose"','name="dose" value="1"'),'0.8'),/own amount/);
  const data=fixture(true),last=data.jabs.filter(j=>Date.parse(j.occurred_at)<=FIXTURE_NOW).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at))[0];
  assert.deepEqual([last.brand_id,last.dose],['mounjaro',2.5],'the fixture\'s last dose, which a new Log dose starts from');
  for(const medication of MEDICATIONS){
    assert.deepEqual(Object.keys(medication).sort(),['id','name','route','substance_id'],'Catalog exports identity, route and substance mapping only');
    const selected={...data,choices:[medication,...data.choices.filter(m=>m.id!==medication.id)]};
    verify(renderJabForm(selected,{now:FIXTURE_NOW}),'2.5');
    verify(renderJabForm(selected,{now:FIXTURE_NOW,jab:{...data.jabs[0],brand_id:medication.id,dose:9.876}}),'9.876');
    // A dose after now is not an earlier dose: with nothing at or before now the amount stays empty.
    verify(renderJabForm({...selected,jabs:[{...last,brand_id:medication.id,occurred_at:new Date(FIXTURE_NOW+60000).toISOString()}]},{now:FIXTURE_NOW}));
  }
  assert.doesNotMatch(renderJabForm(data,{now:FIXTURE_NOW}),/Suggested:/);
  assert.match(renderJabForm(data,{now:FIXTURE_NOW}),/<option value="" selected>No site/);
  const preview=readFileSync(new URL(previewName('../../preview/log-jab.html'),import.meta.url),'utf8');
  // Round 2 shows the unified new-jab entry point. Mark as taken fills the user's
  // occurrence, covered in planner-ui tests; the preview's new Log dose starts from the
  // fixture's last Ozempic amount, 0.8 mg (456b).
  assert.match(preview,/>Log dose<\/h2>/);verify(preview,'0.8');
  assert.doesNotMatch(readFileSync(new URL(previewName('../public/app.js'),import.meta.url),'utf8'),/strengths/);
});
test('curves begin at the first jab and jab markers are above every path and guide',()=>{
  const data=fixture(true),jabs=engineJabs(data),substances=data.substances.slice(0,2),width=316;
  for(const start of [FIXTURE_NOW-30*DAY,FIXTURE_NOW-DAY]){
    const end=FIXTURE_NOW+10*DAY;
    const svg=renderChart({jabs,substances,now:FIXTURE_NOW,start,end,width,settings,crosshair:FIXTURE_NOW-DAY});
    for(const substance of substances){
      const first=Math.min(...jabs.filter(j=>j.substance===substance.id).map(j=>j.at));
      const path=new RegExp('<path class="history" data-substance="'+substance.id+'" d="M([\\d.]+),').exec(svg);
      assert.ok(path);const expected=42+(Math.max(first,start)-start)/(end-start)*(width-12-42);
      assert.ok(Math.abs(Number(path[1])-expected)<.006,substance.id+' starts at first jab or left range boundary');
    }
    const markers=[...svg.matchAll(/<circle data-jab-marker=/g)];
    assert.equal(markers.length,jabs.filter(j=>j.at>=start&&j.at<=end).length);
    for(const marker of markers)assert.ok(marker.index>Math.max(svg.lastIndexOf('<path '),svg.lastIndexOf('<line ')));
  }
  const before=renderChart({jabs,substances,now:FIXTURE_NOW,start:FIXTURE_NOW-40*DAY,end:FIXTURE_NOW-35*DAY,width,settings});
  assert.doesNotMatch(before,/<path /,'No zero line before any injection');
});
test('home starts with a Now readout and plain whole-day threshold copy; site labels stay short',()=>{
  const data=fixture(true),jabs=engineJabs(data),substances=data.substances.slice(0,2);
  const home=renderHome(data,{now:FIXTURE_NOW});
  assert.ok(home.includes(renderReadout(FIXTURE_NOW,jabs,substances,settings)));
  assert.doesNotMatch(home,/Drag or hover to inspect levels\.|Below 10% in ~/);
  assert.match(home,/Without another dose, the estimated level falls below 10% of the latest-dose peak in about \d+ days?\./);
  const inspected=renderHome(data,{now:FIXTURE_NOW,crosshair:FIXTURE_NOW-DAY});
  assert.ok(inspected.includes(renderReadout(FIXTURE_NOW-DAY,jabs,substances,settings)));
  const form=renderJabForm(data,{now:FIXTURE_NOW}),siteField=/<select name="site_id"[\s\S]*?<\/select>/.exec(form)[0];
  // Round 5 part 2a (135a): a default site shows its catalog name, so the four middle abdomen sites are named by the navel.
  for(const [,value,label] of siteField.matchAll(/<option value="([^"]+)"[^>]*>([^<]*)<\/option>/g)){
    assert.equal(label,siteName(data.sites.find(s=>s.id===value)));
  }
  assert.match(siteField,/>Abdomen Right of Navel</);assert.doesNotMatch(siteField,/Abdomen (?:Mid|Upper Mid|Lower Mid)\b/);
  assert.doesNotMatch(form,/site-hint|Suggested:/);
  assert.ok(siteField.includes('<optgroup label="Last used">'));assert.ok(siteField.includes(siteName(rotation(data,FIXTURE_NOW).lastSite)));
  assert.doesNotMatch(form,/Your rotation|suggested next|· archived/);
  for(const theme of ['system','light','dark']){
    const view=renderSettings({...data,settings:{...settings,theme}});
    assert.ok(view.includes('<option value="'+theme+'" selected>'));
  }
  assert.match(renderSettings(data),/<option value="system" selected>System/);
  const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
  assert.match(css,/input,select,textarea\{[^}]*font-size:16px/);
  assert.match(css,/input::placeholder,textarea::placeholder\{[^}]*font-size:16px/);
});
function paletteTokens(css,theme){
  const pattern=theme==='light'?/:root\{([^{}]*--paper:[^{}]*)\}/:/:root\[data-theme="dark"\]\{([^{}]*)\}/;
  const block=pattern.exec(css);assert.ok(block,theme+' tokens');
  return Object.fromEntries([...block[1].matchAll(/--([\w-]+):([^;]+)/g)].map(m=>[m[1],m[2]]));
}
const rgb=hex=>hex.slice(1).match(/../g).map(c=>parseInt(c,16)/255);
function contrast(a,b){
  const lum=color=>color.map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);
  const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
function verifyContrast(tokens){
  const ratios=[];
  const check=(front,back,min,label)=>{
    const ratio=contrast(front,back);ratios.push(ratio/min);
    assert.ok(ratio>=min,label+': '+ratio.toFixed(3)+' < '+min);
  };
  for(const background of ['paper','control','hover','future']){
    for(const text of ['text','muted','accent','series-0','series-1','series-2','series-3','series-4']){
      check(rgb(tokens[text]),rgb(tokens[background]),4.5,text+' body text on '+background);
    }
    for(const detail of ['text','border','now','crosshair','series-0','series-1','series-2','series-3','series-4']){
      check(rgb(tokens[detail]),rgb(tokens[background]),3,detail+' large text / line / UI border on '+background);
    }
  }
  for(const background of ['accent','accent-hover'])check(rgb(tokens['on-accent']),rgb(tokens[background]),4.5,'button text on '+background);
  const opacity=Number(tokens['projection-opacity']),back=rgb(tokens.future);
  assert.ok(opacity>0&&opacity<1,'Projection remains faded');
  for(let i=0;i<5;i++){
    const faded=rgb(tokens['series-'+i]).map((v,k)=>v*opacity+back[k]*(1-opacity));
    check(faded,back,3,'faded series-'+i+' on future background');
  }
  return Math.min(...ratios);
}
test('light and dark CSS tokens meet AA text, chart and border contrast including faded projection',()=>{
  const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
  const light=paletteTokens(css,'light'),dark=paletteTokens(css,'dark');
  const media=/@media\(prefers-color-scheme:dark\)\{:root:not\(\[data-theme="light"\]\)\{([^{}]+)\}\}/.exec(css);
  assert.ok(media);assert.equal(media[1],/:root\[data-theme="dark"\]\{([^{}]+)\}/.exec(css)[1]);
  for(const [theme,tokens] of Object.entries({light,dark})){
    assert.ok(tokens.paper!=='#000000'&&tokens.paper!=='#000');
    const minimum=verifyContrast(tokens);console.log(theme+' palette: all AA checks pass; minimum ratio / required ratio '+minimum.toFixed(3));
    assert.throws(()=>verifyContrast({...tokens,text:tokens.paper}),/body text/);
    assert.throws(()=>verifyContrast({...tokens,border:tokens.paper}),/UI border/);
    assert.throws(()=>verifyContrast({...tokens,'projection-opacity':'.1'}),/faded series/);
  }
  for(const [,property,value] of css.matchAll(/(?:^|[;{])\s*([\w-]+):([^;{}]+)/g)){
    if(!property.startsWith('--'))assert.doesNotMatch(value,/#[\da-f]{3,8}\b|\b(?:white|black|transparent)\b|rgba?\(|hsla?\(/i,'Untokenized '+property);
  }
  const data=fixture(true),markup=shell(renderHome(data,{now:FIXTURE_NOW}));
  for(const [,color] of markup.matchAll(/\b(?:fill|stroke)="([^"]+)"/g))assert.match(color,/^(?:none|var\(--[\w-]+\))$/);
});
function themeHarness(cached,{unavailable=false}={}){
  const html=readFileSync(new URL(previewName('../public/index.html'),import.meta.url),'utf8');
  const metas=[...html.matchAll(/<meta name="theme-color" media="([^"]+)" content="([^"]+)">/g)].map(m=>({media:m[1],content:m[2]}));
  const storage=new Map(cached===undefined?[]:[['peakfade.theme',cached]]);
  const document={documentElement:{dataset:{}},querySelectorAll:()=>metas};
  const context=createContext({document,window:{},localStorage:{
    getItem:key=>{if(unavailable)throw new Error('Storage unavailable');return storage.get(key)??null;},
    setItem:(key,value)=>{if(unavailable)throw new Error('Storage unavailable');storage.set(key,value);},
  }});
  runInContext(readFileSync(new URL(previewName('../public/theme.js'),import.meta.url),'utf8'),context);
  return {context,document,metas,storage};
}
test('theme startup runs synchronously before CSS, follows System and accepts server overrides safely',()=>{
  const html=readFileSync(new URL(previewName('../public/index.html'),import.meta.url),'utf8');
  const script=/<script\b([^>]*src="\/theme\.js"[^>]*)><\/script>/.exec(html);
  assert.ok(script);assert.doesNotMatch(script[1],/async|defer|type=/);
  assert.ok(script.index<html.indexOf('<link rel="stylesheet"'));
  const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
  const colors={light:paletteTokens(css,'light').paper,dark:paletteTokens(css,'dark').paper};
  for(const cached of [undefined,'system','light','dark','invalid']){
    const {context,document,metas,storage}=themeHarness(cached);
    const expected=['light','dark'].includes(cached)?cached:'system';
    assert.equal(document.documentElement.dataset.theme,expected);
    assert.equal(metas.length,2);
    for(const meta of metas){
      assert.match(meta.media,/^\(prefers-color-scheme: (light|dark)\)$/);
      assert.equal(meta.content,colors[expected==='system'?(meta.media.includes('dark')?'dark':'light'):expected]);
    }
    context.window.PeakfadeTheme.apply('dark');assert.equal(document.documentElement.dataset.theme,'dark');
    assert.equal(storage.get('peakfade.theme'),'dark');assert.ok(metas.every(m=>m.content===colors.dark));
    context.window.PeakfadeTheme.apply('light');assert.equal(storage.get('peakfade.theme'),'light');
    context.window.PeakfadeTheme.apply('system');
    assert.equal(document.documentElement.dataset.theme,'system');assert.equal(storage.size,1);
    assert.deepEqual(metas.map(m=>m.content),[colors.light,colors.dark]);
  }
  const blocked=themeHarness('dark',{unavailable:true});assert.equal(blocked.document.documentElement.dataset.theme,'system');
  assert.doesNotThrow(()=>blocked.context.window.PeakfadeTheme.apply('dark'));
  assert.equal(blocked.document.documentElement.dataset.theme,'dark');
});
test('live controller uses server theme, saves choices, and redraws at changed container widths',async()=>{
  // Execute the real controller against a bounded DOM/event double. This
  // exercises handlers and actual SVG/readout output, not browser layout.
  const h=themeHarness('light'),listeners={},observers=[],timers=new Map(),renders=[];
  let timerId=0,viewport=1280,server=fixture(true);server.settings.theme='dark';
  h.context.window.matchMedia=query=>({matches:query==='(min-width:761px)'&&viewport>=761});
  server.check_ins=[{id:'view-checkin',occurred_at:new Date(FIXTURE_NOW).toISOString(),timezone:'Europe/Copenhagen',local_date:'2030-03-14',feeling:'Good',time_not_set:0}];
  const element=()=>({contains(){return true;},innerHTML:'',listeners:{},addEventListener(name,fn){this.listeners[name]=fn;}});
  const app=element(),chart=element(),readout=element(),pan=element(),message=element();
  chart.setPointerCapture=id=>{chart.captured=id;};
  chart.clientWidth=900;chart.getBoundingClientRect=()=>({left:0,width:chart.clientWidth});
  const location={hash:'#home'};
  const nodes={'#app':app,'#dialog-root':element(),'#readout':readout,'#pan':pan,'#message':message};
  h.document.querySelector=selector=>selector==='#chart'?(location.hash==='#home'?chart:null):nodes[selector]??null;
  h.document.addEventListener=()=>{};
  Object.assign(h.context,{
    BRAND:{name:'Peakfade'},pageTitle,shell,renderHome,renderJabs,renderSettings,renderJabForm,engineJabs,settingsView,settingsNavigation,settingsRoute,showSettingsTab,...dueUI,
    hitTest,rangeFor,escapeHTML,renderReadout,editedInstant,DAY,location,plannerUI,planner,logsUI,logsController,jabController,sessionUI,entryTime,setupUI,
    Date:class extends Date{static now(){return FIXTURE_NOW;}},
    renderChart:args=>{renders.push(args);return renderChart(args);},
    ResizeObserver:class{constructor(callback){this.callback=callback;observers.push(this);}observe(host){this.host=host;}disconnect(){this.disconnected=true;}},
    setTimeout:fn=>{timers.set(++timerId,fn);return timerId;},clearTimeout:id=>timers.delete(id),setInterval:()=>{},
    FormData:class{constructor(form){this.values=Object.entries(form.values);}[Symbol.iterator](){return this.values[Symbol.iterator]();}},
    fetch:async(url,options)=>{
      if(url==='/api/settings'){assert.equal(options.method,'PUT');server.settings=JSON.parse(options.body);}
      else assert.equal(url,'/api/bootstrap');
      return Response.json(structuredClone(url==='/api/settings'?server.settings:server));
    },
  });
  h.context.window.addEventListener=(name,callback)=>listeners[name]=callback;
  const source=readFileSync(new URL(previewName('../public/app.js'),import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
  installCoachHarness(h.context);
  runInContext(source,h.context);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.document.documentElement.dataset.theme,'dark');assert.equal(h.storage.get('peakfade.theme'),'dark');
  assert.equal(renders.at(-1).width,900);assert.ok(chart.innerHTML.includes('viewBox="0 0 900 270"'));
  assert.doesNotMatch(app.innerHTML,/id="checkin-graph"/);
  assert.equal(readout.innerHTML,renderReadout(FIXTURE_NOW,engineJabs(server),server.substances.slice(0,2),settings));
  const flush=()=>{const pending=[...timers.values()];timers.clear();pending.forEach(fn=>fn());};
  viewport=390;chart.clientWidth=350;listeners.resize();flush();assert.equal(renders.at(-1).width,350);
  viewport=761;chart.clientWidth=697;listeners.resize();flush();
  viewport=760;chart.clientWidth=700;listeners.orientationchange();flush();assert.equal(renders.at(-1).width,700);
  chart.clientWidth=316;observers[0].callback();flush();assert.equal(renders.at(-1).width,316);
  const count=renders.length;observers[0].callback();flush();assert.equal(renders.length,count,'Unchanged width does not trigger an observer loop');
  chart.listeners.pointermove({pointerType:'mouse',clientX:150});
  assert.notEqual(renders.at(-1).crosshair,null);const inspected=readout.innerHTML;
  chart.clientWidth=500;listeners.resize();flush();assert.equal(readout.innerHTML,inspected);
  for(const label of ['2w','1m','3m','All']){
    runInContext(`range=rangeFor('${label}',now,engineJabs(data));paintGraph();`,h.context);
    assert.equal(renders.at(-1).width,500);
    const selected=rangeFor(label,FIXTURE_NOW,engineJabs(server));
    const expectedTime=hitTest(150,500,selected.start,selected.end,[],[]).time;
    chart.listeners.pointermove({pointerType:'mouse',clientX:150});assert.equal(renders.at(-1).crosshair,expectedTime);
    chart.listeners.pointerdown({pointerType:'touch',pointerId:7,clientX:200});assert.equal(chart.captured,7);
    chart.listeners.pointermove({pointerType:'touch',clientX:300});
    const dragged=hitTest(300,500,selected.start,selected.end,[],[]).time;assert.equal(renders.at(-1).crosshair,dragged);
    chart.listeners.pointerup();chart.listeners.pointermove({pointerType:'touch',clientX:10});assert.equal(renders.at(-1).crosshair,dragged);
    let prevented=false;chart.listeners.keydown({key:'ArrowRight',preventDefault(){prevented=true;}});
    assert.equal(prevented,true);assert.equal(renders.at(-1).crosshair,dragged+(selected.end-selected.start)/100);
    chart.listeners.keydown({key:'ArrowLeft',preventDefault(){}});assert.equal(renders.at(-1).crosshair,dragged);
  }
  runInContext("range={start:now-3650*DAY,end:now+21*DAY};paintGraph();",h.context);
  assert.equal(renders.at(-1).width,500);
  location.hash='#settings';listeners.hashchange();assert.equal(observers[0].disconnected,true);
  const button={disabled:false},form={dataset:{form:'settings'},values:{timezone:settings.timezone,time_format:'24',theme:'light'},querySelector:()=>button};
  await app.listeners.submit({target:{closest:()=>form},preventDefault(){}});
  assert.equal(h.document.documentElement.dataset.theme,'light');assert.equal(h.storage.get('peakfade.theme'),'light');
  assert.ok(app.innerHTML.includes('<option value="light" selected>'));
});
test('chart hit testing maps left, middle and right x to exact time and independent levels',()=>{
  const data=fixture(true),jabs=engineJabs(data),width=390,start=FIXTURE_NOW-10*DAY,end=FIXTURE_NOW+10*DAY;
  const middle=(42+width-12)/2,hit=hitTest(middle,width,start,end,jabs,data.substances);
  assert.equal(hit.time,FIXTURE_NOW);assert.equal(hit.levels.semaglutide,levelAt(jabs,'semaglutide',FIXTURE_NOW,data.substances[0]));
  assert.ok(hit.levels.tirzepatide>0);assert.equal(hitTest(-30,width,start,end,jabs,[]).time,start);assert.equal(hitTest(width+30,width,start,end,jabs,[]).time,end);
  assert.throws(()=>hitTest(10,0,start,end,jabs,[]));
});
test('UTC conversion, user clock formats and daylight-saving gaps/folds',()=>{
  assert.equal(parseLocal('2030-03-14','12:00',settings),'2030-03-14T11:00:00.000Z');
  assert.equal(parseLocal('2030-03-14','12:00 PM',{...settings,time_format:'12'}),'2030-03-14T11:00:00.000Z');
  assert.equal(parseLocal('2030-03-14','12:00 AM',{timezone:'UTC',time_format:'12'}),'2030-03-14T00:00:00.000Z');
  assert.match(formatTime(FIXTURE_NOW,settings),/12:00/);assert.match(formatTime(FIXTURE_NOW,{...settings,time_format:'12'}),/pm/i);
  assert.throws(()=>parseLocal('2026-03-29','02:30',settings),/does not exist/);
  assert.throws(()=>parseLocal('2026-10-25','02:30',settings),/occurs twice/);
  assert.equal(parseLocal('2026-10-25','02:30',settings,'earlier'),'2026-10-25T00:30:00.000Z');
  assert.equal(parseLocal('2026-10-25','02:30',settings,'later'),'2026-10-25T01:30:00.000Z');
  assert.throws(()=>parseLocal('2030-02-30','12:00',settings),/valid date/);
  assert.throws(()=>parseLocal('2030-03-14','25:00',settings));
});
test('rendering uses synthetic model data, separate curves, crosshair and escaped user content',()=>{
  const data=fixture(true),jabs=engineJabs(data),range=rangeFor('1m',FIXTURE_NOW,jabs);
  const svg=renderChart({jabs,substances:data.substances.slice(0,2),now:FIXTURE_NOW,...range,width:316,settings,crosshair:FIXTURE_NOW-DAY});
  assert.match(svg,/class="projection"/);assert.match(svg,/>Now</);assert.match(svg,/<circle/);assert.match(svg,/var\(--series-0\)/);assert.match(svg,/var\(--series-1\)/);assert.doesNotMatch(svg,/NaN|Infinity/);
  const home=renderHome(data,{now:FIXTURE_NOW,crosshair:FIXTURE_NOW-DAY});assert.match(home,/Semaglutide/);assert.match(home,/Tirzepatide/);assert.match(home,/Without another dose, the estimated level falls below 10%/);assert.doesNotMatch(home,/10% estimate assumes no further jabs/);
  data.jabs[0].notes='<img src=x onerror=alert(1)>';assert.match(renderJabs(data),/&lt;img/);assert.doesNotMatch(renderJabs(data),/<img/);
  data.substances.push({id:'custom-test',name:'<script>bad</script>',custom:true,halfLife:30,tmax:4,F:1,source:'Custom'});
  assert.doesNotMatch(renderSettings(data),/<script>/);
  const form=renderJabForm(data,{now:FIXTURE_NOW});for(const text of ['Injection site <span class="muted">optional</span>','No site','Last used','None','Severe','maxlength="500"','inputmode="decimal"','type="time"'])assert.ok(form.includes(text));
});
test('non-time edits preserve seconds and repeated-hour identity; changed time is converted',()=>{
  const original='2026-10-25T01:30:42.123Z';
  assert.equal(editedInstant(original,'2026-10-25','02:30',settings),original);
  assert.equal(editedInstant(original,'2026-10-25','03:30',settings),'2026-10-25T02:30:00.000Z');
  assert.equal(editedInstant(original,'2026-10-25','02:30',settings,'earlier'),'2026-10-25T00:30:00.000Z');
});
test('empty state and rotation respect chronology, wraparound and archived sites',()=>{
  const data=fixture();data.jabs=[];assert.match(renderHome(data,{now:FIXTURE_NOW}),/No doses logged/);assert.equal(rotation(data,FIXTURE_NOW).next.id,'site-1');
  data.jabs=[{occurred_at:new Date(FIXTURE_NOW-DAY).toISOString(),site_id:'site-14'}];assert.equal(rotation(data,FIXTURE_NOW).next.id,'site-1');
  data.sites[0].active=0;assert.equal(rotation(data,FIXTURE_NOW).next.id,'site-2');data.sites.forEach(s=>s.active=0);assert.equal(rotation(data,FIXTURE_NOW).next,null);
});
test('six static previews are self-contained, script-free and use the same chart output',()=>{
  const verifyFragments=html=>{
    const ids=new Set([...html.matchAll(/\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map(m=>m[1]??m[2]??m[3]));
    for(const match of html.matchAll(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)){
      const href=match[1]??match[2]??match[3];
      if(href.startsWith('#'))assert.ok(ids.has(decodeURIComponent(href.slice(1))),`Missing preview fragment target: ${href}`);
    }
  };
  assert.throws(()=>verifyFragments('<a href="#missing">History</a><section id="other"></section>'),/Missing preview fragment target/);
  verifyFragments('<a href="#history">History</a><section id="history"></section>');
  verifyFragments("<a href='#jab%2Dhistory'>History</a><section id=jab-history></section>");
  const verifyNoForms=html=>assert.doesNotMatch(html,/<form\b/i,'Static previews must contain zero forms');
  assert.throws(()=>verifyNoForms('<form id="jab-form"></form>'),/zero forms/);
  verifyNoForms('<div id="jab-form"><input name="dose"></div>');
  for(const name of previews){
    const html=readFileSync(new URL(previewName(`../../preview/${name}.html`),import.meta.url),'utf8');
    verifyFragments(html);
    verifyNoForms(html);
    assert.match(html,/<title>[^<]+ · Peakfade<\/title>/);
    assert.match(html,/<style>/);assert.match(html,/<svg/);assert.doesNotMatch(html,/<script|<link|\ssrc=|\son\w+=|@import|url\(/i);assert.doesNotMatch(html,/NaN|Infinity/);
    assert.match(html,['graph-desktop','switch-drugs'].includes(name)?/--preview-width:1280px/:/--preview-width:390px/);
    assert.doesNotMatch(html,/href="#/);
    const theme=['plan-phone','graph-desktop'].includes(name)?'dark':'light';
    assert.ok(html.includes(`<html lang="en" data-theme="${theme}">`));
    assert.ok(html.includes(theme==='light'?'Light theme':'Dark theme'));
  }
  const data=plannerFixture(true),jabs=engineJabs(data),range=rangeFor('1m',FIXTURE_NOW,jabs),expected=renderChart({...plannerUI.graphData(data,FIXTURE_NOW,range.end),now:FIXTURE_NOW,...range,width:1136,settings,crosshair:FIXTURE_NOW+5*DAY});
  assert.ok(readFileSync(new URL(previewName('../../preview/switch-drugs.html'),import.meta.url),'utf8').includes(expected));
  assert.match(readFileSync(new URL(previewName('../../preview/log-jab.html'),import.meta.url),'utf8'),/<dialog id="jab-dialog" open/);
  assert.match(renderJabForm(data,{now:FIXTURE_NOW}),/<form id="jab-form"/);
});
test('live and preview presentation uses plain copy without kickers, shadows or blur',()=>{
  const removed=['A little more clarity.','Your history and the curve ahead.','Your history.','Your perspective.','Private by design.',
    'THE BIG PICTURE','YOUR JOURNAL','YOUR MEDICATION JOURNAL','YOUR ROTATION','MAKE IT YOURS','LAST JAB',
    'Your journal is unavailable','Your rotation','Below 10% in ~'];
  const verifyCopy=html=>{
    const visible=html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
    for(const phrase of removed)assert.ok(!visible.includes(phrase),`Removed copy: ${phrase}`);
    for(const match of html.matchAll(/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)){
      assert.ok(!(match[1]??match[2]??match[3]).split(/\s+/).includes('eyebrow'),'Removed eyebrow class');
    }
    assert.doesNotMatch(visible,/[—!]/);
  };
  const verifyCSS=css=>assert.doesNotMatch(css,/box-shadow|backdrop-filter/i,'Removed visual effects');
  assert.throws(()=>verifyCopy('<h1>A little more clarity.</h1>'),/Removed copy/);
  assert.throws(()=>verifyCopy('<p class="muted eyebrow">Level</p>'),/eyebrow/);
  verifyCopy('<h1>Overview</h1><h2>Last dose</h2>');
  for(const property of ['box-shadow','backdrop-filter'])assert.throws(()=>verifyCSS(`.panel{${property}:none}`),/visual effects/);
  verifyCSS('button{border-radius:4px}.panel{border-top:1px solid #ddd}');
  const data=fixture(true);
  for(const html of [shell(renderHome(data,{now:FIXTURE_NOW})),shell(renderJabs(data),'jabs'),shell(renderSettings(data),'settings'),renderJabForm(data,{now:FIXTURE_NOW})])verifyCopy(html);
  const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');verifyCSS(css);
  for(const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)){
    const radius=/border-radius\s*:\s*([^;}]+)/.exec(rule[2]);
    if(radius){assert.match(radius[1],/^[0-6](?:\.0+)?px$/);assert.ok(rule[1].trim().split(',').every(s=>/^(button|input|select|textarea)$/.test(s.trim())||['.month-day','.log-entry'].includes(s.trim())&&radius[1]==='0px'));}
  }
  for(const name of previews){
    const html=readFileSync(new URL(previewName(`../../preview/${name}.html`),import.meta.url),'utf8');verifyCopy(html);
    for(const style of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi))verifyCSS(style[1]);
    assert.match(html,/Not medical advice\./);
  }
});
test('live markup respects CSP and declares noindex without inline scripts or styles',()=>{
  const verify=html=>{
    assert.doesNotMatch(html,/<style\b|\sstyle\s*=|\son\w+\s*=/i,'Inline CSS or event handler');
    for(const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
      assert.match(script[1],/\ssrc="\/(?!\/)[^"]+"/,'Script must load a local file');
      assert.equal(script[2].trim(),'','Inline script body');
    }
  };
  assert.throws(()=>verify('<script>alert(1)</script>'),/local file/);
  assert.throws(()=>verify('<div style="color:red">Level</div>'),/Inline CSS/);
  verify('<script type="module" src="/app.js"></script><div class="panel">Level</div>');
  const index=readFileSync(new URL(previewName('../public/index.html'),import.meta.url),'utf8');verify(index);
  assert.match(index,/<title>Peakfade<\/title>/);
  assert.match(index,/<meta name="robots" content="noindex, nofollow">/);
  const data=fixture(true);
  for(const html of [shell(renderHome(data,{now:FIXTURE_NOW})),shell(renderJabs(data),'jabs'),shell(renderSettings(data),'settings'),renderJabForm(data,{now:FIXTURE_NOW})])verify(html);
  assert.doesNotMatch(readFileSync(new URL(previewName('../public/app.js'),import.meta.url),'utf8'),/<script\b|<style\b|\bstyle\s*=/i);
});
test('static previews exclude viewport units and fixed or sticky positioning',()=>{
  const forbidden=/(?:\d|\.)\s*(?:[dsl]?v(?:min|max|h|w|i|b))\b|\bposition\s*:\s*(?:fixed|sticky)\b/i;
  const verify=html=>assert.doesNotMatch(html,forbidden,'Preview contains viewport-dependent CSS');
  // Direct violations, including inactive declarations, must fail; normal
  // content-relative sizing and absolute backdrops remain valid.
  for(const unit of ['vh','dvh','svh','lvh','vw','vmin','vmax','dvw','svw','lvw']){
    assert.throws(()=>verify(`<style>.unused{min-height:94${unit}}</style>`),/viewport-dependent/);
  }
  for(const position of ['fixed','sticky']){
    assert.throws(()=>verify(`<style>.unused{POSITION: ${position.toUpperCase()} !important}</style>`),/viewport-dependent/);
  }
  verify('<style>.frame{min-height:0;max-width:100%;padding:16px}.dialog{position:relative}.backdrop{position:absolute;inset:0}</style>');
  for(const name of previews){
    verify(readFileSync(new URL(previewName(`../../preview/${name}.html`),import.meta.url),'utf8'));
  }
});
test('browser controller parses and app has no package dependencies or remote assets',()=>{
  const result=spawnSync(process.execPath,['--check',new URL(previewName('../public/app.js'),import.meta.url).pathname],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
  const pkg=JSON.parse(readFileSync(new URL(previewName('../package.json'),import.meta.url),'utf8'));assert.ok(!pkg.dependencies&&!pkg.devDependencies);
  assert.doesNotMatch(readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8'),/@import|url\(/);
  assert.doesNotMatch(readFileSync(new URL(previewName('../public/index.html'),import.meta.url),'utf8'),/https?:/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
