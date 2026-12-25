// Numbers behind the gauge and the thermograph. Pure functions, so they can be tested.
import { addDays, weekKeyOf } from './score.js';

// One entry per calendar day from `from` to `to` (inclusive), with the day's estimated load.
export function dailySeries(daily, from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const c = daily.get(d);
    out.push({ day: d, load: c ? c.load : 0, count: c ? c.items.length : 0 });
  }
  return out;
}

// The dashboard's series: whole weeks around all the work, and always the next 14 days.
export function termSeries(daily, today) {
  const keys = [...daily.keys()].sort();
  if (!keys.length) return [];
  const end = addDays(weekKeyOf(keys[keys.length - 1]), 6);
  const ahead = addDays(today, 13);
  return dailySeries(daily, weekKeyOf(keys[0] < today ? keys[0] : today), end > ahead ? end : ahead);
}

// 0-100: the load of the 7 days starting today, against the heaviest 7 days in the series.
// 100 therefore means "as heavy as the worst week this term", and the number is relative.
export function heatIndex(series, today, span = 7) {
  const n = series.length;
  if (!n) return { index: 0, window: 0, max: 0 };
  const pre = [0];
  for (const s of series) pre.push(pre[pre.length - 1] + s.load);
  const sum = (a, b) => pre[Math.min(n, b)] - pre[Math.max(0, Math.min(n, a))];
  let max = 0;
  for (let i = 0; i < n; i++) max = Math.max(max, sum(i, i + span));
  const t = series.findIndex((s) => s.day >= today);
  const window = t < 0 ? 0 : sum(t, t + span);
  return { index: max ? Math.round((100 * window) / max) : 0, window, max };
}

// 0 Clear, 1-24 Cool, 25-49 Warm, 50-74 Hot, 75-100 Scorching.
export const HEAT_WORDS = ['Clear', 'Cool', 'Warm', 'Hot', 'Scorching'];
export const heatWord = (index) => HEAT_WORDS[index <= 0 ? 0 : index < 25 ? 1 : index < 50 ? 2 : index < 75 ? 3 : 4];
export const heatLevel = (index) => (index <= 0 ? 0 : index < 25 ? 1 : index < 50 ? 2 : index < 75 ? 3 : 4);

// Casual lines for each level, used by the mini thermostat. One is picked per day so it doesn't
// change on every page load.
export const HEAT_PHRASES = [
  ['Nothing on the stove.', 'Clear skies ahead.', 'All quiet this week.'],
  ['Chill out.', 'Cool and collected.', 'Room temperature.'],
  ['Warming up.', 'Getting toasty.', 'A steady simmer.'],
  ['Turning up the heat.', 'Things are heating up.', 'Close to a boil.'],
  ["You're on fire!", 'Too hot to handle.', 'Full boil this week.'],
];
export function heatPhrase(index, day = '') {
  const list = HEAT_PHRASES[heatLevel(index)];
  let h = 0;
  for (const ch of day) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

// Days whose load is above the setpoint (a percentage of the series' busiest day).
export function setpointLoad(series, pct) {
  const peak = series.reduce((m, s) => Math.max(m, s.load), 0);
  return { peak, level: (peak * pct) / 100 };
}

// Smooth SVG path through points that never overshoots between them (monotone cubic).
export function monotonePath(pts) {
  const n = pts.length;
  if (!n) return '';
  if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
  const dx = [], dy = [], m = [], tan = new Array(n);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    dy[i] = pts[i + 1][1] - pts[i][1];
    m[i] = dy[i] / dx[i];
  }
  tan[0] = m[0];
  tan[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) tan[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { tan[i] = 0; tan[i + 1] = 0; continue; }
    const a = tan[i] / m[i], b = tan[i + 1] / m[i], h = Math.hypot(a, b);
    if (h > 3) { const t = 3 / h; tan[i] = t * a * m[i]; tan[i + 1] = t * b * m[i]; }
  }
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const x1 = pts[i][0] + dx[i] / 3, y1 = pts[i][1] + (tan[i] * dx[i]) / 3;
    const x2 = pts[i + 1][0] - dx[i] / 3, y2 = pts[i + 1][1] - (tan[i + 1] * dx[i]) / 3;
    d += `C${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`;
  }
  return d;
}

// Days from today on (within `within` days) whose load is over the setpoint.
export function daysOverSetpoint(series, today, pct, within = 14) {
  const { level, peak } = setpointLoad(series, pct);
  if (!peak) return [];
  const end = addDays(today, within - 1);
  return series.filter((s) => s.day >= today && s.day <= end && s.load > level).map((s) => s.day);
}
