// Same C/D fixture and CPU subtraction as the predecessor benchmark.
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { mcpFixture,NOW } from '../test/mcp-fixtures.mjs';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';
import { seedDailyHistory } from '../test/api-import-round2-fixtures.mjs';
const output=process.argv[2];if(!output)throw Error('Supply an authorized evidence output path.');
const cases=[['daily','get_daily_insight',{}],['month','get_period_insight',{from:'2026-10-01',to:'2026-10-31'}],['year','get_period_insight',{from:'2025-11-17',to:'2026-11-16'}],['week','get_period_insight',{from:'2026-11-10',to:'2026-11-16'}],['waiting','get_waiting_doses',{}],['export','export_records',{}],['changes','get_changes',{}],['changes_distinct_times','get_changes',{}]];
const measurements=[];
for(const [name,tool,args] of cases){
  const samples=[];let example;
  for(let run=0;run<4;run++){
    const f=await mcpFixture();
    try{
      populateDense(f.db.sqlite,'owner',NOW);seedDailyHistory(f.db,{days:365});const c=await f.connect({bits:['can_read','can_write','can_delete']});
      let cursor;
      if(name.startsWith('changes')){
        cursor=(await f.tool(c.access_token,tool,{}, {modern:true})).body.result.structuredContent.next_cursor;
        const insert=f.db.sqlite.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights','[\"weights\"]','shared')");
        for(let i=0;i<1775;i++)insert.run('retained-'+i,NOW-(name.endsWith('times')?i*1000:0));
        f.db.sqlite.exec("UPDATE api_subject_state SET position=(SELECT MAX(seq) FROM api_changes),revision=revision+1");
      }
      let statements=0,batches=0,batch_statements=0,returned_rows=0;const prepare=f.db.prepare,batch=f.db.batch;
      f.db.prepare=query=>{const s=prepare(query);for(const method of ['first','all','run']){const fn=s[method];s[method]=async()=>{statements++;const r=await fn();returned_rows+=method==='first'?(r?1:0):r.results?.length??0;return r;};}return s;};
      f.db.batch=async rows=>{batches++;batch_statements+=rows.length;return batch(rows);};
      const written=f.db.sqlite.prepare('SELECT total_changes() n').get().n,meter=sqliteCpuMeter(f.db.sqlite),cpu=process.cpuUsage(),calls=[];
      do{
        const start=process.cpuUsage(),sqlStart=meter.read().sqlite_cpu_ms,r=await f.tool(c.access_token,tool,{...args,...(cursor?{cursor}:{})},{modern:true}),delta=process.cpuUsage(start);
        assert.equal(r.status,200);assert.equal(r.body.result?.isError,false,r.text);const s=r.body.result.structuredContent;
        assert.deepEqual(JSON.parse(r.body.result.content[0].text.split('\n')[0]),s);
        const sample={response_bytes:Buffer.byteLength(r.text),structured_bytes:Buffer.byteLength(JSON.stringify(s)),data_bytes:Buffer.byteLength(JSON.stringify(s.data??{events:s.events,event_types:s.event_types})),cpu_ms:(delta.user+delta.system)/1000,worker_cpu_estimate_ms:Math.max(0,(delta.user+delta.system)/1000-(meter.read().sqlite_cpu_ms-sqlStart)),oversized:!!s.oversized_items?.length};
        if(!sample.oversized)assert.ok(sample.response_bytes<=100000);
        calls.push(sample);if(!example&&['daily','month'].includes(name))example=s;
        cursor=tool==='get_changes'?(s.has_more?s.next_cursor:null):s.next_cursor;
        if(calls.length%70===0)f.set(f.now()+60000);assert.ok(calls.length<1000);
      }while(cursor);
      const delta=process.cpuUsage(cpu),sqlite=meter.read(),total=(delta.user+delta.system)/1000;
      samples.push({warmup:run===0,calls:calls.length,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,binding_calls:batches+statements-batch_statements,statements,returned_rows,logical_rows_written:f.db.sqlite.prepare('SELECT total_changes() n').get().n-written,response_bytes:calls.reduce((n,r)=>n+r.response_bytes,0),structured_bytes:calls.reduce((n,r)=>n+r.structured_bytes,0),maximum_response_bytes:Math.max(...calls.map(r=>r.response_bytes)),maximum_data_bytes:Math.max(...calls.map(r=>r.data_bytes)),maximum_call_worker_cpu_ms:Math.max(...calls.map(r=>r.worker_cpu_estimate_ms)),per_call_worker_cpu_ms:calls.map(r=>r.worker_cpu_estimate_ms),oversized_pages:calls.filter(r=>r.oversized).length});
    }finally{f.db.close();}
  }
  measurements.push({name,tool,args,samples,example});console.log(name,JSON.stringify(samples.slice(1)));
  writeFileSync(output,JSON.stringify({runtime:process.version,fixture:{days:730,weights:731,check_ins:731,doses:316,plans:4,imported_days:365,retained_metric_audit:1825,feed_events:1775},method:'One warmup, three fresh-fixture samples. Full traversals. Process CPU minus native SQLite, including inseparable native row materialization; not live Worker CPU or D1 scanned/billed rows.',measurements},null,2)+'\n');
}
