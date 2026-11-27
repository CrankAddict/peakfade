import { sourceFixture,now,writeReviewPages } from './weight-source-previews.mjs';
import { fixture } from './fixtures.mjs';
import { shell,renderHome,settingsPage } from '../public/lib/render.js';
import { renderWellness } from '../public/lib/wellness.js';
import { renderWeight } from '../public/lib/logs-ui.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';

export function weightStartFixture(){
  const base=sourceFixture(),example=base.daily_metric_values.find(r=>r.metric==='weight'&&r.source_id==='intervals');
  const history=[['2026-08-18',90.6],['2026-10-20',84.7]].map(([local_date,value])=>({...example,id:'history-'+local_date,local_date,value}));
  const jabs=[{...fixture().jabs[0],occurred_at:'2026-11-01T09:00:00Z'}];
  return withEffectiveWeights({...base,jabs,settings:{...base.settings,height_cm:180,weight_change_start:null},
    daily_metric_values:[...history,...base.daily_metric_values]});
}
export function buildWeightStartPreviews(css,captureCss){
  const dir=new URL('../../previews/weight-start/',import.meta.url),data=weightStartFixture();
  const settings={...data,settings:{...data.settings,weight_change_start:'2026-11-01'}};
  const opts={now,periodNow:now,chartWidth:350};
  writeReviewPages(dir,[
    ['01-weight-since-start-phone',390,'light',shell(renderWellness(data,opts),'wellness')],
    ['02-settings-start-phone',390,'light',settingsPage(settings,{now,tab:'general'})],
    ['03-overview-desktop-dark',1440,'dark',shell(renderHome(data,{...opts,chartWidth:1136}),'home')],
    ['04-title-lines-phone',390,'light',shell(renderWeight(data,opts),'weight')]
  ],css,captureCss);
}
