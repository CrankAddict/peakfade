import { readFileSync } from 'node:fs';
import { shell, renderJabForm } from '../public/lib/render.js';
import { renderLogForm } from '../public/lib/logs-ui.js';
import { renderPlanEditor } from '../public/lib/planner-ui.js';
import { AMOUNT_FIELDS, renderAmountQuestion } from '../public/lib/amount-field.js';
import { decimalMark, twoReadings } from '../public/lib/decimal.js';
import { iuFixture } from './iu-previews.mjs';
import { FIXTURE_NOW as now } from './fixtures.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// Typed amounts (Daniel 60548, 60572, 60579) review pages: the dose form with the question under
// the amount and after a choice, and the other things a field can say. Made-up data; the question's
// markup is the app's own (renderAmountQuestion), placed where the app places it.
export const AMOUNT_PAGES=Object.freeze(['01-log-dose-question-390','02-log-dose-question-390-dark','03-log-dose-chosen-390','04-log-dose-chosen-390-dark','05-log-dose-decimal-comma-390','06-log-dose-other-unit-390-dark','07-log-weight-one-amount-390','08-plan-dated-dose-390']);
const ID='amount-1',STATUS='<p class="visually-hidden" role="status" data-amount-status></p>';
// The field with a typed text and what stands directly under it.
export function typed(html,name,text,below,{invalid=false,last=false}={}) {
  const at=html[last?'lastIndexOf':'indexOf'](` name="${name}"`),start=html.lastIndexOf('<input',at),end=html.indexOf('>',at),label=html.indexOf('</label>',end)+8;
  if(at<0||start<0||label<8)throw new Error(`No ${name} field`);
  const input=html.slice(start,end).replace(/\svalue="[^"]*"/,'')+` value="${text}" aria-describedby="${ID}"${invalid?' aria-invalid="true"':''}>`;
  return html.slice(0,start)+input+html.slice(end+1,label)+STATUS+below+html.slice(label);
}
export function question(name,text,unit,locale) {
  const {grouped,decimal}=twoReadings(text),options=[{value:grouped,decimal:false},{value:decimal,decimal:true}].filter(option=>AMOUNT_FIELDS[name].fits(option.value,unit,option.decimal));
  return renderAmountQuestion(ID,{unit,options},decimalMark(locale));
}
// The vial line is empty and hidden until the amount is known, as refreshVialUnits leaves it.
const waiting=html=>html.replace(/(<p class="fine" data-vial-units[^>]*aria-live="polite")(?: hidden)?>[^<]*<\/p>/,'$1 hidden></p>');
const overlay=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
const heading=title=>`<header class="page-heading"><h1>${title}</h1></header>`;
export function amountPages() {
  const doses=html=>overlay(shell(heading('Doses'),'jabs'),html);
  // Sample hCG in IU, from a vial of 5000 IU in 1 mL.
  const {data,jab}=iuFixture(),last=dose=>({...data,jabs:data.jabs.map(j=>j.id===jab.id?{...j,dose}:j)});
  const asked=waiting(typed(renderJabForm(data,{now,staticOpen:true}),'dose','5,000',question('dose','5,000','IU','en-GB')));
  const chosen=renderJabForm(last(5000),{now,staticOpen:true,locale:'en-GB'});
  const mg={...data,jabs:data.jabs.filter(j=>j.id!==jab.id)};
  const comma=waiting(typed(renderJabForm(mg,{now,staticOpen:true,locale:'da-DK'}),'dose','1,125',question('dose','1,125','mg','da-DK')));
  const unit=waiting(typed(renderJabForm(mg,{now,staticOpen:true}),'dose','5,000 IU',`<p class="form-error" id="${ID}" data-amount-error>Enter an amount in mg.</p>`,{invalid:true}));
  const weight=typed(renderLogForm('weight',data,{now,staticOpen:true}),'weight','85.500',question('weight','85.500','kg','en-GB'));
  const plan=typed(renderPlanEditor(data,{now,plan:{...data.plans.at(-1),steps:[{from_date:'2030-04-11',dose:500}]},locale:'en-GB'}),'step_dose','1.500',question('step_dose','1.500','IU','en-GB'),{last:true});
  return [
    [AMOUNT_PAGES[0],390,'light',doses(asked)],[AMOUNT_PAGES[1],390,'dark',doses(asked)],
    [AMOUNT_PAGES[2],390,'light',doses(chosen)],[AMOUNT_PAGES[3],390,'dark',doses(chosen)],
    [AMOUNT_PAGES[4],390,'light',doses(comma)],[AMOUNT_PAGES[5],390,'dark',doses(unit)],
    [AMOUNT_PAGES[6],390,'light',overlay(shell(heading('Wellness'),'wellness'),weight)],
    [AMOUNT_PAGES[7],390,'light',shell(plan,'plan')],
  ];
}
export function buildAmountPreviews(css,captureCss) {
  const own=readFileSync(new URL('../public/amount.css',import.meta.url),'utf8');
  writeReviewPages(new URL('../../previews/amounts/',import.meta.url),amountPages(),css+own,captureCss);
  for(const name of AMOUNT_PAGES)console.log(`Generated previews/amounts/${name}.html`);
}
