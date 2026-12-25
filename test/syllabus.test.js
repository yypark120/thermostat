import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverSources, syncCourse, parseManual, addManual, isAccepted, mergeSyllabus, mergeRescan } from '../extension/syllabus.js';
import { reply } from './fixtures.js';
import { MAX_REQUESTS, createGate, politeFetch, width } from '../extension/limit.js';

const course = { id: 7, name: 'SI 100', termStart: '2026-08-25T04:00:00Z', termEnd: '2026-12-22T05:00:00Z' };
const NOW = Date.parse('2026-10-01T12:00:00Z');

const front = '<h1>SI 100</h1><p>Welcome to the course, everything lives on this page and the pages below.</p><a href="/courses/7/pages/assignments-and-evaluation">Assignments</a><a href="/courses/7/files/55/download">Due Dates</a><img src="/courses/7/files/56/preview">';
const page = '<table><tr><td>Sep 25</td><td>Project proposal due</td><td>10%</td></tr><tr><td>Oct 20</td><td>Midterm exam</td><td>25%</td></tr></table>';

let announcements = [
  { id: 1, title: 'Midterm date change', message: '<p>The midterm has been moved from Oct 20 to Oct 22.</p>', posted_at: '2026-10-05T14:00:00Z', html_url: 'https://umich.instructure.com/courses/7/discussion_topics/1' },
  { id: 2, title: 'Welcome back', message: '<p>See you Tuesday.</p>', posted_at: '2026-09-01T14:00:00Z', html_url: 'x' },
];

function fakeCanvas({ calls = [] } = {}) {
  return async (url) => {
    const u = new URL(url);
    calls.push(u.pathname + u.search);
    const p = u.pathname;
    if (p === '/api/v1/courses/7') return reply({ id: 7, syllabus_body: '' });
    if (p === '/api/v1/courses/7/front_page') return reply({ title: 'Home', body: front, updated_at: 'v1' });
    if (p === '/api/v1/courses/7/pages/assignments-and-evaluation') return reply({ title: 'Assignments', body: page, updated_at: 'p1' });
    if (p === '/api/v1/courses/7/files/55') return reply({ id: 55, display_name: 'Due Dates.docx', 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 1000, modified_at: 'f1', url: 'https://umich.instructure.com/dl/55' });
    if (p === '/api/v1/courses/7/files/60') return reply({ id: 60, display_name: 'syllabus.pdf', 'content-type': 'application/pdf', size: 2000, modified_at: 'f2', url: 'https://umich.instructure.com/dl/60' });
    if (p === '/api/v1/courses/7/files/62') return reply({ id: 62, display_name: 'schedule_old.pdf', 'content-type': 'application/pdf', size: 100, modified_at: 'f3', url: 'https://umich.instructure.com/dl/62' });
    if (p === '/api/v1/announcements') return reply(announcements);
    if (p === '/api/v1/courses/7/files/56') return reply({ id: 56, display_name: 'banner.png', 'content-type': 'image/png', size: 500, url: 'https://umich.instructure.com/dl/56' });
    if (p === '/api/v1/courses/7/files') {
      const term = u.searchParams.get('search_term');
      return reply(term === 'syllabus' ? [{ id: 60, display_name: 'syllabus.pdf', 'content-type': 'application/pdf', size: 2000, modified_at: 'f2', url: 'https://umich.instructure.com/dl/60' }, { id: 61, display_name: 'Course Syllabus.doc', 'content-type': 'application/msword', size: 100 }, { id: 62, display_name: 'schedule_old.pdf', 'content-type': 'application/pdf', size: 100, modified_at: 'f3' }] : []);
    }
    if (p.startsWith('/dl/')) return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
    return reply({}, { status: 404 });
  };
}

const parsers = {
  docx: async () => 'Reflection 1 due Nov 6',
  pdf: async () => 'Final exam: Dec 17 (30%)\nHomework 1 due Sep 11',
};

test('discovery finds the front page, linked pages, linked and searched files, and flags unsupported ones', async () => {
  const sources = await discoverSources(fakeCanvas(), course);
  assert.deepEqual(sources.map((s) => s.key).sort(), ['7:file:55', '7:file:60', '7:file:61', '7:file:62', '7:front', '7:page:assignments-and-evaluation']);
  assert.equal(sources.find((s) => s.key === '7:file:62').stale, true);
  assert.equal(sources.find((s) => s.key === '7:file:61').fileKind, 'unsupported');
  assert.ok(!sources.some((s) => s.label === 'banner.png'));
});

test('syncCourse reads every source and returns deduplicated candidates', async () => {
  const state = await syncCourse(fakeCanvas(), course, {}, parsers, { now: NOW });
  const titles = state.candidates.map((c) => c.title).sort();
  assert.deepEqual(titles, ['Final exam', 'Homework 1', 'Midterm exam', 'Project proposal', 'Reflection 1']);
  const by = Object.fromEntries(state.sources.map((s) => [s.key, s.status]));
  assert.equal(by['7:file:61'], 'unsupported');
  assert.equal(by['7:file:60'], 'ok');
  assert.equal(state.candidates.find((c) => c.title === 'Midterm exam').sourceKey, '7:page:assignments-and-evaluation');
});

test('unchanged sources are not downloaded or parsed again', async () => {
  const first = await syncCourse(fakeCanvas(), course, {}, parsers, { now: NOW });
  let parsed = 0;
  const counting = { docx: async () => { parsed++; return ''; }, pdf: async () => { parsed++; return ''; } };
  const second = await syncCourse(fakeCanvas(), course, first, counting, { now: NOW });
  assert.equal(parsed, 0);
  assert.equal(second.candidates.length, first.candidates.length);
});

test('a parser failure is recorded on that source and the rest still work', async () => {
  const broken = { docx: async () => { throw new Error('bad zip'); }, pdf: parsers.pdf };
  const state = await syncCourse(fakeCanvas(), course, {}, broken, { now: NOW });
  const docx = state.sources.find((s) => s.key === '7:file:55');
  assert.equal(docx.status, 'error');
  assert.match(docx.error, /bad zip/);
  assert.ok(state.candidates.some((c) => c.title === 'Final exam'));
});

test('manual upload: text, html and docx/pdf through parsers; unknown types are refused', async () => {
  const file = (name, body, type = '') => ({ name, type, size: body.length, text: async () => body, arrayBuffer: async () => new TextEncoder().encode(body).buffer });
  const opts = { termStart: course.termStart, termEnd: course.termEnd, now: NOW };
  const txt = await parseManual(file('syllabus.txt', 'Quiz 2 due Oct 9'), 7, parsers, opts);
  assert.equal(txt.candidates[0].title, 'Quiz 2');
  const html = await parseManual(file('s.html', '<p>Paper due Nov 13</p>'), 7, parsers, opts);
  assert.equal(html.candidates[0].title, 'Paper');
  const pdf = await parseManual(file('s.pdf', 'x'), 7, parsers, opts);
  assert.equal(pdf.candidates.length, 2);
  await assert.rejects(parseManual(file('s.zip', 'x'), 7, parsers, opts), /PDF, Word/);
  const merged = addManual({ sources: [], candidates: [] }, txt);
  assert.equal(merged.sources[0].kind, 'manual');
  assert.equal(addManual(merged, txt).sources.length, 1); // same upload replaces itself
});

test('acceptance: explicit choice wins; otherwise high confidence not already in Canvas', () => {
  const c = { id: 'a', title: 'Midterm exam', dueAt: new Date(2026, 9, 20, 12).toISOString(), confidence: 'high' };
  const inCanvas = [{ title: 'Midterm Exam', dueAt: new Date(2026, 9, 20, 14).toISOString() }];
  assert.equal(isAccepted(c, {}, []), true);
  assert.equal(isAccepted(c, {}, inCanvas), false);
  assert.equal(isAccepted(c, { a: true }, inCanvas), true);
  assert.equal(isAccepted({ ...c, confidence: 'low' }, {}, []), false);
  assert.equal(isAccepted({ ...c, confidence: 'low' }, { a: true }, []), true);
});

test('mergeSyllabus adds accepted candidates and hides ones Canvas now has', () => {
  const items = [{ id: '7:1', courseId: 7, title: 'Midterm Exam', dueAt: new Date(2026, 9, 20, 14).toISOString() }];
  const syllabus = { 7: { candidates: [
    { id: 'm', title: 'Midterm exam', dueAt: new Date(2026, 9, 20, 12).toISOString(), kind: 'exam', weightPct: 25, confidence: 'high' },
    { id: 'p', title: 'Project proposal', dueAt: new Date(2026, 8, 25, 23, 59).toISOString(), kind: 'project', weightPct: 10, confidence: 'high' },
    { id: 'l', title: 'Peer feedback', dueAt: new Date(2026, 9, 12, 23, 59).toISOString(), kind: 'discussion', weightPct: 0, confidence: 'low' },
  ], decisions: {} }, 99: { candidates: [{ id: 'x', title: 'Other course', dueAt: new Date(2026, 9, 1).toISOString(), confidence: 'high' }] } };
  const out = mergeSyllabus(items, syllabus, [{ id: 7, name: 'SI 100' }]);
  assert.deepEqual(out.map((i) => i.title), ['Midterm Exam', 'Project proposal']);
  assert.equal(out[1].source, 'syllabus');
  assert.equal(out[1].course, 'SI 100');
});

test('a file that looks outdated is listed but not read', async () => {
  let parsed = [];
  const spy = { docx: async () => '', pdf: async (b) => { parsed.push('pdf'); return 'Final exam: Dec 17'; } };
  const state = await syncCourse(fakeCanvas(), course, {}, spy, { now: NOW });
  const old = state.sources.find((s) => s.key === '7:file:62');
  assert.equal(old.status, 'skipped');
  assert.equal(parsed.length, 1); // only syllabus.pdf
});

test('announcements that move a date are read once and cached', async () => {
  const state = await syncCourse(fakeCanvas(), course, {}, parsers, { now: NOW });
  const changed = state.announcements.find((a) => a.id === '1');
  assert.equal(changed.changes.length, 1);
  assert.equal(changed.changes[0].title, 'The midterm');
  assert.deepEqual(new Date(changed.changes[0].dueAt).toString().slice(0, 15), 'Thu Oct 22 2026');
  assert.equal(state.announcements.find((a) => a.id === '2').changes.length, 0);
  const again = await syncCourse(fakeCanvas(), course, state, parsers, { now: NOW });
  assert.strictEqual(again.announcements[0], state.announcements[0]);
});

test('overrides move a Canvas item only while Canvas still has the date it had', () => {
  const item = { id: '7:1', courseId: 7, title: 'Midterm Exam', dueAt: new Date(2026, 9, 20, 14).toISOString() };
  const o = { '7:1': { dueAt: new Date(2026, 9, 22, 12).toISOString(), canvasDueAt: item.dueAt, reason: 'announcement' } };
  const [moved] = mergeSyllabus([item], {}, [{ id: 7, name: 'SI 100' }], o);
  assert.equal(moved.dueAt, o['7:1'].dueAt);
  assert.equal(moved.overridden, 'announcement');
  const edited = { ...item, dueAt: new Date(2026, 9, 25, 14).toISOString() };
  assert.equal(mergeSyllabus([edited], {}, [{ id: 7, name: 'SI 100' }], o)[0].dueAt, edited.dueAt);
});

test('a candidate that disagrees with Canvas is not added by default', () => {
  const c = { id: 'm', title: 'Midterm exam', dueAt: new Date(2026, 9, 15, 12).toISOString(), confidence: 'high' };
  const canvas = [{ title: 'Midterm Exam', dueAt: new Date(2026, 9, 20, 14).toISOString() }];
  assert.equal(isAccepted(c, {}, canvas), false);
  assert.equal(isAccepted(c, { m: true }, canvas), true);
});

const later = (ms) => new Promise((r) => setTimeout(r, ms));
const offline = async () => { throw new TypeError('Failed to fetch'); };
const noWait = async () => {};

test('requests run a few at a time and the order of results does not depend on which answers first', async () => {
  const canvas = fakeCanvas();
  let active = 0;
  let peak = 0;
  let n = 0;
  const jittery = async (url) => {
    peak = Math.max(peak, ++active);
    await later((n++ * 7) % 11);
    active--;
    return canvas(url);
  };
  const quick = await syncCourse(canvas, course, {}, parsers, { now: NOW });
  const slow = await Promise.all([1, 2, 3].map(() => syncCourse(jittery, course, {}, parsers, { now: NOW })));
  for (const s of slow) assert.deepEqual(s, quick);
  assert.equal(peak, MAX_REQUESTS);
});

test('a file is downloaded with the link discovery already had', async () => {
  const calls = [];
  await syncCourse(fakeCanvas({ calls }), course, {}, parsers, { now: NOW });
  assert.equal(calls.filter((c) => c === '/api/v1/courses/7/files/60').length, 0);
  assert.equal(calls.filter((c) => c === '/api/v1/courses/7/files/55').length, 1); // linked from the front page
});

test('rate limiting is waited out; an ordinary 403 is not retried', async () => {
  const canvas = fakeCanvas();
  const tries = new Map();
  const waits = [];
  const throttled = async (url) => {
    const n = (tries.get(url) || 0) + 1;
    tries.set(url, n);
    if (url.endsWith('/front_page') && n < 3) return reply('403 Forbidden (Rate Limit Exceeded)\n', { status: 403, type: 'text/plain' });
    if (url.includes('/announcements') && n < 2) return reply('', { status: 429 });
    if (url.includes('search_term=schedule')) return reply('{"status":"unauthorized"}', { status: 403 });
    return canvas(url);
  };
  const state = await syncCourse(throttled, course, {}, parsers, { now: NOW, sleep: async (ms) => waits.push(ms) });
  assert.deepEqual(state, await syncCourse(canvas, course, {}, parsers, { now: NOW }));
  assert.deepEqual(waits.sort(), [1000, 1000, 2000]);
  assert.equal([...tries].find(([url]) => url.includes('search_term=schedule'))[1], 1);
});

test('rate limiting that never lets up marks the course incomplete and keeps what was known', async () => {
  const good = await syncCourse(fakeCanvas(), course, {}, parsers, { now: NOW });
  const full = async () => reply('403 Forbidden (Rate Limit Exceeded)\n', { status: 403, type: 'text/plain' });
  const state = await syncCourse(full, course, good, parsers, { now: NOW, sleep: noWait });
  assert.equal(state.incomplete, true);
  assert.deepEqual(state.sources, good.sources);
  assert.deepEqual(state.candidates, good.candidates);
});

test('a rescan that loses the connection at any point keeps every source and date, and is retried', async () => {
  const good = await syncCourse(fakeCanvas(), course, {}, parsers, { now: NOW });
  const older = { ...good, sources: good.sources.map((s) => (s.status === 'ok' ? { ...s, pv: 0 } : s)) }; // forces files to be read again
  const keys = (s) => s.sources.map((x) => x.key).sort();
  const ids = (s) => s.candidates.map((x) => x.id).sort();
  for (const prev of [good, older]) {
    for (let k = 0; k <= 12; k++) {
      const canvas = fakeCanvas();
      let n = 0;
      const state = await syncCourse((url) => (n++ < k ? canvas(url) : offline()), course, prev, parsers, { now: NOW });
      assert.deepEqual(keys(state), keys(good), `drop after ${k}`);
      assert.deepEqual(ids(state), ids(good), `drop after ${k}`);
    }
  }
  const failed = await syncCourse(offline, course, {}, parsers, { now: NOW });
  assert.equal(failed.incomplete, true);
  const healed = await syncCourse(fakeCanvas(), course, failed, parsers, { now: NOW });
  assert.deepEqual(healed, good);
});

test('a file that cannot be downloaded the first time is marked incomplete; a broken one is not', async () => {
  const canvas = fakeCanvas();
  const cut = (url) => (url.includes('/dl/') ? offline() : canvas(url));
  assert.equal((await syncCourse(cut, course, {}, parsers, { now: NOW })).incomplete, true);
  const broken = { docx: async () => { throw new Error('bad zip'); }, pdf: parsers.pdf };
  assert.equal((await syncCourse(canvas, course, {}, broken, { now: NOW })).incomplete, undefined);
});

// A Canvas answer with `left` units remaining; records how many requests are in flight together.
function meter(left) {
  const seen = { active: 0, peaks: [] };
  const fetchFn = async () => {
    seen.peaks.push(++seen.active);
    await later(2);
    seen.active--;
    const res = reply('[]');
    const get = res.headers.get;
    res.headers = { get: (h) => (h.toLowerCase() === 'x-rate-limit-remaining' ? left() : get(h)) };
    return res;
  };
  return { seen, fetchFn };
}
const api = 'https://umich.instructure.com/api/v1/x';

test('the number of requests in flight follows what Canvas says is left', async () => {
  assert.deepEqual([600, 450, 200, 150, 0].map((left) => width(left, 0)), [6, 5, 2, 1, 1]);
  assert.equal(width(NaN, 0), MAX_REQUESTS); // no header
  for (const [left, expected] of [['599.5', MAX_REQUESTS], ['40', 1], [null, MAX_REQUESTS]]) {
    const { seen, fetchFn } = meter(() => left);
    const get = politeFetch(fetchFn, { gate: createGate() });
    await Promise.all(Array.from({ length: 20 }, () => get(api)));
    assert.equal(seen.peaks[0], 1); // nothing is known yet, so the first goes alone
    assert.equal(Math.max(...seen.peaks), expected, `left=${left}`);
  }
});

test('after a refusal requests go one at a time for a minute', async () => {
  const { seen, fetchFn } = meter(() => '599');
  let t = 0;
  let refuse = false;
  const gate = createGate();
  const get = politeFetch(async (url) => {
    if (refuse) { refuse = false; return reply('', { status: 429 }); }
    return fetchFn(url);
  }, { gate, sleep: noWait, now: () => t });
  const burst = async () => { seen.peaks.length = 0; await Promise.all(Array.from({ length: 12 }, () => get(api))); return Math.max(...seen.peaks); };
  assert.equal(await burst(), MAX_REQUESTS);
  refuse = true;
  await get(api);
  assert.equal(await burst(), 1);
  t = 61000;
  assert.equal(await burst(), MAX_REQUESTS);
});

test('a good upload clears the error from a failed one', () => {
  const out = addManual({ error: 'Use a PDF', sources: [], candidates: [] }, { source: { key: 'k', kind: 'manual' }, candidates: [] });
  assert.equal('error' in out, false);
});

test('ticking a date flagged "already in Canvas" adds it; an older plain tick stays hidden', () => {
  const items = [{ id: '7:1', courseId: 7, title: 'Midterm Exam', dueAt: new Date(2026, 9, 20, 14).toISOString() }];
  const cand = { id: 'm', title: 'Midterm exam', dueAt: new Date(2026, 9, 20, 12).toISOString(), kind: 'exam', confidence: 'high' };
  const merged = (tick) => mergeSyllabus(items, { 7: { candidates: [cand], decisions: { m: tick } } }, [{ id: 7, name: 'SI 100' }]).length;
  assert.equal(merged('force'), 2);
  assert.equal(merged(true), 1);
  assert.equal(merged(false), 1);
});

test('a rescan keeps uploads, choices and announcements saved while it ran', () => {
  const src = (key, kind = 'html') => ({ key, kind });
  const before = { sources: [src('a')], candidates: [{ id: '1', sourceKey: 'a' }], decisions: {}, announcements: [] };
  const scanned = { sources: [src('a')], candidates: [{ id: '2', sourceKey: 'a' }], decisions: {}, announcements: [] };
  const latest = { ...before, sources: [src('a'), src('u', 'manual')], candidates: [...before.candidates, { id: '3', sourceKey: 'u' }], decisions: { 3: false }, announcements: [{ id: 'n' }] };
  const out = mergeRescan(before, scanned, latest);
  assert.deepEqual(out.candidates.map((c) => c.id), ['2', '3']);
  assert.deepEqual(out.sources.map((s) => s.key), ['a', 'u']);
  assert.deepEqual(out.decisions, { 3: false });
  assert.deepEqual(out.announcements, [{ id: 'n' }]);
});
