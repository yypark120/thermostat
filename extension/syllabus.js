// Finds a course's syllabus material in Canvas, turns it into dated candidates, and merges the
// accepted ones into the item list. Parsers for binary files are injected so this runs in Node.
import { BASE, AuthError, getAll } from './canvas.js';
import { htmlToText } from './text.js';
import { limiter, politeFetch } from './limit.js';
import { extractCandidates, extractChanges, matchesCanvas, findConflict, PARSER_VERSION } from './dates.js';
import { applyOverrides } from './conflicts.js';
import { extractReadings, extractWorkload, pickWorkload } from './workload.js';
import { extractBreakdown, applyBreakdown, fit } from './grading.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PAGES = 12;
const STALE = /(?:^|[^a-z])(old|outdated|obsolete|archived?|previous|superseded|backup)(?:[^a-z]|$)/i;
// Files downloaded and parsed at once, across courses, so large PDFs do not pile up in memory.
const fileSlot = limiter(3);

// A dropped connection, a server error or rate limiting may work next time; "not found" will not.
const isTransient = (e) => !e.status || e.status >= 500 || e.status === 408;

// null when Canvas has nothing to give. `missed` is called if that may only be temporary.
async function tryAll(fetchFn, url, missed) {
  try {
    return await getAll(fetchFn, url);
  } catch (e) {
    if (e instanceof AuthError) throw e;
    if (isTransient(e)) missed?.();
    return null;
  }
}
const tryJson = async (fetchFn, url, missed) => (await tryAll(fetchFn, url, missed))?.[0] ?? null;

const uniq = (arr) => [...new Set(arr)];

function fileKindOf(meta) {
  const name = (meta.display_name || meta.filename || '').toLowerCase();
  const type = meta['content-type'] || '';
  if (type.includes('pdf') || name.endsWith('.pdf')) return 'pdf';
  if (type.includes('wordprocessingml') || name.endsWith('.docx')) return 'docx';
  if (/\.(doc|pptx?|xlsx?|pages|odt)$/.test(name) && /syllabus|schedule|due|calendar/.test(name)) return 'unsupported';
  return null;
}

// Every place a syllabus or due-date list might live. HTML sources carry their text; file
// sources carry only an id and are downloaded later.
export async function discoverSources(fetchFn, course, { base = BASE, missed } = {}) {
  const id = course.id;
  const sources = [];
  const bodies = [];
  const addHtml = (key, label, body, version) => {
    const text = htmlToText(body);
    if (text.length < 40) return;
    sources.push({ key, kind: 'html', label, version: String(version), text, stale: STALE.test(label) });
    bodies.push(body);
  };

  const api = `${base}/api/v1/courses/${id}`;
  const [info, front] = await Promise.all([tryJson(fetchFn, `${api}?include[]=syllabus_body`, missed), tryJson(fetchFn, `${api}/front_page`, missed)]);
  if (info?.syllabus_body) addHtml(`${id}:syllabus`, 'Syllabus tab', info.syllabus_body, info.syllabus_body.length);
  if (front?.body) addHtml(`${id}:front`, 'Course home page', front.body, front.updated_at || front.body.length);

  const slugs = uniq(bodies.flatMap((b) => [...b.matchAll(new RegExp(`/courses/${id}/pages/([\\w%.-]+)`, 'g'))].map((m) => m[1]))).filter((s) => s !== 'front-page').slice(0, MAX_PAGES);
  // Fetched together, added in link order.
  const pages = await Promise.all(slugs.map((slug) => tryJson(fetchFn, `${api}/pages/${slug}`, missed)));
  pages.forEach((page, n) => {
    if (page?.body) addHtml(`${id}:page:${slugs[n]}`, `Page: ${page.title || slugs[n]}`, page.body, page.updated_at || page.body.length);
  });

  const fileIds = uniq(bodies.flatMap((b) => [...b.matchAll(new RegExp(`/courses/${id}/files/(\\d+)`, 'g'))].map((m) => m[1])));
  const [linked, searched] = await Promise.all([
    Promise.all(fileIds.map((fid) => tryJson(fetchFn, `${api}/files/${fid}`, missed))),
    Promise.all(['syllabus', 'due dates', 'schedule'].map((term) => tryAll(fetchFn, `${api}/files?search_term=${encodeURIComponent(term)}&per_page=20`, missed))),
  ]);
  const metas = new Map();
  for (const meta of [...linked, ...searched.flatMap((list) => list || [])]) if (meta) metas.set(String(meta.id), meta);
  for (const meta of metas.values()) {
    const fileKind = fileKindOf(meta);
    if (!fileKind || (meta.size || 0) > MAX_FILE_BYTES) continue;
    sources.push({ key: `${id}:file:${meta.id}`, kind: 'file', fileKind, fileId: meta.id, label: meta.display_name || meta.filename, version: String(meta.modified_at || meta.updated_at || meta.size), size: meta.size || 0, url: meta.url, stale: STALE.test(meta.display_name || meta.filename || '') });
  }
  return sources;
}

// `link` is the download link discovery already got; without one, or if it is refused, ask again.
export async function downloadFile(fetchFn, courseId, fileId, base, link) {
  let res = link ? await fetchFn(link, { credentials: 'include' }) : null;
  if (!res?.ok) {
    const [meta] = await getAll(fetchFn, `${base}/api/v1/courses/${courseId}/files/${fileId}`);
    if (!meta?.url) throw new Error('Canvas did not give a download link');
    res = await fetchFn(meta.url, { credentials: 'include' });
  }
  if (!res.ok) throw Object.assign(new Error(`Download failed (HTTP ${res.status})`), { status: res.status });
  return new Uint8Array(await res.arrayBuffer());
}

// Announcements that say a date changed ("the midterm moved to Oct 22"). Announcements already
// read, and not edited since, keep their earlier result.
export async function fetchAnnouncementChanges(fetchFn, course, prev = [], { base = BASE, now = Date.now() } = {}) {
  const day = 24 * 60 * 60 * 1000;
  const start = new Date(now - 150 * day).toISOString().slice(0, 10);
  const end = new Date(now + 30 * day).toISOString().slice(0, 10);
  let list;
  try {
    list = await getAll(fetchFn, `${base}/api/v1/announcements?context_codes[]=course_${course.id}&start_date=${start}&end_date=${end}&per_page=50`);
  } catch (e) {
    if (e instanceof AuthError) throw e;
    return prev;
  }
  const known = new Map(prev.map((a) => [a.id, a]));
  return list.map((a) => {
    const id = String(a.id);
    const version = String(a.posted_at || a.created_at || '');
    const old = known.get(id);
    if (old && old.version === version && old.pv === PARSER_VERSION) return old;
    const text = `${a.title || ''}\n${htmlToText(a.message || '')}`;
    const changes = extractChanges(text, { termStart: course.termStart, termEnd: course.termEnd, now, postedAt: a.posted_at || a.created_at, sourceLabel: `Announcement: ${a.title || ''}` })
      .map((c) => ({ ...c, sourceKey: `${course.id}:ann:${id}` }));
    return { id, version, pv: PARSER_VERSION, title: a.title || '', postedAt: version, url: a.html_url || '', changes };
  });
}

// Dated assessments and readings from one source, plus any weekly-hours statement in it.
function readText(text, opts, key) {
  const cands = [...extractCandidates(text, opts), ...extractReadings(text, opts)].map((c) => ({ ...c, sourceKey: key }));
  const w = extractWorkload(text);
  const b = extractBreakdown(text);
  return { cands, workload: w ? { ...w, sourceLabel: opts.sourceLabel } : null, breakdown: b.length ? { rows: b, sourceLabel: opts.sourceLabel } : null };
}

function dedupe(cands) {
  const seen = new Set();
  return cands.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}

// Re-reads a course's sources. A source whose version has not changed keeps its earlier results.
// If Canvas could not be fully read, what was known before is kept and the result is marked
// `incomplete`, so it is tried again.
export async function syncCourse(fetchFn, course, prev = {}, parsers, { base = BASE, now = Date.now(), onProgress, sleep } = {}) {
  const get = politeFetch(fetchFn, { sleep });
  let incomplete = false;
  const missed = () => { incomplete = true; };
  const found = await discoverSources(get, course, { base, missed });
  const prevSources = prev.sources || [];
  const prevCands = prev.candidates || [];
  const opts = { termStart: course.termStart, termEnd: course.termEnd, now };
  const keep = (old) => ({ sources: [old], cands: prevCands.filter((c) => c.sourceKey === old.key) });

  const read = async (s) => {
    const meta = { key: s.key, kind: s.kind, label: s.label, version: s.version };
    const old = prevSources.find((p) => p.key === s.key);
    if (old && old.version === s.version && old.status === 'ok' && old.pv === PARSER_VERSION) return keep(old);
    if (s.stale) return { sources: [{ ...meta, status: 'skipped', note: 'looks outdated', count: 0 }] };
    if (s.fileKind === 'unsupported') return { sources: [{ ...meta, status: 'unsupported', count: 0 }] };
    try {
      const load = () => {
        onProgress?.(s.label);
        return downloadFile(get, course.id, s.fileId, base, s.url).catch((e) => { e.download = true; throw e; }).then((bytes) => parsers[s.fileKind](bytes));
      };
      if (s.kind === 'html') onProgress?.(s.label);
      const text = s.kind === 'html' ? s.text : await fileSlot(load);
      const { cands, workload, breakdown } = readText(text, { ...opts, sourceLabel: s.label }, s.key);
      return { sources: [{ ...meta, status: 'ok', count: cands.length, chars: text.length, pv: PARSER_VERSION, workload, breakdown }], cands };
    } catch (e) {
      if (e instanceof AuthError) throw e;
      if (e.download && isTransient(e)) {
        missed();
        if (old?.status === 'ok') return keep(old);
      }
      return { sources: [{ ...meta, status: 'error', error: String(e.message || e).slice(0, 140), count: 0 }] };
    }
  };

  const [results, announcements] = await Promise.all([Promise.all(found.map(read)), fetchAnnouncementChanges(get, course, prev.announcements || [], { base, now })]);
  // Uploads are always kept. So is anything not found this time if Canvas could not be fully read.
  const seen = new Set(found.map((s) => s.key));
  results.push(...prevSources.filter((p) => p.kind === 'manual' || (incomplete && !seen.has(p.key))).map(keep));
  const sources = results.flatMap((r) => r.sources);
  const candidates = results.flatMap((r) => r.cands || []);
  return { sources, candidates: dedupe(candidates), announcements, decisions: prev.decisions || {}, workload: pickWorkload(sources.map((x) => x.workload)), breakdown: pickBreakdown(sources), parsedAt: now, ...(incomplete && { incomplete }) };
}

// A rescan takes a while. This lays its result over whatever was saved in the meantime: uploads,
// include/exclude choices and newer announcements stay as they are now.
export function mergeRescan(before = {}, scanned, latest = {}) {
  const auto = scanned.sources.filter((s) => s.kind !== 'manual');
  const manual = (latest.sources || []).filter((s) => s.kind === 'manual');
  const from = (list, sources) => {
    const keys = new Set(sources.map((s) => s.key));
    return (list || []).filter((c) => keys.has(c.sourceKey));
  };
  const sources = [...auto, ...manual];
  const newer = latest.announcements && JSON.stringify(latest.announcements) !== JSON.stringify(before.announcements);
  return {
    ...scanned,
    sources,
    candidates: dedupe([...from(scanned.candidates, auto), ...from(latest.candidates, manual)]),
    announcements: newer ? latest.announcements : scanned.announcements,
    decisions: latest.decisions || scanned.decisions,
    workload: pickWorkload(sources.map((x) => x.workload)),
    breakdown: pickBreakdown(sources),
  };
}

// The fullest grade breakdown among a course's sources.
function pickBreakdown(sources) {
  return sources.map((x) => x.breakdown).filter(Boolean).sort((a, b) => b.rows.length - a.rows.length)[0] || null;
}

// A file the student uploaded by hand. Returns the new source and its candidates.
export async function parseManual(file, courseId, parsers, opts = {}) {
  const name = file.name || 'upload';
  const lower = name.toLowerCase();
  let text;
  if (lower.endsWith('.pdf')) text = await parsers.pdf(new Uint8Array(await file.arrayBuffer()));
  else if (lower.endsWith('.docx')) text = await parsers.docx(new Uint8Array(await file.arrayBuffer()));
  else if (/\.(html?|xhtml)$/.test(lower)) text = htmlToText(await file.text());
  else if (/\.(txt|md|csv|text)$/.test(lower) || (file.type || '').startsWith('text/')) text = await file.text();
  else throw new Error('Use a PDF, Word (.docx), HTML or text file');
  const key = `${courseId}:manual:${name}`;
  const { cands: candidates, workload, breakdown } = readText(text, { ...opts, sourceLabel: name }, key);
  return { source: { key, kind: 'manual', label: name, version: String(file.size ?? text.length), status: 'ok', count: candidates.length, chars: text.length, pv: PARSER_VERSION, workload, breakdown }, candidates };
}

export function addManual(prev = {}, { source, candidates }) {
  const sources = (prev.sources || []).filter((s) => s.key !== source.key).concat(source);
  const rest = (prev.candidates || []).filter((c) => c.sourceKey !== source.key);
  const { error, ...kept } = prev; // a good upload clears an earlier failure
  return { ...kept, sources, candidates: dedupe([...rest, ...candidates]), workload: pickWorkload(sources.map((x) => x.workload)), breakdown: pickBreakdown(sources) };
}

// Whether a candidate counts: the student's choice if they made one, else high-confidence
// candidates that Canvas does not already have.
export function isAccepted(cand, decisions = {}, canvasItems = []) {
  if (cand.id in decisions) return !!decisions[cand.id];
  // A date that disagrees with Canvas is shown as a conflict instead of being added twice.
  return cand.confidence === 'high' && !matchesCanvas(cand, canvasItems) && !findConflict(cand, canvasItems);
}

// Canvas items plus the accepted syllabus candidates, as items of source 'syllabus'.
// A syllabus item's share from the breakdown, when a category names it ("Exam 2" 30%).
function breakdownPct(title, rows = []) {
  const hit = rows.find((r) => fit(r.label, title) === 1);
  return hit ? hit.pct : 0;
}

// opts.readings: false leaves syllabus readings out.
export function mergeSyllabus(canvasItems, syllabus = {}, courses = [], overrides = {}, opts = {}) {
  let items = applyOverrides(canvasItems, overrides);
  // Courses whose Canvas gradebook only adds up points take their weights from the syllabus.
  for (const c of courses) {
    const bd = syllabus[c.id]?.breakdown?.rows;
    if (c.weighted !== false || !bd?.length) continue;
    const mine = items.filter((i) => i.courseId === c.id && i.source !== 'planner');
    const { items: re } = applyBreakdown(mine, bd);
    const byId = new Map(re.map((i) => [i.id, { ...i, weightFrom: 'syllabus' }]));
    items = items.map((i) => byId.get(i.id) || i);
  }
  const now = opts.now ?? Date.now(); // a reading whose class has passed counts as done
  const names = new Map(courses.map((c) => [String(c.id), c.name]));
  const extra = [];
  for (const [courseId, state] of Object.entries(syllabus)) {
    if (!names.has(courseId)) continue;
    const mine = items.filter((i) => String(i.courseId) === courseId);
    for (const c of state.candidates || []) {
      if (c.kind === 'reading' && opts.readings === false) continue;
      // 'force' is a tick made while the date was flagged "already in Canvas": add it anyway.
      const repeat = c.kind !== 'reading' && state.decisions?.[c.id] !== 'force' && matchesCanvas(c, mine);
      if (!isAccepted(c, state.decisions, mine) || repeat) continue;
      extra.push({ id: `${courseId}:s-${c.id}`, source: 'syllabus', courseId: Number(courseId), course: names.get(courseId), title: c.title, dueAt: c.dueAt, points: 0, weightPct: c.weightPct || breakdownPct(c.title, state.breakdown?.rows), kind: c.kind, url: '', submitted: c.kind === 'reading' && new Date(c.dueAt).getTime() < now });
    }
  }
  return [...items, ...extra];
}
