// Shared look settings. theme-init.js applies them before first paint; this module applies
// changes made while a page is open and wires the Auto / Light / Dark control (#theme).
export const PREF_DEFAULTS = { theme: 'auto', palette: 'standard', contrast: 'normal', counts: false, motion: 'system' };

export function applyPrefs(p) {
  const r = document.documentElement;
  const set = (name, value) => (value ? (r.dataset[name] = value) : r.removeAttribute('data-' + name));
  set('theme', p.theme === 'auto' ? '' : p.theme);
  set('palette', p.palette === 'standard' ? '' : p.palette);
  set('contrast', p.contrast === 'high' ? 'high' : '');
  set('counts', p.counts ? 'on' : '');
  set('motion', p.motion === 'reduce' ? 'reduce' : '');
}

export async function savePref(key, value) {
  await chrome.storage.local.set({ [key]: value });
  applyPrefs(await chrome.storage.local.get(PREF_DEFAULTS));
}

export const motionReduced = () => document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;

export function bindThemeControl() {
  const group = document.getElementById('theme');
  if (!group) return;
  const mark = (t) => group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === t)));
  chrome.storage.local.get({ theme: 'auto' }).then(({ theme }) => mark(theme));
  group.addEventListener('click', async (e) => {
    const t = e.target.closest('button')?.dataset.t;
    if (!t) return;
    await savePref('theme', t);
    mark(t);
  });
}
