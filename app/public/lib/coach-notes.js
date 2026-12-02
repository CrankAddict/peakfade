import { keepMg, escapeHTML as e } from './chart.js';
import { dateFormat } from './time.js';

export function itemNote(data,kind,id){
  return (data.coach_notes??[]).find(n=>kind==='plan'?n.plan_id===id&&!n.original_date:`${n.plan_id}:${n.original_date}`===id);
}
export function noteField(text=''){
  return `<label>Coach note <span class="muted">optional · one line, up to 200 characters</span><input name="coach_note" type="text" value="${e(text)}" autocomplete="off" aria-describedby="coach-note-help"></label><p id="coach-note-help" class="fine">Context for this plan item. Everyone with access to this person's data can see it. Leave empty to remove the note.</p>`;
}
export function renderCoachNote(data,kind,id,{controls=true,editable=true,add=true}={}){
  if(!id)return '';
  const note=itemNote(data,kind,id),planning=data.view_context?.role==='planning';
  const plan=data.plans?.find(p=>p.id===(kind==='plan'?id:id.split(':')[0]));
  const active=editable&&plan?.active&&!plan.valid_until_at;
  const subject=kind==='plan'?'plan note':'note on this dose';
  const button=(action,label)=>`<button type="button" class="text-action" data-note-action="${action}" data-note-kind="${kind}" data-note-id="${e(id)}" aria-label="${action==='remove'?'Remove':note?'Edit':'Add'} ${subject}">${label}</button>`;
  const date=note?dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:data.settings.timezone},data.settings.locale).format(new Date(note.occurred_at)):'';
  const actions=controls?[planning&&active&&(note||add)?button('edit',note?'Edit':`Add ${subject}`):'',note&&(!data.view_context||planning)?button('remove','Remove'):''].filter(Boolean).join(' '):'';
  if(note)return `<p class="notes fine">${kind==='plan'?'Plan note':'Note on this dose'} from ${e(note.attribution)}, ${e(date)}: ${e(keepMg(note.text))}${actions?' '+actions:''}</p>`;
  return actions?`<div class="button-row">${actions}</div>`:'';
}
export function renderDoseNotes(data,o,{showPlan=true,...options}={}){
  if(o.status==='done')return '';
  // A plan note belongs to its plan; the second note is specific to this slot.
  return (showPlan?renderCoachNote(data,'plan',o.plan_id,{...options,add:false}):'')+renderCoachNote(data,'occurrence',o.id,options);
}
export function savedDoseNotes(data,planId){
  const notes=(data.coach_notes??[]).filter(n=>n.plan_id===planId&&n.original_date);
  return notes.length?`<details><summary>Saved planned dose notes</summary>${notes.map(n=>`<p class="fine">Original planned date: ${e(n.original_date)}</p>${renderCoachNote(data,'occurrence',`${n.plan_id}:${n.original_date}`,{editable:false})}`).join('')}</details>`:'';
}
export function noteDialog(data,kind,id,{staticOpen=false,action='note'}={}){
  const note=itemNote(data,kind,id),title=action==='skip'?'Skip planned dose':note?'Edit coach note':'Add coach note';
  return `<form data-coach-form="note" data-note-kind="${e(kind)}" data-id="${e(id)}" data-note-operation="${e(action)}"><div class="dialog-heading"><h2>${title}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>${noteField(note?.text??'')}<p role="alert"></p><button type="submit" class="primary">${action==='skip'?'Skip dose':'Save note'}</button></form>`;
}
