import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootApp, setDevice, settle, sleep } from './amount-app.mjs';
import { MiniDocument, MiniEvent, choose, paste, type } from './mini-dom.mjs';
import { AMOUNT_FIELDS, amountInputs, amountSpec } from '../public/lib/amount-field.js';
import { REFERENCE } from '../public/lib/reference.js';

// Typed amounts, the whole way: the real app.js and its modules, the real server and database. Every
// form that takes an amount is asked the same thing: an unanswered amount sends nothing, the answer
// is what is stored, and what the app filled in is stored exactly as it was.
const ZONE='Europe/Copenhagen',NOW=Date.parse('2026-12-01T12:00:00Z');
const plain=text=>(text??'').replaceAll(' ',' ');
const buttons=host=>[...host.querySelectorAll('[data-amount-choice]')].map(b=>plain(b.textContent));
const pick=async(host,i)=>{host.querySelector(`[data-amount-choice="${i}"]`).click();await settle();};
const press=async button=>{button.click();await settle();};
const submit=async form=>{form.querySelector('[type="submit"],button.primary,button:not([type="button"])').click();await settle();};
const row=(h,sql,...values)=>h.DB.sqlite.prepare(sql).get(...values);
// Types text, saves without an answer (nothing may go), answers and saves.
async function answered(h,form,input,text,labels,i,{save=()=>submit(form)}={}) {
  const before=h.writes().length;type(input,text);await save();
  assert.equal(h.writes().length,before,`${input.name} ${text}: nothing is sent`);assert.equal(input.value,text,'the draft stays');
  assert.deepEqual(buttons(form),labels,`${input.name} ${text}`);assert.ok(h.document.activeElement===form.querySelector('[data-amount-choice]'));
  await pick(form,i);assert.equal(h.writes().length,before,'choosing saves nothing');await save();
  assert.equal(h.writes().length,before+1,`${input.name}: ${form.textContent.slice(-200)}`);return h.writes().at(-1);
}
const seedIU=async({call})=>{
  const medicine=(await call('medications','POST',{name:'Sample hCG',route:'Injection',dose_unit:'IU',halfLife:36,tmax:8,F:1})).data;
  const jab=dose=>call('jabs','POST',{medication_id:medicine.id,occurred_at:'2026-11-28T08:00:00.000Z',timezone:ZONE,dose,dose_unit:'IU',site_id:null,notes:''});
  return {medicine,jab};
};

test('Log dose: 5,000 or 5.000 IU is asked about, on a comma and a point device; the answer is stored, never a guess',async t=>{
  for(const locale of ['en-GB','da-DK'])for(const [text,i,stored] of [['5,000',0,5000],['5.000',1,5],['1,125',1,1.125],['12.345',0,12345]]){
    let iu;const h=await bootApp(t,{locale,seed:async s=>{iu=(await seedIU(s)).medicine;}});
    await press(h.$('[data-action="log"]'));const form=h.$('#jab-form'),dose=h.$('[name="dose"]',form);
    choose(h.$('[name="medication_id"]',form),iu.id);await settle();assert.equal(dose.closest('label').firstChild.nodeValue,'Dose (IU)');
    await press(h.$('[data-time-now]',form));
    const mark=locale==='da-DK'?',':'.',whole=String(Number(text.replace(/[.,]/,''))),part=String(Number(text.replace(',','.'))).replace('.',mark);
    const request=await answered(h,form,dose,text,[`Use ${whole} IU`,`Use ${part} IU${part.includes(mark)?' (decimal)':''}`],i);
    assert.equal(request.path,'add-jab');assert.equal(request.body.jab.dose,stored);assert.equal(typeof request.body.jab.dose,'number','a JSON number, as before');assert.equal(request.status,201);
    assert.equal(row(h,'SELECT dose FROM jabs').dose,stored);assert.equal(h.message(),'Dose saved.');
  }
});
test('Log dose: digits alone, two decimals and clear grouping go straight through; malformed input is refused under the field',async t=>{
  let iu;const h=await bootApp(t,{locale:'da-DK',seed:async s=>{iu=(await seedIU(s)).medicine;}});
  for(const [text,stored] of [['5000',5000],['1,5',1.5],['1.50',1.5],['0,125',.125],['1.000.000',1000000],['1,000,000',1000000],['1.234,5',1234.5],['1,234.5',1234.5]]){
    await press(h.$('[data-action="log"]'));const form=h.$('#jab-form');choose(h.$('[name="medication_id"]',form),iu.id);await press(h.$('[data-time-now]',form));
    const before=h.writes().length;type(h.$('[name="dose"]',form),text);await submit(form);
    assert.equal(h.writes().length,before+1,text);assert.equal(h.writes().at(-1).body.jab.dose,stored,text);assert.ok(!form.isConnected);
  }
  await press(h.$('[data-action="log"]'));const form=h.$('#jab-form'),dose=h.$('[name="dose"]',form),before=h.writes().length;choose(h.$('[name="medication_id"]',form),iu.id);await press(h.$('[data-time-now]',form));
  for(const text of ['1.23.4','1,2345.6','1.234.5,6']){type(dose,text);await submit(form);assert.equal(h.writes().length,before);assert.equal(plain(h.$('[data-amount-error]',form).textContent),'Enter one number without thousands separators, for example 1234,5.');assert.equal(dose.value,text);}
  // A pasted label: the matching unit with the same two choices, another one refused and kept.
  paste(dose,'250 mg');await submit(form);assert.equal(plain(h.$('[data-amount-error]',form).textContent),'Enter an amount in IU.');assert.equal(dose.value,'250 mg');assert.equal(h.writes().length,before);
  paste(dose,'5,000 IU');await submit(form);assert.deepEqual(buttons(form),['Use 5000 IU','Use 5 IU']);assert.equal(h.writes().length,before);
  paste(dose,'250 IU');await submit(form);assert.equal(h.writes().at(-1).body.jab.dose,250);
});
test('Edit dose: a saved 123.456 is stored unchanged while untouched; retyped it is a new entry; the vial line waits for the answer',async t=>{
  for(const [locale,shown] of [['en-GB','123.456'],['da-DK','123,456']]){
    let id;const h=await bootApp(t,{locale,seed:async({call})=>{
      const vial=(await call('vials','POST',{type:'Vial',name:'Vial',medication_id:'ozempic',total_mg:1000,total_ml:1,active:1,first_used_override:null})).data;
      id=(await call('jabs','POST',{medication_id:'ozempic',occurred_at:'2026-11-28T08:00:00.000Z',timezone:ZONE,dose:123.456,site_id:null,notes:'',vial_id:vial.id})).data.id;
    }});
    await press(h.$(`[data-edit="${id}"]`));let form=h.$('#jab-form'),dose=h.$('[name="dose"]',form);
    assert.equal(dose.value,shown);const line=()=>{const p=h.$('[data-vial-units]',form);return p.hidden?'':plain(p.textContent);};
    assert.equal(line(),'≈ 12.3456 units (0.12 mL)');
    dose.focus();dose.blur();await submit(form);assert.equal(h.writes().length,1);assert.equal(h.writes()[0].body.dose,123.456);assert.equal(row(h,'SELECT dose FROM jabs').dose,123.456);
    // Only the note changed: still the same number.
    await press(h.$(`[data-edit="${id}"]`));form=h.$('#jab-form');type(h.$('[name="notes"]',form),'Left side');await submit(form);assert.equal(row(h,'SELECT dose FROM jabs').dose,123.456);
    await press(h.$(`[data-edit="${id}"]`));form=h.$('#jab-form');dose=h.$('[name="dose"]',form);
    type(dose,'1,25');assert.notEqual(line(),'');type(dose,'0',{append:true});assert.equal(line(),'','no readout for an unanswered amount, also before the question shows');
    await submit(form);assert.equal(h.writes().length,2);assert.deepEqual(buttons(form),['Use 1250 mg',`Use 1${locale==='da-DK'?',':'.'}25 mg (decimal)`]);assert.equal(line(),'');
    await pick(form,1);assert.equal(line(),'≈ 0.125 units (0.001 mL)');
    await submit(form);assert.equal(row(h,'SELECT dose FROM jabs').dose,1.25);
    const again=await (async()=>{await press(h.$(`[data-edit="${id}"]`));form=h.$('#jab-form');return answered(h,form,h.$('[name="dose"]',form),shown,['Use 123456 mg',`Use ${shown} mg (decimal)`],1);})();
    assert.equal(again.body.dose,123.456);
  }
});
test('last and planned amounts, a changed medicine and one-tap logging are never questioned',async t=>{
  for(const [locale,shown] of [['en-GB','123.456'],['da-DK','123,456']]){
    let iu,plan;const h=await bootApp(t,{locale,hash:'#home',seed:async s=>{
      const made=await seedIU(s);iu=made.medicine;await made.jab(5.125);
      await s.call('jabs','POST',{medication_id:'ozempic',occurred_at:'2026-11-30T08:00:00.000Z',timezone:ZONE,dose:123.456,site_id:null,notes:''});
      plan=(await s.call('plans','POST',{medication_id:'ozempic',rule:'interval',interval_days:1,local_time:'09:00',timezone:ZONE,start_date:'2026-12-01',end_date:null,max_count:3,dose:123.456,fold:'earlier',weekdays:[],dates:[],steps:[]})).data;
    }});
    // The last amount, and another medicine's own last amount after a change of medicine and back.
    await h.go('#jabs');await press(h.$('[data-action="log"]'));const form=h.$('#jab-form'),dose=h.$('[name="dose"]',form),medicine=h.$('[name="medication_id"]',form);
    assert.equal(dose.value,shown);choose(medicine,iu.id);assert.equal(dose.value,shown.startsWith('123,')?'5,125':'5.125');dose.focus();dose.blur();assert.ok(!h.$('.amount-question',form));
    choose(medicine,'ozempic');assert.equal(dose.value,shown);await press(h.$('[data-time-now]',form));
    for(const box of form.querySelectorAll('[name="planned_dose"]'))box.checked=false;
    await submit(form);assert.equal(h.writes().at(-1).body.jab.dose,123.456);
    // A planned dose opens with the plan's amount.
    await h.go('#plan');await press(h.$('[data-occ-action="taken"]'));const planned=h.$('#jab-form');assert.equal(h.$('[name="dose"]',planned).value,shown);
    await submit(planned);assert.equal(h.writes().at(-1).body.jab.dose,123.456);assert.match(h.writes().at(-1).path,/^occurrences\//);
    // One tap (a tablet's Taken on the card) sends the plan's own number, with no form and no question.
    const second=await bootApp(t,{locale,hash:'#home',seed:async s=>{await s.call('plans','POST',{medication_id:'rybelsus-3-7-14',rule:'interval',interval_days:1,local_time:'09:00',timezone:ZONE,start_date:'2026-12-01',end_date:null,max_count:1,dose:123.456,fold:'earlier',weekdays:[],dates:[],steps:[]});}});
    await press(second.$('[data-due-action="taken"]'));await settle(60);assert.equal(second.writes().length,1);assert.equal(second.writes()[0].body.jab.dose,123.456);assert.ok(!second.$('#jab-form'));assert.ok(!second.$('.amount-question'));
    assert.equal(row(second,'SELECT dose FROM jabs').dose,123.456);
    assert.ok(plan.id);
  }
});
test('Log dose with Repeat: nothing is saved while the amount is open; the dose and its plan store the answer',async t=>{
  let iu;const h=await bootApp(t,{seed:async s=>{iu=(await seedIU(s)).medicine;}});
  await press(h.$('[data-action="log"]'));const form=h.$('#jab-form');choose(h.$('[name="medication_id"]',form),iu.id);await press(h.$('[data-time-now]',form));type(h.$('[name="repeat_days"]',form),'7');
  const request=await answered(h,form,h.$('[name="dose"]',form),'2.500',['Use 2500 IU','Use 2.5 IU (decimal)'],0);
  assert.deepEqual([request.path,request.body.jab.dose,request.body.repeat_days],['add-jab',2500,7]);assert.equal(row(h,'SELECT dose FROM plans').dose,2500);
});
test('plans: the dose and each dated step are asked about, the curve and Next doses wait, saved amounts stay exact',async t=>{
  let iu;const h=await bootApp(t,{locale:'da-DK',hash:'#plan',seed:async s=>{iu=(await seedIU(s)).medicine;}});
  await h.go('#plan/new');const form=h.$('#plan-form');
  choose(h.$('[name="medication_id"]',form),iu.id);type(h.$('[name="interval_days"]',form),'7');h.$('[name="local_time"]',form).value='09:00';h.$('[name="start_date"]',form).value='2026-12-02';
  await press(h.$('[data-editor-add="step"]',form));h.$('[name="step_date"]',form).value='2026-12-30';
  const dose=h.$('[name="dose"]',form),step=h.$('[name="step_dose"]',form),preview=()=>plain(h.$('#plan-preview').textContent);
  const wait=()=>sleep(230);
  type(dose,'1.500');type(step,'3.000');await wait();assert.equal(preview(),'Choose which amount you meant.');assert.match(plain(h.$('#plan-next-doses').textContent),/^(?!.*1500)(?!.*1[.,]5)/);
  await submit(form);assert.equal(h.writes().length,0);assert.equal(form.querySelectorAll('.amount-question').length,2);assert.equal(plain(h.document.activeElement.textContent),'Use 1500 IU');
  // Each question stands in its own row of the Doses list, under the row's amount.
  assert.ok(step.closest('.dose-row').querySelector('.amount-question'));assert.ok(dose.closest('.dose-row').querySelector('.amount-question'));
  dose.closest('.dose-row').querySelector('[data-amount-choice="0"]').click();await wait();assert.equal(preview(),'Choose which amount you meant.');
  await submit(form);assert.equal(h.writes().length,0,'one answer is not both');
  step.closest('.dose-row').querySelector('[data-amount-choice="1"]').click();await wait();assert.doesNotMatch(preview(),/Choose which amount/);assert.match(plain(h.$('#plan-next-doses').textContent),/1500 IU/);
  await submit(form);assert.equal(h.writes().length,1);assert.deepEqual([h.writes()[0].body.dose,h.writes()[0].body.steps],[1500,[{from_date:'2026-12-30',dose:3}]]);
  assert.deepEqual([row(h,'SELECT dose FROM plans').dose,row(h,'SELECT dose FROM plan_steps').dose],[1500,3]);
  // A removed row takes its question along.
  await h.go('#plan/new');const next=h.$('#plan-form');await press(h.$('[data-editor-add="step"]',next));type(h.$('[name="step_dose"]',next),'4,000');h.$('[name="step_dose"]',next).blur();assert.deepEqual(buttons(next),['Use 4000 mg','Use 4 mg']);
  await press(h.$('.dose-row [data-editor-remove]',next));assert.ok(!h.$('.amount-question',next));
});
test('Edit plan: untouched 123.456 and 2.125 save nothing new, in either mark; a changed medicine asks for the unit anew',async t=>{
  for(const [locale,mark] of [['en-GB','.'],['da-DK',',']]){
    let id,iu;const h=await bootApp(t,{locale,hash:'#plan',seed:async s=>{iu=(await seedIU(s)).medicine;
      id=(await s.call('plans','POST',{medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'09:00',timezone:ZONE,start_date:'2026-12-02',end_date:null,max_count:null,dose:123.456,fold:'earlier',weekdays:[],dates:[],steps:[{from_date:'2026-12-30',dose:2.125}]})).data.id;}});
    await press(h.$(`[data-plan-edit="${id}"]`));let form=h.$('#plan-form');
    assert.deepEqual([h.$('[name="dose"]',form).value,h.$('[name="step_dose"]',form).value],[`123${mark}456`,`2${mark}125`]);assert.doesNotMatch(plain(h.$('#plan-preview').textContent),/Choose which amount|positive dose/);
    await submit(form);assert.equal(h.writes().length,0);assert.equal(h.message(),'No changes to save.');
    await press(h.$(`[data-plan-edit="${id}"]`));form=h.$('#plan-form');type(h.$('[name="max_count"]',form),'9');await submit(form);
    assert.deepEqual([h.writes()[0].body.plan.dose,h.writes()[0].body.plan.steps[0].dose],[123.456,2.125]);
    // The app's own rule: another unit clears the amounts, and an open question goes with them.
    const plan=row(h,'SELECT id FROM plans ORDER BY rowid DESC').id;await press(h.$(`[data-plan-edit="${plan}"]`));form=h.$('#plan-form');
    type(h.$('[name="dose"]',form),'1,000');h.$('[name="dose"]',form).blur();assert.deepEqual(buttons(form),['Use 1000 mg','Use 1 mg']);
    choose(h.$('[name="medication_id"]',form),iu.id);assert.equal(h.$('[name="dose"]',form).value,'');assert.ok(!h.$('.amount-question',form));
  }
});
test('a planning coach gets the same question, and nothing leaves the coach\'s form unanswered',async t=>{
  let link;const h=await bootApp(t,{coach:true,hash:'#home',seed:async s=>{
    await s.call('setup','POST',{timezone:ZONE,time_format:'24',weight_unit:'kg',skip:true},{user:'coach'});await s.call('jabs','POST',{medication_id:'ozempic',occurred_at:'2026-11-28T08:00:00.000Z',timezone:ZONE,dose:1,site_id:null,notes:''});
    const uid=email=>s.DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email).user_id;link=crypto.randomUUID();
    s.DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,uid('owner@example.test'),uid('coach@example.test'),'Sample person','',1,'K4P8','WXYZ',NOW);
  }});
  h.$('#app').insertAdjacentHTML('beforeend',`<button type="button" data-view-select="coach:${link}">Open</button>`);await press(h.$('[data-view-select]'));await settle(80);
  await h.go('#plan');await press(h.$('[data-action="plan-new"]'));
  const form=h.$('#coach-plan-dialog #plan-form');assert.ok(form,'the coach\'s plan dialog');
  choose(h.$('[name="medication_id"]',form),'ozempic');type(h.$('[name="interval_days"]',form),'7');h.$('[name="local_time"]',form).value='09:00';h.$('[name="start_date"]',form).value='2026-12-02';
  const request=await answered(h,form,h.$('[name="dose"]',form),'1,125',['Use 1125 mg','Use 1.125 mg (decimal)'],1);
  assert.equal(request.status,201,JSON.stringify(request));assert.equal(request.body.dose,1.125);assert.equal(row(h,'SELECT dose FROM plans').dose,1.125);
  // Their custom medicine, the same way.
  await h.go('#settings');await press(h.$('[data-coach-medication]'));const medicine=h.$('[data-coach-form="medication"]');
  type(h.$('[name="name"]',medicine),'Shared medicine');type(h.$('[name="halfLife"]',medicine),'168');type(h.$('[name="F"]',medicine),'0,8');
  const saved=await answered(h,medicine,h.$('[name="tmax"]',medicine),'24,000',['Use 24000 hours','Use 24 hours'],1);
  assert.deepEqual([saved.body.halfLife,saved.body.tmax,saved.body.F],[168,24,.8]);
});
test('medicine level parameters: Settings, Add your own medication and a picked reference',async t=>{
  const h=await bootApp(t,{hash:'#settings/medicines',seed:async s=>{await s.call('medications/semaglutide','PUT',{halfLife:168.125,tmax:48,F:.89});}});
  // An untouched saved model with three decimals is saved as it was.
  const model=h.$('[data-form="medication"][data-id="semaglutide"]');assert.equal(h.$('[name="halfLife"]',model).value,'168.125');
  await submit(model);assert.equal(h.writes().at(-1).body.halfLife,168.125);
  const request=await answered(h,h.$('[data-form="medication"][data-id="semaglutide"]'),h.$('[data-form="medication"][data-id="semaglutide"] [name="halfLife"]'),'170,500',['Use 170500 hours','Use 170.5 hours (decimal)'],1);
  assert.equal(request.body.halfLife,170.5);
  // A reference fills its values: known. Typed over, they are asked about; picked again, known again.
  const add=h.$('[data-reference-add]'),form=h.$('form',add),search=h.$('[data-reference-search] input',add);
  const refer=async()=>{type(search,'hCG');await settle();h.$('[data-reference-id]',add).click();await settle();};
  // A reference value with three decimals (none has one today) is the app's own too.
  const reference=REFERENCE.find(entry=>entry.id==='hcg'),peak=reference.tmax;reference.tmax=8.125;t.after(()=>{reference.tmax=peak;});
  await refer();assert.equal(h.$('[name="tmax"]',form).value,'8.125');const filled='8.125';h.$('[name="tmax"]',form).focus();h.$('[name="tmax"]',form).blur();assert.ok(!h.$('.amount-question',form));
  type(h.$('[name="tmax"]',form),'8,000');h.$('[name="tmax"]',form).blur();assert.deepEqual(buttons(form),['Use 8000 hours','Use 8 hours']);
  await refer();assert.equal(h.$('[name="tmax"]',form).value,filled);assert.ok(!h.$('.amount-question',form),'its question went with the old text');
  const before=h.writes().length;await submit(form);assert.equal(h.writes().length,before+1);assert.equal(h.writes().at(-1).status,201);assert.equal(h.writes().at(-1).body.tmax,8.125);
  // From the dose form: the medicine dialog over it has its own question.
  await h.go('#jabs');await press(h.$('[data-action="log"]'));await press(h.$('[data-add-medication]'));const dialog=h.$('#medication-dialog form');
  type(h.$('[name="name"]',dialog),'My medicine');type(h.$('[name="halfLife"]',dialog),'24');type(h.$('[name="tmax"]',dialog),'4');
  const added=await answered(h,dialog,h.$('[name="F"]',dialog),'1,000',['Use 1'],0);assert.equal(added.body.F,1);
});
test('supplies: vial and pen contents, packs and prices; the strength waits; another type keeps what was typed',async t=>{
  let iu;const h=await bootApp(t,{locale:'da-DK',hash:'#vials',seed:async s=>{iu=(await seedIU(s)).medicine;}});
  const open=async()=>{await press(h.$('[data-log-new="vial"]'));return h.$('#log-dialog form');};
  const readout=form=>plain(h.$('#strength-readout',form).textContent);
  let form=await open();choose(h.$('[name="medication_id"]',form),iu.id);choose(h.$('[name="type"]',form),'Vial');
  type(h.$('[name="total_ml"]',form),'1');type(h.$('[name="total_iu"]',form),'5.000');assert.equal(readout(form),'Enter totals to show strength.');
  // Drawn again for another type: the typed text is still the person's own, still open.
  choose(h.$('[name="type"]',form),'Pen');assert.equal(h.$('[name="total_iu"]',form).value,'5.000');assert.equal(readout(form),'Enter totals to show strength.');assert.deepEqual(buttons(form),['Use 5000 IU','Use 5 IU']);
  choose(h.$('[name="type"]',form),'Vial');await submit(form);assert.equal(h.writes().length,0);await pick(form,0);assert.equal(readout(form),'Strength: 5000 IU/mL');
  choose(h.$('[name="type"]',form),'Pen');assert.equal(readout(form),'Strength: 5000 IU/mL','an answer moves along with its field');
  paste(h.$('[name="price"]',form),'1.250');await submit(form);assert.equal(h.writes().length,0);assert.deepEqual(buttons(form),['Use 1250']);await pick(form,0);
  h.$('[name="currency"]',form).value='DKK';await submit(form);assert.deepEqual([h.writes()[0].body.total_iu,h.writes()[0].body.total_ml,h.writes()[0].body.price],[5000,1,'1250.00']);assert.equal(h.writes()[0].status,201);
  // mg and mL with three decimals; a grouped price is read; an open total keeps its text through a type and back.
  form=await open();choose(h.$('[name="medication_id"]',form),'ozempic');choose(h.$('[name="type"]',form),'Pen');
  type(h.$('[name="total_mg"]',form),'6,400');h.$('[name="total_mg"]',form).blur();await pick(form,1);assert.equal(h.$('[name="total_mg"]',form).value,'6,4');
  type(h.$('[name="total_ml"]',form),'1,200');h.$('[name="total_ml"]',form).blur();assert.deepEqual(buttons(form),['Use 1,2 mL'],'over 1000 mL does not fit');assert.equal(readout(form),'Enter totals to show strength.');
  choose(h.$('[name="type"]',form),'Other');assert.ok(!h.$('[name="total_ml"]',form));choose(h.$('[name="type"]',form),'Pen');assert.equal(h.$('[name="total_ml"]',form).value,'1,200');
  type(h.$('[name="price"]',form),'1.250,00');h.$('[name="currency"]',form).value='DKK';await submit(form);assert.equal(h.writes().length,1);await pick(form,0);await submit(form);
  assert.deepEqual([h.writes()[1].body.total_mg,h.writes()[1].body.total_ml,h.writes()[1].body.price],[6.4,1.2,'1250.00']);
  // Packs: tablet strength and pack count, the count whole.
  form=await open();choose(h.$('[name="medication_id"]',form),'rybelsus-3-7-14');choose(h.$('[name="type"]',form),'Pack');
  type(h.$('[name="tablets_per_pack"]',form),'1.125');type(h.$('[name="mg_per_tablet"]',form),'1,500');await submit(form);assert.equal(h.writes().length,2);
  assert.deepEqual(buttons(form),['Use 1125','Use 1500 mg','Use 1,5 mg (decimal)']);
  for(const [name,i] of [['tablets_per_pack',0],['mg_per_tablet',1]]){const id=h.$(`[name="${name}"]`,form).getAttribute('aria-describedby');await pick(form.querySelector(`[aria-labelledby="${id}"]`),i);}
  await submit(form);assert.deepEqual([h.writes()[2].body.tablets_per_pack,h.writes()[2].body.mg_per_tablet],[1125,1.5]);
  // Editing a saved one untouched keeps every stored value, the price text included.
  const edit=await bootApp(t,{locale:'da-DK',hash:'#vials',seed:async s=>{await s.call('vials','POST',{type:'Pen',name:'Saved',medication_id:'ozempic',total_mg:6.125,total_ml:1.375,active:1,first_used_override:null,price:'1250.50',currency:'DKK'});}});
  await press(edit.$('[data-log-edit="vial"]'));const saved=edit.$('#log-dialog form');assert.deepEqual(['total_mg','total_ml','price'].map(n=>edit.$(`[name="${n}"]`,saved).value),['6,125','1,375','1250,50']);
  choose(edit.$('[name="type"]',saved),'Vial');assert.ok(!edit.$('.amount-question',saved),'untouched amounts stay untouched when drawn again');assert.match(plain(edit.$('#strength-readout',saved).textContent),/^Strength: 4\.45\d* mg\/mL$/);
  choose(edit.$('[name="type"]',saved),'Pen');await submit(saved);assert.deepEqual([edit.writes()[0].body.total_mg,edit.writes()[0].body.total_ml,edit.writes()[0].body.price],[6.125,1.375,'1250.50']);
});
test('weight, height, goal, resting heart rate and HRV offer the one amount that fits, or say their range',async t=>{
  const h=await bootApp(t,{hash:'#wellness'});
  await press(h.$('[data-log-new="weight"]'));let form=h.$('#log-dialog form');
  assert.equal((await answered(h,form,h.$('[name="weight"]',form),'85.500',['Use 85.5 kg'],0)).body.kg,85.5);
  await press(h.$('[data-log-new="weight"]'));form=h.$('#log-dialog form');const before=h.writes().length;type(h.$('[name="weight"]',form),'500,000');await submit(form);
  assert.equal(h.writes().length,before,'nothing is sent');assert.equal(plain(h.$('[data-amount-error]',form).textContent),'Enter a weight from 20 to 400 kg.');h.$('[data-action="close"]',form).click();
  await press(h.$('[data-wellness-new="resting_hr"]'));form=h.$('#wellness-dialog form');assert.equal((await answered(h,form,h.$('[name="value"]',form),'58.000',['Use 58 bpm'],0)).body.value,58);
  await press(h.$('[data-wellness-new="hrv"]'));form=h.$('#wellness-dialog form');choose(h.$('[name="type"]',form),'RMSSD');assert.equal((await answered(h,form,h.$('[name="value"]',form),'45,125',['Use 45.125 ms'],0)).body.value,45.125);
  // Untouched, the saved 45.125 stays exact on a comma device.
  setDevice('da-DK');await press(h.$('#wellness-hrv [data-wellness-edit]'));form=h.$('#wellness-dialog form');
  assert.equal(h.$('[name="value"]',form).value,'45,125');const sent=h.writes().length;await submit(form);assert.equal(h.writes().length,sent+1);assert.equal(h.writes().at(-1).body.value,45.125);setDevice('en-GB');
  // Profile: both of its amounts are open; each is answered before anything goes.
  await h.go('#settings');form=h.$('[data-form="profile"]');const height=h.$('[name="height_cm"]',form),goal=h.$('[name="goal_weight"]',form),own=h.writes().length;
  type(height,'172.500');type(goal,'75,500');await submit(form);assert.equal(h.writes().length,own);assert.deepEqual(buttons(form),['Use 172.5 cm','Use 75.5 kg']);
  await pick(form,0);await submit(form);assert.equal(h.writes().length,own);assert.deepEqual(buttons(form),['Use 75.5 kg']);
  await pick(form,0);await submit(form);assert.equal(h.writes().length,own+1);assert.deepEqual([h.writes().at(-1).body.height_cm,h.writes().at(-1).body.goal_weight_kg],[172.5,75.5]);
});
test('in pounds and inches: one amount fits, and an untouched converted weight keeps its stored kilograms',async t=>{
  const h=await bootApp(t,{hash:'#wellness',seed:async s=>{await s.call('settings','PUT',{timezone:ZONE,time_format:'24',weight_unit:'lb'});await s.call('weights','POST',{date:'2026-11-30',occurred_at:null,kg:84.125,notes:'',source:'manual'});}});
  await press(h.$('[data-log-new="weight"]'));let form=h.$('#log-dialog form');
  const request=await answered(h,form,h.$('[name="weight"]',form),'187,250',['Use 187.25 lb'],0);assert.ok(Math.abs(request.body.kg-187.25*0.45359237)<1e-9);
  await press(h.$('#wellness-weight-entries [data-log-edit="weight"]:last-child')??[...h.document.querySelectorAll('[data-log-edit="weight"]')].at(-1));form=h.$('#log-dialog form');
  await submit(form);assert.ok([84.125,187.25*0.45359237].some(kg=>h.writes().at(-1).body.kg===kg));
  await h.go('#settings');form=h.$('[data-form="profile"]');h.$('[name="height_feet"]',form).value='5';
  assert.deepEqual((await answered(h,form,h.$('[name="height_inches"]',form),'9,500',['Use 9.5 in'],0)).body.height_cm,(5*12+9.5)*2.54);
});
test('setup: the weight and height questions hold Save, and Skip for now stays free',async t=>{
  const h=await bootApp(t,{setup:false,hash:'#home'});const form=h.$('[data-form="setup"]');assert.ok(form);
  const request=await answered(h,form,h.$('[name="current_weight"]',form),'85,500',['Use 85.5 kg'],0);
  assert.equal(request.path,'setup');assert.equal(request.body.current_weight_kg,85.5);assert.equal(row(h,'SELECT kg FROM weights').kg,85.5);
  const skipped=await bootApp(t,{setup:false,hash:'#home'}),other=skipped.$('[data-form="setup"]');type(skipped.$('[name="current_weight"]',other),'85,500');
  await press(skipped.$('[formnovalidate]',other));assert.equal(skipped.writes().length,1);assert.equal(skipped.writes()[0].body.skip,true);assert.equal(row(skipped,'SELECT COUNT(*) AS n FROM weights').n,0);
});

test('every decimal and whole-number text field of the app is covered by the one check, or is not an amount',()=>{
  // Not amounts: one-time codes. Native number and time parts (feet, hours, days, positions) are the browser's own.
  const other=new Set(['code']);let seen=0;const names=new Set();
  for(const folder of ['../public/lib/','../public/'])for(const file of readdirSync(new URL(folder,import.meta.url)).filter(name=>name.endsWith('.js'))){
    const source=readFileSync(new URL(folder+file,import.meta.url),'utf8');
    for(const [tag] of source.matchAll(/<input\b(?:[^>$]|\$\{[^}]*\})*>/g)){
      if(!/inputmode="(?:decimal|numeric)"|inputmode="\$\{/.test(tag)||/type="number"/.test(tag)&&!/name="(?:pieces|how_many)"/.test(tag))continue;
      seen++;const name=/\sname="([^"]+)"/.exec(tag)?.[1]??'';
      for(const one of name.includes('${')?['total_iu','total_mg','current_weight','goal_weight']:[name]){if(!other.has(one)){names.add(one);assert.ok(Object.hasOwn(AMOUNT_FIELDS,one),`${file}: ${tag}`);}}
    }
  }
  assert.ok(seen>=18,`${seen} fields`);assert.deepEqual(Object.keys(AMOUNT_FIELDS).filter(name=>!names.has(name)),[],'no name in the table without a field');
});
test('the check is bound once, before the document\'s own input and submit listeners, and other fields are left alone',()=>{
  const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  assert.equal(app.match(/bindAmounts\(document\);/g).length,1);assert.ok(app.indexOf('bindAmounts(document);')<app.indexOf("document.addEventListener('submit'"));
  assert.ok(app.indexOf('bindAmounts(document);')<app.indexOf("for(const type of ['input','change'])document.addEventListener"));
  // Reading a field's amount outside a form's data goes through amountText or fillAmount.
  const controller=readFileSync(new URL('../public/lib/jab-controller.js',import.meta.url),'utf8');assert.match(controller,/amountText\(form\.querySelector\('\[name="dose"\]'\)\)/);assert.doesNotMatch(controller,/dose\.value=/);
  // A field that is not in the table, or a plain number field, is left alone.
  const document=new MiniDocument('<form><input name="dose" value="5,000"><input name="interval_days" type="number" inputmode="numeric"><input name="weight" type="text" inputmode="decimal"></form>');
  assert.deepEqual(amountInputs(document.querySelector('form')).map(i=>i.name),['weight']);assert.equal(amountSpec(document.body),null);assert.ok(MiniEvent);
});
