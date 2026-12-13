import test from 'node:test';
import assert from 'node:assert/strict';
import { recordChoice, toggleChoice } from '../extension/conflicts.js';

const conflict = {
  id: 'syllabus-canvas:1:abc', title: 'Peer evaluation 1', course: 'STATS 250',
  left: { label: 'Syllabus', dueAt: '2026-10-21T16:00:00Z' }, right: { label: 'Canvas', dueAt: '2026-11-01T03:59:00Z' },
  apply: { itemId: 'a1', dueAt: '2026-10-21T16:00:00Z', canvasDueAt: '2026-11-01T03:59:00Z', reason: 'syllabus' },
};

test('using a date sets an override, and undo removes it', () => {
  let s = recordChoice({}, 'use', conflict, 1);
  assert.equal(s.overrides.a1.dueAt, conflict.apply.dueAt);
  assert.equal(s.choices.length, 1);
  s = toggleChoice(s, s.choices[0].id, 2);
  assert.deepEqual(s.overrides, {});
  assert.equal(s.choices[0].undoneAt, 2);
  s = toggleChoice(s, s.choices[0].id, 3); // redo
  assert.equal(s.overrides.a1.dueAt, conflict.apply.dueAt);
  assert.equal(s.choices[0].undoneAt, undefined);
});

test('keeping the Canvas date dismisses the conflict, and undo brings it back', () => {
  let s = recordChoice({ dismissed: ['other'] }, 'keep', conflict, 1);
  assert.deepEqual(s.dismissed, ['other', conflict.id]);
  s = toggleChoice(s, s.choices[0].id, 2);
  assert.deepEqual(s.dismissed, ['other']);
});

test('undoing an old choice leaves a newer choice for the same item alone', () => {
  let s = recordChoice({}, 'use', conflict, 1);
  const newer = { ...conflict, apply: { ...conflict.apply, dueAt: '2026-10-25T16:00:00Z' } };
  s = recordChoice(s, 'use', newer, 2);
  s = toggleChoice(s, s.choices[1].id, 3);
  assert.equal(s.overrides.a1.dueAt, '2026-10-25T16:00:00Z');
});

test('bulk resets are logged and can be undone', () => {
  let s = recordChoice({}, 'use', conflict, 1);
  s = recordChoice(s, 'keep', { ...conflict, id: 'x', apply: undefined }, 2);
  s = recordChoice(s, 'reset-all', null, 3);
  assert.deepEqual(s.overrides, {});
  s = recordChoice(s, 'restore-all', null, 4);
  assert.deepEqual(s.dismissed, []);
  assert.equal(s.choices[0].count, 1);
  s = toggleChoice(s, s.choices[0].id, 5);
  s = toggleChoice(s, s.choices[1].id, 6);
  assert.deepEqual(s.dismissed, ['x']);
  assert.equal(s.overrides.a1.dueAt, conflict.apply.dueAt);
});
