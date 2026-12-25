import test from 'node:test';
import assert from 'node:assert/strict';
import { dailySeries, heatIndex, heatWord, setpointLoad, monotonePath, daysOverSetpoint, heatPhrase, HEAT_PHRASES, termSeries } from '../extension/heat.js';

const daily = new Map([
  ['2026-10-05', { load: 10, items: [{}] }],
  ['2026-10-07', { load: 30, items: [{}, {}] }],
  ['2026-10-12', { load: 5, items: [{}] }],
]);

test('dailySeries fills every day, including empty ones', () => {
  const s = dailySeries(daily, '2026-10-05', '2026-10-09');
  assert.deepEqual(s.map((x) => x.day), ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09']);
  assert.deepEqual(s.map((x) => x.load), [10, 0, 30, 0, 0]);
  assert.deepEqual(s.map((x) => x.count), [1, 0, 2, 0, 0]);
});

test('heatIndex compares the next 7 days with the heaviest 7 days', () => {
  const s = dailySeries(daily, '2026-10-05', '2026-10-19');
  assert.equal(heatIndex(s, '2026-10-05').index, 100); // 10+30 is the heaviest window
  assert.equal(heatIndex(s, '2026-10-08').index, Math.round((100 * 5) / 40)); // only the 12th falls in 8th..14th
  assert.equal(heatIndex(s, '2026-10-18').index, 0);
  assert.equal(heatIndex(s, '2027-01-01').index, 0); // after the series
  assert.deepEqual(heatIndex([], '2026-10-05'), { index: 0, window: 0, max: 0 });
});

test('heatWord thresholds', () => {
  assert.deepEqual([0, 10, 25, 49, 50, 74, 75, 100].map(heatWord), ['Clear', 'Cool', 'Warm', 'Warm', 'Hot', 'Hot', 'Scorching', 'Scorching']);
});

test('setpoint is a percentage of the busiest day; days over it are listed', () => {
  const s = dailySeries(daily, '2026-10-05', '2026-10-19');
  assert.deepEqual(setpointLoad(s, 50), { peak: 30, level: 15 });
  assert.deepEqual(daysOverSetpoint(s, '2026-10-05', 50), ['2026-10-07']);
  assert.deepEqual(daysOverSetpoint(s, '2026-10-08', 50), []); // the 7th is before the window
  assert.deepEqual(daysOverSetpoint(s, '2026-10-05', 90, 2), []);
  assert.deepEqual(daysOverSetpoint([], '2026-10-05', 50), []);
});

test('monotonePath draws one cubic per segment and stays between neighbouring values', () => {
  const pts = [[0, 100], [10, 20], [20, 20], [30, 90]];
  const d = monotonePath(pts);
  assert.ok(d.startsWith('M0,100'));
  assert.equal((d.match(/C/g) || []).length, 3);
  const ys = [...d.matchAll(/C[\d.]+,([\d.]+) [\d.]+,([\d.]+) [\d.]+,([\d.]+)/g)].flatMap((m) => [m[1], m[2], m[3]].map(Number));
  assert.ok(ys.every((y) => y >= 20 && y <= 100), 'no overshoot past the data range');
  assert.equal(monotonePath([]), '');
  assert.equal(monotonePath([[1, 2]]), 'M1,2');
});

test('heatPhrase picks a line for the level and keeps it for the day', () => {
  assert.ok(HEAT_PHRASES[4].includes(heatPhrase(90, '2026-12-12')));
  assert.ok(HEAT_PHRASES[1].includes(heatPhrase(10, '2026-12-12')));
  assert.equal(heatPhrase(90, '2026-12-12'), heatPhrase(95, '2026-12-12'));
});

test('the dashboard series always reaches 14 days ahead', () => {
  const today = '2026-12-24';
  for (const day of ['2026-12-28', '2026-11-20']) {
    const series = termSeries(new Map([[day, { load: 1, items: [{}] }]]), today);
    assert.equal(series.filter((s) => s.day >= today && s.day <= '2027-01-06').length, 14, day);
  }
  assert.deepEqual(termSeries(new Map(), today), []);
});
