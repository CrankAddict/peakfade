import { unitColumn } from './dose-units.js';
import { HttpError } from './auth.js';
import { feedBatch,feedStatements } from './api-feed.js';
import { validatePlan, validDate, localDate, wallInstant, occurrence, occurrences, withLinkedHistory, carryOverrides, movedPastEnd } from '../public/lib/planner.js';
import { validatePhaseText, PHASES } from '../public/lib/phases.js';
import { supplyUseStatements, saveWithSupplyUses } from './supply-uses.js';
import { occurrenceLink } from './occurrence-link.js';
import { planModel } from './read-models.js';
import { check, rowCheck } from './change-history.js';
import { prepareNote } from './coach-notes.js';
import { FUTURE_LOG_ERROR, logLimit, tooFarAhead, firstMinute } from '../public/lib/jab-flow.js';
import { COMBINATION_ENABLED, released } from './combination.js';
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const rows = async (db, sql, ...args) => (await stmt(db, sql, ...args).all()).results;
const first = (db, sql, ...args) => stmt(db, sql, ...args).first();
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
const fail = (status, message, code) => { throw new HttpError(status, message, code); };
const fields = (b, keys) => { if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !keys.includes(k))) fail(400, 'Unknown or invalid fields.', 'unknown_fields'); };
export async function plannerState(db, uid) {
  const [plans, weekdays, dates, steps, occurrence_overrides, phase_text_overrides, details, legacy_jab_links, kept_doses] = await Promise.all([
    rows(db, `SELECT *${unitColumn('plans')} FROM plans WHERE user_id=? ORDER BY start_date,id`, uid),
    rows(db, 'SELECT * FROM plan_weekdays WHERE user_id=? ORDER BY weekday', uid),
    rows(db, 'SELECT * FROM plan_dates WHERE user_id=? ORDER BY local_date', uid),
    rows(db, 'SELECT * FROM plan_steps WHERE user_id=? ORDER BY from_date', uid),
    rows(db, 'SELECT * FROM occurrence_overrides WHERE user_id=?', uid),
    rows(db, 'SELECT * FROM phase_text_overrides WHERE user_id=?', uid),
    rows(db, 'SELECT * FROM plan_jab_details WHERE user_id=?', uid),
    rows(db, 'SELECT logged_jab_id FROM planned_jabs WHERE user_id=? AND logged_jab_id IS NOT NULL', uid),
    rows(db, 'SELECT jab_id,jab_at,plan_id,original_date FROM kept_doses WHERE user_id=?', uid),
  ]);
  return {...planModel(plans,weekdays,dates,steps,occurrence_overrides,phase_text_overrides,details),legacy_jab_links,kept_doses};
}
export async function planMedication(db, uid, id, combinationEnabled = COMBINATION_ENABLED) {
  // An unreleased combination product is refused as an unknown medicine is (combination.js).
  const brand = released(id, combinationEnabled) ? await first(db, 'SELECT id,substance_id FROM brands WHERE id=?', id) : null;
  if (brand) return { brand_id: id, substance_id: brand.substance_id, custom_id: null };
  if (await first(db, 'SELECT id FROM custom_medications WHERE user_id=? AND id=?', uid, id)) return { brand_id: null, substance_id: null, custom_id: id };
  fail(400, 'Medicine not found.', 'medication_not_found');
}
export function planInserts(db, uid, id, p, med, replaces, from, guardParent=false) {
  return [stmt(db, 'INSERT INTO plans(user_id,id,substance_id,custom_id,brand_id,rule,interval_days,local_time,timezone,start_date,end_date,dose,max_count,fold,replaces_id,valid_from_at) '+(guardParent?'SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? FROM plans WHERE user_id=? AND id=? AND active=1 AND valid_until_at=?':'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'),
    uid,id,med.substance_id,med.custom_id,med.brand_id,p.rule,p.interval_days,p.local_time,p.timezone,p.start_date,p.end_date,p.dose,p.max_count,p.fold,replaces,from,...(guardParent?[uid,replaces,from]:[])),
    ...(p.jab_site_id||p.jab_notes?[stmt(db,'INSERT INTO plan_jab_details(user_id,plan_id,site_id,notes) VALUES(?,?,?,?)',uid,id,p.jab_site_id??null,p.jab_notes??'')]:[]),
    ...p.weekdays.map(w => stmt(db, 'INSERT INTO plan_weekdays VALUES(?,?,?,?)', uid,id,w,p.local_time)),
    ...p.dates.map(d => stmt(db, 'INSERT INTO plan_dates VALUES(?,?,?)', uid,id,d)),
    ...p.steps.map(s => stmt(db, 'INSERT INTO plan_steps VALUES(?,?,?,?)', uid,id,s.from_date,s.dose))];
}
export function replacementStart(old,date,now) {
  if(!old.active||old.valid_until_at)fail(409,'This plan revision has ended. Edit its current replacement.','revision_ended_replacement');
  if(date!=null&&(!validDate(date)||date<localDate(now,old.timezone)))fail(400,"Choose today or a later date in the plan's time zone.",'replacement_date');
  // 128f: the replacement starts at the date's first existing minute (its midnight, or the first minute after a
  // daylight saving gap at midnight), the same cutoff as the app's (planner-ui.js planCarry); it never refuses.
  const start=date?firstMinute(date,old.timezone):now;
  return new Date(Math.max(now,start,old.valid_from_at?Date.parse(old.valid_from_at):-Infinity)).toISOString();
}
// The shared checks (planner.js and others) say their English here and give their code with it.
function validated(fn) { try { return fn(); } catch (error) { fail(400, error.message, error.code); } }
// 391a item 2: deleting or ending a plan also ends an earlier revision (already
// ended by an edit) that still holds a dose moved to this cutoff or later, so the
// plan's future ends as a whole. Its rows and logged links stay for history.
export function endKeptMoves(db,uid,state,plan,cutoff) {
  const byId=new Map(state.plans.map(p=>[p.id,p])),seen=new Set([plan.id]),statements=[];
  for(let parent=byId.get(plan.replaces_id);parent&&!seen.has(parent.id);parent=byId.get(parent.replaces_id)){
    seen.add(parent.id);
    if(!parent.active||!parent.valid_until_at||Date.parse(parent.valid_until_at)>Date.parse(cutoff))continue;
    if(state.occurrence_overrides.some(o=>o.plan_id===parent.id&&movedPastEnd(parent,o.original_date,o)&&Date.parse(o.scheduled_at)>=Date.parse(cutoff)))
      statements.push(stmt(db,'UPDATE plans SET active=0 WHERE user_id=? AND id=? AND active=1 AND valid_until_at IS ?',uid,parent.id,parent.valid_until_at));
  }
  return statements;
}
// 390a: the old revision's overrides as read, asserted again inside the save batch.
export const overrideRows=(overrides,planId)=>JSON.stringify(overrides.filter(o=>o.plan_id===planId).sort((a,b)=>a.original_date<b.original_date?-1:a.original_date>b.original_date?1:0)
  .map(o=>[o.original_date,o.scheduled_at??null,o.status,o.logged_jab_id??null]));
export const overrideSnapshotSQL="(SELECT json_group_array(json_array(original_date,scheduled_at,status,logged_jab_id)) FROM (SELECT original_date,scheduled_at,status,logged_jab_id FROM occurrence_overrides WHERE user_id=? AND plan_id=? ORDER BY original_date))=?";
// One slot's override row as read (or its absence), asserted again inside the save batch.
const overrideAsRead=(db,uid,planId,date,existing)=>check(db,existing?'EXISTS(SELECT 1 FROM occurrence_overrides WHERE user_id=? AND plan_id=? AND original_date=? AND status IS ? AND scheduled_at IS ? AND logged_jab_id IS ?)':'NOT EXISTS(SELECT 1 FROM occurrence_overrides WHERE user_id=? AND plan_id=? AND original_date=?)',[uid,planId,date,...(existing?[existing.status,existing.scheduled_at,existing.logged_jab_id]:[])]);
// Value-light report for API and MCP callers: the occurrence and what it held, never its moved time.
export const removedOverride=o=>({occurrence_id:`${o.plan_id}:${o.original_date}`,original_date:o.original_date,kind:o.status==='skipped'?'skipped':'moved'});
export async function plannerApi({ request, db, uid, resource, id, body, now, jabValues, changes, combinationEnabled = COMBINATION_ENABLED }) {
  const save=(statements,event,guards=[])=>changes?changes.save(statements,event,guards):feedBatch(db,uid,[...guards,...statements],{kind:resource,id:event.id,at:now(),invalidate:['plans','occurrences','levels','waiting_doses']});
  const method = request.method, url = new URL(request.url);
  if (!['plans','occurrences','phase-texts'].includes(resource)) return null;
  if(resource==='occurrences'&&id&&method==='PUT'&&['link','unlink','keep'].includes(body?.action))return json(await occurrenceLink({db,uid,id,body,now}));
  const state = await plannerState(db, uid);
  if(['plans','occurrences'].includes(resource)&&id&&method==='PUT'&&body?.action==='note'){
    fields(body,['action','coach_note']);
    const match=resource==='occurrences'?/^([^:]{1,100}):(\d{4}-\d{2}-\d{2})$/.exec(id):null;
    const plan=(match&&changes?.coach?withLinkedHistory(state.plans,state.occurrence_overrides):state.plans).find(p=>p.id===(resource==='plans'?id:match?.[1]));
    if(!plan||resource==='occurrences'&&!validDate(match?.[2]))fail(404,'Plan item not found.','plan_item_not_found');
    const note=await prepareNote(db,uid,plan.id,match?.[2]??'',body.coach_note,changes?.coach);
    const o=match&&occurrence(plan,match[2],state.occurrence_overrides);
    if(note.text&&(!plan.active||plan.valid_until_at||match&&(!o||o.status==='done')))fail(409,'This plan item has ended.','plan_item_ended');
    if((note.before?.text??'')===note.text)fail(409,'The note has not changed.','note_unchanged');
    const guards=[rowCheck(db,'plans',uid,plan.id,plan,['active','valid_until_at']),
      ...(match&&note.text?[check(db,`NOT EXISTS(WITH RECURSIVE chain(id,replaces_id) AS (SELECT id,replaces_id FROM plans WHERE user_id=? AND id=? UNION SELECT p.id,p.replaces_id FROM plans p JOIN chain c ON p.id=c.replaces_id WHERE p.user_id=?) SELECT 1 FROM occurrence_overrides o JOIN chain c ON c.id=o.plan_id WHERE o.user_id=? AND o.original_date=? AND (o.status='done' OR o.logged_jab_id IS NOT NULL))`,[uid,plan.id,uid,uid,match[2]])]:[])];
    await save([],{kind:match?'occurrence':'plan',id,action:note.text?(note.before?'note_changed':'note_added'):'note_removed',before:{},after:{},note},guards);
    return json({saved:true});
  }
  if (resource === 'plans') {
    const old = state.plans.find(p => p.id === id);
    if (id && !old) fail(404, 'Plan not found.', 'plan_not_found');
    if (method === 'GET') return json(id ? old : state.plans);
    if (id && (method === 'DELETE'||method==='PUT'&&body?.action==='end')) {
      if(method==='PUT'){fields(body,['action','coach_note']);if(!old.active||old.valid_until_at)fail(409,'This plan revision has ended.','revision_ended');}
      const note=Object.hasOwn(body??{},'coach_note')?await prepareNote(db,uid,id,'',body.coach_note,changes?.coach):null;
      const cutoff = new Date(Math.min(now(), old.valid_until_at ? Date.parse(old.valid_until_at) : Infinity)).toISOString();
      await save([stmt(db, 'UPDATE plans SET active=0,valid_until_at=? WHERE user_id=? AND id=?', cutoff,uid,id),...endKeptMoves(db,uid,state,old,cutoff)],{kind:'plan',id,action:method==='DELETE'?'deleted':'ended',before:old,after:{...old,active:0,valid_until_at:cutoff},note},[rowCheck(db,'plans',uid,id,old,['active','valid_until_at'])]);
      return json(method==='DELETE'?{ deleted: true }:{ended:true});
    }
    if (method === 'POST' && !id || method === 'PUT' && id) {
      if (id) fields(body, ['plan','from_date','coach_note']);
      const {coach_note,...planBody}=body??{};
      const p = validated(() => validatePlan(id ? body.plan : planBody)), med = await planMedication(db, uid, p.medication_id, combinationEnabled);
      const key = crypto.randomUUID(); let from = null;
      const note=Object.hasOwn(body??{},'coach_note')?await prepareNote(db,uid,key,'',coach_note,changes?.coach):null;
      if (id) {
        from = replacementStart(old,body.from_date,now());
      }
      const route=await first(db,med.brand_id?'SELECT route FROM brands WHERE id=?':'SELECT route,dose_unit FROM custom_medications WHERE user_id=? AND id=?',...(med.brand_id?[med.brand_id]:[uid,med.custom_id]));
      if(p.dose_unit!==undefined && p.dose_unit!==(route.dose_unit??'mg'))fail(400,'Dose unit must match the medicine.','dose_unit_mismatch');
      const next={...p,dose_unit:route.dose_unit??'mg',id:key,...med,active:1,replaces_id:id??null,valid_from_at:from,valid_until_at:null,jab_site_id:route.route==='By mouth'?null:old?.jab_site_id,jab_notes:old?.jab_notes};
      // 390a: future moves and skips go to the new revision in this same batch (README: Plans and projection).
      const carry=id?carryOverrides(old,next,state.occurrence_overrides,Date.parse(from)):{carried:[],removed:[]};
      const guards=[check(db,med.brand_id?'EXISTS(SELECT 1 FROM brands WHERE id=? AND route=?)':'EXISTS(SELECT 1 FROM custom_medications WHERE user_id=? AND id=? AND route=? AND dose_unit IS ?)',med.brand_id?[med.brand_id,route.route]:[uid,med.custom_id,route.route,route.dose_unit]),
        ...(id?[rowCheck(db,'plans',uid,id,old,['active','valid_until_at']),check(db,overrideSnapshotSQL,[uid,id,overrideRows(state.occurrence_overrides,id)])]:[]),
        ...(next.jab_site_id?[check(db,'EXISTS(SELECT 1 FROM sites WHERE user_id=? AND id=?)',[uid,next.jab_site_id])]:[])];
      const copies=carry.carried.map(o=>stmt(db,"INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES(?,?,?,?,?,NULL)",uid,key,o.original_date,o.scheduled_at??null,o.status));
      try { await save([...(id ? [stmt(db, 'UPDATE plans SET valid_until_at=? WHERE user_id=? AND id=?', from,uid,id)] : []), ...planInserts(db,uid,key,next,med,id ?? null,from),...copies],{kind:'plan',id:key,action:id?'edited':'created',before:old,after:next,note:note?.text?note:null,...(id?{removed_overrides:carry.removed.map(removedOverride)}:{})},guards); }
      catch (error) { if (/UNIQUE/.test(error.message)) fail(409, 'Plan changed. Reload before editing.', 'plan_changed_editing'); throw error; }
      return json((await plannerState(db,uid)).plans.find(p => p.id === key), id ? 200 : 201);
    }
  }
  if (resource === 'occurrences') {
    if (method === 'GET' && !id) {
      const start = Date.parse(url.searchParams.get('from')), end = Date.parse(url.searchParams.get('to'));
      return json(validated(() => occurrences(state,start,end)));
    }
    const match = /^([^:]{1,100}):(\d{4}-\d{2}-\d{2})$/.exec(id ?? '');
    const plan = match && (changes?.coach?withLinkedHistory(state.plans,state.occurrence_overrides):state.plans).find(p => p.id === match[1]);
    if (!plan || !validDate(match[2])) fail(404, 'Occurrence not found.', 'occurrence_not_found');
    const o = occurrence(plan,match[2],state.occurrence_overrides);
    // due-match-1 (404a item 2): Log dose sends the planned time it showed for the
    // slot it marks. Unless that slot is still the same planned, unlinked slot,
    // the save fails with the reload message and nothing is written.
    const shown = method === 'POST' && Object.hasOwn(body ?? {}, 'scheduled_at');
    if (shown) {
      fields(body,['jab','scheduled_at']);
      if (typeof body.scheduled_at !== 'string') fail(400, 'Unknown or invalid fields.', 'unknown_fields');
      if (!o || o.status !== 'planned' || o.logged_jab_id != null || o.clock_gap || o.scheduled_at !== body.scheduled_at) fail(409, 'Plan changed. Reload before saving.', 'plan_changed_saving');
    }
    if (!o) fail(404, 'Occurrence not found.', 'occurrence_not_found');
    if (method === 'GET') return json({...o,site_id:plan.jab_site_id,notes:plan.jab_notes});
    if (o.status === 'done') fail(409, 'This occurrence is already linked. Edit its logged dose.', 'occurrence_linked_edit');
    const put = (scheduled, status, jab) => stmt(db,
      'INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) SELECT ?,?,?,?,?,? FROM plans WHERE user_id=? AND id=? AND valid_until_at IS ? ON CONFLICT(user_id,plan_id,original_date) DO UPDATE SET scheduled_at=excluded.scheduled_at,status=excluded.status,logged_jab_id=excluded.logged_jab_id',
      uid,plan.id,o.original_date,scheduled,status,jab,uid,plan.id,plan.valid_until_at);
    if (method === 'PUT') {
      fields(body,['action','date','time','fold','coach_note']);
      if (!['move','skip','reset'].includes(body.action)) fail(400, 'Choose move, skip or reset.', 'choose_occurrence_action');
      let at = null;
      if (body.action === 'move') {
        if (!validDate(body.date) || typeof body.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time) || !['earlier','later'].includes(body.fold ?? 'earlier')) fail(400, 'Use a valid local date and time.', 'invalid_local_time');
        at = wallInstant(body.date,body.time,plan.timezone,body.fold ?? 'earlier');
        if (at == null) fail(400, 'That local time does not exist.', 'local_time_missing');
        // 391a item 2: a slot this revision owns may also move to its end or later (movedPastEnd).
        const moved = {plan_id:plan.id, original_date:o.original_date, scheduled_at:new Date(at).toISOString(), status:'planned', logged_jab_id:null};
        if (plan.valid_from_at && at < Date.parse(plan.valid_from_at) || plan.valid_until_at && at >= Date.parse(plan.valid_until_at) && !movedPastEnd(plan, o.original_date, moved)) fail(400, 'Move within this plan revision.', 'move_within_revision');
      }
      const existing = state.occurrence_overrides.find(v => v.plan_id === plan.id && v.original_date === o.original_date);
      const note=Object.hasOwn(body,'coach_note')||body.action==='reset'?await prepareNote(db,uid,plan.id,o.original_date,body.coach_note??'',changes?.coach):null;
      try {
        const scheduled=body.action==='move'?new Date(at).toISOString():body.action==='skip'?existing?.scheduled_at??null:null,status=body.action==='skip'?'skipped':'planned';
        const guards=[rowCheck(db,'plans',uid,plan.id,plan,['active','valid_until_at']),
          overrideAsRead(db,uid,plan.id,o.original_date,existing),
          ...(changes?.coach?[check(db,`NOT EXISTS(WITH RECURSIVE chain(id,replaces_id) AS (SELECT id,replaces_id FROM plans WHERE user_id=? AND id=? UNION SELECT p.id,p.replaces_id FROM plans p JOIN chain c ON p.id=c.replaces_id WHERE p.user_id=?) SELECT 1 FROM occurrence_overrides o JOIN chain c ON c.id=o.plan_id WHERE o.user_id=? AND o.original_date=? AND (o.status='done' OR o.logged_jab_id IS NOT NULL))`,[uid,plan.id,uid,uid,o.original_date])]:[])];
        const [result]=await save([put(scheduled,status,null)],{kind:'occurrence',id:o.id,action:{move:'moved',skip:'skipped',reset:'reset'}[body.action],before:o,after:{...o,scheduled_at:scheduled??(o.original_at==null?null:new Date(o.original_at).toISOString()),status,moved:scheduled!=null},note:note&&(note.before||note.text)?note:null},guards);
        if(!result.meta.changes)fail(409,'Plan changed. Reload before editing.','plan_changed_editing');
      } catch(error) { if(/already linked/.test(error.message))fail(409,'This occurrence is already linked.','occurrence_linked');throw error; }
      return json({ saved: true });
    }
    if (method === 'POST') {
      fields(body,['jab','scheduled_at']);
      if (o.status === 'skipped' || o.clock_gap) fail(409, 'Reset or move this occurrence before logging it.', 'occurrence_reset_first');
      // 438a: logging a planned dose follows Log dose's rule (jab-flow.js): up to one hour after now.
      if (tooFarAhead(Date.parse(body.jab?.occurred_at), now())) fail(400, FUTURE_LOG_ERROR, 'future_log');
      const {values,guards} = await jabValues(db,uid,body.jab,()=>logLimit(now())), key = crypto.randomUUID();
      // due-match-1 (404a item 2): the revision and the slot's override row as read lead the batch.
      const held = shown ? [rowCheck(db,'plans',uid,plan.id,plan,['active','valid_until_at']),overrideAsRead(db,uid,plan.id,o.original_date,state.occurrence_overrides.find(v => v.plan_id === plan.id && v.original_date === o.original_date))] : [];
      try { const results=await saveWithSupplyUses(db,[...held,
        stmt(db, 'INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,custom_id,dose,site_id,pain,notes,vial_id,timezone) SELECT ?,?,?,?,?,?,?,?,?,?,?,? FROM plans WHERE user_id=? AND id=? AND valid_until_at IS ?',uid,key,...values,uid,plan.id,plan.valid_until_at),
        put(o.moved ? o.scheduled_at : null,'done',key),
        ...guards,...await supplyUseStatements(db,uid,key,body.jab.used_supply_ids),
        ...feedStatements(db,uid,{kind:'doses',id:key,at:now(),action:'upsert',invalidate:['levels','period','supplies','occurrences','waiting_doses']}),
      ]); if(!results[held.length].meta.changes)fail(409,'Plan changed. Reload before logging.','plan_changed_logging'); } catch (error) { if (shown && /malformed JSON|CHANGE_GUARD|already linked/.test(error.message)) fail(409,'Plan changed. Reload before saving.','plan_changed_saving'); if (/already linked/.test(error.message)) fail(409,'This occurrence is already linked.','occurrence_linked'); throw error; }
      return json({ logged_jab_id: key, occurrence_id: o.id },201);
    }
  }
  if (resource === 'phase-texts') {
    if (method === 'GET' && !id) return json(state.phase_text_overrides);
    const known = id && (released(id,combinationEnabled) && await first(db,'SELECT id FROM substances WHERE id=?',id) || await first(db,'SELECT id FROM custom_medications WHERE user_id=? AND id=?',uid,id));
    if (!known) fail(404,'Substance not found.','substance_not_found');
    if (method === 'GET') return json(state.phase_text_overrides.filter(o => o.substance_key === id));
    if (method === 'PUT') {
      validated(() => validatePhaseText(body));
      await feedBatch(db,uid,[stmt(db,'INSERT INTO phase_text_overrides VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,substance_key,phase) DO UPDATE SET now_text=excluded.now_text,watch_text=excluded.watch_text,tip_text=excluded.tip_text',uid,id,body.phase,body.now_text,body.watch_text,body.tip_text)],{kind:'phase-texts',id,at:now()});
      return json({ saved: true });
    }
    if (method === 'DELETE') {
      const phase = url.searchParams.get('phase'); if (!PHASES.includes(phase)) fail(400,'Choose a phase.','choose_phase');
      await feedBatch(db,uid,[stmt(db,'DELETE FROM phase_text_overrides WHERE user_id=? AND substance_key=? AND phase=?',uid,id,phase)],{kind:'phase-texts',id,at:now()});
      return json({ reset: true });
    }
  }
  fail(405,'Method not allowed.','method_not_allowed');
}
