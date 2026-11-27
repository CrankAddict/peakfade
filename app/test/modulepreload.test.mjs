import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { SHELL_PATHS } from '../public/lib/shell-cache.js';
import { createApp } from '../server/worker.js';
// 103b: index.html names every module of /app.js's static import graph as a
// modulepreload link, so the browser fetches them in one wave instead of three.
const origin='https://peakfade.test',read=path=>readFileSync(new URL('../public'+path,import.meta.url),'utf8');
// Static import and re-export declarations, including bare `import './x.js'`.
// import('…') is a dynamic import and is not part of the static graph.
const DECLARATION=/(?:^|[;\s}])(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?(['"])([^'"\n]+)\1/g;
export function specifiers(source){
  return [...source.replace(/^\s*\/\/.*$/gm,'').matchAll(DECLARATION)].map(match=>match[2]);
}
export function staticGraph(entry='/app.js',load=read){
  const modules=new Set(),queue=[entry];
  while(queue.length){
    const path=queue.shift();
    for(const specifier of specifiers(load(path))){
      assert.match(specifier,/^\.{1,2}\//,`${path} imports ${specifier}: only relative same-origin modules are expected`);
      const dependency=new URL(specifier,origin+path).pathname;
      if(dependency!==entry&&!modules.has(dependency)){modules.add(dependency);queue.push(dependency);}
    }
  }
  return modules;
}
const LINK=/<link\b[^>]*\brel="modulepreload"[^>]*>/g;
export function preloads(html){return [...html.matchAll(LINK)].map(match=>({tag:match[0],href:/\bhref="([^"]*)"/.exec(match[0])?.[1]??''}));}
// Every problem with the preload list; an empty list means it matches the graph.
export function preloadProblems(html,graph){
  const links=preloads(html),hrefs=links.map(link=>link.href),problems=[];
  const head=html.slice(0,html.indexOf('</head>'));
  for(const path of [...graph].sort())if(!hrefs.includes(path))problems.push('missing '+path);
  for(const href of hrefs)if(!graph.has(href))problems.push('not imported '+href);
  for(const href of new Set(hrefs))if(hrefs.filter(item=>item===href).length>1)problems.push('duplicate '+href);
  for(const {tag,href} of links){
    if(!/^\/(?!\/)[^?#]*\.js$/.test(href))problems.push('not a same-origin module path '+href);
    // A crossorigin value would give the preload a different credentials mode than the module script, so it would not be reused.
    if(/\bcrossorigin\b/.test(tag))problems.push('crossorigin on '+href);
    if(!head.includes(tag))problems.push('outside <head> '+href);
  }
  return problems;
}
test('103b: index.html preloads exactly the static import graph of /app.js',t=>{
  const graph=staticGraph(),html=read('/index.html');
  t.diagnostic(`${graph.size} modules in the static graph of /app.js`);
  assert.ok(graph.size>=40,'the graph walk found the app modules');
  assert.deepEqual(preloadProblems(html,graph),[]);
  // The entry module stays a single module script and is not preloaded again.
  assert.match(html,/<script type="module" src="\/app\.js"><\/script>/);assert.equal(preloads(html).some(link=>link.href==='/app.js'),false);
  for(const path of graph){assert.ok(existsSync(new URL('../public'+path,import.meta.url)),path);assert.ok(SHELL_PATHS.includes(path),path+' is a shell file');}
});
test('103b: the preload check fails for a missing, extra, duplicate, foreign or misplaced link',()=>{
  const graph=staticGraph(),html=read('/index.html'),[first,second]=preloads(html);
  const cases={
    missing:[html.replace(first.tag,''),/^missing /],
    extra:[html.replace(first.tag,first.tag+'<link rel="modulepreload" href="/login.js">'),/^not imported \/login\.js$/],
    duplicate:[html.replace(first.tag,first.tag+first.tag),/^duplicate /],
    foreign:[html.replace(first.tag,first.tag+'<link rel="modulepreload" href="https://elsewhere.test/lib/brand.js">'),/^not imported https:/],
    credentials:[html.replace(second.tag,second.tag.replace('>',' crossorigin>')),/^crossorigin on /],
    body:[html.replace(first.tag,'').replace('<div id="app">',first.tag+'<div id="app">'),/^outside <head> /],
  };
  for(const [name,[changed,problem]] of Object.entries(cases)){
    const problems=preloadProblems(changed,graph);
    assert.ok(problems.some(item=>problem.test(item)),name+': '+JSON.stringify(problems));
  }
  // The graph itself follows re-exports and bare imports, and ignores dynamic imports.
  const files={'/app.js':"import { a } from './lib/a.js';\nimport('./lib/lazy.js');","/lib/a.js":"export { b } from './b.js';\nimport './c.js';","/lib/b.js":'',"/lib/c.js":"// import './commented.js';"};
  assert.deepEqual([...staticGraph('/app.js',path=>files[path])].sort(),['/lib/a.js','/lib/b.js','/lib/c.js']);
});
test('103b: the served shell keeps its CSP, which allows the same-origin preloads',async()=>{
  const app=createApp({authenticate:async()=>({email:'a@example.test',verified:true})}),html=read('/index.html');
  const response=await app.fetch(new Request(origin+'/'),{ASSETS:{fetch:async()=>new Response(html,{headers:{'Content-Type':'text/html'}})}});
  assert.equal(response.status,200);assert.match(response.headers.get('Content-Security-Policy'),/(?:^|; )script-src 'self';/);
  assert.equal(await response.text(),html);
});
