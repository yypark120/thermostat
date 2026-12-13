// Applies the saved look (theme, heat palette, contrast, item counts, motion) before first paint.
// Loaded as a classic script in each page's <head>.
chrome.storage.local.get({ theme: 'auto', palette: 'standard', contrast: 'normal', counts: false, motion: 'system' }).then((p) => {
  const r = document.documentElement;
  const set = (name, value) => (value ? (r.dataset[name] = value) : r.removeAttribute('data-' + name));
  set('theme', p.theme === 'auto' ? '' : p.theme);
  set('palette', p.palette === 'standard' ? '' : p.palette);
  set('contrast', p.contrast === 'high' ? 'high' : '');
  set('counts', p.counts ? 'on' : '');
  set('motion', p.motion === 'reduce' ? 'reduce' : '');
});
