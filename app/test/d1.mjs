import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { CONSENT_VERSIONS } from '../public/lib/consent.js';
// Real in-memory SQLite, not a SQL-string fake. Implements the D1 surface used
// by this app, including atomic batch/rollback and changes metadata.
export function database({otherSupplies=true,support=otherSupplies,appetite=support,checkIns=appetite,coaching=checkIns,reminders=coaching,accountEmail=reminders,retention=accountEmail,apiAccess=retention,apiWrites=apiAccess,apiImports=apiWrites,apiOAuth=apiImports,coachNotes=apiOAuth,consent=coachNotes,garmin=apiAccess,intervals=garmin,levelAverage=true,weightStart=apiWrites&&levelAverage,supplyPrices=weightStart,doseUnits=supplyPrices,openOAuth=apiOAuth,optionalSite=true,language=consent&&optionalSite,combination=true,combinationSupplies=combination,keptDoses=true,consented=true}={}) {
  const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('../migrations/0001_init.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0002_theme.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0003_remove_dose_strengths.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0004_planner_phases.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0005_phase_tip_lines.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0006_four_phase_tips.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0007_logs_vials.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0008_feelings_pain_jab_details.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0009_sources_phase_texts.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0010_profile.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0011_entry_timezones_setup.sql',import.meta.url),'utf8'));
  sqlite.exec('BEGIN');
  sqlite.exec(readFileSync(new URL('../migrations/0012_oral_usage.sql',import.meta.url),'utf8'));
  sqlite.exec('COMMIT');
  sqlite.exec(readFileSync(new URL('../migrations/0013_own_login.sql',import.meta.url),'utf8'));
  if(otherSupplies){
    sqlite.exec('BEGIN');
    sqlite.exec(readFileSync(new URL('../migrations/0014_supplies_other.sql',import.meta.url),'utf8'));
    sqlite.exec('COMMIT');
  }
  if(support)sqlite.exec(readFileSync(new URL('../migrations/0015_support_messages.sql',import.meta.url),'utf8'));
  if(appetite)sqlite.exec(readFileSync(new URL('../migrations/0016_daily_appetite.sql',import.meta.url),'utf8'));
  if(checkIns)sqlite.exec(readFileSync(new URL('../migrations/0017_check_ins.sql',import.meta.url),'utf8'));
  if(coaching)sqlite.exec(readFileSync(new URL('../migrations/0018_coach_access.sql',import.meta.url),'utf8'));
  if(reminders)sqlite.exec(readFileSync(new URL('../migrations/0019_reminders.sql',import.meta.url),'utf8'));
  if(accountEmail)sqlite.exec(readFileSync(new URL('../migrations/0020_account_email.sql',import.meta.url),'utf8'));
  if(retention)sqlite.exec(readFileSync(new URL('../migrations/0021_inactive_accounts.sql',import.meta.url),'utf8'));
  if(apiAccess)sqlite.exec(readFileSync(new URL('../migrations/0022_api_access.sql',import.meta.url),'utf8'));
  if(apiAccess)sqlite.exec(readFileSync(new URL('../migrations/0023_api_reads.sql',import.meta.url),'utf8'));
  if(apiWrites)sqlite.exec(readFileSync(new URL('../migrations/0024_api_writes.sql',import.meta.url),'utf8'));
  if(apiImports)sqlite.exec(readFileSync(new URL('../migrations/0025_daily_metrics.sql',import.meta.url),'utf8'));
  if(apiOAuth)sqlite.exec(readFileSync(new URL('../migrations/0026_api_oauth.sql',import.meta.url),'utf8'));
  if(apiOAuth)sqlite.exec(readFileSync(new URL('../migrations/0027_oauth_registration.sql',import.meta.url),'utf8'));
  if(coachNotes)sqlite.exec(readFileSync(new URL('../migrations/0028_coach_notes.sql',import.meta.url),'utf8'));
  if(consent){
    sqlite.exec(readFileSync(new URL('../migrations/0029_account_consent.sql',import.meta.url),'utf8'));
    // Existing feature suites model already-consented accounts. Consent tests
    // disable this fixture-only TEMP trigger and exercise the real POST route.
    if(consented)fixtureConsent(sqlite);
  }
  if(garmin)sqlite.exec(readFileSync(new URL('../migrations/0030_garmin.sql',import.meta.url),'utf8'));
  if(intervals)sqlite.exec(readFileSync(new URL('../migrations/0031_intervals.sql',import.meta.url),'utf8'));
  if(levelAverage)sqlite.exec(readFileSync(new URL('../migrations/0032_level_average.sql',import.meta.url),'utf8'));
  if(intervals && levelAverage)sqlite.exec(readFileSync(new URL('../migrations/0033_reviewer_reset.sql',import.meta.url),'utf8'));
  if(weightStart)sqlite.exec(readFileSync(new URL('../migrations/0034_weight_change_start.sql',import.meta.url),'utf8'));
  if(supplyPrices)sqlite.exec(readFileSync(new URL('../migrations/0035_supply_price.sql',import.meta.url),'utf8'));
  if(doseUnits)sqlite.exec(readFileSync(new URL('../migrations/0036_dose_units.sql',import.meta.url),'utf8'));
  if(openOAuth)sqlite.exec(readFileSync(new URL('../migrations/0037_oauth_open.sql',import.meta.url),'utf8'));
  if(optionalSite)sqlite.exec(readFileSync(new URL('../migrations/0038_optional_site.sql',import.meta.url),'utf8'));
  // Round 4 part 3: the saved language and the consent record's language (it alters account_consent, so it needs 0029).
  if(language)sqlite.exec(readFileSync(new URL('../migrations/0039_language.sql',import.meta.url),'utf8'));
  // Glemway/CagriSema step 2: the combination products' catalog rows (inserts only; they need only 0001 and 0012).
  if(combination){
    sqlite.exec('BEGIN');
    sqlite.exec(readFileSync(new URL('../migrations/0040_combination_products.sql',import.meta.url),'utf8'));
    sqlite.exec('COMMIT');
  }
  // Glemway/CagriSema step 10: the pens of a combination product (two columns and recreated supply triggers). It reads
  // 0040's brand_components and 0035's price columns, so it follows both.
  if(combination&&combinationSupplies&&supplyPrices&&reminders){
    sqlite.exec('BEGIN');
    sqlite.exec(readFileSync(new URL('../migrations/0041_combination_supplies.sql',import.meta.url),'utf8'));
    sqlite.exec('COMMIT');
  }
  // early-dose-1: the answers "No, keep the planned dose" (a new table; it needs only 0001's doses and plans).
  if(keptDoses)sqlite.exec(readFileSync(new URL('../migrations/0042_kept_doses.sql',import.meta.url),'utf8'));
  function prepare(sql){
    const params=[];
    const stmt={sql,params,bind(...values){params.splice(0,params.length,...values);return stmt;},
      async first(){return sqlite.prepare(sql).get(...params)??null;},
      async all(){return {results:sqlite.prepare(sql).all(...params)};},
      async run(){const prepared=sqlite.prepare(sql);if(prepared.columns().length)return {success:true,results:prepared.all(...params),meta:{changes:0}};const r=prepared.run(...params);return {success:true,meta:{changes:Number(r.changes)}};}};
    return stmt;
  }
  // D1 serializes transactions. Concurrent app requests must not begin a second
  // SQLite transaction while the first fixture batch is yielding its statements.
  let queue=Promise.resolve();
  return {prepare,sqlite,batch(statements){const work=queue.then(async()=>{sqlite.exec('BEGIN');try{const result=[];for(const stmt of statements)result.push(await stmt.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}});queue=work.catch(()=>{});return work;},close(){sqlite.close();}};
}
// Runtime fixtures only: historical migration tests do not invoke this helper.
export function fixtureConsent(sqlite){
  // Named columns: 0039 adds the consent's language, which these fixture records leave NULL (as an older record reads).
  sqlite.exec(`INSERT INTO account_consent(user_id,policy_version,terms_version,accepted_at) SELECT user_id,'${CONSENT_VERSIONS.policy_version}','${CONSENT_VERSIONS.terms_version}','2026-11-18T12:00:00.000Z' FROM users;
    CREATE TEMP TRIGGER fixture_consent AFTER INSERT ON main.users BEGIN
    INSERT INTO account_consent(user_id,policy_version,terms_version,accepted_at) VALUES(NEW.user_id,'${CONSENT_VERSIONS.policy_version}','${CONSENT_VERSIONS.terms_version}','2026-11-18T12:00:00.000Z'); END;`);
}
