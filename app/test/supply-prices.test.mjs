import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { vialUnits, vialFacts } from '../public/lib/logs.js';
import { refreshVialUnits } from '../public/lib/jab-controller.js';
import { renderJabForm, renderJabs, renderHome } from '../public/lib/render.js';
import { renderVials, renderLogForm, renderAllLogs, renderLogRow, dayLogsView } from '../public/lib/logs-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now});
import { logPayload } from '../public/lib/logs-controller.js';
import { supplyPrice } from '../public/lib/decimal.js';
import { localDate } from '../public/lib/planner.js';
import { FIXTURE_NOW as now } from '../scripts/fixtures.mjs';
import { supplyPriceFixture } from '../scripts/supply-price-previews.mjs';
import { database } from './d1.mjs';
import { writeFixture, SECRET } from './api-write-fixtures.mjs';
import { cursorCodec } from '../server/api-cursors.js';
import { createApp } from '../server/worker.js';
import { historySource } from '../server/audit-retention.js';

test('U-100 model results and website volume/count formatting; only one valid vial',()=>{
  const data=supplyPriceFixture(),[vial,pen,pack]=data.vials,ids=[vial.id];
  const convert=amount=>vialUnits(data,amount,ids);
  assert.equal(convert('2,5'),'= 25 units (0.25 mL)');
  assert.equal(convert('1e-1'),'= 1 unit (0.01 mL)');
  assert.equal(convert(1.25),'≈ 12.5 units (0.13 mL)');
  assert.equal(convert(.125),'≈ 1.25 units (0.013 mL)');
  assert.equal(convert(.0001),'≈ 0.001 units (less than 0.001 mL)');
  vial.total_mg=2.5;assert.equal(convert(.25),'= 10 units (0.1 mL)');
  for(const amount of ['',0,-1,'oops',Infinity])assert.equal(convert(amount),'');
  data.vials.push({...vial,id:'second-vial',total_mg:10});
  assert.equal(vialUnits(data,2.5,['second-vial']),'= 25 units (0.25 mL)');
  for(const selected of [[],[null],['missing'],[pen.id],[pack.id],[vial.id,'second-vial']])assert.equal(vialUnits(data,2.5,selected),'');
  for(const other of [{type:'Other'},{total_ml:0},{total_mg:null},{total_ml:Infinity},{total_mg:-2}])
    assert.equal(vialUnits({vials:[{...vial,...other}]},2.5,ids),'');
});

test('Log and Edit update the readout as the entered amount and medicine selector change',()=>{
  const data=supplyPriceFixture(),[vial,pen]=data.vials,output={},dose={value:'2,5'},select={value:vial.id};
  const form={querySelector:key=>({'[data-vial-units]':output,'[name="vial_id"]':select,'[name="dose"]':dose}[key])};
  const check=(label)=>{refreshVialUnits(form,data);assert.equal(output.textContent,label);assert.equal(output.hidden,!label);};
  check('= 25 units (0.25 mL)');dose.value='1.25';check('≈ 12.5 units (0.13 mL)');
  select.value=pen.id;check('');select.value=vial.id;select.disabled=true;check('');
  select.disabled=false;dose.value='';check('');
  const jab=data.jabs.find(j=>j.vial_id===vial.id);
  // dose-prefill-1 (454a): Edit dose opens with the saved amount, so the line is that amount's;
  // with the field cleared it still names the logged amount.
  assert.match(renderJabForm(data,{now,jab}),/data-vial-units title="U-100 syringe scale" aria-live="polite">= 25 units \(0\.25 mL\)<\/p>/);
  refreshVialUnits(form,data,jab);assert.match(output.textContent,/Logged: 2\.5\s*mg = 25 units/);
  for(const opts of [{jab},{occurrence:{...jab,at:Date.parse(jab.occurred_at),medication_id:vial.brand_id}}])
    assert.match(renderJabForm(data,{now,...opts}),/data-vial-units/);
});

test('vial units share the dose amount pill; ordinary rows keep their markup',async t=>{
  const data=supplyPriceFixture(),jab=data.jabs.find(j=>j.vial_id===data.vials[0].id),day=localDate(Date.parse(jab.occurred_at),data.settings.timezone);
  const logged=renderJabs(data,{now}),pill='<span class="pill">2.5 mg = 25 units (0.25 mL)</span>';
  for(const [view,html] of [
    ['Doses',logged],['All entries',renderAllLogs(data,{now})],
    ['Plan day logs',dayLogsView(data,day,{now}).html],['Recap day medicines',recapDay(data,day,{now})],
  ])await t.test(view,()=>{
    const markup=html.replaceAll('\u00a0',' ');
    assert.ok(markup.includes(pill),'the complete dose and conversion use the existing amount pill');
    assert.doesNotMatch(markup.replace(pill,''),/25 units \(0\.25 mL\)/);
  });
  for(const amount of [pill,'<span class="pill">0.8 mg</span>']){
    assert.ok(logged.replaceAll('\u00a0',' ').includes(amount+'</h2><p class="entry-date">'),'vial and pen dates follow the heading in the same row');
  }
  const row={kind:'jab',id:jab.id,item:jab,at:Date.parse(jab.occurred_at),day};
  const unlinked={...row,item:{...jab,vial_id:null}},pen={...row,item:{...jab,vial_id:data.vials[1].id}};
  assert.equal(renderLogRow(data,unlinked,{now}),renderLogRow(data,pen,{now}));
  const unpriced={...data,vials:data.vials.map(({price,currency,price_order,...v})=>v)};
  for(const render of [renderHome,renderJabs])assert.equal(render(data,{now}),render(unpriced,{now}));
});

test('optional price pair validates decimal text and currency; zero-cost and guessed currencies stay absent',()=>{
  assert.deepEqual(supplyPrice('00062,5',' DKK '),{price:'62.50',currency:'DKK'});
  assert.deepEqual(supplyPrice(.01,'€'),{price:'0.01',currency:'€'});
  assert.deepEqual(supplyPrice('12345678901234567.89','A'),{price:'12345678901234567.89',currency:'A'});
  for(const cur of ['','DKK'])assert.deepEqual(supplyPrice('',cur),{price:null,currency:null});
  for(const value of [0,-1,'1.234','1e2','9,8,7','x',true,[]])assert.throws(()=>supplyPrice(value,'EUR'),/price/);
  for(const cur of ['','123456789',42])assert.throws(()=>supplyPrice('12',cur),/currency/);
  const data=supplyPriceFixture(),[vial,pen,pack]=data.vials,other={type:'Other',pieces:5};
  for(const type of ['Vial','Pen','Pack']){
    const html=renderLogForm('vial',data,{now,supplyType:type});
    assert.match(html,/name="price" type="text" inputmode="decimal" value=""/);
    assert.match(html,/name="currency" type="text" value="DKK"/);
  }
  vial.price_order=3;vial.currency='EUR';
  assert.match(renderLogForm('vial',data,{now,item:pack}),/name="currency" type="text" value="EUR"/);
  assert.match(renderLogForm('vial',data,{now,item:pen}),/name="currency" type="text" value="DKK"/);
  for(const opts of [{item:other},{supplyType:'Other'},{}])assert.doesNotMatch(renderLogForm('vial',data,{now,...opts}),/name="(?:price|currency)"/);
  assert.throws(()=>logPayload('vial',{...vial,price:'250',currency:' '},data,vial),/currency/);
  const coach={...data,view_context:{role:'planning'}};
  assert.doesNotMatch(renderLogForm('vial',coach,{item:vial,now}),/name="(?:price|currency)"|250[.,]00/);
  assert.doesNotMatch(renderVials(coach,{now}),/DKK|EUR|per [\d.]+\s*mg dose/);
});

test('per-dose cost uses the last linked actual, last same medicine, then next scheduled occurrence',()=>{
  const data=supplyPriceFixture(),[vial,pen,pack]=data.vials;
  const actual=(age,dose,supply,med=vial.brand_id)=>({id:String(age),dose,brand_id:med,vial_id:supply,occurred_at:new Date(now-age*86400000).toISOString()});
  const html=()=>renderVials(data,{now}).replaceAll('\u00a0',' ');
  data.jabs=[actual(4,2.5,vial.id),actual(8,5,vial.id),actual(1,1,null),actual(-1,6,vial.id)];
  assert.match(html(),/≈ 62\.50 DKK per 2\.5 mg dose/);
  data.jabs=data.jabs.filter(j=>j.vial_id!==vial.id);
  assert.match(html(),/≈ 25\.00 DKK per 1 mg dose/);
  const day=localDate(now,data.settings.timezone);
  data.plans=[{...data.plans[0],medication_id:vial.brand_id,start_date:day,rule:'single',dates:[day,'2030-03-15'],local_time:'17:00',dose:.75,steps:[{from_date:'2030-03-15',dose:1.25}]}];
  data.jabs=[actual(1,7,null,pen.brand_id)];
  assert.match(html(),/≈ 18\.75 DKK per 0\.75 mg dose/);
  data.occurrence_overrides=[{plan_id:data.plans[0].id,original_date:day,status:'skipped'}];
  assert.match(html(),/≈ 31\.25 DKK per 1\.25 mg dose/);
  const plan=data.plans[0];plan.dates=['2040-03-15'];plan.steps=[];plan.dose=2;
  assert.match(html(),/≈ 50\.00 DKK per 2 mg dose/);
  Object.assign(plan,{rule:'interval',interval_days:90,start_date:'2040-03-15',max_count:1});
  assert.match(html(),/≈ 50\.00 DKK per 2 mg dose/);
  data.plans=[];assert.equal(vialFacts(vial,data,now).priceBasis,null);
  assert.doesNotMatch(html().split('</article>')[0],/DKK/);
  Object.assign(pack,{price:'300.00',currency:'EUR'});data.jabs=[actual(1,6,pack.id,pack.brand_id)];
  assert.match(html(),/≈ 20\.00 EUR per 6 mg dose/);
  pack.price=null;assert.doesNotMatch(html(),/EUR/);
});

test('0035 upgrades a populated 0034 database without changing the supply or foreign keys',t=>{
  const db=database({supplyPrices:false});t.after(()=>db.close());
  const sql=db.sqlite;
  sql.exec("INSERT INTO users(user_id,email) VALUES('u','u@example.test'); INSERT INTO vials(user_id,id,type,name,pieces) VALUES('u','old','Other','Accessories',3)");
  const before={...sql.prepare('SELECT * FROM vials').get()};
  sql.exec(readFileSync(new URL('../migrations/0035_supply_price.sql',import.meta.url),'utf8'));
  assert.deepEqual({...sql.prepare('SELECT * FROM vials').get()},{...before,price:null,currency:null,price_order:null});
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.throws(()=>sql.exec("UPDATE vials SET price='2.20',currency='EUR'"),/CHECK constraint/);
});

// API replies carry sealed tokens (changes_cursor, expected_version, answer_version, next_cursor):
// random base64url text that can spell a searched word by chance. Read what a token seals instead
// of its ciphertext, so a search sees every plain value, the tokens' own contents included.
const SEALED=/^1\.[\w-]{16}\.[\w-]+\.[\w-]{43}$/;
async function readable(body){
  const codec=await cursorCodec(SECRET);
  const open=async value=>typeof value==='string'?SEALED.test(value)?{sealed:await codec.open(value)}:value
    :Array.isArray(value)?Promise.all(value.map(open))
    :value&&typeof value==='object'?Object.fromEntries(await Promise.all(Object.entries(value).map(async([key,item])=>[key,await open(item)]))):value;
  return JSON.stringify(await open(body));
}
test('owner supply writes, reads, exports and private audit values on the migrated database',async t=>{
  const f=writeFixture(t),sql=f.db.sqlite,k=await f.key('owner',{can_write:true,can_delete:true});
  // The unlucky case on every run: each token's random IV spells EUR.
  const random=crypto.getRandomValues.bind(crypto),unlucky=Buffer.from('EUREUREUREUREURE','base64url');
  t.mock.method(crypto,'getRandomValues',array=>{if(array.length!==12)return random(array);array.set(unlucky);return array;});
  const link=f.link(),ctx='coach:'+link,coach=await f.key('coach',{people:[ctx]});
  const path='records/supplies',body={type:'Vial',name:'Demo',medication_id:'ozempic',total_mg:10,total_ml:1};
  const priced={...body,price:'250,10',currency:'DKK'};
  for(const invalid of [{price:'0',currency:'DKK'},{price:'0.009',currency:'DKK'},{price:12},{price:12,currency:'too long here'}])
    assert.equal((await f.mutate('vials','POST',{...body,...invalid})).status,400);
  assert.equal((await f.mutate('vials','POST',{type:'Other',name:'Box',pieces:2,price:5,currency:'DKK'})).status,400);
  const response=await f.save(k.key,path,priced);assert.equal(response.status,200,JSON.stringify(response.body));
  const select=()=>sql.prepare("SELECT * FROM vials WHERE name IN ('Demo','Updated')").get();
  const item=select(),id=item.id;
  assert.equal(item.price,'250.10');assert.equal(item.currency,'DKK');assert.ok(item.price_order>0);
  const audit=()=>sql.prepare('SELECT * FROM api_health_audit WHERE entity_id=? ORDER BY audit_order DESC').get(id);
  assert.equal(JSON.parse(audit().after_json).price,'250.10');
  const save=async changes=>f.save(k.key,path+'/'+id,{...priced,...changes},{method:'PUT',token:await f.version(k.key)});
  assert.equal((await save({name:'Updated',price:'250,11',currency:'EUR'})).status,200);
  assert.deepEqual(JSON.parse(audit().before_json),{name:'Demo',price:'250.10',currency:'DKK'});
  assert.ok(select().price_order>item.price_order);
  const shared=historySource({subject:"(SELECT 'owner')"});const history=sql.prepare(shared.sql).all();
  assert.doesNotMatch(JSON.stringify(history),/DKK|EUR|"price"/);
  assert.match(JSON.stringify(history),/Updated/);
  assert.equal((await save({name:'Updated',price:'251.19',currency:'EUR'})).status,200);
  assert.equal(audit().visibility,'owner');assert.equal(JSON.parse(audit().after_json).price,'251.19');
  const rank=select().price_order;
  assert.equal((await f.mutate('vials/'+id,'PUT',{...body,name:'Updated',active:0})).status,200);
  assert.equal(select().price_order,rank);
  for(const tail of ['records/supplies/'+id,'snapshot','exports/json','exports/supplies.csv']){
    const own=await f.call('/v1/subjects/self/'+tail,k.key),shared=await f.call('/v1/subjects/'+ctx+'/'+tail,coach.key);
    assert.equal(own.status,200);assert.equal(shared.status,200);
    const [ownText,sharedText]=[await readable(own.body),await readable(shared.body)];
    assert.match(ownText,/251\.19/);assert.match(ownText,/EUR/);
    assert.doesNotMatch(sharedText,/251\.19|EUR|currency|price_order/);
    // The ciphertext does spell EUR here, and a plain leak beside it is still found.
    assert.match(JSON.stringify(shared.body),/"1\.EUREUREUREUREURE\./);assert.match(sharedText,/"sealed":\{"type":/);
    for(const leak of [{currency:'EUR'},{price:'251.19'},{price_order:1},{note:'EUR'}])assert.match(await readable({...shared.body,leak}),/251\.19|EUR|currency|price_order/);
  }
  const coachApp=createApp({authenticate:async()=>({email:'coach@example.test',verified:true}),now:f.now});
  for(const path of ['bootstrap','vials/'+id,'coach-changes']){
    const request=new Request('https://app.peakfade.test/api/'+path,{headers:{'X-Peakfade-Context':ctx}});
    const result=await coachApp.fetch(request,{DB:f.db});
    assert.equal(result.status,200,path);const text=await result.text();
    assert.match(text,/Updated/);assert.doesNotMatch(text,/251\.19|EUR|currency|price_order/);
  }
  for(const tail of ['vials/'+id,'export/data.json']){
    const r=await f.mutate(tail,'GET');assert.equal(r.status,200);assert.match(JSON.stringify(r.body),/251\.19/);
  }
  assert.equal((await f.mutate('vials/'+id,'PUT',{...body,name:'Updated',price:'',currency:''})).body.price,null);
  assert.equal(select().price_order,null);
  assert.equal((await save({name:'Updated',price:'9.07'})).status,200);
  const deleted=await f.save(k.key,path+'/'+id,{}, {method:'DELETE',token:await f.version(k.key)});
  assert.equal(deleted.status,200);assert.equal(JSON.parse(audit().before_json).price,'9.07');assert.ok(audit().deleted_values_expire_at);
});

// dose-pens-1 (Glemway/CagriSema step 10): a CagriSema or Glemway supply's price is the owner's, shown per pen.
test('dose-pens-1: a coach sees a pen supply\'s pens and strength, never its price per pen; the owner sees the price per pen',async t=>{
  const f=writeFixture(t,{combinationEnabled:true}),link=f.link();
  const made=await f.mutate('vials','POST',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:4,mg_per_pen:2.4,price:'200.00',currency:'EUR'});
  assert.equal(made.status,201,JSON.stringify(made.body));const carton=made.body;
  const coachApp=createApp({authenticate:async()=>({email:'coach@example.test',verified:true}),now:f.now,combinationEnabled:true});
  // dose-enable-1: the coach's app sends its capability header (session.js); a window without it gets 409 for this subject.
  const read=async path=>{const r=await coachApp.fetch(new Request('https://app.peakfade.test/api/'+path,{headers:{'X-Peakfade-Context':'coach:'+link,'X-Peakfade-Capabilities':'combination-1'}}),{DB:f.db});assert.equal(r.status,200,path);return r.json();};
  const boot=await read('bootstrap'),row=boot.vials.find(v=>v.id===carton.id);
  assert.deepEqual([row.pens,row.mg_per_pen,'price' in row,'currency' in row],[4,2.4,false,false]);
  assert.doesNotMatch(JSON.stringify(await read('vials/'+carton.id)),/200\.00|EUR|price/);
  // Every other supply reads as before, without the two keys.
  assert.ok(!('pens' in boot.vials.find(v=>v.id==='vial')));
  const choices=['cagrisema','glemway'].map(id=>({id,name:id,substance_id:'semaglutide',route:'Injection',components:['semaglutide','cagrilintide']}));
  const data={...boot,choices,settings:{...boot.settings,locale:'en-GB'},view_context:{role:'watch',shared_name:'Shared person'}};
  const html=renderVials(data,{now:f.now()});
  assert.match(html,/4 pens of 2\.4 mg\/2\.4 mg/);assert.doesNotMatch(html,/per pen|200|EUR/);
  // The owner sees it per pen: the supply's price over its pens.
  const own=(await f.mutate('vials/'+carton.id,'GET')).body;assert.equal(own.price,'200.00');
  assert.match(renderVials({...data,view_context:undefined,vials:[own]},{now:f.now()}),/≈ 50\.00 EUR per pen/);
});
test('five standalone review pages show the specified form values, prices, units, themes and widths',()=>{
  const names=['01-log-dose-vial-units-phone','02-supplies-price-phone','03-supply-edit-price-phone','04-supplies-desktop-dark','05-dose-rows-units-phone'];
  const pages=names.map((name,i)=>{
    const html=readFileSync(new URL('../../previews/supply-prices/'+name+'.html',import.meta.url),'utf8').replaceAll('\u00a0',' ');
    assert.equal((html.match(/<h1\b/g)||[]).length,1);assert.doesNotMatch(html,/<(?:form|script)\b|\b\d+(?:d|s|l)?vh\b/i);
    assert.ok(html.includes('data-theme="'+(i===3?'dark':'light')+'"'));assert.ok(html.includes('--preview-width:'+(i===3?1440:390)+'px'));return html;
  });
  assert.match(pages[0],/<div data-preview-form[^>]*id="jab-form"[\s\S]*name="dose"[^>]*value="2.5"[\s\S]*synthetic-vial" selected[\s\S]*= 25 units \(0.25 mL\)/);
  for(const html of [pages[1],pages[3]]){
    const cards=html.match(/<article class="vial-row">[\s\S]*?<\/article>/g);
    assert.equal(cards.length,3);assert.match(cards[0],/≈ 62\.50 DKK per 2\.5 mg dose/);assert.match(cards[1],/≈ 25\.00 DKK per 0\.8 mg dose/);assert.doesNotMatch(cards[2],/DKK|per [\d.]+ mg dose/);
  }
  assert.match(pages[2],/data-preview-form[\s\S]*name="price"[^>]*value="250.00"[\s\S]*name="currency"[^>]*value="DKK"/);
  assert.ok(pages[4].includes('<span class="pill">2.5 mg = 25 units (0.25 mL)</span></h2><p class="entry-date">'));
  assert.doesNotMatch(pages[4],/DKK/);
});
