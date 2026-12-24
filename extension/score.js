// Turns items into estimated daily and weekly load. The numbers are relative, not hours.

// factor: how heavy one point of grade weight is for this kind of work.
// spread: how many days before the due date the effort is spread over (ramping up toward it).
export const DEFAULT_KINDS = {
  exam: { factor: 3, spread: 5 },
  project: { factor: 2, spread: 7 },
  paper: { factor: 2, spread: 5 },
  problemset: { factor: 1.2, spread: 2 },
  quiz: { factor: 1, spread: 1 },
  discussion: { factor: 0.5, spread: 1 },
  reading: { factor: 1, spread: 2 },
  other: { factor: 1, spread: 1 },
};

const pad = (n) => String(n).padStart(2, '0');

export function dayKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n));
}

// Monday of the week containing the day.
export function weekKeyOf(key) {
  const [y, m, d] = key.split('-').map(Number);
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7; // Mon=0
  return addDays(key, -dow);
}

export function itemLoad(item, kinds = DEFAULT_KINDS) {
  const k = kinds[item.kind] || kinds.other;
  return k.factor * Math.max(item.weightPct, 1);
}

// Share of an item's load that lands on each day, ending on the due day.
export function spreadDays(item, kinds = DEFAULT_KINDS) {
  const k = kinds[item.kind] || kinds.other;
  const due = dayKey(item.dueAt);
  const n = Math.max(1, k.spread);
  const raw = Array.from({ length: n }, (_, i) => n - i); // due day heaviest
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((w, i) => ({ day: addDays(due, -i), share: w / sum }));
}

// Map of day -> { load, items }. Completed work is left out unless includeDone is set.
export function dailyLoad(items, kinds = DEFAULT_KINDS, { includeDone = false } = {}) {
  const days = new Map();
  for (const item of items) {
    if (item.submitted && !includeDone) continue;
    const total = itemLoad(item, kinds);
    for (const { day, share } of spreadDays(item, kinds)) {
      const cell = days.get(day) || { load: 0, items: [] };
      cell.load += total * share;
      if (!cell.items.some((x) => x.id === item.id)) cell.items.push(item);
      days.set(day, cell);
    }
  }
  return days;
}

// Array of { week, load, items } sorted by week.
export function weeklyLoad(daily) {
  const weeks = new Map();
  for (const [day, cell] of daily) {
    const wk = weekKeyOf(day);
    const w = weeks.get(wk) || { week: wk, load: 0, items: new Map() };
    w.load += cell.load;
    for (const it of cell.items) w.items.set(it.id, it);
    weeks.set(wk, w);
  }
  return [...weeks.values()]
    .map((w) => ({ week: w.week, load: w.load, items: [...w.items.values()] }))
    .sort((a, b) => (a.week < b.week ? -1 : 1));
}

// Heat level 0-4 from quartiles of the non-zero values.
export function levelFn(values) {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return () => 0;
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  const [t1, t2, t3] = [q(0.25), q(0.5), q(0.75)];
  return (x) => (x <= 0 ? 0 : x <= t1 ? 1 : x <= t2 ? 2 : x <= t3 ? 3 : 4);
}

export function crunchWeeks(weekly, top = 5) {
  return [...weekly].sort((a, b) => b.load - a.load).slice(0, top);
}

// Where a week ranks among all weeks by load (1 = heaviest). The weeks are totalled once, so the
// returned function is cheap to call for many weeks of the same items.
export function weekRanker(items, kinds = DEFAULT_KINDS) {
  const sorted = weeklyLoad(dailyLoad(items, kinds)).filter((w) => w.load > 0).sort((a, b) => b.load - a.load);
  const ranks = new Map(sorted.map((w, i) => [w.week, i + 1]));
  return (week) => ({ rank: ranks.get(week) ?? null, of: sorted.length });
}

export const weekRank = (items, week, kinds = DEFAULT_KINDS) => weekRanker(items, kinds)(week);
