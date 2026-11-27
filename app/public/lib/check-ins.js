import { localDate } from './planner.js';

export const CHECK_IN_WINDOW=15*60*1000;
// Low-to-high wellbeing rating order, separate from button order.
export const CHECK_IN_ROWS=Object.freeze([
  {key:'feeling',label:'Feel',values:['Poor','OK','Good'],choices:['Good','OK','Poor']},
  {key:'hunger',label:'Hunger',values:['strong','some','none'],choices:['none','some','strong']},
  {key:'cravings',label:'Cravings',values:['strong','some','none'],choices:['none','some','strong']},
  {key:'readiness',label:'Readiness',values:['low','ok','high'],choices:['high','ok','low']},
]);
export const ratingLabel=value=>({none:'None',some:'Some',strong:'Strong',low:'Low',ok:'OK',high:'High'})[value]??value;
export const checkInDay=(entry,zone)=>entry.time_not_set?entry.local_date:localDate(Date.parse(entry.occurred_at),zone);
export function activeCheckIn(entries,now,zone) {
  return entries.filter(row=>row.quick&&!row.time_not_set&&
    Date.parse(row.first_saved_at)<=now&&now-Date.parse(row.first_saved_at)<=CHECK_IN_WINDOW)
    .sort((a,b)=>b.first_saved_at.localeCompare(a.first_saved_at)||b.id.localeCompare(a.id))[0]??null;
}
// A draft and its immutable request live only in this window, just like the
// other timed editors. No automatic retry, local storage or offline queue.
export async function saveCheckIn(draft,api,path,method,payload) {
  if(draft.busy)return null;
  draft.pending??={path,method,body:{...payload,request_id:crypto.randomUUID()}};
  draft.busy=true;
  try{
    const request=draft.pending,result=await api(request.path,request.method,request.body);
    draft.pending=null;return result;
  }catch(error){
    if(error.status>=400&&error.status<500)draft.pending=null;
    throw error;
  }finally{draft.busy=false;}
}
