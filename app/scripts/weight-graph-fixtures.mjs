import { weightPreviewFixture } from './fixtures.mjs';

export const WEIGHT_GRAPH_NOW=Date.parse('2026-11-14T12:00:00Z');
export const WEIGHT_GRAPH_VARIANTS=['self','watch','planning'].flatMap(role=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({name:`weight-inspect-${role}-${width}-${theme}`,role,width,theme}))));
export function weightGraphFixture(role='self') {
  const data=weightPreviewFixture();
  data.settings={...data.settings,timezone:'Europe/Copenhagen',time_format:'24',weight_unit:'kg'};
  data.weights=[
    {id:'weight-first',kg:74,occurred_at:'2026-10-01T06:00:00Z',timezone:'Europe/Copenhagen',date_only:0},
    {id:'weight-day',kg:72.5,occurred_at:'2026-11-12T11:00:00Z',entry_date:'2026-11-12',timezone:'Europe/Copenhagen',date_only:1},
    {id:'weight-morning',kg:72.4,occurred_at:'2026-11-13T06:00:00Z',timezone:'Europe/Copenhagen',date_only:0},
    {id:'weight-selected',kg:72.1,occurred_at:'2026-11-13T13:26:00Z',timezone:'Europe/Copenhagen',date_only:0},
    {id:'weight-latest',kg:72.2,occurred_at:'2026-11-13T20:15:00Z',timezone:'America/New_York',date_only:0},
  ];
  data.jabs=data.jabs.slice(0,2).map((jab,i)=>({...jab,occurred_at:i?'2026-11-13T06:00:00Z':'2026-11-06T06:00:00Z'}));
  if(role!=='self')data.view_context={id:'coach:synthetic-weight',role,shared_name:'Alex',picker_code:'K4P8',link_version:1,subject_revision:0};
  return data;
}
