// Keeps Canvas requests polite: a few at a time, shared by everything on the page, and retried with
// a growing pause when Canvas says to slow down. Canvas reserves 50 units of a 600-unit bucket for
// each request in flight, so 6 at once use half of it and leave room for the student's own tabs.
export const MAX_REQUESTS = 6;
const RETRY_MS = [1000, 2000, 4000, 8000, 8000, 8000, 8000, 8000, 8000, 8000]; // about a minute in all

// Runs at most n tasks at a time, in the order they were asked for.
export function limiter(n) {
  let free = n;
  const waiting = [];
  return async (task) => {
    if (free) free--;
    else await new Promise((go) => waiting.push(go));
    try {
      return await task();
    } finally {
      if (waiting.length) waiting.shift()();
      else free++;
    }
  };
}

const slot = limiter(MAX_REQUESTS);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Wraps fetch. The body is read before the slot is given up, so a slow download still counts.
export function politeFetch(fetchFn, { sleep = pause } = {}) {
  return (url, init) =>
    slot(async () => {
      for (let attempt = 0; ; attempt++) {
        const res = await fetchFn(url, init);
        const api = new URL(url).pathname.startsWith('/api/');
        const body = res.ok ? await (api ? res.text() : res.arrayBuffer()) : res.status === 403 ? await res.text() : '';
        // A 403 without this message is a real "not allowed", which waiting will not change.
        if (res.status !== 429 && !(res.status === 403 && /rate limit exceeded/i.test(body))) {
          const { ok, status, redirected, url: finalUrl, headers } = res;
          return { ok, status, redirected, url: finalUrl, headers, text: async () => body, arrayBuffer: async () => body };
        }
        if (attempt === RETRY_MS.length) throw new Error('Canvas is rate limiting requests. Try again in a minute.');
        await sleep(RETRY_MS[attempt]);
      }
    });
}
