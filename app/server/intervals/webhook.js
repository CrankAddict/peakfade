// Intervals.icu webhooks (193a): POST https://api.peakfade.com/intervals/webhook, on the
// API host outside the Access gate like /garmin/push/*. A delivery is a trigger, not data:
// it marks the named connections' days for a re-read, and the normal wellness read (the
// one the daily check uses) fetches them, so stale, duplicate or out-of-order payloads
// change nothing by themselves. Payload contents are never stored or logged.
//
// Payload (Intervals.icu API integration cookbook, forum.intervals.icu/t/80090, read 22 Nov 2026):
// {"secret":"...","events":[{"athlete_id":"...","type":"...","timestamp":"...",...}]}.
// Intervals.icu refires a non-2xx answer with backoff and once retried after a 204, so
// every checked payload gets a bare 200, unknown athletes and event types included.
import { subrequestBudget } from '../reminders.js';
import { logUnexpected } from '../error-log.js';
import { INTERVALS_LIMITS, intervalsConfig, intervalsConfigured } from './core.js';
import { validDate } from './mapping.js';
import { markStatement, claimConnection, syncConnection } from './sync.js';
import { missingTables } from './data.js';

export const WEBHOOK_PATH='/intervals/webhook';
export const WEBHOOK_TYPES=Object.freeze({wellness:'WELLNESS_UPDATED',scope:'APP_SCOPE_CHANGED'});
const ATHLETE=/^[A-Za-z0-9_-]{1,64}$/;
const bare=(status,headers={})=>new Response(null,{status,headers:{'Cache-Control':'no-store',...headers}});

// Constant time: both values are hashed to 32 bytes first, so the comparison takes the
// same steps whatever the given value's length or where it differs.
const encoder=new TextEncoder();
export async function sameSecret(given,expected){
  if(typeof given!=='string'||typeof expected!=='string'||!expected)return false;
  const [a,b]=await Promise.all([given.slice(0,4096),expected].map(value=>crypto.subtle.digest('SHA-256',encoder.encode(value))));
  const x=new Uint8Array(a),y=new Uint8Array(b);let diff=given.length>4096?1:0;
  for(let i=0;i<x.length;i++)diff|=x[i]^y[i];
  return diff===0;
}

// Reads at most max bytes, also without a Content-Length.
async function readLimited(request,max){
  const declared=Number(request.headers.get('Content-Length'));
  if(Number.isFinite(declared)&&declared>max)return null;
  const reader=request.body?.getReader?.();if(!reader)return '';
  const chunks=[];let size=0;
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;if(size>max){await reader.cancel().catch(()=>{});return null;}
    chunks.push(value);
  }
  const all=new Uint8Array(size);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.byteLength;}
  return new TextDecoder().decode(all);
}

// WELLNESS_UPDATED's own fields are not documented. Any YYYY-MM-DD value in the event
// (a wellness record's id is its date) marks from the earliest such day; none marks the
// last 3 days. The values themselves are never used.
function earliestDay(event){
  let earliest=null,seen=0;
  const visit=(value,depth)=>{
    if(++seen>500||depth>3)return;
    if(typeof value==='string'){if(value.length===10&&validDate(value)&&(!earliest||value<earliest))earliest=value;return;}
    if(Array.isArray(value)){for(const item of value.slice(0,100))visit(item,depth+1);return;}
    if(value&&typeof value==='object')for(const [key,item] of Object.entries(value).slice(0,100))if(depth>0||!['athlete_id','type','timestamp'].includes(key))visit(item,depth+1);
  };
  visit(event,0);
  return earliest;
}
// One mark per athlete: WELLNESS_UPDATED marks its days, APP_SCOPE_CHANGED the last 3 days,
// so its pull re-checks the access through the normal read (a 403 ends the connection with
// the scope reason). Other types and malformed events are ignored.
export function webhookMarks(events){
  const marks=new Map();
  if(!Array.isArray(events))return marks;
  for(const event of events.slice(0,INTERVALS_LIMITS.webhookMaxEvents)){
    if(!event||typeof event!=='object'||Array.isArray(event))continue;
    const athlete=typeof event.athlete_id==='string'||Number.isSafeInteger(event.athlete_id)?String(event.athlete_id):'';
    if(!ATHLETE.test(athlete))continue;
    const from=event.type===WEBHOOK_TYPES.wellness?earliestDay(event):event.type===WEBHOOK_TYPES.scope?null:undefined;
    if(from===undefined)continue;
    const days=[marks.get(athlete)?.from,from].filter(Boolean).sort();
    marks.set(athlete,{athlete,from:days[0]??null});
  }
  return marks;
}

// Right after answering: up to 2 of the marked connections are pulled inside the same
// fixed budget; the rest stay marked for the scheduled run (or a later webhook).
async function pullMarked(budget,uids,{config,now}){
  const results=[];
  for(const uid of uids.slice(0,INTERVALS_LIMITS.webhookSyncs)){
    const r=budget.reserve(INTERVALS_LIMITS.syncCost);if(!r)break;
    try{
      const at=now(),claim=await claimConnection(r.db,uid,at);
      results.push(claim?await syncConnection(r.db,uid,{fetcher:r.fetcher,config,at,lease:claim.lease}):{result:'busy'});
    }catch{results.push({result:'error'});}finally{r.release();}
  }
  return results;
}

export async function handleIntervalsWebhook(request,env,{now=Date.now,defer=work=>work,fetcher=(...args)=>fetch(...args)}={}){
  if(request.method!=='POST')return bare(405,{Allow:'POST'});
  const config=intervalsConfig(env);
  // Fail closed: without the secret no delivery can be checked.
  if(!config.webhookSecret||!env.DB)return bare(503);
  if(!(request.headers.get('Content-Type')??'').toLowerCase().startsWith('application/json'))return bare(415);
  const raw=await readLimited(request,INTERVALS_LIMITS.webhookMaxBytes).catch(()=>undefined);
  if(raw===null)return bare(413);
  if(raw===undefined)return bare(400);
  // Optional: the Webhook Authorization Header value set in the Intervals.icu app.
  if(config.webhookAuth&&!await sameSecret(request.headers.get('Authorization')??'',config.webhookAuth))return bare(401);
  let body;try{body=JSON.parse(raw);}catch{return bare(400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||!await sameSecret(body.secret,config.webhookSecret))return bare(403);
  const marks=[...webhookMarks(body.events).values()];
  if(!marks.length)return bare(200);
  const budget=subrequestBudget(env.DB,fetcher,INTERVALS_LIMITS.webhookBudget),mark=budget.reserve(1);
  let uids;
  // A D1 failure (or 0031 missing) answers 503, so Intervals.icu sends the delivery again.
  try{uids=(await markStatement(mark.db,marks,now()).all()).results.map(row=>row.user_id);}
  catch(error){if(!missingTables(error))logUnexpected(error,{where:'intervals_webhook'});return bare(503);}
  finally{mark.release();}
  if(uids.length&&intervalsConfigured(config))
    defer(pullMarked(budget,uids,{config,now}).catch(error=>{logUnexpected(error,{where:'intervals_webhook',task:'pull'});return [];}));
  return bare(200);
}
