import test from 'node:test';
import assert from 'node:assert/strict';
import { extractWorkload, extractReadings, pickWorkload } from '../extension/workload.js';
import { mergeSyllabus } from '../extension/syllabus.js';

test('reads a stated weekly-hours range', () => {
  const w = extractWorkload('Office hours: 2 hours per week.\nExpect to spend 10-11 hours per week on readings and homework outside of class.');
  assert.deepEqual([w.low, w.high, w.basis], [10, 11, 'stated']);
});

test('ignores office hours and in-class time', () => {
  assert.equal(extractWorkload('Office hours are 3 hours a week.\nClass meets 3 hours per week.'), null);
});

test('falls back to credit hours', () => {
  const w = extractWorkload('This is a three-credit course designed to provide students with skills.');
  assert.deepEqual([w.low, w.basis, w.credits], [6, 'credits', 3]);
  assert.equal(pickWorkload([w, { low: 8, high: 9, basis: 'stated' }]).basis, 'stated');
});

const term = { termStart: '2026-08-25', termEnd: '2026-12-18' };

test('reads readings from a schedule table with wrapped cells', () => {
  const text = [
    '# Date Topic Reading (before class) RAP Due',
    '3 Wed Sep 09 Describing a\tBruce et al. ch. 1, through\tRAT 1 · AE 1 —',
    'distribution: centre,\tExploring the Data Distribution',
    'spread, shape, and\t(§§1–6)',
    'what each licenses you',
    '7 Wed Sep 23 Synthesis — full-\tNone\tAE 5 DoU 1 assigned',
    '12 Mon Oct 12 Correlation and ordinary Bruce et al. ch. 1\tRAT 9 · AE 10 —',
    'least squares regression\t§Correlation; ch. 4 §§',
  ].join('\n');
  const r = extractReadings(text, term);
  assert.deepEqual(r.map((x) => x.title), [
    'Reading: Bruce et al. ch. 1, through Exploring the Data Distribution (§§1–6)',
    'Reading: Bruce et al. ch. 1 §Correlation; ch. 4',
  ]);
  assert.equal(new Date(r[0].dueAt).getDate(), 9);
  assert.equal(r[0].kind, 'reading');
});

test('reads a plain dated reading line', () => {
  const r = extractReadings('Sep 14 — Read: Kahneman, Thinking Fast and Slow, chapter 3\nSep 16 — Lecture on markets', term);
  assert.deepEqual(r.map((x) => x.title), ['Reading: Kahneman, Thinking Fast and Slow, chapter 3']);
});

test('readings merge in and can be turned off', () => {
  const syllabus = { 1: { candidates: [{ id: 'r1', title: 'Reading: Géron ch. 2', dueAt: '2026-10-28T13:00:00Z', kind: 'reading', confidence: 'high', weightPct: 0 }] } };
  const courses = [{ id: 1, name: 'STATS 250' }];
  assert.equal(mergeSyllabus([], syllabus, courses).length, 1);
  assert.equal(mergeSyllabus([], syllabus, courses, {}, { readings: false }).length, 0);
});

test('picks up reading text that a PDF ran into the topic column', () => {
  const text = [
    '19 Mon Nov 16 Classification I: logistic\tGrus ch. 13; Géron\tRAT 17 · AE 19 —',
    'regression, trees, forests, ch. 3',
    '9 Wed Sep 30 Hypothesis testing I: the\tStatistics is Easy ch. 1,\tRAT 6 · AE 7 —',
    't-test, and what a p-value pp. 1–6; ch. 3,',
    'pp. 28–29',
  ].join('\n');
  assert.deepEqual(extractReadings(text, term).map((x) => x.title), [
    'Reading: Grus ch. 13; Géron ch. 3',
    'Reading: Statistics is Easy ch. 1, pp. 1–6; ch. 3, pp. 28–29',
  ]);
});
