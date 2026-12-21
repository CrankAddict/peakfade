import { escapeHTML } from './chart.js';
import { english } from './i18n/translator.js';
// i18n-3-9: the load, offline and signed-out states and refusals say their words through the catalog
// (shell.session.*), in the translator passed as i18n; without one they are English, and so are these exports.
// i18n-4-1: also the consent-required refusal (shell.consent.required). Not here: "The selected view changed.", which no
// screen shows (every caller drops an error marked stale).
export const SIGNED_OUT = english.t('shell.session.signedOut');
export const COLD_OFFLINE = english.t('shell.session.coldOffline');
// i18n-4-2: a refusal the app shows as given (an error's message) is said by its code where the app knows it: the
// server's code (its response's code field, auth.js HttpError) or a shared check's (time.js, planner.js, jab-flow.js,
// decimal.js, logs.js). The catalog holds the same English as the server; an unknown code, or none, shows the message.
// A key with values is [key, values]. Not here: future_log, which the dose form shows with its link (jab-controller.js);
// demo_restricted, whose sentence depends on the screen (support-ui.js, account-email-ui.js); and COACH_CONTEXT_UNAVAILABLE,
// whose server sentence has no final period where the app's own has one (REPORT: left as it is).
// i18n-4-2b: also the refusals of the screens with their own error path (Logbook forms, Keys, Coaching, Reminders, Garmin,
// Intervals.icu, the medication form, Wellness and measurements, delete data, link doses, check-ins, history filters, a
// coach's reads). The measurement API's codes come as metric_<code> with its words as the server sends them (worker.js),
// apart from the app's own names. COACH_CONTEXT_UNAVAILABLE is said by its code now that its sentence has its period (95c);
// demo_restricted by the screen's own key (own) or by the server's demo_code (DEMO_ERRORS).
const SERVER_ERRORS = Object.freeze({
  account_email_unconfigured:'errors.server.accountEmailUnconfigured',account_own_sign_in:'errors.server.accountOwnSignIn',
  account_paused:'errors.server.accountPaused',account_too_many:'errors.server.accountTooMany',builtin_effect:'errors.server.builtinEffect',
  choose_dose_and_time:'errors.server.chooseDoseAndTime',choose_dose_unit:'errors.server.chooseDoseUnit',choose_occurrence_action:'errors.server.chooseOccurrenceAction',
  choose_phase:'errors.server.choosePhase',choose_plan_to_replace:'errors.server.choosePlanToReplace',choose_route:'errors.server.chooseRoute',
  choose_setup_units:'errors.server.chooseSetupUnits',choose_weight_unit:'errors.server.chooseWeightUnit',code_invalid:'errors.server.codeInvalid',
  code_send_failed:'errors.server.codeSendFailed',consent_changed:'errors.server.consentChanged',consent_unticked:'errors.server.consentUnticked',
  context_selectors:'errors.server.contextSelectors',cross_origin:'errors.server.crossOrigin',current_plan_changed:'errors.server.currentPlanChanged',
  demo_not_ready:'errors.server.demoNotReady',demo_sign_in:'errors.server.demoSignIn',dose_not_found:'errors.server.doseNotFound',
  dose_unit_locked:'errors.server.doseUnitLocked',dose_unit_mismatch:'errors.server.doseUnitMismatch',email_auth_unconfigured:'errors.server.emailAuthUnconfigured',
  email_invalid:'errors.server.emailInvalid',email_not_approved:'errors.server.emailNotApproved',entry_not_found:'errors.server.entryNotFound',
  export_not_found:'errors.server.exportNotFound',
  iana_time_zone:'errors.check.timezone',iana_timezone:'errors.check.timezone',instant_before_now:'errors.server.instantBeforeNow',
  invalid_account_action:'errors.server.invalidAccountAction',invalid_action:'errors.server.invalidAction',invalid_active:'errors.server.invalidActive',
  invalid_average:'errors.server.invalidAverage',invalid_checkin_id:'errors.server.invalidCheckinId',invalid_datetime:'errors.server.invalidDatetime',
  invalid_dose:'errors.server.invalidDose',invalid_effect_name:'errors.server.invalidEffectName',invalid_fields:'errors.server.invalidFields',
  invalid_json:'errors.server.invalidJson',invalid_local_time:'errors.server.invalidLocalTime',invalid_medication:'errors.server.invalidMedication',
  invalid_medication_name:'errors.server.invalidMedicationName',invalid_notes:'errors.server.invalidNotes',invalid_pain:'errors.server.invalidPain',
  invalid_setup_fields:'errors.server.invalidSetupFields',invalid_site:'errors.server.invalidSite',invalid_site_name:'errors.server.invalidSiteName',
  invalid_site_order:'errors.server.invalidSiteOrder',invalid_theme:'errors.server.invalidTheme',invalid_time_settings:'errors.server.invalidTimeSettings',
  invalid_timezone:'errors.check.timezone',json_required:'errors.server.jsonRequired',local_time_missing:'errors.server.localTimeMissing',
  login_changed:'errors.server.loginChanged',login_check:'shell.login.error.checkFirst',login_check_unavailable:'errors.server.loginCheckUnavailable',
  login_too_many:'errors.server.loginTooMany',login_wait_minute:'errors.server.loginWaitMinute',medication_in_use:'errors.server.medicationInUse',
  medication_not_found:'errors.server.medicationNotFound',method_not_allowed:'errors.server.methodNotAllowed',move_within_revision:'errors.server.moveWithinRevision',
  no_database:'errors.server.noDatabase',no_permission:'errors.keyPermission',not_found:'errors.server.notFound',note_coach_only:'errors.server.noteCoachOnly',
  note_line:'errors.server.noteLine',note_plain:'errors.server.notePlain',note_unchanged:'errors.server.noteUnchanged',occurrence_linked:'errors.server.occurrenceLinked',
  occurrence_linked_edit:'errors.server.occurrenceLinkedEdit',occurrence_not_found:'errors.server.occurrenceNotFound',occurrence_reset_first:'errors.server.occurrenceResetFirst',
  oral_pain:'errors.server.oralPain',oral_site:'errors.server.oralSite',other_supplies_changed:'errors.server.otherSuppliesChanged',
  other_supply_active:'errors.server.otherSupplyActive',other_supply_once:'errors.server.otherSupplyOnce',pk_incomplete:'errors.server.pkIncomplete',
  plan_changed_editing:'errors.server.planChangedEditing',plan_changed_logging:'errors.server.planChangedLogging',plan_changed_saving:'errors.server.planChangedSaving',
  plan_item_ended:'errors.server.planItemEnded',plan_item_not_found:'errors.server.planItemNotFound',plan_not_found:'errors.server.planNotFound',
  planned_fields:'errors.server.plannedFields',planned_supplies:'errors.server.plannedSupplies',reload_shared:'errors.server.reloadShared',
  replacement_date:'errors.server.replacementDate',replacement_needs_repeat:'errors.server.replacementNeedsRepeat',
  request_used:'errors.server.requestUsed',revision_ended:'errors.server.revisionEnded',revision_ended_replacement:'errors.server.revisionEndedReplacement',
  route_in_use:'errors.server.routeInUse',setup_weight:'errors.server.setupWeight',sign_in_unconfigured:'errors.server.signInUnconfigured',
  signed_out:'shell.session.signedOut',site_not_found:'errors.server.siteNotFound',substance_not_found:'errors.server.substanceNotFound',
  supply_not_found:'errors.server.supplyNotFound',support_details_choice:'errors.server.supportDetailsChoice',support_details_invalid:'errors.server.supportDetailsInvalid',
  support_details_unselected:'errors.server.supportDetailsUnselected',support_limited:'errors.server.supportLimited',support_long:'settings.support.problem.long',
  support_not_found:'errors.server.supportNotFound',support_null:'settings.support.problem.null',support_reference_invalid:'errors.server.supportReferenceInvalid',
  support_reference_used:'errors.server.supportReferenceUsed',support_short:'settings.support.problem.short',support_topic:'settings.support.problem.topic',
  too_large:'errors.server.tooLarge',unknown_fields:'errors.server.unknownFields',unknown_operation:'errors.server.unknownOperation',unknown_source:'errors.server.unknownSource',
  edit_time:'errors.editTime',weight_range:['common.amount.weight',{min:20,max:400,unit:'kg'}],
  CONSENT_REQUIRED:'shell.consent.required',COACH_ACTION_DENIED:'coach.context.notAvailable',COACH_STATE_CHANGED:'errors.server.sharedChanged',
  // The shared checks' codes, for the same sentence from the app's own check or from the server's.
  invalid_date:'errors.check.date',time_12:'errors.check.time12',time_24:'errors.check.time24',clock_gap:'errors.check.clockGap',clock_repeated:'errors.check.clockRepeated',
  plan_fields:'errors.plan.fields',plan_medication:'errors.plan.medication',plan_rule:'errors.plan.rule',plan_dates:'errors.plan.dates',plan_time:'errors.plan.time',
  plan_timezone:'errors.check.timezone',plan_dose:'errors.plan.dose',plan_count:'errors.plan.count',plan_interval:'errors.plan.interval',
  plan_interval_missing:'errors.plan.intervalMissing',plan_fold:'errors.plan.fold',plan_weekdays:'errors.plan.weekdays',plan_weekday:'errors.plan.weekday',
  plan_single_dates:'errors.plan.singleDates',plan_single_date:'errors.plan.singleDate',plan_steps:'errors.plan.steps',plan_window:'errors.plan.window',
  dose_instant:'errors.dose.instant',dose_repeat:'errors.dose.repeat',dose_planned_after_now:'errors.dose.plannedAfterNow',dose_repeat_start:'errors.dose.repeatStart',
  price_currency:'errors.price.currency',price_amount:'errors.price.amount',price_currency_missing:'errors.price.currencyMissing',
  height_range:['common.amount.height',{min:100,max:250,unit:'cm'}],height_feet_range:['common.amount.heightFeet',{min:'3 ft 4 in',max:'8 ft 2 in'}],
  goal_weight_range:['common.amount.goalWeight',{min:20,max:400,unit:'kg'}],inches_range:'common.amount.inches',feet_whole:'errors.profile.feetInches',
  weight_start:'errors.profile.weightStart',cycle_count:'errors.check.cycles',log_filter:'errors.check.logFilter',log_date:'errors.check.chooseDate',
  log_batch:'errors.check.batch',log_month:'errors.check.month',
  // i18n-4-2b. The Logbook forms (logs-api.js), with supplies and price.
  instant_range:'errors.server.instantRange',invalid_supplies:'errors.server.invalidSupplies',supply_item_not_found:'errors.server.supplyItemNotFound',
  supply_item_kind:'errors.server.supplyItemKind',supply_item_active:'errors.server.supplyItemActive',check_ins_moved:'errors.server.checkInsMoved',
  supply_mark_empty:'errors.server.supplyMarkEmpty',builtin_effect_kept:'errors.server.builtinEffectKept',date_not_future:'errors.server.dateNotFuture',
  same_local_day:'errors.server.sameLocalDay',manual_weight_only:'errors.server.manualWeightOnly',invalid_effect:'errors.server.invalidEffect',
  choose_active_effect:'errors.server.chooseActiveEffect',choose_severity:'errors.server.chooseSeverity',how_many_adding:'errors.server.howManyAdding',
  how_many_range:'errors.server.howManyRange',invalid_supply_type:'errors.server.invalidSupplyType',invalid_supply_active:'errors.server.invalidSupplyActive',other_supply_pieces:'errors.server.otherSupplyPieces',
  pieces_other_only:'errors.server.piecesOtherOnly',other_supply_linked:'errors.server.otherSupplyLinked',iu_supply_kind:'errors.server.iuSupplyKind',
  supply_unit_mismatch:'errors.server.supplyUnitMismatch',medication_linked:'errors.server.medicationLinked',first_used_date:'errors.server.firstUsedDate',
  invalid_pieces:'errors.server.invalidPieces',pieces_whole:'errors.server.piecesWhole',pack_no_fluid:'errors.server.packNoFluid',
  invalid_tablets_per_pack:'errors.server.invalidTabletsPerPack',tablets_whole:'errors.server.tabletsWhole',invalid_mg_per_tablet:'errors.server.invalidMgPerTablet',
  invalid_total_medication:'errors.server.invalidTotalMedication',pack_total:'errors.server.packTotal',tablet_fields_packs:'errors.server.tabletFieldsPacks',
  invalid_total_fluid:'errors.server.invalidTotalFluid',strength_positive:'errors.server.strengthPositive',invalid_name:'errors.server.invalidName',
  price_supplies_only:'errors.server.priceSuppliesOnly',
  // dose-pens-1 (Glemway/CagriSema step 10): a CagriSema or Glemway supply's pens (logs-api.js, link-jabs.js).
  pens_combination_only:'errors.server.pensCombinationOnly',combination_pen_type:'errors.server.combinationPenType',combination_pen_fields:'errors.server.combinationPenFields',
  pens_range:'errors.server.pensRange',mg_per_pen_range:'errors.server.mgPerPenRange',supply_pens_below_used:'errors.server.supplyPensBelowUsed',
  supply_strength_mismatch:'errors.server.supplyStrengthMismatch',supply_pens_exceeded:'errors.server.supplyPensExceeded',
  // Keys (api-keys.js, api-access-db.js) and Coaching (coaches.js); a name field's two refusals each name the field.
  unknown_key_fields:'errors.server.unknownKeyFields',key_permissions:'errors.server.keyPermissions',unknown_key_action:'errors.server.unknownKeyAction',
  reload_version:'errors.server.reloadVersion',key_not_found:'errors.server.keyNotFound',key_not_replaceable:'errors.server.keyNotReplaceable',
  key_expired:'errors.server.keyExpired',key_no_people:'errors.server.keyNoPeople',garmin_share_choice:'errors.server.garminShareChoice',
  garmin_needs_read:'errors.server.garminNeedsRead',key_owner_session:'errors.server.keyOwnerSession',key_people:'errors.server.keyPeople',
  key_expiry_date:'errors.server.keyExpiryDate',key_expiry_past:'errors.server.keyExpiryPast',reconnect_ai:'errors.server.reconnectAi',
  key_name_plain:'errors.server.keyNamePlain',key_name_length:'errors.server.keyNameLength',access_changed:'errors.server.accessChanged',
  relationship_changed:'errors.server.relationshipChanged',relationship_not_found:'errors.server.relationshipNotFound',coach_name_plain:'errors.server.coachNamePlain',
  coach_name_length:'errors.server.coachNameLength',coach_nickname_plain:'errors.server.coachNicknamePlain',coach_nickname_length:'errors.server.coachNicknameLength',
  coach_rename_plain:'errors.server.coachRenamePlain',coach_rename_length:'errors.server.coachRenameLength',coach_planning_choice:'errors.server.coachPlanningChoice',
  relationship_self:'errors.server.relationshipSelf',invite_wait:'errors.server.inviteWait',email_delivery_unavailable:'errors.server.emailDeliveryUnavailable',
  invitation_reference:'errors.server.invitationReference',invite_self:'errors.server.inviteSelf',coach_limit:'errors.server.coachLimit',coach_api_choice:'errors.server.coachApiChoice',
  // Reminders (reminders-api.js, reminders.js validateReminders); push's device limit is server/reminders.js RUN_LIMITS.devices.
  reminder_fields:'errors.server.reminderFields',choose_on_off:'errors.server.chooseOnOff',reminder_channel:'errors.server.reminderChannel',
  reminder_lead:'errors.server.reminderLead',reminder_text:'errors.server.reminderText',push_unconfigured:'errors.server.pushUnconfigured',
  push_subscription_invalid:'errors.server.pushSubscriptionInvalid',push_devices:['errors.server.pushDevices',{count:5}],
  // Garmin and Intervals.icu (garmin/connection.js, intervals/connection.js); DELETE is the word a person types.
  garmin_consent:'errors.server.garminConsent',garmin_unavailable:'errors.server.garminUnavailable',garmin_connected:'errors.server.garminConnected',
  garmin_full:'errors.server.garminFull',garmin_changed:'errors.server.garminChanged',type_delete:['errors.server.typeDelete',{word:'DELETE'}],
  cycle_not_found:'errors.server.cycleNotFound',intervals_soon:'errors.server.intervalsSoon',intervals_consent:'errors.server.intervalsConsent',
  intervals_unavailable:'errors.server.intervalsUnavailable',intervals_connected:'errors.server.intervalsConnected',intervals_full:'errors.server.intervalsFull',
  intervals_changed:'errors.server.intervalsChanged',
  // The medication form: the Worker's PK refusal (worker.js pkInput), in plain words (104n).
  pk_range:'errors.server.pkRange',
  // Wellness and measurements: the measurement API's codes (worker.js), in the app's own sentences (104o; the API keeps its
  // words), and the measurement reads (metric-data.js).
  metric_invalid_fields:'errors.server.metricInvalidFields',metric_unknown_metric:'errors.server.metricUnknownMetric',
  metric_invalid_metric_value:'errors.server.metricInvalidMetricValue',metric_invalid_metric_unit:'errors.server.metricInvalidMetricUnit',
  metric_hrv_type_required:'errors.server.metricHrvTypeRequired',metric_invalid_measurement_date:'errors.server.metricInvalidMeasurementDate',
  metric_measurement_day_mismatch:'errors.server.metricMeasurementDayMismatch',metric_record_unavailable:'errors.server.metricRecordUnavailable',
  metric_hrv_type_conflict:'errors.server.metricHrvTypeConflict',metric_measurement_identity_changed:'errors.server.metricMeasurementIdentityChanged',
  metric_manual_metric_exists:'errors.server.metricManualMetricExists',metric_state_changed:'errors.server.metricStateChanged',
  metric_method_not_allowed:'errors.server.metricMethodNotAllowed',metric_metric_preferences_replaced:'errors.server.metricPreferencesReplaced',
  metric_source_unavailable:'errors.server.metricSourceUnavailable',measurement_filter:'errors.server.measurementFilter',
  measurement_cursor:'errors.server.measurementCursor',weight_cursor:'errors.server.weightCursor',measurement_days:'errors.server.measurementDays',
  measurement_too_many:'errors.server.measurementTooMany',measurements_changed:'errors.server.measurementsChanged',
  // Link doses (link-jabs.js), check-ins (check-ins.js), history filters (change-history.js) and a coach's reads (subject-reads.js).
  link_choose:'errors.server.linkChoose',dose_already_linked:'errors.server.doseAlreadyLinked',link_changed:'errors.server.linkChanged',
  check_in_not_found:'errors.server.checkInNotFound',check_in_reference:'errors.server.checkInReference',check_in_mode:'errors.server.checkInMode',
  check_in_values:'errors.server.checkInValues',check_in_quick_time:'errors.server.checkInQuickTime',save_reference_used:'errors.server.saveReferenceUsed',
  check_in_date:'errors.server.checkInDate',check_in_time:'errors.server.checkInTime',check_in_all_values:'errors.server.checkInAllValues',
  check_in_one_value:'errors.server.checkInOneValue',check_in_changed:'errors.server.checkInChanged',history_filter:'errors.server.historyFilter',
  history_limit:'errors.server.historyLimit',history_cursor:'errors.server.historyCursor',request_reference:'errors.server.requestReference',
  local_date_invalid:'errors.server.localDateInvalid',
  // i18n-4-3: the saved language's write path (worker.js /api/language), for the Settings > General control (round 5).
  language_unsupported:'errors.server.languageUnsupported',
  // 95c: the shared view's "no longer available", the app's own sentence.
  COACH_CONTEXT_UNAVAILABLE:'coach.context.noAccess',
  // dose-enable-1: the refusal an app window without APP_CAPABILITIES gets (server/combination.js); this app sends them.
  app_update_required:'errors.server.appUpdateRequired',
});
// dose-enable-1 (Glemway/CagriSema step 12, PLAN CP13): what this app can show, sent on every /api call. combination-1: a
// CagriSema or Glemway record (two ingredients in one dose). The Worker answers a window without it 409 app_update_required
// for an account or shared person with such records, and for a write of either product (server/combination.js).
export const APP_CAPABILITIES = 'combination-1';
const CAPABILITY_HEADERS = Object.freeze({ 'X-Peakfade-Capabilities': APP_CAPABILITIES });
// The codes and their catalog keys, for the checks that hold the server's English equal to the catalog.
export const ERROR_KEYS = SERVER_ERRORS;
// i18n-4-2b: demo_restricted has one sentence per screen; the server names it with demo_code (reviewer.js refuseDemo).
// The public API keeps {code, message}, so its words are unchanged.
const DEMO_ERRORS = Object.freeze({demo_shared:'errors.server.demoShared',demo_account_email:'errors.server.demoAccountEmail',demo_support:'errors.server.demoSupport',
  demo_coaching:'errors.server.demoCoaching',demo_connections:'errors.server.demoConnections',demo_invited:'errors.server.demoInvited',demo_delete:'errors.server.demoDelete',
  demo_push_only:'errors.server.demoPushOnly'});
export const DEMO_KEYS = DEMO_ERRORS;
// own: a screen's own keys for codes whose words depend on the screen (demo_restricted).
export function errorText(error, { t } = english, own = {}) {
  const code = error?.code ?? '', demo = code === 'demo_restricted' && Object.hasOwn(DEMO_ERRORS, error?.demo_code ?? '') ? DEMO_ERRORS[error.demo_code] : null;
  const entry = Object.hasOwn(own, code) ? own[code] : demo ?? (Object.hasOwn(SERVER_ERRORS, code) ? SERVER_ERRORS[code] : null);
  if (!entry) return String(error?.message ?? '');
  const [key, values = {}] = Array.isArray(entry) ? entry : [entry];
  return t(key, values);
}
// Local reading/navigation can use an already loaded app without another API
// call. Report a visible human action once per UTC day through an existing
// own-account read route. Failed requests retry only on another action.
export function createActivityReporter({fetch,now=Date.now,ready=()=>true,visible=()=>true}) {
  let sentDay=null,pending=false,retryAt=0;
  return async()=>{
    const at=now(),day=Math.floor(at/86400000);
    if(!ready()||!visible()||pending||sentDay===day||at<retryAt)return;
    pending=true;retryAt=at+60000;
    try {
      const response=await fetch('/api/coach-context',{method:'GET',credentials:'same-origin',redirect:'manual',cache:'no-store',headers:{...CAPABILITY_HEADERS}});
      if(response.ok&&!response.redirected&&response.headers.get('Content-Type')?.startsWith('application/json')&&
        (await response.json()).view_context?.id==='self')sentDay=day;
    } catch {/* A failed offline attempt never counts as durable use. */}
    finally{pending=false;}
  };
}
const STATE_KEYS = Object.freeze({ signedOut: 'shell.session.signedOut', offline: 'shell.session.offline', cold: 'shell.session.coldOffline' });
const stateKey = (status, loaded) => status === 'signed-out' ? STATE_KEYS.signedOut : loaded ? STATE_KEYS.offline : STATE_KEYS.cold;
export function appState(status, loaded = false, { t } = english) {
  return t(stateKey(status, loaded));
}
export function renderAppState(status, loaded = false, { th } = english) {
  return `<p role="status">${th(stateKey(status, loaded))}</p><button type="button" data-session-reload>${th(status === 'signed-out' ? 'shell.session.signIn' : 'shell.session.reload')}</button>`;
}
// The first screen could not load, or was not ready about 8 s after opening.
// Reload uses the same control as the session states above.
export function renderLoadError(message, { th } = english) {
  return `<section class="empty"><h1>${th('shell.session.loadTitle')}</h1><p>${escapeHTML(message)}</p><p>${th('shell.session.loadNext')}</p><button type="button" data-session-reload>${th('shell.session.reload')}</button></section>`;
}
// The 403 JSON refusals a screen shows; every other 403 signs out (decisions 96, 99 and 106).
export const REFUSALS_403 = Object.freeze(['COACH_ACTION_DENIED','demo_restricted','email_not_approved','key_owner_session','reconnect_ai','intervals_soon','cross_origin','note_coach_only']);
export function createApiClient({ fetch, onState = () => {}, now = Date.now, i18n: { t } = english }) {
  let status = 'ready', generation = 0, checking = false, lastCheck = -Infinity;
  const recoveryRead = Symbol();
  const stop = next => {
    if (status === 'consent-required' && next === 'offline') return;
    if (status !== 'signed-out') { status = next; generation++; }
    onState(status);
  };
  const blocked = () => new Error(status === 'signed-out' ? t('shell.session.signedOut') : status==='consent-required'?t('shell.consent.required'):t('shell.session.offline'));
  return {
    get status() { return status; },
    offline() { stop('offline'); },
    async recover() {
      if (status !== 'offline' || checking || now() - lastCheck < 5000) return false;
      checking = true;
      lastCheck = now();
      const attempt = generation;
      try {
        const result = await this.api('coach-context', 'GET', undefined, {
          [recoveryRead]: true, isCurrent: () => status === 'offline' && generation === attempt,
        });
        if (generation !== attempt || result?.view_context?.id !== 'self') return false;
        status = 'ready';
        onState(status);
        return true;
      } catch { return false; }
      finally { checking = false; }
    },
    async api(path, method = 'GET', body, {context,signal,isCurrent=()=>true,writeHeaders={},download=false,[recoveryRead]:probe=false}={}) {
      const started = generation;
      const allowed=()=>{
        if(probe)return status==='offline'&&generation===started;
        if(status==='ready')return generation===started;
        return status==='consent-required'&&['consent','auth/sign-out','delete-account','support'].includes(path)&&!context?.startsWith('coach:');
      };
      if (!allowed()) throw blocked();
      let response;
      try {
        response = await fetch(`/api/${path}`, { method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
          ...(signal?{signal}:{}),headers: { ...(body?{'Content-Type':'application/json'}:{}),...(context?{'X-Peakfade-Context':context}:{}),...writeHeaders,...CAPABILITY_HEADERS }, body: body ? JSON.stringify(body) : undefined });
      } catch(error) { if(!isCurrent()||started!==generation||error.name==='AbortError')throw Object.assign(new Error('The selected view changed.'),{stale:true});if(context?.startsWith('coach:'))throw new Error(t('shell.session.connectToCheck'));if(!probe)stop('offline'); throw blocked(); }
      if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
      if([403,404].includes(response.status)&&response.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')){
        const domain=await response.clone().json().catch(()=>null);
        if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
        if(response.status===403&&domain?.code==='CONSENT_REQUIRED'){
          stop('consent-required');throw Object.assign(new Error(domain.error),{status:403,code:domain.code});
        }
        // 96: Settings > Account's refusal of an address the private test has not approved (account-email.js) is the form's
        // to show, not a sign-out. 99: so are Keys' key_owner_session and reconnect_ai (api-keys.js), Intervals.icu's
        // intervals_soon for someone outside the test (intervals/connection.js) and cross_origin (worker.js, own-login.js).
        // 106: so is note_coach_only, the planning-coach note refusal (coach-notes.js). Any other 403 (no code, another
        // code, or not JSON), and every 401 and redirect, still signs out below.
        if(response.status===403&&REFUSALS_403.includes(domain?.code)||response.status===404&&domain?.code==='COACH_CONTEXT_UNAVAILABLE')
          throw Object.assign(new Error(domain.error),{status:response.status,code:domain.code,...(typeof domain.demo_code==='string'?{demo_code:domain.demo_code}:{})});
      }
      if (response.type === 'opaqueredirect' || response.type === 'opaque' || response.redirected ||
          [401, 403].includes(response.status) || (response.status >= 300 && response.status < 400) ||
          (response.ok && !(download?['application/json','text/csv']:['application/json']).some(type=>response.headers.get('Content-Type')?.toLowerCase().startsWith(type)))) {
        stop('signed-out'); throw blocked();
      }
      if (!allowed()) throw blocked();
      if(download&&response.ok){
        const blob=await response.blob();
        if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
        if(!allowed())throw blocked();
        return {blob,filename:response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]??'peakfade-data'};
      }
      let result;
      try { result = await response.json(); }
      catch (error) {
        if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
        if(context?.startsWith('coach:'))throw new Error(t('shell.session.connectToCheck'));
        if (error instanceof TypeError) { if(!probe&&generation===started)stop('offline'); throw blocked(); }
        throw new Error(t('shell.session.loadFailed'));
      }
      if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
      if (!allowed()) throw blocked();
      if (!response.ok) throw Object.assign(new Error(result.error ?? t('shell.session.saveFailed')),{status:response.status,code:result.code,...(typeof result.demo_code==='string'?{demo_code:result.demo_code}:{})});
      return result;
    },
  };
}
// Keep DOM nodes and their field values in memory. No queue or persistence.
export function lockSessionView({ document, root, dialogRoot, status, loaded, i18n = english }) {
  const banner = document.querySelector('#connection-state');
  if (banner) { banner.hidden = !loaded; banner.innerHTML = loaded ? renderAppState(status, true, i18n) : ''; }
  for (const control of document.querySelectorAll(':is(#app, #dialog-root, body > dialog[open]) :is(input, select, textarea, button)')) {
    if (!control.disabled && !control.hasAttribute('data-session-reload') && control.dataset.action !== 'close') {
      control.dataset.sessionLocked = '';
      control.disabled = true;
    }
  }
  const dialogs = dialogRoot.querySelectorAll?.('dialog[open]') ?? [dialogRoot.querySelector('dialog[open]')].filter(Boolean);
  for (const dialog of new Set([...dialogs,...(document.body?.querySelectorAll?.(':scope > dialog[open]')??[])])) {
    let state = dialog.querySelector('[data-session-state]');
    if (!state) { state = document.createElement('div'); state.dataset.sessionState = ''; state.className = 'notice'; dialog.append(state); }
    state.innerHTML = renderAppState(status, loaded, i18n);
  }
  // root is never replaced here: the currently loaded view and editor survive.
}
export function unlockSessionView(document) {
  const banner = document.querySelector('#connection-state');
  if (banner) { banner.hidden = true; banner.innerHTML = ''; }
  for (const control of document.querySelectorAll('[data-session-locked]')) {
    delete control.dataset.sessionLocked;
    control.disabled = false;
  }
  for (const notice of document.querySelectorAll('[data-session-state]')) notice.remove();
}
export function guardSessionEvent(event, status, reload) {
  if(status==='consent-required'&&event.target.closest('[data-consent-screen], [data-consent-dialog]'))return;
  if (event.type === 'click' && event.target.closest('[data-session-reload]')) {
    event.preventDefault(); event.stopImmediatePropagation(); reload(); return;
  }
  if (status === 'ready' || event.target.closest('[data-action="close"]')) return;
  event.preventDefault(); event.stopImmediatePropagation();
}
