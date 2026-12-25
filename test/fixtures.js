// Synthetic Canvas API responses shaped like the real endpoints. No real course data.

export const courses = [
  { id: 1, name: 'Intro Statistics', course_code: 'STATS 250', apply_assignment_group_weights: true },
  { id: 2, name: 'Data Structures', course_code: 'EECS 280', apply_assignment_group_weights: false },
  { id: 3, name: 'Hidden', access_restricted_by_date: true },
  { id: 4, name: 'Old Course', course_code: 'ECON 101', term: { end_at: '2025-04-30T00:00:00Z' } },
  { id: 5, name: 'This Term', course_code: 'SI 100', term: { end_at: '2026-12-31T00:00:00Z' } },
];

export const groups = {
  1: [
    { id: 11, group_weight: 30 }, // homework
    { id: 12, group_weight: 70 }, // exams
  ],
  2: [{ id: 21, group_weight: 0 }],
};

const sub = (state) => ({ workflow_state: state });

export const assignments = {
  1: [
    { id: 101, name: 'Homework 1', due_at: '2026-10-05T03:59:00Z', points_possible: 10, assignment_group_id: 11, submission_types: ['online_upload'], html_url: 'https://umich.instructure.com/courses/1/assignments/101', submission: sub('graded') },
    { id: 102, name: 'Homework 2', due_at: '2026-10-12T03:59:00Z', points_possible: 10, assignment_group_id: 11, submission_types: ['online_upload'], html_url: 'https://umich.instructure.com/courses/1/assignments/102', submission: sub('unsubmitted') },
    { id: 103, name: 'Midterm Exam', due_at: '2026-10-20T14:00:00Z', points_possible: 100, assignment_group_id: 12, submission_types: ['on_paper'], html_url: 'https://umich.instructure.com/courses/1/assignments/103', submission: sub('unsubmitted') },
    { id: 104, name: 'Undated reading', due_at: null, points_possible: 0, assignment_group_id: 11, submission_types: [] },
    { id: 105, name: 'Draft homework', due_at: '2026-10-30T03:59:00Z', points_possible: 5, assignment_group_id: 11, published: false },
  ],
  2: [
    { id: 201, name: 'Project 1: Image Processing', due_at: '2026-10-19T03:59:00Z', points_possible: 100, assignment_group_id: 21, submission_types: ['online_upload'], html_url: 'https://umich.instructure.com/courses/2/assignments/201', submission: sub('unsubmitted') },
    { id: 202, name: 'Lab 3 Quiz', due_at: '2026-10-14T03:59:00Z', points_possible: 20, assignment_group_id: 21, submission_types: ['online_quiz'], html_url: 'https://umich.instructure.com/courses/2/assignments/202', submission: sub('unsubmitted') },
    { id: 203, name: 'Ungraded survey', due_at: '2026-10-14T03:59:00Z', points_possible: 0, omit_from_final_grade: true, assignment_group_id: 21, submission_types: ['online_quiz'], html_url: 'https://umich.instructure.com/courses/2/assignments/203', submission: sub('unsubmitted') },
  ],
};

export const planner = [
  // Ungraded discussion: planner-only.
  { course_id: 1, plannable_type: 'discussion_topic', plannable_id: 901, plannable_date: '2026-10-15T04:00:00Z', plannable: { title: 'Discussion before Class 3', assignment_id: null, todo_date: '2026-10-15T04:00:00Z' }, html_url: '/courses/1/discussion_topics/901' },
  // Graded discussion: duplicates assignment 101, so it is skipped.
  { course_id: 1, plannable_type: 'discussion_topic', plannable_id: 902, plannable_date: '2026-10-05T03:59:00Z', plannable: { title: 'Homework 1', assignment_id: 101 }, html_url: '/courses/1/discussion_topics/902' },
  // Ungraded quiz the student already finished.
  { course_id: 1, plannable_type: 'quiz', plannable_id: 903, plannable_date: '2026-10-16T04:00:00Z', plannable: { title: 'Practice RAT (ungraded)', assignment_id: null, points_possible: 0 }, submissions: { submitted: true }, html_url: '/courses/1/quizzes/903' },
  { course_id: 1, plannable_type: 'announcement', plannable_id: 904, plannable_date: '2026-10-01T12:00:00Z', plannable: { title: 'Welcome' } },
  { course_id: 1, plannable_type: 'assignment', plannable_id: 102, plannable_date: '2026-10-12T03:59:00Z', plannable: { title: 'Homework 2' } },
  // Course that is not current.
  { course_id: 99, plannable_type: 'quiz', plannable_id: 905, plannable_date: '2026-10-20T04:00:00Z', plannable: { title: 'Other' } },
];

// Minimal Response-like object.
export function reply(body, { status = 200, link = '', redirected = false, url = 'https://umich.instructure.com/api/v1/x', type = 'application/json' } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    redirected,
    url,
    headers: { get: (h) => ({ 'content-type': type, link }[h.toLowerCase()] ?? null) },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

// A fetch that serves the fixtures above.
export function fakeFetch(overrides = {}) {
  return async (url) => {
    const u = new URL(url);
    if (overrides[u.pathname]) return overrides[u.pathname](u);
    if (u.pathname === '/api/v1/courses') return reply(courses);
    if (u.pathname === '/api/v1/planner/items') return reply(planner);
    const m = u.pathname.match(/^\/api\/v1\/courses\/(\d+)\/assignment_groups$/);
    if (m) {
      const list = assignments[m[1]] || [];
      return reply((groups[m[1]] || []).map((g) => ({ ...g, assignments: list.filter((a) => a.assignment_group_id === g.id) })));
    }
    return reply({}, { status: 404 });
  };
}
