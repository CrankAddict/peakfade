import { historySource } from './audit-retention.js';
import { penTotalEvent } from './combination.js';
// Explicit asymmetric policies. These tables must never enter OWNED_TABLES.
export const COACH_TABLE_POLICIES=Object.freeze({
  coach_owner_preferences: {account:'owned',entries:'keep',export:'last_shared_name'},
  coach_invites: {account:'owner_or_recipient_or_acceptor',entries:'keep',export:'outgoing_projection'},
  coach_links: {account:'either_side',entries:'keep',export:'side_specific_projection'},
  coach_link_preferences: {account:'either_side_via_link',entries:'keep',export:'incoming_rename_only'},
  coach_invite_limits: {account:'inviter_or_recipient',entries:'keep',export:'exclude'},
  coach_subject_versions: {account:'owned',entries:'increment',export:'exclude'},
  coach_change_events: {account:'owned_delete_other_actor_scrub',entries:'delete_owned',export:'owned_projection'},
});

// Run before ordinary owned-table deletion in the SAME batch. Each deleted
// table has one explicit statement, before any cascade can hide its count.
export function coachDeletion(db,uid,email,account) {
  const op=(kind,table,sql,...args)=>({kind,table,statement:db.prepare(sql).bind(...args)});
  if(!account)return uid?[
    op('counts','coach_change_events','DELETE FROM coach_change_events WHERE user_id=?',uid),
    op('updated','coach_subject_versions',`INSERT INTO coach_subject_versions(user_id,revision) VALUES(?,1)
      ON CONFLICT(user_id) DO UPDATE SET revision=revision+1`,uid),
  ]:[];
  return [
    op('counts','coach_link_preferences',`DELETE FROM coach_link_preferences WHERE link_id IN
      (SELECT id FROM coach_links WHERE owner_id=? OR coach_id=?)`,uid,uid),
    op('counts','coach_links','DELETE FROM coach_links WHERE owner_id=? OR coach_id=?',uid,uid),
    op('counts','coach_invites','DELETE FROM coach_invites WHERE owner_id=? OR invited_email=? OR accepted_by=?',uid,email,uid),
    op('counts','coach_invite_limits','DELETE FROM coach_invite_limits WHERE inviter_id=? OR recipient_email=?',uid,email),
    op('counts','coach_owner_preferences','DELETE FROM coach_owner_preferences WHERE user_id=?',uid),
    op('counts','coach_subject_versions','DELETE FROM coach_subject_versions WHERE user_id=?',uid),
    op('counts','coach_change_events','DELETE FROM coach_change_events WHERE user_id=?',uid),
    op('scrubbed','coach_change_events',`UPDATE coach_change_events SET actor_id=NULL,
      actor_kind='deleted_coach',actor_email=NULL,actor_label=NULL,link_ref=NULL
      WHERE actor_id=? AND user_id<>?`,uid,uid),
  ];
}

// All reads join the ordinary export batch, so no side of a relationship is
// projected from a different snapshot. No raw relationship rows are exported.
export function coachExportStatements(db,uid,at=Date.now(),{notes=false}={}) {
  const history=historySource({subject:'?',args:[uid]},at,{notes});
  return [
    `SELECT id,invited_email AS coach_email,shared_name,private_label,can_plan,state,
      created_at,expires_at,closed_at FROM coach_invites WHERE owner_id=? ORDER BY created_at,id`,
    `SELECT l.id,u.email AS coach_email,l.shared_name,l.private_label,l.can_plan,l.actor_ref,l.created_at
      FROM coach_links l JOIN users u ON u.user_id=l.coach_id WHERE l.owner_id=? ORDER BY l.created_at,l.id`,
    `SELECT l.id,l.shared_name,p.coach_rename,l.picker_code,l.can_plan,l.created_at
      FROM coach_links l LEFT JOIN coach_link_preferences p ON p.link_id=l.id
      WHERE l.coach_id=? ORDER BY l.created_at,l.id`,
    'SELECT last_shared_name FROM coach_owner_preferences WHERE user_id=?',
  ].map(sql=>db.prepare(sql).bind(uid)).concat(db.prepare(`SELECT id,actor_kind,actor_email,actor_label,actor_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,purged FROM (${history.sql}) ORDER BY occurred_at,id`).bind(...history.args));
}
// dose-enable-1b: coaching.changes in every download (app, /v1 and MCP export) reads a pen supply's totals rounded
// (combination.js penTotalEvent); the stored audit and every other event are unchanged.
export function coachExport(results) {
  const [invites,links,follows,preferences,events]=results.map(r=>r.results);
  return {outgoing_invites:invites,active_coaches:links,following:follows,
    last_shared_name:preferences[0]?.last_shared_name??null,
    changes:events.map(penTotalEvent).map(event=>({...event,
      ...(event.actor_kind==='deleted_coach'?{actor_email:null,actor_label:null}:{}),
      attribution:event.actor_kind==='oauth'?`via ${(event.actor_label??'AI connection').slice(0,60)}`:event.actor_kind==='api_key'?`via ${(event.actor_label??'API key').slice(0,60)}`:event.actor_kind==='deleted_actor'?'Deleted account':event.actor_kind==='deleted_coach'?`Deleted coach ${event.actor_ref}`:
        event.actor_kind==='owner'?'Owner':`${event.actor_label?event.actor_label+' ':''}(${event.actor_email})`,
    }))};
}
