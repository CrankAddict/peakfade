// Pure mapping of Intervals.icu wellness records into Peakfade daily values.
// Intervals.icu field names live here and in constants.js only. One record per
// local date (its id); all units metric.
import { WELLNESS_FIELDS } from './constants.js';
import { INTERVALS_SOURCE_ID, INTERVALS_SDNN_SOURCE_ID } from './core.js';

const DATE=/^\d{4}-\d{2}-\d{2}$/;
export const validDate=d=>typeof d==='string'&&DATE.test(d)&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
export const addDays=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const num=v=>typeof v==='number'&&Number.isFinite(v);
// A record's updated time as ISO text: ISO date-times (a missing offset is UTC)
// or epoch milliseconds. Anything else is null, and the values are compared instead.
export function revision(value){
  if(typeof value==='string'&&value.length<=40){
    const t=Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(value)||!value.includes('T')?value:value+'Z');
    if(Number.isFinite(t))return new Date(t).toISOString();
  }
  if(num(value)&&value>0&&value<8.64e15)return new Date(value).toISOString();
  return null;
}
// Slots: one value per source and measurement. hrv is rMSSD; hrvSDNN is SDNN in
// its own source and never becomes rMSSD. Bounds follow the Garmin mapping and the
// existing 20-400 kg weight rule; sleepSecs 0 or missing is no sleep value.
export const SLOTS=Object.freeze([
  {field:'weight',source_id:INTERVALS_SOURCE_ID,metric:'weight',unit:'kg',hrv_type:null,valid:v=>v>=20&&v<=400,original:v=>[v,'kg'],value:v=>v},
  {field:'restingHR',source_id:INTERVALS_SOURCE_ID,metric:'resting_hr',unit:'bpm',hrv_type:null,valid:v=>v>=1&&v<=300,original:v=>[v,'bpm'],value:v=>v},
  {field:'hrv',source_id:INTERVALS_SOURCE_ID,metric:'hrv',unit:'ms',hrv_type:'RMSSD',valid:v=>v>=1&&v<=1000,original:v=>[v,'ms'],value:v=>v},
  {field:'hrvSDNN',source_id:INTERVALS_SDNN_SOURCE_ID,metric:'hrv',unit:'ms',hrv_type:'SDNN',valid:v=>v>=1&&v<=1000,original:v=>[v,'ms'],value:v=>v},
  {field:'sleepSecs',source_id:INTERVALS_SOURCE_ID,metric:'sleep_hours',unit:'h',hrv_type:null,valid:v=>v>0&&v<=86400,original:v=>[v,'s'],value:v=>v/3600},
]);
export const slotKey=(source_id,metric)=>source_id+'|'+metric;
// The allowlist step: only WELLNESS_FIELDS survive, before anything is compared or stored.
export function keepRecord(record){
  if(!record||typeof record!=='object'||Array.isArray(record))return null;
  return Object.fromEntries(WELLNESS_FIELDS.filter(k=>Object.hasOwn(record,k)).map(k=>[k,record[k]]));
}
// One record -> {date, revision, values (valid slots), empty (slots without a
// valid value), counters}. A record for a day after today is skipped.
export function mapRecord(record,{today}){
  const kept=keepRecord(record);
  if(!kept||!validDate(kept.id))return {date:null,revision:null,values:[],empty:[],counters:['skipped:invalid_date']};
  if(today&&kept.id>today)return {date:kept.id,revision:null,values:[],empty:[],counters:['skipped:future_date']};
  const values=[],empty=[],counters=[];
  for(const slot of SLOTS){
    const raw=kept[slot.field],key=slotKey(slot.source_id,slot.metric);
    if(raw==null){empty.push(key);continue;}
    if(!num(raw)||!slot.valid(raw)){empty.push(key);counters.push('out_of_range:'+slot.field);continue;}
    const [original_value,original_unit]=slot.original(raw);
    values.push({key,source_id:slot.source_id,metric:slot.metric,value:slot.value(raw),unit:slot.unit,original_value,original_unit,hrv_type:slot.hrv_type});
  }
  return {date:kept.id,revision:revision(kept.updated),values,empty,counters};
}
const same=(a,b)=>['value','unit','original_value','original_unit','hrv_type'].every(k=>(a[k]??null)===(b[k]??null));
// Compare one pulled record with the stored Intervals.icu values of that day.
// All of a day's values come from one record, so a record older than any value
// stored for that day is a stale copy and changes nothing (not even a slot that
// was removed meanwhile); the same revision is unchanged; otherwise values that
// differ are written and slots that no longer hold a valid value are removed.
export function planRecord(mapped,stored){
  const plan={upserts:[],deletes:[],unchanged:0,stale:0};
  if(!mapped.date)return plan;
  const latest=stored.reduce((max,row)=>(row.provider_revision??'')>max?row.provider_revision:max,'');
  if(mapped.revision&&latest>mapped.revision){plan.stale=Math.max(1,mapped.values.length);return plan;}
  const byKey=new Map(stored.map(row=>[slotKey(row.source_id,row.metric),row]));
  const newer=row=>!mapped.revision||!row.provider_revision||mapped.revision>row.provider_revision;
  for(const v of mapped.values){
    const old=byKey.get(v.key);
    if(old&&old.provider_revision&&mapped.revision&&old.provider_revision>mapped.revision){plan.stale++;continue;}
    if(old&&(old.provider_revision===mapped.revision&&mapped.revision||same(old,v))){plan.unchanged++;continue;}
    plan.upserts.push({...v,old:old??null});
  }
  for(const key of mapped.empty){
    const old=byKey.get(key);
    if(old&&newer(old))plan.deletes.push(old);
  }
  return plan;
}
