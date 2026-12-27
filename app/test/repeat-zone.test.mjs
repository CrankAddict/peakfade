import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MiniEvent, choose, paste, type } from './mini-dom.mjs';
import { bootApp, settle } from './amount-app.mjs';
import { writeFixture, dose as apiDose, intent } from './api-write-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';
import { allRights, keyOK } from './mcp-key-fixtures.mjs';
import { occurrences, wallInstant } from '../public/lib/planner.js';
import { nativeInput } from '../public/lib/entry-time.js';
import { renderJabForm } from '../public/lib/render.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';

// repeat-zone-1: Log dose with "Repeat every N days" that replaces a plan keeps that plan's time zone: the logged moment is
// read on that zone's clock, and the first repeated dose is N calendar days later on it. The real app.js, its modules, the
// server and a database; then the same through the API and MCP.
const HOME='Europe/Copenhagen',NY='America/New_York',TOKYO='Asia/Tokyo',OSLO='Europe/Oslo',DAY=86400000;
const CITY={[HOME]:'Copenhagen (Europe)',[NY]:'New York (America)',[TOKYO]:'Tokyo (Asia)',[OSLO]:'Oslo (Europe)'};
const iso=value=>new Date(value).toISOString(),plain=text=>(text??'').replace(/\s+/g,' ').trim();
const PLAN={medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:NY,start_date:'2026-09-04',dose:2.5};
const LINE='Replaces your current plan for this medicine from ',NOW='2026-12-25T21:52:00.000Z';

// The person's account in `account` with `plans`, seen eight minutes after the dose they log, taken at `at`.
async function boot(t,{at=NOW,account=HOME,plans=[{}],seed=async()=>{}}={}) {
  const taken=Date.parse(at),now=taken+8*60000,made=[];let clock=now-150*DAY;
  const h=await bootApp(t,{now,app:{now:()=>clock},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;};
    await ok('settings','PUT',{timezone:account,time_format:'24',weight_unit:'kg'});
    for(const plan of plans)made.push((await ok('plans','POST',{...PLAN,...plan})).id);
    clock=now;await seed({ok,made});
  }});
  const data=async()=>{const r=await h.call('bootstrap');assert.equal(r.status,200);return r.data;};
  return Object.assign(h,{made,taken,now,data,
    // Log dose, filled in as the person does: the date and time on the clock of `zone`.
    async log({repeat=7,zone=account,medicine='tirzepatide'}={}) {
      h.$('[data-action="log"]').click();await settle();const form=h.$('#jab-form'),field=name=>h.$(`[name="${name}"]`,form),entered=nativeInput(taken,zone);
      const set=async(name,value,write=paste)=>{write(field(name),value);field(name).dispatchEvent(new MiniEvent('change',{bubbles:true}));await settle();};
      choose(field('medication_id'),medicine);await settle();if(zone!==account){choose(field('timezone'),zone);await settle();}
      await set('date',entered.date);await set('time',entered.time);await set('dose','2.5',type);if(repeat)await set('repeat_days',String(repeat),type);
      return {form,field,host:()=>h.$('#repeat-plan',form),line:()=>plain(h.$('#repeat-plan p.fine',form)?.textContent),
        async pick(id){choose(field('replace_plan_id'),id);await settle();},
        notice:()=>h.$('#plan-save-notice-text',form)?plain(h.$('#plan-save-notice-text',form).textContent):null,error:()=>plain(h.$('#jab-error',form).textContent),
        async save(button='[type="submit"]'){const from=h.writes().length;h.$(button,form).click();await settle();return h.writes().slice(from);}};
    }});
}
const stored=plan=>Object.fromEntries(['rule','interval_days','timezone','local_time','start_date','fold','dose'].map(key=>[key,plan[key]]));
const series=(timezone,local_time,start_date,interval_days=7,fold='earlier')=>({rule:'interval',interval_days,timezone,local_time,start_date,fold,dose:2.5});
// What was saved: the new plan is `expected`, it takes over from the start of its first day on its own clock, and the logged dose
// is at its moment, in the zone it was entered in.
async function saved(h,old,expected,zone) {
  const data=await h.data(),plan=data.plans.find(p=>p.replaces_id===old),from=iso(Math.max(h.now,wallInstant(expected.start_date,'00:00',expected.timezone)));
  assert.deepEqual(stored(plan),expected);assert.equal(plan.valid_from_at,from);assert.equal(data.plans.find(p=>p.id===old).valid_until_at,from);
  const [jab,...more]=data.jabs;assert.deepEqual([jab.occurred_at,jab.timezone,more],[iso(h.taken),zone,[]]);
  return {data,plan,doses:occurrences(data,h.now,h.now+400*DAY).filter(o=>o.plan_id===plan.id)};
}

// [what it is, the dose and the account, the plan's zone, the day the dialog names, the new plan, its first dose]
const CASES=[
  ['a New York plan, an account in Copenhagen',{},NY,'1 Jan 2027',series(NY,'16:52','2027-01-01'),'2027-01-01T21:52:00.000Z'],
  ['a Copenhagen plan, an account in New York',{account:NY,at:'2026-12-25T14:52:00.000Z'},HOME,'1 Jan 2027',series(HOME,'15:52','2027-01-01'),'2027-01-01T14:52:00.000Z'],
  ['still the day before on the plan’s clock',{at:'2026-12-26T02:30:00.000Z'},NY,'1 Jan 2027',series(NY,'21:30','2027-01-01'),'2027-01-02T02:30:00.000Z'],
  ['already the next day on the plan’s clock',{account:NY,at:'2026-12-26T02:30:00.000Z'},HOME,'2 Jan 2027',series(HOME,'03:30','2027-01-02'),'2027-01-02T02:30:00.000Z'],
  // New York's clocks go forward on Sun 14 Mar 2027, Copenhagen's on Sun 28 Mar.
  ['the plan’s clock changes before the first repeated dose',{at:'2027-03-12T22:00:00.000Z'},NY,'19 Mar',series(NY,'17:00','2027-03-19'),'2027-03-19T21:00:00.000Z'],
  ['that change, for a dose late in the evening',{at:'2027-03-13T04:30:00.000Z'},NY,'19 Mar',series(NY,'23:30','2027-03-19'),'2027-03-20T03:30:00.000Z'],
  ['the account’s clock changes before the first repeated dose',{at:'2027-03-26T21:00:00.000Z'},NY,'2 Apr',series(NY,'17:00','2027-04-02'),'2027-04-02T21:00:00.000Z'],
  ['the plan’s clock changes, an account in New York',{account:NY,at:'2027-03-26T16:00:00.000Z'},HOME,'2 Apr',series(HOME,'17:00','2027-04-02'),'2027-04-02T15:00:00.000Z'],
  // 01:30 happens twice in New York on Sun 1 Nov 2026, and 02:30 not at all on Sun 14 Mar 2027.
  ['the first of two equal clock times',{at:'2026-11-01T05:30:00.000Z'},NY,'8 Nov',series(NY,'01:30','2026-11-08'),'2026-11-08T06:30:00.000Z'],
  ['the second of two equal clock times',{at:'2026-11-01T06:30:00.000Z'},NY,'8 Nov',series(NY,'01:30','2026-11-08',7,'later'),'2026-11-08T06:30:00.000Z'],
  ['the first repeated dose at a clock time that happens twice',{at:'2026-10-25T05:30:00.000Z'},NY,'1 Nov',series(NY,'01:30','2026-11-01'),'2026-11-01T05:30:00.000Z'],
  ['the first repeated dose at a clock time that is skipped',{at:'2027-03-07T07:30:00.000Z'},NY,'14 Mar',series(NY,'02:30','2027-03-14'),null],
  ['one clock under two names',{},OSLO,'1 Jan 2027',series(OSLO,'22:52','2027-01-01'),'2027-01-01T21:52:00.000Z'],
];
test('the new plan has the replaced plan’s zone, and the logged moment and N days later on its clock; the dialog names that day',async t=>{
  for(const [name,options,timezone,day,expected,first] of CASES)await t.test(name,async t=>{
    const h=await boot(t,{...options,plans:[{timezone}]}),l=await h.log(),account=options.account??HOME;assert.equal(l.line(),`${LINE}${day} in ${CITY[timezone]}`);
    // The request is the one of before: what was entered, and no zone for the plan.
    const [{method,path,status,body},...more]=await l.save();assert.deepEqual([method,path,status,more.length],['POST','add-jab',201,0],l.error());
    assert.deepEqual([Object.keys(body),body.jab.occurred_at,body.jab.timezone,body.repeat_days],[['jab','repeat_days'],iso(h.taken),account,7]);
    const {doses:[next,second]}=await saved(h,h.made[0],expected,account);assert.deepEqual([next.original_date,next.scheduled_at,next.clock_gap],[expected.start_date,first,first===null]);
    if(first===null)assert.deepEqual([second.original_date,second.scheduled_at],['2027-03-21','2027-03-21T06:30:00.000Z']);
  });
});
test('a repeated clock time stays the first or the second one when the plan meets such a night again',async t=>{
  // Sun 7 Nov 2027 is 53 weeks after Sun 1 Nov 2026, and 01:30 happens twice that night too.
  for(const at of ['2026-11-01T05:30:00.000Z','2026-11-01T06:30:00.000Z']){
    const h=await boot(t,{at});await (await h.log()).save();const data=await h.data(),[dose]=occurrences(data,Date.parse('2027-11-07T00:00:00Z'),Date.parse('2027-11-08T00:00:00Z'));
    assert.equal(dose.scheduled_at,at.replace('2026-11-01','2027-11-07'));
  }
});
test('the logged dose keeps the zone it was entered in, which plays no part in the plan',async t=>{
  const h=await boot(t),l=await h.log({zone:TOKYO});assert.equal(l.field('time').value,'06:52');assert.equal(l.line(),`${LINE}1 Jan 2027 in ${CITY[NY]}`);
  assert.equal((await l.save())[0].status,201);await saved(h,h.made[0],series(NY,'16:52','2027-01-01'),TOKYO);
});
test('two current plans of the medicine: the chosen one gives the zone, and the other stays as it is',async t=>{
  const plans=[{timezone:NY},{timezone:TOKYO,start_date:'2026-09-05'},{timezone:HOME,start_date:'2026-09-06'}];
  for(const [i,line,expected] of [[0,`1 Jan 2027 in ${CITY[NY]}`,series(NY,'16:52','2027-01-01')],[1,`2 Jan 2027 in ${CITY[TOKYO]}`,series(TOKYO,'06:52','2027-01-02')],[2,'1 Jan 2027',series(HOME,'22:52','2027-01-01')]]){
    const h=await boot(t,{plans}),l=await h.log(),before=(await h.data()).plans;assert.equal(l.line(),`${LINE}1 Jan 2027 in ${CITY[NY]}`,'until one is chosen, the first');
    await l.pick(h.made[i]);assert.equal(l.line(),LINE+line);const [sent]=await l.save();assert.deepEqual([sent.body.replace_plan_id,sent.status],[h.made[i],201]);
    const {data}=await saved(h,h.made[i],expected,HOME),others=list=>list.filter(p=>h.made.includes(p.id)&&p.id!==h.made[i]);assert.deepEqual(others(data.plans),others(before));
  }
  const h=await boot(t,{plans}),refused=await h.call('add-jab','POST',{jab:{occurred_at:NOW,timezone:HOME,medication_id:'tirzepatide',dose:2.5,site_id:null,notes:''},repeat_days:7});
  assert.deepEqual([refused.status,refused.data.code],[400,'choose_plan_to_replace']);assert.deepEqual([(await h.data()).jabs,(await h.data()).plans.length],[[],3]);
});

// Fridays at 17:00 in New York: 8 Jan is moved to 20:30 and 15 Jan is skipped. The dose is logged there on Fri 25 Dec at 21:30,
// when it is Saturday in Copenhagen.
const changed=async({ok,made:[id]})=>{await ok(`occurrences/${id}:2027-01-08`,'PUT',{action:'move',date:'2027-01-08',time:'20:30'});await ok(`occurrences/${id}:2027-01-15`,'PUT',{action:'skip'});};
const MOVED=['2027-01-08','2027-01-09T01:30:00.000Z','planned'],SKIPPED=['2027-01-15',null,'skipped'];
test('a move and a skip on the old plan: what the notice names is what the server leaves out, on the plan’s own days',async t=>{
  for(const [repeat,start,notice,kept] of [
    [7,'2027-01-01',null,[MOVED,SKIPPED]],
    [14,'2027-01-08','1 skipped dose no longer fits the new schedule and will be removed: 15 Jan 2027. Save anyway?',[MOVED]],
    [21,'2027-01-15',null,[SKIPPED]],
    [10,'2027-01-04','2 moved or skipped doses no longer fit the new schedule and will be removed: 8 Jan 2027 (moved to 20:30 EST), 15 Jan 2027 (skipped). Save anyway?',[]],
  ]){
    const h=await boot(t,{at:'2026-12-26T02:30:00.000Z',seed:changed}),l=await h.log({repeat});let sent=await l.save();
    if(notice){assert.deepEqual(sent,[],'nothing is sent before the answer');assert.equal(l.notice(),notice);sent=await l.save('[data-plan-save="anyway"]');}
    assert.deepEqual(sent.map(r=>[r.path,r.status]),[['add-jab',201]],`${repeat} days: ${l.notice()}`);const {data,plan}=await saved(h,h.made[0],series(NY,'21:30',start,repeat),HOME);
    assert.deepEqual(data.occurrence_overrides.filter(o=>o.plan_id===plan.id).map(o=>[o.original_date,o.scheduled_at,o.status]).sort(),kept,`${repeat} days`);
  }
});

test('without a plan to replace a repeat uses the account’s zone, beside another medicine’s plan in New York',async t=>{
  const h=await boot(t,{plans:[{medication_id:'ozempic',dose:.5}]}),before=(await h.data()).plans,l=await h.log();assert.equal(l.host().innerHTML,'');
  assert.equal((await l.save())[0].status,201);const {plans}=await h.data(),plan=plans.find(p=>p.id!==h.made[0]);
  assert.deepEqual([stored(plan),plan.replaces_id,plan.valid_from_at],[series(HOME,'22:52','2027-01-01'),null,null]);assert.deepEqual(plans.filter(p=>p.id===h.made[0]),before);
});
test('a plan in the account’s own zone: the text, the markup, the request and what is saved are as before',async t=>{
  for(const [options,account,time] of [[{},HOME,'22:52'],[{account:NY},NY,'16:52']]){
    const h=await boot(t,{...options,plans:[{timezone:account}]}),l=await h.log(),key=JSON.stringify(['2027-01-01',7,'2027-01-01',null,h.made]).replaceAll('"','&quot;');
    assert.equal(l.host().outerHTML,`<div id="repeat-plan" data-key="${key}"><p class="fine">${LINE}1 Jan 2027</p></div>`);
    const [{body,status}]=await l.save();assert.equal(status,201);assert.deepEqual(body,{jab:{occurred_at:NOW,timezone:account,medication_id:'tirzepatide',dose:2.5,site_id:'',notes:'',pain:null,vial_id:null},repeat_days:7});
    await saved(h,h.made[0],series(account,time,'2027-01-01'),account);
  }
});
test('Log dose without a repeat, and Log dose drawn with one from the start',async t=>{
  const at='2027-03-13T04:30:00.000Z',h=await boot(t,{at}),l=await h.log({repeat:null});assert.equal(l.host().innerHTML,'');
  assert.deepEqual((await l.save()).map(r=>[r.method,r.path,r.status]),[['POST',`occurrences/${h.made[0]}:2027-03-12`,201]],'it is that Friday’s planned dose');
  const data=await h.data();assert.deepEqual([data.jabs.length,data.plans.length,data.plans[0].valid_until_at],[1,1,null]);
  assert.match(renderJabForm(data,{now:h.now,at:h.taken,repeatDays:7}),/from 19 Mar in New York \(America\)<\/p>/);
});

// The API's own account is in Copenhagen; its weekly plan is put in New York here. It is 16 Nov 2026, 13:00 in Copenhagen.
async function client(t,mcp) {
  const f=mcp?await mcpFixture(t):writeFixture(t),{key}=await f.key('owner',mcp?{...allRights,name:'Agent'}:{can_write:true}),sql=f.db.sqlite;
  sql.exec("UPDATE plans SET timezone='America/New_York' WHERE id='plan';INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES('owner','plan','2026-11-23',NULL,'skipped',NULL)");
  const send=async record=>{
    const token=await f.version(key),id=intent(f.now());if(mcp)return keyOK(await f.tool(key,'save_record',{type:'dose_action',record,idempotency_key:id,expected_version:token}));
    const r=await f.save(key,'dose-actions',record,{id,token});assert.equal(r.status,200,JSON.stringify(r.body));return r.body;
  };
  const plans=()=>sql.prepare("SELECT id,brand_id,rule,interval_days,timezone,local_time,start_date,fold,replaces_id,valid_from_at,valid_until_at FROM plans WHERE id<>'plan'").all().map(row=>({...row}));
  return {f,send,plans,old:()=>sql.prepare("SELECT valid_until_at FROM plans WHERE id='plan'").get().valid_until_at,
    rows:id=>sql.prepare('SELECT original_date,scheduled_at,status FROM occurrence_overrides WHERE plan_id=? ORDER BY original_date').all(id).map(row=>Object.values(row)),
    jabs:()=>sql.prepare("SELECT occurred_at,timezone FROM jabs WHERE id<>'dose'").all().map(row=>Object.values(row))};
}
const row=(local_time,start_date,valid_from_at,more={})=>({brand_id:'ozempic',rule:'interval',interval_days:7,timezone:NY,local_time,start_date,fold:'earlier',replaces_id:'plan',valid_from_at,valid_until_at:null,...more});
for(const mcp of [false,true]){
  const name=mcp?'MCP save_record':'API dose-actions';
  test(`${name}: log_and_plan, and plan with a repeat, keep the replaced plan’s zone`,async t=>{
    // [the action and its moment, the new plan, its moves and skips]. A skip on Mon 23 Nov fits none of them.
    for(const [action,occurred_at,expected,rows] of [
      ['log_and_plan','2026-11-16T03:30:00.000Z',row('22:30','2026-11-22','2026-11-22T05:00:00.000Z'),[]],
      // A planned first dose keeps its own moment, to the second.
      ['plan','2026-11-18T03:30:20.000Z',row('22:30','2026-11-17','2026-11-17T05:00:00.000Z'),[['2026-11-17','2026-11-18T03:30:20.000Z','planned']]],
    ]){
      const c=await client(t,mcp),answer=await c.send({action,jab:{...apiDose,occurred_at},repeat_days:7}),[{id,...plan},...more]=c.plans();
      assert.deepEqual([plan,more],[expected,[]],action);assert.equal(c.old(),expected.valid_from_at);assert.deepEqual(c.rows(id),rows);
      assert.deepEqual(answer.removed_overrides,[{occurrence_id:'plan:2026-11-23',original_date:'2026-11-23',kind:'skipped'}]);assert.deepEqual(c.jabs(),action==='plan'?[]:[[occurred_at,HOME]]);
    }
    // Sun 7 Nov 2027, the second 01:30 of that night in New York.
    const c=await client(t,mcp);await c.send({action:'plan',jab:{...apiDose,occurred_at:'2027-11-07T06:30:00.000Z'},repeat_days:7,replace_plan_id:'plan'});const [{id,...plan}]=c.plans();
    assert.deepEqual(plan,row('01:30','2027-11-07','2027-11-07T04:00:00.000Z',{fold:'later'}));assert.deepEqual(c.rows(id),[],'its moment needs no move');
  });
  test(`${name}: a planned dose without a repeat, and a repeat without a plan to replace, use the account’s zone`,async t=>{
    const c=await client(t,mcp);await c.send({action:'plan',jab:{...apiDose,occurred_at:'2026-11-18T03:30:00.000Z'}});await c.send({action:'log_and_plan',jab:{...apiDose,medication_id:'wegovy',occurred_at:'2026-11-16T03:30:00.000Z'},repeat_days:7});
    const free={timezone:HOME,replaces_id:null};assert.deepEqual(c.plans().map(({id,...plan})=>plan).sort((a,b)=>a.brand_id.localeCompare(b.brand_id)),
      [row('04:30','2026-11-18',null,{...free,rule:'single',interval_days:null}),row('04:30','2026-11-23',null,{...free,brand_id:'wegovy'})]);assert.equal(c.old(),null);
  });
}

test('repeat-zone-1 shell and wiring: the version, no new shell file, one rule for the app and the server',()=>{
  assert.equal(SHELL_VERSION,'repeat-zone-1');assert.equal(SHELL_PATHS.length,92);
  for(const file of ['public/lib/jab-controller.js','server/add-jab.js'])assert.match(readFileSync(new URL('../'+file,import.meta.url),'utf8'),/repeatSettings\((?:data\.)?settings,old\)/,file);
});
