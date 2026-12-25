// Canvas API access and normalisation. Pure except for the injected fetch function.
import { politeFetch } from './limit.js';

export const BASE = 'https://umich.instructure.com';
export const ORIGIN = `${BASE}/*`;

export class AuthError extends Error {
  constructor(msg = 'Not signed in to Canvas') {
    super(msg);
    this.name = 'AuthError';
  }
}

// Guess what kind of work an assignment is from its title and submission types.
export function classify(title, submissionTypes = []) {
  const t = (title || '').toLowerCase();
  const prep = /\b(review|practice|prep|study guide)\b/.test(t);
  if (/\b(final exam|midterm|exam|test)\b/.test(t) && !prep) return 'exam';
  if (/\b(project|presentation|proposal|report|capstone|portfolio|podcast|video|case study)\b/.test(t)) return 'project';
  if (/\b(paper|essay|draft|write-?up|memo)\b/.test(t)) return 'paper';
  if (submissionTypes.includes('online_quiz') || /\b(quiz|rat|readiness)\b/.test(t)) return 'quiz';
  if (submissionTypes.includes('discussion_topic') || /\b(discussion|reflection|journal|feedback|questions for)\b/.test(t)) return 'discussion';
  if (/\b(homework|hw\s*\d*|problem set|pset|ps\s*\d+|assignment|lab|worksheet|ae\s*\d+|activity|exercise)\b/.test(t)) return 'problemset';
  return 'other';
}

export function nextLink(header) {
  if (!header) return null;
  for (const part of header.split(',')) {
    const m = part.match(/<([^>]+)>;\s*rel="next"/);
    if (m) return m[1];
  }
  return null;
}

async function getPage(fetchFn, url) {
  const res = await fetchFn(url, { credentials: 'include', headers: { Accept: 'application/json' } });
  const ct = res.headers.get('content-type') || '';
  const landedOutsideApi = res.redirected && !new URL(res.url).pathname.startsWith('/api/');
  if (res.status === 401 || landedOutsideApi || (res.ok && !ct.includes('json'))) throw new AuthError();
  if (!res.ok) throw Object.assign(new Error(`Canvas returned HTTP ${res.status} for ${new URL(url).pathname}`), { status: res.status });
  const text = (await res.text()).replace(/^while\(1\);/, '');
  return { data: JSON.parse(text), next: nextLink(res.headers.get('link')) };
}

export async function getAll(fetchFn, url, maxPages = 20) {
  const out = [];
  for (let i = 0; url && i < maxPages; i++) {
    const { data, next } = await getPage(fetchFn, url);
    out.push(...(Array.isArray(data) ? data : [data]));
    url = next;
  }
  return out;
}

const round2 = (n) => Math.round(n * 100) / 100;

// Turn one course's assignments into items, each with an estimated share of the course grade.
// Weights only know about assignments that are already posted, so early in a term they run high.
export function buildItems(course, assignments, groups) {
  const groupWeight = new Map(groups.map((g) => [g.id, g.group_weight || 0]));
  const groupName = new Map(groups.map((g) => [g.id, g.name || '']));
  const weighted = !!course.apply_assignment_group_weights;
  const countable = (a) => a.published !== false && !a.omit_from_final_grade && a.points_possible > 0;
  const groupPts = new Map();
  let totalPts = 0;
  for (const a of assignments) {
    if (!countable(a)) continue;
    groupPts.set(a.assignment_group_id, (groupPts.get(a.assignment_group_id) || 0) + a.points_possible);
    totalPts += a.points_possible;
  }
  return assignments
    .filter((a) => a.due_at && a.published !== false)
    .map((a) => {
      let weightPct = 0;
      if (countable(a)) {
        weightPct = weighted
          ? ((groupWeight.get(a.assignment_group_id) || 0) * a.points_possible) / (groupPts.get(a.assignment_group_id) || 1)
          : (100 * a.points_possible) / (totalPts || 1);
      }
      const state = a.submission?.workflow_state;
      return {
        id: `${course.id}:${a.id}`,
        courseId: course.id,
        course: course.course_code || course.name,
        title: a.name,
        dueAt: a.due_at,
        points: a.points_possible ?? 0,
        group: groupName.get(a.assignment_group_id) || '',
        weightPct: round2(weightPct),
        kind: classify(a.name, a.submission_types || []),
        url: a.html_url,
        submitted: state === 'submitted' || state === 'graded' || !!a.submission?.submitted_at,
      };
    });
}

// One course's assignments and groups in a single request. The nested lists come back whole
// (only the groups are paginated). Sorted by group position, then assignment position, which is
// the order the assignments endpoint returned, so items with the same due time keep their order.
async function getCourseWork(fetchFn, base, courseId) {
  const url = `${base}/api/v1/courses/${courseId}/assignment_groups?include[]=assignments&include[]=submission&per_page=100`;
  const groups = await getAll(fetchFn, url);
  const assignments = groups
    .flatMap((g) => (g.assignments || []).map((a) => ({ a, group: g.position })))
    .sort((x, y) => x.group - y.group || x.a.position - y.a.position || x.a.id - y.a.id)
    .map((x) => x.a);
  return { assignments, groups };
}

// Fetch every active course's assignments. A course that fails (other than by auth) is
// reported in failedCourseIds so the caller can keep its old items instead of deleting them.
// Canvas keeps finished terms "active" for students, so drop courses whose term ended
// more than 30 days ago.
export function isCurrent(course, now = Date.now()) {
  const end = course.term?.end_at || course.end_at;
  return !end || new Date(end).getTime() >= now - 30 * 24 * 60 * 60 * 1000;
}

// True if Canvas accepts this session. Used by setup to tell "connected" from "sign in first".
export async function checkSession(fetchFn, base = BASE) {
  try {
    await getAll(fetchFn, `${base}/api/v1/users/self`);
    return true;
  } catch (e) {
    if (e instanceof AuthError) return false;
    throw e;
  }
}

// courseIds (optional Set of ids) limits the fetch to courses the student picked in setup.
export async function fetchSnapshot(fetchFn, { base = BASE, now = Date.now(), courseIds = null, sleep } = {}) {
  // Every course at once can be more than Canvas allows.
  fetchFn = politeFetch(fetchFn, { sleep });
  const courses = (
    await getAll(fetchFn, `${base}/api/v1/courses?enrollment_state=active&enrollment_type=student&include[]=term&per_page=100`)
  ).filter((c) => c.name && !c.access_restricted_by_date && isCurrent(c, now) && (!courseIds || courseIds.has(c.id)));

  const items = [];
  const okCourseIds = [];
  const failedCourseIds = [];
  await Promise.all(
    courses.map(async (c) => {
      try {
        const { assignments, groups } = await getCourseWork(fetchFn, base, c.id);
        items.push(...buildItems(c, assignments, groups));
        okCourseIds.push(c.id);
      } catch (e) {
        if (e instanceof AuthError) throw e;
        failedCourseIds.push(c.id);
      }
    }),
  );
  // Ungraded discussions and quizzes, and other dated to-dos, only appear in the planner feed.
  let plannerOk = true;
  try {
    const day = 24 * 60 * 60 * 1000;
    const start = new Date(now - 150 * day).toISOString().slice(0, 10);
    const end = new Date(now + 240 * day).toISOString().slice(0, 10);
    const planner = await getAll(fetchFn, `${base}/api/v1/planner/items?start_date=${start}&end_date=${end}&per_page=100`);
    items.push(...buildPlannerItems(planner, courses, new Set(items.map((i) => i.id)), base));
  } catch (e) {
    if (e instanceof AuthError) throw e;
    plannerOk = false;
  }
  return {
    items,
    okCourseIds,
    failedCourseIds,
    plannerOk,
    courses: courses.map((c) => ({
      id: c.id,
      name: c.course_code || c.name,
      title: c.name,
      termStart: c.term?.start_at || c.start_at || null,
      termEnd: c.term?.end_at || c.end_at || null,
      weighted: !!c.apply_assignment_group_weights,
    })),
  };
}

// Planner entries that the assignments endpoint does not already cover. A graded discussion or
// quiz carries its assignment_id, so it is skipped when that assignment was already loaded.
export function buildPlannerItems(planner, courses, assignmentIds, base = BASE) {
  const names = new Map(courses.map((c) => [c.id, c.course_code || c.name]));
  const out = [];
  for (const p of planner) {
    const pl = p.plannable || {};
    if (!names.has(p.course_id) || p.plannable_type === 'assignment' || p.plannable_type === 'announcement') continue;
    if (pl.assignment_id && assignmentIds.has(`${p.course_id}:${pl.assignment_id}`)) continue;
    const date = p.plannable_date || pl.due_at || pl.todo_date;
    if (!date) continue;
    const title = pl.title || pl.name || '(untitled)';
    let kind = classify(title);
    if (kind === 'other' && p.plannable_type === 'quiz') kind = 'quiz';
    if (kind === 'other' && p.plannable_type === 'discussion_topic') kind = 'discussion';
    out.push({
      id: `${p.course_id}:p-${p.plannable_type}-${p.plannable_id}`,
      source: 'planner',
      ...(pl.assignment_id ? { assignmentId: pl.assignment_id } : {}),
      courseId: p.course_id,
      course: names.get(p.course_id),
      title,
      dueAt: date,
      points: pl.points_possible ?? 0,
      weightPct: 0,
      kind,
      url: p.html_url ? new URL(p.html_url, base).href : '',
      submitted: !!(p.planner_override?.marked_complete || p.submissions?.submitted || p.submissions?.graded),
    });
  }
  return out;
}
