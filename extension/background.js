import { fetchSnapshot, AuthError, ORIGIN } from './canvas.js';
import { diffItems, describe } from './diff.js';
import { weekKeyOf, dayKey, weekRanker, dailyLoad, DEFAULT_KINDS } from './score.js';
import { fetchAnnouncementChanges, mergeSyllabus } from './syllabus.js';
import { dailySeries, daysOverSetpoint } from './heat.js';
import { computeConflicts } from './conflicts.js';
import { buildMini } from './summary.js';
import { compareVersions, latestRelease } from './updates.js';
import { politeFetch } from './limit.js';

const ALARM = 'thermostat-refresh';
const PERIOD_MIN = 30;
const MAX_LOG = 200;
const SNAPSHOT_VERSION = 2; // 2: added planner items

async function ensureAlarm() {
  const { settings } = await chrome.storage.local.get('settings');
  const period = settings?.intervalMin || PERIOD_MIN;
  const current = await chrome.alarms.get(ALARM);
  if (!current || current.periodInMinutes !== period) chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: period });
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await ensureAlarm();
  await syncMiniScript();
  updateMini();
  checkUpdates({ remote: true });
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') });
});
chrome.runtime.onStartup.addListener(() => { ensureAlarm(); syncMiniScript(); updateMini(); checkUpdates(); });
chrome.permissions.onAdded.addListener(syncMiniScript);
chrome.permissions.onRemoved.addListener(syncMiniScript);

// Anything the mini thermostat shows depends on these keys; `mini` itself is left out so writing it
// doesn't loop.
const MINI_INPUTS = ['snapshot', 'settings', 'syllabus', 'overrides', 'dismissed', 'unseen', 'state'];
let miniTimer = 0;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) ensureAlarm();
  if (MINI_INPUTS.some((k) => k in changes)) { clearTimeout(miniTimer); miniTimer = setTimeout(updateMini, 250); }
});

async function updateMini() {
  try {
    const store = await chrome.storage.local.get(MINI_INPUTS);
    await chrome.storage.local.set({ mini: buildMini(store) });
  } catch (e) {
    console.warn('Thermostat: mini summary failed', e);
  }
}

// The floating mini thermostat runs on Canvas pages only once the student has granted access to
// Canvas, so it's registered at runtime rather than in the manifest (which would make the Canvas
// permission mandatory at install). Canvas tabs that are already open get it right away.
const MINI_ID = 'thermostat-mini';
async function syncMiniScript() {
  const allowed = await chrome.permissions.contains({ origins: [ORIGIN] });
  const [existing] = await chrome.scripting.getRegisteredContentScripts({ ids: [MINI_ID] });
  if (allowed && !existing) {
    await chrome.scripting.registerContentScripts([{ id: MINI_ID, matches: [ORIGIN], js: ['mini.js'], runAt: 'document_idle', allFrames: false }]);
    const tabs = await chrome.tabs.query({ url: ORIGIN });
    for (const t of tabs) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['mini.js'] }).catch(() => {});
  } else if (!allowed && existing) {
    await chrome.scripting.unregisterContentScripts({ ids: [MINI_ID] });
  }
}
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) { checkUpdates(); refresh(); }
});
// The toolbar button draws the popup on the page itself (panel.js), below the bookmarks bar. Pages that
// can't be scripted (chrome://, the Web Store, this extension's own pages) get Chrome's popup instead.
async function showPopup(tabId) {
  await chrome.action.setPopup({ tabId, popup: 'popup.html' });
  try { await chrome.action.openPopup(); } catch { openDashboard('#overview'); }
}
chrome.action.onClicked.addListener(async (tab) => {
  try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['panel.js'] }); } catch { showPopup(tab.id); }
});
// A tab that fell back to Chrome's popup goes back to the page panel once it loads a new page.
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === 'loading') chrome.action.setPopup({ tabId, popup: '' }).catch(() => {}); });
chrome.commands.onCommand.addListener((cmd) => { if (cmd === 'open-dashboard') openDashboard('#overview'); });
chrome.notifications.onClicked.addListener((id) => openDashboard(id === 'thermostat-update' ? '#settings' : '#updates'));
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'refresh') {
    refresh().then(reply);
    return true;
  }
  if (msg?.type === 'check-updates') {
    checkUpdates({ remote: true, force: !!msg.force }).then(reply);
    return true;
  }
  if (msg?.type === 'mini-sync') {
    syncIfStale().then(reply);
    return true;
  }
  if (msg?.type === 'open') openDashboard(msg.hash || '');
  if (msg?.type === 'open-popup' && _sender.tab) showPopup(_sender.tab.id);
  if (msg?.type === 'open-setup') chrome.tabs.create({ url: chrome.runtime.getURL('setup.html?step=courses') });
});

// Reuse an open dashboard tab instead of stacking new ones.
async function openDashboard(hash = '') {
  const base = chrome.runtime.getURL('dashboard.html');
  const [existing] = await chrome.tabs.query({ url: `${base}*` });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true, url: `${base}${hash}` });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: `${base}${hash}` });
  }
}

async function setState(state) {
  await chrome.storage.local.set({ state: { ...state, at: Date.now() } });
  return state;
}

async function setBadge(text, color) {
  await chrome.action.setBadgeText({ text });
  if (color) await chrome.action.setBadgeBackgroundColor({ color });
}

// ---------- updates ----------
// Installed from GitHub, Thermostat can't update itself the way Web Store extensions do. It can do
// the next best thing: when newer files land in its folder (git pull, or a new release unzipped
// over the old one) it reloads itself, and once or twice a day it asks GitHub whether a newer
// release exists so the dashboard can say so.
const REMOTE_EVERY_MS = 12 * 60 * 60 * 1000;
async function checkUpdates({ remote = false, force = false } = {}) {
  const { version: running, update_url } = chrome.runtime.getManifest();
  // Chrome Web Store installs (the only ones with update_url) are updated by Chrome.
  if (update_url) return { status: 'store' };
  try {
    const onDisk = await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json();
    if (compareVersions(onDisk.version, running) !== 0) {
      chrome.runtime.reload();
      return { status: 'reloading', version: onDisk.version };
    }
  } catch {}
  const { update } = await chrome.storage.local.get('update');
  // Routine checks ask GitHub twice a day; opening the dashboard asks at most once a minute.
  const wait = remote ? 60 * 1000 : REMOTE_EVERY_MS;
  if (!force && update?.checkedAt && Date.now() - update.checkedAt < wait) return update;
  let latest = null;
  try { latest = await latestRelease(fetch); } catch {}
  const next = {
    checkedAt: Date.now(),
    running,
    status: !latest ? 'unknown' : compareVersions(latest.version, running) > 0 ? 'available' : 'current',
    latest: latest?.version || '',
    notified: update?.notified || '',
  };
  if (next.status === 'available' && next.notified !== next.latest) {
    const { settings } = await chrome.storage.local.get('settings');
    if (settings?.notifications !== false) {
      chrome.notifications.create('thermostat-update', { type: 'basic', iconUrl: 'icons/icon128.png', title: `Thermostat ${next.latest} is available`, message: `You have ${running}. Open Thermostat → Settings to update.` });
    }
    next.notified = next.latest;
  }
  await chrome.storage.local.set({ update: next });
  return next;
}

// One refresh at a time: the alarm, the dashboard and Canvas tabs can all ask at once.
let inflight = null;
export function refresh() {
  if (!inflight) inflight = runRefresh().finally(() => { inflight = null; });
  return inflight;
}

// The mini thermostat asks on every Canvas page load and every time it's opened; this keeps that
// to at most one Canvas check every few minutes.
const MINI_FRESH_MS = 10 * 60 * 1000;
async function syncIfStale() {
  const { snapshot, settings } = await chrome.storage.local.get(['snapshot', 'settings']);
  if (!settings?.setupDone) return;
  if (snapshot?.fetchedAt && Date.now() - snapshot.fetchedAt < MINI_FRESH_MS) return;
  await refresh();
}

async function runRefresh() {
  const { settings } = await chrome.storage.local.get('settings');
  if (!settings?.setupDone) return setState({ status: 'needs-setup' });
  if (!(await chrome.permissions.contains({ origins: [ORIGIN] }))) {
    await setBadge('!', '#b45309');
    return setState({ status: 'needs-permission' });
  }
  try {
    const snap = await fetchSnapshot(fetch, { courseIds: new Set(settings.selectedCourseIds || []) });
    const { snapshot } = await chrome.storage.local.get('snapshot');
    // Compare nothing when the snapshot came from an older version of the extension, or when
    // the student changed which courses to track, instead of reporting everything as new.
    const ids = (cs) => cs.map((c) => c.id).sort().join(',');
    const sameCourses = snapshot?.courses && ids(snapshot.courses) === ids(snap.courses);
    const prev = snapshot?.version === SNAPSHOT_VERSION && sameCourses ? snapshot.items : null;

    // Courses that failed to load keep their previous assignments, and a failed planner call
    // keeps the previous planner items, so a hiccup never shows up as "removed". This holds even
    // when there is nothing to compare against (a new course selection or snapshot version).
    const before = snapshot?.items || [];
    const tracked = new Set(snap.courses.map((c) => c.id));
    const failed = new Set(snap.failedCourseIds);
    const kept = before.filter((i) => tracked.has(i.courseId) && (i.source === 'planner' ? !snap.plannerOk : failed.has(i.courseId)));
    // While a course's assignments are missing, the planner's copies of its graded quizzes and
    // discussions look new. Only keep the ones that were already listed on their own.
    const had = new Set(before.map((i) => i.id));
    const items = [...snap.items.filter((i) => !(i.assignmentId && failed.has(i.courseId) && !had.has(i.id))), ...kept];

    let changes = [];
    if (prev) {
      changes = diffItems(prev, items, { checked: new Set(snap.okCourseIds) });
      let rankOf;
      for (const c of changes) {
        if (c.type !== 'added' && c.type !== 'moved') continue;
        const week = weekKeyOf(dayKey(c.item.dueAt));
        rankOf ||= weekRanker(items.filter((i) => !i.submitted));
        c.impact = { week, ...rankOf(week) };
      }
    }

    // Announcements that move a date, then every disagreement between Canvas, the syllabus and
    // announcements. The first run records what exists without alerting about it.
    const { syllabus: known = {} } = await chrome.storage.local.get('syllabus');
    const announced = new Map();
    // A few courses at a time, waiting out Canvas rate limits.
    const get = politeFetch(fetch);
    await Promise.all(snap.courses.map(async (c) => {
      try {
        announced.set(c.id, await fetchAnnouncementChanges(get, c, known[c.id]?.announcements || []));
      } catch (e) {
        if (e instanceof AuthError) throw e;
      }
    }));
    // Read again after the slow fetches, so uploads and choices saved meanwhile are not undone.
    const store = await chrome.storage.local.get(['syllabus', 'overrides', 'dismissed', 'seenConflicts', 'seenHot']);
    const syllabus = store.syllabus || {};
    for (const [id, announcements] of announced) {
      syllabus[id] = { ...(syllabus[id] || { sources: [], candidates: [], decisions: {} }), announcements };
    }
    const conflicts = computeConflicts({ items, syllabus, courses: snap.courses, overrides: store.overrides || {}, dismissed: store.dismissed || [] }).filter((c) => !c.resolved);
    const seenBefore = new Set(store.seenConflicts || []);
    const fresh = store.seenConflicts ? conflicts.filter((c) => !seenBefore.has(c.id)) : [];

    // The setpoint: days in the next two weeks hotter than the student's threshold. Like conflicts,
    // the first run records what exists without alerting.
    const todayKey = dayKey(new Date());
    const daily = dailyLoad(mergeSyllabus(items, syllabus, snap.courses, store.overrides || {}, { readings: settings.readings !== false }), DEFAULT_KINDS);
    const keys = [...daily.keys()].sort();
    const series = keys.length ? dailySeries(daily, keys[0] < todayKey ? keys[0] : todayKey, keys[keys.length - 1]) : [];
    const hot = daysOverSetpoint(series, todayKey, settings.setpoint ?? 70, 14);
    const freshHot = store.seenHot ? hot.filter((d) => !store.seenHot.includes(d)) : [];

    const stored = await chrome.storage.local.get(['log', 'unseen']);
    const stamped = changes.map((c) => ({ ...c, seenAt: Date.now() }));
    const log = [...stamped, ...(stored.log || [])].slice(0, MAX_LOG);
    const unseen = (stored.unseen || 0) + changes.length; // the badge counts feed entries; conflicts are shown on the Overview

    await chrome.storage.local.set({
      snapshot: { version: SNAPSHOT_VERSION, items, courses: snap.courses, fetchedAt: Date.now() },
      log,
      unseen,
      syllabus,
      seenConflicts: conflicts.map((c) => c.id),
      seenHot: hot,
    });
    await setBadge(unseen ? String(Math.min(unseen, 99)) : '', '#c2410c');
    if ((changes.length || fresh.length || freshHot.length) && settings.notifications !== false) notify(changes, fresh, freshHot, settings.setpoint ?? 70);
    return setState({ status: 'ok', changes: changes.length, conflicts: conflicts.length, failedCourses: snap.failedCourseIds.length });
  } catch (e) {
    if (e instanceof AuthError) {
      await setBadge('!', '#b45309');
      return setState({ status: 'needs-login' });
    }
    return setState({ status: 'error', error: String(e.message || e) });
  }
}

const shortDay = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function notify(changes, fresh = [], hot = [], limit = 70) {
  const total = changes.length + fresh.length + hot.length;
  const conflictLines = fresh.slice(0, 2).map((c) => `Date conflict: ${c.course} ${c.title}, ${c.left.label.split(' (')[0]} says ${shortDay(c.left.dueAt)}${c.right ? `, ${c.right.label.split(' (')[0]} says ${shortDay(c.right.dueAt)}` : ''}`);
  const hotLines = hot.slice(0, 1).map((d) => `Heads up: ${new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} runs over your heat limit (${limit}°)`);
  const lines = changes.slice(0, Math.max(0, 3 - conflictLines.length - hotLines.length)).map((c) => {
    let s = describe(c);
    if (c.impact?.rank === 1) s += ' (heaviest week yet)';
    else if (c.impact?.rank && c.impact.rank <= 3) s += ` (week #${c.impact.rank} of ${c.impact.of})`;
    return s;
  });
  lines.unshift(...conflictLines, ...hotLines);
  const more = total - lines.length;
  if (more > 0) lines.push(`and ${more} more`);
  chrome.notifications.create('', {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: `Thermostat: ${total} update${total === 1 ? '' : 's'}`,
    message: lines.join('\n'),
  });
}
