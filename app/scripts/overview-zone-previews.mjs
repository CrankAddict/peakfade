import { dueOccurrences } from '../public/lib/due.js';
import { EARLY_GRAPH_CSS, EARLY_JAB, earlyDoseFixture, overview } from './early-dose-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// overview-zone-1 review pages, with the made-up account of scripts/early-dose-previews.mjs: weekly tirzepatide on Fridays
// at 17:00 in New York, taken there until 18 Dec. On Fri 25 Dec 2026 the dose is logged in Copenhagen at 22:52, which is
// 16:52 in New York, without marking it as the planned one. 02 is at 22:55 in Copenhagen, before the planned time; 01 and
// 03 are at 23:05, after it.
export const OVERVIEW_ZONE_PAGES=['01-overview-was-that-it-zone','02-overview-early-zone-dark','03-overview-answered-zone'];
const NY='America/New_York',HOME='Europe/Copenhagen',BEFORE=Date.parse('2026-12-25T21:55:00Z'),AFTER=Date.parse('2026-12-25T22:05:00Z'),LOGGED='2026-12-25T21:52:00.000Z';
export function overviewZoneFixture(options={}) {
  const data=earlyDoseFixture({edited:false,...options});
  data.plans=data.plans.map(plan=>({...plan,timezone:NY}));
  data.jabs=data.jabs.map(jab=>jab.id===EARLY_JAB?{...jab,occurred_at:LOGGED,timezone:HOME,dose:2.5}:{...jab,occurred_at:jab.occurred_at.slice(0,10)+'T22:02:00.000Z',timezone:NY});
  return data;
}
const caption=(theme,time,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · Fri 25 Dec 2026, ${time} in Copenhagen · ${text}</div>`;
export function overviewZonePages() {
  const asked=overviewZoneFixture(),[o]=dueOccurrences(asked,AFTER);
  if(o?.id!=='sample-early-plan:2026-12-25')throw Error('Overview zone preview: the dose of 25 Dec should be due at 23:05 in Copenhagen.');
  const answered={receipts:[{kind:'linked',o,jabId:EARLY_JAB,loggedAt:Date.parse(LOGGED)}]};
  const pages=[
    [OVERVIEW_ZONE_PAGES[0],1440,'light',caption('light','23:05','The dose was logged here at 22:52; it is planned for 17:00 in New York')+overview(asked,{},AFTER)],
    [OVERVIEW_ZONE_PAGES[1],1440,'dark',caption('dark','22:55','The same dose before its planned time')+overview(asked,{},BEFORE)],
    [OVERVIEW_ZONE_PAGES[2],1440,'light',caption('light','23:05','After Yes, that was it')+overview(overviewZoneFixture({linked:true}),answered,AFTER)],
  ];
  if(pages.some(([,,,html],i)=>!html.includes(i<2?'You logged one Fri 25 Dec · 16:52 EST. Was that it?':'Logged · 16:52 EST<')))throw Error('Overview zone preview: each page should name New York’s time zone.');
  return pages;
}
export function buildOverviewZonePreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),overviewZonePages(),css+EARLY_GRAPH_CSS,captureCss);
  for(const name of OVERVIEW_ZONE_PAGES)console.log(`Generated previews/${name}.html`);
}
