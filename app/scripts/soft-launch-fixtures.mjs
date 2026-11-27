// Soft launch round: two review pages, each with several frames rendered by the real app
// renderers from synthetic data. preview/intervals-card.html shows the Intervals.icu card in
// Settings > Connections for a tester (INTERVALS_TESTERS) and for everyone else at 360 px,
// at 100% and 130% text; preview/overview-phases.html shows Overview with All phases at
// phone and desktop width (folded by the 432a rule: the card shows Watch and Tip).
// One page holds several frames, so each frame's ids get a suffix and its page heading is
// shown as a styled h2: a preview file has exactly one h1 and unique ids.
import { writeFileSync } from 'node:fs';
import { shell, renderHome, engineJabs } from '../public/lib/render.js';
import { escapeHTML as e, rangeFor } from '../public/lib/chart.js';
import { renderGarminSettings } from '../public/lib/garmin-ui.js';
import { renderIntervalsSettings } from '../public/lib/intervals-ui.js';
import { settingsData, intervalsStatus, INTERVALS_NOW } from './intervals-fixtures.mjs';
import { plannerFixture, withLogs, FIXTURE_NOW } from './fixtures.mjs';
import { reminderCss, signalCss } from './preview-format.mjs';

export const TEXT_SCALE=1.3;
// Settings > Connections before anyone connects: Garmin's card above, as the app draws it.
export function cardData(comingSoon){
  const data=settingsData(intervalsStatus('none',{connected_at:null,imported_at:null,last_sync_at:null,last_received_at:null,last_day:null,last_received:[],days:0,weights:0,version:0,configured:true,coming_soon:comingSoon}),{values:false});
  return {...data,garmin_ui:{},intervals_ui:{}};
}
export const CARD_FRAMES=Object.freeze([
  {who:'Tester (in INTERVALS_TESTERS)',comingSoon:false,scale:1},
  {who:'Everyone else',comingSoon:true,scale:1},
  {who:'Tester (in INTERVALS_TESTERS)',comingSoon:false,scale:TEXT_SCALE},
  {who:'Everyone else',comingSoon:true,scale:TEXT_SCALE},
]);
// 405c: one rule at every width. 432a: All phases is folded when the card shows Watch or Tip,
// as this fixture's card does, so both frames show the folded start.
export const PHASE_FRAMES=Object.freeze([
  {who:'Phone',width:360,open:false},
  {who:'Desktop',width:1440,open:false},
]);
const settingsScene=comingSoon=>{const data=cardData(comingSoon);
  return shell(`<header class="page-heading"><h1>Settings</h1></header>${renderGarminSettings(data,{now:INTERVALS_NOW,ui:{}})}${renderIntervalsSettings(data,{now:INTERVALS_NOW,ui:{}})}`,'settings');};
export function overviewScene(width,open){
  const data=withLogs(plannerFixture(false));
  return shell(renderHome(data,{now:FIXTURE_NOW,chartWidth:width<=760?width-40:Math.min(width,1200)-64,range:rangeFor('1m',FIXTURE_NOW,engineJabs(data)),phasesOpen:open}),'home');
}
// Static and unique per frame: no forms or links, ids and their references suffixed, h1 as a styled h2.
function frameBody(html,index){
  const suffix=`-f${index+1}`;
  return html.replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>')
    .replace(/\s(id|for)="([^"]+)"/g,(_,attr,value)=>` ${attr}="${value}${suffix}"`)
    .replace(/\s(aria-labelledby|aria-describedby|aria-controls)="([^"]+)"/g,(_,attr,value)=>` ${attr}="${value.split(/\s+/).map(v=>v+suffix).join(' ')}"`)
    .replace(/<h1(\s[^>]*)?>/g,(_,attrs='')=>`<h2 class="preview-title"${attrs}>`).replace(/<\/h1>/g,'</h2>');
}
const TITLE_CSS='.preview-frame .page-heading h2.preview-title{font-size:32px;line-height:1.2;font-weight:650;margin:0}.preview-frame .overview-heading h2.preview-title{white-space:nowrap}@container preview (max-width:760px){.preview-frame .page-heading h2.preview-title{font-size:27px}}.preview-page-intro{max-width:760px;margin:24px 20px}.preview-page-intro h1{font-size:24px}.preview-frame+.preview-frame{margin-top:32px}';
function page({title,intro,frames,css,captureCss}){
  const scene=frames.map(f=>f.body).join('');
  const style=signalCss(reminderCss(css,scene),scene);
  return `<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} · Peakfade</title><style>:where([data-preview-link]){text-decoration:underline}${style}${captureCss}${TITLE_CSS}</style></head><body>`+
    `<section class="preview-page-intro"><h1>${e(title)}</h1><p class="fine">${e(intro)}</p></section>`+
    frames.map(f=>`<div class="preview-frame" style="--preview-width:${f.scale===1?f.width:Number((f.width/f.scale).toFixed(2))}px${f.scale===1?'':`;zoom:${f.scale}`}"><div class="preview-caption">${e(f.caption)}</div>${f.body}</div>`).join('')+'</body></html>';
}
export function softLaunchPages(css,captureCss){
  const card=page({title:'Intervals.icu card',intro:'Settings > Connections at 360 px, light theme, for a tester and for everyone else, at 100% and 130% text size. Synthetic data.',css,captureCss,
    frames:CARD_FRAMES.map((f,i)=>({...f,width:360,caption:`Synthetic preview · ${f.who} · 360 px${f.scale===1?'':` · ${Math.round(f.scale*100)}% text size (zoom ${f.scale})`} · 19 Nov 2026`,body:frameBody(settingsScene(f.comingSoon),i)}))});
  const phases=page({title:'Overview: All phases',intro:'Overview at phone and desktop width, light theme. All phases is folded at every width because the card shows Watch and Tip. Synthetic data.',css,captureCss,
    frames:PHASE_FRAMES.map((f,i)=>({...f,scale:1,caption:`Synthetic preview · ${f.who} · ${f.width} px · All phases ${f.open?'unfolded':'folded'} · 14 Mar 2030`,body:frameBody(overviewScene(f.width,f.open),i)}))});
  return {'intervals-card':card,'overview-phases':phases};
}
export function buildSoftLaunchPreviews(directory,css,captureCss){
  for(const [name,html] of Object.entries(softLaunchPages(css,captureCss))){
    writeFileSync(new URL(`${name}.html`,directory),html);
    console.log(`Generated preview/${name}.html (several frames, inline CSS, no JavaScript)`);
  }
}
