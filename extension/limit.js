// Keeps Canvas requests polite. Canvas gives each user a 600-unit bucket that drains at 10 units a
// second, reserves 50 units for every request in flight, and reports what is left in
// X-Rate-Limit-Remaining. Requests start one at a time, widen to 6 while there is plenty left, and
// go back to one at a time when it runs low or Canvas refuses one.
export const MAX_REQUESTS = 6;
const UP_FRONT = 50;
const SOLO_MS = 60000; // after a refusal, how long to stay at one at a time
const IDLE_MS = 10000; // after a quiet spell, what we last heard is out of date
const RETRY_MS = [1000, 2000, 4000, 8000, 8000, 8000, 8000, 8000, 8000, 8000]; // about a minute in all

// Runs at most `n` tasks at a time, in the order they were asked for. `resize` changes n.
export function limiter(n) {
  let active = 0;
  const waiting = [];
  const fill = () => {
    while (active < n && waiting.length) {
      active++;
      waiting.shift()();
    }
  };
  const run = async (task) => {
    await new Promise((go) => { waiting.push(go); fill(); });
    try {
      return await task();
    } finally {
      active--;
      fill();
    }
  };
  run.resize = (m) => { n = m; fill(); };
  run.active = () => active;
  return run;
}

// How many requests may be in flight, given what Canvas said is left while `others` more of ours
// were still reserved. Kept low enough that our own reservations use about half of it at most.
export function width(left, others) {
  if (!Number.isFinite(left)) return MAX_REQUESTS; // Canvas is not throttling this session
  return Math.max(1, Math.min(MAX_REQUESTS, Math.floor((left + UP_FRONT * others) / 90)));
}

// One per page or service worker, shared by everything in it.
export function createGate() {
  return { slot: limiter(1), soloUntil: 0, heard: -Infinity };
}
const shared = createGate();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Wraps fetch. The body is read before the slot is given up, so a slow download still counts.
export function politeFetch(fetchFn, { sleep = pause, gate = shared, now = () => performance.now() } = {}) {
  return (url, init) => {
    if (!gate.slot.active() && now() - gate.heard > IDLE_MS) gate.slot.resize(1);
    return gate.slot(async () => {
      for (let attempt = 0; ; attempt++) {
        const res = await fetchFn(url, init);
        const api = new URL(url).pathname.startsWith('/api/');
        const body = res.ok ? await (api ? res.text() : res.arrayBuffer()) : res.status === 403 ? await res.text() : '';
        // A 403 without this message is a real "not allowed", which waiting will not change.
        const refused = res.status === 429 || (res.status === 403 && /rate limit exceeded/i.test(body));
        gate.heard = now();
        if (refused) gate.soloUntil = gate.heard + SOLO_MS;
        // File downloads are not API calls and say nothing about the bucket.
        if (refused || gate.heard < gate.soloUntil) gate.slot.resize(1);
        else if (api) gate.slot.resize(width(parseFloat(res.headers.get('x-rate-limit-remaining')), gate.slot.active() - 1));
        if (!refused) {
          const { ok, status, redirected, url: finalUrl, headers } = res;
          return { ok, status, redirected, url: finalUrl, headers, text: async () => body, arrayBuffer: async () => body };
        }
        if (attempt === RETRY_MS.length) throw new Error('Canvas is rate limiting requests. Try again in a minute.');
        await sleep(RETRY_MS[attempt]);
      }
    });
  };
}
