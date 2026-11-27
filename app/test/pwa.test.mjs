import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createApp } from '../server/worker.js';
const read=path=>readFileSync(new URL(`../public/${path}`,import.meta.url),'utf8');
test('manifest names, scope, dark default colors (107b) and icon PNG targets match declared SVG masters',()=>{
  const m=JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.name,'Peakfade');assert.equal(m.short_name,'Peakfade');assert.equal(m.start_url,'/');assert.equal(m.scope,'/');assert.equal(m.display,'standalone');
  assert.equal(m.theme_color,'#1c1e20');assert.equal(m.background_color,'#1c1e20');assert.equal(m.icons.length,3);
  for(const icon of m.icons){assert.equal(icon.type,'image/png');assert.match(icon.src,/^\/icons\/icon-(?:192|512|maskable-512)\.png$/);const svg=read(icon.src.slice(1).replace(/\.png$/,'.svg'));const size=icon.sizes.split('x')[0];assert.match(svg,new RegExp(`width="${size}" height="${size}"`));assert.match(svg,/M7 25C12 25 10 10 17 10S21 25 30 25/);}
  assert.equal(m.icons.find(i=>i.purpose==='maskable').sizes,'512x512');
  const mask=read('icons/icon-maskable-512.svg');assert.match(mask,/translate\(5.4 5.4\) scale\(.7\)/);
  // The entire Bezier control hull, including half the stroke, fits the central
  // 80%-diameter safe circle after scaling, a conservative geometric bound.
  for(const x of [7-1.25,30+1.25])for(const y of [10-1.25,25+1.25])assert.ok(Math.hypot(5.4+.7*x-18,5.4+.7*y-18)<14.4);
  assert.match(read('icons/apple-touch-icon.svg'),/width="180" height="180"/);
  assert.match(read('index.html'),/rel="manifest" href="\/manifest.webmanifest"/);assert.match(read('index.html'),/rel="apple-touch-icon" href="\/icons\/apple-touch-icon.png"/);
});
test('authenticated PWA registers a shell worker, permits same-origin workers and credentials on manifest',async()=>{
  assert.doesNotMatch(read('app.js'),/caches\.|indexedDB/);assert.equal(existsSync(new URL('../public/sw.js',import.meta.url)),true);
  assert.match(read('app.js'),/serviceWorker\.register\('\/sw.js',\{scope:'\/',updateViaCache:'none'\}\)\.catch\(\(\)=>\{\}\)/);
  assert.match(read('index.html'),/rel="manifest" href="\/manifest.webmanifest" crossorigin="use-credentials"/);
  const app=createApp({authenticate:async()=>({email:'a@example.test',verified:true})}),response=await app.fetch(new Request('https://peakfade.test/manifest.webmanifest'),{ASSETS:{fetch:async()=>new Response(read('manifest.webmanifest'))}});
  assert.match(response.headers.get('Content-Security-Policy'),/manifest-src 'self'; worker-src 'self'/);assert.equal(response.headers.get('Cache-Control'),'no-store');
});
