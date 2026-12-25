// The floating mini thermostat on the Canvas dashboard: a small pill with today's heat index that
// opens a card with what's next. It stays off assignment, quiz and other pages so it never covers them. It floats above the page instead of being built into Canvas's layout, so it
// keeps working alongside Canvas dashboard mods. Everything lives in a closed shadow root, and the
// numbers come precomputed from the service worker (`mini` in storage).
(() => {
  if (window.top !== window || location.pathname !== '/') return;
  document.querySelectorAll('thermostat-mini').forEach((n) => n.remove()); // a previous copy, e.g. after the extension reloaded

  const url = (p) => chrome.runtime.getURL(p);
  for (const [family, file, weight] of [['Thermostat Red Hat', 'fonts/RedHatText.woff2', '200 900'], ['Thermostat Fraunces', 'fonts/Fraunces.woff2', '300 900']]) {
    try { const f = new FontFace(family, `url(${url(file)})`, { weight }); document.fonts.add(f); f.load().catch(() => {}); } catch {}
  }

  const host = document.createElement('thermostat-mini');
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>${CSS()}</style>
    <button class="pill" id="pill" aria-expanded="false" aria-controls="card" title="Thermostat · drag to move"></button>
    <section class="card" id="card" role="dialog" aria-label="Thermostat" hidden></section>
    <div class="slots" id="slots" aria-hidden="true" hidden>${['left-top', 'left-middle', 'left-bottom', 'right-top', 'right-middle', 'right-bottom'].map((k) => `<i data-slot="${k}"></i>`).join('')}</div>`;
  const $ = (id) => root.getElementById(id);
  const pill = $('pill');
  const card = $('card');
  const slots = $('slots');

  let mini = null;
  let settings = {};
  // Six places it can sit: top, middle or bottom of either side.
  let pos = { side: 'right', v: 'bottom' };
  const MARGIN = 20, GAP = 10, EDGE = 12;
  const vw = () => document.documentElement.clientWidth || innerWidth;
  const pillTop = (v, h) => (v === 'top' ? MARGIN : v === 'middle' ? Math.round((innerHeight - h) / 2) : innerHeight - h - MARGIN);
  const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
  let open = false;
  let alive = true;
  let syncing = false;

  const store = () => { try { return chrome.storage.local; } catch { alive = false; return null; } };
  const send = (msg) => { try { return chrome.runtime.sendMessage(msg); } catch { alive = false; host.remove(); return Promise.resolve(); } };

  // ---------- formatting ----------
  const LEVEL = (i) => (i <= 0 ? 0 : i < 25 ? 1 : i < 50 ? 2 : i < 75 ? 3 : 4);
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const time = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  function when(iso) {
    const d = new Date(iso);
    const t = new Date();
    const tm = new Date(t); tm.setDate(t.getDate() + 1);
    const day = dayKey(d) === dayKey(t) ? 'Today' : dayKey(d) === dayKey(tm) ? 'Tomorrow' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    return `${day}, ${time(d)}`;
  }
  const longDay = (key) => new Date(`${key}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  function checked(ms) {
    if (syncing) return 'Updating from Canvas…';
    if (!ms) return 'Not updated yet';
    const d = new Date(ms);
    const at = dayKey(d) === dayKey(new Date()) ? time(d) : d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const mins = Math.round((Date.now() - ms) / 60000);
    return `Updated ${at}${mins < 1 ? ' · just now' : mins < 60 ? ` · ${mins} min ago` : ''}`;
  }

  // Ask the service worker to check Canvas if the data is more than a few minutes old. Runs on
  // page load and whenever the card opens; the new numbers arrive through storage.
  async function sync(force = false) {
    if (syncing) return;
    syncing = true; render();
    try { await send({ type: force ? 'refresh' : 'mini-sync' }); } finally { syncing = false; render(); }
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  // A half-dial whose arc fills to the index.
  function dial(index, size) {
    const r = 15, c = Math.PI * r, f = Math.max(0, Math.min(100, index)) / 100;
    return `<svg class="dial" viewBox="0 0 36 22" width="${size}" height="${(size * 22) / 36}" aria-hidden="true">
      <path d="M3 19a15 15 0 0 1 30 0" class="track"/>
      <path d="M3 19a15 15 0 0 1 30 0" class="fill" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}"/>
    </svg>`;
  }

  // ---------- render ----------
  function render() {
    const show = alive && mini && settings.setupDone && settings.miniOnCanvas !== false;
    if (!show) { host.remove(); return; }
    if (!host.isConnected) document.documentElement.append(host);

    host.style.setProperty(pos.side === 'left' ? 'left' : 'right', `${MARGIN}px`);
    host.style.removeProperty(pos.side === 'left' ? 'right' : 'left');
    host.dataset.side = pos.side;
    host.dataset.v = pos.v;

    const lvl = LEVEL(mini.index);
    host.dataset.level = String(lvl);
    const flag = mini.conflicts > 0 || mini.status === 'needs-login' || mini.status === 'error' || mini.status === 'needs-permission';
    const empty = !mini.fetchedAt; // no successful refresh yet, so there is no temperature to show
    const temp = empty ? '–' : `${mini.index}°`;
    pill.innerHTML = `${dial(mini.index, 30)}<span class="num">${temp}</span><span class="word">${esc(mini.phrase || mini.word)}</span>${flag ? '<span class="flag" aria-hidden="true"></span>' : ''}`;
    host.style.top = `${pillTop(pos.v, pill.offsetHeight || 46)}px`;
    pill.setAttribute('aria-label', `${empty ? mini.phrase : `Heat index ${mini.index} degrees, ${mini.word}`}${mini.conflicts ? `, ${plural(mini.conflicts, 'date')} to check` : ''}. ${open ? 'Close' : 'Open'} Thermostat summary`);
    pill.setAttribute('aria-expanded', String(open));
    pill.title = `Thermostat · ${checked(mini.fetchedAt)} · drag to move`;
    card.hidden = !open;
    if (open) { card.innerHTML = cardHTML(); placeCard(); }
  }

  // Top: the card opens below the pill. Bottom: above it. Middle: beside it, toward the page.
  function placeCard() {
    const pr = pill.getBoundingClientRect();
    const st = card.style;
    st.left = st.right = st.top = st.bottom = '';
    if (pos.v === 'middle') {
      st.maxHeight = `${innerHeight - 2 * EDGE}px`;
      const h = card.offsetHeight;
      st.top = `${clamp(pr.top + pr.height / 2 - h / 2, EDGE, innerHeight - h - EDGE)}px`;
      st[pos.side] = `${pos.side === 'right' ? vw() - pr.left + GAP : pr.right + GAP}px`;
    } else {
      st[pos.side] = `${MARGIN}px`;
      if (pos.v === 'top') { st.top = `${pr.bottom + GAP}px`; st.maxHeight = `${innerHeight - pr.bottom - GAP - EDGE}px`; }
      else { st.bottom = `${innerHeight - pr.top + GAP}px`; st.maxHeight = `${pr.top - GAP - EDGE}px`; }
    }
  }

  function statusHTML() {
    if (mini.status === 'needs-login') return `<div class="note warn">Thermostat's last check couldn't sign in to Canvas. Refresh now that you're on Canvas.</div>`;
    if (mini.status === 'needs-permission') return `<div class="note warn">Thermostat doesn't have access to Canvas. <button class="lnk" data-act="setup">Open setup</button></div>`;
    if (mini.status === 'error') return `<div class="note warn">The last refresh failed${mini.error ? `: ${esc(mini.error)}` : ''}.</div>`;
    return '';
  }

  function cardHTML() {
    const bars = mini.spark.map((s, i) => `<i class="l${s.lvl}${i === 0 ? ' now' : ''}" style="height:${Math.max(8, Math.round(s.h * 100))}%" title="${esc(longDay(s.day))}: ${plural(s.count, 'item')}"></i>`).join('');
    const next = mini.next.length
      ? mini.next.map((n) => `<li><a ${n.url ? `href="${esc(n.url)}"` : ''} class="t">${esc(n.title)}</a><span class="m">${esc(n.course)} · ${esc(when(n.dueAt))}</span></li>`).join('')
      : `<li class="m">${mini.fetchedAt ? 'Nothing due.' : 'Nothing loaded yet.'}</li>`;
    const rows = [];
    if (mini.over.length) rows.push(`<div class="row hot"><span>Over your limit (${mini.limit}°)</span><b>${plural(mini.over.length, 'day')} · ${esc(longDay(mini.over[0]))}</b></div>`);
    if (mini.conflicts) rows.push(`<button class="row act" data-act="check"><span>Dates to check</span><b>${mini.conflicts} →</b></button>`);
    if (mini.unseen) rows.push(`<button class="row act" data-act="updates"><span>New updates</span><b>${mini.unseen} →</b></button>`);
    return `
      <header>
        <img src="${url('icons/icon48.png')}" alt="" width="22" height="22">
        <span class="ttl">Thermostat</span>
        <span class="sp"></span>
        <button class="ic" data-act="close" aria-label="Close" title="Close">${'<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'}</button>
      </header>
      <div class="hero">
        <div class="big"><span class="num">${mini.fetchedAt ? `${mini.index}°` : '–'}</span><span class="scale" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, mini.index))}%"></i></span></div>
        <div><div class="phrase">${esc(mini.phrase || mini.word)}</div><div class="k">${esc(mini.word)}${mini.fetchedAt ? ' · next 7 days' : ''}</div></div>
      </div>
      ${mini.spark.length ? `<div class="spark" aria-hidden="true">${bars}</div><div class="k sparkk"><span>Today</span><span>2 weeks</span></div>` : ''}
      ${statusHTML()}
      <div class="lbl">Next up</div>
      <ul class="next">${next}</ul>
      ${rows.length ? `<div class="rows">${rows.join('')}</div>` : ''}
      <footer>
        <button class="btn pri" data-act="open">Open Thermostat</button>
        <button class="btn ic2${syncing ? ' busy' : ''}" data-act="refresh" aria-label="Refresh" title="Refresh"${syncing ? ' disabled' : ''}><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4.5h-4.5"/></svg></button>
      </footer>
      <div class="foot k"><span id="checked">${esc(checked(mini.fetchedAt))}</span><button class="lnk" data-act="hide">Hide on Canvas</button></div>`;
  }

  // ---------- actions ----------
  card.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'close') { open = false; render(); pill.focus(); }
    else if (act === 'open' || act === 'check') send({ type: 'open', hash: '#overview' });
    else if (act === 'updates') send({ type: 'open', hash: '#updates' });
    else if (act === 'setup') send({ type: 'open-setup' });
    else if (act === 'refresh') sync(true); else if (act === 'hide') {
      const st = store(); if (!st) return;
      const { settings: s = {} } = await st.get('settings');
      await st.set({ settings: { ...s, miniOnCanvas: false } });
    }
  });

  // Click toggles. Dragging shows the six spots it can sit in and drops it into the nearest one.
  let drag = null;
  const slotKey = (p) => `${p.side}-${p.v}`;
  function layoutSlots() {
    const pr = pill.getBoundingClientRect();
    for (const el of slots.children) {
      const [side, v] = el.dataset.slot.split('-');
      el.style.width = `${pr.width}px`;
      el.style.height = `${pr.height}px`;
      el.style.top = `${pillTop(v, pr.height)}px`;
      el.style.left = side === 'left' ? `${MARGIN}px` : `${vw() - MARGIN - pr.width}px`;
    }
  }
  function nearest() {
    const pr = pill.getBoundingClientRect();
    const cx = pr.left + pr.width / 2, cy = pr.top + pr.height / 2;
    let best = null, bestD = Infinity;
    for (const el of slots.children) {
      const r = el.getBoundingClientRect();
      const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
      if (d < bestD) { bestD = d; best = el; }
    }
    return best;
  }
  pill.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const r = pill.getBoundingClientRect();
    drag = { x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    addEventListener('pointermove', onMove, true);
    addEventListener('pointerup', onUp, true);
    addEventListener('pointercancel', onUp, true);
  });
  function onMove(e) {
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    e.preventDefault();
    if (!drag.moved) {
      drag.moved = true; open = false; render();
      host.classList.add('dragging');
      layoutSlots();
      slots.hidden = false;
    }
    const pr = pill.getBoundingClientRect();
    host.style.left = `${clamp(e.clientX - drag.dx, 4, vw() - pr.width - 4)}px`;
    host.style.right = 'auto';
    host.style.top = `${clamp(e.clientY - drag.dy, 4, innerHeight - pr.height - 4)}px`;
    const n = nearest();
    for (const el of slots.children) el.classList.toggle('on', el === n);
  }
  function onUp(e) {
    removeEventListener('pointermove', onMove, true);
    removeEventListener('pointerup', onUp, true);
    removeEventListener('pointercancel', onUp, true);
    const moved = drag.moved;
    drag = null;
    host.classList.remove('dragging');
    if (!moved) { if (e.type === 'pointerup') { open = !open; render(); if (open) sync(); } return; }
    const n = nearest();
    slots.hidden = true;
    const [side, v] = n.dataset.slot.split('-');
    pos = { side, v };
    render();
    store()?.set({ miniPos: pos });
  }
  pill.addEventListener('click', (e) => { if (e.detail === 0) { open = !open; render(); if (open) sync(); } }); // keyboard Enter/Space
  pill.addEventListener('keydown', (e) => {
    const V = ['top', 'middle', 'bottom'];
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); pos = { ...pos, side: e.key === 'ArrowLeft' ? 'left' : 'right' }; }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); pos = { ...pos, v: V[clamp(V.indexOf(pos.v) + (e.key === 'ArrowUp' ? -1 : 1), 0, 2)] }; }
    else return;
    render(); store()?.set({ miniPos: pos });
  });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { open = false; render(); pill.focus(); } });
  document.addEventListener('pointerdown', (e) => { if (open && !e.composedPath().includes(host)) { open = false; render(); } }, true);
  addEventListener('resize', () => { if (!drag) render(); });
  setInterval(() => { const c = open && root.getElementById('checked'); if (c && mini) c.textContent = checked(mini.fetchedAt); }, 60000);

  // ---------- data ----------
  function applyLook(p) {
    host.dataset.theme = p.theme === 'auto' ? '' : p.theme;
    host.dataset.palette = p.palette === 'standard' ? '' : p.palette;
    host.dataset.contrast = p.contrast === 'high' ? 'high' : '';
    host.dataset.motion = p.motion === 'reduce' ? 'reduce' : '';
  }
  const LOOK = { theme: 'auto', palette: 'standard', contrast: 'normal', motion: 'system' };
  store()?.get({ mini: null, settings: {}, miniPos: null, ...LOOK }).then((s) => {
    mini = s.mini; settings = s.settings || {}; if (s.miniPos?.v) pos = s.miniPos; else if (s.miniPos?.side) pos = { side: s.miniPos.side, v: 'bottom' }; // older saves stored a pixel offset
    applyLook(s);
    render();
    if (settings.setupDone && settings.miniOnCanvas !== false) sync();
  });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.mini) mini = ch.mini.newValue;
    if (ch.settings) settings = ch.settings.newValue || {};
    if (Object.keys(LOOK).some((k) => k in ch)) store()?.get(LOOK).then(applyLook);
    if (ch.mini || ch.settings) render();
  });

  function CSS() {
    return `
:host { all: initial; position: fixed; z-index: 2147483000; color-scheme: light dark; font: 500 15px/1.35 'Thermostat Red Hat', system-ui, -apple-system, 'Segoe UI', sans-serif; -webkit-font-smoothing: antialiased;
  --ink: light-dark(#16130f, #f3f0ea); --panel: light-dark(#fbfaf6, #1f1e1c); --panel2: light-dark(#f1ece2, #2a2826);
  --text: light-dark(rgba(22,19,15,.9), rgba(243,240,234,.95)); --text2: light-dark(rgba(22,19,15,.7), rgba(243,240,234,.8));
  --line: light-dark(rgba(22,19,15,.14), rgba(255,255,255,.13)); --line2: light-dark(rgba(22,19,15,.08), rgba(255,255,255,.07));
  --h0: light-dark(rgba(22,19,15,.08), rgba(255,255,255,.08)); --h1: light-dark(#fdeaa9, #4a2c14); --h2: light-dark(#ffc43d, #9a5512); --h3: light-dark(#f7811f, #ea7f1c); --h4: light-dark(#f0391a, #ff5b3a); --hot-ink: light-dark(#c92a10, #ff7b5e);
  --brand: #ffb005; --focus: light-dark(#0358f7, #8db6ff);
  --shadow: 0 1px 0 light-dark(rgba(255,255,255,.7), rgba(255,255,255,.05)) inset, 0 12px 32px -10px rgba(22,19,15,.38), 0 2px 6px -2px rgba(22,19,15,.2);
  --ease: cubic-bezier(.2,.8,.2,1); }
:host([data-theme="light"]) { color-scheme: light; } :host([data-theme="dark"]) { color-scheme: dark; }
:host([data-palette="blue"]) { --h1: light-dark(#d4e6f7, #27405c); --h2: light-dark(#93c1ea, #3f6c9c); --h3: light-dark(#3f8fd6, #6aa6e6); --h4: light-dark(#14498f, #b4d6f8); --hot-ink: light-dark(#14498f, #b4d6f8); --brand: light-dark(#14498f, #8db6ff); }
:host([data-palette="protan"]) { --h1: light-dark(#f3e6a0, #263a5e); --h2: light-dark(#b3ad86, #5f6b80); --h3: light-dark(#5b6e8f, #aaa584); --h4: light-dark(#1f3d73, #f4df6c); --hot-ink: light-dark(#1f3d73, #f4df6c); --brand: light-dark(#1f3d73, #f4df6c); }
:host([data-palette="tritan"]) { --h1: light-dark(#fbd9dc, #4a1a26); --h2: light-dark(#f29aa0, #8e2e45); --h3: light-dark(#d9475a, #e0577a); --h4: light-dark(#8c1238, #ffb8c6); --hot-ink: light-dark(#8c1238, #ff9fb2); --brand: light-dark(#b8264a, #ff8fa6); }
:host([data-palette="gray"]) { --h1: light-dark(#e4e0d8, #3b372f); --h2: light-dark(#bab5ab, #6b675d); --h3: light-dark(#7e7a70, #a8a397); --h4: light-dark(#2d2a25, #f1ebdd); --hot-ink: light-dark(#2d2a25, #f1ebdd); --brand: light-dark(#2d2a25, #f1ebdd); }
:host([data-contrast="high"]) { --text: var(--ink); --text2: var(--ink); --line: light-dark(rgba(22,19,15,.6), rgba(255,240,215,.6)); }
:host([data-level="0"]) { --heat: var(--h0); } :host([data-level="1"]) { --heat: var(--h1); } :host([data-level="2"]) { --heat: var(--h2); } :host([data-level="3"]) { --heat: var(--h3); } :host([data-level="4"]) { --heat: var(--h4); }
* { box-sizing: border-box; }
button { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

.pill { position: relative; z-index: 2; display: inline-flex; align-items: center; gap: 8px; height: 46px; padding: 0 16px 0 10px; border: 1px solid var(--line); border-radius: 23px; background: var(--panel); color: var(--text); box-shadow: var(--shadow); cursor: pointer; touch-action: none; user-select: none; transition: transform .18s var(--ease), box-shadow .18s var(--ease); }
.pill:hover { transform: translateY(-1px); }
:host(.dragging) .pill { cursor: grabbing; transform: scale(1.04); transition: none; }
.pill .num { font: 600 22px/1 'Thermostat Fraunces', Georgia, serif; letter-spacing: -.03em; font-variant-numeric: lining-nums tabular-nums; color: var(--ink); }
.pill .word { font-weight: 650; font-size: 15px; color: var(--text2); white-space: nowrap; }
.flag { position: absolute; top: 2px; right: 4px; width: 10px; height: 10px; border-radius: 50%; background: var(--brand); box-shadow: 0 0 0 2px var(--panel); }
.dial { display: block; overflow: visible; } .dial path { fill: none; stroke-width: 5; stroke-linecap: round; } .dial .track { stroke: var(--h0); } .dial .fill { stroke: var(--heat); transition: stroke-dasharray .5s var(--ease); }
:host([data-level="0"]) .dial .fill { stroke: transparent; }

.card { position: fixed; width: 316px; max-width: calc(100vw - 40px); overflow: auto; padding: 14px 16px 12px; border: 1px solid var(--line); border-radius: 22px; background: var(--panel); color: var(--text); box-shadow: var(--shadow); animation: pop .2s var(--ease);}
.slots { position: fixed; inset: 0; pointer-events: none; } .slots[hidden] { display: none; }
.slots i { position: fixed; border-radius: 23px; border: 2px dashed light-dark(rgba(22,19,15,.35), rgba(255,255,255,.4)); background: light-dark(rgba(255,255,255,.55), rgba(0,0,0,.3)); backdrop-filter: blur(2px); transition: border-color .12s, background .12s, transform .12s var(--ease); }
.slots i.on { border-style: solid; border-color: var(--brand); background: color-mix(in srgb, var(--brand) 22%, transparent); transform: scale(1.04); }
.card[hidden] { display: none; }
@keyframes pop { from { opacity: 0; transform: scale(.97); } }
:host([data-motion="reduce"]) .card, :host([data-motion="reduce"]) .pill, :host([data-motion="reduce"]) .dial .fill { animation: none; transition: none; }
@media (prefers-reduced-motion: reduce) { .card, .pill, .dial .fill { animation: none; transition: none; } }

header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; } header img { border-radius: 6px; } .ttl { font-weight: 650; font-size: 15px; color: var(--text2); } .sp { flex: 1; }
.ic { width: 30px; height: 30px; display: grid; place-items: center; border: 0; border-radius: 50%; background: none; cursor: pointer; color: var(--text2); } .ic:hover { background: var(--h0); color: var(--text); }
.ic svg, .ic2 svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.hero { display: flex; align-items: center; gap: 14px; }
.big { flex: none; display: flex; flex-direction: column; align-items: stretch; gap: 6px; min-width: 64px; }
.big .num { font: 600 40px/.9 'Thermostat Fraunces', Georgia, serif; letter-spacing: -.045em; color: var(--ink); font-variant-numeric: lining-nums; }
.big .scale { height: 5px; border-radius: 3px; background: var(--h0); overflow: hidden; } .big .scale i { display: block; height: 100%; border-radius: 3px; background: var(--heat); }
.hero .phrase { font-size: 19px; line-height: 1.2; text-wrap: balance; font-weight: 700; letter-spacing: -.015em; color: var(--ink); }
.k { font-size: 14px; color: var(--text2); }
.spark { display: flex; align-items: flex-end; gap: 3px; height: 34px; margin-top: 14px; }
.spark i { flex: 1; min-width: 0; border-radius: 3px; background: var(--h0); }
.spark i.l1 { background: var(--h1); } .spark i.l2 { background: var(--h2); } .spark i.l3 { background: var(--h3); } .spark i.l4 { background: var(--h4); }
.spark i.now { box-shadow: 0 0 0 1.5px var(--panel), 0 0 0 3px var(--text2); }
.sparkk { display: flex; justify-content: space-between; margin-top: 5px; font-size: 13px; }
.lbl { margin: 14px 0 4px; font-size: 14px; font-weight: 650; color: var(--text2); }
.next { list-style: none; margin: 0; padding: 0; }
.next li { padding: 7px 0; border-top: 1px solid var(--line2); display: flex; flex-direction: column; gap: 2px; } .next li:first-child { border-top: 0; padding-top: 2px; }
.next .t { font-weight: 600; font-size: 15.5px; color: var(--text); text-decoration: none; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; } .next a.t[href]:hover { text-decoration: underline; }
.next .m { font-size: 14px; color: var(--text2); }
.rows { margin-top: 8px; display: flex; flex-direction: column; gap: 4px; }
.row { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 8px 10px; border: 0; border-radius: 12px; background: var(--panel2); font-size: 14.5px; text-align: left; width: 100%; } .row b { font-weight: 650; color: var(--text); white-space: nowrap; }
.row.hot b { color: var(--hot-ink); } .row.act { cursor: pointer; } .row.act:hover { background: var(--h0); }
.note { margin-top: 12px; padding: 9px 11px; border-radius: 12px; font-size: 14.5px; } .note.warn { background: light-dark(#fff1d6, #3a2a10); color: light-dark(#6b4100, #ffd68a); }
footer { display: flex; gap: 8px; margin-top: 14px; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 38px; padding: 0 16px; border: 1px solid var(--line); border-radius: 19px; background: var(--panel); font-weight: 650; font-size: 15px; cursor: pointer; }
.btn.pri { flex: 1; background: var(--ink); color: var(--panel); border-color: transparent; } .btn.pri:hover { opacity: .9; }
.btn.ic2 { width: 38px; padding: 0; } .btn.ic2:hover { background: var(--panel2); } .btn.busy svg { animation: spin .9s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }
.foot { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; font-size: 13.5px; }
.lnk { border: 0; background: none; padding: 0; cursor: pointer; color: var(--text2); text-decoration: underline; text-underline-offset: 2px; text-decoration-color: var(--line); font-size: inherit; } .lnk:hover { color: var(--text); }
`;
  }
})();
