// 155a: Section 11's 7-day average and 28-day trend. Synthetic weights only.
export const TREND_ZONE='Europe/Copenhagen';
export const TREND_NOW=Date.parse('2026-11-21T12:00:00Z');
export const TREND_TODAY='2026-11-21';
const DAY=86400000;
export const daysBefore=(n,today=TREND_TODAY)=>new Date(Date.parse(today)-n*DAY).toISOString().slice(0,10);
// One timed manual weigh-in at 07:45 Copenhagen time (06:45 UTC in November).
export const manual=(id,day,kg,extra={})=>({id,kg,occurred_at:day+'T06:45:00.000Z',timezone:TREND_ZONE,source:'manual',notes:'',date_only:0,...extra});
export const person=(weights,extra={})=>({settings:{timezone:TREND_ZONE,time_format:'24',weight_unit:'kg'},weights,jabs:[],check_ins:[],choices:[],substances:[],sites:[],effect_types:[],plans:[],occurrence_overrides:[],...extra});
// Hand-computed example: 14 weigh-ins on every other day from D-27 to D-1
// (x = 0, 2, ..., 26), 90 kg on the first seven and 89 kg on the last seven.
// mean x = 13, sum (x - 13)^2 = 2 * (1 + 9 + 25 + 49 + 81 + 121 + 169) = 910,
// mean y = 89.5, sum (x - 13)(y - 89.5) = 0.5 * -49 + -0.5 * 49 = -49,
// slope = -49 / 910 kg per day, times 7 = -343 / 910 = -0.37692... kg per week.
export const HAND_TREND=Object.freeze({kgPerWeek:-343/910,stored:-0.377});
export const handWeights=()=>Array.from({length:14},(_,i)=>manual('hand-'+i,daysBefore(27-2*i),i<7?90:89));
// Glyph-width model (166a, shared since 172a/173a): advance widths in em, rounded up from Helvetica/Arial,
// Roboto, Segoe UI and SF Pro estimates for these glyphs. An estimate, not a browser measurement;
// unlisted letters use 0.75 (capitals) or 0.65, digits 0.62.
export const GLYPH_EM=Object.freeze({'.':.3,',':.3,'-':.4,'+':.62,'%':.92,' ':.3,'/':.42,'(':.36,')':.36,k:.56,g:.65,w:.82,e:.6,l:.28,b:.65,i:.28,j:.28,t:.4,f:.4,r:.42,s:.55,m:.92,W:.98,M:.92});
export const textWidth=(text,size)=>[...text].reduce((sum,c)=>sum+(GLYPH_EM[c]??(/\d/.test(c)?.62:/[A-Z]/.test(c)?.75:.65)),0)*size;
export const wordsFit=(text,size,space)=>text.split(/\s+/).filter(Boolean).every(word=>textWidth(word,size)<=space);
// Remove exactly the 155a fields (REST weight facts, MCP weight_facts and
// display_precision.weight_average) so earlier byte-identity checks still hold.
const ADDED=new Set(['average7d','average7dDays','trend28dPerWeek','trend28dDays','average_7d_kg','average_7d_lb','average_7d_days','trend_28d_per_week_kg','trend_28d_per_week_lb','trend_28d_days','weight_average']);
export function withoutWeightTrend(value){
  if(Array.isArray(value))return value.map(withoutWeightTrend);
  if(!value||typeof value!=='object')return value;
  return Object.fromEntries(Object.entries(value).filter(([key])=>!ADDED.has(key)).map(([key,item])=>[key,withoutWeightTrend(item)]));
}
// SQL seeds for REST and MCP reads (writeFixture users and settings).
export function seedWeights(db,days,{uid='owner',kg=day=>80}={}){
  const insert=db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg,timezone) VALUES(?,?,?,?,'Europe/Copenhagen')");
  for(const day of days)insert.run(uid,'trend-'+day,day+'T06:45:00.000Z',kg(day));
}
export function seedGarminWeights(db,days,{uid='owner',kg=day=>80,at=TREND_NOW}={}){
  db.sqlite.prepare("INSERT OR IGNORE INTO metric_sources(user_id,id,kind,label,created_at) VALUES(?,'garmin','provider','Garmin',?)").run(uid,at);
  const insert=db.sqlite.prepare(`INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,source_label,source_kind,created_at,updated_at)
    VALUES(?,?,'garmin','weight',?,'Europe/Copenhagen',?,'kg',?,'kg','Garmin','provider',?,?)`);
  for(const day of days)insert.run(uid,'garmin-weight-'+day,day,kg(day),kg(day),at,at);
}
