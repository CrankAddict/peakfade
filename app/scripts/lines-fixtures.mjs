import { shell } from '../public/lib/render.js';
import { renderLoadError } from '../public/lib/session.js';
import { renderModePreview } from './coach-mode-fixtures.mjs';
import { renderWellnessPreview } from './wellness-fixtures.mjs';
import { LOADING_ERROR } from './loading-previews.mjs';
// Lines 2type (Daniel 57885): two divider types on every page. The earlier families show phone and laptop; these add
// tablet (768 px) and 130% text at 360 px (laid out at 360 / 1.3 px and zoomed), both themes, for the pages whose lines
// changed: the My data bar, the Logbook and Settings submenus, coach mode, Invitations and the load error.
export const LINES_TEXT_SCALE=1.3;
const PAGES=[['home','self'],['jabs','self'],['plan','self'],['vials','self'],['recap','self'],['all-entries','self'],
  ['settings','self'],['settings-open-self','self'],['settings-invitation','self'],['invitations-accepted','self'],
  ['home','planning'],['jabs','planning'],['wellness','self'],['load-error','self']];
export const LINES_VARIANTS=PAGES.flatMap(([kind,role])=>[[768,1],[360,LINES_TEXT_SCALE]].flatMap(([width,scale])=>['light','dark'].map(theme=>
  ({name:`lines-${role==='self'?'':role+'-'}${kind}-${scale===1?'':'text130-'}${width}-${theme}`,kind,role,width,scale,theme,date:kind==='wellness'?'18 Nov 2026':'14 Nov 2026'}))));
export function renderLinesPreview({kind,role,width,scale}){
  // Renderers get the layout width, as the text-scaled Weight and Overview pages do.
  const layout=Math.round(width/scale);
  if(kind==='wellness')return {html:renderWellnessPreview({kind:'owner',width:layout}),title:null};
  if(kind==='load-error')return {html:shell(renderLoadError(LOADING_ERROR)),title:null};
  return renderModePreview({kind,role,width:layout});
}
