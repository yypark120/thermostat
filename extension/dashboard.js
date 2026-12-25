import { UPDATE_HELP_URL } from './updates.js';
import { ORIGIN } from './canvas.js';
import { DEFAULT_KINDS, dailyLoad, weeklyLoad, levelFn, crunchWeeks, dayKey, addDays, weekKeyOf } from './score.js';
import { mergeSyllabus, syncCourse, mergeRescan } from './syllabus.js';
import { undatedShare, weightSource } from './grading.js';
import { PARSER_VERSION } from './dates.js';
import { parsers } from './parsers.js';
import { computeConflicts, recordChoice, toggleChoice } from './conflicts.js';
import { bindThemeControl, savePref, motionReduced } from './theme.js';
import { newestFirst } from './diff.js';
import { HEAT_WORDS, termSeries, heatIndex, heatWord, setpointLoad, monotonePath, daysOverSetpoint } from './heat.js';

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) e.append(k);
  return e;
}

const keyDate = (key) => new Date(`${key}T12:00:00`);
// The calendar formats thousands of dates per draw, and toLocaleDateString builds a new formatter
// each time, so these are reused. load() remakes them in case the time zone has changed.
let dateFormats;
function makeDateFormats() {
  const f = (options) => new Intl.DateTimeFormat('en-US', options);
  dateFormats = { short: f({ month: 'short', day: 'numeric' }), long: f({ weekday: 'short', month: 'short', day: 'numeric' }), time: f({ hour: 'numeric', minute: '2-digit' }) };
}
makeDateFormats();
// format() throws on an invalid date where toLocaleDateString returns "Invalid Date".
const formatDate = (format, d) => (Number.isNaN(d.getTime()) ? 'Invalid Date' : format.format(d));
const fmtShort = (d) => formatDate(dateFormats.short, d);
const fmtLong = (d) => formatDate(dateFormats.long, d);
const fmtTime = (iso) => formatDate(dateFormats.time, new Date(iso));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const KIND_LABEL = { reading: 'Reading', exam: 'Exam', project: 'Project', paper: 'Paper', problemset: 'Problem set', quiz: 'Quiz', discussion: 'Discussion', other: 'Other' };

let data = null; // what load() last read
let scope = 'remaining';
let selected = null; // the day key shown in the detail panel
let scopeSet = false;
let heatOf = () => 0; // heat level 0-4 for a load, set when the map is drawn
let firstDraw = true; // entrance animations run once, not on every refresh
let mapAt = 0; // where the heat map last put its own scroll; anywhere else means the reader moved it
let seriesCache = null;
const NS = 'http://www.w3.org/2000/svg';
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// ---------- tabs ----------

const TABS = ['overview', 'updates', 'settings'];

function showTab(name) {
  if (!TABS.includes(name)) name = 'overview';
  for (const t of TABS) {
    $(t).hidden = t !== name;
    document.querySelector(`.rail [data-tab="${t}"]`).setAttribute('aria-selected', String(t === name));
  }
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  if (name === 'updates') markSeen();
}

async function markSeen() {
  await chrome.storage.local.set({ unseen: 0 });
  chrome.action.setBadgeText({ text: '' });
  $('updCount').hidden = true;
}

// ---------- load ----------

async function load() {
  makeDateFormats();
  const s = await chrome.storage.local.get(['snapshot', 'state', 'log', 'settings', 'syllabus', 'overrides', 'dismissed', 'choices', 'unseen', 'palette', 'contrast', 'counts', 'motion']);
  if (!s.settings?.setupDone) { location.replace('setup.html'); return; }
  const granted = await chrome.permissions.contains({ origins: [ORIGIN] });
  const snapshot = s.snapshot || null;
  const overrides = s.overrides || {};
  const syllabus = s.syllabus || {};
  const items = snapshot ? mergeSyllabus(snapshot.items, syllabus, snapshot.courses, overrides, { readings: s.settings?.readings !== false }) : [];
  const all = snapshot ? computeConflicts({ items: snapshot.items, syllabus, courses: snapshot.courses, overrides, dismissed: s.dismissed || [] }) : [];
  data = { s, granted, snapshot, items, open: all.filter((c) => !c.resolved), explained: all.filter((c) => c.resolved), syllabusCount: items.length - (snapshot?.items.length || 0) };
  if (!scopeSet) { scope = s.settings.includeDone ? 'all' : 'remaining'; scopeSet = true; }
  render();
  rescanStale();
}

// Syllabi are read again here when the parser improves or a day has passed (the background
// worker cannot load pdf.js). Sources whose files have not changed keep their earlier results.
let rescanning = false;
const retried = new Set(); // unfinished courses get one more try each time the dashboard is opened
async function rescanStale() {
  const { snapshot, granted } = data;
  if (rescanning || !granted || !snapshot) return;
  // Also once a day, since instructors edit syllabi mid-term. Unchanged files are not downloaded again.
  const dayAgo = Date.now() - 24 * 3600e3;
  const stale = snapshot.courses.filter((c) => {
    const st = data.s.syllabus?.[c.id];
    if (st?.incomplete && !retried.has(c.id)) return true;
    if (!st?.sources?.length) return false;
    return (st.parsedAt || 0) < dayAgo || st.sources.some((x) => x.kind !== 'manual' && x.status === 'ok' && x.pv !== PARSER_VERSION);
  });
  if (!stale.length) return;
  rescanning = true;
  $('status').textContent = `Checking ${stale.length === 1 ? 'a syllabus' : `${stale.length} syllabi`} for changes…`;
  try {
    for (const c of stale) {
      retried.add(c.id);
      const { syllabus: before = {} } = await chrome.storage.local.get('syllabus');
      const scanned = await syncCourse(fetch, c, before[c.id] || {}, parsers);
      const { syllabus = {} } = await chrome.storage.local.get('syllabus');
      syllabus[c.id] = mergeRescan(before[c.id], scanned, syllabus[c.id]);
      await chrome.storage.local.set({ syllabus });
    }
  } catch (e) {
    console.warn('Thermostat: could not re-read syllabi', e);
  } finally {
    rescanning = false;
    renderStatus();
  }
}

function render() {
  const { s, snapshot, items, open, explained } = data;
  renderStatus();
  $('scope').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.s === scope)));
  const unseen = s.unseen || 0;
  $('updCount').hidden = !unseen || location.hash === '#updates';
  $('updCount').textContent = String(Math.min(unseen, 99));

  const daily = dailyLoad(items, DEFAULT_KINDS, { includeDone: scope === 'all' });
  renderConflicts(open);
  const series = termSeries(daily, dayKey(new Date()));
  seriesCache = { daily, series };
  renderMap(daily); // first: it sets the color scale the hero's sparkline uses
  renderHero(items, daily, series);
  renderChart();
  renderWeeks(daily, series);
  firstDraw = false;
  renderFeed(s.log || [], explained, s.choices || []);
  renderSettings(s.settings, snapshot);
}

function renderStatus() {
  const { s, granted, snapshot, open, syllabusCount } = data;
  const status = $('status');
  status.replaceChildren();
  $('strip').classList.remove('warn');
  const warn = (text, link, after = '') => { $('strip').classList.add('warn'); status.append(text, link ? el('a', { href: link.href, textContent: link.text, target: link.blank ? '_blank' : '' }) : '', after); };
  // When a check fails, the numbers on screen are from the last good one; say when that was.
  const asOf = snapshot ? ` Showing data from ${new Date(snapshot.fetchedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : '';
  if (!granted) warn('Thermostat no longer has access to Canvas. ', { href: 'setup.html', text: 'Reconnect' });
  else if (s.state?.status === 'needs-login') warn('Your Canvas sign-in expired. ', { href: 'https://umich.instructure.com/login', text: 'Sign in to Canvas', blank: true }, `, then press Refresh.${asOf}`);
  else if (s.state?.status === 'error') warn(`The last refresh failed (${s.state.error}).${asOf}`);
  else if (snapshot) {
    const parts = [plural(snapshot.courses.length, 'course'), plural(snapshot.items.length, 'Canvas item')];
    if (syllabusCount) parts.push(`${syllabusCount} from syllabi`);
    if (s.state?.failedCourses) parts.push(`${plural(s.state.failedCourses, 'course')} could not load`);
    status.textContent = `${parts.join(' · ')} · checked ${new Date(snapshot.fetchedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
  } else status.textContent = 'Nothing loaded yet. Press Refresh.';
}

// ---------- conflicts ----------

const TYPE_TEXT = {
  'syllabus-canvas': 'The syllabus and Canvas give different dates.',
  'announcement-canvas': 'An announcement changed this date. Canvas still shows the old one.',
  'announcement-syllabus': 'An announcement changed this date. The syllabus still shows the old one.',
  'syllabus-syllabus': 'Two syllabus files give different dates.',
  'announced-new': 'An announcement gives a date that is not in Canvas or your syllabi.',
};

// True for a conflict side holding a date the student picked earlier, not Canvas's.
const isMine = (s) => s?.label === 'Your choice';
const MINE_TEXT = {
  'syllabus-canvas': 'The syllabus gives a different date from the one you chose.',
  'announcement-canvas': 'An announcement gives a different date from the one you chose.',
};

function side(s, extra = '') {
  const label = s.url ? el('a', { href: s.url, target: '_blank', rel: 'noreferrer', textContent: s.label }) : s.label;
  return el('div', { className: `side${extra}` }, el('span', { className: 'lab' }, label), el('span', { className: 'dt', textContent: fmtLong(new Date(s.dueAt)) }));
}

function renderConflicts(open) {
  const badge = $('confCount');
  badge.hidden = !open.length;
  badge.textContent = String(open.length);
  const box = $('conflicts');
  box.replaceChildren();
  if (!open.length) {
    box.append(el('div', { className: 'allclear' }, el('i'), 'All clear. Canvas, your syllabi and announcements agree.'));
    return;
  }
  box.append(el('p', { className: 'hint', style: 'padding: 6px 14px 0; margin: 0', textContent: `These disagree. ${open.some((c) => isMine(c.right)) ? 'The date on the right' : "Canvas's date"} is used until you choose.` }));
  for (const c of open) {
    const actions = el('div', { className: 'row' });
    if (c.apply) actions.append(el('button', { className: 'btn sm pri', textContent: `Use ${fmtShort(new Date(c.apply.dueAt))}`, onclick: () => choose('use', c) }));
    actions.append(el('button', { className: 'btn sm ghost', textContent: !c.apply ? 'Dismiss' : isMine(c.right) ? 'Keep your date' : 'Keep Canvas date', onclick: () => choose(c.apply ? 'keep' : 'dismiss', c) }));
    box.append(el('div', { className: 'conf' },
      el('div', { className: 'ct' }, c.title, el('span', { className: 'tag', textContent: c.course })),
      el('p', { className: 'hint', textContent: (isMine(c.right) ? MINE_TEXT : TYPE_TEXT)[c.type] }),
      el('div', { className: 'cmp' }, side(c.left), el('span', { className: 'vs', textContent: '→' }), c.right ? side(c.right) : el('div', { className: 'side' }, el('span', { className: 'lab', textContent: 'Canvas and syllabi' }), el('span', { className: 'dt', textContent: 'No date' }))),
      actions));
  }
}


const CHOICE_KEYS = ['overrides', 'dismissed', 'choices'];

// Every choice goes through here so it lands in the history and can be undone.
async function choose(action, c = null) {
  const next = recordChoice(await chrome.storage.local.get(CHOICE_KEYS), action, c);
  await chrome.storage.local.set(next);
  await load();
  const e = next.choices[0];
  if (action === 'restore-all' || action === 'reset-all') { if (!e.count) return; }
  toast(choiceSummary(e), e.id);
}

async function flipChoice(id) {
  const next = toggleChoice(await chrome.storage.local.get(CHOICE_KEYS), id);
  await chrome.storage.local.set(next);
  await load();
  const e = next.choices.find((x) => x.id === id);
  toast(`${e.undoneAt ? 'Undid' : 'Redid'}: ${choiceSummary(e)}`);
}

function choiceSummary(e) {
  if (e.action === 'use') return `${e.title} now uses ${fmtShort(new Date(e.apply.dueAt))}`;
  if (e.action === 'keep') return `${e.title} keeps ${isMine(e.right) ? 'your' : "Canvas's"} ${fmtShort(new Date(e.right.dueAt))}`;
  if (e.action === 'dismiss' || e.action === 'hide') return `${e.title} hidden`;
  if (e.action === 'restore-all') return `Restored ${plural(e.count || 0, 'dismissed conflict')}`;
  return `${plural(e.count || 0, 'item')} back on Canvas dates`;
}

let toastTimer = 0;
function toast(text, undoId) {
  const t = $('toast');
  t.replaceChildren(el('span', { textContent: text }));
  if (undoId) t.append(el('button', { className: 'btn sm ghost', textContent: 'Undo', onclick: () => { t.hidden = true; flipChoice(undoId); } }));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 7000);
}


// ---------- activity: Canvas changes, announcement updates, your choices ----------

let feedFilter = 'all';
const dayLabel = (t) => {
  const k = dayKey(new Date(t));
  const today = dayKey(new Date());
  return k === today ? 'Today' : k === addDays(today, -1) ? 'Yesterday' : fmtLong(keyDate(k));
};

function feedEntries(log, explained, choices) {
  const out = [];
  for (const c of log) {
    const it = c.item;
    const what = c.type === 'moved' ? `Moved ${fmtShort(new Date(c.from))} → ${fmtShort(new Date(it.dueAt))}`
      : c.type === 'points' ? `Points ${c.from} → ${it.points}`
      : c.type === 'added' ? `New, due ${fmtShort(new Date(it.dueAt))}`
      : 'Removed from Canvas';
    const impact = c.impact?.rank ? `week of ${fmtShort(keyDate(c.impact.week))} is now #${c.impact.rank} hottest` : '';
    out.push({ kind: 'canvas', tone: c.type, at: c.seenAt, title: it.title, course: it.course, what: [what, impact].filter(Boolean).join(' · '), url: it.url });
  }
  for (const c of explained) {
    const link = c.because?.url ? el('a', { href: c.because.url, target: '_blank', rel: 'noreferrer', textContent: 'announcement' }) : 'announcement';
    out.push({ kind: 'ann', tone: 'ann', at: c.because?.postedAt || c.right.dueAt, title: c.title, course: c.course,
      what: [`Moved ${fmtShort(new Date(c.left.dueAt))} → `, el('b', { textContent: fmtShort(new Date(c.right.dueAt)) }), ' by ', link, `. ${isMine(c.right) ? 'You are using' : 'Canvas has'} the new date; the syllabus still shows the old one.`],
      action: { label: 'Hide', fn: () => choose('hide', c) } });
  }
  for (const e of choices) {
    if (e.action === 'restore-all' || e.action === 'reset-all') continue;
    const what = e.action === 'use' ? `You used ${fmtShort(new Date(e.apply.dueAt))} (${(e.left.label || '').replace(/\s*\(.*\)$/, '').toLowerCase()}) over ${isMine(e.right) ? 'your earlier' : "Canvas's"} ${fmtShort(new Date(e.right.dueAt))}`
      : e.action === 'keep' ? `You kept ${isMine(e.right) ? 'your' : "Canvas's"} ${fmtShort(new Date(e.right.dueAt))} over ${fmtShort(new Date(e.left.dueAt))}`
      : e.action === 'hide' ? 'You hid this update' : 'You dismissed this conflict';
    out.push({ kind: 'mine', tone: e.undoneAt ? 'undone' : 'mine', at: e.at, title: e.title, course: e.course,
      what: e.undoneAt ? `${what} · undone ${fmtTime(e.undoneAt)}` : what, undone: !!e.undoneAt,
      action: { label: e.undoneAt ? 'Redo' : 'Undo', fn: () => flipChoice(e.id) } });
  }
  return out.sort(newestFirst);
}

function renderFeed(log, explained, choices) {
  const all = feedEntries(log, explained, choices);
  $('feedFilter').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === feedFilter)));
  const shown = all.filter((e) => feedFilter === 'all' || e.kind === feedFilter).slice(0, 150);
  const box = $('feed');
  box.replaceChildren();
  if (!shown.length) {
    box.append(el('div', { className: 'empty', textContent: feedFilter === 'all' ? 'Nothing yet. Canvas changes, announcement updates and your date choices show up here.' : 'Nothing here yet.' }));
  }
  let day = '';
  for (const e of shown) {
    const d = dayLabel(e.at);
    if (d !== day) { day = d; box.append(el('div', { className: 'fday', textContent: d })); }
    const title = e.url ? el('a', { href: e.url, target: '_blank', rel: 'noreferrer', textContent: e.title }) : e.title;
    box.append(el('div', { className: `frow ${e.tone}${e.undone ? ' undone' : ''}` },
      el('span', { className: 'ftime', textContent: fmtTime(e.at) }),
      el('i', { className: 'fdot', title: { canvas: 'Canvas', ann: 'Announcement', mine: 'Your choice' }[e.kind] }),
      el('div', { className: 'fbody' }, el('div', { className: 'ft' }, title, el('span', { className: 'tag', textContent: e.course })), el('div', { className: 'fm' }, ...[].concat(e.what))),
      e.action ? el('button', { className: 'btn sm ghost', textContent: e.action.label, onclick: e.action.fn }) : el('span')));
  }
  const n = (k) => all.filter((e) => e.kind === k).length;
  const tally = (k, label, sub) => el('button', { className: `trow${feedFilter === k ? ' on' : ''}`, onclick: () => { feedFilter = feedFilter === k ? 'all' : k; renderFeed(log, explained, choices); } },
    el('i', { className: `fdot ${k}` }), el('span', {}, label, el('small', { textContent: sub })), el('b', { textContent: String(n(k)) }));
  $('tally').replaceChildren(
    tally('canvas', 'Canvas changes', 'added, moved, removed'),
    tally('ann', 'Announcement updates', 'dates changed after the syllabus'),
    tally('mine', 'Your choices', 'each can be undone'));
}

// ---------- hero: gauge, readouts, sparkline ----------

let gauge = null;
const G = { cx: 120, cy: 118, r: 84, start: 135, sweep: 270 };
const ZONES = [[0, 25, 'var(--h1)'], [25, 50, 'var(--h2)'], [50, 75, 'var(--h3)'], [75, 100, 'var(--h4)']];

function buildGauge() {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 240 214');
  const mk = (tag, attrs, parent = svg) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); parent.append(e); return e; };
  const ang = (v) => G.start + (G.sweep * v) / 100;
  const pt = (deg, rad) => [G.cx + rad * Math.cos((deg * Math.PI) / 180), G.cy + rad * Math.sin((deg * Math.PI) / 180)];
  const arc = (v0, v1, rad) => { const [x0, y0] = pt(ang(v0), rad); const [x1, y1] = pt(ang(v1), rad); return `M${x0.toFixed(2)},${y0.toFixed(2)}A${rad},${rad} 0 ${ang(v1) - ang(v0) > 180 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`; };

  const defs = mk('defs', {});
  const grad = mk('linearGradient', { id: 'gaugeGrad', gradientUnits: 'userSpaceOnUse', x1: 30, y1: 0, x2: 210, y2: 0 }, defs);
  [['0', 'var(--h1)'], ['.4', 'var(--h2)'], ['.72', 'var(--h3)'], ['1', 'var(--h4)']].forEach(([o, c]) => mk('stop', { offset: o, style: `stop-color: ${c}` }, grad));

  // Zones outside the dial: the last one is the redline.
  for (const [a, b, color] of ZONES) mk('path', { d: arc(a + 0.6, b - 0.6, G.r + 21), class: 'zone', style: `stroke: ${color}` });
  for (let v = 0; v <= 100; v += 2) {
    const major = v % 10 === 0;
    const [x0, y0] = pt(ang(v), G.r + 8);
    const [x1, y1] = pt(ang(v), G.r + (major ? 16 : 13));
    mk('line', { x1: x0, y1: y0, x2: x1, y2: y1, class: `tick${major ? ' major' : ''}` });
  }
  // No 0 and 100 labels: they sat beside the reading, and the needle crossed them at the ends of the scale.
  for (const v of [25, 50, 75]) {
    const [x, y] = pt(ang(v), G.r - 20);
    const t = mk('text', { x, y: y + 3.5, class: 'lab' });
    t.textContent = String(v);
  }
  mk('path', { d: arc(0, 100, G.r), class: 'track' });
  const len = (G.r * G.sweep * Math.PI) / 180;
  const val = mk('path', { d: arc(0, 100, G.r), class: 'val', 'stroke-dasharray': len, 'stroke-dashoffset': len });
  const needle = mk('g', { class: 'needle', style: `transform: rotate(${G.start}deg)` });
  mk('polygon', { points: `${G.cx - 16},${G.cy - 2.6} ${G.cx + G.r - 4},${G.cy - 0.7} ${G.cx + G.r - 4},${G.cy + 0.7} ${G.cx - 16},${G.cy + 2.6}`, class: 'blade' }, needle);
  mk('polygon', { points: `${G.cx + G.r - 22},${G.cy - 1.9} ${G.cx + G.r - 4},${G.cy - 0.7} ${G.cx + G.r - 4},${G.cy + 0.7} ${G.cx + G.r - 22},${G.cy + 1.9}`, class: 'tipcolor' }, needle);
  mk('circle', { cx: G.cx, cy: G.cy, r: 7.5, class: 'hub' });
  mk('circle', { cx: G.cx, cy: G.cy, r: 2.6, class: 'hubdot' });

  const read = el('div', { className: 'read' }, el('div', { className: 'num', textContent: '0' }), el('div', { className: 'word' }));
  $('gauge').replaceChildren(svg, read);
  gauge = { val, needle, len, num: read.querySelector('.num'), word: read.querySelector('.word'), shown: 0 };
}

function setGauge(index) {
  if (!gauge) buildGauge();
  const g = gauge;
  const target = clamp(index, 0, 100);
  requestAnimationFrame(() => {
    g.val.setAttribute('stroke-dashoffset', String(g.len * (1 - target / 100)));
    g.needle.style.transform = `rotate(${G.start + (G.sweep * target) / 100}deg)`;
  });
  const from = g.shown;
  const t0 = performance.now();
  const dur = motionReduced() ? 0 : 900;
  const step = (now) => {
    const k = dur ? Math.min(1, (now - t0) / dur) : 1;
    const eased = 1 - (1 - k) ** 3;
    g.num.textContent = String(Math.round(from + (target - from) * eased)); // the ° hangs outside, via CSS, so the number stays centered
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  g.shown = target;
  g.word.textContent = heatWord(target);
  $('gauge').setAttribute('aria-label', `Heat index ${target} degrees of 100 for the next 7 days: ${heatWord(target).toLowerCase()}`);
}

function renderHero(items, daily, series) {
  const today = dayKey(new Date());
  const { index } = heatIndex(series, today);
  document.documentElement.style.setProperty('--heat', String(index / 100));
  setGauge(index);

  const weekStart = weekKeyOf(today);
  const weekEnd = addDays(weekStart, 6);
  const horizon = addDays(today, 6);
  const upcoming = items.filter((i) => !i.submitted && dayKey(i.dueAt) >= today).sort((a, b) => (a.dueAt < b.dueAt ? -1 : 1));
  const thisWeek = upcoming.filter((i) => dayKey(i.dueAt) <= weekEnd);
  const next7 = upcoming.filter((i) => dayKey(i.dueAt) <= horizon);
  const perDay = new Map();
  for (const i of next7) perDay.set(dayKey(i.dueAt), (perDay.get(dayKey(i.dueAt)) || 0) + 1);
  const busiest = [...perDay.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  const heaviest = crunchWeeks(weeklyLoad(daily).filter((w) => w.week >= weekStart), 1)[0];

  const stat = (k, v, sub) => el('div', { className: 'stat' }, el('div', { className: 'k', textContent: k }), el('div', { className: 'v', textContent: v }), el('div', { className: 's', textContent: sub }));
  const hrs = weeklyHours();
  $('stats').replaceChildren(
    hrs.known
      ? stat('Hours a week', `${fmtHours(hrs.total)}h${hrs.known < hrs.of ? '+' : ''}`, hrs.known === hrs.of ? 'Readings, homework, etc.' : `Readings, homework, etc. · ${hrs.known}/${hrs.of} courses`)
      : stat('Hours a week', '–', 'Readings, homework, etc. · set in Settings'),
    stat('Next 7 days', String(next7.length), busiest ? `Busiest ${fmtLong(keyDate(busiest[0]))}, ${busiest[1]}` : 'Clear'),
    stat('Hottest week', heaviest ? fmtShort(keyDate(heaviest.week)) : 'None', heaviest ? plural(heaviest.items.length, 'item') : 'No upcoming work'));

  const nextUp = $('nextup');
  nextUp.replaceChildren(el('div', { className: 'k', textContent: 'Next up' }));
  for (const i of upcoming.slice(0, 6)) {
    const d = dayKey(i.dueAt);
    nextUp.append(el('div', { className: 'nu' }, el('div', { className: 't', textContent: i.title }), el('div', { className: 'm' }, `${i.course} · ${d === today ? 'Today' : fmtLong(keyDate(d))}, `, el('span', { className: 'tm', textContent: fmtTime(i.dueAt) }))));
  }
  if (!upcoming.length) nextUp.append(el('div', { className: 'mut', style: 'padding: 8px 0', textContent: 'Nothing due.' }));

  const next14 = series.filter((s) => s.day >= today && s.day <= addDays(today, 13));
  const max = Math.max(1, ...next14.map((s) => s.load));
  const spark = $('spark');
  spark.replaceChildren();
  next14.forEach((s, i) => {
    const bar = el('i', { className: `l${heatOf(s.load)}${i === 0 ? ' now' : ''}`, title: `${fmtLong(keyDate(s.day))}: ${plural(s.count, 'item')}` });
    bar.style.height = `${Math.max(8, (s.load / max) * 100)}%`;
    bar.style.setProperty('--c', String(i));
    if (!firstDraw) bar.style.animation = 'none';
    spark.append(bar);
  });
  // A warning light, as on a car's instrument cluster, for the busiest day coming up. Its color follows that day's heat.
  const peakDay = next14.reduce((m, s) => (s.load > m.load ? s : m), { load: 0 });
  const sticker = $('sticker');
  sticker.disabled = !peakDay.load;
  if (peakDay.load) {
    const d = keyDate(peakDay.day), lvl = heatOf(peakDay.load);
    $('stickerText').textContent = `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getDate()}`;
    sticker.dataset.level = String(Math.max(1, lvl));
    sticker.title = `Busiest day coming up: ${fmtLong(d)} (${HEAT_WORDS[lvl]})`;
    sticker.setAttribute('aria-label', `Show the busiest day coming up, ${fmtLong(d)}`);
    sticker.onclick = () => select(peakDay.day, daily);
  } else {
    // Nothing coming up: the lamp stays dark, as a tell-tale does when there's nothing to warn about.
    delete sticker.dataset.level;
    $('stickerText').textContent = 'None';
    sticker.title = 'No busy days in the next 14';
    sticker.removeAttribute('aria-label');
    sticker.onclick = null;
  }
  $('sparkMax').textContent = next14.some((s) => s.load) ? `peak ${fmtLong(keyDate(next14.reduce((m, s) => (s.load > m.load ? s : m)).day))}` : 'clear';
}

// ---------- thermograph ----------

let limitDrag = false;

function setpointPct() {
  return clamp(Number(data?.s.settings?.setpoint ?? 70), 20, 100);
}

function renderChart() {
  const host = $('chart');
  if (!seriesCache || !seriesCache.series.length) { host.replaceChildren(el('div', { className: 'empty', textContent: 'Nothing to chart yet.' })); $('spRead').textContent = ''; return; }
  const { daily, series } = seriesCache;
  const today = dayKey(new Date());
  const W = Math.max(320, host.clientWidth - 20 || 700);
  const H = Math.max(140, (host.clientHeight || 210) - 12), PAD = 10, TOP = 18, BOT = 22;
  const plotH = H - TOP - BOT;
  const n = series.length;
  const peak = Math.max(1, ...series.map((s) => s.load));
  const x = (i) => PAD + ((W - PAD * 2) * i) / Math.max(1, n - 1);
  const yOf = (load) => TOP + plotH * (1 - Math.sqrt(Math.max(0, load) / (peak * 1.08))); // square-root scale keeps light weeks visible
  const pts = series.map((s, i) => [x(i), yOf(s.load)]);
  const pct = setpointPct();
  const spY = yOf((peak * pct) / 100);

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Estimated load per day across the term');
  const mk = (tag, attrs, parent = svg) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); parent.append(e); return e; };
  const defs = mk('defs', {});
  const g1 = mk('linearGradient', { id: 'thGrad', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  mk('stop', { offset: '0', style: 'stop-color: var(--h3); stop-opacity: .55' }, g1);
  mk('stop', { offset: '1', style: 'stop-color: var(--h1); stop-opacity: .04' }, g1);
  const g2 = mk('linearGradient', { id: 'thLine', gradientUnits: 'userSpaceOnUse', x1: 0, y1: TOP, x2: 0, y2: H - BOT }, defs);
  mk('stop', { offset: '0', style: 'stop-color: var(--h4)' }, g2);
  mk('stop', { offset: '.5', style: 'stop-color: var(--h3)' }, g2);
  mk('stop', { offset: '1', style: 'stop-color: var(--h2)' }, g2);
  const clip = mk('clipPath', { id: 'hotClip' }, defs);
  mk('rect', { x: 0, y: 0, width: W, height: spY }, clip);

  const grid = mk('g', { class: 'gl' });
  for (const f of [0.25, 0.5, 0.75]) { const y = TOP + plotH * f; mk('line', { x1: PAD, x2: W - PAD, y1: y, y2: y }, grid); }
  const base = H - BOT;
  const line = monotonePath(pts);
  mk('path', { d: `${line}L${x(n - 1)},${base}L${x(0)},${base}Z`, class: 'area' });
  mk('path', { d: `${line}L${x(n - 1)},${base}L${x(0)},${base}Z`, class: 'hot', 'clip-path': 'url(#hotClip)' });
  mk('path', { d: line, class: 'line' });

  const ax = mk('g', { class: 'ax' });
  series.forEach((s, i) => {
    if (s.day.endsWith('-01') || (i === 0 && keyDate(s.day).getDate() <= 3)) {
      const d = keyDate(s.day);
      const t = mk('text', { x: x(i), y: H - 6, 'text-anchor': i < 5 ? 'start' : 'middle' }, ax);
      t.textContent = d.toLocaleDateString('en-US', { month: 'short' });
    }
  });

  const ti = series.findIndex((s) => s.day === today);
  if (ti >= 0) {
    const now = mk('g', { class: 'now' });
    mk('line', { x1: x(ti), x2: x(ti), y1: TOP - 4, y2: base }, now);
    const t = mk('text', { x: x(ti), y: TOP - 6, 'text-anchor': 'middle' }, now);
    t.textContent = 'today';
  }

  const sp = mk('g', { class: 'sp' });
  mk('line', { x1: PAD, x2: W - PAD, y1: spY, y2: spY }, sp);
  const hit = mk('line', { x1: PAD, x2: W - PAD, y1: spY, y2: spY, class: 'hit' }, sp);
  const lab = mk('text', { x: PAD + 2, y: spY - 5 }, sp);
  lab.textContent = `limit ${Math.round(pct)}°`;
  const handle = mk('circle', { cx: W - PAD - 6, cy: spY, r: 6, class: 'handle', tabindex: 0, role: 'slider', 'aria-label': 'Heat limit', 'aria-valuemin': 20, 'aria-valuemax': 100, 'aria-valuenow': Math.round(pct) }, sp);

  const xh = mk('g', { class: 'xh', style: 'display: none' });
  mk('line', { y1: TOP - 4, y2: base }, xh);
  const dot = mk('circle', { r: 4 }, xh);
  const cap = mk('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent' });
  svg.appendChild(sp); // the limit sits above the hover layer so it can be grabbed

  const tip = el('div', { className: 'tip' });
  host.replaceChildren(svg, tip);

  const idxAt = (clientX) => clamp(Math.round(((clientX - svg.getBoundingClientRect().left) * (W / svg.clientWidth) - PAD) / ((W - PAD * 2) / Math.max(1, n - 1))), 0, n - 1);
  const clearHover = () => { xh.style.display = 'none'; tip.style.opacity = '0'; $('heat').querySelectorAll('.hov').forEach((c) => c.classList.remove('hov')); };
  cap.addEventListener('pointermove', (e) => {
    if (limitDrag) return;
    const i = idxAt(e.clientX);
    const s = series[i];
    xh.style.display = '';
    xh.querySelector('line').setAttribute('x1', x(i)); xh.querySelector('line').setAttribute('x2', x(i));
    dot.setAttribute('cx', x(i)); dot.setAttribute('cy', yOf(s.load));
    tip.replaceChildren(el('b', { textContent: fmtLong(keyDate(s.day)) }), el('br'), el('span', { textContent: `Heat ${Math.round((100 * s.load) / peak)}° · ${plural(s.count, 'item')}` }));
    // Keep the tooltip inside the chart: near either edge it slides in, near the top it drops below the point.
    const hr = host.getBoundingClientRect();
    const sr = svg.getBoundingClientRect();
    const px = sr.left - hr.left + (x(i) / W) * sr.width;
    const py = sr.top - hr.top + (yOf(s.load) / H) * sr.height;
    const half = tip.offsetWidth / 2 + 4;
    tip.style.left = `${Math.min(Math.max(px, half), hr.width - half)}px`;
    const below = py - tip.offsetHeight - 14 < 0;
    tip.classList.toggle('below', below);
    tip.style.top = `${below ? py + 14 : py}px`;
    tip.style.opacity = '1';
    $('heat').querySelectorAll('.hov').forEach((c) => c.classList.remove('hov'));
    $('heat').querySelector(`[data-day="${s.day}"]`)?.classList.add('hov');
  });
  cap.addEventListener('pointerleave', clearHover);
  cap.addEventListener('click', (e) => { const s = series[idxAt(e.clientX)]; select(s.day, daily); });

  // Dragging the limit line (or its handle) sets the alert threshold. The chart re-renders on every
  // move, so the drag state and listeners live on window, not on the elements being replaced.
  const pctAt = (clientY) => {
    const r = $('chart').querySelector('svg').getBoundingClientRect();
    const y = (clientY - r.top) * (H / r.height);
    const f = clamp((base - y) / plotH, 0, 1);
    return clamp(Math.round((f * f * 1.08 * 100) / 5) * 5, 20, 100);
  };
  const startDrag = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    clearHover();
    limitDrag = true;
    document.body.classList.add('dragging-limit');
    const move = (ev) => {
      const next = pctAt(ev.clientY);
      if (next === setpointPct()) return;
      data.s.settings = { ...data.s.settings, setpoint: next };
      renderChart();
      renderWeeks(seriesCache.daily, seriesCache.series);
    };
    const end = async () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      limitDrag = false;
      document.body.classList.remove('dragging-limit');
      await saveSetting({ setpoint: setpointPct() });
      $('setPoint').value = String(setpointPct());
      $('setPointVal').textContent = `${setpointPct()}°`;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  for (const target of [handle, hit]) target.addEventListener('pointerdown', startDrag);
  handle.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowUp' ? 5 : e.key === 'ArrowDown' ? -5 : 0;
    if (!d) return;
    e.preventDefault();
    data.s.settings = { ...data.s.settings, setpoint: clamp(setpointPct() + d, 20, 100) };
    saveSetting({ setpoint: setpointPct() });
    renderChart();
    renderWeeks(seriesCache.daily, seriesCache.series);
    $('chart').querySelector('.handle')?.focus();
  });

  const over = daysOverSetpoint(series, today, pct, 120);
  $('spRead').replaceChildren(`Heat limit ${Math.round(pct)}° · `, over.length ? el('b', { textContent: `${plural(over.length, 'day')} over` }) : 'nothing over', over.length ? ` · next ${fmtLong(keyDate(over[0]))}` : '');
}

// ---------- map ----------

function renderMap(daily) {
  const level = levelFn([...daily.values()].map((c) => c.load));
  heatOf = level;
  const heat = $('heat');
  const months = $('months');
  const scrolled = $('map').querySelector('.mapwrap').scrollLeft; // emptying the grid resets it
  heat.replaceChildren();
  heat.classList.toggle('anim', firstDraw);
  months.replaceChildren();
  const keys = [...daily.keys()].sort();
  const today = dayKey(new Date());
  if (!keys.length) {
    $('map').querySelector('.mapwrap').hidden = true;
    $('dayHead').replaceChildren(); $('detail').replaceChildren(el('div', { className: 'mut', textContent: 'Nothing to show yet.' }));
    return;
  }
  $('map').querySelector('.mapwrap').hidden = false;

  // Today is always on the map, even when every item is before or after it.
  let day = weekKeyOf(keys[0] < today ? keys[0] : today);
  const last = keys[keys.length - 1];
  const end = addDays(weekKeyOf(last > today ? last : today), 6);
  // Cells fill the panel: as large as both the width and the height allow.
  const host = $('map');
  const GAP = 4;
  const cols = Math.round((keyDate(end) - keyDate(day)) / 864e5 / 7) + 1;
  if (host.clientWidth > 80 && host.clientHeight > 80) {
    const w = (host.clientWidth - 28 - 38 - (cols - 1) * GAP) / cols;
    const h = (host.clientHeight - 12 - 6 - 17 - GAP - 34 - 6 * GAP) / 7;
    const px = clamp(Math.floor(Math.min(w, h)), 12, 44);
    host.style.setProperty('--cell', `${px}px`);
    host.style.setProperty('--gap', `${GAP}px`);
  }
  let col = 0;
  let lastMonth = -1;
  for (; day <= end; day = addDays(day, 1)) {
    if (col % 7 === 0) {
      const mid = keyDate(addDays(day, 3)); // month of the week's Thursday
      if (mid.getMonth() !== lastMonth) {
        lastMonth = mid.getMonth();
        const label = el('span', { textContent: mid.toLocaleDateString('en-US', { month: 'short' }) });
        label.style.left = `calc(${col / 7} * (var(--cell) + var(--gap)))`;
        months.append(label);
      }
    }
    col++;
    const cell = daily.get(day);
    const n = cell?.items.length || 0;
    const b = el('button', { className: `cell l${level(cell?.load || 0)}${day === today ? ' today' : ''}`, type: 'button', title: `${fmtLong(keyDate(day))}${n ? `: ${plural(n, 'item')}` : ''}`, 'aria-label': `${fmtLong(keyDate(day))}, ${HEAT_WORDS[level(cell?.load || 0)].toLowerCase()}, ${plural(n, 'item')}` });
    b.dataset.day = day;
    if (n) b.dataset.n = String(n);
    b.style.setProperty('--c', String(Math.floor((col - 1) / 7)));
    const thisDay = day; // `day` is shared by the whole loop, so capture this cell's own day
    b.addEventListener('click', () => select(thisDay, daily));
    heat.append(b);
  }
  // The size above is an estimate from fixed paddings. Text and scrollbars measure differently across
  // systems (Windows showed a few pixels of scroll), so shrink cells until the grid fits for real.
  const wrap = host.querySelector('.mapwrap');
  for (let px = parseFloat(host.style.getPropertyValue('--cell')) || 18; px > 12 && (wrap.scrollWidth > wrap.clientWidth || host.scrollHeight > host.clientHeight); px--) host.style.setProperty('--cell', `${px - 1}px`);
  // A map wider than its panel shows today, with a third of the width for the weeks before it.
  if (Math.abs(scrolled - mapAt) > 1) wrap.scrollLeft = scrolled;
  else if (wrap.scrollWidth > wrap.clientWidth) {
    const cell = heat.querySelector('.today');
    wrap.scrollLeft += cell.getBoundingClientRect().left - wrap.getBoundingClientRect().left - wrap.clientWidth / 3;
    mapAt = wrap.scrollLeft;
  }
  if (!selected || !heat.querySelector(`[data-day="${selected}"]`)) selected = daily.has(today) ? today : keys.find((k) => k >= today) || today;
  select(selected, daily);
}

function select(day, daily) {
  selected = day;
  $('heat').querySelectorAll('.sel').forEach((x) => x.classList.remove('sel'));
  $('heat').querySelector(`[data-day="${day}"]`)?.classList.add('sel');
  const cell = daily.get(day);
  const today = dayKey(new Date());
  const detail = $('detail');
  // The date and heat sit in the panel's header line, so they stay in view while the list scrolls.
  $('dayHead').replaceChildren(el('b', {}, `${day === today ? 'Today, ' : ''}${fmtLong(keyDate(day))}`), el('span', { className: 'tag', textContent: HEAT_WORDS[heatOf(cell?.load || 0)] }));
  detail.replaceChildren();
  if (!cell) { detail.append(el('div', { className: 'mut', textContent: 'Nothing due or building up.' })); return; }
  const ul = el('ul');
  for (const it of [...cell.items].sort((a, b) => b.weightPct - a.weightPct || (a.dueAt < b.dueAt ? -1 : 1))) {
    const dueDay = dayKey(it.dueAt);
    const when = dueDay === day ? `Due ${fmtTime(it.dueAt)}` : `Due ${fmtLong(keyDate(dueDay))}`;
    const bits = [it.course, KIND_LABEL[it.kind] || cap(it.kind), when];
    if (it.weightPct) bits.push(`about ${it.weightPct}% of grade`);
    if (it.source === 'syllabus') bits.push('from syllabus');
    else if (it.overridden) bits.push(`date from ${it.overridden}`);
    if (it.submitted) bits.push('done');
    const title = it.url ? el('a', { href: it.url, target: '_blank', rel: 'noreferrer', textContent: it.title }) : it.title;
    ul.append(el('li', {}, el('div', { className: 't' }, title), el('div', { className: 'm', textContent: bits.join(' · ') })));
  }
  detail.append(ul);
}

// ---------- weeks, updates, settings ----------

function renderWeeks(daily, series = []) {
  const box = $('weeks');
  box.replaceChildren();
  const top = crunchWeeks(weeklyLoad(daily), 5);
  const { level } = setpointLoad(series, setpointPct());
  const over = (wk) => series.some((s) => s.day >= wk && s.day <= addDays(wk, 6) && s.load > level);
  if (!top.length) { box.append(el('div', { className: 'empty', textContent: 'No weeks to rank yet.' })); return; }
  const max = top[0].load || 1;
  for (const w of top) {
    const names = [...new Set(w.items.map((i) => i.course))].join(', ');
    const bar = el('i');
    bar.style.width = `${Math.max(5, (w.load / max) * 100)}%`;
    box.append(el('div', { className: 'wk' },
      el('div', { className: 'row1' }, el('span', {}, el('b', { textContent: `Week of ${fmtLong(keyDate(w.week))}` }), over(w.week) ? el('span', { className: 'over', textContent: 'over limit' }) : null), el('span', { className: 'm', textContent: plural(w.items.length, 'item') })),
      el('div', { className: 'm', textContent: names }),
      el('div', { className: 'track' }, bar)));
  }
}


// ---------- weekly hours outside class ----------

const fmtHours = (h) => String(Math.round(h * 2) / 2).replace(/\.0$/, '');

// Hours a week a course expects outside class: the student's number if they set one, else
// what the syllabus says (stated outright, or worked out from credit hours).
function courseHours(courseId) {
  const mine = data.s.settings?.hours?.[courseId];
  const w = data.s.syllabus?.[courseId]?.workload;
  const found = w ? { h: (w.low + w.high) / 2, w } : null;
  if (mine != null && mine !== '') return { h: Number(mine), basis: 'you', found };
  return found ? { h: found.h, basis: w.basis, found } : { h: null, basis: null, found: null };
}

function weeklyHours() {
  const courses = data.snapshot?.courses || [];
  const per = courses.map((c) => courseHours(c.id));
  const known = per.filter((x) => x.h != null);
  return { total: known.reduce((a, x) => a + x.h, 0), known: known.length, of: courses.length };
}

function hoursNote(ch) {
  const w = ch.found?.w;
  const range = w ? (w.low === w.high ? `${fmtHours(w.low)}` : `${fmtHours(w.low)}–${fmtHours(w.high)}`) : '';
  if (ch.basis === 'you') return w ? `Your number. Syllabus suggests ${range} h/week.` : 'Your number.';
  if (ch.basis === 'stated') return `Syllabus says ${range} h/week (${w.sourceLabel}).`;
  if (ch.basis === 'credits') return `Estimated: ${w.credits}-credit course × ${2} h per credit (UM standard).`;
  return 'Not in the syllabus. Enter your own estimate.';
}

const WEIGHT_SHORT = { 'canvas-groups': 'Canvas weights', syllabus: 'syllabus weights', 'canvas-points': 'weighted by points' };
function hoursShort(ch) {
  const w = ch.found?.w;
  if (ch.basis === 'you') return 'your hours';
  if (ch.basis === 'stated') return `${w.low === w.high ? fmtHours(w.low) : `${fmtHours(w.low)}–${fmtHours(w.high)}`} h in syllabus`;
  if (ch.basis === 'credits') return `${w.credits} credits → ${fmtHours(ch.h)} h`;
  return 'no hours listed';
}

const WEIGHT_NOTE = {
  'canvas-groups': 'Grade weights: Canvas weighted groups.',
  syllabus: "Grade weights: the syllabus breakdown (Canvas only adds up points).",
  'canvas-points': 'Grade weights: share of Canvas points (no breakdown found).',
};

function renderSettings(settings, snapshot) {
  const KIND_ORDER = ['exam', 'project', 'paper', 'problemset', 'quiz', 'reading', 'discussion', 'other'];
  $('kindTable').tBodies[0].replaceChildren(...KIND_ORDER.filter((k) => DEFAULT_KINDS[k]).map((k) => el('tr', {},
    el('td', { textContent: k === 'problemset' ? 'Problem set / homework' : KIND_LABEL[k] }),
    el('td', { textContent: `× ${DEFAULT_KINDS[k].factor}` }),
    el('td', { textContent: plural(DEFAULT_KINDS[k].spread, 'day') }))));
  $('setReadings').checked = settings.readings !== false;
  $('setMini').checked = settings.miniOnCanvas !== false;
  $('setNotify').checked = settings.notifications !== false;
  $('setDone').checked = !!settings.includeDone;
  $('setEvery').value = String(settings.intervalMin || 30);
  $('setPalette').value = data.s.palette || 'standard';
  $('setCounts').checked = !!data.s.counts;
  $('setContrast').checked = data.s.contrast === 'high';
  $('setMotion').checked = data.s.motion === 'reduce';
  $('setPoint').value = String(setpointPct());
  $('setPointVal').textContent = `${setpointPct()}°`;
  const box = $('courses');
  box.replaceChildren();
  for (const c of snapshot?.courses || []) {
    const n = snapshot.items.filter((i) => i.courseId === c.id).length;
    const ch = courseHours(c.id);
    const input = el('input', { type: 'number', min: 0, max: 60, step: 0.5, className: 'hrs', value: ch.basis === 'you' ? String(ch.h) : '', placeholder: ch.found ? fmtHours(ch.found.h) : '–', title: 'Hours per week outside class' });
    input.setAttribute('aria-label', `Hours per week outside class for ${c.name}`);
    input.addEventListener('change', () => {
      const hours = { ...(data.s.settings.hours || {}) };
      const v = input.value.trim();
      if (v === '' || Number.isNaN(Number(v))) delete hours[c.id]; else hours[c.id] = Math.max(0, Math.min(60, Number(v)));
      saveSetting({ hours }).then(() => render());
    });
    const src = weightSource(c, data.s.syllabus?.[c.id]?.breakdown?.rows);
    const undated = undatedShare(data.items, c.id);
    const undatedNote = undated >= 2 ? ` ${undated}% of the grade has no due dates (participation, for example), so it adds no heat.` : '';
    box.append(el('div', { className: 'item course' },
      el('div', { className: 't', textContent: c.name }),
      el('div', { className: 'm', title: `${hoursNote(ch)} ${WEIGHT_NOTE[src]}${undatedNote}`,
        textContent: `${plural(n, 'item')} · ${WEIGHT_SHORT[src]} · ${hoursShort(ch)}` }),
      undated >= 2 ? el('div', { className: 'm', title: undatedNote.trim(), textContent: `${undated}% of grade has no due dates` }) : null,
      el('label', { className: 'r hrsbox' }, input, el('span', { textContent: 'h/week' }))));
  }
  if (!snapshot?.courses.length) box.append(el('div', { className: 'empty', textContent: 'No courses are being tracked.' }));
}

async function saveSetting(patch) {
  if (data) data.s.settings = { ...data.s.settings, ...patch }; // redraws read this, not storage
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, ...patch } });
}

// ---------- wiring ----------

document.querySelector('.rail').addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]')?.dataset.tab;
  if (t) showTab(t);
});
$('scope').addEventListener('click', (e) => {
  const s = e.target.closest('button')?.dataset.s;
  if (!s) return;
  scope = s;
  scopeSet = true;
  if (data) render();
});
$('refresh').addEventListener('click', async () => {
  const b = $('refresh');
  b.disabled = true;
  b.classList.add('busy');
  b.querySelector('span').textContent = 'Refreshing…';
  try { await chrome.runtime.sendMessage({ type: 'refresh' }); } catch {}
  b.disabled = false;
  b.classList.remove('busy');
  b.querySelector('span').textContent = 'Refresh';
  load();
});
$('setNotify').addEventListener('change', (e) => saveSetting({ notifications: e.target.checked }));
$('setMini').addEventListener('change', (e) => saveSetting({ miniOnCanvas: e.target.checked }));
$('setReadings').addEventListener('change', (e) => saveSetting({ readings: e.target.checked }).then(load));
$('setDone').addEventListener('change', (e) => { saveSetting({ includeDone: e.target.checked }); scope = e.target.checked ? 'all' : 'remaining'; scopeSet = true; if (data) render(); });
$('setPalette').addEventListener('change', (e) => { if (data) data.s.palette = e.target.value; savePref('palette', e.target.value); });
$('setCounts').addEventListener('change', (e) => { if (data) data.s.counts = e.target.checked; savePref('counts', e.target.checked); });
$('setContrast').addEventListener('change', (e) => { if (data) data.s.contrast = e.target.checked ? 'high' : 'normal'; savePref('contrast', e.target.checked ? 'high' : 'normal'); });
$('setMotion').addEventListener('change', (e) => { if (data) data.s.motion = e.target.checked ? 'reduce' : 'system'; savePref('motion', e.target.checked ? 'reduce' : 'system'); });
$('setPoint').addEventListener('input', (e) => {
  if (!data) return;
  data.s.settings = { ...data.s.settings, setpoint: Number(e.target.value) };
  $('setPointVal').textContent = `${e.target.value}°`;
  renderChart();
  renderWeeks(seriesCache.daily, seriesCache.series);
});
$('setPoint').addEventListener('change', (e) => saveSetting({ setpoint: Number(e.target.value) }));
let resizeTimer;
const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!seriesCache || !$('overview') || $('overview').hidden) return; renderChart(); renderMap(seriesCache.daily); }, 120); };
new ResizeObserver(onResize).observe($('chart'));
new ResizeObserver(onResize).observe($('map'));

// The rail's theme button cycles Auto, Light, Dark.
const THEMES = ['auto', 'light', 'dark'];
async function syncThemeLabel() {
  const { theme } = await chrome.storage.local.get({ theme: 'auto' });
  $('themeLabel').textContent = cap(theme);
  return theme;
}
$('themeCycle').addEventListener('click', async () => {
  const cur = await syncThemeLabel();
  const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
  await savePref('theme', next);
  document.querySelectorAll('#theme button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === next)));
});
syncThemeLabel();
// The theme can also change from the control in Settings (theme.js).
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.theme) syncThemeLabel(); });
$('setEvery').addEventListener('change', (e) => saveSetting({ intervalMin: Number(e.target.value) }));
// Bulk resets ask first: they undo many choices at once.
let pendingReset = null;
function askReset(action) {
  const n = action === 'restore-all' ? (data.s.dismissed || []).length : Object.keys(data.s.overrides || {}).length;
  if (!n) { toast(action === 'restore-all' ? 'Nothing is dismissed.' : 'No dates have been changed.'); return; }
  pendingReset = action;
  $('resetAsk').textContent = action === 'restore-all'
    ? `Are you sure? This brings back ${plural(n, 'dismissed conflict')}.`
    : `Are you sure? ${plural(n, 'item')} will go back to Canvas's date.`;
  $('resetGo').textContent = action === 'restore-all' ? 'Restore' : 'Use Canvas dates';
  $('resetRow').hidden = true;
  $('resetConfirm').hidden = false;
  $('resetCancel').focus();
}
function closeReset() { pendingReset = null; $('resetConfirm').hidden = true; $('resetRow').hidden = false; }
$('feedFilter').addEventListener('click', (e) => { const f = e.target.closest('button')?.dataset.f; if (!f || !data) return; feedFilter = f; render(); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-open-how]')) $('howDlg').showModal(); });
$('howClose').addEventListener('click', () => $('howDlg').close());
$('howDlg').addEventListener('click', (e) => { if (e.target === $('howDlg')) $('howDlg').close(); });
$('resetDismissed').addEventListener('click', () => askReset('restore-all'));
$('resetOverrides').addEventListener('click', () => askReset('reset-all'));
$('resetCancel').addEventListener('click', closeReset);
$('resetGo').addEventListener('click', () => { const a = pendingReset; closeReset(); if (a) choose(a); });
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && (changes.snapshot || changes.log || changes.syllabus || changes.choices || changes.state)) load(); });

// ---------- updates ----------
// A note in the top bar when GitHub has a newer release, and the version line in Settings with a
// manual check. The service worker does the checking (updates.js).
function renderUpdate(u) {
  const { version: running, update_url } = chrome.runtime.getManifest();
  if (update_url) { $('ver').textContent = `Thermostat ${running}. Everything stays in this browser.`; return; }
  const note = $('updNote');
  const available = u?.status === 'available';
  note.hidden = !available;
  if (available) { note.href = UPDATE_HELP_URL; note.textContent = `Version ${u.latest} is out · How to update`; }
  const when = u?.checkedAt ? new Date(u.checkedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const state = !u ? 'Not checked yet'
    : available ? el('span', {}, `${u.latest} is available. `, el('a', { href: UPDATE_HELP_URL, target: '_blank', rel: 'noopener', textContent: 'How to update' }))
    : u.status === 'current' ? `Up to date · checked ${when}`
    : `Couldn't reach GitHub · tried ${when}`;
  const check = el('button', { className: 'lnk', textContent: 'Check for updates' });
  check.addEventListener('click', async () => {
    check.disabled = true; check.textContent = 'Checking…';
    try { renderUpdate(await chrome.runtime.sendMessage({ type: 'check-updates', force: true })); } catch { check.disabled = false; check.textContent = 'Check for updates'; }
  });
  $('ver').replaceChildren(el('span', { textContent: `Thermostat ${running}. Everything stays in this browser.` }), el('br'), state, ' · ', check);
}
chrome.storage.local.get('update').then(({ update }) => renderUpdate(update));
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.update) renderUpdate(changes.update.newValue); });
chrome.runtime.sendMessage({ type: 'check-updates', remote: true }).catch(() => {});
window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));

bindThemeControl();
showTab(location.hash.slice(1));
load();
