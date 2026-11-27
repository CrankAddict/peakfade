// Intervals.icu names: endpoint URLs, the one scope Peakfade asks for and the
// wellness fields it reads (inputs/RESEARCH.md, Intervals.icu docs read 22 Nov 2026).
export const INTERVALS_URLS=Object.freeze({
  authorize:'https://intervals.icu/oauth/authorize',
  token:'https://intervals.icu/api/oauth/token',
  // Athlete id 0 in a path is the token's own athlete.
  wellness:'https://intervals.icu/api/v1/athlete/0/wellness',
  // Ends the app's access for this athlete (also stops webhooks).
  disconnect:'https://intervals.icu/api/v1/disconnect-app',
});
export const INTERVALS_REDIRECT_URI='https://app.peakfade.com/intervals/callback';
// Peakfade reads wellness values only: no activities, calendar, chats, library or settings.
export const WELLNESS_SCOPE='WELLNESS:READ';
// Only these fields of a wellness record are ever read. hrv is rMSSD and
// hrvSDNN is SDNN; sleepScore, sleepQuality, steps and the rest are ignored.
export const WELLNESS_FIELDS=Object.freeze(['id','updated','weight','restingHR','hrv','hrvSDNN','sleepSecs']);
