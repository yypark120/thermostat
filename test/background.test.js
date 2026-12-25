import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, settle } from './dom.js';
import { reply } from './fixtures.js';

const storage = fakeStorage();
const notes = [];
const event = { addListener() {} };
globalThis.chrome = {
  storage,
  runtime: { onInstalled: event, onStartup: event, onMessage: event, getURL: (p) => p, getManifest: () => ({ version: '0' }) },
  permissions: { onAdded: event, onRemoved: event, contains: async () => true },
  alarms: { onAlarm: event, get: async () => null, create() {} },
  action: { onClicked: event, setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  tabs: { onUpdated: event },
  commands: { onCommand: event },
  notifications: { onClicked: event, create: (_id, n) => notes.push(n) },
};
const { refresh } = await import('../extension/background.js');

const DAY = 864e5;
const soon = (n) => new Date(Date.now() + n * DAY).toISOString();
const assignment = (id, name, days) => ({ id, name, due_at: soon(days), points_possible: 10, assignment_group_id: 1 });
const quiz = { course_id: 1, plannable_type: 'quiz', plannable_id: 77, plannable_date: soon(3), plannable: { title: 'Quiz 1', assignment_id: 9 } };

let canvas;
function serve({ courses = [1], fail = [], assignments = { 1: [assignment(9, 'Quiz 1', 3)] }, planner = [], during = null } = {}) {
  canvas = { courses, fail, assignments, planner, during };
}
globalThis.fetch = async (url) => {
  const p = new URL(url).pathname;
  if (p === '/api/v1/courses') return reply(canvas.courses.map((id) => ({ id, name: `Course ${id}` })));
  if (p === '/api/v1/planner/items') return reply(canvas.planner);
  if (p === '/api/v1/announcements') { await canvas.during?.(); return reply([]); }
  const m = p.match(/courses\/(\d+)\/(assignments|assignment_groups)$/);
  if (m[2] === 'assignment_groups') return reply([]);
  return canvas.fail.includes(Number(m[1])) ? reply({}, { status: 500 }) : reply(canvas.assignments[m[1]] || []);
};

async function reset(selectedCourseIds = [1]) {
  for (const k of Object.keys(storage.data)) delete storage.data[k];
  storage.data.settings = { setupDone: true, selectedCourseIds };
  notes.length = 0;
}
const ids = () => storage.data.snapshot.items.map((i) => i.id).sort();

test('a course that fails right after the selection changes keeps its items', async () => {
  await reset();
  serve({ planner: [] });
  await refresh();
  storage.data.settings.selectedCourseIds = [1, 2];
  serve({ courses: [1, 2], fail: [1], assignments: {} });
  await refresh();
  assert.deepEqual(ids(), ['1:9']);
  serve({ courses: [1, 2] });
  await refresh();
  assert.deepEqual(storage.data.log, []);
});

test('a deselected course is not carried over', async () => {
  await reset([1, 2]);
  serve({ courses: [1, 2] });
  await refresh();
  storage.data.settings.selectedCourseIds = [2];
  serve({ courses: [1, 2], fail: [1], assignments: {} });
  await refresh();
  assert.deepEqual(ids(), []);
});

test('a graded quiz is not listed twice while its course fails to load', async () => {
  await reset();
  serve({ planner: [quiz] });
  await refresh();
  serve({ fail: [1], planner: [quiz] });
  await refresh();
  assert.deepEqual(ids(), ['1:9']);
  assert.equal(notes.length, 0);
});

test('"and N more" counts everything not shown', async () => {
  await reset();
  serve();
  await refresh();
  serve({ assignments: { 1: [assignment(9, 'Quiz 1', 3), ...[1, 2, 3, 4, 5].map((n) => assignment(n, `Homework ${n}`, 20 + n * 3))] } });
  storage.data.settings.setpoint = 100;
  await refresh();
  const lines = notes.at(-1).message.split('\n');
  assert.equal(lines.length, 4);
  assert.equal(lines.at(-1), 'and 2 more');
  // With two conflict lines and nothing else to show, three of five are hidden.
  await reset();
  serve({ assignments: { 1: [] } });
  await refresh();
  storage.data.settings.notifications = true;
  const titles = ['Midterm exam', 'Final project', 'Quiz 7', 'Term paper', 'Lab report'];
  storage.data.syllabus = { 1: { sources: [], decisions: {}, candidates: titles.flatMap((title, n) => [
    { id: `a${n}`, title, dueAt: soon(20 + n * 10), confidence: 'high', sourceKey: 'a', sourceLabel: 'a' },
    { id: `b${n}`, title, dueAt: soon(23 + n * 10), confidence: 'high', sourceKey: 'b', sourceLabel: 'b' },
  ]) } };
  await refresh();
  const out = notes.at(-1);
  assert.equal(out.title, 'Thermostat: 5 updates');
  assert.equal(out.message.split('\n').at(-1), 'and 3 more');
});

test('a choice or upload saved while announcements load is not undone', async () => {
  await reset();
  storage.data.syllabus = { 1: { sources: [], candidates: [], decisions: {} } };
  const saved = { sources: [{ key: 'm', kind: 'manual' }], candidates: [], decisions: { x: true } };
  serve({ during: () => storage.local.set({ syllabus: { 1: saved } }) });
  await refresh();
  await settle();
  assert.deepEqual(storage.data.syllabus[1].decisions, { x: true });
  assert.equal(storage.data.syllabus[1].sources.length, 1);
  assert.deepEqual(storage.data.syllabus[1].announcements, []);
});
