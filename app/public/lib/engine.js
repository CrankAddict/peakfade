// Times are epoch milliseconds; PK parameters and internal durations are hours.
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export function validatePK(pk) {
  const { halfLife, tmax, F = 1 } = pk;
  if (![halfLife, tmax, F].every(Number.isFinite) || halfLife < 0.01 || halfLife > 876000 ||
      tmax < 0.000001 || tmax >= halfLife / Math.LN2 || F <= 0 || F > 1) {
    throw new RangeError('PK requires half-life 0.01–876000 h, peak > 0 and below half-life / ln(2), and 0 < F ≤ 1.');
  }
  return { halfLife, tmax, F };
}
export function solveKa(halfLife, tmax) {
  validatePK({ halfLife, tmax });
  const ke = Math.LN2 / halfLife;
  const target = ke * tmax;
  const ratio = q => q === 0 ? 1 : Math.log1p(q) / q;
  let low = 0, high = 1;
  while (ratio(high) > target) high *= 2;
  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2;
    if (ratio(mid) > target) low = mid; else high = mid;
  }
  // Keep the two representable rates distinct even at the floating-point
  // boundary where a valid tmax rounds to ke*tmax == 1.
  return Math.max(ke * (1 + Number.EPSILON), ke * (1 + (low + high) / 2));
}
export function rates(pk) {
  const valid = validatePK(pk);
  return { ...valid, ke: Math.LN2 / valid.halfLife, ka: solveKa(valid.halfLife, valid.tmax) };
}
function amount(dose, hours, p) {
  if (hours <= 0) return 0;
  return dose * p.F * p.ka / (p.ka - p.ke) * Math.exp(-p.ke * hours) * -Math.expm1(-(p.ka - p.ke) * hours);
}
export function doseLevel(dose, hours, pk) {
  if (!Number.isFinite(dose) || dose <= 0 || !Number.isFinite(hours)) throw new RangeError('Invalid dose or duration.');
  return amount(dose, hours, rates(pk));
}
export function levelAt(jabs, substance, time, pk) {
  if (!Number.isFinite(time)) throw new RangeError('Invalid time.');
  const p = rates(pk);
  return jabs.reduce((sum, jab) => jab.substance === substance && jab.at <= time
    ? sum + amount(jab.dose, (time - jab.at) / HOUR, p) : sum, 0);
}
// Integral of the single-dose model from age 0 to h, per unit absorbed dose.
// Use the series near zero to retain small positive areas even when ka ~= ke.
function initialArea(h, { ke, ka }) {
  const u = ke * h, v = (ka - ke) * h;
  const remaining = Math.exp(-u);
  // 1 - (1 + u) exp(-u), and 1 - (1 - exp(-v)) / v.
  const first = u < 0.001 ? u*u*(1/2 + u*(-1/3 + u*(1/8 - u/30)))
    : -Math.expm1(-u) - u*remaining;
  const second = v < 0.001 ? v*(1/2 + v*(-1/6 + v*(1/24 - v/120)))
    : 1 + Math.expm1(-v)/v;
  return (first + u*remaining*second) / ke;
}
function averageWithRates(jabs, id, time, p) {
  const week = 168;
  let total = 0;
  for (const j of jabs) {
    if (j.substance !== id || j.at >= time) continue;
    const age = (time - j.at) / HOUR, h = Math.min(week, age), start = age - h;
    // Amount already in the body at start decays over h. Unabsorbed drug at
    // start contributes a fresh single-dose integral over the same interval.
    const carry = amount(j.dose, start, p) * (-Math.expm1(-p.ke*h) / p.ke);
    total += carry/week + j.dose*p.F*Math.exp(-p.ka*start)*(initialArea(h, p)/week);
  }
  return total;
}
export function sevenDayAverage(jabs, substance, time, pk) {
  if (!Number.isFinite(time)) throw new RangeError('Invalid time.');
  return averageWithRates(jabs, substance, time, rates(pk));
}
export function sampleSeries(jabs, substances, start, end, points = 241, average = false) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isInteger(points) || points < 2 || points > 10001) throw new RangeError('Invalid sample range.');
  const prepared = substances.map(s => ({ ...s, pk: rates(s) }));
  return Array.from({ length: points }, (_, i) => {
    const time = start + (end - start) * i / (points - 1);
    return { time, levels: Object.fromEntries(prepared.map(s => [s.id, jabs.reduce((sum, j) =>
      j.substance === s.id && j.at <= time ? sum + amount(j.dose, (time - j.at) / HOUR, s.pk) : sum, 0)])),
      ...(average ? {averages:Object.fromEntries(prepared.map(s => [s.id, averageWithRates(jabs, s.id, time, s.pk)]))} : {}) };
  });
}
export function lastJab(jabs, substance, time) {
  return jabs.filter(j => j.substance === substance && j.at <= time).sort((a, b) => b.at - a.at)[0] ?? null;
}
export function timeSinceLast(jabs, substance, time) {
  const jab = lastJab(jabs, substance, time);
  return jab ? time - jab.at : null;
}
// Peak of the residual + latest jab(s), from the latest jab onward, with no more doses.
// All jabs for a substance use that user's CURRENT PK, including historical views.
export function peakAfterLast(jabs, substance, time, pk) {
  const last = lastJab(jabs, substance, time);
  if (!last) return null;
  const p = rates(pk);
  let slow = 0, fastMinusSlow = 0;
  const history = jabs.filter(j => j.substance === substance && j.at <= last.at);
  for (const j of history) {
    const age = (last.at - j.at) / HOUR;
    const residual = j.dose * Math.exp(-p.ke * age);
    slow += residual;
    fastMinusSlow += residual * Math.expm1(-(p.ka - p.ke) * age);
  }
  const hours = Math.max(0, (Math.log1p((p.ka - p.ke) / p.ke) + Math.log1p(fastMinusSlow / slow)) / (p.ka - p.ke));
  const at = last.at + hours * HOUR;
  return { at, level: levelAt(history, substance, at, pk), lastAt: last.at };
}
export function summary(jabs, substance, time, pk) {
  const peak = peakAfterLast(jabs, substance, time, pk);
  const level = levelAt(jabs, substance, time, pk);
  if (!peak) return { level, peak: null, percent: null, since: null, daysBelow10: null };
  const history = jabs.filter(j => j.at <= time);
  const threshold = peak.level * 0.1;
  let lo = Math.max(time, peak.at), hi = lo + pk.halfLife * HOUR;
  if (levelAt(history, substance, lo, pk) > threshold) {
    while (levelAt(history, substance, hi, pk) > threshold) hi += (hi - lo) * 2;
    for (let i = 0; i < 70; i++) {
      const mid = (lo + hi) / 2;
      if (levelAt(history, substance, mid, pk) > threshold) lo = mid; else hi = mid;
    }
  } else hi = lo;
  return { level, peak, percent: peak.level ? 100 * level / peak.level : null,
    since: time - peak.lastAt, daysBelow10: Math.max(0, (hi - time) / DAY) };
}
