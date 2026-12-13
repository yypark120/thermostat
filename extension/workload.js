// Reads two things out of syllabus text that Canvas does not carry: how many hours a week the
// course expects outside class, and readings assigned for a class session.
import { findDates, resolveYear } from './dates.js';

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const num = (s) => (s in NUM_WORDS ? NUM_WORDS[s] : Number(s));

// UM follows the federal credit-hour definition: about two hours of work outside class for
// each credit, each week.
export const HOURS_PER_CREDIT = 2;

const N = '(\\d{1,2}(?:\\.\\d)?)';
const RE_HOURS = new RegExp(`${N}(?:\\s*(?:-|–|—|to)\\s*${N})?\\s*\\+?\\s*(?:hours?|hrs?\\.?)\\s*(?:of\\s+[a-z ,/&]{0,40}?\\s*)?(?:per|a|each|every|/)\\s*week`, 'i');
const OUTSIDE = /\b(outside|beyond|in addition to)\b.{0,20}\bclass|\bhomework|\breading|\bprepar|\bexpect|\bspend|\bstudy|\bwork(?:load)?\b|\bindependent/i;
const NOT_WORK = /\boffice hours?\b|\bclass meets\b|\blecture(?:s)? (?:meet|are)\b|\bin[- ]class\b|\bcontact hours\b/i;
const RE_CREDITS = /\b(one|two|three|four|five|six|[1-6])[-\s]?(?:credit|cr\.?)(?:[-\s]hours?)?\b|\b(?:credits?|credit hours)\s*:\s*([1-6])\b/i;

// { low, high, basis: 'stated' | 'credits', line } or null.
export function extractWorkload(text) {
  const lines = String(text || '').split('\n').flatMap((l) => (l.length > 220 ? l.split(/(?<=[.!?])\s+/) : [l]));
  let stated = null;
  for (const line of lines) {
    const m = line.match(RE_HOURS);
    if (!m || NOT_WORK.test(line)) continue;
    const low = Number(m[1]);
    const high = m[2] ? Number(m[2]) : low;
    if (!(low > 0 && high >= low && high <= 40)) continue;
    const hit = { low, high, basis: 'stated', line: line.trim().slice(0, 200) };
    if (OUTSIDE.test(line)) return hit; // the clearest kind of statement; take it
    stated ??= hit;
  }
  if (stated) return stated;
  for (const line of lines) {
    const m = line.match(RE_CREDITS);
    if (!m) continue;
    const credits = num((m[1] || m[2]).toLowerCase());
    if (!(credits >= 1 && credits <= 6)) continue;
    return { low: credits * HOURS_PER_CREDIT, high: credits * HOURS_PER_CREDIT, basis: 'credits', credits, line: line.trim().slice(0, 200) };
  }
  return null;
}

// The best estimate among a course's sources: a stated figure beats one worked out from credits.
export function pickWorkload(list) {
  const found = list.filter(Boolean);
  return found.find((w) => w.basis === 'stated') || found[0] || null;
}

// ---------- readings ----------

// Something that names a reading: a chapter, pages, a section sign, or "Read:".
const CUE = /\bch(?:apters?|s?\.)\s*\d|\bchapter\s+\d|\bpp?\.\s*\d|§|\bread(?:ings?)?\s*[:–-]|^\s*read\s+\w|\.html\b|\barticle\b/i;
// Where a reading cell runs into the next column of a schedule (a quiz, an exercise, a deliverable).
const CUT = /\s*(?:\bpractice\s+)?\b[it]?RATs?\b.*$|\s*\bAE\s*\d.*$|\s*\b(?:quiz|due|exam|midterm|homework|hw\s*\d|assignment|deliverable|project)\b.*$/i;
const NONE = /^(?:none|n\/a|tbd|tba|—|–|-)?$/i;
const SESSION_DATE_AT = 24; // a schedule row starts with its date (and maybe a session number and weekday)

function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const dayOf = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

// The reading named at the end of a merged cell: "Correlation and ordinary Bruce et al. ch. 1"
// gives "Bruce et al. ch. 1".
function tailReading(cell) {
  const m = cell.match(/((?:[A-Z][\w’'.-]*)(?:\s+(?:et al\.|is|and|&|of|for|the|[A-Z][\w’'.-]*))*\s+(?:ch(?:apters?|s?\.)|chapter|pp?\.)\s*[\d§].*)$/);
  return m ? m[1] : '';
}

function tidy(s) {
  return s
    .replace(/\bfree at\s+\S+/gi, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/(?:^|\s)\S+\.html?\b/g, ' ')
    .replace(/\(ungraded\)/gi, '')
    .replace(/(\w)- (\w)/g, '$1-$2')
    .replace(/\s+(?:as|and|or|the|of)\s*$/i, '')
    .replace(/[§\s]+$/, '')
    .replace(/^\s*(?:read(?:ings?)?\s*[:–-]?\s*|read\s+)/i, '')
    .replace(/\s*[—–-]\s*$/, '')
    .replace(/\s+([,;.)])/g, '$1')
    .replace(/[,;\s]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Readings assigned for dated class sessions. Returns candidates shaped like extractCandidates'
// (kind 'reading'), due at the start of the session they are assigned for.
export function extractReadings(text, opts = {}) {
  const ts = opts.termStart ? new Date(opts.termStart) : null;
  const te = opts.termEnd ? new Date(opts.termEnd) : null;
  const ref = ts && te ? new Date((ts.getTime() + te.getTime()) / 2) : new Date(opts.now ?? Date.now());
  const lines = String(text || '').split('\n');

  // Group a schedule row with the wrapped lines under it.
  const blocks = [];
  let cur = null;
  for (const line of lines) {
    const d = findDates(line)[0];
    const startsRow = d && d.index <= SESSION_DATE_AT && /^[\s#\d.]*(?:(?:mon|tue|wed|thu|fri|sat|sun)\w*\.?,?\s+)?$/i.test(line.slice(0, d.index));
    if (startsRow) { cur = { date: d, lines: [line] }; blocks.push(cur); continue; }
    if (!line.trim() || /^\s*#?\s*(?:date|week|session)\b.*\bread/i.test(line) || /^\s*(?:module|unit|week)\s+\d/i.test(line)) { cur = null; continue; }
    if (cur && cur.lines.length < 8) cur.lines.push(line);
    // A plain dated line outside a table: "Sep 14 — Read chapter 3".
    else if (d && /\bread(?:ings?)?\b/i.test(line)) blocks.push({ date: d, lines: [line] });
  }

  const out = [];
  const seen = new Set();
  for (const b of blocks) {
    const rows = b.lines.map((l) => l.split('\t').map((c) => c.trim()));
    // The column the reading sits in: the first one past the date cell that names a reading.
    let col = -1;
    for (const r of rows) {
      const i = r.findIndex((c, k) => k >= 1 && CUE.test(c));
      if (i >= 1 && (col < 0 || i < col)) col = i;
    }
    const parts = [];
    rows.forEach((r, li) => {
      if (col >= 1 && r.length > col) {
        const c = r[col].replace(CUT, '');
        if (c && !NONE.test(c.trim())) parts.push(c);
      }
      // The reading merged into the row's first cell, or no tabs at all.
      const first = r.slice(0, col >= 1 ? col : r.length).join(' ');
      if (CUE.test(first) && (li === 0 || col < 1)) {
        const explicit = first.match(/\bread(?:ings?)?\s*[:–-]\s*(.+)$/i) || first.match(/\bread\s+(.+)$/i);
        const t = explicit ? explicit[1] : tailReading(first);
        if (t) parts.unshift(t.replace(CUT, ''));
      } else if (li > 0 && col >= 1 && r.length <= col) {
        // A wrapped line where the PDF ran the reading into the topic text:
        // "regression, trees, forests, ch. 3" continues the reading with "ch. 3".
        const m = r.join(' ').match(/(?:\bch(?:apters?|s?\.)|\bchapter|\bpp?\.)\s*[\d§].*$|§.*$/i);
        if (m) parts.push(m[0].replace(CUT, ''));
      }
    });
    const title = tidy(parts.join(' '));
    if (title.length < 4 || !CUE.test(title) && !/\bread/i.test(b.lines.join(' '))) continue;

    const year = resolveYear(b.date, ref);
    const due = new Date(year, b.date.month, b.date.day, 9, 0);
    if (Number.isNaN(due.getTime()) || due.getMonth() !== b.date.month) continue;
    if (ts && due < new Date(ts.getTime() - 14 * 864e5)) continue;
    if (te && due > new Date(te.getTime() + 45 * 864e5)) continue;
    const key = `${title.toLowerCase()}|${dayOf(due)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: hash(`reading|${key}`),
      title: `Reading: ${title.slice(0, 100)}`,
      dueAt: due.toISOString(),
      kind: 'reading',
      weightPct: 0,
      confidence: 'high',
      line: b.lines.join('  ').replace(/\t/g, '  ').trim().slice(0, 180),
      sourceLabel: opts.sourceLabel || '',
    });
  }
  return out;
}
