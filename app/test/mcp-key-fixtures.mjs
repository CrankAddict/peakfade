import assert from 'node:assert/strict';
import { mcpFixture } from './mcp-fixtures.mjs';
import { rpcUsage } from './oauth-fixtures.mjs';

export const allRights={can_read:true,can_write:true,can_delete:true};
export const bitsFor=mask=>({can_read:!!(mask&1),can_write:!!(mask&2),can_delete:!!(mask&4)});
export const keyContent=r=>{
  assert.equal(r.status,200,r.text);const result=r.body.result;assert.ok(result?.structuredContent,r.text);
  assert.deepEqual(JSON.parse(result.content[0].text.split('\n')[0]),result.structuredContent);
  assert.equal(result.content[0].text.split('API and AI usage today:').length,2);
  assert.deepEqual(result.structuredContent.usage,rpcUsage(r.body));return result.structuredContent;
};
export const keyOK=r=>{const data=keyContent(r);assert.equal(r.body.result.isError,false,r.text);return data;};
export const keyError=(r,code)=>{const data=keyContent(r);assert.equal(r.body.result.isError,true,r.text);assert.equal(data.error.code,code,r.text);return data;};
// Two independently routed databases share the exact synthetic key, selected
// subjects and feed seed. Neither route sees the other route's mutations.
export async function keyPair(t,setup){
  const f=await mcpFixture(t),g=await mcpFixture(t);setup?.(f);setup?.(g);
  const key=await f.key('owner',{...allRights,name:'Agent test'});
  for(const table of ['api_grants','api_key_secrets','api_grant_subjects','api_access_events','api_subject_state','api_changes']){
    g.db.sqlite.exec(`DELETE FROM ${table}`);
    for(const row of f.rows(table))g.db.sqlite.prepare(`INSERT INTO ${table}(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map(()=>'?').join(',')})`).run(...Object.values(row));
  }
  for(const x of [f,g]){let n=0;x.db.sqlite.function('randomblob',size=>Buffer.alloc(size,++n));}
  return {f,g,key};
}
// Deterministic IDs/IVs only during one awaited test operation. Production
// randomness is restored even if the assertion/operation fails.
export async function deterministic(fn,rest=false){
  const uuid=crypto.randomUUID,random=crypto.getRandomValues;let id=0,iv=0;
  // REST creates its response ID before admission; MCP admits first.
  crypto.randomUUID=()=>{id++;return `00000000-0000-4000-8000-${String(rest&&id<3?3-id:id).padStart(12,'0')}`;};
  crypto.getRandomValues=array=>{array.fill(++iv);return array;};
  try{return await fn();}finally{crypto.randomUUID=uuid;crypto.getRandomValues=random;}
}
// These columns are wall-clock fixture defaults, not observation instants.
// Keep IDs, grant/source identity, attribution, health values and audit JSON.
export const fixtureDefaults=value=>JSON.parse(JSON.stringify(value,(key,v)=>['created_at','updated_at'].includes(key)?undefined:key==='request_id'?'REQUEST':v));
export const receiptIdentity=value=>JSON.parse(JSON.stringify(value,(key,v)=>key==='request_id'?'REQUEST':v));
export function sameStoredRecords(f,g){
  const tables=['jabs','weights','check_ins','side_effects','vials','sites','effect_types','custom_medications','plans','plan_steps','plan_weekdays','occurrence_overrides','pk_overrides','phase_text_overrides','jab_supply_uses','daily_metric_values','metric_sources','metric_preferences','api_health_audit','coach_change_events'];
  for(const table of tables)assert.deepEqual(fixtureDefaults(f.rows(table)),fixtureDefaults(g.rows(table)),table);
}
