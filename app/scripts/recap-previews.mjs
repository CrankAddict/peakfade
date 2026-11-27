import { writeFileSync, existsSync, lstatSync, unlinkSync } from 'node:fs';
import { shell, renderJabs } from '../public/lib/render.js';
import { renderRecap, renderRecapPicker } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { followedShell } from '../public/lib/coach-view.js';
import { recapFixture, RECAP_NOW } from './recap-fixtures.mjs';
import { formatReviewPreview,signalCss } from './preview-format.mjs';

export const RECAP_VARIANTS=[
  ...['week-heavy','previous-heavy','month-heavy','week-empty','week-sparse','dialog','dialog-future','jabs-heavy','week-older','month-older','picker-week','picker-month','earliest','dialog-medicines','no-history','logged-doses'].flatMap(kind=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`recap-${kind}-${width}-${theme}`})))),
  ...['watch','planning'].flatMap(role=>['recap','jabs'].flatMap(page=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind:`coach-${role}-${page}`,width,theme,name:`recap-coach-${role}-${page}-${width}-${theme}`}))))),
];
export const RETIRED_RECAP_PREVIEWS=['one','two','pill','month-one','month-two','month-pill'].flatMap(kind=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>`recap-medicine-${kind}-${width}-${theme}.html`)));
export function recapBuild2Fixture(kind) {
  const data=recapFixture(kind==='week-empty'||kind==='no-history'?'empty':kind==='week-sparse'?'sparse':'heavy');
  if(kind==='no-history'){data.jabs=[];data.plans=[];}
  if(['week-older','month-older','picker-week','picker-month','earliest'].includes(kind))data.weights.push({id:'early-weight',occurred_at:'2026-09-02T08:00:00Z',kg:73,timezone:'Europe/Copenhagen'});
  if(['dialog-medicines','logged-doses'].includes(kind)){
    const first=data.jabs.find(j=>j.brand_id==='weekly-a'),second=data.jabs.find(j=>j.brand_id==='weekly-b'),oral=data.jabs.find(j=>j.brand_id==='daily-pill');
    data.jabs.push({...first,id:'two-injections-a',occurred_at:'2026-11-14T07:00:00Z'},{...second,id:'two-injections-b',occurred_at:'2026-11-14T17:00:00Z'},{...oral,id:'second-oral',occurred_at:'2026-11-14T18:00:00Z'});
  }
  return data;
}
export function buildRecapPreviews(directory,css,captureCss) {
  for(const name of RETIRED_RECAP_PREVIEWS){
    const file=new URL(name,directory);if(!existsSync(file))continue;
    if(!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink())throw new Error('Expected an ordinary retired preview: '+name);
    unlinkSync(file);
  }
  for(const {kind,width,theme,name} of RECAP_VARIANTS){
    const data=recapBuild2Fixture(kind);
    const period=kind.startsWith('month')||kind==='picker-month'?'month':'week';
    const anchor=kind==='dialog-future'?'2026-11-14':kind==='previous-heavy'?'2026-11-02':kind==='week-older'?'2026-10-12':kind==='month-older'?'2026-09-01':kind==='earliest'?'2026-08-31':'';
    const tab=kind==='jabs-heavy'||kind.endsWith('-jabs')?'jabs':'recap';
    if(kind.startsWith('coach-'))data.view_context={id:'coach:synthetic',shared_name:'Alex',picker_code:'A2F6',role:kind.split('-')[1]};
    let body=tab==='jabs'?renderJabs(data,{now:RECAP_NOW}):renderRecap(data,{now:RECAP_NOW,period,anchor});
    body=shell(body,tab);
    if(data.view_context)body=followedShell(body,data.view_context,[]);
    if(kind.startsWith('dialog'))body=`<div class="preview-scene">${body}<div class="static-overlay">${renderDayView(data,kind==='dialog-future'?'2026-11-15':'2026-11-14',{now:RECAP_NOW,staticOpen:true})}</div></div>`;
    if(kind.startsWith('picker-'))body=`<div class="preview-scene">${body}<div class="static-overlay">${renderRecapPicker(data,{period,anchor,now:RECAP_NOW,staticOpen:true})}</div></div>`;
    body=body.replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
    const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${tab==='jabs'?'Doses':'Recap'} · Peakfade</title><style>${signalCss(css,body)}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${width}px"><div class="preview-caption">Synthetic preview · ${theme} · ${width} px · 14 Nov 2026</div>${body}</div></body></html>`;
    writeFileSync(new URL(`${name}.html`,directory),formatReviewPreview(html,{requiredTokens:true}));
    console.log(`Generated preview/${name}.html (${width}px, inline CSS/SVG, no JavaScript)`);
  }
}
