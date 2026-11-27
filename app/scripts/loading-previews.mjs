import { readFileSync, writeFileSync } from 'node:fs';
import { shell } from '../public/lib/render.js';
import { renderLoadError } from '../public/lib/session.js';
import { formatReviewPreview,signalCss,reminderCss } from './preview-format.mjs';
// 104b: the loading screen exactly as public/index.html ships it, at the usual
// widths in both themes: a still frame (the reduced-motion look), the reload
// link shown when the app never starts, and the load error app.js shows after
// about 8 s. One page per theme plays the CSS animation in a browser.
export const LOADING_VARIANTS=[
  ...['loading','slow','error'].flatMap(kind=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`loading-${kind}-${width}-${theme}`})))),
  ...['light','dark'].map(theme=>({kind:'animated',width:390,theme,name:`loading-animated-${theme}`})),
];
export const LOADING_ERROR='Peakfade is taking longer than usual to start.';
export function bootMarkup(){
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),match=/<div id="app">([\s\S]*?)<\/div><div id="message"/.exec(html);
  if(!match)throw new Error('Expected the loading screen inside #app in public/index.html');
  return match[1];
}
const STATES={loading:'still frame, as with reduced motion',slow:'the app did not start: reload link after 8.5 s',error:'load error with Reload, after about 8 s or when loading fails',animated:'plays the animation, 5 loops in about 8 s, still with reduced motion; reload the page to play it again'};
export function buildLoadingPreviews(directory,css,captureCss){
  const boot=bootMarkup();
  for(const {kind,width,theme,name} of LOADING_VARIANTS){
    const body=(kind==='error'?shell(renderLoadError(LOADING_ERROR)):boot).replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
    // The live screen fills the viewport; a review frame gets a phone or laptop height instead.
    const frame=`.preview-frame .boot{min-height:var(--boot-height)}${kind==='animated'?'':'.boot-curve,.boot-slow{animation:none}'}${kind==='slow'?'.boot-slow{visibility:visible}':''}`;
    const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${kind==='error'?'Could not load data':'Loading'} · Peakfade</title><style>:where([data-preview-link]){text-decoration:underline}${signalCss(reminderCss(css,body),body)}${captureCss}${frame}</style></head><body><div class="preview-frame" style="--preview-width:${width}px;--boot-height:${width<=760?640:720}px"><div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark theme':'Light theme'} · ${width} px · Loading screen: ${STATES[kind]}</div>${body}</div></body></html>`;
    writeFileSync(new URL(`${name}.html`,directory),formatReviewPreview(html,{requiredTokens:true}));
    console.log(`Generated preview/${name}.html (${width}px, inline CSS/SVG, no JavaScript${kind==='animated'?', CSS animation':''})`);
  }
}
