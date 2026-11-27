// Garmin work inside the existing one-minute retention invocation, with its
// own fixed subrequest budget. Nothing runs while GARMIN_ENABLED is false.
import { subrequestBudget } from '../reminders.js';
import { GARMIN_LIMITS, garminConfig, tokensConfigured, permissionState } from './core.js';
import { GARMIN_URLS } from './constants.js';
import { open, seal, tokenAad } from './tokens.js';
import { processUser, permissionStatus, releaseHeldStatements } from './push.js';
import { accessToken, checkPermissions, logPermissionCheck, logLine, CALLBACK_CHECKS } from './connection.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const day=at=>new Date(at).toISOString().slice(0,10);

export function retentionStatements(db,at){
  const rows=GARMIN_LIMITS.batchRows;
  return [
    // Count, then drop deliveries that could not be processed within 7 days.
    stmt(db,`INSERT INTO garmin_push_stats(day,summary_type,counter,count) SELECT ?,summary_type,'dropped_after_retries',COUNT(*) FROM
      (SELECT summary_type FROM garmin_pending WHERE received_at<=? ORDER BY received_at LIMIT ?) GROUP BY summary_type
      ON CONFLICT(day,summary_type,counter) DO UPDATE SET count=count+excluded.count`,day(at),at-GARMIN_LIMITS.pendingMaxAgeMs,rows),
    stmt(db,'DELETE FROM garmin_pending WHERE id IN (SELECT id FROM garmin_pending WHERE received_at<=? ORDER BY received_at LIMIT ?)',at-GARMIN_LIMITS.pendingMaxAgeMs,rows),
    stmt(db,'DELETE FROM garmin_summaries WHERE rowid IN (SELECT rowid FROM garmin_summaries INDEXED BY garmin_summaries_age WHERE received_at<=? ORDER BY received_at LIMIT ?)',at-GARMIN_LIMITS.summaryMaxAgeMs,rows),
    stmt(db,'DELETE FROM garmin_oauth_requests WHERE id IN (SELECT id FROM garmin_oauth_requests WHERE expires_at<=? ORDER BY expires_at LIMIT ?)',at,rows),
    stmt(db,'DELETE FROM garmin_deregistrations WHERE id IN (SELECT id FROM garmin_deregistrations WHERE expires_at<=? LIMIT ?)',at,rows),
    stmt(db,'DELETE FROM garmin_push_stats WHERE rowid IN (SELECT rowid FROM garmin_push_stats WHERE day<? LIMIT ?)',day(at-GARMIN_LIMITS.statsDays*86400000),rows),
    // The Garmin user ID is kept only until Garmin confirms, or at most 7 days.
    stmt(db,`UPDATE garmin_connections SET garmin_user_id=NULL WHERE user_id IN (SELECT user_id FROM garmin_connections WHERE status='disconnected'
      AND garmin_user_id IS NOT NULL AND disconnected_at<=? LIMIT ?)`,at-GARMIN_LIMITS.outboxMs,rows),
  ];
}

async function outboxStep(db,fetcher,config,at){
  const row=await stmt(db,'SELECT * FROM garmin_deregistrations WHERE next_attempt_at<=? AND expires_at>? ORDER BY next_attempt_at LIMIT 1',at,at).first();
  if(!row)return 'idle';
  let refresh;try{refresh=await open(config,{ct:row.refresh_ct,iv:row.refresh_iv,key_id:row.key_id},tokenAad(row.garmin_user_id,'refresh'));}catch{refresh=null;}
  if(!refresh){await stmt(db,'DELETE FROM garmin_deregistrations WHERE id=?',row.id).run();return 'unreadable';}
  const response=await fetcher(GARMIN_URLS.token,{method:'POST',redirect:'manual',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},
    body:new URLSearchParams({grant_type:'refresh_token',refresh_token:refresh,client_id:config.clientId,client_secret:config.clientSecret}).toString()}).catch(()=>null);
  const body=response?.ok?await response.json().catch(()=>null):null;
  // A refused refresh token means Garmin's access has already ended.
  if(response&&(response.status===400||response.status===401)){await stmt(db,'DELETE FROM garmin_deregistrations WHERE id=?',row.id).run();return 'ended';}
  if(!body?.access_token){await stmt(db,'UPDATE garmin_deregistrations SET attempts=attempts+1,next_attempt_at=? WHERE id=?',at+3600000,row.id).run();return 'retry';}
  const kept=typeof body.refresh_token==='string'?await seal(config,body.refresh_token,tokenAad(row.garmin_user_id,'refresh')):null;
  const done=await fetcher(GARMIN_URLS.registration,{method:'DELETE',redirect:'manual',headers:{Authorization:`Bearer ${body.access_token}`}}).catch(()=>null);
  if(done&&done.status>=200&&done.status<300){await stmt(db,'DELETE FROM garmin_deregistrations WHERE id=?',row.id).run();return 'deregistered';}
  await stmt(db,'UPDATE garmin_deregistrations SET attempts=attempts+1,next_attempt_at=?,key_id=COALESCE(?,key_id),refresh_ct=COALESCE(?,refresh_ct),refresh_iv=COALESCE(?,refresh_iv) WHERE id=?',
    at+3600000,kept?.key_id??null,kept?.ct??null,kept?.iv??null,row.id).run();
  return 'retry';
}

// One due recheck of a connection whose permissions are unconfirmed. The claim
// counts the attempt before any Garmin call, so calls stay bounded even if a write
// fails. Then: settle on a valid non-empty answer, else wait for the next slot, or
// apply the existing Paused after the last one. Up to 7 subrequests: claim, access
// token (1, or 4 with a refresh), Garmin, one write.
const RECHECK_COST=7,MAX_CHECKS=CALLBACK_CHECKS+GARMIN_LIMITS.permissionRecheckMs.length;
async function recheckStep(db,fetcher,config,at,log){
  const due=`json_extract(permissions_json,'$.unconfirmed.next_check_at')`;
  const row=(await stmt(db,`UPDATE garmin_connections SET permissions_json=json_set(permissions_json,'$.unconfirmed.attempts',COALESCE(json_extract(permissions_json,'$.unconfirmed.attempts'),0)+1,
    '$.unconfirmed.next_check_at',?) WHERE user_id=(SELECT user_id FROM garmin_connections WHERE status IN ('active','paused') AND ${due}<=? ORDER BY ${due} LIMIT 1)
    RETURNING user_id,connected_at,permissions_json`,at+GARMIN_LIMITS.leaseMs,at).all()).results[0];
  if(!row)return 'idle';
  const attempt=permissionState(row.permissions_json).unconfirmed.attempts,same=[row.user_id,row.permissions_json];
  const token=attempt<=MAX_CHECKS?await accessToken(db,config,row.user_id,{fetcher,at}):null;
  const check=token?await checkPermissions(fetcher,token):{outcome:'failed',http:'none',permissions:[]};
  const next=GARMIN_LIMITS.permissionRecheckMs.map(ms=>row.connected_at+ms).find(t=>t>at);
  const result=check.outcome==='ok'?'settled':next===undefined||attempt>=MAX_CHECKS?'paused':'recheck';
  if(result==='recheck')await stmt(db,'UPDATE garmin_connections SET permissions_json=? WHERE user_id=? AND permissions_json=?',JSON.stringify({unconfirmed:{attempts:attempt,next_check_at:next}}),...same).run();
  else{
    const permissions=check.outcome==='failed'?[]:check.permissions;
    await db.batch([...releaseHeldStatements(db,row.user_id,permissions,at,same),
      stmt(db,`UPDATE garmin_connections SET permissions_json=?,status=CASE WHEN status IN ('active','paused') THEN ? ELSE status END,version=version+1,updated_at=? WHERE user_id=? AND permissions_json=?`,
        JSON.stringify(permissions),permissionStatus(permissions,'active'),at,...same)]);
  }
  logPermissionCheck(log,'maintenance',attempt,check,result);
  return result;
}

export async function runGarminMaintenance(env,{now=Date.now,fetcher=(...args)=>fetch(...args),log=logLine}={}){
  const at=now(),config=garminConfig(env),report={retention:false,processed:0,outbox:'skipped',recheck:'skipped',refreshed:0};
  const budget=subrequestBudget(env.DB,fetcher,GARMIN_LIMITS.maintenanceBudget);
  const run=async(size,work)=>{const r=budget.reserve(size);if(!r)return null;try{return await work(r.db,r.fetcher);}catch{return null;}finally{r.release();}};
  report.retention=!!await run(1,db=>db.batch(retentionStatements(db,at)));
  // Retry due deliveries: one user costs up to 5 D1 calls, plus 1 for the backoff write on failure.
  const due=await run(1,db=>stmt(db,'SELECT DISTINCT user_id FROM garmin_pending WHERE next_attempt_at<=? LIMIT 1',at).all());
  for(const r of due?.results??[]){const done=await run(6,db=>processUser(db,r.user_id,{now}));report.processed+=done?.processed??0;}
  if(tokensConfigured(config)){
    report.outbox=await run(4,(db,f)=>outboxStep(db,f,config,at))??'skipped';
    // A new connection whose permissions are unconfirmed (settled ones cost one D1 read, no Garmin call).
    report.recheck=await run(RECHECK_COST,(db,f)=>recheckStep(db,f,config,at,log))??'skipped';
    const stale=await run(1,db=>stmt(db,`SELECT t.user_id FROM garmin_tokens t JOIN garmin_connections c ON c.user_id=t.user_id WHERE c.status IN ('active','paused')
      AND t.refresh_expires_at<=? AND (t.refresh_lease_until IS NULL OR t.refresh_lease_until<=?) ORDER BY t.refresh_expires_at LIMIT ?`,at+GARMIN_LIMITS.keepAliveMs,at,GARMIN_LIMITS.keepAlivePerRun).all());
    for(const r of stale?.results??[]){const token=await run(4,(db,f)=>accessToken(db,config,r.user_id,{fetcher:f,at,force:true}));if(token)report.refreshed++;}
  }
  return report;
}
