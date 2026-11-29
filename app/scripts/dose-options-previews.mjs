import { shell, renderHome, renderJabForm } from '../public/lib/render.js';
import { renderAllLogs } from '../public/lib/logs-ui.js';
import { rangeFor } from '../public/lib/chart.js';
import { semaglutideFixture } from './dose-prefill-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// dose-options-1 (484, 488) review pages. Made-up data in Europe/Copenhagen (CEST until
// Sun 25 Oct 2026, then CET), seen on Sat 28 Nov 2026 at 14:00. 2026 puts every date on the
// weekday named. Semaglutide from the 5 mg / 2 mL vial of scripts/dose-prefill-previews.mjs on
// Saturdays at 09:10. For 02 to 04 the latest dose is this morning's; on 02 it has no site.
// The file names are the ones the review was set up with; 01 and 02 no longer name their content.
export const DOSE_OPTIONS_NOW=Date.parse('2026-11-28T14:00:00+01:00');
export const DOSE_OPTIONS_PAGES=['01-log-dose-no-time-phone','02-overview-untimed-latest-dark','03-all-entries-search-phone','04-all-entries-search-desktop-dark'];
export const SEARCH='L-2417';
const ZONE='Europe/Copenhagen';
const at=(day,time)=>new Date(Date.parse(`${day}T${time}:00${day<'2026-10-25'?'+02:00':'+01:00'}`)).toISOString();
const dose=(day,time,values)=>({id:`sample-dose-${day}`,user_id:'synthetic-review',occurred_at:at(day,time),timezone:ZONE,
  substance_id:'semaglutide',brand_id:'semaglutide',custom_id:null,dose:.5,site_id:null,pain:null,notes:'',vial_id:null,...values});
export function noSiteLatestFixture() {
  const data=semaglutideFixture();
  data.jabs.unshift(dose('2026-11-28','09:10'));
  return data;
}
// Four months of doses with batch numbers in their notes: six from L-2417, one of them without
// a site, between doses from two other batches.
export function batchFixture() {
  const data=semaglutideFixture(),site=i=>data.sites[i].id,note=(batch,place)=>`Batch ${batch}, ${place}`;
  data.vials=[];
  data.jabs=[
    dose('2026-11-28','09:10',{site_id:site(4),notes:note('L-2417','Pharmacy North')}),
    dose('2026-11-21','09:10',{site_id:site(3),notes:note('L-2417','Pharmacy North')}),
    dose('2026-11-14','09:10',{site_id:site(2),notes:note('K-1130','Pharmacy South')}),
    dose('2026-10-31','09:10',{dose:.25,site_id:site(1),notes:note('L-2417','Pharmacy North')}),
    dose('2026-10-17','08:55',{dose:.25,notes:note('L-2417','Pharmacy North, site not noted')}),
    dose('2026-10-03','09:10',{dose:.25,site_id:site(0),notes:note('K-1130','Pharmacy South')}),
    dose('2026-09-19','09:10',{dose:.25,site_id:site(5),notes:note('L-2417','Pharmacy North')}),
    dose('2026-09-05','09:10',{dose:.25,site_id:site(4),notes:note('J-0981','Pharmacy South')}),
    dose('2026-08-22','09:10',{dose:.25,site_id:site(3),notes:`First pen. ${note('L-2417','Pharmacy North')}`}),
  ];
  // A weigh-in that also names the batch: the Doses filter leaves it out.
  data.weights=[{id:'sample-weight-1121',occurred_at:at('2026-11-21','07:30'),timezone:ZONE,kg:82.6,date_only:0,source:'manual',notes:'Before the first dose of L-2417 this month'}];
  return data;
}
const caption=(theme,width,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · Sat 28 Nov 2026, 14:00 · ${text} · The filename is historical</div>`;
export function doseOptionsPages() {
  const now=DOSE_OPTIONS_NOW,log=semaglutideFixture(),latest=noSiteLatestFixture(),batches=batchFixture();
  const entries=()=>shell(renderAllLogs(batches,{now,filter:'jab',search:SEARCH}),'all-entries');
  return [
    [DOSE_OPTIONS_PAGES[0],390,'light',caption('light',390,'Log dose with Injection site left at No site; the time is required')+
      `<div class="preview-scene">${shell('<header class="page-heading"><h1>Doses</h1></header>','jabs')}<div class="static-overlay">${renderJabForm(log,{now,staticOpen:true,locale:'en-GB'})}</div></div>`],
    [DOSE_OPTIONS_PAGES[1],390,'dark',caption('dark',390,'Weekly semaglutide; the latest dose, Sat 28 Nov at 09:10, has no site; level and phase are unaffected')+
      shell(renderHome(latest,{now,chartWidth:350,range:rangeFor('1m',now,[])}),'home')],
    [DOSE_OPTIONS_PAGES[2],390,'light',caption('light',390,`All entries, Show in the list: Doses, search ${SEARCH}`)+entries()],
    [DOSE_OPTIONS_PAGES[3],1440,'dark',caption('dark',1440,`All entries, Show in the list: Doses, search ${SEARCH}`)+entries()],
  ];
}
export function buildDoseOptionsPreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),doseOptionsPages(),css,captureCss);
  for(const name of DOSE_OPTIONS_PAGES)console.log(`Generated previews/${name}.html`);
}
