import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { runReminders,reminderSubrequestBudget,CATCH_UP_MS } from '../server/reminders.js';

const NOW=Date.parse('2030-03-14T08:00:00Z');
const vapid={VAPID_PUBLIC_KEY:'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',VAPID_PRIVATE_KEY:'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',VAPID_SUBJECT:'mailto:synthetic@example.test'};
const keys={p256dh:'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',auth:'BTBZMqHH6r4Tts7J_aSIgg'};
const insert=(db,table,values)=>{const columns=Object.keys(values);db.prepare(`INSERT INTO ${table}(${columns}) VALUES(${columns.map(()=>'?')})`).run(...Object.values(values));};

// Independent accounting at the actual D1/fetch boundary. Batch internals are
// ordinary SQLite work and must not be counted as additional subrequests.
function counted(base,transport,limit){
  const calls=[],originals=new WeakMap();
  const spend=(kind,sql='')=>{calls.push({kind,sql});assert.ok(calls.length<=limit,`subrequest ${calls.length} exceeds ${limit}`);};
  function wrap(raw,sql){
    const statement={bind:(...args)=>wrap(raw.bind(...args),sql)};originals.set(statement,raw);
    for(const method of ['first','all','run'])statement[method]=(...args)=>{spend(method,sql);return raw[method](...args);};
    return statement;
  }
  return {calls,db:{prepare:sql=>wrap(base.prepare(sql),sql),batch:statements=>{spend('batch');return base.batch(statements.map(s=>originals.get(s)??s));}},
    fetcher:(...args)=>{spend('fetch');return transport(...args);}};
}
function fixture(t,{people=40,channel='email',devices=1,events=false}={}){
  const base=database();t.after(()=>base.close());
  const batch=base.batch.bind(base);let tail=Promise.resolve();base.batch=ops=>{const work=tail.then(()=>batch(ops));tail=work.catch(()=>{});return work;};
  for(let i=0;i<people;i++){
    const uid='person-'+String(i).padStart(3,'0');
    insert(base.sqlite,'users',{user_id:uid,email:uid+'@example.test'});insert(base.sqlite,'settings',{user_id:uid});
    insert(base.sqlite,'reminder_preferences',{user_id:uid,enabled:1,channel,coach_changes:1,supply_low:1,enabled_at:NOW-60000});
    insert(base.sqlite,'plans',{user_id:uid,id:'plan-'+i,substance_id:'semaglutide',brand_id:'ozempic',rule:'interval',interval_days:1,local_time:'08:00',timezone:'UTC',start_date:'2030-03-14',dose:1});
    for(let d=0;d<devices;d++)insert(base.sqlite,'push_subscriptions',{user_id:uid,id:'device-'+i+'-'+d,endpoint:'https://web.push.apple.com/'+i+'/'+d,...keys,created_at:NOW});
    if(events){
      insert(base.sqlite,'vials',{user_id:uid,id:'supply-'+i,type:'Other',name:'Synthetic',pieces:10});
      insert(base.sqlite,'reminder_events',{user_id:uid,id:'event-'+i,kind:i%2?'supply':'coach',supply_id:i%2?'supply-'+i:null,occurred_at:NOW});
    }
  }
  const env={DB:base,...vapid,SMTP2GO_API_KEY:'synthetic',COACH_APP_ROOT:'https://app.peakfade.com/'};
  const sends=[];let at=NOW;
  const transport=async(url,init)=>{
    const channel=url.includes('smtp2go')?'email':'push';sends.push({channel,at,url,init});
    await new Promise(resolve=>setTimeout(resolve,2));
    return channel==='email'?Response.json({data:{succeeded:1,failed:0,failures:[]}}):new Response(null,{status:201});
  };
  return {base,env,sends,setTime:v=>{at=v;},async tick({fetcher=transport,vars={}}={}){
    const config={...env,...vars},meter=counted(base,fetcher,reminderSubrequestBudget(config)),logs=[];
    const result=await runReminders({...config,DB:meter.db},{now:()=>at,fetcher:meter.fetcher,log:line=>logs.push(JSON.parse(line))});
    assert.equal(logs.length,1);assert.deepEqual(logs[0],result);assert.equal(result.budget_used,meter.calls.length);
    assert.equal(meter.calls.at(-1).kind,'batch','reserved closing batch always runs last');
    assert.doesNotMatch(JSON.stringify(logs),/person-|device-|example\.test|smtp2go|p256dh|medicine|dose|@/);
    return {...result,actual:meter.calls};
  }};
}
test('D1 budget defaults, positive overrides, invalid values and Paid ceiling',()=>{
  assert.equal(reminderSubrequestBudget(),45);
  for(const value of [undefined,null,0,'0',-1,'-1',1.5,'1.5','',true,{},'45x',' 45','Infinity',Number.MAX_SAFE_INTEGER+1])assert.equal(reminderSubrequestBudget({REMINDER_SUBREQUEST_BUDGET:value}),45);
  for(const value of [1,'8',45,'50',1000,'1001',Number.MAX_SAFE_INTEGER])assert.equal(reminderSubrequestBudget({REMINDER_SUBREQUEST_BUDGET:value}),Math.min(Number(value),1000));
});
for(const [channel,people,devices,baseTargets] of [['email',40,1,40],['push',40,1,40],['both',20,1,40],['both',14,2,42]]){
  for(const prepared of [false,true])for(const events of [false,true])test(`D1 counted burst ${channel}/${devices}: ${prepared?'prepared':'unprepared'} plans, ${events?'with':'without'} change events`,{timeout:15000},async t=>{
    const h=fixture(t,{people,channel,devices,events}),targets=baseTargets*(events?2:1),runs=[];
    if(prepared){h.setTime(NOW-60000);for(let i=0;i<10;i++){const r=await h.tick();if(!r.backlog_plans)break;}assert.equal(h.sends.length,0);}
    let finished;
    for(let minute=0;minute<=CATCH_UP_MS/60000;minute++){
      h.setTime(NOW+minute*60000);const r=await h.tick();runs.push(r);
      assert.equal(r.run_errors,0);assert.equal(r.unknown,0);assert.equal(r.failed,0);assert.equal(r.expired_unsent,0);assert.equal(r.expired_events,0);
      assert.ok(r.budget_used<=45);assert.ok(r.email_deliveries<=25);assert.ok(r.push_deliveries<=10);
      const states=h.base.sqlite.prepare('SELECT state,claimed_at,claim_token FROM reminder_deliveries WHERE due_at<=?').all(NOW);
      assert.equal(states.filter(s=>s.claimed_at!=null).length,h.sends.length);
      assert.ok(states.every(s=>s.state==='sent'||s.state==='pending'));
      assert.ok(states.filter(s=>s.state==='pending').every(s=>s.claimed_at==null&&s.claim_token==null));
      if(h.sends.length===targets){finished=minute;break;}
    }
    assert.ok(finished<=15,`only ${h.sends.length}/${targets} targets drained`);assert.equal(runs.at(-1).backlog_due_now,0);
    assert.equal(runs.at(-1).backlog_plans,0);assert.equal(runs.at(-1).backlog_events,0);
    for(const send of h.sends.filter(s=>s.channel==='push'))assert.equal(Number(send.init.headers.TTL),900-(send.at-NOW)/1000);
    const sent=h.sends.length;await Promise.all([h.tick(),h.tick()]);assert.equal(h.sends.length,sent);
    t.diagnostic(JSON.stringify({channel,devices,prepared,events,targets,last_minute:finished,max_budget:Math.max(...runs.map(r=>r.budget_used)),max_sent:Math.max(...runs.map(r=>r.sent)),deferred:runs.reduce((n,r)=>n+r.deferred,0)}));
  });
}
test('D1 grouped cost is three batches plus one fetch per target, including one final batch',async t=>{
  const h=fixture(t,{people:1,channel:'both',devices:2});h.setTime(NOW-60000);await h.tick();h.setTime(NOW);
  const r=await h.tick();assert.equal(r.sent,3);assert.equal(r.budget_used,10);
  assert.equal(r.actual.filter(c=>c.kind==='batch').length,6);assert.equal(r.actual.filter(c=>c.kind==='all').length,1);assert.equal(r.actual.filter(c=>c.kind==='fetch').length,3);
});
test('D1 every admitted target across both groups and channels enters transport before any response',{timeout:10000},async t=>{
  const h=fixture(t,{people:2,channel:'both',devices:2});h.setTime(NOW-60000);await h.tick();h.setTime(NOW);
  let release,entered=0;const waiting=new Promise(resolve=>{release=resolve;}),channels=[];
  const r=await h.tick({fetcher:async url=>{
    channels.push(url.includes('smtp2go')?'email':'push');if(++entered===6)release();await waiting;
    assert.equal(entered,6);return url.includes('smtp2go')?Response.json({data:{succeeded:1,failed:0,failures:[]}}):new Response(null,{status:201});
  }});
  assert.equal(r.sent,6);assert.equal(r.budget_used,16);assert.equal(channels.filter(c=>c==='email').length,2);assert.equal(channels.filter(c=>c==='push').length,4);
});
test('D1 raising every work bound cannot bypass the Free subrequest budget',async t=>{
  const h=fixture(t,{people:40,channel:'both',devices:2,events:true});
  const vars=Object.fromEntries(['PLAN','EVENT','EMAIL','PUSH','CLEANUP'].map(key=>['REMINDER_'+key+'_LIMIT','9999']));
  for(let minute=0;minute<3;minute++){
    h.setTime(NOW+minute*60000);const r=await h.tick({vars});assert.ok(r.budget_used<=45);assert.equal(r.run_errors,0);assert.equal(r.unknown,0);
    assert.equal(h.base.sqlite.prepare('SELECT count(*) n FROM reminder_deliveries WHERE claimed_at IS NOT NULL').get().n,h.sends.length);
  }
});
test('D1 Paid budget is independently counted when all 25 email and 10 push slots are admitted',async t=>{
  const h=fixture(t,{people:40,channel:'both'}),vars={REMINDER_SUBREQUEST_BUDGET:'9999'};h.setTime(NOW-60000);
  for(let i=0;i<4;i++)await h.tick({vars});h.setTime(NOW);
  const r=await h.tick({vars});assert.equal(r.sent,35);assert.equal(r.email_deliveries,25);assert.equal(r.push_deliveries,10);
  assert.equal(r.budget_used,114);assert.equal(r.deferred,0);assert.equal(r.run_errors,0);
});
test('D1 exact admission boundary reserves send, final update and closing before any claim',async t=>{
  const h=fixture(t,{people:4,channel:'both',devices:2});h.setTime(NOW-60000);await h.tick();h.setTime(NOW);
  const rejected=await h.tick({vars:{REMINDER_SUBREQUEST_BUDGET:7}});
  assert.equal(rejected.budget_used,4);assert.equal(rejected.sent,0);assert.equal(rejected.deferred,12);assert.equal(h.sends.length,0);
  assert.equal(h.base.sqlite.prepare('SELECT count(*) n FROM reminder_deliveries WHERE claimed_at IS NOT NULL').get().n,0);
  const admitted=await h.tick({vars:{REMINDER_SUBREQUEST_BUDGET:8}});
  assert.equal(admitted.budget_used,8);assert.equal(admitted.sent,1);assert.equal(admitted.deferred,11);assert.equal(admitted.unknown,0);
  assert.equal(h.base.sqlite.prepare("SELECT count(*) n FROM reminder_deliveries WHERE state='claimed'").get().n,0);
  await h.tick();assert.equal(h.sends.length,12,'all deferred targets remain deliverable');
});
test('D1 every small budget respects the ceiling and retains its closing read',async t=>{
  for(const limit of [1,2,3,4,5,6,7,8,9,10,11,15,44,45,50,1000]){
    const h=fixture(t,{people:4,channel:'both',devices:2});h.setTime(NOW-60000);await h.tick();h.setTime(NOW);
    const r=await h.tick({vars:{REMINDER_SUBREQUEST_BUDGET:limit}});assert.ok(r.budget_used<=limit);assert.equal(r.run_errors,0);assert.equal(r.unknown,0);
    assert.equal(h.base.sqlite.prepare('SELECT count(*) n FROM reminder_deliveries WHERE claimed_at IS NOT NULL').get().n,h.sends.length);
    if(limit<4){assert.equal(r.budget_used,1);assert.equal(r.deferred,12);assert.equal(r.backlog_due_now,12);}
  }
});
test('D1 failed, unknown and expired-subscription outcomes still fit reserved final writes',async t=>{
  for(const status of [429,404,410,'network']){
    const h=fixture(t,{people:1,channel:'both',devices:2});h.setTime(NOW-60000);await h.tick();h.setTime(NOW);
    const r=await h.tick({vars:{REMINDER_SUBREQUEST_BUDGET:10},fetcher:async()=>{if(status==='network')throw new Error('Synthetic loss');return new Response(null,{status});}});
    assert.equal(r.budget_used,10);assert.equal(r.run_errors,0);assert.equal(status==='network'?r.unknown:r.failed,3);
    assert.equal(h.base.sqlite.prepare("SELECT count(*) n FROM reminder_deliveries WHERE state='claimed'").get().n,0);
    if([404,410].includes(status))assert.equal(h.base.sqlite.prepare('SELECT count(*) n FROM push_subscriptions').get().n,0);
    const again=await h.tick();assert.equal(again.sent,0);
  }
});
test('D1 counts cleanup, stale events and a failed query while retaining the closing reservation',async t=>{
  const h=fixture(t,{people:1,events:true});h.setTime(NOW+CATCH_UP_MS+1);
  insert(h.base.sqlite,'reminder_deliveries',{user_id:'person-000',event_key:'old',target:'email',kind:'coach',due_at:NOW,expires_at:NOW+CATCH_UP_MS});
  const r=await h.tick();assert.equal(r.expired_unsent,1);assert.equal(r.expired_events,1);assert.equal(r.budget_used,8);
  insert(h.base.sqlite,'reminder_deliveries',{user_id:'person-000',event_key:'error-pending',target:'email',kind:'coach',due_at:NOW+CATCH_UP_MS+1,expires_at:NOW+2*CATCH_UP_MS});
  const meter=counted(h.base,async()=>assert.fail('No fetch expected'),45),db=meter.db,prepare=db.prepare;
  db.prepare=sql=>{const original=prepare(sql);if(sql.startsWith('UPDATE reminder_deliveries')){const bind=original.bind;original.bind=(...args)=>{const bound=bind(...args),all=bound.all;bound.all=async()=>{await all();throw new Error('synthetic private query failure');};return bound;};}return original;};
  const logs=[];await assert.rejects(runReminders({...h.env,DB:db},{now:()=>NOW+CATCH_UP_MS+1,fetcher:meter.fetcher,log:s=>logs.push(JSON.parse(s))}),/Reminder scheduler failed/);
  assert.equal(logs.length,1);assert.equal(logs[0].budget_used,meter.calls.length);assert.equal(meter.calls.length,2);assert.ok(logs[0].run_errors>0);assert.doesNotMatch(JSON.stringify(logs),/private query failure/);
  assert.equal(logs[0].backlog_due_now,1);assert.equal(logs[0].deferred,0,'query failures are not misreported as budget deferrals');
});
