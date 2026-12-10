import test from 'node:test';
import assert from 'node:assert/strict';
import { firstMinute } from '../public/lib/jab-flow.js';
import { wallInstant, validatePlan, localDate, addDays } from '../public/lib/planner.js';
import { planCarry } from '../public/lib/planner-ui.js';
import { replacementStart } from '../server/planner-api.js';
import { renderJabForm } from '../public/lib/render.js';
import { siteName, storedSiteName, effectNames } from '../public/lib/i18n/labels.js';
import { DEFAULT_SITES } from '../public/lib/catalog.js';
import { EN } from '../public/lib/i18n/en/index.js';
import { renderSites } from '../public/lib/settings-ui.js';
import { yourLogs, yourLogsText } from '../public/lib/logs.js';
import { MCP_TOOLS } from '../server/mcp-tools.js';
import { MCP_DATA_INSTRUCTIONS } from '../server/mcp.js';
import { ESTIMATE_MEANING } from '../server/mcp-compact.js';
import { readFileSync } from 'node:fs';
import { plannerFixture, logsFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { writeFixture } from './api-write-fixtures.mjs';
import { bootApp, settle } from './amount-app.mjs';
import { type } from './mini-dom.mjs';

// Round 5 part 2a. Made-up data only.
const NOW=Date.parse('2026-11-16T12:00:00Z');
const local=(at,timeZone)=>new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(at).replace(',','');
const PLAN={medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'17:00',start_date:'2026-11-04',dose:1,weekdays:[],dates:[],steps:[],fold:'earlier'};
// Dates whose 00:00 the clocks skip (daylight saving starts at midnight there).
const GAPS=[['America/Santiago','2027-09-05'],['America/Havana','2027-03-14'],['Asia/Beirut','2027-03-28']];
const revision=timezone=>({...validatePlan({...PLAN,timezone}),id:'old',active:1,valid_from_at:null,valid_until_at:null});

test('128f: a replace date without 00:00 starts at its first existing minute, the same in the app and the server',()=>{
  for(const [timezone,date] of GAPS){
    assert.equal(wallInstant(date,'00:00',timezone,'earlier'),null,`${timezone} ${date} has no midnight`);
    const start=firstMinute(date,timezone),iso=new Date(start).toISOString();
    assert.equal(local(start,timezone),`${date} 01:00`,timezone);assert.equal(localDate(start-1,timezone),addDays(date,-1),timezone);
    // The app's cutoff (planner-ui.js planCarry) and the server's (planner-api.js replacementStart) are that instant,
    // where both refused before (errors.check.midnight, replacement_midnight).
    const old=revision(timezone);
    assert.equal(planCarry({plans:[old],occurrence_overrides:[]},old,{now:NOW,oldId:'old',fromDate:date}).from,iso,timezone);
    assert.equal(replacementStart(old,date,NOW),iso,timezone);
  }
  // Nearby valid cases: an ordinary date starts at its midnight, and a midnight that occurs twice at the first one.
  assert.equal(local(firstMinute('2027-09-06','America/Santiago'),'America/Santiago'),'2027-09-06 00:00');
  const earlier=wallInstant('2027-11-07','00:00','America/Havana','earlier');
  assert.equal(wallInstant('2027-11-07','00:00','America/Havana','later')-earlier,3600000,'00:00 occurs twice');
  assert.equal(firstMinute('2027-11-07','America/Havana'),earlier);
  assert.equal(replacementStart(revision('Europe/Copenhagen'),'2026-11-20',NOW),'2026-11-19T23:00:00.000Z');
  // The other refusals stay: a date before today in the plan's time zone.
  assert.throws(()=>replacementStart(revision('America/Santiago'),'2026-11-10',NOW),{code:'replacement_date'});
  for(const key of ['errors.check.midnight','errors.server.replacementMidnight'])assert.ok(!Object.hasOwn(EN,key),key);
});

test('128f: the server saves the replacement from the first existing minute instead of refusing (app API)',async t=>{
  const f=writeFixture(t);
  for(const [timezone,date] of GAPS){
    const created=await f.mutate('plans','POST',{...PLAN,timezone});assert.equal(created.status,201,JSON.stringify(created.body));
    const replaced=await f.mutate(`plans/${created.body.id}`,'PUT',{plan:{...PLAN,timezone,dose:2},from_date:date});
    assert.equal(replaced.status,200,JSON.stringify(replaced.body));
    const start=new Date(firstMinute(date,timezone)).toISOString();
    assert.equal(replaced.body.valid_from_at,start,timezone);assert.equal(local(Date.parse(start),timezone),`${date} 01:00`);
    const old=f.db.sqlite.prepare('SELECT valid_until_at FROM plans WHERE user_id=? AND id=?').get('owner',created.body.id);
    assert.equal(old.valid_until_at,start,'the old revision ends at the same instant');
  }
});

test('132b: an invalid active flag has its own code and sentence; an invalid type keeps invalid_supply_type',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),body={type:'Pen',name:'Synthetic pen',medication_id:'ozempic',total_mg:4,total_ml:2};
  for(const active of [2,-1,true,'1',null]){
    const app=await f.mutate('vials','POST',{...body,active});
    assert.deepEqual([app.status,app.body.code,app.body.error],[400,'invalid_supply_active','Choose whether the supply is active or empty.'],JSON.stringify(active));
    // /v1 answers every invalid record value with its own general code, as before this round.
    const v1=await f.save(k.key,'records/supplies',{...body,active});
    assert.deepEqual([v1.status,v1.body.error?.code],[422,'invalid_value'],JSON.stringify(active));assert.doesNotMatch(JSON.stringify(v1.body),/invalid_supply/);
  }
  // The type is checked first: an invalid type, with or without a bad flag, is still invalid_supply_type.
  for(const change of [{type:'Syringe'},{type:'Syringe',active:2}]){
    const app=await f.mutate('vials','POST',{...body,...change});assert.deepEqual([app.status,app.body.code,app.body.error],[400,'invalid_supply_type','Choose a valid supply type.'],JSON.stringify(change));
  }
  // Nearby valid cases: 0, 1 and no flag save.
  for(const active of [0,1,undefined])assert.equal((await f.mutate('vials','POST',{...body,active})).status,201,String(active));
  assert.equal((await f.save(k.key,'records/supplies',{...body,active:1})).status,200);
});

test('135a: the four middle abdomen sites are named by the navel on screen, and their stored names and ids stay',()=>{
  const data=withLogs(plannerFixture()),html=renderJabForm(data,{now:FIXTURE_NOW});
  const shown={'site-2':'Abdomen Above Navel','site-4':'Abdomen Right of Navel','site-6':'Abdomen Below Navel','site-8':'Abdomen Left of Navel'};
  for(const [id,name] of Object.entries(shown)){
    const site=data.sites.find(s=>s.id===id);assert.equal(site.name,DEFAULT_SITES[Number(id.slice(5))-1],'stored name unchanged');
    assert.equal(siteName(site),name);assert.match(html,new RegExp(`<option value="${id}"[^>]*>${name}</option>`));
  }
  assert.deepEqual(DEFAULT_SITES.slice(0,8),['Abdomen Upper Left','Abdomen Upper Mid','Abdomen Upper Right','Abdomen Mid Right','Abdomen Lower Right','Abdomen Lower Mid','Abdomen Lower Left','Abdomen Mid Left']);
  // A person's own site with the old name keeps it; only the default site by its id is renamed on screen.
  assert.equal(siteName({id:'mine',name:'Abdomen Mid Right'}),'Abdomen Mid Right');assert.equal(siteName({id:'site-4',name:'My own name'}),'My own name');
});

// Round 2 of this job (Coach review): 135a in Settings > Injection sites, the server's English and the AI-facing texts.
test('135a in Settings: the site field shows the display name; saving it unchanged keeps the stored name, for all 14 default sites',()=>{
  const data=withLogs(plannerFixture()),html=renderSites(data);
  for(const [id,name] of [['site-2','Abdomen Above Navel'],['site-4','Abdomen Right of Navel'],['site-6','Abdomen Below Navel'],['site-8','Abdomen Left of Navel']])
    assert.match(html,new RegExp(`data-form="site" data-id="${id}"><label>Site<input name="name" maxlength="80" required value="${name}">`),id);
  assert.doesNotMatch(html,/value="Abdomen (?:Upper Mid|Lower Mid|Mid Left|Mid Right)"/);
  // Any language: every default site's shown name saves as its stored name; another name, and a new site, as typed.
  const other={t:key=>`«${key}»`};
  for(const [i,stored] of DEFAULT_SITES.entries()){
    const site={id:`site-${i+1}`,name:stored};
    for(const i18n of [undefined,other]){assert.equal(storedSiteName(site,siteName(site,i18n),i18n),stored,site.id);assert.equal(storedSiteName(site,'My own place',i18n),'My own place');}
  }
  assert.equal(storedSiteName(null,'Abdomen Right of Navel'),'Abdomen Right of Navel','a new site keeps what was typed');
  assert.equal(storedSiteName({id:'mine',name:'Abdomen Mid Right'},'Abdomen Mid Right'),'Abdomen Mid Right','a person\'s own site keeps its name');
});
test('135a in Settings, the real app and server: an unchanged save keeps the stored name, a rename saves, an own site keeps its name',async t=>{
  let own;const h=await bootApp(t,{hash:'#settings/medicines',seed:async s=>{own=(await s.call('sites','POST',{name:'Abdomen Mid Right',position:30})).data;}});
  const stored=id=>h.DB.sqlite.prepare('SELECT name FROM sites WHERE id=?').get(id)?.name;
  const site=id=>h.$(`[data-form="site"][data-id="${id}"]`),save=async form=>{form.querySelector('button:not([type="button"])').click();await settle();};
  assert.equal(h.$('input[name="name"]',site('site-4')).value,'Abdomen Right of Navel');assert.equal(stored('site-4'),'Abdomen Mid Right');
  await save(site('site-4'));assert.deepEqual([h.writes().at(-1).path,h.writes().at(-1).body.name],['sites/site-4','Abdomen Mid Right']);assert.equal(stored('site-4'),'Abdomen Mid Right');
  assert.equal(h.$('input[name="name"]',site('site-4')).value,'Abdomen Right of Navel','still a default site, still shown by its display name');
  type(h.$('input[name="name"]',site('site-2')),'Belly top');await save(site('site-2'));assert.equal(h.writes().at(-1).body.name,'Belly top');assert.equal(stored('site-2'),'Belly top');
  assert.equal(h.$('input[name="name"]',site('site-2')).value,'Belly top');
  assert.equal(h.$('input[name="name"]',site(own.id)).value,'Abdomen Mid Right');await save(site(own.id));assert.equal(h.writes().at(-1).body.name,'Abdomen Mid Right');assert.equal(stored(own.id),'Abdomen Mid Right');
});
test('131a, 129a and 138a: the server says the catalog\'s new English, with codes and statuses unchanged',async t=>{
  const f=writeFixture(t);
  for(const [path,method,body,status,code,error] of [
    ['medications/nothing','DELETE',undefined,404,'medication_not_found','Medicine not found.'],
    ['medications','POST',{name:'Synthetic',route:'Injection',halfLife:30},400,'pk_incomplete','Enter half-life, time to peak and bioavailability, or leave all three empty.'],
    ['jabs','POST',{occurred_at:'2026-11-16T08:00:00.000Z',medication_id:'nothing',dose:1},400,'medication_not_found','Medicine not found.'],
    ['plans','POST',{...PLAN,timezone:'UTC',medication_id:''},400,'plan_medication','Choose a medicine.']]){
    const r=await f.mutate(path,method,body);assert.deepEqual([r.status,r.body.code,r.body.error],[status,code,error],path);
  }
  assert.throws(()=>validatePlan({...PLAN,timezone:'UTC',medication_id:''}),{message:'Choose a medicine.',code:'plan_medication'});
});
test('134c and 131a outside the screens: the Your logs line, the AI connection texts and the chart say the catalog\'s words',()=>{
  const data=logsFixture();data.side_effects=[];
  const [line]=yourLogs(data,'semaglutide',1,FIXTURE_NOW,8,effectNames(data));
  assert.equal(yourLogsText(line.label,1,4,4),'Your logs: mood was poor on day 1 after each of your last 4 doses.');assert.equal(line.effect,'Felt poor','the stored row name is logs.js\'s own');
  const ai=[MCP_DATA_INSTRUCTIONS,ESTIMATE_MEANING,...MCP_TOOLS.map(tool=>tool.description)].join('\n');
  assert.doesNotMatch(ai,/medication level|how the person felt/);assert.match(ai,/estimated medicine level/);assert.match(MCP_DATA_INSTRUCTIONS,/check_ins are the person's own ratings;/);
  const chart=readFileSync(new URL('../mcp-ui/resource.json',import.meta.url),'utf8');assert.match(chart,/<h1>Medicine level<\/h1>/);assert.doesNotMatch(chart,/Medication level|Choose a medication/);
});
test('134e and 136: no "Do you feel powerful?" key or text, and the coach role reads Read only in English',()=>{
  assert.ok(!Object.hasOwn(EN,'overview.checkIn.powerful'));assert.doesNotMatch(JSON.stringify(EN),/powerful/i);
  assert.equal(EN['coach.role.watch'],'Read only');assert.equal(EN['coach.mode.roleWatch'],'Read only: you can view, not change.');assert.doesNotMatch(JSON.stringify(EN),/Watch only/);
  assert.equal(EN['values.checkIn.feeling'],'Mood');assert.equal(EN['values.checkIn.readiness'],'Energy');
});
