// Just enough of the DOM and chrome.* to run the page scripts under Node.
export class Node {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.children = [];
    this.listeners = {};
    this.attrs = {};
    this.dataset = {};
    this.found = new Map();
    this.style = { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' };
    this.classList = { add() {}, remove() {}, toggle() {} };
    this.textContent = '';
  }
  get tBodies() { return [this.querySelector('tbody')]; }
  append(...kids) { this.children.push(...kids); }
  appendChild(kid) { this.children.push(kid); return kid; }
  replaceChildren(...kids) { this.children = kids; this.textContent = ''; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener() {}
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  querySelector(sel) { if (!this.found.has(sel)) this.found.set(sel, new Node()); return this.found.get(sel); }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; }
  // All the text under a node, the way it would read on screen.
  get text() { return this.textContent + this.children.map((c) => (typeof c === 'string' ? c : c.text)).join(' '); }
  find(pred) {
    if (pred(this)) return this;
    for (const c of this.children) if (typeof c !== 'string') { const hit = c.find(pred); if (hit) return hit; }
    return null;
  }
}

export function fakeStorage(data = {}) {
  const listeners = [];
  return {
    data,
    listeners,
    local: {
      get: async (keys) => {
        if (keys && typeof keys === 'object' && !Array.isArray(keys)) return structuredClone({ ...keys, ...pick(data, Object.keys(keys)) });
        return structuredClone(pick(data, [].concat(keys)));
      },
      set: async (patch) => {
        Object.assign(data, structuredClone(patch));
        const changes = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, { newValue: v }]));
        for (const fn of listeners) fn(changes, 'local');
      },
    },
    onChanged: { addListener: (fn) => listeners.push(fn) },
  };
}
const pick = (data, keys) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]));

export function fakePage({ search = '' } = {}) {
  const byId = new Map();
  const $ = (id) => { if (!byId.has(id)) byId.set(id, Object.assign(new Node(), { id, parentElement: new Node() })); return byId.get(id); };
  const root = new Node('html');
  Object.assign(globalThis, {
    document: {
      documentElement: root, body: new Node('body'), scrollingElement: new Node(),
      getElementById: $, createElement: (t) => new Node(t), createElementNS: (_, t) => new Node(t),
      querySelector: (s) => root.querySelector(s), querySelectorAll: () => [], addEventListener() {},
    },
    location: { search, hash: '', replace() {} },
    history: { replaceState() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    requestAnimationFrame: () => 0,
    ResizeObserver: class { observe() {} },
    matchMedia: () => ({ matches: false }),
  });
  return $;
}

export const settle = () => new Promise((r) => setTimeout(r, 20));
