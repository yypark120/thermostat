import test from 'node:test';
import assert from 'node:assert/strict';
import { computeConflicts, applyOverrides } from '../extension/conflicts.js';
import { findConflict, extractChanges } from '../extension/dates.js';

const at = (m, d, h = 12) => new Date(2026, m - 1, d, h).toISOString();
const courses = [{ id: 7, name: 'SI 100' }];
const canvas = [
  { id: '7:1', courseId: 7, title: 'Midterm Exam', dueAt: at(10, 20, 14), url: 'https://c/1' },
  { id: '7:2', courseId: 7, title: 'Homework 2', dueAt: at(9, 18, 23) },
];
const cand = (over) => ({ id: 'x', title: 'Midterm exam', dueAt: at(10, 15), confidence: 'high', sourceKey: '7:file:1', sourceLabel: 'syllabus.pdf', ...over });
const run = (st, extra = {}) => computeConflicts({ items: canvas, syllabus: { 7: st }, courses, ...extra });

const o = { termStart: '2026-08-25T04:00:00Z', termEnd: '2026-12-22T05:00:00Z', now: Date.parse('2026-10-10T12:00:00Z'), postedAt: '2026-10-12T15:00:00Z' };

test('findConflict: one similar item on another day is a conflict; agreement or a series is not', () => {
  assert.equal(findConflict(cand(), canvas).item.id, '7:1');
  assert.equal(findConflict(cand({ dueAt: at(10, 20) }), canvas), null);
  const series = [{ title: 'Reading response', dueAt: at(9, 1) }, { title: 'Reading response', dueAt: at(9, 8) }];
  assert.equal(findConflict({ title: 'Reading response', dueAt: at(9, 15) }, series), null);
});

test('syllabus vs Canvas: reported with a way to apply the syllabus date', () => {
  const [c] = run({ candidates: [cand()] });
  assert.equal(c.type, 'syllabus-canvas');
  assert.equal(c.left.dueAt, at(10, 15));
  assert.equal(c.right.dueAt, at(10, 20, 14));
  assert.deepEqual(c.apply, { itemId: '7:1', dueAt: at(10, 15), canvasDueAt: at(10, 20, 14), reason: 'syllabus' });
  assert.equal(c.course, 'SI 100');
});

test('low-confidence candidates and matching dates raise nothing', () => {
  assert.deepEqual(run({ candidates: [cand({ confidence: 'low' }), cand({ id: 'y', title: 'Homework 2', dueAt: at(9, 18, 12) })] }), []);
});

test('two syllabus files that disagree are reported once', () => {
  const a = cand({ id: 'a', title: 'Final project', dueAt: at(12, 9), sourceKey: 'f1', sourceLabel: 'syllabus.pdf' });
  const b = cand({ id: 'b', title: 'Final project', dueAt: at(12, 11), sourceKey: 'f2', sourceLabel: 'schedule.pdf' });
  const out = run({ candidates: [a, b] });
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'syllabus-syllabus');
  assert.equal(out[0].apply, undefined);
});

test('announcements: a changed date vs Canvas, vs syllabus only, and a brand new one', () => {
  const ann = (title, dueAt) => ({ id: 'a1', postedAt: '2026-10-05T14:00:00Z', url: 'https://c/ann', changes: [{ id: 'z', title, dueAt, confidence: 'high' }] });
  const vsCanvas = run({ candidates: [], announcements: [ann('The midterm', at(10, 22))] });
  assert.equal(vsCanvas[0].type, 'announcement-canvas');
  assert.equal(vsCanvas[0].left.url, 'https://c/ann');
  assert.equal(vsCanvas[0].apply.dueAt, at(10, 22));

  const agreed = run({ candidates: [], announcements: [ann('The midterm', at(10, 20))] });
  assert.deepEqual(agreed, []); // Canvas already has the announced date

  const vsSyllabus = run({ candidates: [cand({ title: 'Project report', dueAt: at(11, 4) })], announcements: [ann('Project report', at(11, 6))] });
  assert.equal(vsSyllabus[0].type, 'announcement-syllabus');

  const fresh = run({ candidates: [], announcements: [ann('Lab report', at(11, 12))] });
  assert.equal(fresh[0].type, 'announced-new');
  assert.equal(fresh[0].right, null);
});

test('a newer announcement that gives the Canvas date explains the syllabus difference', () => {
  const ann = { id: 'a9', postedAt: '2026-12-09T14:00:00Z', url: 'https://c/ann9', changes: [{ id: 'q', title: 'final project', dueAt: at(12, 14, 17), confidence: 'high' }] };
  const items = [{ id: '7:5', courseId: 7, title: 'Final Project: Digital', dueAt: at(12, 14, 17), url: 'https://c/5' }];
  const syl = { 7: { candidates: [cand({ title: 'Final Project: Digital', dueAt: at(12, 9, 23) })], announcements: [ann] } };
  const [c] = computeConflicts({ items, syllabus: syl, courses });
  assert.equal(c.type, 'explained');
  assert.equal(c.resolved, true);
  assert.equal(c.apply, undefined);
  assert.equal(c.because.url, 'https://c/ann9');
  assert.match(c.because.label, /^Announcement/);
});

test('the explanation also works when Canvas titles the item more verbosely, and the announcement is not reported twice', () => {
  const ann = { id: 'a9', postedAt: '2026-12-09T14:00:00Z', url: 'https://c/ann9', changes: [{ id: 'q', title: 'final project', dueAt: at(12, 14, 17), confidence: 'high' }] };
  const items = [{ id: '7:5', courseId: 7, title: 'Final Project: Digital Fabrication Prototype and Report', dueAt: at(12, 14, 17) }];
  const syl = { 7: { candidates: [cand({ id: 'k', title: 'Final Project: Digital', dueAt: at(12, 9, 23) })], announcements: [ann] } };
  const out = computeConflicts({ items, syllabus: syl, courses });
  assert.deepEqual(out.map((c) => c.type), ['explained']);
  assert.equal(out[0].title, 'Final Project: Digital');
  const [n] = computeConflicts({ items: [], syllabus: { 7: { candidates: [], announcements: [ann] } }, courses });
  assert.equal(n.title, 'Final project'); // capitalized for display
});

test('titles without an assessment word (a speaker, a topic) never raise a conflict', () => {
  const items = [{ id: '7:9', courseId: 7, title: 'Questions for Mary Barra', dueAt: at(11, 15, 17) }];
  const topic = cand({ title: 'Mary Barra', dueAt: at(12, 6), sourceLabel: 'Due Dates.docx' });
  assert.deepEqual(computeConflicts({ items, syllabus: { 7: { candidates: [topic] } }, courses }), []);
});

test('an announcement title that mentions "deadline" does not turn its sentences into deliverables', () => {
  const labelled = { ...o, sourceLabel: 'Announcement: Extension on the final deadline' };
  assert.deepEqual(extractChanges('Extension on the final deadline\nBecause of this, the individual part is now due Nov 15.', labelled).filter((c) => !/due|part/i.test(c.title)), []);
  for (const c of extractChanges('Because of this, the individual part moved to Nov 15.', labelled)) assert.equal(c.confidence, 'low');
});

test('dismissed conflicts and conflicts resolved by an override disappear', () => {
  const [c] = run({ candidates: [cand()] });
  assert.deepEqual(run({ candidates: [cand()] }, { dismissed: [c.id] }), []);
  const overrides = { '7:1': c.apply };
  assert.deepEqual(run({ candidates: [cand()] }, { overrides }), []);
  assert.equal(applyOverrides(canvas, overrides)[0].dueAt, at(10, 15));
});

test('extractChanges reads "moved from X to Y", weekday deadlines and ignores plain dates', () => {
  const day = (c) => new Date(c.dueAt).toString().slice(0, 15);
  const [m] = extractChanges('The midterm has been moved from Oct 20 to Oct 22.', o);
  assert.deepEqual([m.title, day(m)], ['The midterm', 'Thu Oct 22 2026']);
  const [h] = extractChanges('Homework 3 deadline extended to Friday at 5 pm.', o);
  assert.deepEqual([h.title, day(h)], ['Homework 3', 'Fri Oct 16 2026']);
  assert.deepEqual(extractChanges('Reminder: project report due Nov 4', o), []);
  assert.deepEqual(extractChanges('Office hours moved to Tuesday', o), []);
});

test('a date the student already chose is not labelled as Canvas', () => {
  const canvasDueAt = new Date(2026, 9, 20, 14).toISOString();
  const chosen = new Date(2026, 9, 22, 14).toISOString();
  const [c] = computeConflicts({
    items: [{ id: '1:9', courseId: 1, title: 'Midterm Exam', dueAt: canvasDueAt }],
    courses: [{ id: 1, name: 'SI 100' }],
    overrides: { '1:9': { dueAt: chosen, canvasDueAt, reason: 'syllabus' } },
    syllabus: { 1: { announcements: [{ postedAt: '2026-10-10T12:00:00Z', changes: [{ title: 'Midterm exam', dueAt: new Date(2026, 9, 25, 14).toISOString(), confidence: 'high' }] }] } },
  });
  assert.equal(c.right.label, 'Your choice');
  assert.equal(c.right.dueAt, chosen);
  assert.equal(c.apply.canvasDueAt, canvasDueAt);
});
