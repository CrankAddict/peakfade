import { decimalMark, decimalText, filledAmounts, openAmount, plainNumber, twoReadings } from './decimal.js';
import { amountWithUnit, escapeHTML as e } from './chart.js';
import { unitToKg } from './logs.js';
import { labelUnit, unitLabel } from './i18n/labels.js';

// Typed amounts (Daniel 60548, 60572, 60579): 5,000 and 5.000 can each mean five thousand or
// five, whatever the device's own mark is. A newly typed or pasted amount that can mean two
// things is asked about directly under its field, and nothing is saved until it is answered.
// One document-level check covers every form, so a form's own submit handler never sees an
// unanswered amount. Amounts the app fills in are never questioned while untouched.
export const QUESTION='Which amount did you mean?';
export const PAUSE_MS=600;
const ANNOUNCE_MS=100;
const within=(min,max)=>value=>value>=min&&value<=max;
const above0=max=>value=>value>0&&value<=max;
const whole=(min,max)=>value=>Number.isInteger(value)&&value>=min&&value<=max;
const weight=label=>({fits:(value,unit)=>{const kg=unitToKg(value,unit);return kg>=20&&kg<=400;},range:()=>`Invalid ${label} (20 to 400 kg).`});
const count=(min,max)=>({fits:whole(min,max),range:()=>`Enter a whole number from ${min} to ${max}.`});
// The field's own hard limits, as its validator and the server have them: {fits, range}.
// range: the field's error when neither reading fits. unit: for a field that always has the same
// one; any other field's is read from its label (labels.js labelUnit), never from the label's words.
export const AMOUNT_FIELDS=Object.freeze({
  dose:{fits:above0(1e6)},step_dose:{fits:above0(1e6)},
  total_mg:{fits:above0(1e5),unit:'mg'},total_iu:{fits:above0(1e5),unit:'IU'},total_ml:{fits:above0(1e3),unit:'mL'},
  mg_per_tablet:{fits:above0(1e5),unit:'mg'},tablets_per_pack:count(1,1e5),pieces:count(0,1e5),how_many:count(1,50),
  // At most 2 decimal places, so three digits after a mark can only be thousands.
  price:{fits:(value,unit,decimal)=>!decimal},
  halfLife:{fits:within(.01,876000),unit:'hours'},tmax:{fits:value=>value>=.000001&&value<876000/Math.LN2,unit:'hours'},F:{fits:above0(1),range:()=>'Enter a number above 0 and up to 1.'},
  weight:weight('weight'),current_weight:weight('weight'),goal_weight:weight('goal weight'),
  height_cm:{fits:within(100,250),unit:'cm',range:()=>'Invalid height (100 to 250 cm).'},height_inches:{fits:value=>value>=0&&value<12,unit:'in',range:()=>'Enter whole feet and inches from 0 to less than 12.'},
  // Resting heart rate (bpm) and HRV (ms) share one field name.
  value:{fits:(value,unit)=>(unit==='bpm'?whole(1,300):within(0,1000))(value),range:unit=>unit==='bpm'?'Enter a value from 1 to 300 bpm.':'Enter a value from 0 to 1000 ms.'},
});
export function amountSpec(input) {
  return Object.hasOwn(AMOUNT_FIELDS,input?.name??'')&&/^(?:decimal|numeric)$/.test(input.getAttribute?.('inputmode')??'')?AMOUNT_FIELDS[input.name]:null;
}
export const amountInputs=root=>[...root?.querySelectorAll?.('input')??[]].filter(amountSpec);
const labelOf=input=>input.closest?.('label');
export const amountUnit=input=>amountSpec(input)?.unit??labelUnit(labelOf(input));
// The unit as the label shows it, which may be another word than its code: "(hours)" in English.
const shownUnit=input=>/\((\p{L}+)/u.exec(labelOf(input)?.textContent??'')?.[1]??'';
const isUnit=(input,unit,typed)=>[unit,amountSpec(input)?.unit||labelOf(input)?.dataset?.unit?shownUnit(input):''].some(word=>word&&word.toLowerCase()===typed.toLowerCase());
// What the person did in a field: typed in it, and the answer they chose, which holds for this
// text, medicine and unit only. Any editing clears the answer.
const states=new WeakMap();
const answerKey=input=>[amountUnit(input),input.closest?.('form')?.querySelector?.('[name="medication_id"]')?.value??''].join('|');
// A text with two readings is known when the person chose one, or when the app filled it in (as
// the form opened, or with fillAmount) and nobody has typed in the field since.
function known(input) {
  const state=states.get(input);
  if(state?.answer?.text===input.value)return state.answer.key===answerKey(input);
  return filledAmounts.get(input)===input.value||!state&&input.value===input.defaultValue;
}
// {kind}: empty, known {text}, open {text,unit,options}, range {message}, unit {unit} or malformed.
export function readAmount(input) {
  const spec=amountSpec(input),raw=String(input.value??'').trim();
  if(!spec||!raw)return {kind:'empty'};
  const unit=amountUnit(input);let text=raw;
  if(!plainNumber(raw)){
    // One number and, at most, the field's own unit after it: never another unit or a label.
    const parts=/^([+-]?[\d.,]+(?:e[+-]?\d+)?)\s*(\p{L}[\s\S]*)$/iu.exec(raw);
    if(parts&&unit&&!isUnit(input,unit,parts[2]))return {kind:'unit',unit};
    if(!parts||!unit||!plainNumber(parts[1]))return {kind:'malformed'};
    text=parts[1];
  }
  const two=twoReadings(text);
  if(!two||known(input))return {kind:'known',text};
  const options=[{value:two.grouped,decimal:false},{value:two.decimal,decimal:true}].filter(option=>spec.fits(option.value,unit,option.decimal));
  return options.length?{kind:'open',text,unit,options}:{kind:'range',message:spec.range(unit)};
}
const blocks=reading=>['open','range','unit','malformed'].includes(reading.kind);
// The field's text as the app reads it: an amount that is not known yet can be read as no number.
export function amountText(input) {
  const reading=readAmount(input);
  return reading.kind==='known'?reading.text:['open','range'].includes(reading.kind)?openAmount(input.value):input.value;
}
// A part of a form the app draws again from its own draft keeps what was typed and chosen in it.
export const amountDraft=root=>new Map(amountInputs(root).map(input=>[input.name,{text:input.value,state:states.get(input)}]));
export function restoreAmounts(root,draft) {
  for(const input of amountInputs(root)){const state=draft?.get(input.name)?.state;if(state)states.set(input,state);}
}
const amountLabel=(value,unit,mark,i18n)=>unit?amountWithUnit(decimalText(value,mark),unitLabel(unit,i18n)):decimalText(value,mark);
export function amountMessage(input,reading,mark,i18n) {
  if(reading.kind==='unit')return `Enter an amount in ${unitLabel(reading.unit,i18n)}.`;
  if(reading.kind==='range')return reading.message;
  const example=[1234.5,1234].find(value=>amountSpec(input).fits(value,amountUnit(input),false));
  return `Enter one number without thousands separators${example?`, for example ${decimalText(example,mark)}`:''}.`;
}
export function renderAmountQuestion(id,{unit,options},mark,i18n) {
  // A button that also says "(decimal)" needs the wider layout.
  const two=options.length>1,marked=({value,decimal})=>two&&decimal&&!Number.isInteger(value),labels=options.map(option=>`Use ${amountLabel(option.value,unit,mark,i18n)}${marked(option)?' (decimal)':''}`);
  const prompt=two?QUESTION:`Did you mean ${amountLabel(options[0].value,unit,mark,i18n)}?`;
  return `<div class="amount-question" role="group" aria-labelledby="${id}"><p class="amount-prompt" id="${id}">${e(prompt)}</p><div class="amount-choices${options.some(marked)?' stacked':''}">${labels.map((label,i)=>`<button type="button" data-amount-choice="${i}">${e(label)}</button>`).join('')}</div></div>`;
}
// i18n: returns the viewer's translator when a question is shown; the page binds before it has data.
export function bindAmounts(document,{locale,i18n=()=>undefined,setTimer=(...args)=>setTimeout(...args),clearTimer=id=>clearTimeout(id)}={}) {
  const mark=decimalMark(locale),views=new Map(),statuses=new WeakMap();
  let number=0,pause=null,choosing=false;
  // One quiet live region per field, in place before it has something to say.
  function status(input) {
    const held=statuses.get(input);if(held?.node.isConnected)return held;
    (labelOf(input)??input).insertAdjacentHTML('afterend',`<p class="visually-hidden" role="status" data-amount-status></p>`);
    const made={node:(labelOf(input)??input).nextElementSibling,timer:null};statuses.set(input,made);return made;
  }
  function quiet(input) {
    const held=statuses.get(input);if(held){clearTimer(held.timer);held.node.textContent='';}
  }
  function announce(input,text) {
    const held=status(input);quiet(input);
    held.timer=setTimer(()=>{held.node.textContent=text;},ANNOUNCE_MS);
  }
  function describe(input,id,on) {
    const ids=(input.getAttribute('aria-describedby')??'').split(' ').filter(value=>value&&value!==id);
    if(on)ids.push(id);
    if(ids.length)input.setAttribute('aria-describedby',ids.join(' '));else input.removeAttribute('aria-describedby');
  }
  function hide(input) {
    quiet(input);
    const view=views.get(input);if(!view)return;
    views.delete(input);view.node.remove();describe(input,view.id,false);
    if(view.invalid)input.removeAttribute('aria-invalid');
  }
  // Shown once for the same text and choices: leaving the field or submitting again only finds it.
  function show(input,reading) {
    const shown=views.get(input),open=reading.kind==='open',body=id=>open?renderAmountQuestion(id,reading,mark,i18n()):`<p class="form-error" id="${id}" data-amount-error>${e(amountMessage(input,reading,mark,i18n()))}</p>`;
    const signature=input.value+'\n'+body('');if(shown?.signature===signature&&shown.node.isConnected)return shown;
    hide(input);
    const id=`amount-${++number}`,held=status(input);
    held.node.insertAdjacentHTML('afterend',body(id));
    const view={id,signature,invalid:!open,node:held.node.nextElementSibling};
    views.set(input,view);describe(input,id,true);if(!open)input.setAttribute('aria-invalid','true');
    announce(input,open?(view.node.querySelector('.amount-prompt')??view.node).textContent:amountMessage(input,reading,mark,i18n()));
    return view;
  }
  function check(input,kinds) {
    const reading=readAmount(input);
    if(kinds.includes(reading.kind))show(input,reading);else if(!blocks(reading))hide(input);
  }
  // After the form's own handlers: what they changed (the medicine, its unit, a filled or cleared
  // field) takes its question along, and an answer given for another medicine or unit is asked again.
  function settle(event) {
    for(const [input] of [...views]){
      if(!input.isConnected){views.delete(input);continue;}
      const reading=readAmount(input);if(blocks(reading))show(input,reading);else hide(input);
    }
    for(const input of amountInputs(event.target?.closest?.('form'))){
      const reading=input===document.activeElement||!states.has(input)||input.disabled?{kind:'empty'}:readAmount(input);
      if(reading.kind==='open')show(input,reading);
    }
  }
  document.addEventListener('input',event=>{
    const input=event.target;if(choosing||!amountSpec(input))return;
    states.set(input,{});filledAmounts.delete(input);hide(input);clearTimer(pause);
    const reading=readAmount(input);
    if(reading.kind==='open')status(input);
    if(['open','range','unit'].includes(reading.kind))pause=setTimer(()=>{if(input.isConnected)check(input,['open','range','unit']);},PAUSE_MS);
  },true);
  document.addEventListener('focusout',event=>{if(amountSpec(event.target)&&!event.target.disabled)check(event.target,['open','range','unit','malformed']);},true);
  document.addEventListener('submit',event=>{
    if(event.submitter?.formNoValidate)return;
    let first=null;
    for(const input of amountInputs(event.target)){
      const reading=input.disabled?{kind:'empty'}:readAmount(input);
      if(!blocks(reading)){hide(input);continue;}
      const view=show(input,reading);first??=reading.kind==='open'?view.node.querySelector('button'):input;
    }
    if(!first)return;
    event.preventDefault();event.stopImmediatePropagation();first.focus();
  },true);
  // Whatever reads the form's data gets the number alone, and no number for an unanswered amount.
  document.addEventListener('formdata',event=>{
    const texts=new Map();
    for(const input of amountInputs(event.target))if(!input.disabled)texts.set(input.name,[...texts.get(input.name)??[],amountText(input)]);
    for(const [name,values] of texts){event.formData.delete(name);for(const value of values)event.formData.append(name,value);}
  },true);
  document.addEventListener('click',event=>{
    const button=event.target?.closest?.('[data-amount-choice]');if(!button)return;
    event.preventDefault();event.stopPropagation();
    const input=[...views].find(([,view])=>view.node.contains(button))?.[0],reading=input&&readAmount(input);
    if(reading?.kind!=='open'){settle(event);return;}
    const option=reading.options[Number(button.dataset.amountChoice)],text=decimalText(option.value,mark);
    hide(input);input.value=text;
    states.set(input,{answer:{text,key:answerKey(input)}});
    choosing=true;try{input.dispatchEvent(new Event('input',{bubbles:true}));}finally{choosing=false;}
    input.focus();announce(input,`Using ${amountLabel(option.value,reading.unit,mark,i18n())}.`);
  },true);
  document.addEventListener('input',settle);document.addEventListener('change',settle);
}
