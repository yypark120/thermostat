// Compares two snapshots of items and lists what changed.

const MINUTE = 60 * 1000;

// prev, next: arrays of items. checked: Set of course ids that were fetched successfully this
// run; an item only counts as removed if its course was checked. now: ms timestamp. New items
// already past due are ignored, so a late-posted old assignment does not raise an alert.
// Weight changes are ignored on purpose: they drift whenever any other assignment is posted.
export function diffItems(prev, next, { checked, now = Date.now() } = {}) {
  const before = new Map(prev.map((i) => [i.id, i]));
  const after = new Map(next.map((i) => [i.id, i]));
  const changes = [];

  for (const [id, item] of after) {
    const old = before.get(id);
    if (!old) {
      if (new Date(item.dueAt).getTime() >= now - 24 * 60 * MINUTE) changes.push({ type: 'added', item });
      continue;
    }
    if (Math.abs(new Date(item.dueAt) - new Date(old.dueAt)) > MINUTE) {
      changes.push({ type: 'moved', item, from: old.dueAt });
    } else if (item.points !== old.points) {
      changes.push({ type: 'points', item, from: old.points });
    }
  }
  // Past items drop out of the planner window as time passes, so only upcoming ones count.
  for (const [id, item] of before) {
    if (after.has(id) || (checked && !checked.has(item.courseId))) continue;
    if (new Date(item.dueAt).getTime() >= now - 24 * 60 * MINUTE) changes.push({ type: 'removed', item });
  }
  return changes;
}

// Activity entries carry `at` as milliseconds or as an ISO string.
export const newestFirst = (a, b) => new Date(b.at) - new Date(a.at);

const fmtDay = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function describe(change) {
  const { item } = change;
  const base = `${item.course}: ${item.title}`;
  switch (change.type) {
    case 'added': return `New: ${base}, due ${fmtDay(item.dueAt)}`;
    case 'moved': return `Moved: ${base}, ${fmtDay(change.from)} to ${fmtDay(item.dueAt)}`;
    case 'points': return `Points: ${base}, ${change.from} to ${item.points}`;
    case 'removed': return `Removed: ${base}`;
  }
}
