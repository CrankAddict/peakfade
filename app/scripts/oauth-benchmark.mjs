// Offline C/D method: total process CPU minus timed native SQLite calls.
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { oauthFixture,NOW,CLIENT } from '../test/oauth-fixtures.mjs';
import { seedDailyHistory } from '../test/api-import-round2-fixtures.mjs';
import { writeFixture } from '../test/api-write-fixtures.mjs';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';
import { createApp } from '../server/worker.js';
import { sessionCookie } from '../server/own-login.js';
import { renderKeySettings,keyUIState } from '../public/lib/api-keys-ui.js';
const output=process.argv[2];if(!output)throw Error('Supply an authorized evidence output path.');
const cases=[
  {name:'protected resource discovery',setup:async f=>()=>f.send('/.well-known/oauth-protected-resource/mcp'),status:200},
  {name:'authorization server discovery',setup:async f=>()=>f.send('/.well-known/oauth-authorization-server'),status:200},
  {name:'authorize CIMD miss',setup:async f=>()=>f.begin(),status:200},
  {name:'authorize CIMD hit',setup:async f=>{await f.begin();return ()=>f.begin();},status:200},
  {name:'consent submit',setup:async f=>{const p=await f.begin();return ()=>f.submit(p);},status:303},
  {name:'code exchange',setup:async f=>{const c=await f.consent();return ()=>f.exchange(c.code);},status:200},
  {name:'refresh',setup:async f=>{const c=await f.connect();return ()=>f.refresh(c.refresh_token);},status:200},
  {name:'revocation',setup:async f=>{const c=await f.connect();return ()=>f.send('/oauth/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:CLIENT,token:c.refresh_token})});},status:200},
  {name:'MCP valid',setup:async f=>{const c=await f.connect();return ()=>f.mcp(c.access_token);},status:200},
  {name:'MCP expired',setup:async f=>{const c=await f.connect();f.set(NOW+900000);return ()=>f.mcp(c.access_token);},status:401},
  {name:'MCP insufficient scope',setup:async f=>{const c=await f.connect();f.db.sqlite.exec('UPDATE api_grants SET can_read=0,version=version+1');return ()=>f.mcp(c.access_token);},status:403},
  {name:'Settings eight connections and one key',setup:async f=>{for(let i=0;i<8;i++)await f.connect();await f.key();const app=createApp({now:f.now});return async()=>{const r=await app.fetch(new Request('https://app.peakfade.com/api/access-grants',{headers:{Cookie:sessionCookie(f.sessions.owner)}}),f.env);return {status:r.status,body:await r.json()};};},status:200},
];
const measurements=[];let clientSamples=[];
for(const row of cases){const samples=[];let warmup;
  for(let run=0;run<4;run++){
    const f=await oauthFixture(undefined,{base:writeFixture()}),sql=f.db.sqlite;populateDense(sql,'owner',NOW);seedDailyHistory(f.db,{days:365});
    const insert=sql.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights','[\"weights\"]','shared')");for(let i=0;i<1775;i++)insert.run('retained-'+i,NOW-i*1000);
    const execute=await row.setup(f);let queries=0,batches=0,batch_statements=0,returned_rows=0;const prepare=f.db.prepare,batch=f.db.batch;
    f.db.prepare=query=>{const s=prepare(query);for(const method of ['first','all','run']){const original=s[method];s[method]=async()=>{queries++;const result=await original();returned_rows+=method==='first'?(result?1:0):result.results?.length??0;return result;};}return s;};
    f.db.batch=async statements=>{batches++;batch_statements+=statements.length;return batch(statements);};
    const before=sql.prepare('SELECT total_changes() n').get().n,meter=sqliteCpuMeter(sql),cpu=process.cpuUsage(),wall=performance.now();
    const result=await execute(),delta=process.cpuUsage(cpu),sqlite=meter.read(),total=(delta.user+delta.system)/1000;
    assert.equal(result.status,row.status,row.name+': '+JSON.stringify(result.body));
    const sample={status:result.status,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:performance.now()-wall,
      queries,batches,batch_statements,binding_calls:batches+queries-batch_statements,returned_rows,logical_rows_written:sql.prepare('SELECT total_changes() n').get().n-before,bytes:Buffer.byteLength(JSON.stringify(result.body))};
    if(run)samples.push(sample);else warmup=sample;
    if(row.name.startsWith('Settings')){const start=process.cpuUsage(),html=renderKeySettings(keyUIState(result.body),{timezone:'Europe/Copenhagen',time_format:'24'},{now:NOW}),d=process.cpuUsage(start);if(run)clientSamples.push({cpu_ms:(d.user+d.system)/1000,bytes:Buffer.byteLength(html)});}
    f.db.close();
  }
  measurements.push({name:row.name,warmup,samples});console.log(row.name+': '+samples.map(s=>s.worker_cpu_estimate_ms.toFixed(2)).join(', ')+' estimated Worker ms');
}
writeFileSync(output,JSON.stringify({runtime:process.version,fixture:{dense_days:730,manual_weights:731,check_ins:731,doses:316,plans:4,retained_feed:1775,imported_days:365,metrics_per_day:5,retained_metric_audit:1825,settings_connections:8,settings_keys:1},
  note:'One warmup and three fresh-fixture samples. Includes parsing, serialization, mocked fetch and instrumented D1 shim; subtracts native SQLite and inseparable native row materialization. Not live Worker CPU, latency, scanned/billed rows or browser rendering. Existing C dense generator and D daily-history generator are used unchanged.',measurements,client_settings:clientSamples},null,2)+'\n');
assert.ok(measurements.every(m=>m.samples.every(s=>s.worker_cpu_estimate_ms<10)),'A measured route exceeds the 10 ms offline estimate.');
