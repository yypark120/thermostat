// Turns HTML, DOCX and PDF text items into plain lines of text. No dependencies.
// Table cells are joined with tabs so a table row stays on one line.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };

// A number past the end of Unicode is left as written; fromCodePoint would throw.
const codePoint = (n, raw) => (n <= 0x10ffff ? String.fromCodePoint(n) : raw);

export function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => codePoint(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, d) => codePoint(Number(d), m))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

function tidy(s) {
  return s
    .replace(/ /g, ' ')
    .split('\n')
    .map((l) => l.replace(/ *\t */g, '\t').replace(/ {2,}/g, ' ').replace(/[ \t]+$/g, '').replace(/^\s+/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function htmlToText(html) {
  let s = String(html || '');
  s = s.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<\/(td|th)\s*>/gi, '\t');
  s = s.replace(/<\/tr\s*>/gi, '\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<li[^>]*>/gi, '- ');
  s = s.replace(/<\/(p|div|li|h[1-6]|ul|ol|table|section|article|blockquote)\s*>/gi, '\n');
  s = s.replace(/<[^>]+>/g, '');
  return tidy(decodeEntities(s));
}

// ---- DOCX ----

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Reads one named entry out of a zip. Supports stored and deflated entries.
export async function readZipEntry(data, wanted) {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    if (name === wanted) {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const raw = buf.subarray(start, start + csize);
      if (method === 0) return raw;
      if (method === 8) return inflateRaw(raw);
      throw new Error(`Unsupported zip method ${method}`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

export function wordXmlToText(xml) {
  let s = xml;
  // Keep a table row on one line: paragraphs inside a cell become spaces.
  s = s.replace(/<w:tc[ >][\s\S]*?<\/w:tc>/g, (cell) => cell.replace(/<\/w:p>/g, ' ') + '\t');
  s = s.replace(/<\/w:tr>/g, '\n');
  s = s.replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n');
  s = s.replace(/<[^>]+>/g, '');
  return tidy(decodeEntities(s));
}

export async function docxToText(data) {
  const xml = await readZipEntry(data, 'word/document.xml');
  if (!xml) throw new Error('No word/document.xml in this file');
  return wordXmlToText(new TextDecoder().decode(xml));
}

// ---- PDF ----

// Groups pdf.js text items into lines by vertical position; a wide horizontal gap becomes a tab.
export function pdfItemsToLines(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.transform) continue;
    const y = it.transform[5];
    let row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
    if (!row) rows.push((row = { y, parts: [] }));
    row.parts.push({ x: it.transform[4], w: it.width || 0, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows
    .map((r) => {
      r.parts.sort((a, b) => a.x - b.x);
      let out = '';
      let end = null;
      for (const p of r.parts) {
        if (end !== null) {
          const gap = p.x - end;
          if (gap > 18) out += '\t';
          else if (gap > 1.5 && !/\s$/.test(out) && !/^\s/.test(p.s)) out += ' ';
        }
        out += p.s;
        end = p.x + p.w;
      }
      return out.replace(/\s+$/, '');
    })
    .filter(Boolean);
}

export async function pdfToText(pdfjs, data, maxPages = 80) {
  const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data);
  const pdf = await pdfjs.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: false, disableFontFace: true }).promise;
  const pages = [];
  for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    pages.push(pdfItemsToLines(content.items).join('\n'));
  }
  return tidy(pages.join('\n\n'));
}
