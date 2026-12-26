import { doseUnit, levelText } from './catalog.js';
import { sampleSeries, levelAt, sevenDayAverage, DAY } from './engine.js';
import { formatClock, formatTime, formatDay, numberFormat } from './time.js';
export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// The level graph's words (i18n-3-2). The website and the AI chart use this module, which reaches no
// catalog: the app passes `say` (its translator's t), and without one these English texts are used,
// which test/i18n.test.mjs holds equal to the catalog's.
export const LEVEL_TEXT = Object.freeze({
  'overview.graph.average': '7-day average',
  'overview.graph.averageLine': 'A thinner line shows the 7-day average for each medicine.',
  'overview.graph.averageShort': '7-day avg.',
  'overview.graph.curveLabel': 'Estimated drug amount in {unit} over time. Solid history and faded projection.',
  'overview.graph.dose': 'Dose: {dose} · {day}',
  'overview.graph.logged': 'Logged',
  'overview.graph.now': 'Now',
  'overview.graph.off': 'Off',
  'overview.graph.on': 'On',
  'overview.graph.planned': 'Planned',
  'overview.graph.plannedDose': 'Planned dose: {dose} · {day}',
  'overview.graph.plannedEstimate': 'Planned estimate',
  'overview.graph.plannedMarker': 'Planned: {name}, {dose}, {time}',
  'overview.graph.projection': 'Dashed projection',
  'overview.graph.unitIU': 'international units',
  'overview.graph.unitMg': 'milligrams',
});
const englishLevel = (key, values = {}) => LEVEL_TEXT[key].replace(/\{([a-z][A-Za-z]*)\}/g, (all, name) => Object.hasOwn(values, name) ? String(values[name]) : all);
// Presentation only. Keep the original numeric precision and the normal space width.
export const amountWithUnit = (amount, unit) => `${amount}\u00a0${unit}`;
export const mg = (amount, unit = 'mg') => amountWithUnit(amount, unit);
// Pasted weights can contain a tab or newline. Preserve the existing mg spacing rule.
export const keepAmountUnits = text => String(text ?? '').replace(
  /(\d)(?:[ \t\r\n]+(kg|lb)| +(mg|IU))\b/g,
  (_, digit, weightUnit, doseUnit) => amountWithUnit(digit, weightUnit ?? doseUnit)
);
// Existing display callers include medicine names and free-text notes.
export const keepMg = keepAmountUnits;
// Only the native tooltip needs display spacing when a pointer reaches a marker.
export function formatChartTooltip({target}) {
  if (!target.matches?.('svg circle, svg rect')) return;
  const title = target.querySelector('title');
  if (title) {
    const text = keepMg(title.textContent);
    if (text !== title.textContent) title.textContent = text;
  }
}
export const COLORS = ['var(--series-0)', 'var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];
export function chartBounds(width) { return { left: 42, right: width - 12, top: 30, bottom: 224 }; }
// Use the 175a layout tests' glyph-width estimates at the 14 px axis size.
const AXIS_EM=Object.freeze({'.':.3,',':.3,'-':.4,'+':.62,'%':.92,' ':.3,'/':.42,'(':.36,')':.36,k:.56,g:.65,w:.82,e:.6,l:.28,b:.65,i:.28,j:.28,t:.4,f:.4,r:.42,s:.55,m:.92,W:.98,M:.92}),AXIS_SIZE=14;
const axisWidth=text=>[...text].reduce((sum,c)=>sum+(AXIS_EM[c]??(/\d/.test(c)?.62:/[A-Z]/.test(c)?.75:.65)),0)*AXIS_SIZE;
export function endpointDatesFit(first, last, span) {
  return axisWidth(first) + axisWidth(' ') + axisWidth(last) <= span;
}
export function chartDateAxis(start,end,width,settings,y=250) {
  const b=chartBounds(width);
  function tick(time, text, anchor) {
    const x = b.left + (time-start)/(end-start)*(b.right-b.left), w = axisWidth(text);
    return {x, text, anchor, from:anchor==='start'?x:anchor==='end'?x-w:x-w/2, to:anchor==='start'?x+w:anchor==='end'?x:x+w/2};
  }
  function fit(makeTick) {
    for (const count of [4, 3, 2]) {
      const labels = Array.from({length:count}, (_, i) => makeTick(i, count));
      const distinct = new Set(labels.map(label => label.text)).size === count;
      if (distinct && labels.every((label,i) => !i || labels[i-1].to + AXIS_EM[' ']*AXIS_SIZE <= label.from)) return labels;
    }
  }
  const anchor = (i, count) => i === 0 ? 'start' : i === count-1 ? 'end' : 'middle';
  const day = time => formatTime(time, settings, true);
  let labels = fit((i, count) => {
    const time = start + (end-start)*i/(count-1);
    return tick(time, day(time), anchor(i,count));
  });
  // Align clocks to the local day. Each offset has its own mapping to real
  // instants on a clock-change day, including both occurrences of a folded hour.
  if (!labels && end-start < 2*DAY && day(start) === day(end)) {
    const zone = new Intl.DateTimeFormat('en-GB', {timeZone:settings.timezone, hourCycle:'h23',
      hour:'2-digit', minute:'2-digit', second:'2-digit', timeZoneName:'shortOffset'});
    const parts = time => Object.fromEntries(zone.formatToParts(time).map(p => [p.type, p.value]));
    function localOrigin(time) {
      const {hour, minute, second} = parts(time);
      return Math.floor(time/1000)*1000 - (Number(hour)*3600 + Number(minute)*60 + Number(second))*1000;
    }
    const origins = new Set([localOrigin(start), localOrigin(end)]);
    const changed = origins.size > 1;
    const points = [];
    for (const origin of origins) {
      const first = 5*Math.ceil((start-origin)/300000);
      for (let minute = first; origin+minute*60000 <= end; minute += 5) {
        const at = origin+minute*60000;
        if (!changed || localOrigin(at) === origin) points.push({minute, at});
      }
    }
    points.sort((a,c) => a.at-c.at);
    const grids = [5,10,15,20,30,60,120,180,240,360,720].map(step => points.filter(p => p.minute%step === 0));
    // First try the finest complete grid of up to four. On narrow plots a
    // denser grid may be the only one with two well-separated in-range ticks.
    const sparse = grids.filter(grid => grid.length >= 2 && grid.length <= 4);
    const dense = grids.filter(grid => grid.length > 4).reverse();
    const space = AXIS_EM[' ']*AXIS_SIZE;
    function fitClocks(grid, stacked, options) {
      const best = [[]];
      for (const {at} of grid) {
        if (!options.has(at)) {
          const clock = formatClock(at, settings), offset = changed ? parts(at).timeZoneName : '';
          const text = offset ? clock+' '+offset : clock;
          // A second-line offset uses 13 px. Both rows share the same time and anchor.
          const scale = stacked ? Math.max(1, axisWidth(offset)*13/(axisWidth(clock)*AXIS_SIZE)) : 1;
          options.set(at, ['end','middle','start'].map(anchor => {
            const {x,from,to} = tick(at, stacked ? clock : text, anchor);
            return {x, anchor, text, clock, offset, from:x+(from-x)*scale, to:x+(to-x)*scale};
          }));
        }
        // For each label count retain the layout that leaves most room on the right.
        for (let n = Math.min(4,best.length); n >= 1; n--) {
          const previous = best[n-1], left = n === 1 ? b.left : previous.at(-1).to + space;
          const label = options.get(at).find(option => option.from >= left && option.to <= b.right);
          if (label && (!best[n] || label.to < best[n].at(-1).to)) best[n] = [...previous, label];
        }
      }
      if (best.length < 3) return;
      const selected = best.at(-1);
      // Centre each selected label wherever its neighbours allow it.
      for (const [i,label] of selected.entries()) {
        const half = (label.to-label.from)/2, from = label.x-half, to = label.x+half;
        const left = i ? selected[i-1].to+space : b.left;
        const right = i+1 < selected.length ? selected[i+1].from-space : b.right;
        if (from >= left && to <= right) selected[i] = {...label, anchor:'middle', from, to};
      }
      return selected;
    }
    const inlineOptions = new Map(), stackedOptions = new Map();
    for (const grid of [...sparse, ...dense]) {
      labels = fitClocks(grid, false, inlineOptions);
      if (labels) break;
      // Keep a round grid on narrow clock-change windows by putting the offset below the clock.
      if (changed) {
        const stacked = fitClocks(grid, true, stackedOptions);
        if (stacked) return stacked.map(({x,anchor,text,clock,offset})=>
          `<text x="${x}" y="${y}" text-anchor="${anchor}" class="axis" aria-label="${escapeHTML(text)}">${escapeHTML(clock)}<tspan x="${x}" dy="15" font-size="13">${escapeHTML(offset)}</tspan></text>`).join('');
      }
    }
  }
  return (labels ?? [tick(start, day(start), 'start')]).map(({x,text,anchor})=>`<text x="${x}" y="${y}" text-anchor="${anchor}" class="axis">${escapeHTML(text)}</text>`).join('');
}
export function hitTest(x, width, start, end, jabs, substances) {
  if (!(width > 60) || !Number.isFinite(x) || !(end > start)) throw new RangeError('Invalid chart coordinates.');
  const b = chartBounds(width), fraction = Math.min(1, Math.max(0, (x - b.left) / (b.right - b.left)));
  const time = start + fraction * (end - start);
  return { time, levels: Object.fromEntries(substances.map(s => [s.id, levelAt(jabs, s.id, time, s)])) };
}
export function rangeFor(label, now, jabs) {
  const days = { '2w': 14, '1m': 30, '3m': 90 }[label];
  if (days) return { start: now - days * DAY * 0.7, end: now + days * DAY * 0.3 };
  return { start: Math.min(now - 7 * DAY, ...jabs.map(j => j.at - DAY)), end: now + 21 * DAY };
}
export function bindLevelInspection(graph, start, end, initial, paint) {
  let time = initial;
  const show = value => { time = Math.max(start, Math.min(end, value)); paint(time); };
  const point = event => {
    if (event.type === 'pointermove' && event.pointerType !== 'mouse' && !event.buttons) return;
    const rect = graph.getBoundingClientRect();
    if (rect.width > 60) show(hitTest(event.clientX - rect.left, rect.width, start, end, [], []).time);
  };
  graph.onpointerdown = graph.onpointermove = point;
  graph.onkeydown = event => {
    if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    show(time + (event.key === 'ArrowRight' ? 1 : -1) * (end - start) / 100);
  };
}
// Four intervals cover the padded peak. IU ticks use whole steps of 1, 2 or 5 times a power of ten.
function iuAxisMax(peak) {
  const target = Math.max(1, peak / 4);
  const scale = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 5, 10].find(n => n * scale >= target);
  return 4 * step * scale;
}
// The dose the readout names (D1, D3): the medicine's latest logged or planned dose at or before `time`,
// wherever that is on the graph; on a tie the logged one. A flagged jab (the Plan compare twin's) counts as planned.
function doseAt(time, jabs, planned, id) {
  let found = null;
  for (const [list, fromPlan] of [[jabs, false], [planned, true]]) {
    for (const jab of list) if (jab.substance === id && jab.at <= time && !(found && found.jab.at >= jab.at)) found = { jab, fromPlan, planned: fromPlan || !!jab.planned };
  }
  return found;
}
// The amount as the Logbook writes it (logs-ui.js): the viewer's locale, up to 3 decimals, then the unit.
const doseAmount = (dose, s, settings) => amountWithUnit(numberFormat({ maximumFractionDigits: 3 }, settings.locale).format(Number(Number(dose).toFixed(3))), doseUnit(s));
// dose-graph-1 (Glemway/CagriSema step 5): a combination dose (composition.js expandDoses gives its contributions
// `parts` and `product`) is stated as on its pen, "1.7 mg/1.7 mg", never summed; any other dose is `one` unchanged.
const paired = (one, j) => j.parts > 1 ? Array(j.parts).fill(one).join('/') : one;
// One marker per injection (Daniel 63721): a combination dose feeds two lines but is marked once, in the first of its
// lines, and named by its product. Every other dose has its marker as before, named by its substance (a line named
// "Semaglutide (CagriSema)" keeps the plain name for a Wegovy dose: substance_name).
const markerName = (j, s) => j.parts > 1 ? j.product ?? s.name : s.substance_name ?? s.name;
function firstOfEvent() {
  const seen = new Set();
  return j => { if (!(j.parts > 1)) return true; const key = j.event_id ?? `${j.at}:${j.dose}`; if (seen.has(key)) return false; seen.add(key); return true; };
}
// overview-zone-2: doseTime writes the date and time in a marker's title. Overview's names the time zone where the clocks
// differ (planner-ui.js doseTime); without one, as in the AI chart, it is the time alone.
export function renderChart({ jabs, planned = [], substances, now, start, end, width = 700, settings, crosshair = null, colors = COLORS, notes = {}, say = englishLevel, doseTime = j => formatTime(j.at, settings) }) {
  const groups = ['mg','IU'].map(unit => substances.filter(s=>doseUnit(s)===unit));
  if (groups.every(group=>group.length)) {
    return groups.map(group=>renderChart({jabs,planned,substances:group,now,start,end,width,settings,crosshair,notes,say,doseTime,
      colors:group.map(s=>colors[substances.indexOf(s)%colors.length])})).join('');
  }
  const axis=doseUnit(substances[0]),spokenUnit=say(axis==='IU'?'overview.graph.unitIU':'overview.graph.unitMg');
  const logged = jabs;
  jabs = [...jabs, ...planned.filter(j => j.at >= now)];
  const average = settings?.level_average === 'on';
  const b = chartBounds(width), rows = sampleSeries(jabs, substances, start, end, 241, average);
  // Include exact jab instants, single-dose peak times and now in the path.
  for (const time of [now, ...jabs.flatMap(j => [j.at, j.at + (substances.find(s => s.id === j.substance)?.tmax ?? 0) * 3600000])]) {
    if (time > start && time < end) rows.push({ time, levels: Object.fromEntries(substances.map(s => [s.id, levelAt(jabs, s.id, time, s)])),
      ...(average ? {averages:Object.fromEntries(substances.map(s => [s.id, sevenDayAverage(jabs, s.id, time, s)]))} : {}) });
  }
  rows.sort((a, c) => a.time - c.time);
  const paddedPeak = rows.reduce((max, row) => Math.max(max, ...Object.values(row.levels), ...Object.values(row.averages ?? {})), 0.1) * 1.15;
  const ymax = axis === 'IU' ? iuAxisMax(paddedPeak) : paddedPeak;
  const x = t => b.left + (t - start) / (end - start) * (b.right - b.left);
  const y = level => b.bottom - level / ymax * (b.bottom - b.top);
  const path = (r, id, field = 'levels') => r.map((p, i) => `${i ? 'L' : 'M'}${x(p.time).toFixed(2)},${y(p[field][id]).toFixed(2)}`).join(' ');
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 270" role="img" aria-label="${escapeHTML(say('overview.graph.curveLabel',{unit:spokenUnit}))}${substances.map(s => notes[s.id] ? ' ' + escapeHTML(notes[s.id]) : '').join('')}${average ? ' ' + escapeHTML(say('overview.graph.averageLine')) : ''}"><text x="0" y="16" class="axis">${axis}</text>`;
  if (now < end) svg += `<rect x="${x(Math.max(now, start))}" y="${b.top}" width="${b.right - x(Math.max(now, start))}" height="${b.bottom - b.top}" fill="var(--future)"/>`;
  for (let i = 0; i <= 4; i++) {
    const value = ymax * i / 4;
    svg += `<line x1="${b.left}" x2="${b.right}" y1="${y(value)}" y2="${y(value)}" class="gridline"/><text x="34" y="${y(value) + 4}" text-anchor="end" class="axis">${axis === 'IU' ? value : value.toFixed(1)}</text>`;
  }
  svg += chartDateAxis(start,end,width,settings);
  substances.forEach((s, i) => {
    const color = colors[i % colors.length];
    const firstJab = Math.min(...jabs.filter(j => j.substance === s.id).map(j => j.at));
    const started = rows.filter(r => r.time >= firstJab);
    const past = started.filter(r => r.time <= now), future = started.filter(r => r.time >= now);
    if (average) {
      for (const [part, style, dash] of [[past, 'history', '1 3'], [future, 'projection', '5 3']]) {
        if (part.length) svg += `<path class="level-average ${style}" data-substance="${escapeHTML(s.id)}" d="${path(part, s.id, 'averages')}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="${dash}"/>`;
      }
    }
    if (past.length) svg += `<path class="history" data-substance="${escapeHTML(s.id)}" d="${path(past, s.id)}" fill="none" stroke="${color}" stroke-width="2.5"/>`;
    if (future.length) svg += `<path class="projection" data-substance="${escapeHTML(s.id)}" d="${path(future, s.id)}" fill="none" stroke="${color}" stroke-width="2.5" stroke-dasharray="5 3"/>`;
  });
  if (now >= start && now <= end) svg += `<line x1="${x(now)}" x2="${x(now)}" y1="${b.top}" y2="${b.bottom}" stroke="var(--now)" stroke-dasharray="3 4"/><text x="${Math.min(b.right - 25, Math.max(b.left, x(now) + 5))}" y="20" class="axis">${escapeHTML(say('overview.graph.now'))}</text>`;
  if (crosshair != null) {
    const t = Math.min(end, Math.max(start, crosshair));
    svg += `<line x1="${x(t)}" x2="${x(t)}" y1="${b.top}" y2="${b.bottom}" stroke="var(--crosshair)"/>`;
    substances.forEach((s, i) => { svg += `<circle cx="${x(t)}" cy="${y(levelAt(jabs, s.id, t, s))}" r="4.5" stroke="var(--paper)" stroke-width="2" fill="${colors[i % colors.length]}"/>`; });
    // A ring in the medicine's colour marks the dose the readout names, when its marker below is drawn (once per injection).
    const ringed = firstOfEvent();
    substances.forEach((s, i) => {
      const dose = doseAt(t, logged, planned, s.id), at = dose?.jab.at;
      if (dose && at >= start && at <= end && (dose.fromPlan ? at >= now : !dose.planned && at <= now) && ringed(dose.jab)) svg += `<circle data-dose-ring="${escapeHTML(s.id)}" cx="${x(at)}" cy="${b.bottom}" r="7.5" fill="none" stroke="${colors[i % colors.length]}" stroke-width="2"/>`;
    });
  }
  // Jab markers are the final layer, above every substance and guide line.
  const marked = firstOfEvent(), plannedMarked = firstOfEvent();
  substances.forEach((s, i) => {
    const color = colors[i % colors.length];
    for (const j of jabs.filter(j => !j.planned && j.substance === s.id && j.at >= start && j.at <= end && j.at <= now).filter(marked)) {
      svg += `<circle data-jab-marker="${escapeHTML(s.id)}" cx="${x(j.at)}" cy="${b.bottom}" r="4" fill="${color}"><title>${escapeHTML(markerName(j, s))}: ${paired(`${j.dose} ${doseUnit(s)}`, j)}, ${escapeHTML(doseTime(j))}</title></circle>`;
    }
    for (const j of planned.filter(j => j.substance === s.id && j.at >= Math.max(start,now) && j.at <= end).filter(plannedMarked)) {
      svg += `<rect data-planned-marker="${escapeHTML(s.id)}" x="${x(j.at)-4}" y="${b.bottom-4}" width="8" height="8" fill="var(--paper)" stroke="${color}" stroke-width="2"><title>${escapeHTML(say('overview.graph.plannedMarker',{name:markerName(j, s),dose:paired(`${j.dose} ${doseUnit(s)}`, j),time:doseTime(j)}))}</title></rect>`;
    }
  });
  return svg + '</svg>';
}
export function renderReadout(time, jabs, substances, settings, planned = [], say = englishLevel) {
  const doses = [...jabs, ...planned];
  return `<span>${escapeHTML(formatTime(time, settings))}</span><div class="readout-values">${substances.map((s, i) => {
    const projected=planned.some(j=>j.substance===s.id&&j.at<=time);
    const average = `<small class="readout-average"><span aria-hidden="true">· ${escapeHTML(say('overview.graph.averageShort'))}</span><span class="visually-hidden">${escapeHTML(say('overview.graph.average'))}</span> ${mg(levelText(sevenDayAverage(doses, s.id, time, s),s),doseUnit(s))}</small>`;
    // Under the level, the dose behind this point of the curve: one line always kept, blank before the first dose.
    const last = doseAt(time, jabs, planned, s.id);
    const dose = last ? `<small class="readout-note readout-dose">${escapeHTML(say(last.planned ? 'overview.graph.plannedDose' : 'overview.graph.dose', { dose: paired(doseAmount(last.jab.dose, s, settings), last.jab), day: formatDay(last.jab.at, settings, time, true) }))}</small>` : '<small class="readout-note readout-dose readout-spacer" aria-hidden="true"></small>';
    return `<strong class="series-${i % COLORS.length}"><span>${escapeHTML(keepMg(s.name))}</span><b>${mg(levelText(levelAt(doses, s.id, time, s),s),doseUnit(s))}</b>${average}${dose}<small class="readout-note${projected?'':' readout-spacer'}"${projected?'':' aria-hidden="true"'}>${projected?escapeHTML(say('overview.graph.plannedEstimate')):''}</small></strong>`;
  }).join('')}</div>`;
}
export function renderKey(substances, settings, { plannedOnly = false, say = englishLevel } = {}) {
  const symbol=(kind,color)=>`<svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true">${kind==='series'||kind==='projection'?`<line x1="1" x2="27" y1="6" y2="6" stroke="${color}" stroke-width="2.5"${kind==='projection'?' class="projection" stroke-dasharray="5 3"':''}/>`:''}${kind==='series'||kind==='logged'?`<circle cx="14" cy="6" r="4" fill="${color}"/>`:kind==='planned'?`<rect x="10" y="2" width="8" height="8" fill="var(--paper)" stroke="${color}" stroke-width="2"/>`:''}</svg>`;
  const on = settings?.level_average === 'on';
  const mixed = new Set(substances.map(doseUnit)).size > 1;
  const kinds = [...(plannedOnly ? [] : [['logged','overview.graph.logged']]), ['planned','overview.graph.planned'], ['projection','overview.graph.projection']].map(([kind,key])=>[kind,escapeHTML(say(key))]);
  const averageName = escapeHTML(say('overview.graph.average'));
  const toggle = `<button type="button" data-level-average aria-label="${averageName}" aria-pressed="${on}"><svg class="key-symbol" viewBox="0 0 19 12" aria-hidden="true"><path d="${plannedOnly?'M3 6h13':'M1 6h17'}" stroke="var(--muted)" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="${plannedOnly?'5 3':'1 3'}"/></svg>${averageName} <span aria-hidden="true">${escapeHTML(say(on?'overview.graph.on':'overview.graph.off'))}</span></button>`;
  return `<div class="legend">${substances.map((s,i)=>`<span class="series-${i%COLORS.length}">${symbol(plannedOnly?'projection':'series',COLORS[i%COLORS.length])}${escapeHTML(keepMg(s.name))}${mixed?' ('+doseUnit(s)+')':''}</span>`).join('')}${kinds.map(([kind,name])=>`<span class="muted">${symbol(kind,'var(--muted)')}${name}</span>`).join('')}${toggle}</div>`;
}
