import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { bootApp, settle } from './amount-app.mjs';
import { renderDueCard } from '../public/lib/due-ui.js';
import { dueOccurrences, earlyMatches } from '../public/lib/due.js';
import { wallInstant } from '../public/lib/planner.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';

// overview-zone-1: Overview's question about a logged dose near a planned one, and the line after answering, give that dose's
// time on the plan's clock. They name the plan's zone when the dose's own zone shows another time at that moment. The real
// app.js, its modules, the server and a database. The main case: a weekly dose on Fridays at 17:00 in New York, and a dose
// logged in Copenhagen on Fri 25 Dec 2026 at 22:52, eight minutes before it, without marking it as the planned one.
const HOME='Europe/Copenhagen',NY='America/New_York',MIN=60000,NBSP='\u00a0',EARLY='Did you take it early?',DUE='Did you take it?';
const iso=value=>new Date(value).toISOString(),plain=text=>(text??'').replace(/\s+/g,' ').trim();
const WEEKLY={medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:NY,start_date:'2026-12-25',dose:2.5};

// The person's Overview with one plan and one dose without a link. zone: of the logged dose, null for a dose without a saved
// one. logged and after: minutes from the planned time to the logged dose and to now.
async function boot(t,{plan={},zone=HOME,settings={},logged=-8,after=-5}={}) {
  const PLAN={...WEEKLY,...plan},slot=wallInstant(PLAN.start_date,PLAN.local_time,PLAN.timezone),now=slot+after*MIN,made={slot,at:slot+logged*MIN};let clock=now;
  const h=await bootApp(t,{now,hash:'#home',app:{now:()=>clock},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;};
    if(Object.keys(settings).length)await ok('settings','PUT',{timezone:HOME,time_format:'24',weight_unit:'kg',...settings});
    clock=slot-5*86400000;made.path=`occurrences/${(await ok('plans','POST',PLAN)).id}:${PLAN.start_date}`;
    clock=made.at;made.dose=(await ok('jabs','POST',{medication_id:PLAN.medication_id,occurred_at:iso(clock),timezone:zone??HOME,dose:PLAN.dose,site_id:null,notes:''})).id;
    if(zone===null)s.DB.sqlite.prepare('UPDATE jabs SET timezone=NULL WHERE id=?').run(made.dose);
    clock=now;
  }});
  const text=selector=>plain(h.$(selector,h.$('#due-card-slot'))?.textContent)||null;
  return Object.assign(h,{made,now,
    // [the section's heading, the planned time, the question], and the line after answering.
    asked:()=>[text('h2'),text('.entry-date'),text('.due-match')],answered:()=>[text('h2'),text('.due-confirmation p')],
    async press(selector){const from=h.requests.length;h.$(selector,h.$('#due-card-slot')).click();await settle();return h.requests.slice(from).map(r=>[r.method,r.path,r.body,r.status]);}});
}
const question=when=>`You logged one ${when}. Was that it?`,after=time=>`Tirzepatide · Logged · ${time}`;
// Both sections of one case, before the planned time and after it, and the line after Yes in each. when: [day, time, line].
// line: the time in the line after Yes where it is not the question's. Since plan-zone-1 the line names the plan's zone also
// when the account's clock shows another time; the question still goes by the dose's own zone alone.
async function both(t,[day,time,line=time],options={},label=`${day} ${time}`) {
  for(const [heading,minutes] of [[EARLY,-5],[DUE,5]]){
    const h=await boot(t,{...options,after:minutes});assert.deepEqual([h.asked()[0],h.asked()[2]],[heading,question(`${day} · ${time}`)],label);
    await h.press('[data-due-action="link"]');assert.deepEqual(h.answered(),[heading,after(line)],label);
  }
}
const JUNE={start_date:'2026-06-26'},DAY='Fri 25 Dec';

test('Did you take it early?: a dose logged in Copenhagen for a plan in New York; the question and the line after answering name New York’s zone',async t=>{
  const h=await boot(t);assert.deepEqual(h.asked(),[EARLY,'Fri 25 Dec · 17:00 · EST',question('Fri 25 Dec · 16:52 EST')]);
  await h.press('[data-due-action="link"]');assert.deepEqual(h.answered(),[EARLY,after('16:52 EST')]);assert.equal(h.asked()[2],null);
  await h.press('[data-due-undo]');assert.deepEqual(h.asked(),[EARLY,'Fri 25 Dec · 17:00 · EST',question('Fri 25 Dec · 16:52 EST')]);
});
test('Did you take it?: the same after the planned time',async t=>{
  const h=await boot(t,{after:5});assert.deepEqual(h.asked(),[DUE,'Fri 25 Dec · 17:00 · EST',question('Fri 25 Dec · 16:52 EST')]);
  await h.press('[data-due-action="link"]');assert.deepEqual(h.answered(),[DUE,after('16:52 EST')]);
});
test('the other way round: a plan at home and a dose logged in New York; also when the account itself is set to New York',async t=>{
  await both(t,[DAY,'16:52 CET'],{plan:{timezone:HOME},zone:NY});await both(t,[DAY,'16:52 CET'],{plan:{timezone:HOME},zone:NY,settings:{timezone:NY}});
});
test('the zone of the logged dose decides about the question, not the account’s: for a dose logged on the plan’s clock it reads as before',async t=>{
  await both(t,[DAY,'16:52','16:52 EST'],{zone:NY});await both(t,[DAY,'16:52','16:52 CET'],{plan:{timezone:HOME},settings:{timezone:NY}});
  await both(t,[DAY,'16:52'],{zone:NY,settings:{timezone:NY}});
});
test('a zone without a name of its own is written as an offset, and summer has its own name',async t=>{
  for(const [timezone,time] of [['Asia/Tokyo','16:52 GMT+9'],['Asia/Kolkata','16:52 GMT+5:30'],['UTC','16:52 UTC']])await both(t,[DAY,time],{plan:{timezone}});
  await both(t,['Fri 26 Jun','16:52 EDT'],{plan:JUNE});await both(t,['Fri 26 Jun','16:52 CEST'],{plan:{...JUNE,timezone:HOME},zone:NY});
});
test('the same clock under another zone name: the words of before',async t=>{
  // The last three are not the account's clock in Copenhagen, so the line after answering names the plan's zone.
  for(const [timezone,zone,plan,day,line] of [['Europe/Oslo',HOME,{},DAY],[HOME,'Europe/Oslo',{},DAY],[NY,'America/Toronto',{},DAY,'16:52 EST'],['UTC','Europe/London',{},DAY,'16:52 UTC'],['America/Cancun','America/Chicago',JUNE,'Fri 26 Jun','16:52 EST']]){
    await both(t,[day,'16:52',line],{plan:{...plan,timezone},zone},`${timezone} beside ${zone}`);await both(t,[day,'16:52'],{plan:{...plan,timezone},zone,settings:{timezone:zone}},`${timezone} beside ${zone}, the account's too`);
  }
});
test('zones that differ only part of the year: by the logged dose’s own moment, not the planned one',async t=>{
  // winter: the plan's name then, in the line after answering, because the account is in Copenhagen.
  for(const [timezone,zone,name,winter] of [['America/Denver','America/Phoenix','MDT','MST'],['America/Phoenix','America/Denver','MST','MST'],['Europe/London','UTC','BST','GMT']]){
    await both(t,['Fri 26 Jun','16:52 '+name],{plan:{...JUNE,timezone},zone});await both(t,[DAY,'16:52','16:52 '+winter],{plan:{timezone},zone},`${timezone} beside ${zone} in winter`);
  }
  // Denver's clocks went back on Sun 1 Nov 2026 at 02:00 and are Phoenix's from then on. Planned after it and logged before
  // it: named, although the clocks agree at the planned moment. The other way round: not named, although they differed then.
  const phoenix=start_date=>({timezone:'America/Phoenix',start_date}),early=await boot(t,{plan:phoenix('2026-11-01'),zone:'America/Denver',logged:-21*60});
  assert.deepEqual(early.asked(),[EARLY,'Sun 1 Nov · 17:00 · MST',question('Sat 31 Oct · 20:00 MST')]);await early.press('[data-due-action="link"]');assert.deepEqual(early.answered(),[EARLY,after('20:00 MST')]);
  const late=await boot(t,{plan:phoenix('2026-10-31'),zone:'America/Denver',logged:19*60,after:20*60});
  assert.deepEqual(late.asked(),[DUE,'Sat 31 Oct · 17:00 · MST',question('Sun 1 Nov · 12:00')]);await late.press('[data-due-action="link"]');assert.deepEqual(late.answered(),[DUE,after('12:00 MST')],'the account in Copenhagen shows another time');
});
test('the clocks change between the planned and the logged moment: each time has the name of its own moment',async t=>{
  const h=await boot(t,{plan:{start_date:'2026-10-31'},logged:24*60,after:24*60+5});assert.deepEqual(h.asked(),[DUE,'Sat 31 Oct · 17:00 · EDT',question('Sun 1 Nov · 16:00 EST')]);
  await h.press('[data-due-action="link"]');assert.deepEqual(h.answered(),[DUE,after('16:00 EST')]);
});
test('a logged time that falls on another day on the plan’s clock: the plan’s day, with the zone beside it',async t=>{
  // Logged on Sat 26 Dec at 06:52 in Tokyo, and on Fri 25 Dec at 17:52 in New York.
  await both(t,[DAY,'16:52 EST'],{zone:'Asia/Tokyo'});await both(t,['Sat 26 Dec','07:52 GMT+9'],{plan:{timezone:'Asia/Tokyo',start_date:'2026-12-26',local_time:'08:00'},zone:NY});
});
test('the 12-hour clock',async t=>{
  const settings={time_format:'12'};await both(t,[DAY,'4:52 pm EST'],{settings});await both(t,[DAY,'4:52 pm','4:52 pm EST'],{settings,zone:NY});
});
test('an older dose without a saved zone has the account’s zone, as in its own row',async t=>{
  const h=await boot(t,{zone:null}),{data}=await h.call('bootstrap');assert.equal(data.jabs[0].timezone,null);
  await h.go('#all-entries');assert.match(plain(h.$('#app').textContent),/Tirzepatide · 2\.5 mg25 Dec, 22:52 CET/);await h.go('#home');assert.equal(h.asked()[2],question('Fri 25 Dec · 16:52 EST'));
  await both(t,[DAY,'16:52 EST'],{zone:null});await both(t,[DAY,'16:52'],{zone:null,settings:{timezone:NY}});await both(t,[DAY,'16:52'],{zone:null,plan:{timezone:HOME}});
});
test('No, keep the planned dose: the same request, and the question is gone',async t=>{
  const h=await boot(t),requests=await h.press('[data-due-action="keep"]');assert.deepEqual(requests.filter(r=>r[0]!=='GET'),[['PUT',h.made.path,{action:'keep',jab_id:h.made.dose,scheduled_at:iso(h.made.slot)},200]]);assert.deepEqual(h.asked(),[null,null,null]);
});

// The clocks agree: to the letter what the card was before this release, in both sections and after answering.
test('where the clocks agree the card keeps its markup to the letter',async t=>{
  for(const [timezone,zone] of [[HOME,HOME],['Europe/Oslo',HOME]]){
    const h=await boot(t,{plan:{timezone},zone}),{data}=await h.call('bootstrap'),id=h.made.path.slice('occurrences/'.length),now={early:h.now,due:h.made.slot+5*MIN};
    const button=(action,text,{primary=false,jab=false}={})=>`<button type="button"${primary?' class="primary"':''} data-due-id="${id}" data-due-action="${action}"${jab?` data-due-jab="${h.made.dose}"`:''}>${text}</button>`;
    const card=(name,title,rows,buttons,end='')=>`<section class="panel due-card" aria-labelledby="${name}-title"><h2 id="${name}-title">${title}</h2><div class="due-rows"${rows}>${buttons?`<article class="due-row"><div><h3>Tirzepatide <span class="muted">· 2.5${NBSP}mg</span></h3><p class="entry-date">Fri 25 Dec · 17:00 · CET</p><p class="due-match">You logged one Fri 25 Dec · 16:52. Was that it?</p></div><div class="row-actions">${buttons}</div></article>`:''}</div>${end}</section>`;
    const yes=button('link','Yes, that was it',{primary:true,jab:true}),line=`<div class="due-confirmation"><p role="status">Tirzepatide · Logged · 16:52</p><button type="button" data-due-undo="${id}">Undo</button></div>`;
    assert.equal(renderDueCard(data,{now:now.early}),card('early',EARLY,'',yes+button('keep','No, keep the planned dose',{jab:true})));
    assert.equal(renderDueCard(data,{now:now.due}),card('due',DUE,' id="due-rows"',yes+button('skip','Not taken')+button('other','Other time')));
    const [{o}]=earlyMatches(data,now.early),receipt=early=>({kind:'linked',o,jabId:h.made.dose,loggedAt:h.made.at,...(early?{early}:{})});
    assert.equal(renderDueCard(data,{now:now.early,receipts:[receipt(true)]}),card('early',EARLY,'','',line));assert.equal(renderDueCard(data,{now:now.due,receipts:[receipt(false)]}),card('due',DUE,' id="due-rows"','',line));
  }
});
test('where the clocks differ only the zone’s name is added; the requests are the same either way',async t=>{
  for(const minutes of [-5,5]){
    const seen=[];
    for(const zone of [NY,HOME]){
      const h=await boot(t,{zone,after:minutes}),{data}=await h.call('bootstrap'),same=value=>JSON.parse(JSON.stringify(value).replaceAll(h.made.path.split(':')[0].slice('occurrences/'.length),'PLAN').replaceAll(h.made.dose,'DOSE')),opened=h.requests.map(r=>[r.method,r.path,r.status]);
      const card=same(renderDueCard(data,{now:h.now})),yes=await h.press('[data-due-action="link"]'),linked=h.answered(),undo=await h.press('[data-due-undo]');
      assert.deepEqual(yes.filter(r=>r[0]!=='GET'),[['PUT',h.made.path,{action:'link',jab_id:h.made.dose,scheduled_at:iso(h.made.slot)},200]]);
      seen.push({card,linked,requests:same([opened,yes,undo])});
    }
    const [plan,away]=seen;assert.notEqual(away.card,plan.card);assert.equal(away.card,plan.card.replace('16:52. Was','16:52 EST. Was'));// plan-zone-1: the account in Copenhagen has another clock than the plan, so the line names the zone for both doses.
    assert.deepEqual(away.linked,plan.linked);assert.equal(plan.linked[1],after('16:52 EST'));assert.deepEqual(away.requests,plan.requests);
  }
});
// overview-zone-2: these two lines had no zone until then; they name the plan's in an account with another clock.
test('a tablet marked with Taken is logged in the plan’s zone, and Not taken has no logged dose: both lines name the plan’s zone in an account with another clock',async t=>{
  const h=await boot(t,{plan:{medication_id:'rybelsus',rule:'interval',interval_days:1,local_time:'08:00',dose:4},logged:-3*24*60,after:5});
  assert.deepEqual(h.asked(),[DUE,'Fri 25 Dec · 08:00 · EST',null]);
  await h.press('[data-due-action="taken"]');assert.deepEqual(h.answered(),[DUE,'Rybelsus 1.5/4/9 mg · Logged · 08:00 EST']);const {data}=await h.call('bootstrap');assert.deepEqual(data.jabs.map(j=>j.timezone).sort(),[NY,HOME].sort());
  // Before the page has read the new dose the line is the same, so no name comes and goes.
  const [o]=dueOccurrences({...data,occurrence_overrides:[]},h.now);assert.match(renderDueCard(data,{now:h.now,receipts:[{kind:'logged',o,jabId:'not-read-yet'}]}),/· Logged · 08:00 EST<\/p>/);
  await h.press('[data-due-undo]');await h.press('[data-due-action="skip"]');assert.deepEqual(h.answered(),[DUE,'Rybelsus 1.5/4/9 mg · Not taken · 08:00 EST']);
});
test('several rows: each question goes by its own dose and its own plan',async t=>{
  const h=await boot(t,{after:5}),{data}=await h.call('bootstrap'),[plan]=data.plans,[jab]=data.jabs;
  data.plans.push({...plan,id:'second',medication_id:'ozempic',brand_id:'ozempic',substance_id:'semaglutide',timezone:HOME,local_time:'22:55'});data.jabs.push({...jab,id:'second-dose',brand_id:'ozempic',substance_id:'semaglutide'});
  assert.deepEqual([...renderDueCard(data,{now:h.now}).matchAll(/<p class="due-match">([^<]+)</g)].map(m=>m[1]),[question('Fri 25 Dec · 22:52'),question('Fri 25 Dec · 16:52 EST')]);
});

test('overview-zone-1 shell and wiring: the version, no new shell file, one rule for the zone, nothing asked for or kept',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  const source=readFileSync(new URL('../public/lib/due-ui.js',import.meta.url),'utf8');assert.doesNotMatch(source,/fetch\(|[lL]ocalStorage|sessionStorage|document\.cookie/);assert.doesNotMatch(source,/offsetMinutes/,'the comparison stays in plannedWhen');
});
test('overview-zone-1 review pages: one h1, no script, form or vh units, the texts, in both themes',async()=>{
  const {OVERVIEW_ZONE_PAGES}=await import('../scripts/overview-zone-previews.mjs');assert.deepEqual(OVERVIEW_ZONE_PAGES,['01-overview-was-that-it-zone','02-overview-early-zone-dark','03-overview-answered-zone']);
  const asked=`<p class="due-match">${question('Fri 25 Dec · 16:52 EST')}</p>`,texts=[['<h2 id="due-title">Did you take it?</h2>','<p class="entry-date">Fri 25 Dec · 17:00 · EST</p>',asked,'>Not taken</button>'],['<h2 id="early-title">Did you take it early?</h2>',asked,'>No, keep the planned dose</button>'],['<h2 id="due-title">Did you take it?</h2>',`<p role="status">${after('16:52 EST')}</p>`,'>Undo</button>']];
  OVERVIEW_ZONE_PAGES.forEach((name,i)=>{
    const file=new URL(`../../previews/${name}.html`,import.meta.url);assert.ok(existsSync(file),name+': run scripts/preview.mjs first');
    const html=readFileSync(file,'utf8');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i===1?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    const body=html.split('<body>')[1],ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · Fri 25 Dec 2026, (?:22:55|23:05) in Copenhagen · /);
    for(const text of texts[i])assert.ok(body.includes(text),`${name}: ${text}`);assert.equal(body.includes('Was that it?'),i<2,name);assert.equal((body.match(/class="panel due-card"/g)??[]).length,1,name);
  });
});
