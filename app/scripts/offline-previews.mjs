import { readFileSync, writeFileSync } from 'node:fs';
import { renderAppState } from '../public/lib/session.js';
import { settingsPage } from '../public/lib/render.js';
import { cardData, overviewScene } from './soft-launch-fixtures.mjs';
import { INTERVALS_NOW } from './intervals-fixtures.mjs';
import { formatReviewPreview, reminderCss, signalCss } from './preview-format.mjs';

export const OFFLINE_FRAMES=[[390,1],[1440,1],[768,1],[360,1.3],[390,1.3],[1440,1.3]];

export function buildOfflinePreviews(directory,css,captureCss){
  const index=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const host=index.match(/<div id="connection-state"[^>]*>/)[0].replace(' hidden','');
  const bar=host+renderAppState('offline',true)+'</div>';
  for(const [width,scale] of OFFLINE_FRAMES)for(const page of ['overview','settings']){
    const layout=Number((width/scale).toFixed(2));
    const view=page==='overview'?overviewScene(layout,layout>=1000)
      :settingsPage(cardData(false),{now:INTERVALS_NOW,tab:'connections'});
    const scene=bar+'<div id="app">'+view.replace(/<(button|input|select|textarea)\b(?![^>]*\sdisabled\b)/g,'<$1 disabled')
      .replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>')+'</div>';
    for(const theme of ['light','dark']){
      const name=`offline-bar-${page}-${scale===1?'':'text130-'}${width}-${theme}`;
      const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${page==='overview'?'Overview':'Settings'} · Peakfade</title><style>:where([data-preview-link]){text-decoration:underline}${signalCss(reminderCss(css,scene),scene)}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${layout}px${scale===1?'':';zoom:'+scale}"><div class="preview-caption">Synthetic preview · ${theme} · ${width} px · ${Math.round(scale*100)}% text</div>${scene}</div></body></html>`;
      writeFileSync(new URL(name+'.html',directory),formatReviewPreview(html,{requiredTokens:true}));
      console.log('Generated preview/'+name+'.html');
    }
  }
}
