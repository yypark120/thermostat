// The handful of numbers the floating mini thermostat shows on Canvas pages. The service worker
// computes them whenever the underlying data changes and stores the result as `mini`, so the
// content script only has to read one small object.
import { DEFAULT_KINDS, dailyLoad, dayKey, addDays, levelFn } from './score.js';
import { dailySeries, heatIndex, heatWord, heatPhrase, daysOverSetpoint } from './heat.js';
import { mergeSyllabus } from './syllabus.js';
import { computeConflicts } from './conflicts.js';

// Shown until the first successful refresh: with no data, "clear" would be a guess.
const NO_DATA = { 'needs-login': 'Sign in to Canvas.', 'needs-permission': 'Canvas access needed.', error: 'Could not read Canvas.' };

// "PSYCH 240 001 FA 2026" -> "PSYCH 240". Falls back to the full name.
export const shortCourse = (name = '') => name.match(/^[A-Z]{2,}[A-Z&]*\s?\d{3}[A-Z]?/)?.[0] || name;

export function buildMini(store, now = new Date()) {
  const { snapshot, settings = {}, syllabus = {}, overrides = {}, dismissed = [], unseen = 0, state = {} } = store;
  const base = { status: state.status || (snapshot ? 'ok' : 'empty'), error: state.error || '', fetchedAt: snapshot?.fetchedAt || 0, computedAt: now.getTime(), unseen };
  if (!snapshot) return { ...base, index: 0, word: 'No data', phrase: NO_DATA[base.status] || 'Nothing loaded yet.', spark: [], next: [], over: [], conflicts: 0 };

  const today = dayKey(now);
  const items = mergeSyllabus(snapshot.items, syllabus, snapshot.courses, overrides, { readings: settings.readings !== false });
  const daily = dailyLoad(items, DEFAULT_KINDS, { includeDone: !!settings.includeDone });
  const keys = [...daily.keys()].sort();
  const series = keys.length ? dailySeries(daily, keys[0] < today ? keys[0] : today, keys[keys.length - 1] > addDays(today, 13) ? keys[keys.length - 1] : addDays(today, 13)) : [];
  const { index } = heatIndex(series, today);

  const level = levelFn(series.map((s) => s.load));
  const next14 = series.filter((s) => s.day >= today && s.day <= addDays(today, 13));
  const top = Math.max(0, ...next14.map((s) => s.load));
  const spark = next14.map((s) => ({ day: s.day, h: top ? s.load / top : 0, lvl: level(s.load), count: s.count }));

  const next = items
    .filter((i) => !i.submitted && i.dueAt && new Date(i.dueAt) >= now)
    .sort((a, b) => (a.dueAt < b.dueAt ? -1 : 1))
    .slice(0, 3)
    .map((i) => ({ title: i.title, course: shortCourse(i.course), dueAt: i.dueAt, kind: i.kind, url: i.url || '' }));

  const over = daysOverSetpoint(series, today, settings.setpoint ?? 70, 14);
  const conflicts = computeConflicts({ items: snapshot.items, syllabus, courses: snapshot.courses, overrides, dismissed }).filter((c) => !c.resolved).length;

  return { ...base, index, word: heatWord(index), phrase: heatPhrase(index, today), spark, next, over, conflicts, limit: settings.setpoint ?? 70 };
}
