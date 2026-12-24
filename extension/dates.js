// Finds assignment and exam dates in syllabus text and matches them to Canvas items.
import { classify } from './canvas.js';

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const MON = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const RE_MD = new RegExp(`\\b${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*[-–—]\\s*(\\d{1,2})(?:st|nd|rd|th)?)?(?:,?\\s+(20\\d{2}))?\\b`, 'gi');
const RE_DM = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON}\\b(?:,?\\s+(20\\d{2}))?`, 'gi');
const RE_NUM = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;

const STRONG = /\b(exam|midterm|final|quiz|due|deadline|project|paper|assignment|homework|hw\s*\d*|problem set|pset|report|draft|essay|proposal|deliverable|submission)\b/i;
const WEAK = /\b(test|present|presentation|submit|case study|case|reflection|journal|memo|lab|rat|peer|feedback|discussion|portfolio|milestone|checkpoint|prototype|demo|pitch|response|reading response|worksheet|ae\s*\d+)\b/i;
const EXCLUDE = /\b(no class|no classes|holiday|break|office hours|withdraw|withdrawal|last day to|add\/drop|registration|classes (?:begin|end)|first day|commencement|thanksgiving|study day|reading period|drop deadline)\b/i;

// Class sessions about an assessment, not the assessment itself.
const SESSION = /\b(review|practice|debrief|prep|preparation|walkthrough|solutions?|office hours)\b/i;

// Bump when extraction changes, so results cached by an older version are read again.
export const PARSER_VERSION = 7;

const DAY = 24 * 60 * 60 * 1000;

// All date expressions in one line, in order.
export function findDates(line) {
  const found = [];
  for (const m of line.matchAll(RE_MD)) {
    if (m[1].toLowerCase() === 'may' && m[1][0] !== 'M') continue;
    const day = Number(m[2]);
    const dayEnd = m[3] ? Number(m[3]) : null;
    if (day < 1 || day > 31) continue;
    found.push({ index: m.index, end: m.index + m[0].length, month: MONTHS[m[1].toLowerCase().slice(0, 4) === 'sept' ? 'sept' : m[1].toLowerCase().slice(0, 3)], day: dayEnd && dayEnd >= day && dayEnd <= 31 ? dayEnd : day, year: m[4] ? Number(m[4]) : null, text: m[0] });
  }
  for (const m of line.matchAll(RE_DM)) {
    if (m[2].toLowerCase() === 'may' && m[2][0] !== 'M') continue;
    const day = Number(m[1]);
    if (day < 1 || day > 31) continue;
    if (found.some((f) => m.index < f.end && m.index + m[0].length > f.index)) continue;
    found.push({ index: m.index, end: m.index + m[0].length, month: MONTHS[m[2].toLowerCase().slice(0, 3)], day, year: m[3] ? Number(m[3]) : null, text: m[0] });
  }
  for (const m of line.matchAll(RE_NUM)) {
    const month = Number(m[1]) - 1;
    const day = Number(m[2]);
    if (month < 0 || month > 11 || day < 1 || day > 31) continue;
    if (found.some((f) => m.index < f.end && m.index + m[0].length > f.index)) continue;
    let year = m[3] ? Number(m[3]) : null;
    if (year !== null && year < 100) year += 2000;
    found.push({ index: m.index, end: m.index + m[0].length, month, day, year, text: m[0] });
  }
  return found.sort((a, b) => a.index - b.index);
}

export function resolveYear(d, ref) {
  if (d.year) return d.year;
  const ry = ref.getFullYear();
  let best = ry;
  let bestDist = Infinity;
  for (const y of [ry - 1, ry, ry + 1]) {
    const dist = Math.abs(new Date(y, d.month, d.day).getTime() - ref.getTime());
    if (dist < bestDist) { best = y; bestDist = dist; }
  }
  return best;
}

function findTime(text, from) {
  const tail = text.slice(from, from + 45);
  const m = tail.match(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?\b/i);
  if (m) {
    let h = Number(m[1]) % 12;
    if (m[3].toLowerCase() === 'p') h += 12;
    return { h, min: Number(m[2] || 0) };
  }
  const t24 = tail.match(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[ap]\.?m)/i);
  if (t24) return { h: Number(t24[1]), min: Number(t24[2]) };
  if (/\bnoon\b/i.test(tail)) return { h: 12, min: 0 };
  if (/\bmidnight\b/i.test(tail)) return { h: 23, min: 59 };
  return null;
}

const CUE_WORDS = /\b(?:(?:has|have|had|been|was|were|is|are|am|will be|being)\s+)*(?:mov(?:e|ed|ing|es)|postpon\w*|reschedul\w*|chang(?:e|ed|ing|es)|push(?:ed|ing|es)?|extend\w*|extension|delay\w*)(?:\s+(?:back|up|out|forward))?\b/gi;

function cleanTitle(s, dates, cue = false) {
  let t = s;
  for (const d of [...dates].sort((a, b) => b.index - a.index)) t = t.slice(0, d.index) + ' ' + t.slice(d.end);
  t = t
    .replace(/\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?\b/gi, ' ')
    .replace(/(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d\b/g, ' ')
    .replace(/\b(?:noon|midnight)\b/gi, ' ')
    .replace(/\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?\b\.?,?/gi, ' ')
    .replace(/\(?\b\d{1,3}(?:\.\d+)?\s*%\)?/g, ' ')
    .replace(/\(?\b\d+\s*(?:pts?|points)\b\.?\)?/gi, ' ')
    .replace(/^[\s\-•*·–—:|,;]+|[\s\-•*·–—:|,;]+$/g, '')
    .replace(/\b(?:(?:is|are|will be)\s+)?(?:due|deadline)\b/gi, ' ')
    .replace(/\s{2,}/g, ' ');
  if (cue) t = t.replace(CUE_WORDS, ' ').replace(/\b(?:now|new|instead|please note|reminder|update|announcement|from|to|until|till)\b/gi, ' ').replace(/\s{2,}/g, ' ');
  if (cue) {
    // "I am extending the deadline for the final project until": keep what the change is about.
    t = t.replace(/^\s*(?:i am|i'm|we are|we're|i have|we have|please note that|note that)\s+/i, '');
    const about = t.match(/\b(?:for|of)\s+(?:the\s+|our\s+|your\s+)?(.{3,})$/i);
    if (about) t = about[1];
  }
  // Drop words left dangling where the date and time used to be ("Homework 3 at", "exam is on").
  for (let i = 0; i < 3; i++) t = t.replace(/[\s\W]*\b(?:is|are|on|at|by|in|from|until|before|and)\b[\s\W]*$/i, '');
  t = t
    .replace(/^[\s\-•*·–—:|,;.]+|[\s\-•*·–—:|,;.]+$/g, '')
    .replace(/^\d{1,2}\s+(?=[A-Za-z])/, '') // a leading session or week number
    .replace(/\s+([,;:])/g, '$1')
    .replace(/,\s*[-–—]\s*/g, ' – ')
    .replace(/[,;:\s]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const parts = t.split(/\s*;\s*/);
  if (parts.length > 1) t = parts.find((x) => STRONG.test(x)) || parts[0];
  return t.slice(0, 110);
}

const WEEKDAYS = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };

// "extended to Friday": the first such weekday after the day the announcement was posted.
function weekdayDate(seg, postedAt) {
  const m = seg.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  if (!m || !postedAt) return null;
  const base = new Date(postedAt);
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + (((WEEKDAYS[m[1].toLowerCase()] - d.getDay() + 7) % 7) || 7));
  return { index: m.index, end: m.index + m[0].length, month: d.getMonth(), day: d.getDate(), year: d.getFullYear(), text: m[0] };
}

function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const dayOf = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

// Candidate assessments from text. opts: termStart, termEnd (Date|string|null), now, sourceLabel.
export function extractCandidates(text, opts = {}) {
  const now = opts.now ?? Date.now();
  const ts = opts.termStart ? new Date(opts.termStart) : null;
  const te = opts.termEnd ? new Date(opts.termEnd) : null;
  const ref = ts && te ? new Date((ts.getTime() + te.getTime()) / 2) : new Date(now);
  const lo = ts ? ts.getTime() - 14 * DAY : now - 400 * DAY;
  const hi = te ? te.getTime() + 45 * DAY : now + 400 * DAY;

  // In a list that is itself a set of due dates, every dated line is a deliverable.
  const allDated = !opts.cue && /\b(due dates?|deadlines?|deliverables?)\b/i.test(opts.sourceLabel || '');
  const cue = opts.cue || null; // announcement mode: only sentences that announce a change

  const segments = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let parts = [line];
    if (line.length > 120 && !line.includes('\t')) parts = line.split(/(?<=[.!?])\s+(?=[A-Z])/);
    for (const p of parts) {
      if (findDates(p).length > 1 && p.includes(';')) segments.push(...p.split(';'));
      else segments.push(p);
    }
  }

  const out = [];
  const seen = new Set();
  for (const seg of segments) {
    if (cue && !cue.test(seg)) continue;
    let dates = findDates(seg);
    if (cue && !dates.length) {
      const wd = weekdayDate(seg, opts.postedAt);
      if (wd) dates = [wd];
    }
    if (!dates.length || EXCLUDE.test(seg)) continue;
    const strong = STRONG.test(seg);
    if (!allDated && !strong && !WEAK.test(seg)) continue;

    const dueWord = seg.match(/\b(due|deadline|submit(?:ted)?(?:\s+(?:by|on))?|turn(?:ed)? in)\b/i);
    const pick = (dueWord && dates.find((d) => d.index >= dueWord.index)) || (cue ? dates[dates.length - 1] : dates[0]); // "moved from X to Y": the new date comes last
    const year = resolveYear(pick, ref);
    const time = findTime(seg, pick.end);

    let title;
    if (seg.includes('\t')) {
      const cells = seg.split('\t').map((c) => c.trim()).filter(Boolean);
      const body = cells.filter((c) => findDates(c).length === 0 || c.length > 25);
      const withKey = body.find((c) => STRONG.test(c) || WEAK.test(c)) || body.find((c) => /[A-Za-z]{3}/.test(c));
      title = cleanTitle(withKey || '', withKey ? findDates(withKey) : [], !!cue);
    } else {
      title = cleanTitle(seg, dates, !!cue);
    }
    if (title.length < 3 || !/[A-Za-z]/.test(title)) continue;

    const kind = classify(title) !== 'other' ? classify(title) : classify(seg);
    const h = time ? time.h : kind === 'exam' ? 12 : 23;
    const min = time ? time.min : kind === 'exam' ? 0 : 59;
    const due = new Date(year, pick.month, pick.day, h, min);
    if (Number.isNaN(due.getTime()) || due.getMonth() !== pick.month || due.getTime() < lo || due.getTime() > hi) continue;

    const dueAt = due.toISOString();
    const dedupe = `${title.toLowerCase()}|${dayOf(dueAt)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    // The same deliverable listed twice on one day (a schedule row and a footnote), or two
    // lines for one exam, count once.
    if (out.some((o) => dayOf(o.dueAt) === dayOf(dueAt) && (similarity(o.title, title) >= 0.5 || (o.kind === 'exam' && kind === 'exam')))) continue;

    const pct = seg.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
    out.push({
      id: hash(`${title.toLowerCase()}|${dayOf(dueAt)}`),
      title,
      dueAt,
      kind,
      weightPct: pct ? Math.min(100, Number(pct[1])) : 0,
      confidence: !SESSION.test(title) && (allDated || STRONG.test(title)) ? 'high' : 'low',
      line: seg.replace(/\t/g, '  ').trim().slice(0, 180),
      sourceLabel: opts.sourceLabel || '',
    });
  }
  return out;
}

const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'for', 'due', 'by', 'at', 'in', 'on', 'to', 'pm', 'am', 'assignment', 'upload', 'submit', 'submission']);
// Matching compares every candidate with every Canvas item, so each title is split only once.
const tokenCache = new Map();
const TOKEN_CACHE_MAX = 20000;
function tokens(s) {
  let t = tokenCache.get(s);
  if (!t) {
    if (tokenCache.size >= TOKEN_CACHE_MAX) tokenCache.clear();
    t = new Set(String(s).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)));
    tokenCache.set(s, t);
  }
  return t;
}

export function similarity(a, b) {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

// True if a candidate is already represented by a Canvas item in the same course.
export function matchesCanvas(cand, items) {
  const t = new Date(cand.dueAt).getTime();
  return items.some((i) => {
    const gap = Math.abs(new Date(i.dueAt).getTime() - t);
    if (gap > 7 * DAY) return false; // no title match counts this far apart
    const sim = similarity(cand.title, i.title);
    return (gap <= 1.5 * DAY && sim >= 0.34) || (gap <= 7 * DAY && sim >= 0.8);
  });
}

// True if a title names an assessment ("Final project", "Quiz 2"), not just a topic or a person.
export const hasAssessmentWord = (title) => STRONG.test(title);

export const CHANGE_CUE = /\b(mov(?:e|ed|ing|es)|postpon\w*|reschedul\w*|chang(?:e|ed|ing|es)|push(?:ed|ing|es)?|extend\w*|extension|delay\w*|now due|new due date|new date|instead)\b/i;

// Dates that an announcement says have changed.
export function extractChanges(text, opts = {}) {
  return extractCandidates(text, { ...opts, cue: CHANGE_CUE });
}

// A Canvas (or other) item that is clearly the same work as the candidate but on a different
// day. Null when something agrees with the candidate, or when the title is ambiguous (several
// similar items, as in a weekly series), so that a series does not raise false conflicts.
export function findConflict(cand, items) {
  const t = new Date(cand.dueAt).getTime();
  const similar = [];
  for (const i of items) {
    if (similarity(cand.title, i.title) < 0.5) continue;
    const gap = Math.abs(new Date(i.dueAt).getTime() - t);
    if (gap <= 1.5 * DAY) return null;
    similar.push({ item: i, days: Math.round(gap / DAY) });
  }
  return similar.length === 1 && similar[0].days <= 60 ? similar[0] : null;
}
