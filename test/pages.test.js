import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePage, fakeStorage, settle } from './dom.js';
import { reply } from './fixtures.js';

const button = (node, label) => node.find((n) => n.tagName === 'button' && n.text.trim() === label);
let nth = 0;

// Loads a fresh copy of setup.js at ?step=... with the given storage and Canvas.
async function openSetup(search, data, fetchFn) {
  const $ = fakePage({ search });
  const storage = fakeStorage(data);
  globalThis.chrome = { storage, permissions: { contains: async () => true } };
  globalThis.fetch = fetchFn;
  await import(`../extension/setup.js?${++nth}`);
  await settle();
  return { $, storage };
}

const courseList = [{ id: 1, name: 'Course A' }, { id: 2, name: 'Course B' }];
const due = new Date(Date.now() + 5 * 864e5).toISOString();
function canvas({ gate = null, asked = [] } = {}) {
  return async (url) => {
    const u = new URL(url);
    const p = u.pathname;
    if (p === '/api/v1/courses') return reply(courseList);
    if (p.endsWith('/assignment_groups')) return reply([{ id: 1, position: 1, assignments: [{ id: 9, name: 'Midterm exam', due_at: due, points_possible: 10 }] }]);
    const m = p.match(/^\/api\/v1\/courses\/(\d+)$/);
    if (m) { asked.push(m[1]); await gate?.(); }
    return reply([]);
  };
}

test('setup: a failed course load shows the error on the syllabi step', async () => {
  const { $ } = await openSetup('?step=syllabi', { settings: { selectedCourseIds: [1] } }, async () => reply('', { status: 401 }));
  assert.match($('sbody').text, /did not recognize your session/);
  assert.doesNotMatch($('sbody').text, /Loading your courses/);
  assert.ok(button($('nav'), 'Try again'));
});

test('setup: a scan set aside with "Do this later" resumes on the way back', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const asked = [];
  // Six courses, so some are still waiting when the four in flight are set aside.
  const six = [1, 2, 3, 4, 5, 6];
  const get = canvas({ gate: () => held, asked });
  const many = async (url) => (new URL(url).pathname === '/api/v1/courses' ? reply(six.map((id) => ({ id, name: `Course ${id}` }))) : get(url));
  const { $ } = await openSetup('?step=syllabi', { settings: { selectedCourseIds: six } }, many);
  button($('nav'), 'Do this later').onclick();
  release();
  await settle();
  assert.deepEqual([...asked].sort(), ['1', '2', '3', '4']); // no new course starts
  asked.length = 0;
  button($('nav'), 'Back').onclick();
  await settle();
  assert.deepEqual([...asked].sort(), ['1', '2', '3', '4', '5', '6']); // the resumed scan reads the rest
  assert.doesNotMatch($('sbody').text, /Waiting/);
});

test('setup: leaving while the courses are still loading does not start the scan', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const asked = [];
  const get = canvas({ asked });
  const slow = async (url) => { if (new URL(url).pathname === '/api/v1/courses') await held; return get(url); };
  const { $ } = await openSetup('?step=syllabi', { settings: { selectedCourseIds: [1, 2] } }, slow);
  button($('nav'), 'Do this later').onclick();
  release();
  await settle();
  assert.deepEqual(asked, []);
});

test('setup: a course added while the scan runs is read too', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const asked = [];
  const { $ } = await openSetup('?step=syllabi', { settings: { selectedCourseIds: [1] } }, canvas({ gate: () => held, asked }));
  button($('nav'), 'Back').onclick();
  const box = $('sbody').find((n) => n.tagName === 'label' && n.text.includes('Course B')).find((n) => n.tagName === 'input');
  box.checked = true;
  box.onchange();
  await button($('nav'), 'Continue with 2 courses').onclick();
  release();
  await settle();
  assert.deepEqual(asked, ['1', '2']);
});

test('setup: dismissed date conflicts are not counted on the finish step', async () => {
  const later = new Date(Date.parse(due) + 3 * 864e5).toISOString();
  const data = () => ({
    settings: { selectedCourseIds: [1] },
    syllabus: { 1: { sources: [{ key: 's', kind: 'manual' }], decisions: {}, candidates: [{ id: 'c', title: 'Midterm exam', dueAt: later, confidence: 'high', sourceKey: 's', sourceLabel: 's' }] } },
  });
  const finish = async (extra) => {
    const { $ } = await openSetup('?step=courses', { ...data(), ...extra }, canvas());
    await button($('nav'), 'Continue with 1 course').onclick();
    await settle();
    button($('nav'), 'Do this later').onclick();
    return $('sbody').text;
  };
  assert.match(await finish({}), /Dates to check/);
  const override = { '1:9': { dueAt: later, canvasDueAt: due, reason: 'syllabus' } };
  assert.doesNotMatch(await finish({ overrides: override }), /Dates to check/);
});

test('dashboard: theme label follows Settings, and a failed refresh shows while open', async () => {
  const $ = fakePage();
  const storage = fakeStorage({ settings: { setupDone: true }, state: { status: 'ok' } });
  globalThis.chrome = {
    storage,
    permissions: { contains: async () => true },
    action: { setBadgeText() {} },
    runtime: { getManifest: () => ({ version: '0', update_url: 'store' }), sendMessage: async () => ({}) },
  };
  await import('../extension/dashboard.js');
  await settle();
  assert.equal($('themeLabel').textContent, 'Auto');
  const click = (t) => Promise.all($('theme').listeners.click.map((fn) => fn({ target: { closest: () => ({ dataset: { t } }) } })));
  await click('dark');
  await settle();
  assert.equal($('themeLabel').textContent, 'Dark');
  await storage.local.set({ state: { status: 'needs-login' } });
  await settle();
  assert.match($('status').text, /sign-in expired/);
});
