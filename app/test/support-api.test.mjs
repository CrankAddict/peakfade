import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { hash } from '../server/own-login.js';
import { supportApi, validateAppDetails } from '../server/support.js';
import { supportEmail, supportCopyEmail, loginEmail, EMAIL_ENDPOINT } from '../server/email.js';
import { collectAppDetails } from '../public/lib/support-ui.js';
import { SUPPORT_TOPICS, SUPPORT_LIMITED, DETAIL_KEYS, appDetailsText } from '../public/lib/support.js';
import { OWNED_TABLES } from '../server/export.js';
import { ENTRY_KEEP_TABLES, ENTRY_DELETE_TABLES, ACCOUNT_DELETE_TABLES } from '../server/delete-data.js';
const NOW=Date.parse('2030-03-14T12:00:00Z');
const submission=(changes={})=>({id:crypto.randomUUID(),topic:'bug',message:'The Settings link does not open.',include_app_details:false,...changes});
const details=()=>collectAppDetails({userAgent:'Mozilla/5.0 (Android) Firefox/135.0',screen:{width:390,height:844},installed:true,theme:'dark',timezone:'Europe/Copenhagen'});
const rows=(db,table)=>db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map(row=>({...row}));
const snapshot=db=>Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>[name,rows(db,name)]));
async function harness(t,mode='access') {
  const DB=database();t.after(()=>DB.close());let at=NOW,mail=()=>Response.json({data:{succeeded:1,failed:0,failures:[]}});
  const sent=[],cookies={};
  for(const user of ['a','b']){
    DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(user,`${user}@example.test`);
    const token=user.repeat(64);cookies[user]='__Host-peakfade='+token;
    DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(token),user,NOW+86400000*10);
  }
  const fetcher=async(url,init)=>{assert.equal(url,EMAIL_ENDPOINT);assert.equal(init.redirect,'manual');assert.equal(init.cache,'no-store');assert.ok(init.signal);sent.push(JSON.parse(init.body));return mail(url,init);};
  const apps=Object.fromEntries(['a','b','anonymous'].map(user=>[user,createApp({authenticate:async()=>user==='anonymous'?null:{email:`${user}@example.test`,verified:true},now:()=>at,supportFetch:fetcher})]));
  const env={DB,AUTH_MODE:mode,SMTP2GO_API_KEY:'synthetic-key'};
  const raw=(user,path='support',method='POST',body=submission(),headers={})=>apps[user].fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{'Content-Type':'application/json',...(mode==='own'&&cookies[user]?{Cookie:cookies[user]}:{}),...headers},...(['GET','HEAD'].includes(method)?{}:{body:JSON.stringify(body)})}),env);
  const call=async(...args)=>{const response=await raw(...args);return {status:response.status,headers:response.headers,data:await response.json()};};
  return {DB,env,call,raw,sent,fetcher,now:()=>at,advance:ms=>{at+=ms;},mail:fn=>{mail=fn;}};
}

// Populate every old table, including Other supply uses and private login data.
function populated0014(t) {
  const DB=database({support:false,keptDoses:false});t.after(()=>DB.close());const db=DB.sqlite;
  const insert=(table,values)=>db.prepare(`INSERT INTO ${table}(${Object.keys(values)}) VALUES(${Object.keys(values).map(()=>'?')})`).run(...Object.values(values));
  for(const uid of ['a','b']){
    const email=uid+'@example.test';insert('users',{user_id:uid,email});
    insert('settings',{user_id:uid,timezone:'Europe/Copenhagen',theme:'dark',setup_completed_at:'2030-03-01',height_cm:175,goal_weight_kg:75});
    insert('sites',{user_id:uid,id:'s',name:'Retained site',position:1,active:0});
    insert('custom_medications',{user_id:uid,id:'c',name:'My medicine',route:'Injection',half_life:30,tmax:3,bioavailability:.7});
    insert('pk_overrides',{user_id:uid,substance_id:'semaglutide',half_life:160,tmax:40,bioavailability:.88});
    for(const [id,type,brand,custom] of [['pen','Pen','ozempic',null],['vial','Vial',null,'c'],['pack','Pack','rybelsus',null]]){
      insert('vials',{user_id:uid,id,type,name:'Retained '+type,brand_id:brand,custom_id:custom,total_mg:20,total_ml:type==='Pack'?null:2,tablets_per_pack:type==='Pack'?10:null,mg_per_tablet:type==='Pack'?2:null,active:0,first_used_override:'2030-03-01'});
      insert('jabs',{user_id:uid,id,occurred_at:'2030-03-13T09:00:42.123Z',substance_id:brand?(type==='Pack'?'semaglutide-oral':'semaglutide'):null,brand_id:brand,custom_id:custom,dose:.8,site_id:type==='Pack'?null:'s',notes:'Kept exactly',vial_id:id,timezone:'Europe/Copenhagen'});
    }
    insert('vials',{user_id:uid,id:'other',type:'Other',name:'Needles',pieces:100});
    insert('jab_supply_uses',{user_id:uid,jab_id:'pen',supply_id:'other'});
    insert('plans',{user_id:uid,id:'plan',substance_id:'semaglutide',brand_id:'ozempic',rule:'interval',interval_days:7,local_time:'10:00',timezone:'UTC',start_date:'2030-03-13',dose:.8});
    insert('plan_jab_details',{user_id:uid,plan_id:'plan',site_id:'s',notes:'Kept plan notes'});
    insert('plan_steps',{user_id:uid,plan_id:'plan',from_date:'2030-03-20',dose:.9});
    insert('plan_weekdays',{user_id:uid,plan_id:'plan',weekday:3,local_time:'10:00'});
    insert('plan_dates',{user_id:uid,plan_id:'plan',local_date:'2030-03-13'});
    insert('occurrence_overrides',{user_id:uid,plan_id:'plan',original_date:'2030-03-13',status:'done',logged_jab_id:'pen'});
    insert('planned_jabs',{user_id:uid,id:'legacy',plan_id:'plan',original_at:'2030-03-13T09:00:42.123Z',scheduled_at:'2030-03-13T09:00:42.123Z',substance_id:'semaglutide',dose:.8,status:'done',logged_jab_id:'pen'});
    insert('phase_text_overrides',{user_id:uid,substance_key:'c',phase:'Low',now_text:'Saved Now',watch_text:'Saved Watch',tip_text:'Saved Tip'});
    insert('effect_types',{user_id:uid,id:'e',name:'Saved effect',builtin:0,active:0});
    insert('side_effects',{user_id:uid,id:'e',occurred_at:'2030-03-13T09:00:00Z',type:'Saved effect',effect_id:'e',severity:1});
    insert('weights',{user_id:uid,id:'w',occurred_at:'2030-03-13T09:00:00Z',kg:85});
    insert('feelings',{user_id:uid,local_date:'2030-03-13',feeling:'OK',timezone:'UTC',updated_at:'2030-03-13T09:00:00Z'});
    insert('login_sessions',{user_id:uid,token_hash:uid,expires_at:NOW+86400000});
    insert('login_codes',{email,code_id:uid,code_hash:uid,expires_at:NOW+600000});
    insert('login_limits',{email,bucket:'request',subject:uid,count:2,expires_at:NOW+600000});
    insert('login_turnstile',{email,token_hash:uid,expires_at:NOW+600000});
  }
  return DB;
}
test('0015 on populated 0014 preserves every prior row and schema object, with rollback and topic/FK controls',t=>{
  const DB=populated0014(t),db=DB.sqlite,before=snapshot(db),schema=db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
  assert.ok(Object.values(before).every(entries=>entries.length>0),'Every prior table is populated');
  const sql=readFileSync(new URL('../migrations/0015_support_messages.sql',import.meta.url),'utf8');
  db.exec('BEGIN');db.exec(sql);db.exec('ROLLBACK');assert.deepEqual(snapshot(db),before);assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),schema);
  db.exec('BEGIN');db.exec(sql);db.exec('COMMIT');
  for(const [table,data] of Object.entries(before))assert.deepEqual(rows(db,table),data,table);
  for(const object of schema)assert.deepEqual(db.prepare('SELECT * FROM sqlite_master WHERE name=?').get(object.name),object);
  assert.deepEqual(rows(db,'support_messages'),[]);
  const add=(user,topic)=>db.prepare('INSERT INTO support_messages(user_id,id,created_at,topic,message) VALUES(?,?,?,?,?)').run(user,crypto.randomUUID(),NOW,topic,'A valid message');
  assert.throws(()=>add('a','other'),/CHECK/);assert.throws(()=>add('missing','bug'),/FOREIGN KEY/);
  for(const topic of Object.keys(SUPPORT_TOPICS))add('a',topic);
  db.exec("INSERT INTO users(user_id,email) VALUES('c','c@example.test')");add('c','general');db.exec("DELETE FROM users WHERE user_id='c'");assert.equal(rows(db,'support_messages').filter(row=>row.user_id==='c').length,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('0016 on fully populated 0015 preserves every old column and row, with rollback, rating CHECKs and cascade',t=>{
  const DB=populated0014(t),db=DB.sqlite;
  db.exec(readFileSync(new URL('../migrations/0015_support_messages.sql',import.meta.url),'utf8'));
  for(const uid of ['a','b'])for(const state of ['pending','sending','sent','failed'])db.prepare('INSERT INTO support_messages(user_id,id,created_at,topic,message,email_state,emailed_at,attempt_count) VALUES(?,?,?,?,?,?,?,?)').run(uid,state,NOW,'bug','Retained support message',state,state==='sent'?NOW:null,1);
  const before=snapshot(db),schema=db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
  assert.ok(Object.values(before).every(entries=>entries.length>0),'Every old table is populated');
  const sql=readFileSync(new URL('../migrations/0016_daily_appetite.sql',import.meta.url),'utf8');
  assert.doesNotMatch(sql,/^\s*(?:UPDATE|DELETE|DROP|REPLACE)\b/im);
  db.exec('BEGIN');db.exec(sql);db.exec('ROLLBACK');assert.deepEqual(snapshot(db),before);assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),schema);
  db.exec('BEGIN');db.exec(sql);db.exec('COMMIT');
  for(const [table,data] of Object.entries(before)){
    const columns=Object.keys(data[0]);
    assert.deepEqual(db.prepare(`SELECT ${columns.join(',')} FROM ${table} ORDER BY rowid`).all().map(row=>({...row})),data,table);
  }
  for(const object of schema.filter(row=>row.name!=='support_messages'))assert.deepEqual(db.prepare('SELECT * FROM sqlite_master WHERE name=?').get(object.name),object);
  assert.ok(rows(db,'support_messages').every(row=>row.copy_state===null));assert.deepEqual(rows(db,'daily_appetite'),[]);
  const add=(uid,date,hunger,cravings)=>db.prepare('INSERT INTO daily_appetite VALUES(?,?,?,?,?,?)').run(uid,date,hunger,cravings,'UTC',new Date(NOW).toISOString());
  for(const pair of [[null,null],['bad',null],[null,'Strong'],[1,'some']])assert.throws(()=>add('a','2030-03-14',...pair),/CHECK/);
  for(const [i,key] of ['none','some','strong'].entries()){add('a',`2030-03-${10+i}`,key,null);add('b',`2030-03-${10+i}`,null,key);}
  assert.throws(()=>add('a','2030-03-10','some',null),/UNIQUE/);assert.throws(()=>add('missing','2030-03-14','none',null),/FOREIGN KEY/);
  db.exec("INSERT INTO users(user_id,email) VALUES('c','c@example.test')");add('c','2030-03-14','strong','strong');db.exec("DELETE FROM users WHERE user_id='c'");assert.equal(rows(db,'daily_appetite').filter(row=>row.user_id==='c').length,0);
  assert.throws(()=>db.exec("UPDATE support_messages SET copy_state='retry'"),/CHECK/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
for(const mode of ['access','own'])test(`${mode}: authenticated identity, save-before-send, reply email, ownership and plain-text-only payload`,async t=>{
  const h=await harness(t,mode),body=submission({message:'  Please help with the Settings link. \n'});
  h.mail((url,init)=>{const row=rows(h.DB.sqlite,'support_messages')[0];assert.equal(row.message,body.message.trim());assert.equal(row.email_state,JSON.parse(init.body).to[0]==='support@peakfade.com'?'sending':'sent');assert.equal(row.attempt_count,1);return Response.json({data:{succeeded:1,failed:0,failures:[]}});});
  const boot=await h.call('a','bootstrap','GET');assert.equal(boot.data.account_email,'a@example.test');
  const saved=await h.call('a','support','POST',body);assert.equal(saved.status,200);assert.equal(saved.data.email_state,'sent');assert.equal(saved.headers.get('Cache-Control'),'no-store');
  const row=rows(h.DB.sqlite,'support_messages')[0];assert.equal(row.user_id,'a');assert.equal(row.emailed_at,NOW);assert.equal(row.app_details,null);
  const email=h.sent[0];assert.deepEqual(email.to,['support@peakfade.com']);assert.equal(email.sender,'Peakfade support form <form@peakfade.com>');assert.doesNotMatch(email.text_body,/Need help\?/);assert.deepEqual(email.custom_headers,[{header:'Reply-To',value:'a@example.test'}]);assert.equal(email.fastaccept,false);assert.ok(!Object.hasOwn(email,'html_body'));assert.match(email.text_body,/Topic: Bug report\nAccount email: a@example.test/);assert.ok(email.text_body.includes(body.id));assert.doesNotMatch(email.text_body,/App details|jabs|weights|dose|feelings/);
  assert.equal((await h.call('b',`support/${body.id}`,'POST',{})).status,404);assert.equal((await h.call('anonymous','support','POST',submission())).status,401);assert.equal(h.sent.length,2);
  assert.deepEqual((await h.call('b','export/data.json','GET')).data.tables.support_messages,[]);
});
test('write checks reject cross-origin, methods, unknown fields, topic and message boundaries before save/send',async t=>{
  const h=await harness(t);
  for(const headers of [{Origin:'https://evil.test'},{'Sec-Fetch-Site':'cross-site'}])assert.equal((await h.call('a','support','POST',submission(),headers)).status,403);
  for(const method of ['GET','PUT','DELETE'])assert.equal((await h.call('a','support',method,{})).status,405);
  for(const change of [{topic:''},{topic:'Bug report'},{topic:'constructor'},{topic:'other'},{message:''},{message:'123456789'},{message:' \t123456789\n'},{message:'x'.repeat(4001)},{message:'hello\u0000world'},{message:null},{message:8},{email:'b@example.test'},{user_id:'b'},{include_app_details:'true'},{id:'not-a-reference'},{include_app_details:false,app_details:details()}])assert.equal((await h.call('a','support','POST',submission(change))).status,400,JSON.stringify(change));
  assert.equal(h.sent.length,0);assert.deepEqual(rows(h.DB.sqlite,'support_messages'),[]);
  for(const message of ['1234567890','x'.repeat(4000),'😀'.repeat(10)])assert.equal((await h.call('a','support','POST',submission({message}))).status,200);
  assert.equal((await h.call('a','support','POST',submission(),{'Content-Type':'text/plain'})).status,415);
  assert.equal((await h.call('a','support','POST',submission({message:'x'.repeat(17000)}))).status,413);
});
test('optional app details are strictly allowlisted, preview-identical and never take stored health data',async t=>{
  const h=await harness(t),d=details();
  await h.call('a','bootstrap','GET');h.DB.sqlite.exec("INSERT INTO weights(user_id,id,occurred_at,kg,notes) VALUES('a','secret','2030-03-13T10:00:00Z',85,'PRIVATE_HEALTH_MARKER')");
  for(const bad of [{...d,logs:[]},{...d,doses:[]},{...d,weights:[]},{...d,side_effects:[]},{...d,Feel:'OK'},{...d,health:'anything'},{...d,url:'https://example.test'},{...d,browser:'health data'},{...d,browser_version:'135\nBcc: victim@example.test'},{...d,os:'My weight is 85'},{...d,theme:'health'},{...d,timezone:'not-a-zone'},{...d,screen_width:-1},{...d,screen_height:1.5},{...d,app_version:'other-version'},null])assert.equal((await h.call('a','support','POST',submission({include_app_details:true,app_details:bad}))).status,400);
  assert.equal(h.sent.length,0);
  assert.equal((await h.call('a','support','POST',submission({include_app_details:true,app_details:d}))).status,200);
  assert.deepEqual(Object.keys(JSON.parse(rows(h.DB.sqlite,'support_messages')[0].app_details)),DETAIL_KEYS);
  assert.ok(h.sent[0].text_body.endsWith('App details:\n'+appDetailsText(d)+'\n'));assert.doesNotMatch(JSON.stringify(h.sent),/PRIVATE_HEALTH_MARKER|"kg"|"weights"/);
  assert.deepEqual(validateAppDetails(d),d);
});
test('subject strips header controls, bounds long first words and rejects address injection',()=>{
  const row={id:crypto.randomUUID(),topic:'privacy',message:'hello\r\nBcc: victim@example.test\u0001\u0085\u2028\u2029\u202e '+'x'.repeat(500),app_details:null};
  const mail=supportEmail('alex@example.test',row);assert.match(mail.subject,/^Peakfade support · Data & privacy · hello Bcc:/);assert.ok(Array.from(mail.subject).length<=160);assert.doesNotMatch(mail.subject,/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);assert.ok(mail.text_body.includes(row.message));
  for(const email of ['alex@example.test\r\nBcc: victim@example.test','alex@example.test\0','x<y@example.test','a@example.test,b@example.test'])assert.throws(()=>supportEmail(email,row),/reply address/);
  for(const topic of Object.keys(SUPPORT_TOPICS))assert.ok(supportEmail('alex@example.test',{...row,topic}).subject.includes(SUPPORT_TOPICS[topic]));
  assert.doesNotMatch(mail.subject,/\p{C}/u);assert.equal(supportEmail('alex+support@example.xn--p1ai',row).custom_headers[0].value,'alex+support@example.xn--p1ai');
});
test('save failure sends no mail; provider failure, malformed acceptance and missing config preserve saved correspondence',async t=>{
  const h=await harness(t);await h.call('a','bootstrap','GET');
  h.DB.sqlite.exec("CREATE TRIGGER fail_support BEFORE INSERT ON support_messages BEGIN SELECT RAISE(ABORT,'Synthetic write failure'); END");
  assert.equal((await h.call('a')).status,500);assert.equal(h.sent.length,0);h.DB.sqlite.exec('DROP TRIGGER fail_support');
  for(const mail of [()=>{throw new TypeError('synthetic network failure');},()=>Response.json({data:{succeeded:1,failed:1,failures:['bad']}}),()=>new Response('bad JSON'),()=>Response.json({data:{succeeded:1,failed:0,failures:[]}}, {status:503})]){
    h.mail(mail);const r=await h.call('a');assert.equal(r.status,200);assert.equal(r.data.email_state,'failed');
  }
  delete h.env.SMTP2GO_API_KEY;const r=await h.call('a');assert.equal(r.data.email_state,'failed');assert.equal(h.sent.length,4);
  assert.equal(rows(h.DB.sqlite,'support_messages').length,5);assert.ok(rows(h.DB.sqlite,'support_messages').every(row=>row.emailed_at===null&&row.attempt_count===1));
});
test('failed email retries the same immutable row, with cooldown, replay and already-sent no-op',async t=>{
  const h=await harness(t),body=submission();h.mail(()=>{throw new Error('synthetic failure');});
  assert.equal((await h.call('a','support','POST',body)).data.email_state,'failed');const before=rows(h.DB.sqlite,'support_messages')[0];
  assert.equal((await h.call('a','support','POST',body)).data.email_state,'failed');assert.equal(h.sent.length,1);
  const early=await h.call('a',`support/${body.id}`,'POST',{});assert.equal(early.data.retry_after,60);assert.equal(h.sent.length,1);
  h.advance(60000);h.mail(()=>Response.json({data:{succeeded:1,failed:0,failures:[]}}));
  assert.equal((await h.call('a',`support/${body.id}`,'POST',{})).data.email_state,'sent');assert.equal(rows(h.DB.sqlite,'support_messages').length,1);
  const after=rows(h.DB.sqlite,'support_messages')[0];for(const key of ['user_id','id','created_at','topic','message','app_details'])assert.equal(after[key],before[key]);assert.equal(after.attempt_count,2);assert.equal(after.emailed_at,NOW+60000);
  await h.call('a',`support/${body.id}`,'POST',{});await h.call('a','support','POST',body);assert.equal(h.sent.length,3);
  assert.equal((await h.call('a','support','POST',{...body,message:'A different message'})).status,409);
  assert.equal((await h.call('a',`support/${body.id}`,'POST',{message:'Different'})).status,400);
});
test('atomic new-message quotas enforce 5/hour and 20/day per user with exact rolling boundaries',async t=>{
  const h=await harness(t);let first;
  for(let hour=0;hour<4;hour++){
    for(let n=0;n<5;n++){const body=submission();first??=body;assert.equal((await h.call('a','support','POST',body)).status,200);}
    const r=await h.call('a');assert.equal(r.status,429);assert.equal(r.data.error,SUPPORT_LIMITED);
    h.advance(3600000);
  }
  assert.equal((await h.call('a')).status,429);assert.equal(rows(h.DB.sqlite,'support_messages').filter(row=>row.user_id==='a').length,20);
  assert.equal((await h.call('b')).status,200);assert.equal((await h.call('a','support','POST',first)).status,200,'Replayed reference works even at quota');
  h.advance(20*3600000-1);assert.equal((await h.call('a')).status,429);h.advance(1);assert.equal((await h.call('a')).status,200);
});
test('concurrent creates and retries cannot exceed quota or start two simultaneous provider sends',async t=>{
  const h=await harness(t);await h.call('a','bootstrap','GET');
  const send=body=>supportApi({request:{method:'POST'},db:h.DB,uid:'a',email:'a@example.test',body,env:h.env,now:h.now,fetcher:h.fetcher});
  const results=await Promise.allSettled(Array.from({length:8},()=>send(submission())));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,5);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.status===429).length,3);assert.equal(h.sent.length,10);
  const id=rows(h.DB.sqlite,'support_messages')[0].id;h.DB.sqlite.prepare("UPDATE support_messages SET email_state='failed' WHERE id=?").run(id);h.advance(60000);
  let release,started;const ready=new Promise(resolve=>{started=resolve;});h.mail(()=>new Promise(resolve=>{release=()=>resolve(Response.json({data:{succeeded:1,failed:0,failures:[]}}));started();}));
  const retry=()=>supportApi({request:{method:'POST'},db:h.DB,uid:'a',email:'a@example.test',id,body:{},env:h.env,now:h.now,fetcher:h.fetcher});
  const one=retry();await ready;const two=await retry();assert.equal(two.email_state,'sending');assert.equal(h.sent.length,11);release();assert.equal((await one).email_state,'sent');
});
test('lost outcome after provider acceptance keeps one row and can recover an expired sending lease',async t=>{
  const h=await harness(t),body=submission();await h.call('a','bootstrap','GET');
  h.DB.sqlite.exec("CREATE TRIGGER fail_outcome BEFORE UPDATE OF emailed_at ON support_messages BEGIN SELECT RAISE(ABORT,'Synthetic outcome failure'); END");
  assert.equal((await h.call('a','support','POST',body)).status,500);assert.equal(rows(h.DB.sqlite,'support_messages')[0].email_state,'sending');
  h.DB.sqlite.exec('DROP TRIGGER fail_outcome');assert.equal((await h.call('a','support','POST',body)).data.email_state,'sending');assert.equal(h.sent.length,1);
  h.advance(60000);assert.equal((await h.call('a',`support/${body.id}`,'POST',{})).data.email_state,'sent');assert.equal(rows(h.DB.sqlite,'support_messages').length,1);assert.equal(h.sent.length,3,'Two support attempts share a reference, followed by one copy');
});
test('sender copy follows support acceptance, uses account identity and is never repeated',async t=>{
  const h=await harness(t),body=submission({include_app_details:true,app_details:details()});
  h.mail((url,init)=>{
    const mail=JSON.parse(init.body),row=rows(h.DB.sqlite,'support_messages')[0];
    if(mail.to[0]==='support@peakfade.com'){assert.equal(row.email_state,'sending');assert.equal(row.copy_state,null);}
    else{assert.equal(row.email_state,'sent');assert.equal(row.copy_state,'attempted');assert.deepEqual(mail.to,['a@example.test']);}
    return Response.json({data:{succeeded:1,failed:0,failures:[]}});
  });
  const sent=await h.call('a','support','POST',body);assert.equal(sent.data.email_state,'sent');assert.equal(sent.data.copy_sent,true);
  assert.equal(h.sent.length,2);const copy=h.sent[1];
  assert.equal(copy.sender,'Peakfade <form@peakfade.com>');assert.ok(copy.text_body.trimEnd().endsWith('Need help? Reply to this email or write to support@peakfade.com.'));assert.notEqual(copy.sender,loginEmail('a@example.test','123456').sender);assert.deepEqual(copy.custom_headers,[{header:'Reply-To',value:'support@peakfade.com'}]);
  assert.ok(copy.text_body.startsWith('This is a copy of the message you sent to Peakfade support.'));
  for(const text of [body.message,body.id,'Bug report',appDetailsText(details())])assert.ok(copy.text_body.includes(text));
  assert.equal(copy.html_body,undefined);
  h.advance(60000);await h.call('a',`support/${body.id}`,'POST',{});await h.call('a','support','POST',body);assert.equal(h.sent.length,2);
  assert.equal(rows(h.DB.sqlite,'support_messages').length,1);assert.equal(rows(h.DB.sqlite,'support_messages')[0].attempt_count,1);
});
test('copy failure and uncertain metadata never change sent status, expose errors or retry the copy',async t=>{
  for(const failure of ['provider','claim','outcome']){
    const h=await harness(t),body=submission();await h.call('a','bootstrap','GET');
    h.mail((url,init)=>{if(failure==='provider'&&JSON.parse(init.body).to[0]!=='support@peakfade.com')throw new Error('synthetic copy failure');return Response.json({data:{succeeded:1,failed:0,failures:[]}});});
    if(failure!=='provider')h.DB.sqlite.exec(`CREATE TRIGGER fail_copy BEFORE UPDATE OF copy_state ON support_messages WHEN NEW.copy_state='${failure==='claim'?'attempted':'sent'}' BEGIN SELECT RAISE(ABORT,'synthetic copy metadata failure'); END`);
    const result=await h.call('a','support','POST',body);assert.equal(result.status,200);assert.equal(result.data.email_state,'sent');assert.equal(result.data.copy_sent,false);assert.equal(result.data.error,undefined);
    const count=h.sent.length;assert.equal(count,failure==='claim'?1:2);
    if(failure!=='provider')h.DB.sqlite.exec('DROP TRIGGER fail_copy');
    h.advance(60000);await h.call('a',`support/${body.id}`,'POST',{});await h.call('a','support','POST',body);assert.equal(h.sent.length,count);
    assert.equal(rows(h.DB.sqlite,'support_messages')[0].email_state,'sent');
  }
});
test('failed support sends no copy; later retry sends only one, including overlapping late acknowledgements',async t=>{
  const h=await harness(t),body=submission();h.mail(()=>{throw new Error('synthetic failure');});
  const failed=await h.call('a','support','POST',body);assert.equal(failed.data.copy_sent,false);assert.equal(h.sent.length,1);assert.deepEqual(h.sent[0].to,['support@peakfade.com']);
  h.advance(60000);
  let release,started;const ready=new Promise(resolve=>{started=resolve;});
  h.mail(()=>new Promise(resolve=>{release=()=>resolve(Response.json({data:{succeeded:1,failed:0,failures:[]}}));started();}));
  const retry=h.call('a',`support/${body.id}`,'POST',{});await ready;
  h.advance(60000);h.mail(()=>Response.json({data:{succeeded:1,failed:0,failures:[]}}));
  assert.equal((await h.call('a',`support/${body.id}`,'POST',{})).data.copy_sent,true);
  release();assert.equal((await retry).data.email_state,'sent');
  assert.equal(h.sent.filter(mail=>mail.to[0]==='a@example.test').length,1);assert.equal(rows(h.DB.sqlite,'support_messages').length,1);
});
test('copy uses the support header guards and no user-supplied address',()=>{
  const row={id:crypto.randomUUID(),topic:'bug',message:'Hi\r\nBcc: other@example.test\u2028\u202e '+'x'.repeat(500),app_details:null};
  const copy=supportCopyEmail('alex@example.test',row);assert.deepEqual(copy.to,['alex@example.test']);assert.doesNotMatch(copy.subject,/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);assert.ok(Array.from(copy.subject).length<=160);
  assert.ok(copy.text_body.includes(row.message));assert.doesNotMatch(copy.text_body,/App details:/);
  for(const email of ['alex@example.test\r\nBcc: victim@example.test','a@example.test,b@example.test','a<z@example.test'])assert.throws(()=>supportCopyEmail(email,row),/reply address/);
});
for(const mode of ['access','own'])test(`${mode}: JSON includes correspondence, entry deletion keeps it, account deletion removes it without touching another user`,async t=>{
  const h=await harness(t,mode);await h.call('a');await h.call('b');
  const before=rows(h.DB.sqlite,'support_messages');const exported=await h.call('a','export/data.json','GET');
  assert.equal(exported.data.format_version,10);assert.deepEqual(exported.data.tables.support_messages,before.filter(row=>row.user_id==='a'));assert.ok(!Object.hasOwn(exported.data.tables,'login_sessions'));
  assert.equal((await h.call('a','export/support.csv','GET')).status,404);
  assert.ok(OWNED_TABLES.includes('support_messages'));assert.ok(ENTRY_KEEP_TABLES.includes('support_messages'));assert.ok(!ENTRY_DELETE_TABLES.includes('support_messages'));assert.ok(ACCOUNT_DELETE_TABLES.includes('support_messages'));
  const entries=await h.call('a','delete-entries','POST',{confirmation:'DELETE'});assert.equal(entries.status,200);assert.ok(!Object.hasOwn(entries.data.counts,'support_messages'));assert.deepEqual(rows(h.DB.sqlite,'support_messages'),before);
  const removed=await h.call('a','delete-account','POST',{confirmation:'DELETE'});assert.equal(removed.status,200);assert.equal(removed.data.counts.support_messages,1);assert.deepEqual(rows(h.DB.sqlite,'support_messages'),before.filter(row=>row.user_id==='b'));
});
