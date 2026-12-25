import { reviewerConfig, REVIEWER_ID as uid } from './reviewer.js';
import { stmt, accessGuard } from './api-access-db.js';
import { resetFeedStatements } from './api-feed.js';
import { apiAccountDeletion } from './api-access-lifecycle.js';
import { zoneChangeStatements } from './api-usage.js';
import { ACTIVE_EMAIL_RESERVATION } from './account-email-data.js';
import { DEFAULT_SITES } from '../public/lib/catalog.js';
import { defaultEffects } from '../public/lib/logs.js';
import { CONSENT_VERSIONS } from '../public/lib/consent.js';
import { localParts } from '../public/lib/time.js';
import { addDays } from '../public/lib/planner.js';
import { DAY_MS } from './activity.js';

const zone = 'Europe/Copenhagen';
// Owned content only, in child-before-parent order. Plan children, reminder
// schedule, per-plan preferences and supply starts cascade with their parents.
const contentTables = [
  'coach_notes','coach_change_events','coach_owner_preferences','support_messages',
  'reminder_deliveries','reminder_delivery_keys','reminder_events','reminder_email_days','reminder_preferences',
  'kept_doses','occurrence_overrides','planned_jabs','plans','jab_supply_uses','jabs','vials',
  'side_effects','effect_types','weights','feelings','daily_appetite','check_in_saves','check_ins',
  'phase_text_overrides','pk_overrides','custom_medications','sites','daily_metric_values',
  'metric_preferences','metric_sources','settings','account_consent',
];

function sampleRecords(db, day, at) {
  const own = (sql,...args) => stmt(db,sql,uid,...args);
  const stamp = daysAgo => new Date(at - daysAgo*DAY_MS).toISOString();
  const records = [
    own("INSERT INTO settings(user_id,timezone,setup_completed_at,level_average,height_cm,goal_weight_kg) VALUES(?,?,?,'on',180,80)",zone,stamp(0)),
    own('INSERT INTO account_consent(user_id,policy_version,terms_version,accepted_at) VALUES(?,?,?,?)',
      CONSENT_VERSIONS.policy_version,CONSENT_VERSIONS.terms_version,stamp(0)),
    own(`INSERT INTO sites(user_id,id,name,position) SELECT ?, 'site-'||(key+1),value,key FROM json_each(?)`,JSON.stringify(DEFAULT_SITES)),
    own(`INSERT INTO effect_types(user_id,id,name,builtin) SELECT ?,value->>'id',value->>'name',1 FROM json_each(?)`,JSON.stringify(defaultEffects())),
    own("INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,total_ml) VALUES(?,'sample-pen','Pen','Sample pen','ozempic',6.4,1.2)"),
    own(`INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,vial_id,timezone)
      SELECT ?,'sample-dose-'||key,value,'semaglutide','ozempic',0.8,'site-'||(key+1),'sample-pen',? FROM json_each(?)`,
      zone,JSON.stringify([24,17,10,3].map(stamp))),
    own(`INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose)
      VALUES(?,'sample-weekly','semaglutide','ozempic','interval',7,'17:00',?,?,0.8)`,zone,addDays(day,4)),
    own(`INSERT INTO weights(user_id,id,occurred_at,kg,timezone)
      SELECT ?,'sample-weight-'||key,value,round(86.4-key*0.3,1),? FROM json_each(?)`,zone,JSON.stringify([35,28,21,14,7,1].map(stamp))),
    own(`INSERT INTO check_ins(user_id,id,timezone,local_date,feeling,hunger,readiness,time_not_set,created_at,updated_at)
      SELECT ?,'sample-check-'||key,?,value,CASE key WHEN 1 THEN 'OK' ELSE 'Good' END,'some','ok',1,?,? FROM json_each(?)`,
      zone,stamp(0),stamp(0),JSON.stringify([7,3,1].map(n=>addDays(day,-n)))),
    own("INSERT INTO metric_sources(user_id,id,kind,label,created_at) VALUES(?,'manual','manual','Manual',?)",at),
  ];
  const days = JSON.stringify(Array.from({length:8},(_,i)=>addDays(day,i-7)));
  for (const [metric,unit,base,step] of [['sleep_hours','h',6.8,0.2],['resting_hr','bpm',61,1]]) {
    records.push(own(`INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,
      original_value,original_unit,source_label,source_kind,created_at,updated_at)
      SELECT ?,?||value,'manual',?,value,?,round(?+(key%3)*?,1),?,round(?+(key%3)*?,1),?,'Manual','manual',?,?
      FROM json_each(?)`,metric+'-',metric,zone,base,step,unit,base,step,unit,at,at,days));
  }
  return records;
}

export async function resetReviewer(env, at) {
  const config = reviewerConfig(env);
  if (!config) return 'off';
  const parts = localParts(at,zone);
  if (parts.hour !== '04') return 'outside_window';
  const day = `${parts.year}-${parts.month}-${parts.day}`, db = env.DB;
  const lastDay = () => stmt(db,'SELECT local_day FROM reviewer_reset WHERE singleton=1').first();
  if ((await lastDay())?.local_day >= day) return 'already_reset';
  const settings = await stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid).first();
  const usage = settings && settings.timezone !== zone ? await zoneChangeStatements(db,uid,settings.timezone,zone,at) : [];
  try {
    await db.batch([
      accessGuard(db,'NOT EXISTS(SELECT 1 FROM reviewer_reset WHERE local_day>=?)',day),
      accessGuard(db,`NOT EXISTS(SELECT 1 FROM users WHERE (email=? AND user_id<>?) OR (user_id=? AND email<>?))
        AND NOT EXISTS(SELECT 1 FROM account_backup_emails WHERE email=?)
        AND NOT EXISTS(SELECT 1 FROM account_email_undo r WHERE r.old_email=? AND ${ACTIVE_EMAIL_RESERVATION})`,
        config.email,uid,uid,config.email,config.email,config.email,at),
      // First creation also respects in-flight normal signup, confirmation
      // emails and invitations. An existing demo can keep its own challenges.
      accessGuard(db,`EXISTS(SELECT 1 FROM users WHERE user_id=? AND email=?) OR (
        NOT EXISTS(SELECT 1 FROM login_codes WHERE email=? AND expires_at>?)
        AND NOT EXISTS(SELECT 1 FROM account_email_codes WHERE email=? AND eligible=1 AND expires_at>?)
        AND NOT EXISTS(SELECT 1 FROM coach_invites WHERE invited_email=? AND state='pending' AND expires_at>?))`,
        uid,config.email,config.email,at,config.email,at,config.email,at),
      stmt(db,'INSERT INTO users(user_id,email) VALUES(?,?) ON CONFLICT(user_id) DO NOTHING',uid,config.email),
      accessGuard(db,'(SELECT timezone FROM settings WHERE user_id=?) IS ?',uid,settings?.timezone??null),
      ...usage,
      ...contentTables.map(table=>stmt(db,`DELETE FROM ${table} WHERE user_id=?`,uid)),
      ...sampleRecords(db,day,at),
      ...apiAccountDeletion(db,uid,false).map(op=>op.statement),
      ...resetFeedStatements(db,uid,at),
      stmt(db,`INSERT INTO reviewer_reset(singleton,local_day) VALUES(1,?)
        ON CONFLICT(singleton) DO UPDATE SET local_day=excluded.local_day`,day),
    ]);
  } catch (error) {
    // An overlapping or delayed tick that lost to a committed reset is done.
    if ((await lastDay())?.local_day >= day) return 'already_reset';
    throw error;
  }
  return 'reset';
}
