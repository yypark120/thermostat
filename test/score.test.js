import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_KINDS, dayKey, addDays, weekKeyOf, itemLoad, spreadDays, dailyLoad, weeklyLoad, levelFn, crunchWeeks, weekRank } from '../extension/score.js';

const item = (over) => ({ id: 'x', course: 'C', title: 't', dueAt: '2026-10-20T16:00:00Z', points: 10, weightPct: 10, kind: 'other', submitted: false, ...over });

test('day and week keys use local dates', () => {
  assert.equal(dayKey(new Date(2026, 9, 5, 23, 59)), '2026-10-05');
  assert.equal(addDays('2026-10-31', 1), '2026-11-01');
  assert.equal(weekKeyOf('2026-10-11'), '2026-10-05'); // Sunday belongs to the week starting Monday 10-05
  assert.equal(weekKeyOf('2026-10-05'), '2026-10-05');
});

test('a zero-weight item still counts a little', () => {
  assert.equal(itemLoad(item({ weightPct: 0, kind: 'other' })), 1);
});

test('spread shares sum to 1, heaviest on the due day, and cross week boundaries', () => {
  const s = spreadDays(item({ kind: 'exam', dueAt: new Date(2026, 9, 6, 9).toISOString() }));
  assert.equal(s.length, DEFAULT_KINDS.exam.spread);
  assert.ok(Math.abs(s.reduce((a, b) => a + b.share, 0) - 1) < 1e-9);
  assert.equal(s[0].day, '2026-10-06');
  assert.ok(s[0].share > s[s.length - 1].share);
  assert.equal(s[s.length - 1].day, '2026-10-02');
});

test('daily load preserves total load and drops completed work by default', () => {
  const items = [item({ id: 'a', kind: 'exam', weightPct: 20 }), item({ id: 'b', kind: 'quiz', submitted: true })];
  const total = (m) => [...m.values()].reduce((a, c) => a + c.load, 0);
  assert.ok(Math.abs(total(dailyLoad(items)) - itemLoad(items[0])) < 1e-9);
  assert.ok(total(dailyLoad(items, DEFAULT_KINDS, { includeDone: true })) > total(dailyLoad(items)));
});

test('weekly load groups days and ranks weeks', () => {
  const items = [
    item({ id: 'a', kind: 'quiz', weightPct: 5, dueAt: new Date(2026, 9, 6, 12).toISOString() }),
    item({ id: 'b', kind: 'quiz', weightPct: 30, dueAt: new Date(2026, 9, 14, 12).toISOString() }),
  ];
  const weekly = weeklyLoad(dailyLoad(items));
  assert.deepEqual(weekly.map((w) => w.week), ['2026-10-05', '2026-10-12']);
  assert.equal(crunchWeeks(weekly, 1)[0].week, '2026-10-12');
  assert.deepEqual(weekRank(items, '2026-10-12'), { rank: 1, of: 2 });
  assert.deepEqual(weekRank(items, '2026-10-05'), { rank: 2, of: 2 });
  assert.deepEqual(weekRank(items, '2026-12-01'), { rank: null, of: 2 });
});

test('levelFn maps quartiles to 0-4 and zero to 0', () => {
  const level = levelFn([0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(level(0), 0);
  assert.equal(level(1), 1);
  assert.equal(level(7), 4);
  assert.equal(levelFn([])(5), 0);
});
