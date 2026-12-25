import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildMini, shortCourse } from '../extension/summary.js';

const item = (id, dueAt, extra = {}) => ({ id, courseId: 1, course: 'PSYCH 240 001 FA 2026', title: `Item ${id}`, kind: 'problemset', dueAt, pointsPossible: 10, weightPct: 10, submitted: false, source: 'assignment', ...extra });

test('shortCourse keeps the subject and number', () => {
  assert.equal(shortCourse('PSYCH 240 001 FA 2026'), 'PSYCH 240');
  assert.equal(shortCourse('ECON 310 001 FA 2026'), 'ECON 310');
  assert.equal(shortCourse('Intro Seminar'), 'Intro Seminar');
});

test('buildMini summarizes heat, next items and days over the limit', () => {
  const now = new Date('2026-12-12T10:00:00');
  const snapshot = {
    fetchedAt: 123,
    courses: [{ id: 1, name: 'PSYCH 240 001 FA 2026', weighted: true }],
    items: [
      item('a', '2026-12-10T23:59:00'),
      item('b', '2026-12-14T23:59:00', { kind: 'exam', weightPct: 30 }),
      item('c', '2026-12-13T23:59:00'),
      item('d', '2026-12-15T23:59:00', { submitted: true }),
      item('e', '2026-12-16T23:59:00'),
      item('f', '2026-12-18T23:59:00'),
    ],
  };
  const m = buildMini({ snapshot, settings: { setpoint: 80 }, unseen: 2, state: { status: 'ok' } }, now);
  assert.equal(m.status, 'ok');
  assert.equal(m.fetchedAt, 123);
  assert.equal(m.unseen, 2);
  assert.ok(m.index > 0 && m.index <= 100);
  assert.equal(m.spark.length, 14);
  assert.equal(m.spark[0].day, '2026-12-12');
  assert.deepEqual(m.next.map((n) => n.title), ['Item c', 'Item b', 'Item e']); // past and submitted work skipped
  assert.equal(m.next[0].course, 'PSYCH 240');
  assert.ok(m.over.length >= 1);
});

test('buildMini without a snapshot is empty, not an error', () => {
  const m = buildMini({ state: { status: 'needs-login' } });
  assert.equal(m.status, 'needs-login');
  assert.equal(m.index, 0);
  assert.equal(m.word, 'No data');
  assert.equal(m.phrase, 'Sign in to Canvas.');
  assert.deepEqual(m.next, []);
});

test('dark theme shadows stay valid, and the first "Next up" row has no divider', () => {
  const css = readFileSync(new URL('../extension/thermostat.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /--lift: none/); // "inset ..., none" is not a valid box-shadow
  assert.match(css, /\.k \+ \.nu \{ border-top: 0; \}/);
});
