import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, nextLink, buildItems, getAll, fetchSnapshot, AuthError } from '../extension/canvas.js';
import { courses, groups, assignments, reply, fakeFetch } from './fixtures.js';

test('classify picks the right kind', () => {
  const cases = {
    'Midterm Exam': 'exam', 'Final Exam': 'exam', 'Exam 2 Review': 'other', 'Practice Midterm': 'other',
    'Project 1: Image Processing': 'project', 'Final Paper Draft': 'paper', 'Lab 3 Quiz': 'quiz',
    'Weekly Reflection': 'discussion', 'Homework 4': 'problemset', 'PS 5': 'problemset', 'Syllabus ack': 'other',
  };
  for (const [title, kind] of Object.entries(cases)) assert.equal(classify(title), kind, title);
  assert.equal(classify('Week 3', ['online_quiz']), 'quiz');
});

test('nextLink reads the Canvas Link header', () => {
  const h = '<https://x/api?page=2>; rel="next", <https://x/api?page=1>; rel="first"';
  assert.equal(nextLink(h), 'https://x/api?page=2');
  assert.equal(nextLink('<https://x/api?page=1>; rel="first"'), null);
  assert.equal(nextLink(''), null);
});

test('weighted course: item weight is its share of its group times the group weight', () => {
  const items = buildItems(courses[0], assignments[1], groups[1]);
  const hw = items.find((i) => i.title === 'Homework 2');
  const mid = items.find((i) => i.title === 'Midterm Exam');
  assert.equal(hw.weightPct, 15); // 30% group, 10 of 20 points
  assert.equal(mid.weightPct, 70);
  assert.equal(mid.kind, 'exam');
});

test('unweighted course: weight is share of all counted points; ungraded items are 0', () => {
  const items = buildItems(courses[1], assignments[2], groups[2]);
  assert.equal(items.find((i) => i.title.startsWith('Project')).weightPct, 83.33);
  assert.equal(items.find((i) => i.title === 'Ungraded survey').weightPct, 0);
});

test('items without due dates or unpublished are dropped; submitted state is read', () => {
  const items = buildItems(courses[0], assignments[1], groups[1]);
  assert.equal(items.length, 3);
  assert.equal(items.find((i) => i.title === 'Homework 1').submitted, true);
  assert.equal(items.find((i) => i.title === 'Homework 2').submitted, false);
});

test('getAll follows pagination', async () => {
  const fetchFn = async (url) =>
    url.endsWith('page=2') ? reply([{ n: 2 }]) : reply([{ n: 1 }], { link: '<https://umich.instructure.com/api/v1/p?page=2>; rel="next"' });
  assert.deepEqual(await getAll(fetchFn, 'https://umich.instructure.com/api/v1/p'), [{ n: 1 }, { n: 2 }]);
});

test('getAll strips the while(1); guard', async () => {
  const out = await getAll(async () => reply('while(1);[{"a":1}]'), 'https://umich.instructure.com/api/v1/p');
  assert.deepEqual(out, [{ a: 1 }]);
});

test('login redirect or HTML response is an AuthError', async () => {
  const base = 'https://umich.instructure.com/api/v1/courses';
  await assert.rejects(getAll(async () => reply('', { status: 401 }), base), AuthError);
  await assert.rejects(getAll(async () => reply('<html>', { type: 'text/html' }), base), AuthError);
  await assert.rejects(getAll(async () => reply('[]', { redirected: true, url: 'https://weblogin.umich.edu/cosign' }), base), AuthError);
});

test('classify handles RAT, journal, podcast and activity titles', () => {
  const cases = {
    'RAT 4: Exploring two variables': 'quiz', 'Learning Journal 1': 'discussion', 'Peer/Team Feedback 2': 'discussion',
    'Questions for a guest speaker': 'discussion', 'Leadership Podcast or Video submission': 'project',
    'AE 3 — What does a blank mean?': 'problemset',
  };
  for (const [title, kind] of Object.entries(cases)) assert.equal(classify(title), kind, title);
});

test('fetchSnapshot skips restricted courses and merges items', async () => {
  const snap = await fetchSnapshot(fakeFetch(), { now: Date.parse('2026-10-10T00:00:00Z') });
  assert.deepEqual(snap.okCourseIds.sort(), [1, 2, 5]);
  assert.equal(snap.items.length, 8); // 6 assignments + 2 planner-only items
  assert.deepEqual(snap.failedCourseIds, []);
  assert.equal(snap.plannerOk, true);
});

test('planner adds ungraded items, skips duplicates, announcements and other courses', async () => {
  const snap = await fetchSnapshot(fakeFetch(), { now: Date.parse('2026-10-10T00:00:00Z') });
  const fromPlanner = snap.items.filter((i) => i.source === 'planner');
  assert.deepEqual(fromPlanner.map((i) => i.id).sort(), ['1:p-discussion_topic-901', '1:p-quiz-903']);
  const disc = fromPlanner.find((i) => i.id.endsWith('901'));
  assert.equal(disc.kind, 'discussion');
  assert.equal(disc.url, 'https://umich.instructure.com/courses/1/discussion_topics/901');
  assert.equal(fromPlanner.find((i) => i.id.endsWith('903')).submitted, true);
});

test('a failing planner call keeps assignments and reports plannerOk false; auth failure is fatal', async () => {
  const now = Date.parse('2026-10-10T00:00:00Z');
  const snap = await fetchSnapshot(fakeFetch({ '/api/v1/planner/items': () => reply({}, { status: 500 }) }), { now });
  assert.equal(snap.plannerOk, false);
  assert.equal(snap.items.length, 6);
  await assert.rejects(fetchSnapshot(fakeFetch({ '/api/v1/planner/items': () => reply('', { status: 401 }) }), { now }), AuthError);
});

test('a failing course is reported, not fatal; an auth failure is fatal', async () => {
  const failing = fakeFetch({ '/api/v1/courses/2/assignment_groups': () => reply({}, { status: 500 }) });
  const now = Date.parse('2026-10-10T00:00:00Z'); // course 5 counts as current only near its end date
  const snap = await fetchSnapshot(failing, { now });
  assert.deepEqual(snap.failedCourseIds, [2]);
  assert.deepEqual(snap.okCourseIds.sort(), [1, 5]);

  const expired = fakeFetch({ '/api/v1/courses/1/assignment_groups': () => reply('', { status: 401 }) });
  await assert.rejects(fetchSnapshot(expired, { now }), AuthError);
});

test('fetchSnapshot waits out rate limiting instead of dropping the course', async () => {
  const now = Date.parse('2026-10-10T00:00:00Z');
  const clean = await fetchSnapshot(fakeFetch(), { now });
  const canvas = fakeFetch();
  const refused = new Set();
  const throttled = async (url) => {
    if (url.includes('/assignment_groups?') && !refused.has(url)) {
      refused.add(url);
      return reply('403 Forbidden (Rate Limit Exceeded)\n', { status: 403, type: 'text/plain' });
    }
    return canvas(url);
  };
  assert.deepEqual(await fetchSnapshot(throttled, { now, sleep: async () => {} }), clean);
  assert.ok(refused.size > 0);
});

test('each course costs one request', async () => {
  const canvas = fakeFetch();
  const paths = [];
  await fetchSnapshot((url) => {
    paths.push(new URL(url).pathname);
    return canvas(url);
  }, { now: Date.parse('2026-10-10T00:00:00Z') });
  assert.deepEqual(paths.filter((p) => p.startsWith('/api/v1/courses/')).sort(), [1, 2, 5].map((id) => `/api/v1/courses/${id}/assignment_groups`));
});

test('nested assignments are ordered by group position, then position', async () => {
  const item = (id, position) => ({ id, position, name: `Item ${id}`, due_at: '2026-10-12T03:59:00Z' });
  const nested = [
    { id: 12, position: 2, assignments: [item(4, 1)] },
    { id: 11, position: 1, assignments: [item(3, 3), item(2, 1), item(1, 3)] },
    { id: 13, position: 1, assignments: [item(5, 2)] }, // Canvas allows two groups at one position
  ];
  const snap = await fetchSnapshot(fakeFetch({ '/api/v1/courses/1/assignment_groups': () => reply(nested) }), {
    now: Date.parse('2026-10-10T00:00:00Z'),
    courseIds: new Set([1]),
  });
  assert.deepEqual(snap.items.filter((i) => !i.source).map((i) => i.id), ['1:2', '1:5', '1:1', '1:3', '1:4']);
});
