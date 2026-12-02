// Messages the app shows for an error by its code. Server sentences follow in their own round.
export const ERRORS=Object.freeze({
  'errors.editTime':'Use a time no later than now.',
  'errors.futureLog':"That's in the future. Log a dose once you've taken it. To plan one, use <plan>Plan</plan>.",
  'errors.keyPermission':'Choose at least one permission.',
  'errors.laterDoses.count':'Use up to 100 later doses.',
  'errors.laterDoses.date':'Choose a date for each later dose.',
  'errors.laterDoses.different':'Use a different date for each dose.',
  'errors.laterDoses.dose':'Enter a positive dose for each date.',
  'errors.laterDoses.start':'Choose dates on or after the start date for later doses.',
  'errors.metric.changed':'Measurements changed. Reload Wellness before saving.',
  'errors.metric.hrvType':'The Manual source uses a different HRV type. Keep that type or contact Support.',
  'errors.metric.identity':'The date or time zone changed. Reload Wellness before editing.',
  'errors.metric.manualExists':'A Manual value is already saved for this day. Edit it in Wellness.',
});
