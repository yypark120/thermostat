import { ORIGIN, BASE, fetchSnapshot, checkSession } from './canvas.js';
import { syncCourse, parseManual, addManual, isAccepted, mergeRescan } from './syllabus.js';
import { matchesCanvas, findConflict } from './dates.js';
import { computeConflicts } from './conflicts.js';
import { parsers } from './parsers.js';

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) e.append(k);
  return e;
}

const S = {
  step: 0,
  settings: {},
  syllabus: {},
  overrides: {},
  dismissed: [],
  snap: null,
  selected: new Set(),
  perm: null,
  connected: null,
  loading: false,
  error: '',
  scanning: false,
  scanned: false,
  scanLabel: {}, // courseId -> what is being read right now
  cancelScan: false,
  reviewOpen: {}, // courseId -> whether its date review list is open
  finishing: false,
};

const save = () => chrome.storage.local.set({ settings: S.settings, syllabus: S.syllabus });
const fmtDay = (iso) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const count = (courseId) => (S.snap ? S.snap.items.filter((i) => i.courseId === courseId).length : 0);
const canvasItems = (courseId) => (S.snap ? S.snap.items.filter((i) => i.courseId === courseId) : []);

async function init() {
  const stored = await chrome.storage.local.get(['settings', 'syllabus', 'overrides', 'dismissed']);
  S.settings = stored.settings || {};
  S.syllabus = stored.syllabus || {};
  S.overrides = stored.overrides || {};
  S.dismissed = stored.dismissed || [];
  if (S.settings.selectedCourseIds) S.selected = new Set(S.settings.selectedCourseIds);
  const want = new URLSearchParams(location.search).get('step');
  S.step = want === 'courses' ? 1 : want === 'syllabi' ? 2 : 0;
  render();
  await refreshConnection();
  if (S.step > 0) goTo(S.step);
  else if (S.connected && S.settings.setupDone) goTo(1);
}

async function refreshConnection() {
  S.perm = await chrome.permissions.contains({ origins: [ORIGIN] });
  S.connected = S.perm ? await checkSession(fetch).catch(() => false) : null;
  render();
}

function goTo(n) {
  S.step = n;
  S.error = '';
  render();
  if (n === 1) loadCourses();
  if (n === 2) (S.snap ? Promise.resolve() : loadCourses()).then(scanSyllabi);
}

// ---------- shell ----------

const STEP_TITLES = ['Connect Canvas', 'Choose your courses', 'Import syllabi', 'Finishing up'];

function render() {
  document.querySelectorAll('#steps i').forEach((b, i) => b.classList.toggle('on', i <= S.step));
  const body = $('sbody');
  // Re-rendering replaces the page, so keep the reader where they were.
  const scrollers = [document.scrollingElement, body, body.parentElement].filter(Boolean);
  const tops = scrollers.map((e) => e.scrollTop);
  body.replaceChildren(el('p', { className: 'eyebrow', textContent: `Step ${S.step + 1} of 4` }), el('h2', { id: 'sTitle', textContent: STEP_TITLES[S.step] }), ...[stepConnect, stepCourses, stepSyllabi, stepFinish][S.step]().filter(Boolean));
  renderNav();
  scrollers.forEach((e, i) => { e.scrollTop = tops[i]; });
}

let navSpec = {};
function renderNav() {
  const { back, later, next, nextLabel = 'Continue', nextDisabled = false } = navSpec;
  $('nav').replaceChildren(...[
    back !== undefined ? el('button', { className: 'btn ghost', textContent: 'Back', onclick: () => goTo(back) }) : null,
    el('span', { className: 'sp' }),
    later ? el('button', { className: 'btn ghost', textContent: later.label, onclick: later.fn }) : null,
    next ? el('button', { className: 'btn pri', disabled: nextDisabled || S.finishing, onclick: next }, ...(S.finishing ? [el('span', { className: 'spin' }), 'Loading your courses…'] : [nextLabel])) : null,
  ].filter(Boolean));
}

const group = (...kids) => el('div', { className: 'group' }, ...kids);
const note = (...kids) => el('div', { className: 'panelnote' }, ...kids);

// ---------- 1: connect ----------

function stepConnect() {
  navSpec = { next: () => goTo(1), nextDisabled: !S.connected };
  const out = [el('p', { textContent: 'Thermostat reads your Canvas deadlines and shows which days and weeks pile up. Everything stays in this browser: no account, no server, no analytics.' })];
  if (!S.perm) {
    out.push(group(note(
      el('p', { className: 'mut', textContent: 'Thermostat needs permission to read umich.instructure.com through the Canvas session you are already signed in to. It never sees your password and never changes anything in Canvas.' }),
      el('button', { className: 'btn pri', textContent: 'Connect Canvas', onclick: async () => { await chrome.permissions.request({ origins: [ORIGIN] }); await refreshConnection(); } }))));
  } else if (S.connected === null) {
    out.push(group(note(el('span', { className: 'spin' }), 'Checking your Canvas session…')));
  } else if (!S.connected) {
    out.push(group(note(
      el('p', { className: 'mut', textContent: 'Permission is granted, but Canvas did not recognize a signed-in session. Sign in in another tab, then check again.' }),
      el('div', { style: 'display: flex; gap: 8px' },
        el('button', { className: 'btn', textContent: 'Open Canvas', onclick: () => chrome.tabs.create({ url: BASE }) }),
        el('button', { className: 'btn pri', textContent: 'Check again', onclick: () => { S.connected = null; render(); refreshConnection(); } })))));
  } else {
    out.push(group(note(el('b', { className: 'ok-text', textContent: 'Connected to Canvas' }), el('div', { className: 'mut', textContent: 'Your Canvas session is working.' }))));
  }
  return out;
}

// ---------- 2: courses ----------

async function loadCourses() {
  if (S.snap || S.loading) return;
  S.loading = true;
  S.error = '';
  render();
  try {
    S.snap = await fetchSnapshot(fetch);
    if (!S.settings.selectedCourseIds) S.selected = new Set(S.snap.courses.filter((c) => count(c.id) > 0).map((c) => c.id));
  } catch (e) {
    S.error = e.name === 'AuthError' ? 'Canvas did not recognize your session. Go back and sign in.' : `Could not read your courses: ${e.message}`;
  }
  S.loading = false;
  render();
}

function stepCourses() {
  navSpec = { back: 0 };
  const out = [el('p', { textContent: 'Courses with dated assignments are on. Courses with no deadlines are listed but left off, so training sites do not clutter the map.' })];
  if (S.loading || (!S.snap && !S.error)) { out.push(group(note(el('span', { className: 'spin' }), 'Reading your courses from Canvas…'))); return out; }
  if (S.error) {
    out.push(group(note(el('span', { className: 'warn-text', textContent: S.error }))));
    navSpec = { back: 0, next: () => { S.snap = null; goTo(1); }, nextLabel: 'Try again' };
    return out;
  }
  const courses = [...S.snap.courses].sort((a, b) => count(b.id) - count(a.id) || a.name.localeCompare(b.name));
  const g = group();
  for (const c of courses) {
    const n = count(c.id);
    const box = el('input', { type: 'checkbox', checked: S.selected.has(c.id), onchange: () => { box.checked ? S.selected.add(c.id) : S.selected.delete(c.id); render(); } });
    g.append(el('label', { className: `item${S.selected.has(c.id) ? '' : ' off'}` }, box,
      el('div', { className: 't', textContent: c.name }),
      el('div', { className: 'r', textContent: n ? plural(n, 'dated item') : 'No deadlines found' }),
      c.title && c.title !== c.name ? el('div', { className: 'm', textContent: c.title }) : null));
  }
  out.push(g);
  navSpec = {
    back: 0,
    nextDisabled: S.selected.size === 0,
    next: async () => { S.settings.selectedCourseIds = [...S.selected]; S.scanned = false; await save(); goTo(2); },
    nextLabel: `Continue with ${plural(S.selected.size, 'course')}`,
  };
  return out;
}

// ---------- 3: syllabi ----------

async function scanSyllabi() {
  // "Do this later" or Back may have been pressed while the courses were still loading.
  if (S.step !== 2) return;
  S.cancelScan = false; // coming back to this step resumes a scan that was set aside
  if (S.scanning || S.scanned || !S.snap) return;
  S.scanning = true;
  render();
  // A few courses at a time; requests are limited separately, in limit.js. Each is picked afresh,
  // so a course added while the scan runs is read too.
  const done = new Set();
  const scanNext = async () => {
    const c = !S.cancelScan && S.snap.courses.find((x) => S.selected.has(x.id) && !done.has(x.id));
    if (!c) return;
    done.add(c.id);
    S.scanLabel[c.id] = 'Looking through the course…';
    render();
    try {
      const before = S.syllabus[c.id] || {};
      const scanned = await syncCourse(fetch, c, before, parsers, { onProgress: (label) => { S.scanLabel[c.id] = `Reading ${label}…`; render(); } });
      S.syllabus[c.id] = mergeRescan(before, scanned, S.syllabus[c.id]);
    } catch (e) {
      const old = S.syllabus[c.id] || {};
      S.syllabus[c.id] = { ...old, sources: old.sources || [], candidates: old.candidates || [], error: e.message, incomplete: true };
    }
    delete S.scanLabel[c.id];
    await save();
    render();
    await scanNext();
  };
  await Promise.all([scanNext(), scanNext(), scanNext(), scanNext()]);
  S.scanning = false;
  S.scanned = !S.cancelScan;
  render();
}

function stepSyllabi() {
  navSpec = {
    back: 1,
    later: { label: 'Do this later', fn: () => { S.cancelScan = true; goTo(3); } },
    next: () => goTo(3),
    nextDisabled: S.scanning,
    nextLabel: S.scanning ? 'Scanning…' : 'Continue',
  };
  const out = [el('p', { textContent: 'Some exams and deadlines never reach Canvas. Thermostat looks in each course for a syllabus and due-date lists: the syllabus tab, home page, linked pages, and PDF and Word files. You choose what gets added.' })];
  if (!S.snap && S.error) {
    out.push(group(note(el('span', { className: 'warn-text', textContent: S.error }))));
    navSpec = { back: 1, next: () => goTo(2), nextLabel: 'Try again' };
    return out;
  }
  if (!S.snap) { out.push(group(note(el('span', { className: 'spin' }), 'Loading your courses…'))); return out; }
  for (const c of S.snap.courses.filter((c) => S.selected.has(c.id))) out.push(courseGroup(c));
  return out;
}

function courseGroup(c) {
  const st = S.syllabus[c.id];
  const items = canvasItems(c.id);
  const cands = st?.candidates || [];
  const accepted = cands.filter((x) => isAccepted(x, st.decisions, items)).length;
  const busy = S.scanLabel[c.id];

  const summary = busy ? el('span', {}, el('span', { className: 'spin' }), busy)
    : st?.error ? `Could not scan: ${st.error}`
    : !st ? 'Waiting…'
    : st.sources.length ? `${plural(st.sources.length, 'source')} · ${plural(cands.length, 'date')} read · ${accepted} will be added`
    : st.incomplete ? 'Canvas could not be fully read. The dashboard will try again.'
    : 'No syllabus found in Canvas.';

  const g = group(el('div', { className: 'item static' },
    el('div', { className: 't', textContent: c.name }),
    el('div', { className: 'm' }, summary),
    el('div', { className: 'r' }, uploadButton(c))));

  for (const s of st?.sources || []) {
    const right = s.status === 'ok' ? plural(s.count, 'date')
      : s.status === 'skipped' ? 'looks outdated, skipped'
      : s.status === 'unsupported' ? 'old format: save as PDF or .docx and upload'
      : s.error || 'could not read';
    g.append(el('div', { className: 'src' }, el('span', { textContent: `${s.kind === 'manual' ? 'Uploaded: ' : ''}${s.label}` }), el('span', { className: s.status === 'error' || s.status === 'unsupported' ? 'bad' : '', textContent: right })));
  }

  if (cands.length) {
    const d = el('details', { open: S.reviewOpen[c.id] ?? cands.length <= 10 }, el('summary', { textContent: `Review ${plural(cands.length, 'date')}` }));
    d.addEventListener('toggle', () => { S.reviewOpen[c.id] = d.open; });
    for (const x of [...cands].sort((a, b) => (a.dueAt < b.dueAt ? -1 : 1))) {
      const clash = findConflict(x, items);
      const box = el('input', { type: 'checkbox', checked: isAccepted(x, st.decisions, items), onchange: () => { st.decisions = { ...(st.decisions || {}), [x.id]: box.checked && matchesCanvas(x, items) ? 'force' : box.checked }; save(); render(); } });
      const flags = [matchesCanvas(x, items) ? 'already in Canvas' : null, clash ? `Canvas says ${fmtDay(clash.item.dueAt)}` : null, x.confidence === 'low' ? 'unsure' : null].filter(Boolean);
      d.append(el('label', { className: 'cand' }, box,
        el('div', { className: 't' }, x.title, ...flags.map((f) => el('span', { className: 'tag', textContent: f }))),
        el('div', { className: 'when', textContent: `${fmtDay(x.dueAt)} · ${x.sourceLabel}` })));
    }
    g.append(d);
  } else if (st && !busy) {
    g.append(el('div', { className: 'src' }, el('span', { textContent: 'Nothing to review. Upload a syllabus if you have one.' })));
  }
  return g;
}

function uploadButton(c) {
  const input = el('input', { type: 'file', accept: '.pdf,.docx,.html,.htm,.txt,.md', hidden: true });
  const btn = el('button', { className: 'btn sm', textContent: 'Upload…', onclick: () => input.click() });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    btn.disabled = true;
    btn.textContent = 'Reading…';
    try {
      const parsed = await parseManual(file, c.id, parsers, { termStart: c.termStart, termEnd: c.termEnd });
      S.syllabus[c.id] = addManual(S.syllabus[c.id] || { sources: [], candidates: [], decisions: {} }, parsed);
      await save();
    } catch (e) {
      S.syllabus[c.id] = { ...(S.syllabus[c.id] || { sources: [], candidates: [] }), error: e.message };
    }
    render();
  });
  return el('span', {}, btn, input);
}

// ---------- 4: finish ----------

function stepFinish() {
  const chosen = S.snap ? S.snap.courses.filter((c) => S.selected.has(c.id)) : [];
  const canvasCount = chosen.reduce((n, c) => n + count(c.id), 0);
  const sylCount = chosen.reduce((n, c) => { const st = S.syllabus[c.id]; return n + (st ? st.candidates.filter((x) => isAccepted(x, st.decisions, canvasItems(c.id))).length : 0); }, 0);
  const conflictCount = S.snap ? computeConflicts({ items: S.snap.items, syllabus: S.syllabus, courses: S.snap.courses, overrides: S.overrides, dismissed: S.dismissed }).filter((c) => !c.resolved).length : 0;
  const s = S.settings;

  const kv = (k, v, cls = '') => el('div', { className: 'src' }, el('span', { textContent: k }), el('span', { className: cls, textContent: v }));
  const summary = group(kv('Courses', String(chosen.length)), kv('Canvas items', String(canvasCount)), kv('Dates from syllabi', String(sylCount)));
  if (conflictCount) summary.append(kv('Dates to check', `${conflictCount}, shown on the Overview`, 'warn-text'));

  const notify = el('input', { type: 'checkbox', checked: s.notifications !== false, onchange: () => { s.notifications = notify.checked; } });
  const done = el('input', { type: 'checkbox', checked: !!s.includeDone, onchange: () => { s.includeDone = done.checked; } });
  const every = el('select', { onchange: () => { s.intervalMin = Number(every.value); } }, ...[15, 30, 60].map((m) => el('option', { value: String(m), textContent: `${m} minutes`, selected: m === (s.intervalMin || 30) })));
  const prefs = group(
    el('label', { className: 'sw' }, el('span', {}, 'Notifications', el('span', { className: 'hint', textContent: 'When Canvas adds, moves or removes something, or a date conflict appears.' })), notify),
    el('label', { className: 'sw' }, el('span', {}, 'Show completed work by default', el('span', { className: 'hint', textContent: 'Otherwise the map counts only what is still due.' })), done),
    el('div', { className: 'field' }, el('span', { textContent: 'Check Canvas every' }), every));

  navSpec = {
    back: 2,
    nextLabel: 'Open Thermostat',
    next: async () => {
      if (S.finishing) return;
      S.finishing = true;
      render();
      s.setupDone = true;
      s.selectedCourseIds = [...S.selected];
      s.intervalMin = s.intervalMin || 30;
      for (const id of Object.keys(S.syllabus)) if (!S.selected.has(Number(id))) delete S.syllabus[id];
      await save();
      try {
        await chrome.runtime.sendMessage({ type: 'refresh' });
      } catch {
        // The dashboard shows the refresh state itself; open it either way.
      }
      location.href = 'dashboard.html';
    },
  };
  const progress = S.finishing ? group(note(el('span', { className: 'spin' }), 'Fetching every assignment and building your heat map. This takes a few seconds per course.')) : null;
  return [summary, prefs, progress, el('p', { className: 'hint', textContent: 'Tip: pin Thermostat from Chrome\'s puzzle-piece menu so its badge shows updates you have not seen. You can change any of this later in Settings.' })];
}

init();
