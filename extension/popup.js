import { DEFAULT_KINDS, dailyLoad, weeklyLoad, crunchWeeks, dayKey, addDays, weekKeyOf, levelFn } from './score.js';
import { dailySeries, heatIndex, heatWord } from './heat.js';
import { mergeSyllabus } from './syllabus.js';
import { computeConflicts } from './conflicts.js';
import { bindThemeControl } from './theme.js';

const $ = (id) => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) e.append(k);
  return e;
}
const fmtShort = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const fmtLong = (d) => d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const open = (hash = '') => { chrome.runtime.sendMessage({ type: 'open', hash }); window.close(); };

function go(label, hash, kbd) {
  return el('button', { className: 'go', onclick: () => open(hash) }, el('span', { textContent: label }), kbd ? el('kbd', { textContent: kbd }) : null);
}

async function main() {
  bindThemeControl();
  const body = $('body');
  const s = await chrome.storage.local.get(['snapshot', 'settings', 'syllabus', 'overrides', 'dismissed', 'unseen']);
  if (!s.settings?.setupDone) {
    body.append(
      el('div', { className: 'panel pad' }, el('h2', { textContent: 'Finish setup' }), el('p', { className: 'hint', textContent: 'Connect Canvas and choose your courses to see what is due and when the work piles up.' })),
      el('button', { className: 'go', onclick: () => { chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') }); window.close(); } }, el('span', { textContent: 'Set up Thermostat' })));
    return;
  }

  const snapshot = s.snapshot;
  const items = snapshot ? mergeSyllabus(snapshot.items, s.syllabus || {}, snapshot.courses, s.overrides || {}, { readings: s.settings?.readings !== false }) : [];
  const conflicts = snapshot ? computeConflicts({ items: snapshot.items, syllabus: s.syllabus || {}, courses: snapshot.courses, overrides: s.overrides || {}, dismissed: s.dismissed || [] }).filter((c) => !c.resolved) : [];

  const today = dayKey(new Date());
  const horizon = addDays(today, 6);
  const next7 = items.filter((i) => !i.submitted && dayKey(i.dueAt) >= today && dayKey(i.dueAt) <= horizon).sort((a, b) => (a.dueAt < b.dueAt ? -1 : 1));

  const list = el('div', { className: 'panel list' });
  if (!next7.length) list.append(el('div', { className: 'empty', textContent: 'Nothing due in the next 7 days.' }));
  for (const i of next7.slice(0, 4)) {
    const dueDay = dayKey(i.dueAt);
    list.append(el('div', { className: 'item' },
      el('div', { className: 't', textContent: i.title }),
      el('div', { className: 'm', textContent: `${i.course} · ${dueDay === today ? 'Today' : fmtLong(new Date(i.dueAt))}, ${fmtTime(i.dueAt)}` })));
  }
  if (next7.length > 4) list.append(el('div', { className: 'kv' }, el('span', { textContent: `And ${next7.length - 4} more this week` }), el('button', { className: 'lnk', textContent: 'See all', onclick: () => open('#overview') })));
  const daily = dailyLoad(items, DEFAULT_KINDS);
  const keys = [...daily.keys()].sort();
  const series = keys.length ? dailySeries(daily, keys[0] < today ? keys[0] : today, keys[keys.length - 1]) : [];
  const { index } = heatIndex(series, today);
  document.documentElement.style.setProperty('--heat', String(index / 100));
  const level = levelFn(series.map((x) => x.load));
  const next14 = series.filter((x) => x.day >= today && x.day <= addDays(today, 13));
  const peak = Math.max(1, ...next14.map((x) => x.load));
  const spark = el('div', { className: 'spark' });
  next14.forEach((x, i) => { const b = el('i', { className: `l${level(x.load)}${i === 0 ? ' now' : ''}` }); b.style.height = `${Math.max(10, (x.load / peak) * 100)}%`; b.style.setProperty('--c', String(i)); spark.append(b); });
  body.append(el('div', { className: 'panel mini' },
    el('div', {}, el('div', { className: 'num', textContent: `${index}°` }), el('div', { className: 'k', textContent: `Heat index · ${heatWord(index)}` })),
    el('div', { style: 'flex: 1; min-width: 0' }, spark, el('div', { className: 'k', style: 'margin-top: 4px', textContent: 'Next 14 days' }))));
  body.append(el('h2', { className: 't2', textContent: 'Next 7 days' }), list);

  const weeks = crunchWeeks(weeklyLoad(dailyLoad(items, DEFAULT_KINDS)).filter((w) => w.week >= weekKeyOf(today)), 1);
  const stats = el('div', { className: 'panel list' },
    el('div', { className: 'kv' }, el('span', { textContent: 'Hottest week ahead' }), el('span', { textContent: weeks[0] ? `Week of ${fmtShort(new Date(`${weeks[0].week}T12:00:00`))}` : 'None' })),
    el('div', { className: 'kv' }, el('span', { textContent: 'Date conflicts' }), el('span', { className: conflicts.length ? 'warn-text' : '', textContent: conflicts.length ? `${conflicts.length} to check` : 'None' })),
    el('div', { className: 'kv' }, el('span', { textContent: 'Unseen updates' }), el('span', { textContent: String(s.unseen || 0) })),
    snapshot ? el('div', { className: 'kv' }, el('span', { textContent: 'Last checked' }), el('span', { textContent: new Date(snapshot.fetchedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) })) : null);
  body.append(stats, go('Open Thermostat', '#overview', '⌥⇧T'));

  body.append(el('div', { className: 'pf' },
    el('button', { textContent: 'Updates', onclick: () => open('#updates') }), '·',
    el('button', { textContent: 'Settings', onclick: () => open('#settings') }), '·',
    el('button', { textContent: 'Courses & syllabi', onclick: () => { chrome.tabs.create({ url: chrome.runtime.getURL('setup.html?step=courses') }); window.close(); } })));
}

main();
