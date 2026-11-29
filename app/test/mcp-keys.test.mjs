import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpFixture,intent,NOW } from './mcp-fixtures.mjs';
import { rpcUsage } from './oauth-fixtures.mjs';
import { weight,planned } from './api-write-fixtures.mjs';
import { allRights,keyOK,keyError } from './mcp-key-fixtures.mjs';
import { manageKeys,keySettings } from '../server/api-keys.js';
import { createOAuth } from '../server/oauth.js';
import { createApp } from '../server/worker.js';
import { ISSUER,METADATA } from '../server/oauth-common.js';
import { historyQuery,historyProjection } from '../server/change-history.js';
import { renderKeySettings,keyUIState } from '../public/lib/api-keys-ui.js';
import { allPages } from './mcp-page-fixtures.mjs';

for(const modern of [false,true])test('key MCP one admission, last use and usage in '+(modern?'modern':'legacy'),async t=>{
  const f=await mcpFixture(t),k=await f.key('owner',{...allRights,name:'Agent'});let count=0;
  const counted=async promise=>{const r=await promise;count++;assert.ok([200,202,400,413,415].includes(r.status),r.text);assert.equal(f.rows('api_usage_daily')[0].admitted,count);assert.equal(f.rows('api_usage_daily')[0].attempted,count);assert.equal(f.rows('api_grants')[0].last_used_at,f.now());return r;};
  await counted(f.rpc(k.key,modern?'server/discover':'initialize',modern?{}:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Test',version:'1'}},{modern}));
  if(!modern){const r=await counted(f.rpc(k.key,'notifications/initialized',{}, {notification:true}));assert.equal(r.status,202);assert.equal(r.text,'');}
  await counted(f.rpc(k.key,'tools/list',{}, {modern}));f.set(NOW+1000);
  keyOK(await counted(f.tool(k.key,'get_daily_insight',{}, {modern})));
  const args={type:'weights',action:'create',record:weight,idempotency_key:intent()};
  keyOK(await counted(f.tool(k.key,'save_record',args,{modern})));
  assert.equal(keyOK(await counted(f.tool(k.key,'save_record',args,{modern}))).replayed,true);
  await counted(f.mcp(k.key,{body:'{'}));await counted(f.mcp(k.key,{body:' '.repeat(160*1024+1)}));
  await counted(f.mcp(k.key,{headers:{'Content-Type':'text/plain'}}));
  const settings=await keySettings(f.db,'owner',f.now());assert.equal(settings.grants[0].used,count);assert.equal(settings.grants[0].last_used_at,f.now());
  assert.equal(f.rows('api_health_audit').length,1);assert.equal(f.fetches(),0);
});
test('key selection is strict, invalid credentials do not try both families or disclose secrets',async t=>{
  const f=await mcpFixture(t),k=await f.key(),c=await f.connect();
  const no=await f.rpc(null,'initialize');assert.equal(no.status,401);assert.equal(no.headers.get('WWW-Authenticate'),`Bearer resource_metadata="${METADATA}"`);
  for(const token of ['pfk_bad','pfa_bad','pfr_'+'a'.repeat(64),'unknown',k.key+'x','pfa_'+k.key.slice(4),k.key.replace(/^pfk_/,'pfx_'),k.key.replace(/.$/,'B')]){
    const queries=[],prepare=f.db.prepare;f.db.prepare=sql=>{queries.push(sql);return prepare(sql);};
    const r=await f.mcp(token);f.db.prepare=prepare;assert.equal(r.status,401,r.text);assert.equal(r.body.error,'invalid_token');assert.match(r.headers.get('WWW-Authenticate'),/error="invalid_token"/);
    assert.doesNotMatch(r.text,/pfk_|pfa_|pfr_/);assert.ok(!queries.some(q=>q.includes('FROM api_key_secrets')||q.includes('FROM api_oauth_tokens')));
  }
  for(const [token,forbidden] of [[k.key,'FROM api_oauth_tokens'],[c.access_token,'FROM api_key_secrets']]){
    const queries=[],prepare=f.db.prepare;f.db.prepare=sql=>{queries.push(sql);return prepare(sql);};
    assert.equal((await f.rpc(token,'tools/list')).status,200);f.db.prepare=prepare;assert.ok(!queries.some(q=>q.includes(forbidden)));
  }
  assert.equal((await f.call('/v1/contexts',c.access_token)).status,401);
  const unknown=await f.mcp('pfk_'+'0'.repeat(32)+'_'+'A'.repeat(43));assert.equal(unknown.status,401);assert.equal(unknown.body.error,'invalid_token');
  const revoked=await f.key();f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=? WHERE id=?').run(NOW,revoked.id);
  const expired=await f.key();f.set(NOW+1000);f.db.sqlite.prepare('UPDATE api_grants SET expires_at=? WHERE id=?').run(f.now(),expired.id);
  for(const key of [revoked,expired]){const r=await f.mcp(key.key);assert.equal(r.status,401);assert.equal(r.body.error,'invalid_token');assert.match(r.headers.get('WWW-Authenticate'),/error="invalid_token"/);assert.ok(!f.rows('api_usage_daily').some(row=>row.grant_id===key.id));}
});
test('key host, Origin, conflicting credentials and off switch match the existing MCP gate',async t=>{
  const f=await mcpFixture(t),k=await f.key(),body='{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
  for(const origin of [undefined,ISSUER]){const r=await f.mcp(k.key,{headers:origin?{Origin:origin}:{}});assert.equal(r.status,200);assert.equal(r.headers.get('Access-Control-Allow-Origin'),null);}
  for(const origin of ['null','https://app.peakfade.com','https://chatgpt.com','https://api.peakfade.com.evil.test'])assert.equal((await f.mcp(k.key,{headers:{Origin:origin}})).status,403);
  for(const headers of [{Cookie:'session=bad'},{'X-API-Key':k.key},{Authorization:'Bearer '+k.key+', Bearer '+k.key},{'Cf-Access-Jwt-Assertion':'bad'}])assert.equal((await f.mcp(k.key,{headers})).status,401);
  for(const origin of ['https://app.peakfade.com','https://evil.example.test','http://api.peakfade.com'])assert.equal((await f.send('/mcp',{origin,method:'POST',body,headers:{Authorization:'Bearer '+k.key}})).status,404);
  assert.equal((await f.mcp(k.key,{headers:{Host:'app.peakfade.com'}})).status,404);
  assert.equal((await f.send('/mcp?key=redacted',{method:'POST',body,headers:{Authorization:'Bearer '+k.key}})).status,400);
  for(const method of ['GET','DELETE'])assert.equal((await f.mcp(k.key,{method,body:undefined})).status,405);
  const request=()=>new Request(ISSUER+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+k.key,'Content-Type':'application/json'},body});
  assert.equal((await createOAuth({enabled:false})(request(),f.env)).status,404);assert.equal((await createApp({apiEnabled:false}).fetch(request(),f.env)).status,404);
  assert.equal((await createApp({now:f.now}).fetch(request(),f.env)).status,200);
});
test('key coach allow flag, watch/planning, selection and removed/recreated links',async t=>{
  const f=await mcpFixture(t),link=f.link(),context='coach:'+link,k=await f.key('coach',{...allRights,people:['self',context]});
  const plan=()=>f.tool(k.key,'save_record',{context,type:'plans',action:'create',record:planned,idempotency_key:intent()});
  keyOK(await f.tool(k.key,'get_daily_insight',{context}));keyOK(await plan());
  keyError(await f.tool(k.key,'save_record',{context,type:'weights',action:'create',record:weight,idempotency_key:intent()}),'insufficient_permission');
  f.db.sqlite.exec('UPDATE coach_links SET can_plan=0,version=version+1');keyError(await plan(),'insufficient_permission');keyOK(await f.tool(k.key,'get_daily_insight',{context}));
  f.db.sqlite.exec('UPDATE coach_api_permissions SET allow_api=0');keyError(await f.tool(k.key,'get_daily_insight',{context}),'context_unavailable');
  assert.ok(!JSON.stringify(keyOK(await f.tool(k.key,'list_people'))).includes(context));
  f.db.sqlite.exec('UPDATE coach_api_permissions SET allow_api=1');keyOK(await f.tool(k.key,'get_daily_insight',{context}));
  f.db.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(link);const replacement='coach:'+f.link();
  for(const selected of [context,replacement])keyError(await f.tool(k.key,'get_daily_insight',{context:selected}),'context_unavailable');
});
for(const change of ['revoked','expired','rights','selection','coach'])for(const operation of ['read','write'])test(`key ${change} between admission and ${operation} batch fails closed`,async t=>{
  const f=await mcpFixture(t),link=change==='coach'?f.link():null,context=link?'coach:'+link:'self',k=await f.key(link?'coach':'owner',{...allRights,people:['self',...(link?[context]:[])]});
  f.set(NOW+1000);const batch=f.db.batch;let changed=false;
  f.db.batch=async statements=>{
    const isData=operation==='write'?statements.some(s=>s.sql.startsWith('INSERT INTO api_write_receipts')):statements.some(s=>s.sql.includes('api_subject_state')&&s.sql.includes('SELECT'))&&statements.some(s=>s.sql.includes('API_READ_'));
    if(isData&&!changed){changed=true;
      if(change==='revoked')f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=?,version=version+1 WHERE id=?').run(NOW,k.id);
      if(change==='expired')f.db.sqlite.prepare('UPDATE api_grants SET expires_at=? WHERE id=?').run(f.now(),k.id);
      if(change==='rights')f.db.sqlite.prepare(`UPDATE api_grants SET can_${operation}=0,version=version+1 WHERE id=?`).run(k.id);
      if(change==='selection')f.db.sqlite.prepare('DELETE FROM api_grant_subjects WHERE grant_id=? AND context=?').run(k.id,context);
      if(change==='coach')f.db.sqlite.exec('UPDATE coach_api_permissions SET allow_api=0');
    }return batch(statements);
  };
  const r=operation==='read'?await f.tool(k.key,'get_daily_insight',{context}):await f.tool(k.key,'save_record',{context,type:link?'plans':'weights',action:'create',record:link?planned:weight,idempotency_key:intent()});
  assert.equal(changed,true,'interleaving must reach the data batch');assert.equal(r.body.result?.isError,true,r.text);assert.doesNotMatch(r.text,/PRIVATE_WEIGHT|OLD_WEIGHT/);
  if(change==='expired')assert.equal(f.rows('api_grants')[0].expires_at,f.now(),'expiry must commit before the guarded batch');
  assert.equal(f.rows('api_health_audit').length,0);assert.equal(f.rows('api_write_receipts').length,0);assert.equal(f.rows('weights').length,1);assert.equal(f.rows('api_usage_daily')[0].admitted,1);
});
test('key rights change after listing, idempotent replay and named attribution',async t=>{
  const f=await mcpFixture(t),k=await f.key('owner',{...allRights,name:'My agent'}),args={type:'weights',action:'create',record:weight,idempotency_key:intent()};
  assert.equal((await f.rpc(k.key,'tools/list')).body.result.tools.length,11);
  const edit=body=>manageKeys({request:new Request('https://app.peakfade.com/api/access-grants/'+k.id,{method:'PUT'}),db:f.db,uid:'owner',id:k.id,body,at:NOW});
  await edit({version:1,can_read:true,can_write:false,can_delete:true});keyError(await f.tool(k.key,'save_record',args),'insufficient_permission');
  await edit({version:2,...allRights});keyOK(await f.tool(k.key,'save_record',args));
  assert.equal(keyOK(await f.tool(k.key,'save_record',args)).replayed,true);
  const rows=(await historyQuery(f.db,{subject:'?',args:['owner']},new URL('https://app.peakfade.com/api/coach-changes'),NOW).statement.all()).results;
  assert.match(JSON.stringify(historyProjection(rows,50)),/via My agent/);
  const exported=await f.mutate('export/data.json','GET');assert.match(JSON.stringify(exported.body),/via My agent/);assert.ok(!JSON.stringify(exported.body).includes(k.key));
  const audit=f.rows('api_health_audit');assert.equal(audit.length,1);assert.equal(audit[0].grant_id,k.id);assert.equal(audit[0].actor_kind,'api_key');
  await manageKeys({request:new Request('https://app.peakfade.com/api/access-grants/'+k.id,{method:'DELETE'}),db:f.db,uid:'owner',id:k.id,body:{version:3},at:NOW});
  const removed=await f.mcp(k.key);assert.equal(removed.status,401);assert.equal(removed.body.error,'invalid_token');assert.equal(f.rows('api_key_secrets').length,0);
});
for(const window of ['minute','hour','day'])test('REST/key MCP/OAuth share '+window+' quota and 429 usage',async t=>{
  const f=await mcpFixture(t),k=await f.key(),c=await f.connect();
  assert.equal((await f.call('/v1/contexts',k.key)).body.usage.used,1);
  assert.equal(rpcUsage((await f.rpc(k.key,'tools/list')).body).used,2);
  assert.equal(rpcUsage((await f.rpc(c.access_token,'tools/list')).body).used,3);
  const max={minute:100,hour:1000,day:2000}[window];f.db.sqlite.exec(`UPDATE api_rate_accounts SET ${window}_count=${max}`);
  const last=f.rows('api_grants').find(row=>row.id===k.id).last_used_at;f.set(NOW+1000);
  const denied=await f.tool(k.key,'get_daily_insight',{}, {modern:true});assert.equal(denied.status,429);assert.equal(denied.body.result.isError,true);assert.match(denied.text,/API and AI usage today:/);assert.ok(+denied.headers.get('Retry-After')>0);
  assert.equal((await f.call('/v1/contexts',k.key)).status,429);assert.equal((await f.rpc(c.access_token,'tools/list')).status,429);
  assert.equal(f.rows('api_grants').find(row=>row.id===k.id).last_used_at,last);assert.equal(f.rows('api_usage_daily').find(row=>row.grant_id===k.id).admitted,2);
});
test('Settings help uses existing style and contains the key MCP address and Bearer instruction',()=>{
  const html=renderKeySettings(keyUIState());assert.match(html,/<p class="fine">A key also works with AI tools that support MCP at <code>https:\/\/api\.peakfade\.com\/mcp<\/code>; send the key as a Bearer token\.<\/p>/);
});
test('key compact include, complete paging and cursor authority remain enforced',async t=>{
  const f=await mcpFixture(t),k=await f.key('owner',allRights);f.db.sqlite.exec("DELETE FROM weights WHERE user_id='owner'");
  const insert=f.db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg,notes,date_only,entry_date,entry_timezone,timezone) VALUES('owner',?,?,81,?,1,?,'Europe/Copenhagen','Europe/Copenhagen')");
  for(let i=0;i<60;i++){const day=new Date(Date.parse('2026-09-01')+i*86400000).toISOString().slice(0,10);insert.run('page-'+i,day+'T12:00:00Z','note-'+i+' '+'.'.repeat(1000),day);}
  const args={from:'2026-09-01',to:'2026-10-30',include:['metrics']},pages=await allPages(f,k.key,'get_period_insight',args);
  assert.ok(pages.length>1);assert.equal(pages.at(-1).next_cursor,null);
  const values=pages.flatMap(p=>p.data.days.flatMap(d=>d.metrics??[]));assert.equal(values.length,60);assert.equal(new Set(values.map(v=>v.id)).size,60);
  for(const v of values){assert.equal(v.weight_kg,81);assert.equal(v.notes,'note-'+v.id.slice(5)+' '+'.'.repeat(1000));}
  assert.ok(pages.every(p=>p.data.days.every(d=>!d.estimates&&!d.doses)));assert.equal(f.rows('api_usage_daily')[0].admitted,pages.length);
  keyError(await f.tool(k.key,'get_period_insight',{...args,include:['doses'],cursor:pages[0].next_cursor}),'cursor_scope');
  for(const include of [[],['bad'],['metrics','metrics']])assert.equal((await f.tool(k.key,'get_period_insight',{...args,include})).body.error.code,-32602);
  f.db.sqlite.exec('UPDATE api_grants SET can_read=0,version=version+1');keyError(await f.tool(k.key,'get_period_insight',{...args,cursor:pages[0].next_cursor}),'insufficient_permission');
});
