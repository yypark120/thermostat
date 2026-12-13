// The toolbar button on a web page: the popup drawn in a small frame at the top right of the page, so it
// sits below the bookmarks bar instead of hanging from the toolbar. Clicking the button again, pressing
// Escape or clicking the page closes it. Injected by background.js on each click.
(() => {
  if (window.__thermostatPanelClose) { window.__thermostatPanelClose(); return; }
  const f = document.createElement('iframe');
  f.src = chrome.runtime.getURL('popup.html');
  f.title = 'Thermostat';
  f.setAttribute('style', 'all:initial;position:fixed;top:10px;right:10px;width:340px;height:260px;border:0;border-radius:18px;z-index:2147483647;' +
    'box-shadow:0 0 0 1px rgba(0,0,0,.12),0 24px 60px -16px rgba(0,0,0,.45);color-scheme:normal;background:transparent;' +
    'opacity:0;transform:translateY(-6px);transition:opacity .18s ease,transform .18s ease');
  let shown = false;
  const close = () => {
    removeEventListener('message', onMsg); removeEventListener('keydown', onKey, true); removeEventListener('pointerdown', onDown, true);
    clearTimeout(watchdog); f.remove(); delete window.__thermostatPanelClose;
  };
  const onMsg = (e) => {
    if (e.source !== f.contentWindow || !e.data || !e.data.thermostat) return;
    if (e.data.thermostat === 'close') close();
    if (e.data.thermostat === 'size') {
      f.style.height = `${Math.min(e.data.h, innerHeight - 20)}px`;
      if (!shown) { shown = true; f.style.opacity = '1'; f.style.transform = 'none'; }
    }
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const onDown = (e) => { if (e.target !== f) close(); };
  // A page whose security policy blocks the frame never reports a size: fall back to Chrome's popup.
  const watchdog = setTimeout(() => { if (!shown) { close(); chrome.runtime.sendMessage({ type: 'open-popup' }).catch(() => {}); } }, 2000);
  addEventListener('message', onMsg); addEventListener('keydown', onKey, true); addEventListener('pointerdown', onDown, true);
  window.__thermostatPanelClose = close;
  document.documentElement.append(f);
})();
