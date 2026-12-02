import { escapeHTML,renderChart,renderReadout,renderKey } from '../public/lib/chart.js';
import { renderWeightChart,renderWeightKey,renderWeightReadout } from '../public/lib/weight-chart.js';

export function levelParts(plot,width,time){
  return {
    graph:renderChart({...plot,width,crosshair:time}),
    readout:renderReadout(time??Math.max(plot.start,Math.min(plot.end,plot.now)),plot.jabs,plot.substances,plot.settings,plot.planned),
  };
}
export function weightParts(plot,width,id){
  const data=plot.weight;
  return {graph:renderWeightChart(data,{now:plot.now,width,height:202,crosshair:id}),readout:renderWeightReadout(data,id)};
}
const inspect=' class="chart" role="group" tabindex="0" aria-label="Point, tap or use the arrow keys to inspect."';
export function chartMarkup(plot,text,width){
  // The full text the AI receives stays available to screen readers; the visible top keeps only the period.
  const cut=text.indexOf('. '),period=cut>0?text.slice(0,cut):'';
  let html='<h1>Medication level</h1>'+(/^[\p{L}\d ]+$/u.test(period)?'<p class="period" aria-hidden="true">'+escapeHTML(period.replace(' to ',' – '))+'</p>':'')+'<p id="summary" class="visually-hidden">'+escapeHTML(text)+'</p>';
  if(plot.substances.length){
    const part=levelParts(plot,width,null);
    html+='<section aria-label="Level graph"><div class="readout" id="level-readout" aria-live="polite">'+part.readout+'</div>'+
      '<div id="level"'+inspect+' aria-describedby="level-readout">'+part.graph+'</div>'+renderKey(plot.substances,plot.settings)+'</section>';
  }
  if(plot.weight?.weights.length){
    const part=weightParts(plot,width,null);
    html+='<section aria-labelledby="weight-heading"><h2 id="weight-heading">Weight</h2><div id="weight-readout" class="readout weight-readout" aria-live="polite">'+part.readout+'</div>'+
      '<div id="weight"'+inspect+' aria-describedby="weight-readout">'+part.graph+'</div>'+renderWeightKey(plot.weight)+'</section>';
  }
  return html+'<p class="note" aria-hidden="true">'+(plot.substances.length?'Estimate, not a measured blood level. Not medical advice.':'Not medical advice.')+'</p>';
}
