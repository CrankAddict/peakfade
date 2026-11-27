import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { coachApi, coachText, INVITE_MS, SEND_LIMITS } from '../server/coaches.js';
import { normalizeEmail } from '../server/email-identity.js';
import { coachInviteEmail } from '../server/email.js';
import { hash, SESSION_COOKIE } from '../server/own-login.js';

const NOW=Date.parse('2030-03-14T12:00:00Z');
const ok=()=>Response.json({data:{succeeded:1,failed:0,failures:[]}});
const id=()=>crypto.randomUUID();
function fixture(t,{provider=ok}={}) {
  const DB=database();t.after(()=>DB.close());let time=NOW,queue=Promise.resolve();
  const batch=DB.batch.bind(DB);
  // D1 batches serialize. Queue whole real SQLite transactions across clients.
  DB.batch=statements=>{const next=queue.then(()=>batch(statements));queue=next.catch(()=>{});return next;};
  for(const [uid,email] of [['owner','owner@example.test'],['coach','coach@example.test'],['other','other@example.test']])DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,email);
  const messages=[];
  const app=createApp({authenticate:async request=>({email:request.headers.get('X-Test-Email')??'owner@example.test',verified:true}),now:()=>time,coachFetch:async(...args)=>{messages.push(JSON.parse(args[1].body));return provider(...args);}});
  const env={DB,SMTP2GO_API_KEY:'offline-fake',COACH_APP_ROOT:'https://peakfade.test/'};
  const request=async(path,method='GET',body,actor='owner',headers={})=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{'Content-Type':'application/json','X-Test-Email':actor.includes('@')?actor:actor+'@example.test',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
    return {status:response.status,body:await response.json(),headers:response.headers};
  };
  const create=(overrides={})=>request('coach-invites','POST',{request_id:id(),email:'coach@example.test',shared_name:'Alex',private_label:'Dietitian',can_plan:false,...overrides});
  return {DB,env,app,request,create,messages,advance:ms=>time+=ms,set:at=>time=at,now:()=>time};
}
test('create, exact identity, edits, acceptance, asymmetric lists, rename, downgrade, leave and stale replay',async t=>{
  const f=fixture(t),created=await f.create({email:'  COACH@Example.Test  ',shared_name:" O'Neil & Co "});
  assert.equal(created.status,200);assert.equal(created.body.email_state,'sent');assert.equal(f.messages.length,1);
  const key=created.body.id;
  assert.equal((await f.request('coach-inbox','GET',undefined,'other')).body.invitations.length,0);
  assert.equal((await f.request(`coach-accept/${key}`,'POST',{version:1},'other')).status,404);
  const unconsented=await f.request(`coach-accept/${key}`,'POST',{version:1},'coach+tag@example.test');
  assert.equal(unconsented.status,403);assert.equal(unconsented.body.code,'CONSENT_REQUIRED');
  assert.equal(f.DB.sqlite.prepare('SELECT count(*) n FROM users WHERE email=?').get('coach+tag@example.test').n,0);
  const inbox=(await f.request('coach-inbox','GET',undefined,'coach')).body;
  assert.deepEqual(Object.keys(inbox.invitations[0]).sort(),['id','shared_name','can_plan','expires_at','version'].sort());
  assert.doesNotMatch(JSON.stringify(inbox),/owner@example|Dietitian|owner_id|create_digest/);
  assert.equal((await f.request(`coach-invites/${key}`,'PUT',{version:1,shared_name:'Sam',private_label:'Private',can_plan:true})).status,200);
  assert.equal((await f.request(`coach-accept/${key}`,'POST',{version:1},'coach')).status,409);
  const accepted=await f.request(`coach-accept/${key}`,'POST',{version:2},'coach');assert.equal(accepted.status,200);
  const link=accepted.body;assert.equal(link.shared_name,'Sam');assert.equal(link.can_plan,true);assert.match(link.picker_code,/^[A-Z0-9]{4}$/);
  assert.doesNotMatch(JSON.stringify(link),/owner@example|Private|owner_id|actor_ref/);
  const replay=await f.request(`coach-accept/${key}`,'POST',{version:2},'coach');assert.deepEqual(replay.body,link);
  assert.equal((await f.request(`following/${link.id}`,'PUT',{version:1,rename:'My Sam'},'coach')).status,200);
  const outgoing=(await f.request('coaches')).body;assert.doesNotMatch(JSON.stringify(outgoing),/My Sam|coach_rename/);
  assert.equal(outgoing.links[0].email,'coach@example.test');assert.equal(outgoing.links[0].private_label,'Private');
  assert.equal((await f.request(`coach-links/${link.id}`,'PUT',{version:1,shared_name:'Sam',private_label:'Private',can_plan:false})).status,409);
  assert.equal((await f.request(`coach-links/${link.id}`,'PUT',{version:2,shared_name:'Sam',private_label:'Private',can_plan:false})).status,200);
  assert.equal((await f.request(`following/${link.id}`,'PUT',{version:3,rename:null},'coach')).status,200);
  assert.equal((await f.request(`following/${link.id}`,'DELETE',{version:4},'coach')).status,200);
  assert.equal((await f.request(`coach-accept/${key}`,'POST',{version:2},'coach')).status,409);
  f.advance(60000);const next=await f.create();assert.equal(next.status,200);
  const nextLink=await f.request(`coach-accept/${next.body.id}`,'POST',{version:1},'coach');assert.equal(nextLink.status,200);assert.notEqual(nextLink.body.id,link.id);
  assert.equal((await f.request(`coach-accept/${key}`,'POST',{version:2},'coach')).status,409);
  assert.equal((await f.request('coach-context')).body.view_context.id,'self');assert.equal((await f.request('coach-changes')).status,200);
  assert.equal((await f.request('coaches')).headers.get('Cache-Control'),'no-store');
});
test('create digest survives edits; changed or foreign replay, self and duplicate pairs fail without resending or prefilling',async t=>{
  const f=fixture(t),payload={request_id:id(),email:'coach@example.test',shared_name:'Alex',private_label:'',can_plan:false};
  const created=await f.create(payload);assert.equal(created.status,200);
  await f.request(`coach-invites/${payload.request_id}`,'PUT',{version:1,shared_name:'Edited',private_label:'',can_plan:true});
  const replay=await f.create(payload);assert.equal(replay.status,200);assert.equal(replay.body.shared_name,'Edited');assert.equal(f.messages.length,1);
  assert.equal((await f.create({...payload,shared_name:'Changed'})).status,409);
  assert.equal((await f.request('coach-invites','POST',payload,'other')).status,409);
  assert.equal((await f.create()).status,409);
  assert.equal((await f.create({email:' OWNER@example.test ',shared_name:'Bad prefill'})).status,400);
  assert.equal((await f.request('coaches')).body.last_shared_name,'Alex');
});
test('plain single-line Unicode validation, exact normalization and nearby valid names',()=>{
  for(const bad of ['javascript:alert(1)','mailto:someone','tel:123','data:text/html'])assert.throws(()=>coachText(bad,'Name',40));
  assert.equal(normalizeEmail(' COACH@Example.Test '),'coach@example.test');assert.notEqual(normalizeEmail('coach+tag@example.test'),normalizeEmail('coach@example.test'));
  for(const bad of ['', 'x'.repeat(41), '<b>Alex</b>', 'Alex\nSmith', 'Alex\r', 'https://example.test', 'www.example.test', 'example.test', 'a@b.test','[Alex](link)','Alex\u202e','Alex\u2066','Alex\u200b','Alex\u0000'])assert.throws(()=>coachText(bad,'Name',40),bad);
  for(const good of ["O'Neil & Co",'王小明','Åsa','😀'.repeat(40),'Alex, running group'])assert.equal(coachText(good,'Name',40),good);
  assert.equal(coachText(' e\u0301 ','Name',40),'é');assert.equal(coachText('','Label',60,false),'');
  assert.equal(coachText('x'.repeat(60),'Label',60,false).length,60);assert.throws(()=>coachText('x'.repeat(61),'Label',60,false));
});

test('late acceptance failure rolls back the link and receipt; quota claims also roll back on failure',async t=>{
  const f=fixture(t),invite=(await f.create()).body;
  f.DB.sqlite.exec("CREATE TRIGGER fail_accept BEFORE UPDATE OF state ON coach_invites WHEN NEW.state='accepted' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
  assert.equal((await f.request(`coach-accept/${invite.id}`,'POST',{version:1},'coach')).status,500);
  assert.equal(f.DB.sqlite.prepare('SELECT count(*) n FROM coach_links').get().n,0);
  assert.deepEqual({...f.DB.sqlite.prepare('SELECT state,version,accepted_link_id FROM coach_invites').get()},{state:'pending',version:1,accepted_link_id:null});
  f.DB.sqlite.exec('DROP TRIGGER fail_accept');
  f.advance(60000);const before=f.DB.sqlite.prepare('SELECT * FROM coach_invite_limits ORDER BY bucket').all();
  f.DB.sqlite.exec("CREATE TRIGGER fail_send BEFORE UPDATE OF attempt_count ON coach_invites BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
  assert.equal((await f.request(`coach-invite-send/${invite.id}`,'POST',{})).status,500);
  assert.deepEqual(f.DB.sqlite.prepare('SELECT * FROM coach_invite_limits ORDER BY bucket').all(),before);assert.equal(f.messages.length,1);
  f.DB.sqlite.exec('DROP TRIGGER fail_send');
  assert.equal((await f.request(`coach-accept/${invite.id}`,'POST',{version:1},'coach')).status,200);
});
test('picker collisions and retained actor references are excluded inside allocation transaction',async t=>{
  const f=fixture(t),invite=(await f.create()).body;
  f.DB.sqlite.prepare("INSERT INTO coach_links(id,owner_id,coach_id,shared_name,picker_code,actor_ref,created_at) VALUES(?,'other','coach','Sam','AAAA','ZZZZ',?)").run(id(),NOW);
  f.DB.sqlite.prepare("INSERT INTO coach_change_events(user_id,id,request_id,actor_kind,actor_ref,occurred_at,action,entity_kind,entity_id,request_digest) VALUES('owner',?,?,'deleted_coach','AAAA',?,'edit','plan','old','digest')").run(id(),id(),NOW);
  let draws=0;t.mock.method(crypto,'getRandomValues',array=>{array.fill(draws++%32===0?0:1);return array;});
  const accepted=await f.request(`coach-accept/${invite.id}`,'POST',{version:1},'coach');assert.equal(accepted.status,200);assert.equal(accepted.body.picker_code,'BBBB');
  assert.equal(f.DB.sqlite.prepare('SELECT actor_ref FROM coach_links WHERE id=?').get(accepted.body.id).actor_ref,'BBBB');
});
test('recipient-wide quota spans inviters and discloses neither count nor account existence',async t=>{
  const f=fixture(t);
  for(let n=0;n<11;n++){
    const uid='inviter'+n;f.DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test');
    const result=await f.request('coach-invites','POST',{request_id:id(),email:'absent@example.test',shared_name:'Alex',private_label:'',can_plan:false},uid);
    assert.equal(result.status,200);
    if(n===10){assert.equal(result.body.delivery_notice,'Email delivery is unavailable. Please try again later.');assert.equal(result.body.attempt_count,0);}
  }
  assert.equal(f.messages.length,10);
});
test('cancellation and account deletion during email delivery cannot be undone by late success',async t=>{
  for(const removeAccount of [false,true]){
    let finish,start;const started=new Promise(resolve=>start=resolve);
    const f=fixture(t,{provider:()=>{start();return new Promise(resolve=>finish=resolve);}}),key=id(),pending=f.create({request_id:key});
    await started;
    assert.equal((await f.request(removeAccount?'delete-account':`coach-invites/${key}`,removeAccount?'POST':'DELETE',removeAccount?{confirmation:'DELETE'}:{version:1})).status,200);
    finish(ok());const result=await pending;
    if(removeAccount){assert.equal(result.status,404);assert.equal(f.DB.sqlite.prepare('SELECT count(*) n FROM coach_invites').get().n,0);}
    else{assert.equal(result.body.state,'cancelled');assert.equal((await f.request(`coach-accept/${key}`,'POST',{version:1},'coach')).status,409);}
  }
});
test('management exposes no health records; explicit followed reads project health while missing context remains self',async t=>{
  const f=fixture(t);await f.request('bootstrap');await f.request('bootstrap','GET',undefined,'coach');
  f.DB.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg,notes) VALUES('owner','secret','2030-03-13T00:00:00Z',83,'Owner private health')").run();
  const invite=(await f.create({can_plan:true})).body,accepted=await f.request(`coach-accept/${invite.id}`,'POST',{version:1},'coach');
  assert.doesNotMatch(JSON.stringify(accepted.body),/weights|Owner private health/);
  const followed=(await f.request('bootstrap','GET',undefined,'coach',{'X-Peakfade-Context':'coach:'+accepted.body.id})).body;
  assert.equal(followed.account_email,undefined);assert.equal(followed.weights[0].notes,'Owner private health');assert.equal(followed.view_context.id,'coach:'+accepted.body.id);
  const own=(await f.request('bootstrap','GET',undefined,'coach')).body;
  assert.equal(own.account_email,'coach@example.test');assert.deepEqual(own.weights,[]);
  assert.equal((await f.request('coaches','GET',undefined,'coach')).body.links.length,0);
});
test('server applies plain-text limits to every editable name and label, rejecting null and unknown version fields',async t=>{
  const f=fixture(t),invite=(await f.create()).body;
  for(const field of ['shared_name','private_label'])for(const value of ['<b>X</b>','mailto:x','X\nY','X\u202eY',null,'x'.repeat(field==='shared_name'?41:61)]){
    assert.equal((await f.request(`coach-invites/${invite.id}`,'PUT',{version:1,shared_name:'A',private_label:'',can_plan:false,[field]:value})).status,400);
  }
  const link=(await f.request(`coach-accept/${invite.id}`,'POST',{version:1},'coach')).body;
  for(const rename of ['','x'.repeat(41),'<b>x</b>','x@y.test','a\n','b\u2067'])assert.equal((await f.request(`following/${link.id}`,'PUT',{version:1,rename},'coach')).status,400);
  assert.equal((await f.request(`following/${link.id}`,'PUT',{rename:'Sam'},'coach')).status,400);
  assert.equal((await f.request(`coach-links/${link.id}`,'PUT',{version:1,shared_name:'Å',private_label:'x'.repeat(60),can_plan:false})).status,200);
});
test('terminal receipts last thirty days and expired rate rows are lazily removed without touching another actor',async t=>{
  const f=fixture(t),invite=(await f.create()).body;
  await f.request(`coach-invites/${invite.id}`,'DELETE',{version:1});
  f.DB.sqlite.prepare("INSERT INTO coach_invite_limits(bucket,subject,inviter_id,count,expires_at) VALUES('inviter-day','other','other',1,?)").run(NOW+86400000);
  f.set(NOW+30*86400000-1);assert.equal((await f.request('coaches')).body.invites.length,1);
  f.advance(1);assert.equal((await f.request('coaches')).body.invites.length,0);
  assert.deepEqual(f.DB.sqlite.prepare('SELECT subject FROM coach_invite_limits').all().map(r=>r.subject),['other']);
});
test('all management routes reject coach and ambiguous context, query/body selectors and foreign-side changes',async t=>{
  const f=fixture(t),invite=(await f.create()).body;
  for(const context of ['coach:'+id(),'self, self','other','']){const r=await f.request('coaches','GET',undefined,'owner',{'X-Peakfade-Context':context});assert.equal(r.status,404);assert.equal(r.body.code,'COACH_CONTEXT_UNAVAILABLE');}
  assert.equal((await f.request('coaches?owner_id=other')).status,400);
  assert.equal((await f.request('coaches','GET',undefined,'owner',{'X-Peakfade-Context':'self'})).status,200);
  for(const extra of [{owner_id:'other'},{context:'self'},{email:'other@example.test'},{rename:'x'}])assert.equal((await f.request(`coach-invites/${invite.id}`,'PUT',{version:1,shared_name:'Alex',private_label:'',can_plan:false,...extra})).status,400);
  assert.equal((await f.request(`coach-invites/${invite.id}`,'DELETE',{version:1},'other')).status,409);
  assert.equal((await f.request(`coach-invites/${invite.id}`,'DELETE',{version:1},'owner',{Origin:'https://evil.test'})).status,403);
  assert.equal((await f.request(`coach-invites/${invite.id}`,'DELETE',{version:1},'owner',{'Content-Type':'text/plain'})).status,415);
  assert.equal((await f.request(`coach-accept/${invite.id}`,'POST',{version:1,email:'coach@example.test'},'other')).status,400);
  const link=(await f.request(`coach-accept/${invite.id}`,'POST',{version:1},'coach')).body;
  for(const [actor,path,method,body] of [['owner',`following/${link.id}`,'PUT',{version:1,rename:'Private'}],['coach',`coach-links/${link.id}`,'PUT',{version:1,shared_name:'Sam',private_label:'',can_plan:false}],['other',`following/${link.id}`,'DELETE',{version:1}]])assert.equal((await f.request(path,method,body,actor)).status,409);
});
test('14-day equality expires accept/edit/send; re-invite has a new ID and expiry and resend does not extend',async t=>{
  const f=fixture(t),invite=(await f.create()).body;
  f.advance(60000);assert.equal((await f.request(`coach-invite-send/${invite.id}`,'POST',{})).status,200);
  assert.equal((await f.request('coaches')).body.invites[0].expires_at,NOW+INVITE_MS);
  f.set(NOW+INVITE_MS);
  assert.equal((await f.request('coach-inbox','GET',undefined,'coach')).body.invitations.length,0);
  assert.equal((await f.request('coaches')).body.invites[0].state,'expired');
  for(const [path,method,body,actor] of [[`coach-accept/${invite.id}`,'POST',{version:1},'coach'],[`coach-decline/${invite.id}`,'POST',{version:1},'coach'],[`coach-invites/${invite.id}`,'PUT',{version:1,shared_name:'A',private_label:'',can_plan:false},'owner'],[`coach-invite-send/${invite.id}`,'POST',{},'owner']])assert.equal((await f.request(path,method,body,actor)).status,409);
  const again=await f.create();assert.equal(again.status,200);assert.notEqual(again.body.id,invite.id);assert.equal(again.body.expires_at,NOW+2*INVITE_MS);
});
test('accept immediately before expiry succeeds; decline and cancel are terminal with version checks',async t=>{
  const f=fixture(t),invite=(await f.create()).body;f.set(invite.expires_at-1);
  assert.equal((await f.request(`coach-accept/${invite.id}`,'POST',{version:1},'coach')).status,200);
  const other=(await f.create({email:'other@example.test'})).body;
  assert.equal((await f.request(`coach-decline/${other.id}`,'POST',{version:2},'other')).status,409);
  assert.equal((await f.request(`coach-decline/${other.id}`,'POST',{version:1},'other')).status,200);
  assert.equal((await f.request(`coach-accept/${other.id}`,'POST',{version:1},'other')).status,409);
  const cancelled=(await f.create({email:'other@example.test'})).body;
  assert.equal((await f.request(`coach-invites/${cancelled.id}`,'DELETE',{version:1})).status,200);
  assert.equal((await f.request(`coach-accept/${cancelled.id}`,'POST',{version:1},'other')).status,409);
});
test('concurrent duplicate create and acceptance serialize to one invitation, one send and one link',async t=>{
  const f=fixture(t),payload={request_id:id()};
  const creates=await Promise.all([f.create(payload),f.create(payload)]);assert.ok(creates.every(r=>r.status===200));assert.equal(f.messages.length,1);
  const accepts=await Promise.all([f.request(`coach-accept/${payload.request_id}`,'POST',{version:1},'coach'),f.request(`coach-accept/${payload.request_id}`,'POST',{version:1},'coach')]);
  assert.ok(accepts.every(r=>r.status===200));assert.equal(accepts[0].body.id,accepts[1].body.id);assert.equal(f.DB.sqlite.prepare('SELECT count(*) AS n FROM coach_links').get().n,1);
});
test('concurrent cancel/accept and resends do not revive or double-send',async t=>{
  const f=fixture(t),invite=(await f.create()).body;
  const results=await Promise.all([f.request(`coach-invites/${invite.id}`,'DELETE',{version:1}),f.request(`coach-accept/${invite.id}`,'POST',{version:1},'coach')]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const pending=(await f.create({email:'other@example.test'})).body;f.advance(60000);
  const sends=await Promise.all([f.request(`coach-invite-send/${pending.id}`,'POST',{}),f.request(`coach-invite-send/${pending.id}`,'POST',{})]);
  assert.deepEqual(sends.map(r=>r.status).sort(),[200,429]);assert.equal(f.messages.filter(m=>m.to[0]==='other@example.test').length,2);
});
test('ten pending plus active cap is guarded against concurrent creates and acceptance',async t=>{
  const f=fixture(t);
  for(let n=0;n<9;n++)assert.equal((await f.create({email:`c${n}@example.test`})).status,200);
  const last=await Promise.all([f.create(),f.create({email:'other@example.test'})]);assert.deepEqual(last.map(r=>r.status).sort(),[200,409]);
  const winner=last.find(r=>r.status===200).body,actor=winner.email.split('@')[0];
  assert.equal((await f.request(`coach-accept/${winner.id}`,'POST',{version:1},actor)).status,200);
  assert.equal((await f.create({email:'extra@example.test'})).status,409);
  const outgoing=(await f.request('coaches')).body;assert.equal(outgoing.links.length+outgoing.invites.filter(r=>r.state==='pending').length,10);
});
for(const [bucket,max,window] of SEND_LIMITS)test(`${bucket} exact limit, failed attempts and expiry reset`,async t=>{
  const f=fixture(t,{provider:()=>Response.json({data:{succeeded:0,failed:1,failures:['rejected']}})}),invite=(await f.create()).body;
  assert.equal(invite.email_state,'failed');f.advance(60000);
  const subject=bucket==='recipient-day'?'coach@example.test':bucket==='pair-day'?JSON.stringify(['owner','coach@example.test']):'owner';
  f.DB.sqlite.prepare('DELETE FROM coach_invite_limits').run();
  f.DB.sqlite.prepare('INSERT INTO coach_invite_limits(bucket,subject,count,expires_at) VALUES(?,?,?,?)').run(bucket,subject,max-1,NOW+window);
  assert.equal((await f.request(`coach-invite-send/${invite.id}`,'POST',{})).status,200);
  assert.equal(f.DB.sqlite.prepare('SELECT count FROM coach_invite_limits WHERE bucket=? AND subject=?').get(bucket,subject).count,max);
  f.advance(60000);const blocked=await f.request(`coach-invite-send/${invite.id}`,'POST',{});assert.equal(blocked.status,429);assert.equal(blocked.body.error,'Email delivery is unavailable. Please try again later.');
  f.set(NOW+window);assert.equal((await f.request(`coach-invite-send/${invite.id}`,'POST',{})).status,200);
  assert.equal(f.DB.sqlite.prepare('SELECT count FROM coach_invite_limits WHERE bucket=? AND subject=?').get(bucket,subject).count,1);
});
test('resend cooldown equality and failed/unknown sends preserve invitation and consume all four quotas',async t=>{
  const f=fixture(t,{provider:()=>{throw new Error('offline timeout');}}),invite=(await f.create()).body;
  assert.equal(invite.email_state,'unknown');assert.equal(invite.attempt_count,1);
  f.advance(59999);assert.equal((await f.request(`coach-invite-send/${invite.id}`,'POST',{})).status,429);
  f.advance(1);assert.equal((await f.request(`coach-invite-send/${invite.id}`,'POST',{})).status,200);
  assert.ok(f.DB.sqlite.prepare('SELECT count FROM coach_invite_limits').all().every(r=>r.count===2));
});
test('late provider acknowledgment cannot replace a newer attempt or reopen cancelled invitation',async t=>{
  let finish,start;const started=new Promise(resolve=>start=resolve);let calls=0;
  const f=fixture(t,{provider:()=>{if(++calls===1){start();return new Promise(resolve=>finish=resolve);}throw new Error('unknown');}});
  const key=id(),first=f.create({request_id:key});await started;
  f.advance(60000);assert.equal((await f.request('coaches')).body.invites[0].email_state,'unknown');
  assert.equal((await f.request(`coach-invite-send/${key}`,'POST',{})).body.email_state,'unknown');finish(ok());await first;
  assert.equal((await f.request('coaches')).body.invites[0].email_state,'unknown');
  assert.equal((await f.request(`coach-invites/${key}`,'DELETE',{version:1})).status,200);
  assert.equal((await f.request(`coach-invite-send/${key}`,'POST',{})).status,409);
});
test('email has fixed identity, escaped HTML, private gate wording and one token-free configured root',()=>{
  const mail=coachInviteEmail('coach@example.test',{shared_name:"O'Neil & Co",expires_at:NOW+INVITE_MS,owner_email:'secret@example.test',private_label:'Private'},'https://peakfade.test/');
  assert.equal(mail.subject,"You've been invited to Peakfade");assert.equal(mail.sender,'Peakfade <invite@peakfade.com>');assert.match(mail.text_body,/Need help\? Reply to this email or write to support@peakfade\.com\.\n$/);assert.match(mail.html_body,/<p>Need help\? Reply to this email or write to support@peakfade\.com\.<\/p>$/);
  assert.deepEqual(mail.custom_headers,[{header:'Reply-To',value:'support@peakfade.com'}]);
  assert.match(mail.html_body,/O&#39;Neil &amp; Co/);assert.match(mail.text_body,/O'Neil & Co/);
  assert.match(mail.text_body,/does not give immediate access/);assert.match(mail.text_body,/permission offered is shown before you accept/);
  assert.doesNotMatch(JSON.stringify(mail),/secret@example|Private|request_id|token|<img|attachment/);
  assert.deepEqual([...mail.html_body.matchAll(/href="([^"]+)"/g)].map(m=>m[1]),['https://peakfade.test/']);
  for(const root of ['http://peakfade.test/','https://peakfade.test/?token=bad','https://user@peakfade.test/','https://peakfade.test/login'])assert.throws(()=>coachInviteEmail('coach@example.test',{shared_name:'Alex',expires_at:NOW},root));
});
test('own-login identity ignores gate email; deletion and recreated UID cannot recover old invitations or links',async t=>{
  const f=fixture(t),invite=(await f.create()).body,token='a'.repeat(64);
  f.DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(token),'coach',NOW+86400000);
  const response=await f.app.fetch(new Request('https://peakfade.test/api/coach-inbox',{headers:{Cookie:`${SESSION_COOKIE}=${token}`,'Cf-Access-Authenticated-User-Email':'other@example.test'}}),{...f.env,AUTH_MODE:'own'});
  assert.equal(response.status,200);assert.equal((await response.json()).invitations[0].id,invite.id);
  assert.equal((await f.request('delete-account','POST',{confirmation:'DELETE'},'coach')).status,200);
  f.DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run('recreated','coach@example.test');
  assert.equal((await f.request(`coach-accept/${invite.id}`,'POST',{version:1},'coach')).status,404);
  await assert.rejects(coachApi({request:new Request('https://peakfade.test/api/coach-inbox'),db:f.DB,email:'coach@example.test',authenticatedUid:'coach',resource:'coach-inbox',env:f.env,now:f.now}),e=>e.status===401);
  const fresh=(await f.create()).body;assert.equal((await f.request(`coach-accept/${fresh.id}`,'POST',{version:1},'coach')).status,200);
});
