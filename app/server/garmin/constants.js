// Garmin-specific names: endpoint URLs, permission names, summary type keys
// and the kept fields of each summary. Kept in this one file (with mapping.js)
// so it can be held out of the public source if Garmin asks. Garmin's push
// source IP ranges are never in the code: they come from GARMIN_PUSH_IP_RANGES.
export const GARMIN_URLS=Object.freeze({
  authorize:'https://connect.garmin.com/oauth2Confirm',
  token:'https://diauth.garmin.com/di-oauth2-service/oauth/token',
  userId:'https://apis.garmin.com/partner-gateway/rest/user/id',
  permissions:'https://apis.garmin.com/partner-gateway/rest/user/permissions',
  registration:'https://apis.garmin.com/partner-gateway/rest/user/registration',
});
export const GARMIN_REDIRECT_URI='https://app.peakfade.com/garmin/callback';
export const PERMISSION=Object.freeze({health:'HEALTH_EXPORT',cycle:'MCT_EXPORT'});
// Push path segment -> body key. One endpoint URL per type in Garmin's tool.
export const PUSH_TYPES=Object.freeze({dailies:'dailies',sleeps:'sleeps',hrv:'hrv',bodyComps:'bodyComps',mct:'mct',
  deregistrations:'deregistrations',permissions:'userPermissionsChange'});
export const SUMMARY_TYPES=Object.freeze(['dailies','sleeps','hrv','bodyComps','mct']);
export const SUMMARY_PERMISSION=Object.freeze({dailies:'health',sleeps:'health',hrv:'health',bodyComps:'health',mct:'cycle'});
// Only these fields are ever stored, even for the few minutes before processing.
// Steps, calories, stress, sleep stages and score, 5-minute HRV values, body
// composition, fertile window, countdowns, predictions, glucose and weight-goal
// inputs are dropped at the door.
export const KEPT_FIELDS=Object.freeze({
  dailies:Object.freeze(['calendarDate','restingHeartRateInBeatsPerMinute']),
  sleeps:Object.freeze(['calendarDate','durationInSeconds','startTimeInSeconds','startTimeOffsetInSeconds','validation']),
  hrv:Object.freeze(['calendarDate','lastNightAvg']),
  bodyComps:Object.freeze(['measurementTimeInSeconds','measurementTimeOffsetInSeconds','weightInGrams']),
  mct:Object.freeze(['periodStartDate','dayInCycle','periodLength','currentPhaseType','isPredictedCycle','lastUpdatedTimeInSeconds','pregnancySnapshot']),
});
// From the pregnancy snapshot only the due date (and whether one exists) is kept.
export const PREGNANCY_KEPT=Object.freeze(['dueDate']);
// The one sleep validation value that is not used: the watch was not worn.
// Every other value, known or not, is accepted and counted in the stats.
export const SLEEP_NOT_USABLE=Object.freeze(['OFF_WRIST']);
// Garmin phase values with their display labels. MENSTRUAL and the trimesters
// come from Garmin's documents; LUTEAL is Daniel's 70a example; FOLLICULAR and
// OVULATION are the other phases Garmin Connect shows publicly. Any other value
// is shown as Garmin's own word in readable form, never hidden or guessed.
export const PHASE_LABELS=Object.freeze({MENSTRUAL:'Menstrual',FOLLICULAR:'Follicular',OVULATION:'Ovulation',LUTEAL:'Luteal',
  FIRST_TRIMESTER:'First trimester',SECOND_TRIMESTER:'Second trimester',THIRD_TRIMESTER:'Third trimester'});
export const PERIOD_PHASE='MENSTRUAL';
