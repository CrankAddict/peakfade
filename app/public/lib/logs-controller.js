import { mg, keepAmountUnits } from './chart.js';
import { renderLogForm, renderEntryZoneForm, strengthLine, penLine, supplyFields, supplyPriceFields, renderSupplyLinkDialog, supplyLinkTotal, linkableJabs, effectPicker, renderOwnEffectRow } from './logs-ui.js';
import { doseComponents } from './composition.js';
import { toggleList } from './list-disclosure.js';
export { toggleList, focusListToggle } from './list-disclosure.js';
import { entryInstant, entrySettings, bindTimeFields } from './entry-time.js';
import { kgToUnit, unitToKg, medicationOf, cmToFeetInches, feetInchesToCm, validateProfile, validateWeightStart } from './logs.js';
import { jabRoute, medicationUnit } from './catalog.js';
import { parseDecimal, supplyPrice } from './decimal.js';
import { amountDraft, restoreAmounts } from './amount-field.js';
import { wellnessClick } from './wellness.js';
import { activeCheckIn, CHECK_IN_ROWS, saveCheckIn } from './check-ins.js';
import { bindEffectManagement } from './jab-controller.js';
import { i18nOf, supplyLabel } from './i18n/labels.js';
import { english } from './i18n/translator.js';
import { errorText } from './session.js';
// i18n-4-2: the shared checks (logs.js) say their refusals in the same translator.
// i18n-4-2b: so do the server's refusals on these forms and dialogs, by their codes (session.js errorText); an unknown
// code, or none, shows the message as before.
export function profilePayload(fields,settings,i18n=english) {
  const unit=settings.weight_unit??'kg',old=cmToFeetInches(settings.height_cm,2),{t}=i18n;
  let height_cm=null;
  if(unit==='kg')height_cm=fields.height_cm.trim()===''?null:parseDecimal(fields.height_cm);
  else if(fields.height_feet.trim()!==''||fields.height_inches.trim()!=='') {
    if(fields.height_feet.trim()===''||fields.height_inches.trim()==='')throw new RangeError(t('logbook.error.feetInches'));
    const feet=Number(fields.height_feet),inches=parseDecimal(fields.height_inches,{max:11.999999999});
    height_cm=settings.height_cm!=null&&feet===old.feet&&inches===Number(old.inches.toFixed(2))?settings.height_cm:feetInchesToCm(feet,inches,i18n);
  }
  const value=fields.goal_weight.trim()===''?null:parseDecimal(fields.goal_weight);
  const goal_weight_kg=value==null?null:settings.goal_weight_kg!=null&&value===Number(kgToUnit(settings.goal_weight_kg,unit).toFixed(1))?settings.goal_weight_kg:unitToKg(value,unit);
  const profile=validateProfile({height_cm,goal_weight_kg},i18n);
  if(fields.weight_start_rule===undefined)return profile;
  const start={first_dose:null,first_weigh_in:'first_weigh_in',chosen_date:fields.weight_start_date};
  return {...profile,weight_change_start:validateWeightStart(start[fields.weight_start_rule],i18n)};
}
export const resources={weight:'weights',effect:'side-effects',vial:'vials',checkin:'check-ins'};
export const collections={weight:'weights',effect:'side_effects',vial:'vials',checkin:'check_ins'};
export function focusAddedRows(root,selector,previous) {
  const rows=root.querySelectorAll(selector),row=rows[previous]??rows[rows.length-1];
  if(row){row.tabIndex=-1;row.focus({preventScroll:false});}
}
export function zonePayload(kind,item,fields,data) {
  const settings=entrySettings(item,data.settings);
  if(kind==='jab')return {occurred_at:entryInstant(item.occurred_at,fields,settings,settings.timezone,i18nOf(data).t),timezone:fields.timezone,medication_id:medicationOf(item),...(medicationUnit(data,item)==='IU'?{dose_unit:'IU'}:{}),dose:item.dose,site_id:item.site_id,...(jabRoute(data,item)==='By mouth'?{}:{pain:item.pain}),notes:item.notes,vial_id:item.vial_id};
  return logPayload(kind,{...fields,weight:String(kgToUnit(item.kg??0,data.settings.weight_unit??'kg')),effect_id:item.effect_id,severity:String(item.severity),notes:item.notes},data,item);
}
export function openEntryZone(kind,id,{data,dialogRoot,api,load,message}) {
  const item=(kind==='weight'?[...(data.raw_weights??[]),...(data.weights??[])]:data[kind==='jab'?'jabs':collections[kind]]).find(row=>row.id===id);
  dialogRoot.innerHTML=renderEntryZoneForm(kind,data,item);
  const dialog=document.querySelector('#entry-zone-dialog'),form=dialog.querySelector('form');dialog.showModal();
  dialog.addEventListener('close',()=>{if(dialogRoot.contains(dialog))dialogRoot.innerHTML='';});
  dialog.querySelector('[data-action="close"]').onclick=()=>dialog.close();
  bindTimeFields(form,{settings:entrySettings(item,data.settings),original:item.date_only?null:item.occurred_at,say:i18nOf(data).t});
  form.querySelector('[data-zone-picker]').hidden=false;form.querySelector('[data-zone-toggle]').setAttribute('aria-expanded','true');form.querySelector('[name="timezone"]').focus();
  form.addEventListener('submit',async event=>{
    event.preventDefault();const button=form.querySelector('[type="submit"]');button.disabled=true;
    try{await api(`${kind==='jab'?'jabs':resources[kind]}/${id}`,'PUT',zonePayload(kind,item,Object.fromEntries(new FormData(form)),data));dialog.close();await load();message(i18nOf(data).t('logbook.message.zoneSaved'));}
    catch(error){form.querySelector('[role="alert"]').textContent=keepAmountUnits(errorText(error,i18nOf(data)));button.disabled=false;}
  });
}
export function vialBody(v) {
  if(v.type==='Other')return {type:v.type,name:v.name,pieces:v.pieces,first_used_override:v.first_used_override,active:v.active};
  // dose-pens-1: a CagriSema or Glemway supply is saved by its pens and strength per pen; the server works out its totals.
  if(v.pens!=null)return {type:v.type,name:v.name,medication_id:medicationOf(v),pens:v.pens,mg_per_pen:v.mg_per_pen,first_used_override:v.first_used_override,active:v.active};
  return {type:v.type,name:v.name,medication_id:medicationOf(v),...(v.type==='Pack'?{tablets_per_pack:v.tablets_per_pack,mg_per_tablet:v.mg_per_tablet}:{...(v.dose_unit==='IU'?{total_iu:v.total_iu}:{total_mg:v.total_mg}),total_ml:v.total_ml}),first_used_override:v.first_used_override,active:v.active};
}
export function logPayload(kind,f,data,item,initialAt=null) {
  if(kind==='checkin'){
    const settings=entrySettings(item,data.settings),timezone=f.timezone??settings.timezone;
    return {mode:'manual',date:f.date,timezone,occurred_at:item?.time_not_set&&!f.time.trim()?null:entryInstant(item?.occurred_at,{...f,timezone},settings,settings.timezone,i18nOf(data).t),...Object.fromEntries(CHECK_IN_ROWS.map(({key})=>[key,f[key]||null]))};
  }
  const count=kind==='vial'&&!item&&f.how_many!==undefined?{how_many:parseDecimal(f.how_many)}:{};
  if(kind==='vial'&&f.type==='Other')return {...count,type:f.type,name:f.name,pieces:parseDecimal(f.pieces),first_used_override:f.first_used_override||null,active:item?.active??1};
  if(kind==='vial'&&f.pens!==undefined)return {...count,...(f.price!==undefined||f.currency!==undefined?supplyPrice(f.price,f.currency,i18nOf(data)):{}),type:f.type,name:f.name,medication_id:f.medication_id,pens:parseDecimal(f.pens),mg_per_pen:parseDecimal(f.mg_per_pen,{min:.000001}),first_used_override:f.first_used_override||null,active:item?.active??1};
  if(kind==='vial')return {...count,...(f.price!==undefined||f.currency!==undefined?supplyPrice(f.price,f.currency,i18nOf(data)):{}),type:f.type,name:f.name,medication_id:f.medication_id,...(f.type==='Pack'?{tablets_per_pack:parseDecimal(f.tablets_per_pack),mg_per_tablet:parseDecimal(f.mg_per_tablet,{min:.000001})}:{[medicationUnit(data,f.medication_id)==='IU'?'total_iu':'total_mg']:parseDecimal(f.total_iu??f.total_mg,{min:.000001}),total_ml:parseDecimal(f.total_ml,{min:.000001})}),first_used_override:f.first_used_override||null,active:item?.active??1};
  const settings=entrySettings(item,data.settings),timezone=f.timezone??settings.timezone;
  const original=item?.date_only?null:item?.occurred_at;
  const occurred_at=kind==='weight'&&!f.time.trim()?null:entryInstant(original,{...f,timezone},settings,settings.timezone,i18nOf(data).t);
  if(kind==='weight') {
    const unit=data.settings.weight_unit??'kg',value=parseDecimal(f.weight);
    return {date:f.date,occurred_at,timezone,kg:item && value===kgToUnit(item.kg,unit)?item.kg:unitToKg(value,unit),notes:f.notes,source:'manual'};
  }
  return {occurred_at,timezone,effect_id:f.effect_id,severity:Number(f.severity),notes:f.notes};
}
export function saveEffectType(api,{id,name,active=1},{t}=english) {
  if(typeof name!=='string'||name.length>80||!name.trim())throw new Error(t('logbook.error.effectName'));
  return api(id?`effects/${encodeURIComponent(id)}`:'effects',id?'PUT':'POST',{name,active});
}
export function rememberEffectType(data,effect) {
  const list=data.effect_types??[];
  data.effect_types=list.some(t=>t.id===effect.id)?list.map(t=>t.id===effect.id?effect:t):[...list,effect];
}
export function bindEffectPicker(form,{data,api,onEffectSaved=()=>{}}) {
  let busy=false;
  const add=async()=>{
    if(busy)return;
    const picker=form.querySelector('.effect-picker'),input=picker.querySelector('[name="new_effect_name"]'),button=picker.querySelector('[data-effect-add-save]'),error=picker.querySelector('[data-effect-add-error]');
    busy=true;button.disabled=true;error.textContent='';
    try{
      const effect=await saveEffectType(api,{name:input.value},i18nOf(data));
      rememberEffectType(data,effect);
      // Only replace the picker. Severity, time fields and notes keep their nodes.
      picker.outerHTML=effectPicker(data,{effect_id:effect.id});
      onEffectSaved(effect);
      form.querySelector('.effect-picker input:checked')?.focus();
    }catch(e){error.textContent=errorText(e,i18nOf(data));}
    finally{busy=false;button.disabled=false;}
  };
  form.addEventListener('click',event=>{
    const button=event.target.closest('button');if(!button)return;
    if(button.hasAttribute('data-list-toggle')){event.preventDefault();toggleList(form,button,i18nOf(data));return;}
    if(button.hasAttribute('data-effect-add-toggle')){
      event.preventDefault();if(busy)return;
      const panel=form.querySelector('[data-effect-add]'),input=panel.querySelector('input');
      panel.hidden=!panel.hidden;input.disabled=panel.hidden;button.setAttribute('aria-expanded',String(!panel.hidden));
      if(!panel.hidden)input.focus();
    }
    if(button.hasAttribute('data-effect-add-save')){event.preventDefault();return add();}
  });
  form.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&event.target.name==='new_effect_name'){
      event.preventDefault();event.stopPropagation();if(!event.isComposing)return add();
    }
  });
  return ()=>busy;
}
export async function saveOwnEffect(form,{data,api,onEffectSaved=()=>{}}) {
  if(form.dataset.saving)return;
  const effect=data.effect_types.find(t=>t.id===form.dataset.id),buttons=[...form.querySelectorAll('button')],error=form.querySelector('[role="alert"]');
  form.dataset.saving='true';buttons.forEach(b=>b.disabled=true);error.textContent='';
  try{const saved=await saveEffectType(api,{id:effect.id,name:form.querySelector('[name="name"]').value,active:effect.active},i18nOf(data));rememberEffectType(data,saved);onEffectSaved(saved);}
  catch(e){error.textContent=errorText(e,i18nOf(data));}
  finally{delete form.dataset.saving;buttons.forEach(b=>b.disabled=false);}
}
export function openLog(kind,id,{data,dialogRoot,api,load,message,onEffectSaved,manageEffects},quick=false,showZone=false) {
  const item=(kind==='weight'?[...(data.raw_weights??[]),...(data.weights??[])]:data[collections[kind]])?.find(v=>v.id===id)??null;
  if(item?.daily_metric)id=null;
  const openedAt=Date.now();dialogRoot.innerHTML=renderLogForm(kind,data,{item,quick,now:openedAt});
  const checkInDraft={},i18n=i18nOf(data),{t}=i18n;
  const dialog=document.querySelector('#log-dialog'),form=dialog.querySelector('form');
  dialog.showModal();dialog.addEventListener('close',()=>{if(dialogRoot.contains(dialog))dialogRoot.innerHTML='';});
  dialog.querySelector('[data-action="close"]').onclick=()=>dialog.close();
  const deleteCheckIn=kind==='checkin'?form.querySelector('[data-checkin-delete]'):null;
  if(deleteCheckIn)deleteCheckIn.onclick=async()=>{
    if(checkInDraft.busy||checkInDraft.pending||!confirm(t('logbook.confirm.checkIn')))return;
    deleteCheckIn.disabled=true;
    try{await api(`check-ins/${encodeURIComponent(id)}`,'DELETE');dialog.close();await load();message(t('logbook.message.checkInDeleted'));}
    catch(error){form.querySelector('[role="alert"]').textContent=errorText(error,i18n);deleteCheckIn.disabled=false;}
  };
  if(kind!=='vial')bindTimeFields(form,{settings:entrySettings(item,data.settings),original:item?.date_only?null:item?.occurred_at,say:i18nOf(data).t});
  const addingEffect=kind==='effect'?bindEffectPicker(form,{data,api,onEffectSaved}):()=>false;
  if(kind==='effect'&&!data.view_context&&manageEffects)bindEffectManagement(dialog,{...manageEffects,i18n:i18nOf(data)});
  if(showZone){form.querySelector('[data-zone-picker]').hidden=false;form.querySelector('[data-zone-toggle]').setAttribute('aria-expanded','true');form.querySelector('[name="timezone"]').focus();}
  if(kind==='vial'){
    const medicine=form.querySelector('[name="medication_id"]');
    let unit=medicationUnit(data,medicine?.value??item),previousType=item?.type??'',amounts={},priceDraft=item;
    // dose-pens-1: the chosen medicine's components; CagriSema and Glemway ask for pens and a strength per pen.
    let parts=doseComponents(data,medicine?.value);
    const group=type=>type==='Other'?'other':type==='Pack'?'pack':'fluid';
    form.addEventListener('change',event=>{
      const medicineChanged=event.target.name==='medication_id';
      if(!medicineChanged&&event.target.name!=='type')return;
      const typeSelect=medicineChanged?form.querySelector('[name="type"]'):event.target;
      const nextUnit=medicineChanged?medicationUnit(data,event.target.value):unit,nextParts=medicineChanged?doseComponents(data,event.target.value):parts;
      const samePens=parts.join('+')===nextParts.join('+');
      if(medicineChanged&&unit===nextUnit&&samePens)return;
      // Drawn again as typed: the texts, and what is known about them, stay the person's own.
      const draft=Object.fromEntries(new FormData(form)),typed=amountDraft(form);
      for(const [name,{text}] of typed)draft[name]=text;
      draft.typed=typed;amounts[group(previousType)]=draft;
      if(draft.price!==undefined)priceDraft=draft;
      if(unit!==nextUnit){
        unit=nextUnit;amounts={};
        const pack=[...typeSelect.options].find(o=>o.value==='Pack');
        if(unit==='IU'){if(typeSelect.value==='Pack')typeSelect.value='';pack?.remove();}
        else if(!pack)typeSelect.add(new Option(supplyLabel('Pack',i18nOf(data)),'Pack'),[...typeSelect.options].find(o=>o.value==='Other'));
      }
      // CagriSema and Glemway offer Pen (or Other) and start on Pen; another medicine offers its types again.
      if(!samePens){
        parts=nextParts;amounts={};
        const pens=parts.length>1;
        for(const [code,before] of [['Vial','Pen'],['Pack','Other']]){
          const option=[...typeSelect.options].find(o=>o.value===code);
          if(pens){if(typeSelect.value===code)typeSelect.value='';option?.remove();}
          else if(!option&&!(code==='Pack'&&unit==='IU'))typeSelect.add(new Option(supplyLabel(code,i18nOf(data)),code),[...typeSelect.options].find(o=>o.value===before));
        }
        if(pens&&!typeSelect.value)typeSelect.value='Pen';
      }
      previousType=typeSelect.value;
      const host=form.querySelector('#supply-amounts');
      host.innerHTML=supplyFields(previousType,amounts[group(previousType)],unit,undefined,i18n,parts)+supplyPriceFields(data,previousType,priceDraft);
      for(const draft of [amounts[group(previousType)],priceDraft])restoreAmounts(host,draft?.typed);
      refreshStrength();
      const other=previousType==='Other';
      form.querySelector('#supply-medicine').hidden=other;
      form.querySelector('[name="medication_id"]').disabled=other;
      form.querySelector('[name="name"]').required=other;
      form.querySelector('#supply-name-label').textContent=t(other?'logbook.form.name':'logbook.form.nameOptional');
    });
    const refreshStrength=()=>{
      const fields=Object.fromEntries(new FormData(form));
      // dose-pens-1: a CagriSema or Glemway supply's line is its strength per pen, as on the pen.
      if(fields.mg_per_pen!==undefined){const pen=form.querySelector('#pen-readout');if(pen)pen.textContent=penLine(parseDecimal(fields.mg_per_pen),parts,i18n);return;}
      const readout=form.querySelector('#strength-readout');
      if(!readout)return;
      readout.textContent=strengthLine(parseDecimal(fields.total_iu??fields.total_mg),parseDecimal(fields.total_ml),unit,i18n);
    };
    form.addEventListener('input',refreshStrength);
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(addingEffect())return;const button=form.querySelector('[type="submit"]');button.disabled=true;
    try {
      const fields=Object.fromEntries(new FormData(form));
      if(quick&&!item&&!fields.time?.trim())throw new Error(t('logbook.error.time'));
      const payload=kind==='checkin'&&checkInDraft.pending?checkInDraft.pending.body:logPayload(kind,fields,data,item,quick?openedAt:null);
      const path=`${resources[kind]}${id?'/'+encodeURIComponent(id):''}`,method=id?'PUT':'POST';
      if(kind==='checkin')await saveCheckIn(checkInDraft,api,path,method,payload);else await api(path,method,payload);
      dialog.close();await load();message(t('logbook.message.saved'));
    }catch(error){form.querySelector(kind==='effect'?':scope > [role="alert"]':'[role="alert"]').textContent=keepAmountUnits(errorText(error,i18n))+(checkInDraft.pending?' '+t('logbook.error.draftKept'):'');button.disabled=false;if(checkInDraft.pending){for(const input of form.querySelectorAll('input, select'))input.disabled=true;button.textContent=t('logbook.error.retrySave');}}
  });
}
export async function logClick(button,context) {
  const d=button.dataset,{t}=i18nOf(context.data);
  if(wellnessClick(button,context))return true;
  if(d.effectRename||d.effectCancel||d.effectStatus){
    if(button.disabled)return true;
    const id=d.effectRename??d.effectCancel??d.effectStatus,effect=context.data.effect_types.find(t=>t.id===id&&!t.builtin),row=button.closest('[data-effect-type]');
    if(!effect||!row)return true;
    if(d.effectRename||d.effectCancel){
      const parent=row.parentElement;row.outerHTML=renderOwnEffectRow(effect,{data:context.data,renaming:!!d.effectRename});
      const next=[...parent.querySelectorAll('[data-effect-type]')].find(r=>r.dataset.effectType===id);
      next?.querySelector(d.effectRename?'input':'[data-effect-rename]')?.focus();
    }else{
      const buttons=[...row.querySelectorAll('button')],error=row.querySelector('[role="alert"]');buttons.forEach(b=>b.disabled=true);error.textContent='';
      try{const saved=await saveEffectType(context.api,{id,name:effect.name,active:effect.active?0:1},i18nOf(context.data));rememberEffectType(context.data,saved);context.onEffectSaved?.(saved);}
      catch(e){error.textContent=errorText(e,i18nOf(context.data));}
      finally{buttons.forEach(b=>b.disabled=false);}
    }
    return true;
  }
  if(d.checkin){
    if(button.disabled||context.canSubmit?.()===false)return true;
    const draft=context.quickCheckInDraft??(button.checkInDraft??={}),choice=d.checkin+':'+d.rating;
    if(draft.busy)return true;
    if(draft.pending&&draft.choice!==choice)throw new Error(t('logbook.error.retryPrevious'));
    draft.choice=choice;
    const current=activeCheckIn(context.data.check_ins??[],context.now?.()??Date.now(),context.data.settings.timezone);
    const value=current?.[d.checkin]===d.rating?null:d.rating;
    button.disabled=true;
    try{
      await saveCheckIn(draft,context.api,'check-ins','POST',{mode:'quick',[d.checkin]:value});
      await context.load();context.message(t('logbook.message.checkInSaved'));
    }catch(error){if(draft.pending)throw new Error(errorText(error,i18nOf(context.data))+' '+t('logbook.error.tapAgain'));throw error;
    }finally{button.disabled=false;}
    return true;
  }
  if(d.linkJabs){openSupplyLink(d.linkJabs,context);return true;}
  if(d.quickWeight){openLog('weight',null,context,true);return true;}
  if(d.metricDelete){if(confirm(t('logbook.confirm.value'))){await context.api(`daily-metrics/${encodeURIComponent(d.metricDelete)}`,'DELETE');await context.load();context.message(t('logbook.message.valueDeleted'));}return true;}
  if(d.logNew||d.logEdit){openLog(d.logNew??d.logEdit,d.id,context);return true;}
    if(d.logDelete){if(confirm(t('logbook.confirm.entry'))){await context.api(`${resources[d.logDelete]}/${encodeURIComponent(d.id)}`,'DELETE');await context.load();context.message(t('logbook.message.deleted'));}return true;}
  if(d.vialStatus){const vial=context.data.vials.find(v=>v.id===d.vialStatus);await context.api(`vials/${vial.id}`,'PUT',{...vialBody(vial),active:vial.active?0:1});await context.load();return true;}
  return false;
}
export function bindSupplyLinkDialog(dialog,{data,supply,api,onLinked,canSubmit=()=>true,now=Date.now()}) {
  const form=dialog.querySelector('form'),button=form.querySelector('[type="submit"]'),error=form.querySelector('[role="alert"]');
  const choices=[...form.querySelectorAll('[name="jab_ids"]')],eligible=new Set(linkableJabs(data,supply,{now}).map(j=>j.id));
  const selected=()=>choices.filter(c=>c.checked).map(c=>c.value);
  let busy=false;
  const valid=ids=>ids.length>0&&ids.length<=50&&ids.every(id=>eligible.has(id));
  const refresh=()=>{
    const ids=selected();button.disabled=busy||!canSubmit()||!valid(ids);
    for(const input of choices)input.disabled=busy||!canSubmit();
    form.querySelector('[data-link-total]').innerHTML=supplyLinkTotal(supply,data,ids,{now});
  };
  for(const close of dialog.querySelectorAll('[data-action="close"]'))close.onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  form.addEventListener('change',refresh);refresh();
  form.addEventListener('submit',async event=>{
    event.preventDefault();const ids=selected();
    if(busy||!canSubmit()||!valid(ids)){refresh();return;}
    busy=true;refresh();error.textContent='';
    try{const result=await api('link-jabs','POST',{vial_id:supply.id,jab_ids:ids});await onLinked(result);}
    catch(e){error.textContent=errorText(e,i18nOf(data));busy=false;refresh();}
  });
}
export function openSupplyLink(id,{data,dialogRoot,api,load,message,canSubmit}) {
  const supply=data.vials.find(v=>v.id===id),now=Date.now();
  dialogRoot.innerHTML=renderSupplyLinkDialog(data,supply,{now});
  const dialog=dialogRoot.querySelector('#supply-link-dialog');
  dialog.addEventListener('close',()=>{if(dialogRoot.contains(dialog))dialogRoot.innerHTML='';});
  bindSupplyLinkDialog(dialog,{data,supply,api,canSubmit,now,onLinked:async()=>{dialog.close();await load();message(i18nOf(data).t('logbook.message.linked'));}});
  dialog.showModal();
}
// The menu only manages disclosure/focus. Items bubble to the existing logClick
// dispatcher, so Overview and Logs share validation, preselection and saves.
export function bindOverviewLogMenu(root,{document=root.ownerDocument,canOpen=()=>true}={}) {
  const host=root.querySelector?.('.overview-log');if(!host)return ()=>{};
  const toggle=host.querySelector('#overview-log-toggle'),menu=host.querySelector('[role="menu"]'),items=[...menu.querySelectorAll('[role="menuitem"]')];
  const close=(returnFocus=false)=>{menu.hidden=true;toggle.setAttribute('aria-expanded','false');if(returnFocus)toggle.focus();};
  const open=(index=0)=>{if(!canOpen()||toggle.disabled)return;menu.hidden=false;toggle.setAttribute('aria-expanded','true');items[index].focus();};
  const click=event=>{
    if(event.target.closest('button')===toggle){if(menu.hidden)open();else close(true);}
    else if(event.target.closest('[role="menuitem"]'))close(true);
  };
  const key=event=>{
    if(event.key==='Escape'&&!menu.hidden){event.preventDefault();close(true);return;}
    if(event.key==='Tab'&&!menu.hidden){close(true);return;} // Native Tab continues outside the closed menu.
    if(!canOpen()){close();return;}
    if(event.target===toggle&&['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();open(event.key==='ArrowUp'?items.length-1:0);return;}
    const index=items.indexOf(event.target);if(menu.hidden||index<0)return;
    const next=event.key==='ArrowDown'?(index+1)%items.length:event.key==='ArrowUp'?(index+items.length-1)%items.length:event.key==='Home'?0:event.key==='End'?items.length-1:null;
    if(next!==null){event.preventDefault();items[next].focus();}
  };
  const outside=event=>{if(!host.contains(event.target))close();};
  host.addEventListener('click',click);host.addEventListener('keydown',key);
  document.addEventListener('click',outside);document.addEventListener('focusin',outside);
  return ()=>{host.removeEventListener('click',click);host.removeEventListener('keydown',key);document.removeEventListener('click',outside);document.removeEventListener('focusin',outside);};
}
// Exact typed confirmation is checked here and independently by the API.
export function bindDeleteDialog(dialog,{kind,api,onDeleted,canSubmit=()=>true,i18n=english}) {
  const form=dialog.querySelector('form'),input=form.querySelector('[name="confirmation"]'),button=form.querySelector('[type="submit"]'),error=form.querySelector('[role="alert"]');
  let busy=false;
  const refresh=()=>{button.disabled=busy||!canSubmit()||input.value!=='DELETE';};
  for(const close of dialog.querySelectorAll('[data-action="close"]'))close.onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  input.addEventListener('input',refresh);refresh();
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!canSubmit()||input.value!=='DELETE'){refresh();return;}
    busy=true;refresh();error.textContent='';
    try{await api(kind==='account'?'delete-account':'delete-entries','POST',{confirmation:input.value});onDeleted(kind);}
    catch(e){error.textContent=errorText(e,i18n);busy=false;refresh();}
  });
}
