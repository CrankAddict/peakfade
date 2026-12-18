import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { shell, settingsPage } from '../public/lib/render.js';
import { newReportState, renderReport, reportModel, reportTitle } from '../public/lib/report-ui.js';
import { reportFixture, REPORT_NOW } from './report-fixtures.mjs';
import { stressFixture } from './report-stress-fixtures.mjs';
import { settingsLayoutFixture, SETTINGS_LAYOUT_NOW } from './settings-layout-fixtures.mjs';
import { formatReviewPreview } from './preview-format.mjs';

// pdf-report-1 review pages: the report on a phone and a desktop, print emulation and the Settings
// section. Made-up data seen on Mon 30 Nov 2026 at 20:15 in Copenhagen. Print emulation applies the
// print rules of report.css on screen at the paper's width and marks where page 1 ends; on a narrower
// screen the sheet scrolls inside its own box. A browser's own print of 08, 09 and the heavy examples
// 12 to 17 (17a) gives the real pages: those keep the live stylesheets, apart from styles.css's
// viewport-height sizes, so a capture's height never changes their layout.
export const REPORT_NAME_SAMPLE='Alex Example',REPORT_NOTE_SAMPLE='Nausea was worse after the change to 1 mg.\nShould I stay on this dose until January?';
const state=(values={})=>({...newReportState(),...values});
const sheetPage=(data,values={})=>{const options=state(values),model=reportModel(data,options,REPORT_NOW);return {html:shell(renderReport(data,options,{now:REPORT_NOW,model}),'report'),title:reportTitle(model)};};
const page=(kind,values)=>sheetPage(reportFixture(kind),values),stress=(options,values)=>sheetPage(stressFixture(options),values);
const PRIVATE={name:REPORT_NAME_SAMPLE,note:REPORT_NOTE_SAMPLE};
// The Settings section, on the Settings layout fixture's own clock.
const SETTINGS=()=>({html:settingsPage(settingsLayoutFixture('tabs'),{tab:'report',now:SETTINGS_LAYOUT_NOW}),title:'Settings'});
export const REPORT_PAGES=Object.freeze([
  ['01-report-phone-390',{width:390,make:()=>page('full')}],
  ['02-report-desktop-1440',{width:1440,make:()=>page('full')}],
  ['03-report-desktop-1440-dark',{width:1440,theme:'dark',make:()=>page('full',{period:'12w'})}],
  ['04-report-print-a4',{print:'a4',make:()=>page('full',{period:'12w',notes:true,...PRIVATE})}],
  ['05-report-print-letter-two-medicines',{print:'letter',theme:'dark',make:()=>page('two',{period:'4w'})}],
  ['06-report-print-a4-sparse',{print:'a4',make:()=>page('sparse')}],
  ['07-report-phone-360-sparse',{width:360,make:()=>page('sparse')}],
  ['08-report-live-print-full',{live:true,make:()=>page('full',{period:'12w',notes:true,...PRIVATE})}],
  ['09-report-live-print-dark-since-first-dose',{live:true,theme:'dark',make:()=>page('full',{period:'first'})}],
  ['10-settings-report-entry-390',{width:390,make:SETTINGS}],
  ['11-report-print-a4-year-of-tablets',{print:'a4',make:()=>page('year',{period:'first',notes:true})}],
  ['12-stress-one-year',{live:true,make:()=>stress({medicines:1,effects:'few'},{period:'first'})}],
  ['13-stress-three-medicines',{live:true,make:()=>stress({effects:'few'},{period:'12w'})}],
  ['14-stress-daily-garmin',{live:true,make:()=>stress({medicines:1,effects:'few'},{period:'12w'})}],
  ['15-stress-many-side-effects',{live:true,make:()=>stress({medicines:1},{period:'12w'})}],
  ['16-stress-long-notes',{live:true,make:()=>stress({medicines:2},{period:'first',notes:true,...PRIVATE})}],
  ['17-stress-everything',{live:true,make:()=>stress({},{period:'first',notes:true,...PRIVATE})}],
  ['18-stress-everything-phone-390',{width:390,make:()=>stress({},{period:'first',notes:true,...PRIVATE})}],
]);
const PAPER={a4:{width:210,height:297,name:'A4'},letter:{width:215.9,height:279.4,name:'US Letter'}};
// The rules inside report.css's one print block, those for A4 alone (letter: the print block's own), and the rest.
export function printRules(css){
  const block=start=>{
    const at=css.indexOf(start);if(at<0)throw new Error(`Expected ${start}`);
    let depth=0;for(let i=css.indexOf('{',at);i<css.length;i++){if(css[i]==='{')depth++;if(css[i]==='}'&&!--depth)return {text:css.slice(at,i+1),inner:css.slice(css.indexOf('{',at)+1,i)};}
    throw new Error(`Unclosed ${start}`);
  };
  const print=block('@media print{'),a4=block('@media print and (');
  return {inner:print.inner,a4:a4.inner,rest:css.replace(print.text,'').replace(a4.text,'')};
}
const SCREEN=/@media screen and \(max-width:(\d+)px\)\{/g;
function withoutScreen(css){
  const at=css.search(SCREEN);if(at<0)return css;
  let depth=0;for(let i=css.indexOf('{',at);i<css.length;i++){if(css[i]==='{')depth++;if(css[i]==='}'&&!--depth)return css.slice(0,at)+css.slice(i+1);}
  throw new Error('Unclosed screen block');
}
// Preview only: styles.css without sizes that follow the viewport height (preview.mjs does the same for its pages).
export const withoutViewportHeight=css=>css.replace(/\bmin-height\s*:\s*100d?vh\b/g,'min-height:0').replace(/\bmax-height\s*:\s*(?:94dvh|70vh)\b/g,'max-height:none').replace(/\b100d?vh\b/g,'100%');
// Preview only: the paper keeps its real width and scrolls inside this box on a narrower screen.
const PAPER_BOX='.report-paper{overflow-x:auto}.report-paper>.preview-frame{max-width:none}';
const still=html=>html.replace(/<form\b/g,'<div data-preview-form').replace(/<\/form>/g,'</div>').replace(/<a\b([^>]*?)\s+href="[^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
export function reportPages(css,captureCss){
  const source=readFileSync(new URL('../public/report.css',import.meta.url),'utf8'),base=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  const {inner,a4,rest}=printRules(source),styles=css.replace(/(?<![\w-])form(?=[\s.:{[>,])/g,'[data-preview-form]');
  return REPORT_PAGES.map(([name,{width=0,theme='light',print='',live=false,make}])=>{
    const {html,title}=make(),head=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Peakfade</title>`;
    if(live)return [name,`${head}<style>\n${withoutViewportHeight(base)}${source}</style></head><body><div id="app">${still(html)}</div></body></html>`];
    if(!print){
      const own=source.replace(SCREEN,'@container preview (max-width:$1px){').replace(/@media\(min-width:(\d+)px\)/g,'@container preview (min-width:$1px)');
      return [name,formatReviewPreview(`${head}<style>${styles}${own}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${width}px">${still(html)}</div></body></html>`,{requiredTokens:true})];
    }
    const paper=PAPER[print],usable=paper.height-26,frame=`.preview-frame{padding:12mm 14mm 14mm;background:var(--paper)}.report-summary{position:relative;min-height:${usable}mm}.report-summary:not(:last-child)::after{content:"${paper.name}: page 1 ends here";position:absolute;top:${usable}mm;left:0;right:0;border-top:1px dashed var(--muted);color:var(--muted);font-size:8pt;text-align:right}.report-summary:not(:last-child){margin-bottom:26mm}`;
    const own=withoutScreen(rest).replace(/@media\(min-width:(\d+)px\)/g,'@container preview (min-width:$1px)')+inner+(print==='a4'?a4:'');
    return [name,formatReviewPreview(`${head}<style>${styles}${own}${captureCss}${frame}${PAPER_BOX}</style></head><body><div class="report-paper"><div class="preview-frame" style="--preview-width:${paper.width}mm">${still(html)}</div></div></body></html>`,{requiredTokens:true})];
  });
}
export function buildReportPreviews(css,captureCss){
  const dir=new URL('../../previews/report/',import.meta.url);mkdirSync(dir,{recursive:true});
  for(const [name,html] of reportPages(css,captureCss)){writeFileSync(new URL(name+'.html',dir),html);console.log(`Generated previews/report/${name}.html`);}
}
