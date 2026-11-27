// Intervals.icu work inside the existing one-minute retention invocation, with
// its own fixed subrequest budget (no new cron). Nothing runs while INTERVALS_ENABLED is false.
// Switched on (190a): without all four secrets a run makes no subrequest at all, since
// no request can start and no token can be opened. With them, one batch cleans up and
// says whether a revocation or a pull is due, so an idle run (no connections, empty
// tables) is that one D1 batch and no Intervals.icu request. A run before migration
// 0031 fails only inside its own steps (caught), never the retention invocation.
import { subrequestBudget } from '../reminders.js';
import { INTERVALS_LIMITS, intervalsConfig, intervalsConfigured } from './core.js';
import { open, accessAad } from './tokens.js';
import { revokeNow } from './connection.js';
import { syncConnection, claimDue, DUE_SQL } from './sync.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);

export function retentionStatements(db,at){
  const rows=INTERVALS_LIMITS.batchRows;
  return [
    stmt(db,'DELETE FROM intervals_oauth_requests WHERE id IN (SELECT id FROM intervals_oauth_requests WHERE expires_at<=? ORDER BY expires_at LIMIT ?)',at,rows),
    stmt(db,'DELETE FROM intervals_revocations WHERE id IN (SELECT id FROM intervals_revocations WHERE expires_at<=? LIMIT ?)',at,rows),
  ];
}
// Read in the retention batch: the same conditions as revokeStep and claimDue.
export const dueStatement=(db,at)=>stmt(db,`SELECT EXISTS(SELECT 1 FROM intervals_revocations WHERE next_attempt_at<=? AND expires_at>?) AS revocation,
  EXISTS(SELECT 1 FROM intervals_connections WHERE ${DUE_SQL}) AS sync`,at,at,at,at);

// One due revocation: 3 subrequests (read, Intervals.icu, write).
async function revokeStep(db,fetcher,config,at){
  const row=await stmt(db,'SELECT * FROM intervals_revocations WHERE next_attempt_at<=? AND expires_at>? ORDER BY next_attempt_at,id LIMIT 1',at,at).first();
  if(!row)return 'idle';
  let token;try{token=await open(config,{ct:row.access_ct,iv:row.access_iv,key_id:row.key_id},accessAad(row.athlete_id));}catch{token=null;}
  if(!token){await stmt(db,'DELETE FROM intervals_revocations WHERE id=?',row.id).run();return 'unreadable';}
  if(await revokeNow(fetcher,token)){await stmt(db,'DELETE FROM intervals_revocations WHERE id=?',row.id).run();return 'revoked';}
  await stmt(db,'UPDATE intervals_revocations SET attempts=attempts+1,next_attempt_at=? WHERE id=?',at+INTERVALS_LIMITS.outboxRetryMs,row.id).run();
  return 'retry';
}

export async function runIntervalsMaintenance(env,{now=Date.now,fetcher=(...args)=>fetch(...args)}={}){
  const at=now(),config=intervalsConfig(env),report={retention:false,revocation:'skipped',synced:[]};
  const budget=subrequestBudget(env.DB,fetcher,INTERVALS_LIMITS.maintenanceBudget);
  const run=async(size,work)=>{const r=budget.reserve(size);if(!r)return null;try{return await work(r.db,r.fetcher);}catch{return null;}finally{r.release();}};
  if(!intervalsConfigured(config))return report;
  const due=(await run(1,db=>db.batch([...retentionStatements(db,at),dueStatement(db,at)])))?.at(-1)?.results?.[0];
  report.retention=!!due;
  if(!due)return report;
  if(due.revocation)report.revocation=await run(INTERVALS_LIMITS.revokeCost,(db,f)=>revokeStep(db,f,config,at))??'skipped';
  // The first 90-day import of a new connection is due first, then the longest-waiting pulls.
  for(let i=0;due.sync&&i<INTERVALS_LIMITS.syncsPerRun;i++){
    const done=await run(INTERVALS_LIMITS.syncCost,async(db,f)=>{
      const claim=await claimDue(db,at);if(!claim)return {result:'idle'};
      return syncConnection(db,claim.uid,{fetcher:f,config,at,lease:claim.lease});
    });
    if(!done||done.result==='idle')break;
    report.synced.push(done.result);
  }
  return report;
}
