import test from 'node:test';
import assert from 'node:assert/strict';
import { oauthFixture,NOW } from './oauth-fixtures.mjs';
import { hash } from '../server/own-login.js';
import { undoEmailApi } from '../server/account-email.js';
import { deleteData } from '../server/delete-data.js';
import { runInactiveAccounts,RETENTION_RUN_BUDGET } from '../server/inactive-accounts.js';
import { subrequestBudget } from '../server/reminders.js';
import { OAUTH_TABLE_POLICIES,cleanupOAuth } from '../server/oauth-lifecycle.js';
import { admitMcpRequest,resolveMcpAuthority } from '../server/oauth.js';
import { API_OPERATIONS } from '../server/api-policy.js';
import { RESOURCE,FAMILY_MS } from '../server/oauth-common.js';
test('real email undo revokes tokens and outstanding consent in its recovery transaction',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),other=await f.connect({uid:'other'});await f.begin();
  const proof='4'.repeat(64);f.db.sqlite.prepare('INSERT INTO account_email_undo(token_hash,user_id,old_email,new_email,created_at,expires_at) VALUES(?,?,?,?,?,?)').run(await hash(proof),'owner','previous@example.test','owner@example.test',NOW-1000,NOW+60000);
  const result=await undoEmailApi({request:{method:'POST'},db:f.db,body:{action:'restore',token:proof},now:f.now});assert.equal(result.state,'restored');
  assert.equal((await f.mcp(c.access_token)).status,401);assert.equal((await f.mcp(other.access_token)).status,200);assert.ok(f.rows('api_oauth_requests').every(r=>r.user_id!=='owner'));
  assert.equal(f.rows('users').find(r=>r.user_id==='owner').email,'previous@example.test');
});
test('real Delete all entries keeps every OAuth table and Delete account removes every owned capability',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),other=await f.connect({uid:'other'});await f.begin();await f.begin({},'other');
  const before=Object.fromEntries(Object.keys(OAUTH_TABLE_POLICIES).map(k=>[k,f.rows(k)]));
  const args={request:{method:'POST'},db:f.db,email:'owner@example.test',authenticatedUid:'owner',body:{confirmation:'DELETE'}};
  assert.equal((await deleteData({...args,account:false})).deleted,'entries');for(const k of Object.keys(before))assert.deepEqual(f.rows(k),before[k],k);
  const result=await deleteData({...args,account:true});assert.equal(result.counts.users,1);for(const k of Object.keys(before))assert.ok(result.counts[k]>0,k);
  assert.equal((await f.mcp(c.access_token)).status,401);assert.equal((await f.mcp(other.access_token)).status,200);assert.deepEqual(f.db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('inactivity scheduler uses the same OAuth erasure without a network call or larger budget',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),other=await f.connect({uid:'other'});await f.begin();
  f.db.sqlite.prepare('UPDATE retention_release SET activated_at=?').run(Date.parse('2023-01-01T00:00Z'));
  f.db.sqlite.prepare('UPDATE users SET inactive_after=?,retention_check_at=? WHERE user_id=?').run(NOW,NOW,'owner');
  f.db.sqlite.prepare('UPDATE users SET retention_check_at=? WHERE user_id<>?').run(NOW+86400000,'owner');
  f.db.sqlite.prepare('INSERT INTO account_retention(user_id,cycle_id,deletion_at,stage) VALUES(?,?,?,0)').run('owner','expired-fixture',NOW);
  const fetcher=async()=>{throw Error('No network is needed for terminal deletion');},budget=subrequestBudget(f.db,fetcher,RETENTION_RUN_BUDGET);
  const result=await runInactiveAccounts(f.env,{budget,now:f.now,fetcher,log:()=>{}});assert.equal(result.deleted,1,JSON.stringify(result));assert.ok(result.budget_used<=8);
  assert.equal((await f.mcp(c.access_token)).status,401);assert.equal((await f.mcp(other.access_token)).status,200);assert.equal(f.rows('api_oauth_requests').length,0);
});
test('already admitted result survives removal, later authority and requests fail closed',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),request=new Request(RESOURCE,{method:'POST',headers:{Authorization:'Bearer '+c.access_token}});
  const admitted=await admitMcpRequest({db:f.db,request,now:f.now});assert.equal(admitted.status,200);assert.equal(admitted.authority.attribution,'via ChatGPT');assert.equal(admitted.authority.contexts[0].subject_id,'owner');
  f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=?,version=version+1 WHERE id=?').run(NOW,admitted.credential.grant.id);
  assert.equal(admitted.status,200);assert.equal(admitted.body.usage.used,1);assert.equal((await resolveMcpAuthority(f.db,admitted.credential,API_OPERATIONS.R1,'self',NOW)).status,401);assert.equal((await f.mcp(c.access_token)).status,401);
});
test('revocation committed between lookup and admission cannot enter the limiter transaction',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),batch=f.db.batch;let fired=false;
  f.db.batch=async statements=>{if(!fired&&statements.some(s=>s.sql.includes('UPDATE api_rate_accounts SET'))){fired=true;f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=?,version=version+1').run(NOW);}return batch(statements);};
  const r=await f.mcp(c.access_token);assert.equal(r.status,503);assert.equal(f.rows('api_rate_accounts').length,0);assert.equal(f.rows('api_usage_daily').length,0);
});
test('cleanup preserves consumed refresh hashes until the family maximum and is bounded',async t=>{
  const f=await oauthFixture(t),c=await f.connect();assert.equal((await f.refresh(c.refresh_token)).status,200);const digest=await hash(c.refresh_token);
  await cleanupOAuth(f.db,NOW+100*86400000);assert.ok(f.rows('api_oauth_tokens').some(r=>r.token_hash===digest));
  const family=f.rows('api_oauth_families')[0].id;for(let i=0;i<100;i++)f.db.sqlite.prepare('INSERT INTO api_oauth_tokens(token_hash,family_id,kind,resource,expires_at) VALUES(?,?,?,?,?)').run(i.toString(16).padStart(64,'0'),family,'refresh',RESOURCE,NOW+1000);
  const before=f.rows('api_oauth_tokens').length;await cleanupOAuth(f.db,NOW+FAMILY_MS);assert.equal(before-f.rows('api_oauth_tokens').length,32);assert.equal(f.rows('api_oauth_families').length,1);
});
