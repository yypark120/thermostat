import test from 'node:test';
import assert from 'node:assert/strict';
import { findDates, extractCandidates, similarity, matchesCanvas } from '../extension/dates.js';

const FALL = { termStart: '2026-08-25T04:00:00Z', termEnd: '2026-12-22T05:00:00Z', now: Date.parse('2026-10-01T12:00:00Z') };
const local = (iso) => { const d = new Date(iso); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]; };
const one = (text, opts = FALL) => extractCandidates(text, opts);

test('findDates reads month-day, day-month, numeric and ranges', () => {
  const d = (s) => findDates(s).map((x) => [x.month, x.day, x.year]);
  assert.deepEqual(d('Due Sep 18'), [[8, 18, null]]);
  assert.deepEqual(d('September 18th, 2026'), [[8, 18, 2026]]);
  assert.deepEqual(d('18 Sep'), [[8, 18, null]]);
  assert.deepEqual(d('12/17'), [[11, 17, null]]);
  assert.deepEqual(d('9/18/26'), [[8, 18, 2026]]);
  assert.deepEqual(d('Oct 5-7'), [[9, 7, null]]);
  assert.deepEqual(d('you may 5 times'), []); // lowercase "may" is a verb
  assert.deepEqual(d('Marketing 5'), []);
});

test('an exam with a year and weight', () => {
  const [c] = one('Midterm Exam — Oct 20, 2026 (25%)');
  assert.equal(c.title, 'Midterm Exam');
  assert.equal(c.kind, 'exam');
  assert.equal(c.weightPct, 25);
  assert.equal(c.confidence, 'high');
  assert.deepEqual(local(c.dueAt), [2026, 10, 20, 12, 0]);
});

test('a due time is respected, and the default is 11:59 pm', () => {
  const [a] = one('Homework 3 due Sep 18 at 5:00 pm');
  assert.deepEqual(local(a.dueAt), [2026, 9, 18, 17, 0]);
  assert.equal(a.title, 'Homework 3');
  const [b] = one('Homework 4 due Sep 25');
  assert.deepEqual(local(b.dueAt), [2026, 9, 25, 23, 59]);
});

test('table rows: title comes from the cell with a keyword', () => {
  const out = one('Sep 25\tProject proposal due\t10%\nWeek 6\tOct 2\tLecture on networks');
  assert.equal(out.length, 1);
  assert.equal(out[0].title, 'Project proposal');
  assert.equal(out[0].weightPct, 10);
});

test('lines about holidays, breaks and office hours are skipped', () => {
  assert.deepEqual(one('No class Nov 26 (Thanksgiving)\nOffice hours Sep 18\nFall break Oct 19-20 quiz'), []);
});

test('with "assigned X, due Y" the due date wins', () => {
  const [c] = one('Paper 1 assigned Sep 3, due Sep 10');
  assert.deepEqual(local(c.dueAt).slice(0, 3), [2026, 9, 10]);
});

test('year is inferred from the term, including a winter term that starts in January', () => {
  const [fall] = one('Final exam: 12/17');
  assert.deepEqual(local(fall.dueAt).slice(0, 3), [2026, 12, 17]);
  const winter = { termStart: '2027-01-06T05:00:00Z', termEnd: '2027-04-28T04:00:00Z', now: Date.parse('2027-01-10T12:00:00Z') };
  const [w] = extractCandidates('Quiz 1 due Jan 20', winter);
  assert.deepEqual(local(w.dueAt).slice(0, 3), [2027, 1, 20]);
});

test('dates far outside the term are dropped', () => {
  assert.deepEqual(one('Project report due Mar 3, 2024'), []);
});

test('two deliverables on one line split on semicolons; duplicates collapse', () => {
  const out = one('Midterm 1 Oct 5; Midterm 2 Nov 9\nMidterm 1 Oct 5');
  assert.deepEqual(out.map((c) => c.title), ['Midterm 1', 'Midterm 2']);
});

test('a long paragraph is split into sentences', () => {
  const out = one('This course has several graded pieces that you should plan around from the start of term. The final exam is on Dec 17 at 8 am. Project 2 is due Nov 20.');
  assert.deepEqual(out.map((c) => c.title.toLowerCase()).sort(), ['project 2', 'the final exam']);
});

test('weak keywords give low confidence', () => {
  const [c] = one('Peer feedback Oct 12');
  assert.equal(c.confidence, 'low');
});

test('stray punctuation left by removed dates is tidied', () => {
  const [c] = one('Dec 17\tExam 2 , - In class\t30%');
  assert.equal(c.title, 'Exam 2 – In class');
});

test('24-hour times are read and removed from the title', () => {
  const [c] = one('Oct 11 17:00. Team Paper');
  assert.equal(c.title, 'Team Paper');
  assert.deepEqual(local(c.dueAt), [2026, 10, 11, 17, 0]);
  const [d] = one('Oct 10 noon. Upload slides and video for the final presentation');
  assert.deepEqual(local(d.dueAt).slice(3), [12, 0]);
});

test('session numbers are dropped and the deliverable is chosen from a multi-topic row', () => {
  const [c] = one('Oct 8\t12\tCase study presentations; Exam 1 (in class)\t20%');
  assert.equal(c.title, 'Exam 1 (in class)');
  assert.equal(c.confidence, 'high');
  const [l] = one('Sep 17\t6\tPrice elasticity of demand; case study 2');
  assert.equal(l.confidence, 'low');
});

test('a list named "Due Dates" treats every dated line as a deliverable', () => {
  const out = extractCandidates('Sep 10 19:00 – Company name and team\nSep 17 In class, 5 minute pitch', { ...FALL, sourceLabel: 'Due Dates for Assignments26.docx' });
  assert.deepEqual(out.map((c) => c.confidence), ['high', 'high']);
  assert.equal(out[0].title, 'Company name and team');
  assert.deepEqual(local(out[0].dueAt).slice(3), [19, 0]);
});

test('review sessions are low confidence, and one exam on one day counts once', () => {
  const [r] = one('Oct 8\tExam 1 review A5');
  assert.equal(r.confidence, 'low');
  const out = one('Oct 15\tExam 1 (Session 14) In class 20%\nOct 15 EXAM 1 (in class)\nOct 15\tHomework 5 due');
  assert.deepEqual(out.map((c) => c.title), ['Exam 1 (Session 14) In class', 'Homework 5']);
});

test('similarity and matching against Canvas items', () => {
  assert.ok(similarity('Homework 2', 'Homework 2: Distributions') >= 0.34);
  const items = [{ title: 'Midterm Exam', dueAt: new Date(2026, 9, 20, 14).toISOString() }, { title: 'Homework 2', dueAt: new Date(2026, 8, 18, 23, 59).toISOString() }];
  const cand = (title, y, m, d) => ({ title, dueAt: new Date(y, m - 1, d, 12).toISOString() });
  assert.equal(matchesCanvas(cand('Midterm', 2026, 10, 20), items), true);
  assert.equal(matchesCanvas(cand('Homework 2 due', 2026, 9, 19), items), true); // a day off
  assert.equal(matchesCanvas(cand('Homework 3', 2026, 9, 18), items), false); // same day, different work
  assert.equal(matchesCanvas(cand('Final project', 2026, 12, 10), items), false);
});

test('a match stops counting more than seven days out, on repeat calls too', () => {
  const items = [{ title: 'Homework 2: Distributions', dueAt: new Date(2026, 8, 10, 12).toISOString() }];
  const cand = (d) => ({ title: 'Homework 2: Distributions', dueAt: new Date(2026, 8, d, 12).toISOString() });
  for (let n = 0; n < 2; n++) {
    assert.equal(matchesCanvas(cand(17), items), true);
    assert.equal(matchesCanvas(cand(18), items), false);
  }
  assert.equal(similarity('', 'Homework 2'), 0);
});
