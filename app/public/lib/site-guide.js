import { DEFAULT_SITES } from './catalog.js';
import { escapeHTML as e } from './chart.js';
import { english } from './i18n/translator.js';
import { i18nOf, siteName } from './i18n/labels.js';

// site-guide-1 (Daniel, 18 Dec 2026; design peakfade-site-guide-design-20261218): a line drawing of the body from the
// front with the 14 default sites numbered in the default order (catalog.js DEFAULT_SITES, site-1 onwards), and a list
// that is its text alternative. The person faces the reader, so their left is on the drawing's right; the arm sites are
// on the back of the upper arm, so they are drawn in an inset seen from behind, where the sides are not mirrored. The
// markup carries geometry only: its classes take their colours from styles.css (light, dark and the theme setting), and
// nothing here has a style attribute or element (CSP style-src 'self'). Drawing units: 250 x 496.
// Each default site's marker, in the default order, and the key that says where it is.
export const GUIDE_POINTS=Object.freeze([
  {x:159,y:180,where:'medicines.sites.guide.where.abdomenUpperLeft'},{x:125,y:180,where:'medicines.sites.guide.where.abdomenUpperMid'},
  {x:91,y:180,where:'medicines.sites.guide.where.abdomenUpperRight'},{x:91,y:214,where:'medicines.sites.guide.where.abdomenMidRight'},
  {x:91,y:248,where:'medicines.sites.guide.where.abdomenLowerRight'},{x:125,y:248,where:'medicines.sites.guide.where.abdomenLowerMid'},
  {x:159,y:248,where:'medicines.sites.guide.where.abdomenLowerLeft'},{x:159,y:214,where:'medicines.sites.guide.where.abdomenMidLeft'},
  {x:74,y:462,where:'medicines.sites.guide.where.armLeft'},{x:176,y:462,where:'medicines.sites.guide.where.armRight'},
  {x:162,y:326,where:'medicines.sites.guide.where.thighLeft'},{x:88,y:326,where:'medicines.sites.guide.where.thighRight'},
  {x:195,y:197,where:'medicines.sites.guide.where.flankLeft'},{x:55,y:197,where:'medicines.sites.guide.where.flankRight'},
].map(Object.freeze));
// A site's number on the drawing: a default site while it has its own stored name (labels.js siteName's rule), and
// null for No site, a site the person added and a renamed default site.
export function guideNumber(site) {
  const n=Number(/^site-([1-9]\d*)$/.exec(site?.id??'')?.[1]??0);
  return DEFAULT_SITES[n-1]!==undefined&&DEFAULT_SITES[n-1]===site.name?n:null;
}
const LINE='fill="none" stroke="currentColor"';
const shape=(tag,cls,attrs,width,extra='')=>`<${tag} class="${cls}" ${attrs} ${LINE} stroke-width="${width}"${extra}/>`;
const limb=(points,width)=>`<polyline class="sg-limb-edge" points="${points}" ${LINE} stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/><polyline class="sg-limb" points="${points}" fill="none" stroke="none" stroke-width="${width-3}" stroke-linecap="round" stroke-linejoin="round"/>`;
const label=(cls,x,y,size,anchor,text)=>`<text class="${cls}" x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" fill="currentColor">${e(text)}</text>`;
const marker=({x,y},n,chosen)=>`<g class="sg-marker${chosen?' sg-chosen':''}">${chosen?shape('circle','sg-halo',`cx="${x}" cy="${y}" r="17"`,2.5):''}${shape('circle','sg-dot',`cx="${x}" cy="${y}" r="12"`,1.5)}<text x="${x}" y="${y}" dy="0.35em" font-size="14" font-weight="700" text-anchor="middle" fill="currentColor">${n}</text></g>`;
// The drawing, with the chosen number (guideNumber) highlighted; id names its title.
export function guideDrawing({chosen=null,i18n=english,id='site-guide'}={}) {
  const {t}=i18n,left=t('medicines.sites.guide.yourLeft'),right=t('medicines.sites.guide.yourRight');
  return `<svg class="sg-drawing" viewBox="0 0 250 496" role="img" aria-labelledby="${e(id)}-drawing" focusable="false"><title id="${e(id)}-drawing">${e(t('medicines.sites.guide.drawing'))}</title>`
    +limb('47,104 25,180 15,256',20)+limb('203,104 225,180 235,256',20)+shape('rect','sg-body','x="116" y="50" width="18" height="18"',1.5)
    +shape('path','sg-body','d="M116 62L69 76Q51 80 51 98L55 124V200Q55 236 51 262L53 296L61 360Q62 370 71 370H111Q119 370 119 360L122 306Q125 298 128 306L131 360Q131 370 139 370H179Q188 370 189 360L197 296L199 262Q195 236 195 200V124L199 98Q199 80 181 76L134 62Z"',1.5)
    +shape('path','sg-crease','d="M53 280Q91 290 121 304M197 280Q159 290 129 304"',1)+shape('circle','sg-body','cx="125" cy="38" r="17"',1.5)
    +shape('rect','sg-grid','x="74" y="163" width="102" height="102" rx="6"',1,' stroke-dasharray="3 3"')+shape('path','sg-grid','d="M108 163V265M142 163V265M74 197H176M74 231H176"',1,' stroke-dasharray="3 3"')
    +shape('circle','sg-keep','cx="125" cy="214" r="13"',1.2,' stroke-dasharray="2 2.5"')+'<circle class="sg-navel" cx="125" cy="214" r="2.5" fill="currentColor"/>'
    +label('sg-label',6,18,14,'start',right)+label('sg-label',244,18,14,'end',left)
    +shape('rect','sg-frame','x="4" y="378" width="242" height="114" rx="8"',1)+label('sg-inset-title',125,395,13,'middle',t('medicines.sites.guide.behind'))
    +label('sg-label',12,418,13,'start',left)+label('sg-label',238,418,13,'end',right)+limb('77,446 71,482',18)+limb('173,446 179,482',18)
    +shape('path','sg-body','d="M118 424L87 432Q79 434 79 444L81 492H169L171 444Q171 434 163 432L132 424Z"',1.5)+shape('path','sg-spine','d="M125 430V492"',1)+shape('circle','sg-body','cx="125" cy="412" r="10"',1.5)
    +GUIDE_POINTS.map((point,i)=>marker(point,i+1,chosen===i+1)).join('')+'</svg>';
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
