import test from 'node:test';
import assert from 'node:assert/strict';
import { extractBreakdown, applyBreakdown, undatedShare } from '../extension/grading.js';

test('reads a syllabus grade breakdown and skips the grade scale', () => {
  const text = 'Grading\nCourse Engagement 15%\nIndividual Assignments 20%\nGroup Case Studies 10%\nGroup Presentation 5%\nExam 1 20%\nExam 2 30%\nTotal 100%\n\nA 94-97%\nLate work loses 10% per day.';
  assert.deepEqual(extractBreakdown(text).map((r) => `${r.label} ${r.pct}`), ['Course Engagement 15', 'Individual Assignments 20', 'Group Case Studies 10', 'Group Presentation 5', 'Exam 1 20', 'Exam 2 30']);
});

test('needs the shares to add up to 100', () => {
  assert.deepEqual(extractBreakdown('Quiz 10%\nPaper 20%'), []);
});

test('splits each category among the items its name fits', () => {
  const items = [
    { id: 'a1', title: 'Assignment 1 - You as a Data Scientist', group: 'Assignments', points: 100 },
    { id: 'a5i', title: 'Assignment 5 (Individual) - Pricing', group: 'Assignments', points: 100 },
    { id: 'a5g', title: 'Assignment 5 (Group Case Study) - PittaRosso', group: 'Assignments', points: 50 },
    { id: 'a6g', title: 'Assignment 6 (Group Case Study) - Eroski', group: 'Assignments', points: 50 },
    { id: 'e1', title: 'Exam 1', group: 'Exams', points: 100 },
  ];
  const rows = [{ label: 'Individual Assignments', pct: 20 }, { label: 'Group Case Studies', pct: 10 }, { label: 'Exam 1', pct: 20 }, { label: 'Exam 2', pct: 30 }];
  const w = Object.fromEntries(applyBreakdown(items, rows).items.map((i) => [i.id, i.weightPct]));
  assert.deepEqual(w, { a1: 10, a5i: 10, a5g: 5, a6g: 5, e1: 20 });
});

test('reports the share of a grade with no due dates', () => {
  const items = [
    { courseId: 1, dueAt: '2026-10-01T00:00:00Z', weightPct: 50 },
    { courseId: 1, dueAt: '2026-12-01T00:00:00Z', weightPct: 30 },
    { courseId: 1, dueAt: null, weightPct: 20 },
    { courseId: 2, dueAt: '2026-10-01T00:00:00Z', weightPct: 100 },
    { courseId: 3, dueAt: '2026-10-01T00:00:00Z', weightPct: 0 },
  ];
  assert.equal(undatedShare(items, 1), 20);
  assert.equal(undatedShare(items, 2), 0);
  assert.equal(undatedShare(items, 3), 0); // no weights at all: nothing to report
});
