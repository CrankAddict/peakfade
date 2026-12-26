import { productionIdentity, verifiedEmail, HttpError, signedOut } from './auth.js';
import { EDIT_TIME_ERROR, editLimit, tooLateForEdit } from '../public/lib/jab-flow.js';
import { consentRecord,consentApi,consentRequired } from './consent.js';
import { consentCurrent } from '../public/lib/consent.js';
import { API_REQUEST_CORE_ENABLED } from './api-core.js';
import { createApiReader,API_HOST } from './api-reads.js';
import { createOAuth,OAUTH_PATHS } from './oauth.js';
import { feedStatements,feedBatch,cleanupFeed,FEED_CLEANUP_BUDGET } from './api-feed.js';
import { DEFAULT_SITES, PAINS, ROUTES } from '../public/lib/catalog.js';
import { validatePK } from '../public/lib/engine.js';
import { plannerApi, plannerState } from './planner-api.js';
import { coachNotesStatement, coachNotesProjection } from './coach-notes.js';
import { seedEffects, logsState, logsApi, validateVialLink } from './logs-api.js';
import { checkInsApi } from './check-ins.js';
import { exportData } from './export.js';
import { metricState,appMetricRead } from './metric-data.js';
import { appMetricMutation,MAIN_SOURCE_KEY } from './daily-metrics.js';
import { providerShown } from '../public/lib/daily-metrics.js';
import { ApiError } from './api-errors.js';
import { deleteData } from './delete-data.js';
import { linkJabs } from './link-jabs.js';
import { addJab } from './add-jab.js';
import { supplyUseStatements, saveWithSupplyUses } from './supply-uses.js';
import { saveDoseMedicine } from './dose-medicine.js';
import { validateProfile,validateWeightStart } from '../public/lib/logs.js';
import { SHELL_VERSION, shellPath, shellType } from '../public/lib/shell-cache.js';
import { entryZone } from './entry-zone.js';
import { completeSetup } from './setup.js';
import { authMode, ownIdentity, loginApi, sessionCookie,SESSION_COOKIE } from './own-login.js';
import { loginDocument } from '../public/lib/login-ui.js';
import { supportApi } from './support.js';
import { COACH_RESOURCES, coachApi } from './coaches.js';
import { selectedContext, routeCandidates, classifySelf, authContext, authorizeCoach, contextBatch, viewContext, denied } from './view-context.js';
import { unitColumn, unitGuards, unitLockSQL } from './dose-units.js';
import { coachRead } from './subject-reads.js';
import { remindersApi } from './reminders-api.js';
import { runReminders,subrequestBudget } from './reminders.js';
import { cleanupReminderLog,REMINDER_LOG_CLEANUP_BUDGET } from './reminder-retention.js';
import { runInactiveAccounts,RETENTION_CRON,RETENTION_FALLBACK_CRON,RETENTION_RUN_BUDGET } from './inactive-accounts.js';
import { activityStatement } from './activity.js';
import { manageKeys } from './api-keys.js';
import { zoneChangeStatements,cleanupApiUsage,API_CLEANUP_BUDGET } from './api-usage.js';
import { accessBatch,accessGuard } from './api-access-db.js';
import { medicationModel } from './read-models.js';
import { accountEmailApi, undoEmailApi } from './account-email.js';
import { ACTIVE_EMAIL_RESERVATION } from './account-email-data.js';
import { undoDocument } from '../public/lib/account-email-ui.js';
import { changeWriter, writeHeaders, requestDigest, replayChange, historyQuery, historyProjection, attributionStatement, check, rowCheck, changed } from './change-history.js';
import { GARMIN_ENABLED } from './garmin/core.js';
import { handleGarminPush } from './garmin/push.js';
import { garminApi, garminStatus, finishConnect } from './garmin/connection.js';
import { garminAppState } from './garmin/data.js';
import { runGarminMaintenance } from './garmin/maintenance.js';
import { INTERVALS_ENABLED } from './intervals/core.js';
import { COMBINATION_ENABLED, catalogFilter, released, capableClient, namesCombination, combinationRecords } from './combination.js';
import { intervalsApi, intervalsSettingsStatus, finishConnect as finishIntervalsConnect } from './intervals/connection.js';
import { intervalsAppState } from './intervals/data.js';
import { runIntervalsMaintenance } from './intervals/maintenance.js';
import { handleIntervalsWebhook, WEBHOOK_PATH as INTERVALS_WEBHOOK_PATH } from './intervals/webhook.js';
import { sessionDigest } from './own-login.js';
import { logUnexpected } from './error-log.js';
import { REVIEWER_ID, DEMO_CONNECTION_MESSAGE, refuseDemo } from './reviewer.js';
import { resetReviewer } from './reviewer-reset.js';
import { LANGUAGES } from '../public/lib/language.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
// A refusal keeps its English and gains a stable code (auth.js HttpError), which the app reads.
const fail = (status, message, code) => { throw new HttpError(status, message, code); };
const statement = (db, sql, ...args) => db.prepare(sql).bind(...args);
const all = async (db, sql, ...args) => (await statement(db, sql, ...args).all()).results;
const first = (db, sql, ...args) => statement(db, sql, ...args).first();
const run = (db, sql, ...args) => statement(db, sql, ...args).run();
function text(value, name, max, required = true, code) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400, `Invalid ${name}.`, code);
  return required ? value.trim() : value;
}
function positive(value, name, code) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1e6) fail(400, `Invalid ${name}.`, code);
  return value;
}
// Round 4 part 2b: engine.js's one refusal keeps its English (the website copies engine.js unchanged) and gains its code here.
// Wording round (104n): the Worker says the plain sentence (the catalog's errors.server.pkRange), not engine.js's.
function pkInput(body) {
  try { return validatePK({ halfLife: body.halfLife, tmax: body.tmax, F: body.F ?? 1 }); }
  catch { fail(400, 'Check the values: half-life from 0.01 to 876,000 hours, time to peak more than 0 and shorter than about 1.44 times the half-life, and bioavailability more than 0 and at most 1.', 'pk_range'); }
}
function customPK(body) {
  const values=[body.halfLife,body.tmax,body.F];
  if(values.every(v=>v==null))return {halfLife:null,tmax:null,F:null};
  if(values.some(v=>v==null))fail(400,'Enter half-life, time to peak and bioavailability, or leave all three empty.','pk_incomplete');
  return pkInput(body);
}
function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'Unknown or invalid fields.', 'unknown_fields');
}
async function account(db, email, authenticatedUid, at) {
  const uid=await accountIdentity(db,email,authenticatedUid,at);
  // Personal defaults are created only after the request's consent gate.
  await db.batch([
    activityStatement(db,at,'user_id=?',uid),
    ...DEFAULT_SITES.map((name, i) => statement(db,
      'INSERT INTO sites(user_id,id,name,position) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM settings WHERE user_id = ?)',
      uid, `site-${i + 1}`, name, i, uid)),
    // Round 4 part 3: a new account has no saved language (NULL), so the app follows this device, then the browser; an
    // account made before migration 0039 reads 'en' (the column default) and stays English until the person chooses.
    statement(db, 'INSERT INTO settings(user_id,language) VALUES(?,NULL) ON CONFLICT(user_id) DO NOTHING', uid),
  ]);
  await seedEffects(db,uid);
  return uid;
}
async function accountIdentity(db, email, authenticatedUid, at) {
  if (!authenticatedUid) await run(db, `INSERT INTO users(user_id,email) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM account_email_undo r WHERE r.old_email=? AND ${ACTIVE_EMAIL_RESERVATION}) ON CONFLICT(email) DO NOTHING`, crypto.randomUUID(), email, email, at);
  const user = authenticatedUid ? await first(db, 'SELECT user_id FROM users WHERE email=? AND user_id=?', email, authenticatedUid)
    : await first(db, 'SELECT user_id FROM users WHERE email = ?', email);
  if (!user) throw signedOut();
  return user.user_id;
}
async function medications(db, uid, combination = COMBINATION_ENABLED) {
  // Glemway/CagriSema step 2: the combination rows stay out while the switch is off (combination.js).
  const substances = catalogFilter('substances', '?', [uid], combination), brandRows = catalogFilter('brands', '?', [uid], combination);
  const defaults = await all(db, `SELECT * FROM substances${substances.where} ORDER BY name`, ...substances.args);
  const overrides = await all(db, 'SELECT * FROM pk_overrides WHERE user_id = ?', uid);
  const custom = await all(db, `SELECT *,${unitLockSQL} AS unit_locked FROM custom_medications WHERE user_id = ? ORDER BY name`, uid);
  const brands = await all(db, `SELECT id,substance_id,name,route FROM brands${brandRows.where} ORDER BY name`, ...brandRows.args);
  return medicationModel(defaults,overrides,custom,brands);
}
const getJabs = (db, uid) => all(db, `SELECT *${unitColumn('jabs')} FROM jabs WHERE user_id = ? ORDER BY occurred_at DESC,id`, uid);
const getSites = (db, uid) => all(db, 'SELECT * FROM sites WHERE user_id = ? ORDER BY position,name,id', uid);
const getSettings = (db, uid) => first(db, 'SELECT timezone,time_format,theme,level_average,weight_unit,height_cm,goal_weight_kg,weight_change_start,setup_completed_at FROM settings WHERE user_id = ?', uid);
// Round 4 part 3: the saved language (42a) is the app's own: it joins the bootstrap and /api/language, never the settings
// the public API reads and writes (getSettings, which mutateRecord shares with /v1). NULL: nothing chosen yet.
const getLanguage = async (db, uid) => (await first(db, 'SELECT language FROM settings WHERE user_id = ?', uid))?.language ?? null;
async function languageApi(request, db, uid, body) {
  if (request.method === 'PUT') {
    fields(body, ['language']);
    // Only a language the app ships; the Settings > General control (round 5) sends one of these codes.
    if (typeof body.language !== 'string' || !LANGUAGES.includes(body.language)) fail(400, 'Choose a language Peakfade offers.', 'language_unsupported');
    await run(db, 'UPDATE settings SET language = ? WHERE user_id = ?', body.language, uid);
  } else if (request.method !== 'GET') fail(405, 'Method not allowed.', 'method_not_allowed');
  return { language: await getLanguage(db, uid), languages: LANGUAGES };
}
async function jabValuesFor(db, uid, body, now, existingId = null, combination = COMBINATION_ENABLED) {
  fields(body, ['occurred_at', 'medication_id', 'dose', 'site_id', 'pain', 'notes', 'vial_id', 'timezone', 'used_supply_ids','dose_unit']);
  const old=existingId?await first(db,'SELECT timezone FROM jabs WHERE user_id=? AND id=?',uid,existingId):null;
  const zone=entryZone(body.timezone,old?.timezone??(await getSettings(db,uid)).timezone);
  const raw = text(body.occurred_at, 'date/time', 40, true, 'invalid_datetime');
  const date = new Date(raw);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw) || !Number.isFinite(+date) || +date > now() || date.toISOString().slice(0, 19) !== raw.slice(0, 19)) fail(400, 'Use a valid UTC instant at or before now.', 'instant_before_now');
  const med = text(body.medication_id, 'medicine', 100, true, 'invalid_medication');
  // An unreleased combination product is refused as an unknown medicine is (combination.js).
  const brand = released(med, combination) ? await first(db, 'SELECT id,substance_id,route FROM brands WHERE id = ?', med) : null;
  const custom = brand ? null : await first(db, 'SELECT id,route,dose_unit FROM custom_medications WHERE user_id = ? AND id = ?', uid, med);
  if (!brand && !custom) fail(400, 'Medicine not found.', 'medication_not_found');
  if(body.dose_unit!==undefined && body.dose_unit!==(custom?.dose_unit??'mg'))fail(400,'Dose unit must match the medicine.','dose_unit_mismatch');
  const oral=(brand??custom).route==='By mouth';
  let site=null;
  if(oral){if(body.site_id!=null&&body.site_id!=='')fail(400,'By mouth medicines cannot have an injection site.','oral_site');}
  // 484: an injection's site is optional.
  else if(body.site_id!=null&&body.site_id!=='') {site=await first(db, 'SELECT id FROM sites WHERE user_id = ? AND id = ?', uid, text(body.site_id, 'site', 100, true, 'invalid_site'));if(!site)fail(400,'Site not found.','site_not_found');}
  if(oral&&body.pain!=null)fail(400,'By mouth doses cannot have injection pain.','oral_pain');
  if (body.pain != null && !PAINS.includes(body.pain)) fail(400, 'Invalid pain level.', 'invalid_pain');
  return {guards:unitGuards(db,uid,custom?.id,custom?.dose_unit??'mg'),values:[date.toISOString(), brand?.substance_id ?? null, brand?.id ?? null, custom?.id ?? null,
    positive(body.dose, 'dose', 'invalid_dose'), site?.id??null, body.pain ?? null, text(body.notes ?? '', 'notes', 500, false, 'invalid_notes'),
    await validateVialLink(db,uid,body.vial_id,med,existingId,(brand??custom).route,custom?.dose_unit,body.dose),zone]};
}
// dose-enable-1 (PLAN CP13, combination.js): an app window without the capability header gets 409 when the request
// writes CagriSema or Glemway, or when its subject (the account, or the shared person for a coach) has a dose, plan or
// supply of either. The app sends the header, so this costs it nothing; a request without it costs one read.
// The subject is the account (`uid`) or a coach's scope (its subject as SQL, view-context.js coachScope).
async function requireCapability(request, db, subject, body) {
  if (capableClient(request)) return;
  const scope = typeof subject === 'string' ? { subject: '?', args: [subject] } : subject;
  if (namesCombination(body) || (scope && (await combinationRecords(db, null, scope).first())?.present))
    fail(409, 'Peakfade has been updated. Reload to continue.', 'app_update_required');
}
export async function api(request, env, email, now, authenticatedUid = null, supportFetch, coachFetch, accountFetch, defer, metricsEnabled=API_REQUEST_CORE_ENABLED, garmin={enabled:GARMIN_ENABLED,fetcher:(...args)=>fetch(...args)}, intervals={enabled:INTERVALS_ENABLED,fetcher:(...args)=>fetch(...args)}, combination=COMBINATION_ENABLED) {
  const { pathname, origin } = new URL(request.url);
  const method = request.method;
  if (method !== 'GET' && pathname.split('/').filter(Boolean).join('/') === 'api/measurements') fail(405, 'Method not allowed.', 'method_not_allowed');
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) fail(405, 'Method not allowed.', 'method_not_allowed');
  if (method !== 'GET' && ((request.headers.has('Origin') && request.headers.get('Origin') !== origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site')) fail(403, 'Cross-origin writes are not allowed.', 'cross_origin');
  let body;
  if (method === 'POST' || method === 'PUT' || (method === 'DELETE' && [...COACH_RESOURCES,'access-grants'].includes(pathname.split('/')[2]))) {
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) fail(415, 'Use application/json.', 'json_required');
    const raw = await request.text();
    if (raw.length > 16384) fail(413, 'Request too large.', 'too_large');
    try { body = JSON.parse(raw); } catch { fail(400, 'Invalid JSON.', 'invalid_json'); }
  }
  const db = env.DB;
  if (!db) fail(503, 'Database is not configured.', 'no_database');
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length > 3) fail(404, 'Not found.', 'not_found');
  const [, resource, id] = parts;
  const context=selectedContext(request,body);
  routeCandidates(request);
  // Gate the signed-in actor before reading a shared subject or provisioning
  // personal defaults. Account identity/session metadata is not health data.
  const existingActor=await first(db,'SELECT user_id FROM users WHERE email=?'+(authenticatedUid?' AND user_id=?':''),email,...(authenticatedUid?[authenticatedUid]:[]));
  const consentException=!context.link&&(['consent','support','delete-account'].includes(resource));
  const actorUid=existingActor?.user_id??(!context.link&&![...COACH_RESOURCES,'delete-entries','delete-account'].includes(resource)?await accountIdentity(db,email,authenticatedUid,now()):null);
  if (actorUid === REVIEWER_ID) {
    if (context.link) refuseDemo('Shared accounts are unavailable in the demo.', 'demo_shared');
    if (method !== 'GET' && resource === 'account-email') refuseDemo('The demo account email addresses cannot be changed.', 'demo_account_email');
    if (resource === 'support' && method === 'POST') refuseDemo('The demo account cannot send support email.', 'demo_support');
    if (COACH_RESOURCES.includes(resource) && method !== 'GET') refuseDemo('Coach invitations are unavailable in the demo account.', 'demo_coaching');
    if (['garmin','intervals','garmin-cycles'].includes(resource) && method !== 'GET') refuseDemo(DEMO_CONNECTION_MESSAGE, 'demo_connections');
  }
  const consent=actorUid?await consentRecord(db,actorUid):null;
  if(!consentException&&!consentCurrent(consent))consentRequired();
  // dose-enable-1: an old app window and its own account (a coach's shared view is checked once its subject is known).
  if(!context.link)await requireCapability(request,db,actorUid,body);
  // Round 4 part 3: the consent screen comes before the bootstrap, so its read carries the saved language too.
  if(resource==='consent'&&!id&&!context.link)return json({...await consentApi({request,db,uid:actorUid,body,now}),language:await getLanguage(db,actorUid),auth_mode:authenticatedUid?'own':'access'});
  if(resource==='support'&&!context.link&&!consentCurrent(consent))return json(await supportApi({request,db,uid:actorUid,email,id,body,env,now,fetcher:supportFetch}));
  let resolved,changes;
  if(context.link){
    resolved=await authorizeCoach({request,db,context,email,authenticatedUid,now,body,combinationEnabled:combination===true});
    await requireCapability(request,db,resolved.scope,body);
    if(resolved.operation.operationClass==='subject_read')return json(await coachRead({request,db,...resolved,apiEnabled:metricsEnabled,garminEnabled:garmin.enabled===true,intervalsEnabled:intervals.enabled===true,combinationEnabled:combination===true}));
    const headers=writeHeaders(request),digest=await requestDigest(request,body);
    if(headers.version!==resolved.metadata.version)changed();
    const audit={...headers,digest,actorId:resolved.actorId,link:context.link};
    const previous=await replayChange(db,resolved.uid,audit);
    if(previous){
      const current=(await contextBatch(db,resolved.scope))[1].results[0];
      if(!current.can_plan)denied();if(current.version!==headers.version)changed();
      return json({saved:true,id:previous.entity_id,change_id:previous.id,request_id:headers.requestId,view_context:viewContext(current,now())});
    }
    if(headers.revision!==resolved.metadata.subject_revision)changed();
    changes=changeWriter({db,uid:resolved.uid,email,now,scope:resolved.scope,...audit});
  }
  const actor=resolved?null:await first(db,'SELECT user_id FROM users WHERE email=?'+(authenticatedUid?' AND user_id=?':''),email,...(authenticatedUid?[authenticatedUid]:[]));
  if(!resolved)await classifySelf({request,db,uid:actor?.user_id??null,body,now,combinationEnabled:combination===true});
  if(resource==='coach-context')return json({view_context:{id:'self',checked_at:now()}});
  if (COACH_RESOURCES.includes(resource)) return json(await coachApi({request,db,email,authenticatedUid,resource,id,body,env,now,fetcher:coachFetch}));
  if(['delete-entries','delete-account'].includes(resource)){
    if(id)fail(404,'Not found.','not_found');
    const response=json(await deleteData({request,db,email,body,authenticatedUid,account:resource==='delete-account',at:now()}));
    if(authenticatedUid&&resource==='delete-account')response.headers.set('Set-Cookie',sessionCookie());
    return response;
  }
  if(resource==='link-jabs'){
    if(id)fail(404,'Not found.','not_found');
    if(method!=='POST')fail(405,'Method not allowed.','method_not_allowed');
    const owner=authenticatedUid?await first(db,'SELECT user_id FROM users WHERE email=? AND user_id=?',email,authenticatedUid):await first(db,'SELECT user_id FROM users WHERE email=?',email);
    if(!owner)fail(404,'Supply not found.','supply_not_found');
    return json(await linkJabs({db,uid:owner.user_id,body,now:now(),combinationEnabled:combination===true}));
  }
  if(resource==='account-email'){
    if(!actor)throw signedOut();
    return json(await accountEmailApi({request,db,uid:actor.user_id,email,id,body,env,now,fetcher:accountFetch,defer}));
  }
  const uid = resolved?.uid??await account(db, email, actorUid, now());
  if(resource==='measurements'){
    return json(await appMetricRead(db,uid,new URL(request.url)));
  }
  if(['metric-preferences','daily-metrics'].includes(resource)){
    // While the API is off the main source can be Garmin or Intervals.icu, as Settings offers (providerShown, 29a);
    // a key or AI connection, and everything else here, stays absent with the API.
    const offered=method==='PUT'&&id===MAIN_SOURCE_KEY&&providerShown({garmin_enabled:garmin.enabled===true,intervals_enabled:intervals.enabled===true},{source_id:body?.source_id});
    if(resource==='metric-preferences'&&!metricsEnabled&&!offered)fail(404,'Not found.','not_found');
    // Round 4 part 2b: the measurement API's code, named apart from the app's own codes (metric_...), so a generic name such as
    // invalid_fields keeps its words ("invalid fields") here; the sentence is unchanged.
    try{return json(await appMetricMutation({db,uid,resource,id,method,body,at:now()}));}
    catch(error){if(error instanceof ApiError)fail(error.status,error.code.replaceAll('_',' '),'metric_'+error.code);throw error;}
  }
  if(resource==='access-grants')return json(await manageKeys({request,db,uid,id,body,at:now(),garmin:garmin.enabled===true}));
  // Round 4 part 3: the saved language, the account owner's own (the inventory keeps coaches out).
  if(resource==='language'){if(id||resolved)fail(404,'Not found.','not_found');return json(await languageApi(request,db,uid,body));}
  // Garmin: owner only, absent (404 below) while the switch is off.
  if(garmin.enabled===true&&['garmin','garmin-cycles'].includes(resource)){
    if(resolved)denied();
    const sessionHash=authenticatedUid?await sessionDigest(request):'access:'+uid;
    return json(await garminApi({request,db,uid,resource,id,body,env,at:now(),fetcher:garmin.fetcher,sessionHash}));
  }
  // Intervals.icu: owner only, absent (404 below) while the switch is off.
  if(intervals.enabled===true&&resource==='intervals'){
    if(resolved)denied();
    const sessionHash=authenticatedUid?await sessionDigest(request):'access:'+uid;
    return json(await intervalsApi({request,db,uid,id,body,env,at:now(),fetcher:intervals.fetcher,sessionHash}));
  }
  if(['reminders','plan-reminders','push-subscriptions'].includes(resource))return json(await remindersApi({request,db,uid,resource,id,body,env,now}));
  changes??=changeWriter({db,uid,email,now});
  const finish=response=>resolved?json({saved:true,id:changes.event.entity_id,change_id:changes.event.id,request_id:changes.event.request_id,view_context:changes.metadata},response.status):response;
  if(resource==='coach-changes'){
    const query=historyQuery(db,{subject:'?',args:[uid]},new URL(request.url),now()),[page,count]=await db.batch([query.statement,...(query.count?[query.count]:[])]);
    return json(historyProjection(page.results,query.limit,{total:count?.results[0].total}));
  }
  if (resource === 'bootstrap' && !id && method === 'GET') {
    const [jabs, sites, settings, meds, language] = await Promise.all([getJabs(db, uid), getSites(db, uid), getSettings(db, uid), medications(db, uid, combination === true), getLanguage(db, uid)]);
    const attribution=(await db.batch([attributionStatement(db,{subject:'?',args:[uid]},now())]))[0].results;
    const coach_notes=coachNotesProjection((await coachNotesStatement(db,{subject:'?',args:[uid]}).all()).results);
    const garminState=garmin.enabled===true?await garminAppState(db,uid,await garminStatus(db,uid,now())):{};
    const intervalsState=intervals.enabled===true?intervalsAppState(await intervalsSettingsStatus(db,uid,now(),env)):{};
    return json({ jabs, sites, settings, language, ...meds, ...await plannerState(db, uid), ...await logsState(db,uid,combination === true), ...await metricState(db,uid), coach_notes, consent, change_attribution:historyProjection(attribution,attribution.length).events,account_email:email,api_enabled:metricsEnabled, ...(authenticatedUid?{auth_mode:'own'}:{}), ...garminState, ...intervalsState, ...(uid===REVIEWER_ID?{reviewer_demo:true}:{}) });
  }
  if(resource==='support')return json(await supportApi({request,db,uid,email,id,body,env,now,fetcher:supportFetch}));
  if(resource==='export')return exportData({request,db,uid,id,now,garminEnabled:garmin.enabled===true,intervalsEnabled:intervals.enabled===true,combinationEnabled:combination===true});
  if(resource==='setup'&&!id&&method==='POST'){
    await completeSetup(db,uid,body,now());return json(await getSettings(db,uid));
  }
  return mutateRecord({request,db,uid,resource,id,body,now,changes,finish,combinationEnabled:combination===true});
}
// Shared app mutations. The API prepares these same validated statements and
// executes them once with its authority, receipt and audit transaction guards.
// The app's own requests never pass intent; the API passes its dose action (438a).
export async function mutateRecord({request,db,uid,resource,id,body,now,changes=changeWriter({db,uid,now}),finish=value=>value,intent=null,combinationEnabled=COMBINATION_ENABLED}) {
  const method=request.method;
  // Every dose, plan and supply write checks its medicine with the same switch (combination.js).
  const jabValues=(db,uid,body,now,existingId=null)=>jabValuesFor(db,uid,body,now,existingId,combinationEnabled);
  if(resource==='link-jabs')return json(await linkJabs({db,uid,body,now:now(),combinationEnabled}));
  if(['reminders','plan-reminders'].includes(resource))return json(await remindersApi({request,db,uid,resource,id,body,env:{},now}));
  if(resource==='add-jab'&&!id)return addJab({request,db,uid,body,now,jabValues,changes,intent,combinationEnabled});
  if(resource==='check-ins'){
    let decoded;try{decoded=id?decodeURIComponent(id):id;}catch{fail(400,'Invalid check-in ID.','invalid_checkin_id');}
    return checkInsApi({request,db,uid,id:decoded,body,now});
  }
  const logsResponse=await logsApi({request,db,uid,resource,id,body,now,changes,combinationEnabled});
  if(logsResponse)return finish(logsResponse);
  const plannerResponse = await plannerApi({ request, db, uid, resource, id, body, now, jabValues,changes,combinationEnabled });
  if (plannerResponse) return finish(plannerResponse);
  if (resource === 'settings' && !id) {
    if (method === 'GET') return json(await getSettings(db, uid));
    if (method === 'PUT') {
      fields(body, ['timezone', 'time_format', 'theme', 'weight_unit', 'height_cm', 'goal_weight_kg', 'level_average', 'weight_change_start']);
      if (body.level_average !== undefined && !['on', 'off'].includes(body.level_average)) fail(400, 'Invalid 7-day average setting.', 'invalid_average');
      if (body.level_average !== undefined && Object.keys(body).length === 1) {
        await accessBatch(db, [statement(db, 'UPDATE settings SET level_average = ? WHERE user_id = ?', body.level_average, uid),
          ...feedStatements(db,uid,{kind:'settings',at:now(),invalidate:['settings']})]);
        return json(await getSettings(db, uid));
      }
      // 95b: one time zone sentence, for a missing or overlong value as for an unknown zone (the same values are refused).
      if (typeof body.timezone !== 'string' || body.timezone.length > 100 || !body.timezone.trim()) fail(400, 'Choose a valid time zone.', 'invalid_timezone');
      const timezone = body.timezone.trim();
      try { new Intl.DateTimeFormat('en', { timeZone: timezone }); } catch { fail(400, 'Choose a valid time zone.', 'iana_timezone'); }
      if (/^[+-]/.test(timezone) || !['24', '12'].includes(body.time_format)) fail(400, 'Invalid timezone or time format.', 'invalid_time_settings');
      const theme = body.theme === undefined ? (await getSettings(db, uid)).theme : body.theme;
      if (!['system', 'light', 'dark'].includes(theme)) fail(400, 'Invalid theme.', 'invalid_theme');
      const weightUnit=body.weight_unit===undefined?(await getSettings(db,uid)).weight_unit:body.weight_unit;
      if(!['kg','lb'].includes(weightUnit))fail(400,'Choose kg or lb.','choose_weight_unit');
      const saved=await getSettings(db,uid);let profile;
      const hasStart=Object.hasOwn(body,'weight_change_start');
      // The shared checks (logs.js) say their English here and give their code with it.
      if(hasStart){try{validateWeightStart(body.weight_change_start);}catch(error){fail(400,error.message,error.code);}}
      try{profile=validateProfile({height_cm:body.height_cm===undefined?saved.height_cm:body.height_cm,goal_weight_kg:body.goal_weight_kg===undefined?saved.goal_weight_kg:body.goal_weight_kg});}catch(error){fail(400,error.message,error.code);}
      await accessBatch(db,[...(saved.timezone!==timezone?await zoneChangeStatements(db,uid,saved.timezone,timezone,now()):[accessGuard(db,'EXISTS(SELECT 1 FROM settings WHERE user_id=? AND timezone=?)',uid,saved.timezone)]),
        statement(db, 'UPDATE settings SET timezone = ?,time_format = ?,theme = ?,weight_unit = ?,height_cm = ?,goal_weight_kg = ?,weight_change_start = CASE WHEN ? THEN ? ELSE weight_change_start END,level_average = COALESCE(?,level_average) WHERE user_id = ?', timezone, body.time_format, theme, weightUnit, profile.height_cm, profile.goal_weight_kg, Number(hasStart), body.weight_change_start ?? null, body.level_average ?? null, uid),
        ...feedStatements(db,uid,{kind:'settings',at:now(),invalidate:['settings','period','levels','waiting_doses']})]);
      return json(await getSettings(db, uid));
    }
  }
  if (resource === 'jabs') {
    if (method === 'GET') {
      if (!id) return json(await getJabs(db, uid));
      const row = await first(db, `SELECT *${unitColumn('jabs')} FROM jabs WHERE user_id = ? AND id = ?`, uid, id);
      return row ? json(row) : fail(404, 'Dose not found.', 'dose_not_found');
    }
    if (method === 'POST' && !id) {
      const {values,guards} = await jabValues(db, uid, body, now), key = crypto.randomUUID();
      await saveWithSupplyUses(db,[...guards,statement(db, 'INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,custom_id,dose,site_id,pain,notes,vial_id,timezone) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', uid, key, ...values),...await supplyUseStatements(db,uid,key,body.used_supply_ids),...feedStatements(db,uid,{kind:'doses',id:key,action:'upsert',at:now(),invalidate:['levels','period','supplies','waiting_doses']})]);
      return json(await first(db, `SELECT *${unitColumn('jabs')} FROM jabs WHERE user_id = ? AND id = ?`, uid, key), 201);
    }
    if (id && ['PUT', 'DELETE'].includes(method)) {
      const saved = await first(db, 'SELECT id,occurred_at FROM jabs WHERE user_id = ? AND id = ?', uid, id);
      if (!saved) fail(404, 'Dose not found.', 'dose_not_found');
      if (method === 'DELETE') {
        await feedBatch(db,uid,[statement(db, 'DELETE FROM jabs WHERE user_id = ? AND id = ?', uid, id)],{kind:'doses',id,action:'deleted',at:now(),invalidate:['levels','period','supplies','waiting_doses']}); return json({ deleted: true });
      }
      // 451a: Edit dose's own rule (jab-flow.js): at most the later of now and the stored time.
      const savedAt = Date.parse(saved.occurred_at);
      if (tooLateForEdit(Date.parse(body?.occurred_at), savedAt, now())) fail(400, EDIT_TIME_ERROR, 'edit_time');
      const {values,guards} = await jabValues(db, uid, body, () => editLimit(savedAt, now()), id);
      const uses = await supplyUseStatements(db,uid,id,body.used_supply_ids,true);
      // dose-medicine-1: another medicine also removes the dose's planned-dose link, in this one transaction (dose-medicine.js).
      const unlinked = await saveDoseMedicine({db,uid,id,medication:values[2]??values[3],at:now(),save:(guard,unlink,occurrence)=>{
        changes.unlinked?.(occurrence);
        return saveWithSupplyUses(db,[...guards,guard,statement(db, 'UPDATE jabs SET occurred_at=?,substance_id=?,brand_id=?,custom_id=?,dose=?,site_id=?,pain=?,notes=?,vial_id=?,timezone=? WHERE user_id=? AND id=?', ...values, uid, id),...uses,...feedStatements(db,uid,{kind:'doses',id,action:'upsert',at:now(),invalidate:['levels','period','supplies','waiting_doses']}),...unlink]);
      }});
      return json({...await first(db, `SELECT *${unitColumn('jabs')} FROM jabs WHERE user_id = ? AND id = ?`, uid, id),...(unlinked?{unlinked_occurrence_id:unlinked}:{})});
    }
  }
  if (resource === 'sites') {
    if (method === 'GET' && !id) return json(await getSites(db, uid));
    if (method === 'POST' && !id || method === 'PUT' && id) {
      fields(body, ['name', 'position', 'active']);
      const name = text(body.name, 'site name', 80, true, 'invalid_site_name'), pos = body.position??(!id?(await first(db,'SELECT COALESCE(MAX(position),-1)+1 AS position FROM sites WHERE user_id=?',uid)).position:undefined);
      if (!Number.isInteger(pos) || pos < 0 || pos > 10000 || ![undefined, 0, 1].includes(body.active)) fail(400, 'Invalid site order or active flag.', 'invalid_site_order');
      if (id && !await first(db, 'SELECT id FROM sites WHERE user_id=? AND id=?', uid, id)) fail(404, 'Site not found.', 'site_not_found');
      const key = id ?? crypto.randomUUID();
      if (id) await feedBatch(db,uid,[statement(db, 'UPDATE sites SET name=?,position=?,active=? WHERE user_id=? AND id=?', name, pos, body.active ?? 1, uid, id)],{kind:'sites',id,action:'upsert',at:now()});
      else await changes.save([statement(db, 'INSERT INTO sites(user_id,id,name,position,active) VALUES(?,?,?,?,?)', uid, key, name, pos, body.active ?? 1)],{kind:'site',id:key,action:'added',before:null,after:{id:key,name}});
      return finish(json(await first(db, 'SELECT * FROM sites WHERE user_id=? AND id=?', uid, key), id ? 200 : 201));
    }
    if (method === 'DELETE' && id) {
      const [r] = await feedBatch(db,uid,[statement(db, 'UPDATE sites SET active=0 WHERE user_id=? AND id=?', uid, id)],{kind:'sites',id,action:'upsert',at:now()});
      return r.meta.changes ? json({ archived: true }) : fail(404, 'Site not found.', 'site_not_found');
    }
  }
  if (resource === 'medications') {
    if (method === 'GET' && !id) return json(await medications(db, uid, combinationEnabled));
    // An unreleased substance is not a built-in model while the switch is off: its id answers as an unknown one.
    const built = id && released(id, combinationEnabled) ? await first(db, 'SELECT id FROM substances WHERE id=?', id) : null;
    if (method === 'PUT' && built) {
      fields(body, ['halfLife', 'tmax', 'F']); const p = pkInput(body);
      await feedBatch(db,uid,[statement(db, 'INSERT INTO pk_overrides(user_id,substance_id,half_life,tmax,bioavailability) VALUES(?,?,?,?,?) ON CONFLICT(user_id,substance_id) DO UPDATE SET half_life=excluded.half_life,tmax=excluded.tmax,bioavailability=excluded.bioavailability', uid, id, p.halfLife, p.tmax, p.F)],{kind:'medications',id,at:now(),invalidate:['medications','levels','period']});
      return json(await medications(db, uid, combinationEnabled));
    }
    if (method === 'DELETE' && built) {
      await feedBatch(db,uid,[statement(db, 'DELETE FROM pk_overrides WHERE user_id=? AND substance_id=?', uid, id)],{kind:'medications',id,at:now(),invalidate:['medications','levels','period']}); return json({ reset: true });
    }
    if (method === 'POST' && !id || method === 'PUT' && id && !built) {
      fields(body, ['name', 'route', 'halfLife', 'tmax', 'F', 'dose_unit']); const p = customPK(body), name = text(body.name, 'medicine name', 80, true, 'invalid_medication_name');
      const old=id?await first(db,'SELECT * FROM custom_medications WHERE user_id=? AND id=?',uid,id):null;
      if(id&&!old)fail(404,'Medicine not found.','medication_not_found');
      const unit=body.dose_unit===undefined ? old?.dose_unit??'mg' : body.dose_unit;
      if(!['mg','IU'].includes(unit))fail(400,'Choose mg or IU.','choose_dose_unit');
      if(old && unit!==(old.dose_unit??'mg') && await first(db,`SELECT id FROM custom_medications WHERE user_id=? AND id=? AND (${unitLockSQL})`,uid,id))
        fail(409,'This medicine has doses, plans or supplies. Its dose unit is locked.','dose_unit_locked');
      const storedUnit=unit==='IU'?'IU':null;
      const route=body.route??old?.route??'Injection';if(!ROUTES.includes(route))fail(400,'Choose Injection or By mouth.','choose_route');
      if(old&&route!==old.route)for(const table of ['jabs','plans','planned_jabs']){
        if(await first(db,`SELECT id FROM ${table} WHERE user_id=? AND custom_id=? LIMIT 1`,uid,id))fail(409,'Route is used in history or plans. Add a separate medicine for a different route.','route_in_use');
      }
      const key = id ?? `custom-${crypto.randomUUID()}`;
      const guards=id?[rowCheck(db,'custom_medications',uid,id,old)]:[];
      if(old&&unit!==(old.dose_unit??'mg'))guards.push(check(db,`EXISTS(SELECT 1 FROM custom_medications WHERE user_id=? AND id=? AND NOT (${unitLockSQL}))`,[uid,id]));
      if(old&&route!==old.route)for(const table of ['jabs','plans','planned_jabs'])guards.push(check(db,`NOT EXISTS(SELECT 1 FROM ${table} WHERE user_id=? AND custom_id=?)`,[uid,id]));
      await changes.save([id?statement(db, 'UPDATE custom_medications SET name=?,half_life=?,tmax=?,bioavailability=?,route=?,dose_unit=? WHERE user_id=? AND id=?', name, p.halfLife, p.tmax, p.F, route, storedUnit, uid, id):
        statement(db, 'INSERT INTO custom_medications(user_id,id,name,half_life,tmax,bioavailability,route,dose_unit) VALUES(?,?,?,?,?,?,?,?)', uid, key, name, p.halfLife, p.tmax, p.F, route, storedUnit)],
        {kind:'custom_medication',id:key,action:id?'edited':'created',before:old,after:{id:key,name,route,dose_unit:storedUnit,half_life:p.halfLife,tmax:p.tmax,bioavailability:p.F}},guards);
      return finish(json({ id: key }, id ? 200 : 201));
    }
    if (method === 'DELETE' && id) {
      for (const table of ['jabs', 'plans', 'planned_jabs', 'vials']) {
        if (await first(db, `SELECT id FROM ${table} WHERE user_id=? AND custom_id=? LIMIT 1`, uid, id)) fail(409, 'Medicine is used in history or plans. Edit it instead.', 'medication_in_use');
      }
      const old=await first(db,'SELECT * FROM custom_medications WHERE user_id=? AND id=?',uid,id);
      if(!old)fail(404,'Medicine not found.','medication_not_found');
      const [,r]=await changes.save([statement(db, 'DELETE FROM phase_text_overrides WHERE user_id=? AND substance_key=?', uid, id),statement(db, 'DELETE FROM custom_medications WHERE user_id=? AND id=?', uid, id)],{kind:'custom_medication',id,action:'deleted',before:old,after:null});
      return r.meta.changes ? json({ deleted: true }) : fail(404, 'Medicine not found.', 'medication_not_found');
    }
  }
  fail(404, 'Not found.', 'not_found');
}
export function createApp({ authenticate = productionIdentity, now = Date.now, loginFetch = (...args) => fetch(...args), supportFetch = (...args) => fetch(...args), coachFetch = (...args) => fetch(...args), reminderFetch = (...args) => fetch(...args), accountFetch = loginFetch, appHandler = api, apiEnabled = API_REQUEST_CORE_ENABLED, oauthEnabled = apiEnabled, oauthFetch, garminEnabled = GARMIN_ENABLED, garminFetch = (...args) => fetch(...args), garminWait = ms => new Promise(resolve => setTimeout(resolve, ms)), intervalsEnabled = INTERVALS_ENABLED, intervalsFetch = (...args) => fetch(...args), combinationEnabled = COMBINATION_ENABLED } = {}) {
  const apiReader=createApiReader({enabled:apiEnabled,now,mutate:mutateRecord,garminEnabled,combinationEnabled});
  const oauth=createOAuth({enabled:oauthEnabled,now,fetcher:oauthFetch,mutate:mutateRecord,garminEnabled,combinationEnabled});
  const garmin={enabled:garminEnabled===true,fetcher:garminFetch,wait:garminWait};
  const intervals={enabled:intervalsEnabled===true,fetcher:intervalsFetch};
  return { async scheduled(controller,env,ctx) {
    const work=(async()=>{
      if(controller?.cron===RETENTION_CRON||controller?.cron===RETENTION_FALLBACK_CRON){
        const budget=subrequestBudget(env.DB,accountFetch,RETENTION_RUN_BUDGET);
        const result=await runInactiveAccounts(env,{budget,now,fetcher:accountFetch});
        try { await resetReviewer(env,controller.scheduledTime ?? now()); }
        catch (error) { logUnexpected(error,{where:'scheduled',task:'reviewer_reset'}); }
        // Garmin maintenance only while enabled, with its own fixed budget.
        if(garmin.enabled)try{await runGarminMaintenance(env,{now,fetcher:garminFetch});}catch(error){logUnexpected(error,{where:'scheduled',task:'garmin_maintenance'});}
        // Intervals.icu pulls and revocations only while enabled, with their own fixed budget.
        if(intervals.enabled)try{await runIntervalsMaintenance(env,{now,fetcher:intervalsFetch});}catch(error){logUnexpected(error,{where:'scheduled',task:'intervals_maintenance'});}
        // Independent one-query budget after retention, with no change to its
        // eight-request budget, reminder budget or either configured schedule.
        const cleanup=subrequestBudget(env.DB,accountFetch,API_CLEANUP_BUDGET).reserve(API_CLEANUP_BUDGET);
        try{await cleanupApiUsage(cleanup.db,now());}catch(error){logUnexpected(error,{where:'scheduled',task:'api_usage_cleanup'});}finally{cleanup.release();}
        const feedCleanup=subrequestBudget(env.DB,accountFetch,FEED_CLEANUP_BUDGET).reserve(FEED_CLEANUP_BUDGET);
        try{await cleanupFeed(feedCleanup.db,now());}catch(error){logUnexpected(error,{where:'scheduled',task:'api_feed_cleanup'});}finally{feedCleanup.release();}
        const reminderCleanup=subrequestBudget(env.DB,accountFetch,REMINDER_LOG_CLEANUP_BUDGET).reserve(REMINDER_LOG_CLEANUP_BUDGET);
        try{await cleanupReminderLog(reminderCleanup.db,now());}catch(error){logUnexpected(error,{where:'scheduled',task:'reminder_log_cleanup'});}finally{reminderCleanup.release();}
        return result;
      }
      // Unknown/manual invocations preserve reminders and never admit deletion.
      // Log only the category, not an untrusted controller value.
      if(controller?.cron!=='* * * * *')console.warn(JSON.stringify({event:'scheduled_cron_fallback',reason:controller?.cron==null?'missing':'unknown'}));
      return runReminders(env,{now,fetcher:reminderFetch});
    })().catch(error=>{logUnexpected(error,{where:'scheduled',task:'scheduled_run'});throw error;});
    if(ctx?.waitUntil)ctx.waitUntil(work);return work;
  }, async fetch(request, env, ctx) {
    let response, own = false, loginPage = false, renewedCookie = null;
    try {
      const url = new URL(request.url), pathname = url.pathname;
      // These handlers answer their own errors; log anything that still escapes, unchanged.
      const escaped=where=>error=>{logUnexpected(error,{request,where});throw error;};
      if(OAUTH_PATHS.includes(pathname))return oauth(request,env).catch(escaped('oauth_escape'));
      const defer=work=>ctx?.waitUntil?void ctx.waitUntil(work):work;
      // Garmin push: API host, before and independent of the API switch.
      if(garmin.enabled&&url.hostname===API_HOST&&pathname.startsWith('/garmin/push/'))return await handleGarminPush(request,env,{now,defer});
      // Intervals.icu webhooks (193a): API host, outside the Access gate, independent of the API switch.
      if(intervals.enabled&&url.hostname===API_HOST&&pathname===INTERVALS_WEBHOOK_PATH)return await handleIntervalsWebhook(request,env,{now,defer,fetcher:intervals.fetcher});
      if(url.hostname===API_HOST)return apiReader(request,env).catch(escaped('api_escape'));
      own = authMode(env) === 'own';
      // Public shell/login resources stay public, but a valid signed-in reader
      // still counts as use. API/root authentication below records its own use.
      if(own&&!pathname.startsWith('/api/')&&!['/','/index.html'].includes(pathname)&&
        (request.headers.get('Cookie')??'').split(';').some(part=>part.trim().startsWith(SESSION_COOKIE+'='))){
        try{await ownIdentity(request,env,now(),false);}catch(error){if(!(error instanceof HttpError)||error.status!==401)throw error;}
      }
      if(garmin.enabled&&pathname==='/garmin/callback'){
        // Garmin's redirect back: the same signed-in person (session cookie is SameSite=Lax).
        const identity=own?await ownIdentity(request,env,now()):{email:verifiedEmail(await authenticate(request,env))};
        renewedCookie=identity.cookie??null;
        const user=own?identity:await first(env.DB,'SELECT user_id FROM users WHERE email=?',identity.email);
        if(!user)throw signedOut();
        if(!own)await activityStatement(env.DB,now(),'user_id=?',user.user_id).run();
        if (user.user_id === REVIEWER_ID) refuseDemo(DEMO_CONNECTION_MESSAGE, 'demo_connections');
        response=await finishConnect({request,db:env.DB,uid:user.user_id,env,at:now(),sessionHash:own?await sessionDigest(request):'access:'+user.user_id,fetcher:garmin.fetcher,wait:garmin.wait});
      } else if(intervals.enabled&&pathname==='/intervals/callback'){
        // Intervals.icu's redirect back: the same signed-in person, as for Garmin.
        const identity=own?await ownIdentity(request,env,now()):{email:verifiedEmail(await authenticate(request,env))};
        renewedCookie=identity.cookie??null;
        const user=own?identity:await first(env.DB,'SELECT user_id FROM users WHERE email=?',identity.email);
        if(!user)throw signedOut();
        if(!own)await activityStatement(env.DB,now(),'user_id=?',user.user_id).run();
        if (user.user_id === REVIEWER_ID) refuseDemo(DEMO_CONNECTION_MESSAGE, 'demo_connections');
        response=await finishIntervalsConnect({request,db:env.DB,uid:user.user_id,env,at:now(),now,sessionHash:own?await sessionDigest(request):'access:'+user.user_id,fetcher:intervals.fetcher,defer});
      } else if(own&&pathname==='/account-undo'){
        if(request.method!=='GET')fail(405,'Method not allowed.','method_not_allowed');
        response=new Response(undoDocument(),{headers:{'Content-Type':'text/html; charset=utf-8'}});
      } else if(own&&pathname==='/api/account-undo'){
        if(request.method!=='POST')fail(405,'Method not allowed.','method_not_allowed');
        if((request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin)||request.headers.get('Sec-Fetch-Site')==='cross-site')fail(403,'Cross-origin writes are not allowed.','cross_origin');
        if(!request.headers.get('Content-Type')?.startsWith('application/json'))fail(415,'Use application/json.','json_required');
        const raw=await request.text();if(raw.length>16384)fail(413,'Request too large.','too_large');
        let body;try{body=JSON.parse(raw);}catch{fail(400,'Invalid JSON.','invalid_json');}
        authContext(request,body);
        const result=await undoEmailApi({request,db:env.DB,body,now});response=json(result);
        if(result.state==='restored')response.headers.set('Set-Cookie',sessionCookie());
      } else if (!own) {
        const email = verifiedEmail(await authenticate(request, env));
        if(env.DB)await activityStatement(env.DB,now(),'email=?',email).run();
        response = pathname.startsWith('/api/') ? await appHandler(request, env, email, now, null, supportFetch, coachFetch,accountFetch,defer,apiEnabled,garmin,intervals,combinationEnabled)
          : env.ASSETS ? await env.ASSETS.fetch(request) : new Response('Static assets unavailable', { status: 503 });
      } else if (pathname.startsWith('/api/auth/')) {
        const raw=await request.clone().text();let authBody;
        if(raw.length<=16384)try{authBody=JSON.parse(raw);}catch{/* The login handler reports invalid JSON. */}
        authContext(request,authBody);
        if(pathname.endsWith('/request-code')&&request.headers.has('Cookie')){
          try{await ownIdentity(request,env,now(),false);}catch(error){if(!(error instanceof HttpError)||error.status!==401)throw error;}
        }
        response = await loginApi(request, env, now(), loginFetch,defer);
      } else if (pathname.startsWith('/api/')) {
        const identity = await ownIdentity(request, env, now());
        renewedCookie = identity.cookie;
        response = await appHandler(request, env, identity.email, now, identity.user_id, supportFetch, coachFetch,accountFetch,defer,apiEnabled,garmin,intervals,combinationEnabled);
      } else if (pathname === '/login') {
        if (request.method !== 'GET') fail(405, 'Method not allowed.', 'method_not_allowed');
        loginPage = true;
        response = new Response(loginDocument(env.TURNSTILE_SITE_KEY ?? ''), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      } else {
        if (!['GET','HEAD'].includes(request.method)) fail(405, 'Method not allowed.', 'method_not_allowed');
        if (pathname === '/' || pathname === '/index.html') {
          try { await ownIdentity(request, env, now(), false); }
          catch (error) {
            if (!(error instanceof HttpError) || error.status !== 401) throw error;
            response = new Response(null, { status: 303, headers: { Location: '/login' } });
          }
        } else if (!shellPath(request.url,url.origin) && !['/sw.js','/login.js','/lib/login-ui.js'].includes(pathname)) fail(404, 'Not found.', 'not_found');
        response ??= env.ASSETS ? await env.ASSETS.fetch(request) : new Response('Static assets unavailable', { status: 503 });
      }
    } catch (e) {
      if (!(e instanceof HttpError)) logUnexpected(e, { request, where: 'app' });
      response = json({ error: e instanceof HttpError ? e.message : 'Request could not be completed.',...(e instanceof HttpError&&e.code?{code:e.code}:{}),...(e instanceof HttpError&&e.demo_code?{demo_code:e.demo_code}:{}) }, e instanceof HttpError ? e.status : 500);
    }
    const headers = new Headers(response.headers);
    if (renewedCookie && !headers.has('Set-Cookie')) headers.set('Set-Cookie', renewedCookie);
    headers.delete('X-Peakfade-Shell');
    headers.delete('Strict-Transport-Security');
    headers.set('Cache-Control', 'no-store');
    const url = new URL(request.url), path = shellPath(request.url, url.origin);
    if (request.method === 'GET' && response.status === 200 && !response.redirected &&
        !headers.has('Set-Cookie') && path && shellType(path, headers.get('Content-Type') ?? '')) headers.set('X-Peakfade-Shell', SHELL_VERSION);
    if (['/sw.js', '/lib/shell-cache-classic.js'].includes(url.pathname) && response.status === 200) {
      headers.set('Content-Type', 'text/javascript; charset=utf-8');
      headers.set('Cache-Control', 'no-cache');
    }
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'none'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; manifest-src 'self'; worker-src 'self'");
    if (loginPage) headers.set('Content-Security-Policy', headers.get('Content-Security-Policy')
      .replace("script-src 'self'", "script-src 'self' https://challenges.cloudflare.com")
      .replace("frame-src 'none'", 'frame-src https://challenges.cloudflare.com'));
    return new Response(response.body, { status: response.status, headers });
  } };
}
export default createApp();
