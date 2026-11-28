// Same C/D method: total process CPU minus timed native SQLite calls.
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { registrationFixture } from '../test/oauth-registration-fixtures.mjs';
import { NOW } from '../test/oauth-fixtures.mjs';
import { seedDailyHistory } from '../test/api-import-round2-fixtures.mjs';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';
const output=process.argv[2];if(!output)throw Error('Supply an authorized evidence output path.');
const OPEN='https://assistant.example.net/oauth/callback';
const cases=[
  {name:'registration accepted basic',setup:async f=>()=>f.register(),status:201},
  {name:'registration refused metadata, not logged',setup:async f=>()=>f.register({token_endpoint_auth_method:'unsupported'}),status:400},
  {name:'registration refused redirect, logged',setup:async f=>()=>f.register({redirect_uris:['http://unreviewed.example.test/callback']}),status:400},
  {name:'registration logged at full log cap',setup:async f=>{for(let i=0;i<100;i++)f.db.sqlite.prepare("INSERT INTO api_oauth_refused(occurred_at,redirect_uris_json) VALUES(?,'[]')").run(NOW);return ()=>f.register({redirect_uris:['http://unreviewed.example.test/callback']});},status:400},
  {name:'registration accepted with expired backlog',setup:async f=>{for(let i=0;i<128;i++)f.db.sqlite.prepare("INSERT INTO api_oauth_registrations VALUES(?,'https://mistral.ai','none',NULL,'[]',?,?)").run('pfd_'+i.toString(16).padStart(64,'0'),NOW-86400000,NOW);return ()=>f.register();},status:201},
  // oauth-open-1: an unverified app, alone and at both caps with every registration old enough to make room.
  {name:'unverified registration accepted',setup:async f=>()=>f.register({redirect_uris:[OPEN]}),status:201},
  {name:'unverified registration at both caps',setup:async f=>{const insert=f.db.sqlite.prepare("INSERT INTO api_oauth_registrations VALUES(?,'unverified:','none',NULL,?,?,?)");for(let i=0;i<2048;i++)insert.run('pfd_'+i.toString(16).padStart(64,'0'),JSON.stringify([OPEN]),NOW-7200000,i<256?NOW+86400000-7200000:null);return ()=>f.register({redirect_uris:[OPEN]});},status:201},
  {name:'unverified consent GET',setup:async f=>{const r=(await f.register({redirect_uris:[OPEN]})).body;return ()=>f.begin({client_id:r.client_id,redirect_uri:OPEN});},status:200},
];
for(const method of ['none','client_secret_basic','client_secret_post']){
  cases.push({name:method+' consent GET',status:200,setup:async f=>{const r=(await f.register({token_endpoint_auth_method:method})).body;return ()=>f.begin({client_id:r.client_id,redirect_uri:r.redirect_uris[0]});}});
  cases.push({name:method+' consent POST',status:303,setup:async f=>{const r=(await f.register({token_endpoint_auth_method:method})).body,page=await f.begin({client_id:r.client_id,redirect_uri:r.redirect_uris[0]});return ()=>f.submit(page);}});
  cases.push({name:method+' code exchange',status:200,setup:async f=>{const r=(await f.register({token_endpoint_auth_method:method})).body,c=await f.consent({query:{client_id:r.client_id,redirect_uri:r.redirect_uris[0]}});return ()=>f.dcrExchange(r,c.code);}});
  cases.push({name:method+' refresh',status:200,setup:async f=>{const r=(await f.register({token_endpoint_auth_method:method})).body,c=await f.dcrConnect(r);return ()=>f.dcrRefresh(r,c.refresh_token);}});
}
const measurements=[];
for(const row of cases){const samples=[];let warmup;
  for(let run=0;run<4;run++){
    const f=await registrationFixture(),sql=f.db.sqlite;populateDense(sql,'owner',NOW);seedDailyHistory(f.db,{days:365});f.pin('Mistral');
    const insert=sql.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights','[\"weights\"]','shared')");for(let i=0;i<1775;i++)insert.run('retained-'+i,NOW-i*1000);
    const execute=await row.setup(f);let queries=0,batches=0,batch_statements=0,returned_rows=0;const prepare=f.db.prepare,batch=f.db.batch;
    f.db.prepare=query=>{const s=prepare(query);for(const method of ['first','all','run']){const original=s[method];s[method]=async()=>{queries++;const result=await original();returned_rows+=method==='first'?(result?1:0):result.results?.length??0;return result;};}return s;};
    f.db.batch=async statements=>{batches++;batch_statements+=statements.length;return batch(statements);};
    const before=sql.prepare('SELECT total_changes() n').get().n,meter=sqliteCpuMeter(sql),cpu=process.cpuUsage(),wall=performance.now();
    const result=await execute(),delta=process.cpuUsage(cpu),sqlite=meter.read(),total=(delta.user+delta.system)/1000;
    assert.equal(result.status,row.status,row.name+': '+result.text);
    const sample={status:result.status,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:performance.now()-wall,
      queries,batches,batch_statements,binding_calls:batches+queries-batch_statements,returned_rows,logical_rows_written:sql.prepare('SELECT total_changes() n').get().n-before,bytes:Buffer.byteLength(result.text)};
    if(run)samples.push(sample);else warmup=sample;f.db.close();
  }
  measurements.push({name:row.name,warmup,samples});console.log(row.name+': '+samples.map(s=>s.worker_cpu_estimate_ms.toFixed(2)).join(', ')+' estimated Worker ms');
}
writeFileSync(output,JSON.stringify({runtime:process.version,fixture:{dense_days:730,manual_weights:731,check_ins:731,doses:316,plans:4,retained_feed:1775,imported_days:365,metrics_per_day:5,retained_metric_audit:1825},
  note:'One warmup and three fresh-fixture samples. Includes parsing, serialization, crypto and instrumented D1 shim. Subtracts native SQLite and inseparable row materialization. Not live Worker CPU, latency or scanned/billed D1 rows. No network.',measurements},null,2)+'\n');
