import { HttpError } from './auth.js';
import { REVIEWER_ID, refuseDemo } from './reviewer.js';
import { CONSENT_TABLES } from './consent.js';
import { resetFeedStatements } from './api-feed.js';
import { OWNED_TABLES, APP_NOTE_TABLES } from './export.js';
import { LOGIN_USER_TABLES, LOGIN_EMAIL_TABLES } from './own-login.js';
import { coachDeletion, COACH_TABLE_POLICIES } from './coach-lifecycle.js';
import { REMINDER_TABLES } from './reminders.js';
import { ACCOUNT_EMAIL_TABLES } from './account-email-data.js';
import { RETENTION_TABLES } from './activity.js';
import { apiAccountDeletion, API_TABLE_POLICIES } from './api-access-lifecycle.js';
import { garminDeletion, garminPresence, GARMIN_PRESENCE_SQL } from './garmin/data.js';
import { intervalsDeletion, INTERVALS_PRESENCE_SQL } from './intervals/data.js';

// One read for both providers' rows, so deletion keeps its D1 cost. Before 0031
// the Garmin read runs alone, as before; before 0030 neither table set exists.
async function providerPresence(db,uid){
  try{
    const row=await db.prepare(`SELECT (${GARMIN_PRESENCE_SQL}) AS garmin,(${INTERVALS_PRESENCE_SQL}) AS intervals`).bind(...Array(9).fill(uid)).first();
    return {garmin:!!row?.garmin,intervals:!!row?.intervals};
  }catch(error){
    const message=String(error?.message??error);
    if(/no such table: intervals_/.test(message))return {garmin:await garminPresence(db,uid),intervals:false};
    if(/no such table/.test(message))return {garmin:false,intervals:false};
    throw error;
  }
}

// Child rows first, so counts are explicit and no cascade hides a table's count.
// Delete all plan revisions in one statement: their self-reference is NO ACTION.
export const DELETE_ORDER=Object.freeze([
  ...CONSENT_TABLES,
  ...APP_NOTE_TABLES,
  'daily_metric_values','metric_preferences','metric_sources',
  ...RETENTION_TABLES,
  ...LOGIN_USER_TABLES,
  ...ACCOUNT_EMAIL_TABLES,
  ...REMINDER_TABLES,
  'support_messages',
  'kept_doses','occurrence_overrides','planned_jabs','plan_jab_details','plan_weekdays',
  'plan_steps','plan_dates','plans','jab_supply_uses','jabs','vials','side_effects','effect_types',
  'weights','feelings','daily_appetite','check_in_saves','check_ins','phase_text_overrides','pk_overrides','custom_medications',
  'sites','settings','users',
]);
export const ENTRY_KEEP_TABLES=Object.freeze(['users','settings','pk_overrides','custom_medications','sites','phase_text_overrides','effect_types','support_messages','metric_sources','metric_preferences',...LOGIN_USER_TABLES,...CONSENT_TABLES]);
export const ACCOUNT_DELETE_TABLES=Object.freeze([...OWNED_TABLES,...LOGIN_USER_TABLES].toSorted((a,b)=>DELETE_ORDER.indexOf(a)-DELETE_ORDER.indexOf(b)));
export const ENTRY_DELETE_TABLES=Object.freeze(ACCOUNT_DELETE_TABLES.filter(table=>!ENTRY_KEEP_TABLES.includes(table)));

export async function deleteData({request,db,email,body,account,authenticatedUid=null,transactionGuard=null,garminReason='account_deletion',at=Date.now()}) {
  // Round 4 part 2b: the refusals keep their English and gain stable codes (the app says them from its catalog).
  if(request.method!=='POST')throw new HttpError(405,'Method not allowed.','method_not_allowed');
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>key!=='confirmation')||body.confirmation!=='DELETE')
    throw new HttpError(400,'Type DELETE to confirm.','type_delete');
  // Resolve only the authenticated email. Never provision or reseed an account
  // on a destructive request, including a retry after a lost success response.
  const user=await (authenticatedUid?db.prepare('SELECT user_id FROM users WHERE email=? AND user_id=?').bind(email,authenticatedUid):db.prepare('SELECT user_id FROM users WHERE email=?').bind(email)).first();
  const tables=account?ACCOUNT_DELETE_TABLES:ENTRY_DELETE_TABLES;
  if (account && user?.user_id === REVIEWER_ID) refuseDemo('The demo account cannot be deleted.','demo_delete');
  const counts=Object.fromEntries([...tables,...(account?LOGIN_EMAIL_TABLES:[]),
    ...(account?[...Object.keys(COACH_TABLE_POLICIES),...Object.keys(API_TABLE_POLICIES)]:['coach_change_events'])].map(table=>[table,0]));
  const result={deleted:account?'account':'entries',counts,scrubbed:{coach_change_events:0},updated:{coach_subject_versions:0}};
  if(!user){
    if(!account||authenticatedUid)return result;
  }
  if([...OWNED_TABLES,...LOGIN_USER_TABLES].some(table=>!DELETE_ORDER.includes(table)))throw new Error('Missing deletion policy.');
  const backup=user?await db.prepare('SELECT email FROM account_backup_emails WHERE user_id=?').bind(user.user_id).first():null;
  // Garmin rows first: account deletion copies the refresh token to the
  // deregistration outbox before the connection rows go (same transaction).
  const present=user?await providerPresence(db,user.user_id):{garmin:false,intervals:false};
  const garmin=present.garmin?garminDeletion(db,user.user_id,account,{reason:garminReason,at}):[];
  // Intervals.icu likewise: account deletion and Delete all entries copy the
  // access token to the revocation outbox, then end the connection.
  const intervals=present.intervals?intervalsDeletion(db,user.user_id,account,{reason:garminReason,at}):[];
  const operations=[...garmin,...intervals,...apiAccountDeletion(db,user?.user_id??null,account),...coachDeletion(db,user?.user_id??null,email,account),
    ...(backup?LOGIN_EMAIL_TABLES.map(table=>({kind:'counts',table,statement:db.prepare(`DELETE FROM ${table} WHERE email=?`).bind(backup.email)})):[]),
    ...tables.map(table=>({kind:'counts',table,statement:db.prepare(`DELETE FROM ${table} WHERE user_id=?`).bind(user?.user_id??null)})),
    ...(account?LOGIN_EMAIL_TABLES.map(table=>({kind:'counts',table,statement:db.prepare(`DELETE FROM ${table} WHERE email=?`).bind(email)})):[]),
  ];
  // The scheduler adds a freshness check to this same deletion transaction.
  // The public Delete account route still uses the identical ordered operations.
  const batch=await db.batch([...(transactionGuard?[transactionGuard]:[]),...operations.map(op=>op.statement),...(!account&&user?resetFeedStatements(db,user.user_id):[])]);
  const results=transactionGuard?batch.slice(1):batch;
  // Garmin counts appear only when Garmin rows existed, so other responses keep their exact shape.
  const garminCounts={},intervalsCounts={};
  operations.forEach((op,i)=>{if(op.kind==='garmin'){garminCounts[op.table]=results[i].meta.changes;return;}if(op.kind==='intervals'){intervalsCounts[op.table]=results[i].meta.changes;return;}result[op.kind][op.table]=(result[op.kind][op.table]??0)+results[i].meta.changes;});
  if(Object.values(garminCounts).some(Boolean))result.garmin=garminCounts;
  if(Object.values(intervalsCounts).some(Boolean))result.intervals=intervalsCounts;
  return result;
}
