import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { BRAND } from '../public/lib/brand.js';
import { renderLoadError } from '../public/lib/session.js';
import { bootApp } from './load-harness.mjs';
import { LOADING_VARIANTS, LOADING_ERROR, bootMarkup } from '../scripts/loading-previews.mjs';
import { LOADING_CSS } from '../scripts/preview-format.mjs';
// 104b: index.html shows the Peakfade mark, whose curve draws itself, until
// app.js draws the first screen; after about 8 s the load error offers Reload.
const APP=new URL('../public/app.js',import.meta.url),read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const index=read('../public/index.html'),css=read('../public/styles.css'),block=css.match(LOADING_CSS)?.[0]??'';
const boot=bootMarkup(),loading=html=>html.includes('<div class="boot"');

test('104b: index.html shows the brand mark with a screen-reader status and nothing inline that the CSP blocks',()=>{
  assert.doesNotMatch(index,/Loading…|class="loading"/);
  // The page's one h1 is the visible name; the animated mark is hidden from screen readers.
  assert.match(boot,/^<div class="boot"><h1 class="boot-mark"><svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">/);
  assert.match(boot,/<\/svg>Peakfade<\/h1>/);assert.equal((boot.match(/<h1\b/g)??[]).length,1);
  assert.equal((boot.match(/role="status"/g)??[]).length,1);
  assert.match(boot,/<div role="status"><span class="visually-hidden">Loading Peakfade<\/span><p class="boot-slow">/);assert.match(css,/\.visually-hidden\{/);
  // The same mark as BRAND.logo: tile and curve geometry; colours come from the theme tokens.
  assert.equal(/<rect [^>]*rx="(\d+)"/.exec(boot)[1],/<rect [^>]*rx="(\d+)"/.exec(BRAND.logo)[1]);
  assert.equal(/<path [^>]*d="([^"]+)"/.exec(boot)[1],/<path [^>]*d="([^"]+)"/.exec(BRAND.logo)[1]);
  // CSP: no inline style or script. The only scripts are same-origin files.
  assert.doesNotMatch(index,/\sstyle=|<style\b|\son[a-z]+=/i);
  assert.deepEqual([...index.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(match=>[/src="([^"]+)"/.exec(match[1])?.[1],match[2]]),[['/theme.js',''],['/app.js','']]);
  assert.match(boot,/<p class="boot-slow">Peakfade is taking longer than usual\. <a href="\/">Reload<\/a><\/p>/);
  // theme.js still runs before the stylesheet, so the first paint already has the theme.
  assert.ok(index.indexOf('<script src="/theme.js">')<index.indexOf('<link rel="stylesheet" href="/styles.css">'));
});

test('104b: the curve animates with CSS only, stops after about 8 s, is still with reduced motion and uses theme colours',()=>{
  assert.ok(block.endsWith('/* End loading screen */\n'),'one delimited block');
  assert.ok(css.includes('.loading{padding:30px}\n'+block),'whole lines, so review pages without it keep their stylesheet bytes');
  assert.match(block,/\.boot-curve\{[^}]*stroke:var\(--on-accent\);[^}]*stroke-dasharray:100;animation:boot-draw 1\.6s ease-in-out 5\}/);
  assert.match(block,/\.boot-tile\{fill:var\(--accent\)\}/);
  const keyframes=/@keyframes boot-draw\{([\s\S]*?\})\}/.exec(block)[1];
  assert.deepEqual([...new Set([...keyframes.matchAll(/([a-z-]+):/g)].map(match=>match[1]))],['stroke-dashoffset','opacity'],'only dash offset and opacity are animated');
  assert.match(keyframes,/^0%\{stroke-dashoffset:100;opacity:1\}/);assert.match(keyframes,/100%\{stroke-dashoffset:0;opacity:0\}$/);
  assert.equal(1.6*5,8,'five loops of 1.6 s');
  assert.match(block,/\.boot-slow\{margin:0;visibility:hidden;animation:boot-slow 0s 8\.5s forwards\}/,'kept in the layout, so it appears without a jump');
  assert.match(block,/@media\(prefers-reduced-motion:reduce\)\{\.boot-curve\{animation:none\}\}/);
  assert.match(block,/\.boot\{min-height:100vh;min-height:100dvh;/);
  assert.doesNotMatch(block,/!important|transition|requestAnimationFrame/);
  for(const token of ['--accent','--on-accent','--paper','--text'])assert.equal((css.match(new RegExp(token+':','g'))??[]).length,3,token+' is set for light, system dark and app dark');
});

test('104b: the first draw replaces the loading screen and the 8 s timer then does nothing',async()=>{
  const h=await bootApp(APP,{hash:'#home',initial:boot});
  assert.ok(loading(h.root.innerHTML));await h.wave();
  assert.ok(h.shown());assert.equal(loading(h.root.innerHTML),false);
  const drawn=h.root.innerHTML;await h.tick(8000);assert.equal(h.root.innerHTML,drawn);assert.doesNotMatch(drawn,/Could not load data/);
});

test('104b: not ready about 8 s after the page started: the load error with Reload replaces the animation',async()=>{
  // app.js started 5 s after the page; the timer counts from the page start.
  const h=await bootApp(APP,{hash:'#home',initial:boot,startedAt:5000});
  await h.tick(2999);assert.ok(loading(h.root.innerHTML),'still loading at 7.999 s');
  await h.tick(1);
  assert.match(h.root.innerHTML,/<h1>Could not load data<\/h1>/);assert.ok(h.root.innerHTML.includes(renderLoadError(LOADING_ERROR)));
  assert.match(h.root.innerHTML,/<button type="button" data-session-reload>Reload<\/button>/);assert.equal(loading(h.root.innerHTML),false);
  // If the data still arrives, the first screen replaces the error.
  await h.wave();assert.ok(h.shown());assert.doesNotMatch(h.root.innerHTML,/Could not load data/);
});

test('104b: a failed load shows the existing error state, now with Reload, instead of animating on',async()=>{
  const failing=(path,context,options)=>path==='bootstrap'?{status:500,body:{error:'Synthetic failure.'}}:{};
  const h=await bootApp(APP,{hash:'#home',initial:boot,answer:failing});await h.wave();
  assert.ok(h.root.innerHTML.includes(renderLoadError('Synthetic failure.')));assert.equal(loading(h.root.innerHTML),false);
  assert.equal(renderLoadError('<b>'),'<section class="empty"><h1>Could not load data</h1><p>&lt;b&gt;</p><p>Reload when access is ready.</p><button type="button" data-session-reload>Reload</button></section>');
  // Reload is the existing session control: a click on it reloads the app.
  assert.match(read('../public/lib/session.js'),/event\.target\.closest\('\[data-session-reload\]'\)\) \{\n?\s*event\.preventDefault\(\); event\.stopImmediatePropagation\(\); reload\(\); return;/);
});

test('104b: loading previews: still frames, the two fallbacks and one animated page per theme, without scripts',()=>{
  const root=new URL('../../preview/',import.meta.url),names=new Set(readdirSync(root));
  assert.equal(LOADING_VARIANTS.length,26);
  for(const {kind,width,theme,name} of LOADING_VARIANTS){
    const html=readFileSync(new URL(name+'.html',root),'utf8');assert.ok(names.has(name+'.html'));
    assert.match(html,new RegExp(`data-theme="${theme}"`));assert.match(html,new RegExp(`--preview-width:${width}px`));
    assert.doesNotMatch(html,/<script\b|<form\b|\shref="[#/]|undefined|NaN/,name);
    if(kind==='error'){assert.match(html,/<h1>Could not load data<\/h1>/);assert.match(html,/data-session-reload>Reload</);continue;}
    assert.ok(html.includes(boot.replace('<a href="/">Reload</a>','<span data-preview-link>Reload</span>')),name+' shows the shipped markup');
    assert.match(html,/@keyframes boot-draw/);assert.match(html,/\.visually-hidden\{/);
    if(kind==='animated')assert.doesNotMatch(html,/\.boot-curve,\.boot-slow\{animation:none\}/,name);
    else assert.match(html,/\.boot-curve,\.boot-slow\{animation:none\}/,name);
    assert.equal(/\.boot-slow\{visibility:visible\}/.test(html),kind==='slow',name);
  }
  // Every other review page keeps its stylesheet without the loading block.
  const loadingNames=new Set(LOADING_VARIANTS.map(v=>v.name+'.html'));
  for(const name of names)if(!loadingNames.has(name))assert.doesNotMatch(readFileSync(new URL(name,root),'utf8'),/boot-draw|Loading screen:/,name);
});
