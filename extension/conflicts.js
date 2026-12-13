// Finds places where the syllabus, announcements and Canvas disagree about a date.
import { findConflict, similarity, hasAssessmentWord } from './dates.js';

const dayKey = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

function hash(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// overrides: { [itemId]: { dueAt, canvasDueAt, reason } }. A choice to use another date applies
// only while Canvas still shows the date it showed then, so a later Canvas edit wins.
export function applyOverrides(items, overrides = {}) {
  return items.map((i) => {
    const o = overrides[i.id];
    return o && o.canvasDueAt === i.dueAt ? { ...i, dueAt: o.dueAt, overridden: o.reason || 'your choice' } : i;
  });
}

// Every disagreement worth showing. Each has a left side (the newer or outside claim) and a
// right side (what the student currently sees). `apply` says how to move a Canvas item to the
// left date; it is absent when there is no Canvas item to move.
export function computeConflicts({ items = [], syllabus = {}, courses = [], overrides = {}, dismissed = [] }) {
  const names = new Map(courses.map((c) => [String(c.id), c.name]));
  const all = applyOverrides(items, overrides);
  const skip = new Set(dismissed);
  const out = [];
  const seen = new Set();

  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const push = (type, courseId, title, left, right, apply, because) => {
    title = cap(title);
    const id = `${type}:${courseId}:${hash(`${title.toLowerCase()}|${dayKey(left.dueAt)}|${right ? dayKey(right.dueAt) : ''}`)}`;
    if (skip.has(id) || seen.has(id)) return;
    seen.add(id);
    out.push({ id, type, courseId: Number(courseId), course: names.get(String(courseId)) || '', title, left, right, apply, because, resolved: type === 'explained' });
  };

  for (const [courseId, st] of Object.entries(syllabus)) {
    if (!names.has(courseId)) continue;
    const canvas = all.filter((i) => String(i.courseId) === courseId && i.source !== 'syllabus');
    const cands = (st.candidates || []).filter((c) => c.confidence === 'high' && hasAssessmentWord(c.title));
    const asItem = (c) => ({ ...c, label: `Syllabus (${c.sourceLabel})` });

    const explainedCands = new Set(); // syllabus candidates whose date an announcement has already superseded
    const announced = (st.announcements || []).flatMap((a) => (a.changes || []).filter((x) => x.confidence === 'high' && hasAssessmentWord(x.title)).map((x) => ({ ...x, ann: a })));

    for (const c of cands) {
      const hit = findConflict(c, canvas);
      if (hit) {
        // A newer announcement that gives the Canvas date explains the difference: the syllabus is out of date.
        const why = announced.find((x) => (similarity(x.title, hit.item.title) >= 0.5 || similarity(x.title, c.title) >= 0.5) && Math.abs(new Date(x.dueAt) - new Date(hit.item.dueAt)) <= 1.5 * 864e5);
        if (why) {
          explainedCands.add(c.id);
          push('explained', courseId, c.title, { label: asItem(c).label, dueAt: c.dueAt }, { label: 'Canvas', dueAt: hit.item.dueAt, url: hit.item.url },
            undefined, { label: `Announcement (${new Date(why.ann.postedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})`, url: why.ann.url, postedAt: why.ann.postedAt });
          continue;
        }
        push('syllabus-canvas', courseId, c.title, { label: asItem(c).label, dueAt: c.dueAt }, { label: 'Canvas', dueAt: hit.item.dueAt, url: hit.item.url },
          { itemId: hit.item.id, dueAt: c.dueAt, canvasDueAt: items.find((i) => i.id === hit.item.id)?.dueAt || hit.item.dueAt, reason: 'syllabus' });
        continue;
      }
      const other = findConflict(c, cands.filter((o) => o.sourceKey !== c.sourceKey));
      if (other && c.id < other.item.id) {
        push('syllabus-syllabus', courseId, c.title, { label: asItem(c).label, dueAt: c.dueAt }, { label: asItem(other.item).label, dueAt: other.item.dueAt });
      }
    }

    for (const ann of st.announcements || []) {
      for (const ch of (ann.changes || []).filter((x) => x.confidence === 'high' && hasAssessmentWord(x.title))) {
        const left = { label: `Announcement (${new Date(ann.postedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})`, dueAt: ch.dueAt, url: ann.url };
        const anySimilar = (list) => list.some((i) => similarity(ch.title, i.title) >= 0.5);
        const hit = findConflict(ch, canvas);
        if (hit) {
          push('announcement-canvas', courseId, ch.title, left, { label: 'Canvas', dueAt: hit.item.dueAt, url: hit.item.url },
            { itemId: hit.item.id, dueAt: ch.dueAt, canvasDueAt: items.find((i) => i.id === hit.item.id)?.dueAt || hit.item.dueAt, reason: 'announcement' });
        } else if (!anySimilar(canvas)) {
          const s = findConflict(ch, cands.filter((o) => !explainedCands.has(o.id)));
          if (s) push('announcement-syllabus', courseId, ch.title, left, { label: asItem(s.item).label, dueAt: s.item.dueAt });
          else if (!anySimilar(cands) && ch.title.split(/\s+/).length <= 8) push('announced-new', courseId, ch.title, left, null);
        }
      }
    }
  }
  return out;
}

// ---------- choices and their history ----------
// Every choice about a conflict is logged so it can be undone later. A store is
// { overrides, dismissed, choices }; these functions return a new one and never mutate.

export const CHOICE_TEXT = {
  use: 'Used the other date',
  keep: 'Kept the Canvas date',
  dismiss: 'Dismissed',
  hide: 'Hid an updated date',
  'restore-all': 'Restored all dismissed',
  'reset-all': 'Went back to Canvas dates',
};

const MAX_CHOICES = 200;

function applyChoice(store, e) {
  const overrides = { ...store.overrides };
  let dismissed = [...store.dismissed];
  if (e.action === 'use') overrides[e.apply.itemId] = { dueAt: e.apply.dueAt, canvasDueAt: e.apply.canvasDueAt, reason: e.apply.reason };
  else if (e.action === 'restore-all') dismissed = [];
  else if (e.action === 'reset-all') for (const k of Object.keys(overrides)) delete overrides[k];
  else if (!dismissed.includes(e.conflictId)) dismissed.push(e.conflictId);
  return { overrides, dismissed };
}

function revertChoice(store, e) {
  const overrides = { ...store.overrides };
  let dismissed = [...store.dismissed];
  if (e.action === 'use') {
    // Only remove the override if it is still this choice; a later choice for the same item stands.
    if (overrides[e.apply.itemId]?.dueAt === e.apply.dueAt) delete overrides[e.apply.itemId];
  } else if (e.action === 'restore-all') dismissed = [...new Set([...dismissed, ...(e.prev || [])])];
  else if (e.action === 'reset-all') for (const [k, v] of Object.entries(e.prev || {})) { if (!(k in overrides)) overrides[k] = v; }
  else dismissed = dismissed.filter((id) => id !== e.conflictId);
  return { overrides, dismissed };
}

const norm = (s = {}) => ({ overrides: s.overrides || {}, dismissed: s.dismissed || [], choices: s.choices || [] });

// action: use | keep | dismiss | hide (needs conflict) or restore-all | reset-all (no conflict).
export function recordChoice(store, action, conflict = null, now = Date.now()) {
  const s = norm(store);
  const e = { id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: now, action };
  if (conflict) Object.assign(e, { conflictId: conflict.id, title: conflict.title, course: conflict.course, left: conflict.left, right: conflict.right, apply: conflict.apply });
  if (action === 'restore-all') { e.prev = s.dismissed; e.count = s.dismissed.length; }
  if (action === 'reset-all') { e.prev = s.overrides; e.count = Object.keys(s.overrides).length; }
  return { ...applyChoice(s, e), choices: [e, ...s.choices].slice(0, MAX_CHOICES) };
}

// Undo a logged choice, or redo it if it was already undone. The history keeps both.
export function toggleChoice(store, choiceId, now = Date.now()) {
  const s = norm(store);
  const e = s.choices.find((c) => c.id === choiceId);
  if (!e) return s;
  const next = e.undoneAt ? applyChoice(s, e) : revertChoice(s, e);
  const choices = s.choices.map((c) => (c.id === choiceId ? { ...c, undoneAt: e.undoneAt ? undefined : now } : c));
  return { ...next, choices };
}
