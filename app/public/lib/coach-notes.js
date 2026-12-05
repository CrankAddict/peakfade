import { keepMg, escapeHTML as e } from './chart.js';
import { dateFormat } from './time.js';
import { i18nOf, actorName } from './i18n/labels.js';

export function itemNote(data,kind,id){
  return (data.coach_notes??[]).find(n=>kind==='plan'?n.plan_id===id&&!n.original_date:`${n.plan_id}:${n.original_date}`===id);
}
// i18n-3-5: the note field (in the plan editor and the move dialog) and the coach's note dialog.
export function noteField(text='',{th}=i18nOf()){
  return `<label>${th('overview.note.field')} <span class="muted">${th('overview.note.fieldHint')}</span><input name="coach_note" type="text" value="${e(text)}" autocomplete="off" aria-describedby="coach-note-help"></label><p id="coach-note-help" class="fine">${th('overview.note.fieldHelp')}</p>`;
}
// The note line and its buttons, on Overview's due card and Next and in plan rows (i18n-3-2).
const NOTE_KEYS={plan:{line:'overview.note.plan',remove:'overview.note.removePlan',edit:'overview.note.editPlan',add:'overview.note.addPlan'},
  occurrence:{line:'overview.note.dose',remove:'overview.note.removeDose',edit:'overview.note.editDose',add:'overview.note.addDose'}};
export function renderCoachNote(data,kind,id,{controls=true,editable=true,add=true}={}){
  if(!id)return '';
  const i18n=i18nOf(data),{th}=i18n,keys=NOTE_KEYS[kind==='plan'?'plan':'occurrence'];
  const note=itemNote(data,kind,id),planning=data.view_context?.role==='planning';
  const plan=data.plans?.find(p=>p.id===(kind==='plan'?id:id.split(':')[0]));
  const active=editable&&plan?.active&&!plan.valid_until_at;
  const button=(action,label)=>`<button type="button" class="text-action" data-note-action="${action}" data-note-kind="${kind}" data-note-id="${e(id)}" aria-label="${th(action==='remove'?keys.remove:note?keys.edit:keys.add)}">${label}</button>`;
  const date=note?dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:data.settings.timezone},data.settings.locale).format(new Date(note.occurred_at)):'';
  const actions=controls?[planning&&active&&(note||add)?button('edit',th(note?'common.edit':keys.add)):'',note&&(!data.view_context||planning)?button('remove',th('overview.note.remove')):''].filter(Boolean).join(' '):'';
  // i18n-4-2: who wrote the note, by the server's code (labels.js actorName).
  if(note)return `<p class="notes fine">${th(keys.line,{},{name:actorName(note,i18n),date,text:keepMg(note.text)})}${actions?' '+actions:''}</p>`;
  return actions?`<div class="button-row">${actions}</div>`:'';
}
export function renderDoseNotes(data,o,{showPlan=true,...options}={}){
  if(o.status==='done')return '';
  // A plan note belongs to its plan; the second note is specific to this slot.
  return (showPlan?renderCoachNote(data,'plan',o.plan_id,{...options,add:false}):'')+renderCoachNote(data,'occurrence',o.id,options);
}
// i18n-3-7: the Plan details' saved notes of planned doses. The original date, a calendar day, is written in the
// app's date format (76a).
export function savedDoseNotes(data,planId){
  const notes=(data.coach_notes??[]).filter(n=>n.plan_id===planId&&n.original_date),{th}=i18nOf(data);
  const day=value=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},data.settings.locale).format(new Date(value+'T12:00:00Z'));
  return notes.length?`<details><summary>${th('overview.note.saved')}</summary>${notes.map(n=>`<p class="fine">${th('overview.note.originalDate',{},{date:day(n.original_date)})}</p>${renderCoachNote(data,'occurrence',`${n.plan_id}:${n.original_date}`,{editable:false})}`).join('')}</details>`:'';
}
export function noteDialog(data,kind,id,{staticOpen=false,action='note'}={}){
  const i18n=i18nOf(data),{th}=i18n,note=itemNote(data,kind,id),title=action==='skip'?'overview.note.dialogSkip':note?'overview.note.dialogEdit':'overview.note.dialogAdd';
  return `<form data-coach-form="note" data-note-kind="${e(kind)}" data-id="${e(id)}" data-note-operation="${e(action)}"><div class="dialog-heading"><h2>${th(title)}</h2><button type="button" data-action="close" aria-label="${th('common.closeDialog')}">×</button></div>${noteField(note?.text??'',i18n)}<p role="alert"></p><button type="submit" class="primary">${th(action==='skip'?'overview.note.skip':'overview.note.save')}</button></form>`;
}
