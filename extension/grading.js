// Grade weights from the syllabus. Canvas computes a course grade from weighted assignment
// groups only when the instructor turns that on; otherwise it adds up points, and the
// syllabus breakdown ("Exam 1 20%") is the real one.

// A line that gives one category its share: "Exam 1 20%", "Group Presentation (5%)",
// "Final Project: Digital | 12/09 30%". Grade scales, penalties and prose are skipped.
const PCT = /(\d{1,2}(?:\.\d+)?)\s*%/g;
const HAS_PCT = /\d\s*%/;
const SKIP = /\b(total|late|deduct\w*|penalt\w*|per day|each day|drop|lowest|extra credit|bonus|attendance policy|scale)\b|[A-DF][+-]?\s+\d{2}\s*[-–]\s*\d{2,3}\s*%|\d{2,3}\s*[-–]\s*\d{2,3}\s*%/i;

function labelOf(line, prev) {
  const t = line
    .replace(PCT, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ') // a date column
    .replace(/^[\s\d.):•*-]+/, '') // list numbering
    .replace(/[|()\t:–—-]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (/[A-Za-z]{3}/.test(t)) return t;
  return /[A-Za-z]{3}/.test(prev || '') && !HAS_PCT.test(prev) ? prev.replace(/[|:\t]+/g, ' ').trim() : '';
}

// [{ label, pct }] for the first run of short lines whose shares add up to about 100.
export function extractBreakdown(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim());
  const rows = [];
  lines.forEach((line, i) => {
    const pcts = [...line.matchAll(PCT)];
    if (pcts.length !== 1 || line.length > 90 || SKIP.test(line)) return;
    const pct = Number(pcts[0][1]);
    if (!(pct > 0 && pct <= 70)) return;
    const label = labelOf(line, lines[i - 1]);
    if (label && label.length <= 60) rows.push({ i, label, pct });
  });
  // Group rows that sit close together, then take the first group that sums to 100.
  let run = [];
  const runs = [];
  for (const r of rows) {
    if (run.length && r.i - run[run.length - 1].i > 6) { runs.push(run); run = []; }
    run.push(r);
  }
  if (run.length) runs.push(run);
  for (const r of runs) {
    // A run can hold a breakdown plus restated lines below it; take the shortest prefix that reaches 100.
    let sum = 0;
    for (let k = 0; k < r.length; k++) {
      sum += r[k].pct;
      if (k >= 1 && Math.abs(sum - 100) <= 1) return r.slice(0, k + 1).map(({ label, pct }) => ({ label, pct }));
      if (sum > 101) break;
    }
  }
  return [];
}

// Loose word matching: "Group Case Studies" ~ "Assignment 5 (Group Case Study)".
const STOPW = new Set(['the', 'a', 'an', 'of', 'and', 'for', 'to', 'in', 'on', 'you', 'your', 'as']);
const words = (s) => String(s).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
  .filter((w) => w && !STOPW.has(w)).map((w) => w.replace(/ies$/, 'y').replace(/(?<=[a-z]{3})s$/, ''));

// How well a category name describes an item's title, 0-1: the share of the category's words
// found in the title. A number in the category ("Exam 1") has to match too.
export function fit(label, title) {
  const cat = words(label);
  const t = new Set(words(title));
  if (!cat.length) return 0;
  if (cat.some((w) => /^\d+$/.test(w) && !t.has(w))) return 0;
  const named = cat.filter((w) => !/^\d+$/.test(w));
  if (!named.length) return 0;
  return named.filter((w) => t.has(w)).length / named.length;
}

// Re-weights one course's items by its syllabus breakdown. Each item goes to the category that
// best names it (by its title, or else its Canvas group), and each category's share is split
// among its items by points. Items no category reaches get no weight. Returns the new items.
export function applyBreakdown(items, breakdown) {
  const out = items.map((i) => ({ ...i }));
  const members = new Map(breakdown.map((c) => [c, []]));
  for (const item of out) {
    let best = null;
    let score = 0.5 - 1e-9;
    for (const cat of breakdown) {
      const v = Math.max(fit(cat.label, item.title), item.group ? fit(cat.label, item.group) * 0.9 : 0);
      if (v > score) { best = cat; score = v; }
    }
    if (best) members.get(best).push(item); else item.weightPct = 0;
  }
  for (const [cat, list] of members) {
    const pts = list.reduce((s, i) => s + (i.points || 0), 0);
    for (const i of list) i.weightPct = Math.round((pts ? (i.points || 0) / pts : 1 / list.length) * cat.pct * 100) / 100;
  }
  return { items: out, placed: [...members.values()].filter((l) => l.length).length };
}

// Which weights a course uses, in order: Canvas weighted groups, the syllabus breakdown when
// Canvas only adds up points, or Canvas points.
// The share of a course's grade that sits on nothing with a due date (participation, an undated
// presentation), so it adds no heat. Whole percent; 0 when the course gives no weights at all.
export function undatedShare(items, courseId) {
  const dated = items.filter((i) => i.courseId === courseId && i.dueAt).reduce((s, i) => s + (i.weightPct || 0), 0);
  return dated > 0 ? Math.max(0, Math.round(100 - dated)) : 0;
}

export function weightSource(course, breakdown) {
  if (course?.weighted === false && breakdown?.length) return 'syllabus';
  if (course?.weighted) return 'canvas-groups';
  return 'canvas-points';
}
