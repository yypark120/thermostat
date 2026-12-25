import test from 'node:test';
import assert from 'node:assert/strict';
import { diffItems, describe, newestFirst } from '../extension/diff.js';

const NOW = Date.parse('2026-10-10T12:00:00Z');
const it = (id, over = {}) => ({ id, courseId: 1, course: 'STATS 250', title: `Item ${id}`, dueAt: '2026-10-20T04:00:00Z', points: 10, weightPct: 5, ...over });

test('no change gives no changes', () => {
  assert.deepEqual(diffItems([it('a')], [it('a')], { now: NOW }), []);
});

test('detects added, moved, points, removed', () => {
  const prev = [it('a'), it('b'), it('c'), it('d')];
  const next = [it('a'), it('b', { dueAt: '2026-10-22T04:00:00Z' }), it('c', { points: 20 }), it('e')];
  const types = diffItems(prev, next, { now: NOW }).map((c) => `${c.type}:${c.item.id}`).sort();
  assert.deepEqual(types, ['added:e', 'moved:b', 'points:c', 'removed:d']);
});

test('weight drift alone is not a change', () => {
  assert.deepEqual(diffItems([it('a', { weightPct: 5 })], [it('a', { weightPct: 4 })], { now: NOW }), []);
});

test('sub-minute due-date jitter is not a move', () => {
  assert.deepEqual(diffItems([it('a')], [it('a', { dueAt: '2026-10-20T04:00:30Z' })], { now: NOW }), []);
});

test('a new item already well past due is ignored', () => {
  const old = it('z', { dueAt: '2026-09-01T04:00:00Z' });
  assert.deepEqual(diffItems([], [old], { now: NOW }), []);
});

test('items from a course that did not load are not reported removed', () => {
  const prev = [it('a', { courseId: 1 }), it('b', { courseId: 2 })];
  const out = diffItems(prev, [], { now: NOW, checked: new Set([1]) });
  assert.deepEqual(out.map((c) => c.item.id), ['a']);
});

test('an old item dropping out of the data is not reported removed', () => {
  const old = it('z', { dueAt: '2026-09-01T04:00:00Z' });
  assert.deepEqual(diffItems([old], [], { now: NOW }), []);
});

test('describe reads naturally', () => {
  assert.match(describe({ type: 'added', item: it('a') }), /^New: STATS 250: Item a, due Oct 20$/);
  assert.match(describe({ type: 'moved', item: it('a'), from: '2026-10-15T16:00:00Z' }), /^Moved: .*Oct 15 to Oct 20$/);
});

test('activity sorts newest first across millisecond and ISO timestamps', () => {
  const day = (d) => `2026-10-${d}T12:00:00Z`;
  const entries = [{ at: Date.parse(day('01')) }, { at: day('10') }, { at: Date.parse(day('15')) }, { at: day('05') }];
  assert.deepEqual(entries.sort(newestFirst).map((e) => new Date(e.at).getUTCDate()), [15, 10, 5, 1]);
});
