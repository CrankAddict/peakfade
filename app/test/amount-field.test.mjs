import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decimalMark, decimalText, fillAmount, isOpenAmount, openAmount, parseDecimal, plainNumber, supplyPrice, twoReadings } from '../public/lib/decimal.js';
import { AMOUNT_FIELDS, PAUSE_MS, QUESTION, amountInputs, amountText, bindAmounts, readAmount } from '../public/lib/amount-field.js';
import { WELLNESS_BOUNDS } from '../public/lib/wellness.js';
import { validateProfile } from '../public/lib/logs.js';
import { validatePK } from '../public/lib/engine.js';
import { validatePlan } from '../public/lib/planner.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { SHELL_PATHS } from '../public/lib/shell-cache.js';
import { AMOUNT_PAGES } from '../scripts/amount-previews.mjs';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import { MiniDocument, MiniEvent, MiniFormData, choose, paste, type } from './mini-dom.mjs';

// Typed amounts (Daniel 60548, 60572, 60579): what a text says, when it is asked about, and how the
// question behaves in one field. The whole way to a stored row is in test/amount-forms.test.mjs.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const plain=text=>text.replaceAll(' ',' ');

test('one number: both decimal marks, exponents and every digit as before; clear grouping is read; anything else is refused',()=>{
  for(const [text,value] of [['1,5',1.5],['1.5',1.5],['1,50',1.5],['0,125',0.125],['0.125',0.125],[',5',.5],['5,',5],['5000',5000],['1e3',1000],['1,5e2',150],['1.5E-2',.015],['-1,5',-1.5],['+2',2],[' 2,5 ',2.5],['1234,567',1234.567],['05,000',5],['0,000001',1e-6],['0.30000000000000004',0.30000000000000004],
    // The same mark more than once can only be grouping.
    ['1.000.000',1000000],['1,000,000',1000000],['12.345.678',12345678],['999,999,999',999999999],
    // Both marks: the last one is the decimal mark.
    ['1.234,5',1234.5],['1,234.5',1234.5],['12.345.678,9',12345678.9],['12,345,678.9',12345678.9],['1.250,00',1250],['1,234.567',1234.567],['1.000,',1000],['-1.234,5',-1234.5]])
    assert.equal(parseDecimal(text),value,text);
  for(const text of ['1.23.4','1,2345.6','1.234.5,6','1,23,456','1234,567,890','1.2345.678','1,234,56','12,34.5','1.000,000,5','1.000.000.5','1,000.000.5','1..000','1.,5','.000.000','0.125.000','0,125.5','000.000.000','5 000','5 000',"5'000",'1.234,5e3','1.000.000e2','mg','5 mg','0x10','Infinity','NaN','--5','1e999','',null,undefined])
    assert.ok(Number.isNaN(parseDecimal(text)),String(text));
  assert.equal(plainNumber('12.345.678,90'),'12345678.90','every digit kept');
  // Numbers formatted by the two conventions, seeded: each comes back exactly; the same digits with one wrong group do not.
  let seed=20261201;const next=max=>{seed=(seed*1103515245+12345)%2147483648;return seed%max;};
  for(let i=0;i<4000;i++){
    const groups=2+next(3),whole=String(1+next(999))+Array.from({length:groups-1},()=>'.'+String(next(1000)).padStart(3,'0')).join(''),fraction=next(2)?','+String(next(10000)):'';
    const point=whole+fraction,comma=point.replace(/[.,]/g,c=>c==='.'?',':'.'),value=Number(whole.replaceAll('.','')+fraction.replace(',','.'));
    if(groups===2&&!fraction){assert.deepEqual(twoReadings(point).grouped,value);assert.deepEqual(twoReadings(comma).grouped,value);continue;}
    assert.equal(parseDecimal(point),value,point);assert.equal(parseDecimal(comma),value,comma);
    if(groups>2)assert.ok(Number.isNaN(parseDecimal(point.replace(/\.(\d)/,'.'))),'a group of two: '+point);
  }
});

test('two readings: exactly one mark, exactly three digits after it, 1 to 999 before it',()=>{
  for(const [text,grouped,decimal] of [['5,000',5000,5],['5.000',5000,5],['1,125',1125,1.125],['1.125',1125,1.125],['12.345',12345,12.345],['999,999',999999,999.999],['100.000',100000,100],[' 5,000 ',5000,5],['+5,000',5000,5]])
    assert.deepEqual(twoReadings(text),{grouped,decimal},text);
  for(const text of ['0,125','0.500','00,125','05,000','0,000','5,00','5,0','5,','5','5000','5,0000','5.00000','1000,000','1234.567','1,000,000','1.234,5','1,234.5','5,000e1','-5,000','5 000','5,000 IU','',null])assert.equal(twoReadings(text),null,String(text));
});

test('supply prices share the reading inside their two decimals; the currency rules and text prices stay',()=>{
  for(const [text,price] of [['1.250,00','1250.00'],['1,250.00','1250.00'],['1.250.000','1250000.00'],['1.250,5','1250.50'],['1250','1250.00'],['00062,5','62.50'],['12345678901234567.89','12345678901234567.89'],['12.345.678.901.234.567,89','12345678901234567.89']])
    assert.deepEqual(supplyPrice(text,'DKK'),{price,currency:'DKK'},text);
  // One mark with three digits has no two-decimal reading: never guessed, here as in the API.
  for(const text of ['1,250','1.250','1.250,005','1,25,0','1.23.4','-1.250,00','1e3'])assert.throws(()=>supplyPrice(text,'DKK'),/^RangeError: Enter a price above 0 with at most 2 decimal places\.$/,text);
  assert.throws(()=>supplyPrice('1.250,00',''),/Enter a currency with the price/);
});

// One field in a form, with the question's own timers in hand.
function one({label='Dose (IU)',name='dose',inputmode='decimal',kind='text',value,locale='en-GB',medicine=true,rest='',wrap='',locked=false}={}) {
  const document=new MiniDocument(`<form>${medicine?'<label>Medication<select name="medication_id"><option value="a" selected>A</option><option value="b">B</option></select></label>':''}${wrap?`<div class="${wrap}">`:''}<label>${label}<input type="${kind}" inputmode="${inputmode}" name="${name}"${value===undefined?'':` value="${value}"`} aria-describedby="hint"></label>${wrap?'</div>':''}<p id="hint">Hint</p>${rest}<button type="submit"${locked?' disabled':''}>Save</button><button type="submit" formnovalidate name="skip">Skip</button></form>`);
  const timers=new Map();let id=0,clock=0;
  bindAmounts(document,{locale,setTimer:(fn,delay)=>{timers.set(++id,{fn,at:clock+delay});return id;},clearTimer:key=>timers.delete(key)});
  const form=document.querySelector('form'),input=form.querySelector(`[name="${name}"]`),h={document,form,input,saves:[],inputs:0};
  form.addEventListener('submit',event=>{event.preventDefault();h.saves.push([...new MiniFormData(form)].filter(([key])=>key!=='medication_id'));});
  form.addEventListener('input',()=>{h.inputs++;});
  Object.assign(h,{wait(ms){clock+=ms;for(const [key,timer] of [...timers])if(timer.at<=clock){timers.delete(key);timer.fn();}},
    question:()=>form.querySelector('.amount-question'),asked:()=>!!form.querySelector('.amount-question'),prompt:()=>plain(form.querySelector('.amount-prompt')?.textContent??''),
    buttons:()=>[...form.querySelectorAll('[data-amount-choice]')].map(b=>plain(b.textContent)),
    pick(i){form.querySelector(`[data-amount-choice="${i}"]`).click();},
    error:()=>plain(form.querySelector('[data-amount-error]')?.textContent??''),
    said:()=>plain(form.querySelector('[data-amount-status]')?.textContent??''),
    save(){form.querySelector('button[type="submit"]').click();return h.saves.at(-1)??null;}});
  return h;
}

test('the question comes after a short pause, keeps the text, is announced once and belongs to its field',()=>{
  assert.equal(QUESTION,'Which amount did you mean?');assert.ok(PAUSE_MS>=400&&PAUSE_MS<=1000);
  const h=one();let spoken=0;
  type(h.input,'5,00');h.wait(PAUSE_MS);assert.equal(h.asked(),false,'5,00 is clear');
  type(h.input,'0',{append:true});assert.equal(h.asked(),false,'not while typing');
  h.wait(PAUSE_MS-1);assert.equal(h.asked(),false);h.wait(1);
  assert.equal(h.prompt(),QUESTION);assert.deepEqual(h.buttons(),['Use 5000 IU','Use 5 IU']);
  assert.equal(h.input.value,'5,000');assert.ok(h.document.activeElement===h.input,'the caret stays in the field');
  // Directly under the field, a labelled group; the field keeps its other description.
  const label=h.input.closest('label'),status=label.nextElementSibling,question=status.nextElementSibling;
  assert.ok(question===h.question());assert.equal(status.getAttribute('role'),'status');assert.equal(status.getAttribute('class'),'visually-hidden');
  const id=h.form.querySelector('.amount-prompt').id;assert.equal(question.getAttribute('role'),'group');assert.equal(question.getAttribute('aria-labelledby'),id);
  assert.equal(h.input.getAttribute('aria-describedby'),'hint '+id);assert.equal(h.input.hasAttribute('aria-invalid'),false);
  assert.ok([...question.querySelectorAll('button')].every(b=>b.type==='button'),'plain buttons: keyboard access, never a submit');
  // Announced once, also when the field is left and the form is sent again.
  const node=status;Object.defineProperty(node,'textContent',{get(){return this.childNodes.map(n=>n.textContent).join('');},set(text){if(text)spoken++;this.replaceChildren(text?[h.document.createElement('span')]:[]);if(text)this.childNodes[0].append({textContent:text,parentNode:null});}});
  h.wait(1000);assert.equal(spoken,1);h.input.blur();h.wait(1000);h.save();h.wait(1000);h.save();h.wait(1000);
  assert.equal(spoken,1);assert.equal(h.form.querySelectorAll('.amount-question').length,1);assert.deepEqual(h.saves,[]);
});
test('a fourth digit, any other edit or clearing the field takes the question away; it returns for a new text',()=>{
  const h=one();type(h.input,'1,125');h.wait(PAUSE_MS);assert.ok(h.question());
  type(h.input,'0',{append:true});assert.equal(h.asked(),false);assert.equal(h.input.getAttribute('aria-describedby'),'hint');
  h.wait(PAUSE_MS*2);assert.equal(h.asked(),false);h.input.blur();assert.equal(h.asked(),false);
  assert.deepEqual(h.save(),[['dose','1,1250']]);assert.equal(parseDecimal('1,1250'),1.125);
  type(h.input,'1,125');h.input.blur();assert.ok(h.question(),'at once on leaving the field');
  type(h.input,'');h.input.value='';h.input.dispatchEvent(new MiniEvent('input',{bubbles:true}));assert.equal(h.asked(),false);
  // Another text with two readings waits for its own pause.
  type(h.input,'5,000');h.wait(PAUSE_MS);assert.ok(h.question());h.input.value='6,000';h.input.dispatchEvent(new MiniEvent('input',{bubbles:true}));
  assert.equal(h.asked(),false);assert.equal(h.said(),'');h.wait(PAUSE_MS);assert.deepEqual(h.buttons(),['Use 6000 IU','Use 6 IU']);
  // A pause that ends after the text changed shows nothing for the old text.
  type(h.input,'5,000');h.wait(PAUSE_MS-1);type(h.input,'0',{append:true});h.wait(PAUSE_MS*2);assert.equal(h.asked(),false);
});
test('an unanswered field blocks the save: nothing is sent, the draft stays, the first choice has the focus',()=>{
  for(const text of ['5,000','5.000','1,125','12.345','+5,000']){
    const h=one();type(h.input,text);
    assert.equal(h.save(),null,text);assert.equal(h.input.value,text);assert.ok(h.question(),'at once on submitting');
    assert.ok(h.document.activeElement===h.form.querySelector('[data-amount-choice="0"]'));
    // Enter in the field is the same submit.
    h.input.focus();h.form.requestSubmit();assert.deepEqual(h.saves,[]);
  }
  // The first of several, in the form's order; a field that is off is not asked about.
  const h=one({rest:'<label>Dose (IU)<input type="text" inputmode="decimal" name="step_dose"></label><label>Dose (IU)<input type="text" inputmode="decimal" name="step_dose" disabled></label>'});
  const [first,second,off]=amountInputs(h.form);type(second,'2,000');off.value='3,000';type(first,'5,000');
  h.save();assert.equal(h.form.querySelectorAll('.amount-question').length,2);assert.equal(h.document.activeElement.textContent.includes('5000'),true);
  h.pick(0);assert.equal(first.value,'5000');h.save();assert.equal(plain(h.document.activeElement.textContent),'Use 2000 IU');assert.deepEqual(h.saves,[]);
  h.pick(1);assert.equal(second.value,'2');assert.deepEqual(h.save(),[['dose','5000'],['step_dose','2']]);
  // Skip for now, the browser's own "do not check this form", is not held back.
  const skip=one();type(skip.input,'5,000');skip.form.querySelector('[formnovalidate]').click();assert.equal(skip.saves.length,1);
  assert.ok(Number.isNaN(parseDecimal(skip.saves[0].find(([k])=>k==='dose')[1])),'and carries no guessed amount');
});
test('choosing fills the field in the device\'s mark, returns the focus, says the amount and lets the save go',()=>{
  const cases=[['en-GB','5,000',0,'5000','Using 5000 IU.'],['en-GB','5.000',1,'5','Using 5 IU.'],['da-DK','5.000',0,'5000','Using 5000 IU.'],['da-DK','1,125',0,'1125','Using 1125 IU.'],['da-DK','1.125',1,'1,125','Using 1,125 IU.'],['en-GB','1,125',1,'1.125','Using 1.125 IU.'],['da-DK','12.345',1,'12,345','Using 12,345 IU.']];
  for(const [locale,text,i,shown,said] of cases){
    const h=one({locale});type(h.input,text);h.input.blur();const before=h.inputs;h.pick(i);
    assert.equal(h.input.value,shown,`${locale} ${text}`);assert.equal(h.asked(),false);assert.ok(h.document.activeElement===h.input);
    assert.equal(h.inputs,before+1,'the form\'s own readouts are told');h.wait(1000);assert.equal(h.said(),said);
    assert.deepEqual(h.save(),[['dose',shown]]);h.input.blur();assert.equal(h.asked(),false,'an answered amount stays answered');
    assert.equal(parseDecimal(shown),i?twoReadings(text).decimal:twoReadings(text).grouped);
  }
  // The labels: the decimal is named only where a mark remains, in the device's own mark.
  for(const [locale,text,labels] of [['da-DK','1,125',['Use 1125 IU','Use 1,125 IU (decimal)']],['en-GB','1,125',['Use 1125 IU','Use 1.125 IU (decimal)']],['da-DK','5,500',['Use 5500 IU','Use 5,5 IU (decimal)']],['es-AR','12.345',['Use 12345 IU','Use 12,345 IU (decimal)']],['da-DK','5,000',['Use 5000 IU','Use 5 IU']]]){
    const h=one({locale});type(h.input,text);h.input.blur();assert.deepEqual(h.buttons(),labels);
    assert.equal(h.form.querySelector('.amount-choices').classList.contains('stacked'),labels[1].includes('decimal'),'long labels stand under each other');
  }
});
test('the answer is for this text, medicine and unit: editing or another medicine asks again',()=>{
  const h=one({locale:'da-DK',label:'Dose (mg)'}),medicine=h.form.querySelector('select');
  type(h.input,'1.125');h.input.blur();h.pick(1);assert.equal(h.input.value,'1,125');
  // Another medicine in the same unit: the kept text is asked about again, and no save goes.
  choose(medicine,'b');assert.ok(h.question());assert.equal(h.save(),null);
  choose(medicine,'a');assert.equal(h.asked(),false,'the answered medicine again');assert.deepEqual(h.save(),[['dose','1,125']]);
  // Editing clears the answer, also when the same text is typed again.
  h.input.focus();type(h.input,'1,125');assert.equal(readAmount(h.input).kind,'open');h.input.blur();assert.ok(h.question());
  // Another unit: the labels follow (the app clears the amount itself where the unit changes).
  h.input.closest('label').firstChild.nodeValue='Dose (IU)';choose(medicine,'b');assert.deepEqual(h.buttons(),['Use 1125 IU','Use 1,125 IU (decimal)']);
  h.pick(0);assert.equal(h.input.value,'1125');
  // updateDoseLabels clears the field for a new unit: its question goes with it, and an old button can do nothing.
  type(h.input,'5,000');h.input.blur();const stale=h.form.querySelector('[data-amount-choice="0"]');
  updateDoseLabels(h.form,'mg');assert.equal(h.input.value,'');stale.click();assert.equal(h.input.value,'');
  choose(medicine,'a');assert.equal(h.asked(),false);
});
test('amounts the app fills in are never questioned while untouched; typing makes them fresh',()=>{
  for(const [locale,shown] of [['en-GB','123.456'],['da-DK','123,456']]){
    assert.equal(decimalText(123.456,decimalMark(locale)),shown);
    const h=one({locale,label:'Dose (mg)',value:shown});
    h.input.focus();h.wait(5000);h.input.blur();assert.equal(h.asked(),false);
    assert.deepEqual(h.save(),[['dose',shown]]);assert.equal(parseDecimal(shown),123.456,'exact');
    // Retyped by hand it is a new entry, with the device's own mark in the choices.
    type(h.input,shown);h.input.blur();assert.deepEqual(h.buttons(),['Use 123456 mg',`Use ${shown} mg (decimal)`]);assert.equal(h.save(),shown===''?null:h.saves.at(-1));
    assert.equal(h.saves.length,1);h.pick(1);assert.deepEqual(h.save(),[['dose',shown]]);
    // So is an edit that ends at the filled text again.
    const back=one({locale,value:shown});type(back.input,'7',{append:true});back.input.value=shown;back.input.dispatchEvent(new MiniEvent('input',{bubbles:true}));assert.equal(back.save(),null);
    // An amount the app fills in later (another medicine's last amount, a picked reference) counts as filled.
    const later=one({locale});fillAmount(later.input,shown);later.input.blur();assert.equal(later.asked(),false);assert.deepEqual(later.save(),[['dose',shown]]);
    type(later.input,'2,000');later.input.blur();assert.ok(later.question());fillAmount(later.input,shown);choose(later.form.querySelector('select'),'b');assert.equal(later.asked(),false);assert.equal(later.saves.length,1);later.save();assert.equal(later.saves.length,2);
    // Typed over with the same text, it is the person's own entry again.
    type(later.input,shown);assert.equal(later.saves.length,2);later.save();assert.equal(later.saves.length,2);assert.ok(later.question());
  }
});
test('when one reading fits the field\'s limits only that one is offered; when none does, the field says its range',()=>{
  const cases=[
    ['weight','Weight (kg)','85.500','en-GB','Did you mean 85.5 kg?',['Use 85.5 kg'],'85.5'],['weight','Weight (kg)','85.500','da-DK','Did you mean 85,5 kg?',['Use 85,5 kg'],'85,5'],
    ['weight','Weight (lb)','187,250','en-GB','Did you mean 187.25 lb?',['Use 187.25 lb'],'187.25'],['height_cm','Height (cm)','172,500','en-GB','Did you mean 172.5 cm?',['Use 172.5 cm'],'172.5'],
    ['height_inches','Height (in)','9,500','en-GB','Did you mean 9.5 in?',['Use 9.5 in'],'9.5'],['value','Resting heart rate (bpm)','58.000','en-GB','Did you mean 58 bpm?',['Use 58 bpm'],'58'],
    ['value','HRV (ms)','1,125','en-GB','Did you mean 1.125 ms?',['Use 1.125 ms'],'1.125'],['F','Bioavailability (0–1)','1,000','en-GB','Did you mean 1?',['Use 1'],'1'],
    ['total_mg','Total medication (mg)','123,456','en-GB','Did you mean 123.456 mg?',['Use 123.456 mg'],'123.456'],['total_ml','Total fluid (mL)','5,000','en-GB','Did you mean 5 mL?',['Use 5 mL'],'5'],
    ['tablets_per_pack','Tablets per pack','1,125','en-GB','Did you mean 1125?',['Use 1125'],'1125'],['price','Price optional','1,250','en-GB','Did you mean 1250?',['Use 1250'],'1250'],['halfLife','Half-life (hours)','900,000','en-GB','Did you mean 900 hours?',['Use 900 hours'],'900']];
  for(const [name,label,text,locale,prompt,buttons,shown] of cases){
    const h=one({name,label,locale});type(h.input,text);assert.equal(h.save(),null,name);
    assert.equal(h.prompt(),prompt);assert.deepEqual(h.buttons(),buttons);h.pick(0);assert.equal(h.input.value,shown);assert.equal(h.save()[0][1],shown);
  }
  for(const [name,label,text,error] of [['weight','Weight (kg)','500,000','Invalid weight (20 to 400 kg).'],['current_weight','Current weight (kg, optional)','1,000','Invalid weight (20 to 400 kg).'],['goal_weight','Goal weight (kg)','5,000','Invalid goal weight (20 to 400 kg).'],['height_cm','Height (cm)','50.500','Invalid height (100 to 250 cm).'],['height_inches','Height (in)','12,000','Enter whole feet and inches from 0 to less than 12.'],
    ['value','Resting heart rate (bpm)','60,500','Enter a value from 1 to 300 bpm.'],['tablets_per_pack','Tablets per pack','123,456','Enter a whole number from 1 to 100000.'],['F','Bioavailability (0–1)','1,125','Enter a number above 0 and up to 1.']]){
    const h=one({name,label});type(h.input,text);assert.equal(h.save(),null,name);assert.equal(h.asked(),false);assert.equal(h.error(),error);
    assert.ok(h.document.activeElement===h.input);assert.equal(h.input.getAttribute('aria-invalid'),'true');
    h.wait(1000);assert.equal(h.said(),error);type(h.input,'1');assert.equal(h.error(),'');assert.equal(h.input.hasAttribute('aria-invalid'),false);
  }
  // Both fit: both are offered, whichever field.
  for(const [name,label,text,buttons] of [['tablets_per_pack','Tablets per pack','1,000',['Use 1000','Use 1']],['total_ml','Total fluid (mL)','1,000',['Use 1000 mL','Use 1 mL']],['value','HRV (ms)','1,000',['Use 1000 ms','Use 1 ms']],['mg_per_tablet','mg per tablet','1,500',['Use 1500 mg','Use 1.5 mg (decimal)']],['tmax','Time to peak (hours)','24,000',['Use 24000 hours','Use 24 hours']],['pieces','Pieces','5.000',['Use 5000','Use 5']]]){
    const h=one({name,label,...(name==='pieces'?{kind:'number',inputmode:'numeric'}:{})});paste(h.input,text);h.input.blur();assert.deepEqual(h.buttons(),buttons,name);
  }
  // A number field keeps a point whatever the device's mark, and only whole counts are offered.
  const many=one({name:'how_many',label:'How many',kind:'number',inputmode:'numeric',locale:'da-DK'});paste(many.input,'5.000');many.input.blur();assert.deepEqual(many.buttons(),['Use 5']);many.pick(0);assert.equal(many.input.value,'5');
});
test('a pasted amount may carry the field\'s own unit; another unit, a label or a conversion is refused and stays editable',()=>{
  for(const [label,text,buttons] of [['Dose (IU)','5,000 IU',['Use 5000 IU','Use 5 IU']],['Dose (IU)','5.000IU',['Use 5000 IU','Use 5 IU']],['Dose (IU)','5,000 iu',['Use 5000 IU','Use 5 IU']],['Dose (mg)','1,125 mg',['Use 1125 mg','Use 1.125 mg (decimal)']]]){
    const h=one({label});paste(h.input,text);assert.equal(h.save(),null);assert.deepEqual(h.buttons(),buttons,text);assert.equal(h.input.value,text,'kept as pasted');
    h.pick(0);assert.equal(h.input.value,String(twoReadings(text.slice(0,5)).grouped));assert.equal(h.saves.length,0);h.save();assert.equal(h.saves.length,1);
  }
  // A clear number with the matching unit is simply that number.
  for(const [name,label,text,saved] of [['dose','Dose (mg)','2,5 mg','2,5'],['dose','Dose (IU)','250 IU','250'],['dose','Dose (IU)','1.000.000 IU','1.000.000'],['total_ml','Total fluid (mL)','1.5 ml','1.5'],['weight','Weight (kg)','84,9 kg','84,9'],['halfLife','Half-life (hours)','168 hours','168'],['dose','Dose (mg)','1e3 mg','1e3']]){
    const h=one({name,label});paste(h.input,text);h.input.blur();assert.equal(h.asked(),false,text);assert.deepEqual(h.save(),[[name,saved]]);assert.equal(h.input.value,text);
  }
  for(const [name,label,text,error] of [['dose','Dose (mg)','5,000 IU','Enter an amount in mg.'],['dose','Dose (IU)','250 mg','Enter an amount in IU.'],['dose','Dose (mg)','500 mcg','Enter an amount in mg.'],['dose','Dose (mg)','500 µg','Enter an amount in mg.'],['dose','Dose (mg)','5 mg/0.5 mL','Enter an amount in mg.'],['dose','Dose (mg)','2 mg 3 mg','Enter an amount in mg.'],['total_ml','Total fluid (mL)','3 mg','Enter an amount in mL.'],['weight','Weight (kg)','187 lb','Enter an amount in kg.'],['value','Resting heart rate (bpm)','58 ms','Enter an amount in bpm.']]){
    const h=one({name,label});paste(h.input,text);h.wait(PAUSE_MS);assert.equal(h.error(),error,text);assert.equal(h.save(),null);assert.equal(h.input.value,text,'the paste stays');assert.ok(h.document.activeElement===h.input);
    type(h.input,'60');assert.equal(h.error(),'');assert.deepEqual(h.save(),[[name,'60']]);
  }
  // A field without a unit takes the number alone.
  for(const [name,label] of [['tablets_per_pack','Tablets per pack'],['price','Price optional']]){const h=one({name,label});paste(h.input,'30 tablets');assert.equal(h.save(),null);assert.match(h.error(),/^Enter one number without thousands separators/);}
});
test('malformed input is refused with one plain line; clear grouping is accepted without a question',()=>{
  for(const text of ['1.23.4','1,2345.6','1.234.5,6','1,23,456','5 000','0.125.000','abc'])for(const [locale,example] of [['en-GB','1234.5'],['da-DK','1234,5']]){
    const h=one({locale});type(h.input,text);h.wait(PAUSE_MS*2);assert.equal(h.error(),'','not while it may still be typed');
    h.input.blur();assert.equal(h.error(),text==='abc'?`Enter one number without thousands separators, for example ${example}.`:h.error());
    assert.equal(h.error(),`Enter one number without thousands separators, for example ${example}.`,text);assert.equal(h.save(),null);assert.equal(h.input.value,text);assert.ok(h.document.activeElement===h.input);
  }
  for(const text of ['1.000.000','1,000,000','1.234,5','1,234.5','12.345.678,9','1,5','1,50','0,125','5000','1e3','05,000']){
    const h=one();type(h.input,text);h.wait(PAUSE_MS*2);h.input.blur();assert.equal(h.asked(),false,text);assert.equal(h.error(),'');assert.deepEqual(h.save(),[['dose',text]]);
  }
  // Whole-number and narrow fields give an example that can be one, or none.
  for(const [name,label,error] of [['tablets_per_pack','Tablets per pack','Enter one number without thousands separators, for example 1234.'],['weight','Weight (kg)','Enter one number without thousands separators.'],['price','Price optional','Enter one number without thousands separators, for example 1234.5.']]){const h=one({name,label});type(h.input,'1.2.3');h.input.blur();assert.equal(h.error(),error);}
});
test('whatever reads the form gets the number alone, and no number for an unanswered amount',()=>{
  const h=one({rest:'<label>Dose (IU)<input type="text" inputmode="decimal" name="step_dose" value="2"></label><label>Dose (IU)<input type="text" inputmode="decimal" name="step_dose"></label><input name="notes" value="5,000">'});
  const [dose,first,second]=amountInputs(h.form);paste(dose,'250 IU');type(second,'5,000');
  const data=new MiniFormData(h.form);assert.equal(data.get('dose'),'250');assert.deepEqual(data.getAll('step_dose'),['2','5,000 ?'],'one entry per row, in the rows\' order');assert.equal(data.get('notes'),'5,000','other fields are not touched');
  for(const text of ['5,000','1.125','12.345']){assert.ok(isOpenAmount(openAmount(text)));assert.ok(Number.isNaN(parseDecimal(openAmount(text))));assert.throws(()=>supplyPrice(openAmount(text),'DKK'),/price/);}
  assert.equal(isOpenAmount('5000'),false);assert.equal(amountText(second),'5,000 ?');assert.equal(amountText(dose),'250');
  second.focus();first.focus();h.form.querySelector('[data-amount-choice="0"]').click();assert.deepEqual(new MiniFormData(h.form).getAll('step_dose'),['2','5000']);
  // An element that is not one of the app's amount fields (or a stand-in for one) reads as it is.
  assert.equal(amountText({value:'5,000'}),'5,000');
});
test('every amount field keeps its own bounds: the table, the validators and the server agree',async t=>{
  const fits=(name,value,unit='',decimal=true)=>AMOUNT_FIELDS[name].fits(value,unit,decimal);
  // Where neither reading can fit there is a range line; where one always fits none is needed.
  for(const [name,spec] of Object.entries(AMOUNT_FIELDS))for(const unit of ['','kg','lb','bpm','ms'])for(let n=1000;n<=999999;n+=n<20000?1:997)
    if(!spec.fits(n,unit,false)&&!spec.fits(n/1000,unit,true))assert.match(spec.range(unit),/^(?:Invalid|Enter) .+\.$/,`${name} ${n}`);
  for(const [metric,unit] of [['resting_hr','bpm'],['hrv','ms']]){const {min,max}=WELLNESS_BOUNDS[metric];assert.ok(fits('value',min,unit)&&fits('value',max,unit)&&!fits('value',min-.001,unit)&&!fits('value',max+.001,unit));assert.ok(AMOUNT_FIELDS.value.range(unit).includes(`${min} to ${max} ${unit}`));}
  assert.equal(fits('value',58.5,'bpm'),false);assert.equal(fits('value',58.5,'ms'),true);
  const ok=fn=>{try{fn();return true;}catch{return false;}};
  for(const value of [99.999,100,250,250.001])assert.equal(fits('height_cm',value),ok(()=>validateProfile({height_cm:value,goal_weight_kg:null})),`height ${value}`);
  for(const value of [19.999,20,400,400.001])assert.equal(fits('goal_weight',value,'kg'),ok(()=>validateProfile({height_cm:null,goal_weight_kg:value})),`goal ${value}`);
  for(const value of [.009,.01,876000,876001])assert.equal(fits('halfLife',value),ok(()=>validatePK({halfLife:value,tmax:.001,F:1})),`half-life ${value}`);
  for(const value of [0,.001,1,1.001])assert.equal(fits('F',value),ok(()=>validatePK({halfLife:100,tmax:1,F:value})),`F ${value}`);
  for(const value of [.0000001,.000001,876000,1263800,1300000])assert.equal(fits('tmax',value),ok(()=>validatePK({halfLife:876000,tmax:value,F:1})),`peak ${value}`);
  const plan={medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'09:00',timezone:'UTC',start_date:'2026-12-01',dates:[],weekdays:[]};
  for(const value of [0,.000001,1e6,1e6+1]){assert.equal(fits('dose',value),ok(()=>validatePlan({...plan,dose:value,steps:[]})));assert.equal(fits('step_dose',value),ok(()=>validatePlan({...plan,dose:1,steps:[{from_date:'2026-12-08',dose:value}]})));}
  const DB=database();t.after(()=>DB.close());const app=createApp({authenticate:async()=>({email:'bounds@example.test',verified:true}),now:()=>Date.parse('2026-12-01T12:00:00Z')});
  const status=async(path,body)=>(await app.fetch(new Request('https://peakfade.test/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),{DB})).status;
  const iu=await (await app.fetch(new Request('https://peakfade.test/api/medications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'IU medicine',route:'Injection',dose_unit:'IU',halfLife:null,tmax:null,F:null})}),{DB})).json();
  const vial={type:'Vial',name:'',medication_id:'ozempic',total_mg:5,total_ml:1,active:1,first_used_override:null},pack={type:'Pack',name:'',medication_id:'rybelsus-3-7-14',tablets_per_pack:1,mg_per_tablet:1,active:1,first_used_override:null},iuVial={type:'Vial',name:'',medication_id:iu.id,total_iu:5000,total_ml:1,active:1,first_used_override:null};
  const cases=[['total_mg',vial,[0,1e-6,1e5,100000.5]],['total_ml',vial,[0,.001,1000,1000.5]],['total_iu',iuVial,[0,5000,1e5,100001]],['tablets_per_pack',pack,[0,1,1.5,1e5,100001]],['mg_per_tablet',pack,[0,.5,1e5,100001]],['pieces',{type:'Other',name:'Needles',first_used_override:null,active:1},[0,1.5,1e5,100001]],['how_many',vial,[0,1,1.5,50,51]]];
  for(const [name,body,values] of cases)for(const value of values)assert.equal(await status('vials',{...body,[name]:value})===201,fits(name,value),`${name} ${value}`);
  for(const value of [19.9,20,400,400.5])assert.equal(await status('weights',{date:'2026-11-30',occurred_at:null,kg:value,notes:'',source:'manual'})===201,fits('weight',value,'kg'),`weight ${value}`);
  for(const value of [0,1e6,1e6+1])assert.equal(await status('jabs',{medication_id:'ozempic',occurred_at:'2026-11-30T08:00:00.000Z',timezone:'UTC',dose:value,site_id:null,notes:''})===201,fits('dose',value),`dose ${value}`);
});

test('amount.css: 44 px targets, equal buttons, no new colours, and beside another field the question takes the row under it',()=>{
  const css=read('../public/amount.css'),index=read('../public/index.html');
  assert.match(css,/\.amount-choices button\{flex:1 1 110px;[^}]*min-height:44px/);assert.match(css,/\.amount-choices\.stacked\{flex-direction:column\}/);
  assert.doesNotMatch(css,/#[0-9a-f]{3,8}\b|rgb\(|url\(|@import|!important/i);assert.match(css,/border-inline-start:2px solid var\(--accent\)/);
  assert.match(css,/:is\(\.form-grid,\.dose-row\)>:is\(\.amount-question,\[data-amount-error\]\)\{grid-column:1\/-1\}/);assert.match(css,/grid-auto-flow:row dense/);
  assert.ok(index.indexOf('href="/amount.css"')>index.indexOf('href="/styles.css"'));
  // The question's markup has no inline style (CSP style-src 'self') and no em dash; both files are in the cached shell.
  const source=read('../public/lib/amount-field.js');assert.doesNotMatch(source,/style=/);assert.ok(!source.includes(String.fromCharCode(0x2014)));
  for(const path of ['/amount.css','/lib/amount-field.js'])assert.ok(SHELL_PATHS.includes(path),path);
});
test('review pages: the dose form with the question and after the choice at 390 px, light and dark, and the other answers',()=>{
  assert.equal(AMOUNT_PAGES.length,8);
  const pages=Object.fromEntries(AMOUNT_PAGES.map(name=>[name,plain(read(`../../previews/amounts/${name}.html`))]));
  for(const [name,html] of Object.entries(pages)){
    assert.ok(html.includes('--preview-width:390px')&&html.includes(`data-theme="${name.endsWith('dark')?'dark':'light'}"`),name);
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<form\b|<script\b|\d(?:[dsl]?vh|vmin|vmax)\b/,name);assert.ok(!html.includes(String.fromCharCode(0x2014)),name);
  }
  const [ask,askDark,done,doneDark,comma,unit,weight,plan]=Object.values(pages);
  for(const html of [ask,askDark]){
    // The same markup the app shows for the same typed text, directly after the field's label.
    const h=one();type(h.input,'5,000');h.input.blur();const shown=plain(h.question().outerHTML);
    assert.ok(html.includes(`value="5,000" aria-describedby="amount-1"></label><p class="visually-hidden" role="status" data-amount-status></p>${shown}`));
    assert.match(html,/data-vial-units[^>]* hidden><\/p>/,'the vial line waits');assert.ok(html.includes('type="submit">Log dose</button>'));
  }
  for(const html of [done,doneDark]){assert.ok(html.includes('name="dose" required autocomplete="off" value="5000">'));assert.doesNotMatch(html.slice(html.indexOf('<dialog')),/amount-question/);assert.match(html,/= 100 units \(1 mL\)/);}
  assert.match(comma,/value="1,125"[\s\S]*Use 1125 mg[\s\S]*Use 1,125 mg \(decimal\)/);assert.match(unit,/value="5,000 IU" aria-describedby="amount-1" aria-invalid="true"[\s\S]*Enter an amount in mg\./);
  assert.match(weight,/Did you mean 85\.5 kg\?[\s\S]*Use 85\.5 kg/);assert.match(plan,/name="step_dose"[^>]*value="1\.500"[\s\S]*Use 1500 IU[\s\S]*Use 1\.5 IU \(decimal\)/);
});
