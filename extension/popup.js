import { UPDATE_HELP_URL } from './updates.js';

// The toolbar popup: a quick look at the temperature and the next two weeks, and the way into the
// dashboard. Everything else lives there. Numbers come from the same `mini`
// summary the Canvas floater uses, so the two always agree.

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) e.append(k);
  return e;
}
// Open the dashboard from here and close only once the tab is up. Messaging the background and closing
// at once lost the first click whenever the service worker was asleep.
const open = async (hash = '') => {
  const base = chrome.runtime.getURL('dashboard.html');
  try {
    const [existing] = await chrome.tabs.query({ url: `${base}*` });
    if (existing) {
      await chrome.tabs.update(existing.id, { active: true, url: `${base}${hash}` });
      await chrome.windows.update(existing.windowId, { focused: true });
    } else await chrome.tabs.create({ url: `${base}${hash}` });
  } catch { await chrome.tabs.create({ url: `${base}${hash}` }); }
  closeSelf();
};
// On a web page the popup runs inside a frame drawn by panel.js; there it asks the page to close it and
// reports its height so the frame fits.
const framed = window.top !== window;
const closeSelf = () => (framed ? parent.postMessage({ thermostat: 'close' }, '*') : window.close());
if (framed) {
  document.documentElement.classList.add('framed');
  new ResizeObserver(() => parent.postMessage({ thermostat: 'size', h: document.documentElement.scrollHeight }, '*')).observe(document.body);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSelf(); });
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const longDay = (key) => new Date(`${key}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

async function main() {
  const body = document.getElementById('body');
  const { settings = {}, mini, update } = await chrome.storage.local.get(['settings', 'mini', 'update']);
  if (!settings.setupDone) {
    body.append(
      el('div', { className: 'panel pad' }, el('h2', { textContent: 'Finish setup' }), el('p', { className: 'hint', textContent: 'Connect Canvas and choose your courses to see what is due and when the work piles up.' })),
      el('button', { className: 'btn pri wide', textContent: 'Set up Thermostat', onclick: () => { chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') }); closeSelf(); } }));
    return;
  }

  // Temperature and graph.
  const m = mini || { index: 0, word: 'No data', phrase: 'Nothing loaded yet.', spark: [], over: [] };
  const empty = !m.fetchedAt; // no successful refresh yet, so there is no temperature to show
  const spark = el('div', { className: 'spark', ariaHidden: 'true' });
  m.spark.forEach((s, i) => { const b = el('i', { className: `l${s.lvl}${i === 0 ? ' now' : ''}` }); b.style.height = `${Math.max(8, Math.round(s.h * 100))}%`; b.style.setProperty('--c', String(i)); spark.append(b); });
  const flag = !m.over.length ? '' : m.over.length === 1 ? `Over ${m.limit}° on ${longDay(m.over[0])}` : `Over ${m.limit}° on ${plural(m.over.length, 'day')}, first ${longDay(m.over[0])}`;
  body.append(el('div', { className: 'panel temp' },
    el('div', { className: 'row' },
      el('span', { className: 'num', textContent: empty ? '–' : `${m.index}°` }),
      el('span', { className: 'what' }, el('b', { textContent: m.phrase || m.word }), el('small', { textContent: empty ? m.word : `${m.word} · next 7 days` }))),
    empty ? '' : spark,
    empty ? '' : el('div', { className: 'sparkcap k' }, el('span', { textContent: 'Today' }), el('span', { textContent: '2 weeks' })),
    flag ? el('div', { className: 'flag', textContent: flag }) : null));

  // Filter out the missing update note: DOM append() would print a null as the text "null".
  body.append(...[
    el('button', { className: 'go', onclick: () => open('#overview') }, el('span', { textContent: 'Open Thermostat' }), el('kbd', { textContent: '⌥⇧T' })),
    update?.status === 'available' ? el('div', { className: 'upd' }, el('a', { href: UPDATE_HELP_URL, target: '_blank', textContent: `Thermostat ${update.latest} is available · How to update` })) : null,
    el('div', { className: 'pf' },
      el('button', { textContent: 'Updates', onclick: () => open('#updates') }), '·',
      el('button', { textContent: 'Settings', onclick: () => open('#settings') }), '·',
      el('button', { textContent: 'Courses & syllabi', onclick: () => { chrome.tabs.create({ url: chrome.runtime.getURL('setup.html?step=courses') }); closeSelf(); } }))].filter(Boolean));
}

main();
