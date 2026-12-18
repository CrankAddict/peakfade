import { DEFAULT_SITES } from './catalog.js';
import { escapeHTML as e } from './chart.js';
import { english } from './i18n/translator.js';
import { i18nOf, siteName } from './i18n/labels.js';

// site-guide-1 (Daniel, 18 Dec 2026; design peakfade-site-guide-design-20261218): a drawing of the body with the 14
// default sites numbered in the default order (catalog.js DEFAULT_SITES, site-1 onwards), and a list that is its text
// alternative. site-guide-2 (Daniel D1 a, D2): one body outline, from the front and from behind, side by side.
// site-guide-3 (Daniel S7 a, S8): the front figure is drawn as the person sees themselves in a mirror, so on both figures
// their left is on the drawing's left and the list's "to your left" matches the drawing; the top row reads 1, 2, 3. The
// front figure is the outline, its markers and the navel flipped; the figure from behind is not flipped. The arm sites
// are on the back of the upper arm, so they are on the figure seen from behind. "Your left" and "Your right" sit just
// above each figure's own shoulders. The markup carries geometry only: its classes take their colours from styles.css
// (light, dark and the theme setting), and nothing here has a style attribute or element (CSP style-src 'self').
// Drawing units: 496 x 578.
// Outline: "Human body silhouette" (Mikael Häggström), Wikimedia Commons, public domain; simplified, half its units.
export const GUIDE_OUTLINE='M338 1099l-7-7-5-14-4-30-5-18-2-13-7-24 2-19 0-16-9-51-11-40-3-66-10-24-5-15-4-55-17-80-8 4-8 0-8 50-4 32-2 48-11 40 2 60-15 74-2 27 3 21-5 18-2 24-5 15-1 19-2 9-7 17-4 2-6 1-3-1-3-3 2-12-6 11-6 2-14-11-5-12 0-7 4-13 19-28 8-21 1-13 3-17-12-113 1-26 6-42-1-44-6-24-10-65-8-77 2-54 7-31 2-36 7-39 0-32-4-26-11 45-2 26-23 60-17 41-16 44-1 11 0 14-4 26 3 23 0 12-3 2-3-2-6-28-2-3-3 4-2 38-2 3-5-1-1-40-3 42-2 3-5-1-2-6 0-32-3 28-4 2-5-3 0-24 3-34-15 11-10 1-4-3 1-1 7-4 17-20 18-14 5-9 14-54 15-83 16-50 7-60 2-56 8-36 4-7 7-6 64-30 10-6 5-6 3-11 0-14-5-13-3-17-7-6-5-16 1-9 4-6-3-20 0-12 3-12 15-20 8-6 4-1 1-1 15-4 11 2 9-2 8 2 18 12 10 13 4 8 1 17-1 17-2 9 3 6 1 6-5 20-4 4-4 0-4 20 0 19 3 13 6 6 10 5 59 29 15 11 6 10 7 31 1 66 6 49 3 14 15 42 13 85 17 51 20 20 16 20 7 7-2 3-9-1-15-12 5 33 0 21-2 3-3 1-4-3-3-23-3-12 1 22-1 22-3 3-4 0-3-3 0-26-2-15-3 40-4 1-4-2-1-44-4 30-3 2-3-2-1-7 1-26-5-22-1-24-34-83-24-64-2-24-7-30-5-27-6 39-1 23 7 41 3 40 2 5 8 35 5 47-11 120-8 56 1 31 9 36 2 24-5 128 4 15 1 16 13 25 17 24 2 12-1 7-4 6-2 8-3 1-2 5-4 1-4 5-4 0-3-2-1 2-3 2z';
// The two figures: the outline at half scale. The front one is flipped within x 0 to 242 (as in a mirror), the one
// from behind is not, at x 254. The navel and its 5 cm ring (the outline stands for about 175 cm).
export const GUIDE_FIGURES=Object.freeze({front:Object.freeze({x:242,flip:true}),back:Object.freeze({x:254,flip:false}),scale:.5});
export const GUIDE_NAVEL=Object.freeze({x:121.5,y:226,ring:15.5});
// The side labels' baseline, and where each ends beside the neck (left label) or starts (right label), per figure;
// each label runs outward over its own shoulder, so a longer translation grows away from the head.
export const GUIDE_LABELS=Object.freeze({y:84,left:91,right:151});
// Each default site's marker, in the default order, and the key that says where it is. Abdomen: around the navel,
// outside the ring; flanks on the waist outline; thighs on the front of the upper-mid thigh; arms (9, 10) on the
// back of the upper arm of the figure seen from behind. On both figures the person's left is the drawing's left.
export const GUIDE_POINTS=Object.freeze([
  {x:95,y:191,where:'medicines.sites.guide.where.abdomenUpperLeft'},{x:121.5,y:191,where:'medicines.sites.guide.where.abdomenUpperMid'},
  {x:148,y:191,where:'medicines.sites.guide.where.abdomenUpperRight'},{x:151.5,y:226,where:'medicines.sites.guide.where.abdomenMidRight'},
  {x:151,y:266,where:'medicines.sites.guide.where.abdomenLowerRight'},{x:121.5,y:266,where:'medicines.sites.guide.where.abdomenLowerMid'},
  {x:92,y:266,where:'medicines.sites.guide.where.abdomenLowerLeft'},{x:91.5,y:226,where:'medicines.sites.guide.where.abdomenMidLeft'},
  {x:310,y:205,where:'medicines.sites.guide.where.armLeft'},{x:441,y:205,where:'medicines.sites.guide.where.armRight'},
  {x:90,y:350,where:'medicines.sites.guide.where.thighLeft'},{x:148,y:350,where:'medicines.sites.guide.where.thighRight'},
  {x:72.5,y:246,where:'medicines.sites.guide.where.flankLeft'},{x:170.5,y:246,where:'medicines.sites.guide.where.flankRight'},
].map(Object.freeze));
// A site's number on the drawing: a default site while it has its own stored name (labels.js siteName's rule), and
// null for No site, a site the person added and a renamed default site.
export function guideNumber(site) {
  const n=Number(/^site-([1-9]\d*)$/.exec(site?.id??'')?.[1]??0);
  return DEFAULT_SITES[n-1]!==undefined&&DEFAULT_SITES[n-1]===site.name?n:null;
}
const LINE='fill="none" stroke="currentColor"';
const shape=(tag,cls,attrs,width,extra='')=>`<${tag} class="${cls}" ${attrs} ${LINE} stroke-width="${width}"${extra}/>`;
const label=(cls,x,y,size,anchor,text)=>`<text class="${cls}" x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" fill="currentColor">${e(text)}</text>`;
const marker=({x,y},n,chosen)=>`<g class="sg-marker${chosen?' sg-chosen':''}">${chosen?shape('circle','sg-halo',`cx="${x}" cy="${y}" r="15"`,2):''}${shape('circle','sg-dot',`cx="${x}" cy="${y}" r="12"`,1.5)}<text x="${x}" y="${y}" dy="0.35em" font-size="16" font-weight="700" text-anchor="middle" fill="currentColor">${n}</text></g>`;
// One figure: the outline (a 1 px line at any size), "Your left" and "Your right" just above its shoulders and its
// title under the feet. left is the figure's left edge in the drawing. The outline is drawn twice rather than
// referenced, so the markup holds no ids or links beyond its title.
const MIDLINE=120.5; // the outline's own midline at half scale
const figure=({x,flip},title,left,right)=>{const edge=flip?x-242:x,s=GUIDE_FIGURES.scale,{y,left:end,right:start}=GUIDE_LABELS;
  return `<path class="sg-body" d="${GUIDE_OUTLINE}" transform="translate(${x} 0) scale(${flip?`-${s} ${s}`:s})" ${LINE} stroke-width="1" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
    +label('sg-label',edge+end,y,16,'end',left)+label('sg-label',edge+start,y,16,'start',right)+label('sg-inset-title',flip?x-MIDLINE:x+MIDLINE,570,16,'middle',title);};
// The drawing, with the chosen number (guideNumber) highlighted and drawn last, over its neighbours; id names its title.
export function guideDrawing({chosen=null,i18n=english,id='site-guide'}={}) {
  const {t}=i18n,left=t('medicines.sites.guide.yourLeft'),right=t('medicines.sites.guide.yourRight'),{x,y,ring}=GUIDE_NAVEL,back=GUIDE_FIGURES.back;
  const order=GUIDE_POINTS.map((point,i)=>i).sort((a,b)=>(a+1===chosen)-(b+1===chosen));
  return `<svg class="sg-drawing" viewBox="0 0 496 578" role="img" aria-labelledby="${e(id)}-drawing" focusable="false"><title id="${e(id)}-drawing">${e(t('medicines.sites.guide.drawing'))}</title>`
    +figure(GUIDE_FIGURES.front,t('medicines.sites.guide.front'),left,right)
    +shape('circle','sg-keep',`cx="${x}" cy="${y}" r="${ring}"`,1,' stroke-dasharray="2 2"')+`<circle class="sg-navel" cx="${x}" cy="${y}" r="2" fill="currentColor"/>`
    +figure(back,t('medicines.sites.guide.behind'),left,right)+shape('path','sg-spine',`d="M${back.x+MIDLINE} 92V285"`,1)
    +order.map(i=>marker(GUIDE_POINTS[i],i+1,chosen===i+1)).join('')+'</svg>';
}
// The drawing and its list, as the guide dialog and Facts and sources show them. rule is the dialog's line (HTML).
export function siteGuide({chosen=null,i18n=english,id='site-guide',rule=''}={}) {
  const {t,th}=i18n;
  const items=GUIDE_POINTS.map((point,i)=>`<li${chosen===i+1?' aria-current="true"':''}><span class="site-guide-number">${i+1}</span><span><strong>${e(siteName({id:`site-${i+1}`,name:DEFAULT_SITES[i]},i18n))}</strong> <span class="muted">${e(t(point.where))}</span></span></li>`).join('');
  return `<div class="site-guide-layout"><figure class="site-guide">${guideDrawing({chosen,i18n,id})}<figcaption class="fine">${th('medicines.sites.guide.ownSites')}</figcaption></figure><div class="site-guide-text">${rule?`<p class="site-guide-rule">${rule}</p>`:''}<ol class="site-guide-list" role="list">${items}</ol></div></div>`;
}
// The guide dialog, with the site chosen in Log dose or Edit dose highlighted when it is a default site.
export function renderSiteGuideDialog({site=null,staticOpen=false,i18n=english,id='site-guide'}={}) {
  const {th}=i18n,chosen=guideNumber(site);
  const rule=th('medicines.sites.guide.rule',{link:html=>`<a href="#sources/injection-sites" data-site-guide-sources>${html}</a>`});
  return `<dialog id="site-guide-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="${e(id)}-title"><div class="dialog-heading"><h2 id="${e(id)}-title">${th('medicines.sites.guide.title')}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div>`
    +`${chosen?`<p class="site-guide-chosen">${th('medicines.sites.guide.chosen',{b:html=>`<strong>${html}</strong>`},{site:siteName(site,i18n),number:chosen})}</p>`:''}${siteGuide({chosen,i18n,id,rule})}</dialog>`;
}
// Opens the guide as a sibling dialog over the page, as medication-ui.js openMedicationDialog does, so a form under it
// stays untouched. × or Esc closes it and focus returns to the link that opened it. Its Facts and sources link calls
// onSources with the guide's dialog (app.js closes it and opens the section; from Log dose it asks first).
export function openSiteGuide({data,site=null,dialogRoot,opener=null,onSources=dialog=>dialog.close()}) {
  if(dialogRoot.querySelector('#site-guide-dialog'))return null;
  dialogRoot.insertAdjacentHTML('beforeend',renderSiteGuideDialog({site,i18n:i18nOf(data)}));
  const dialog=dialogRoot.querySelector('#site-guide-dialog'),close=dialog.querySelector('[data-action="close"]');
  dialog.addEventListener('close',()=>{dialog.remove();if(opener?.isConnected)opener.focus();});
  close.onclick=()=>dialog.close();
  dialog.querySelector('[data-site-guide-sources]').addEventListener('click',event=>{event.preventDefault();onSources(dialog);});
  dialog.showModal();close.focus();
  return dialog;
}
