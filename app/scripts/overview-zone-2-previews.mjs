import { shell, renderHome } from '../public/lib/render.js';
import { EARLY_GRAPH_CSS, EARLY_JAB, earlyDoseFixture, overview } from './early-dose-previews.mjs';
import { overviewZoneFixture } from './overview-zone-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// overview-zone-2 review pages. 01: the made-up account of scripts/overview-zone-previews.mjs in Copenhagen, with weekly
// tirzepatide on Fridays at 17:00 in New York, the morning after the dose of Fri 25 Dec 2026, with All phases open. 02: the
// other way round, a plan and doses on Copenhagen's clock in an account set to New York. 03: a medicine without a level,
// daily at 17:00 in New York, in an account in Copenhagen, where today's dose was answered with Not taken.
export const OVERVIEW_ZONE_2_PAGES=['01-overview-phases-zone','02-overview-phases-zone-dark','03-overview-usage-not-taken-zone'];
const NY='America/New_York',HOME='Europe/Copenhagen',MORNING=Date.parse('2026-12-26T09:00:00Z'),NOON=Date.parse('2026-12-26T17:00:00Z'),EVENING=Date.parse('2026-12-25T22:05:00Z');
export function awayAccountFixture() {
  const data=earlyDoseFixture({edited:false,linked:true});
  data.settings={...data.settings,timezone:NY};
  data.jabs=data.jabs.map(jab=>({...jab,occurred_at:jab.occurred_at.slice(0,10)+'T16:02:00.000Z',timezone:HOME,...(jab.id===EARLY_JAB?{dose:2.5}:{})}));
  return data;
}
export function usageZoneFixture() {
  const data=earlyDoseFixture({logged:false,edited:false}),[plan]=data.plans,[jab]=data.jabs,days=['2026-12-21','2026-12-22','2026-12-23','2026-12-24'];
  const custom={id:'custom-usage-zone',name:'My daily medicine',route:'By mouth',custom:true,halfLife:null,tmax:null,F:null,source:'Usage only, no level estimate',warning:''};
  data.substances=[...data.substances,custom];data.choices=[...data.choices,{id:custom.id,name:custom.name,substance_id:custom.id,route:custom.route,custom:true}];
  data.plans=[{...plan,id:'sample-usage-plan',medication_id:custom.id,brand_id:null,substance_id:null,custom_id:custom.id,interval_days:1,start_date:days[0],timezone:NY,dose:9}];
  data.jabs=days.map(day=>({...jab,id:'sample-usage-'+day,occurred_at:day+'T22:04:00.000Z',timezone:NY,brand_id:null,substance_id:null,custom_id:custom.id,dose:9,site_id:null})).reverse();
  data.occurrence_overrides=[...days.map(day=>({plan_id:'sample-usage-plan',original_date:day,scheduled_at:null,status:'done',logged_jab_id:'sample-usage-'+day})),
    {plan_id:'sample-usage-plan',original_date:'2026-12-25',scheduled_at:null,status:'skipped',logged_jab_id:null}];
  return data;
}
const caption=(theme,when,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${when} · ${text}</div>`;
export function overviewZone2Pages() {
  const skipped={id:'sample-usage-plan:2026-12-25',plan_id:'sample-usage-plan',medication_id:'custom-usage-zone',at:Date.parse('2026-12-25T22:00:00Z'),timezone:NY,dose:9,original_date:'2026-12-25'};
  const pages=[
    [OVERVIEW_ZONE_2_PAGES[0],1440,'light',caption('light','Sat 26 Dec 2026, 10:00 in Copenhagen','The plan is on New York’s clock, the account on Copenhagen’s; All phases open')+overview(overviewZoneFixture({linked:true}),{},MORNING,{phasesOpen:true})],
    [OVERVIEW_ZONE_2_PAGES[1],1440,'dark',caption('dark','Sat 26 Dec 2026, 12:00 in New York','The plan is on Copenhagen’s clock, the account on New York’s; All phases open')+overview(awayAccountFixture(),{},NOON,{phasesOpen:true})],
    [OVERVIEW_ZONE_2_PAGES[2],1440,'light',caption('light','Fri 25 Dec 2026, 23:05 in Copenhagen','A medicine without a level, planned on New York’s clock; after Not taken')+shell(renderHome(usageZoneFixture(),{now:EVENING,chartWidth:350,due:{receipts:[{kind:'skipped',o:skipped}]}}),'home')],
  ];
  const texts=[['>Fri 1 Jan 2027, 23:00 CET</time>','>Fri 1 Jan 2027 17:00 EST</span>'],['>Fri 1 Jan 2027, 11:00 EST</time>','>Fri 1 Jan 2027 17:00 CET</span>'],['Not taken · 17:00 EST<',' · 26 Dec 2026, 17:00 EST</a>']];
  pages.forEach(([name,,,html],i)=>{const missing=texts[i].find(text=>!html.includes(text));if(missing)throw Error(`Overview zone 2 preview: ${name} should have "${missing}".`);});
  return pages;
}
export function buildOverviewZone2Previews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),overviewZone2Pages(),css+EARLY_GRAPH_CSS,captureCss);
  for(const name of OVERVIEW_ZONE_2_PAGES)console.log(`Generated previews/${name}.html`);
}
