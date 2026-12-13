// Writes extension/icons/icon{16,32,48,128}.png and icon.svg: a thermometer on the same dark
// rounded square as Formerly's icon, with amber mercury. No dependencies; shapes are rasterized
// with 4x4 supersampling from the same geometry as the SVG.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const INK = [0x1d, 0x1d, 0x1f];
const WHITE = [0xff, 0xff, 0xff];
const AMBER = [0xf5, 0xa5, 0x24];

// Geometry on a 128 grid.
const rrect = (cx, cy, hw, hh, r) => (x, y) => {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) <= r;
};
const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const union = (...f) => (x, y) => f.some((g) => g(x, y));

const layers = [
  { hit: rrect(64, 64, 60, 60, 27), color: INK, alpha: 1 },
  { hit: union(rrect(64, 50, 12, 29, 12), circle(64, 88, 23)), color: WHITE, alpha: 1 },
  { hit: union(rrect(64, 66, 5.5, 21, 5.5), circle(64, 88, 13)), color: AMBER, alpha: 1 },
  { hit: rrect(93, 33, 8, 2.6, 2.6), color: WHITE, alpha: 0.55 },
  { hit: rrect(93, 47, 6, 2.6, 2.6), color: WHITE, alpha: 0.55 },
  { hit: rrect(93, 61, 8, 2.6, 2.6), color: WHITE, alpha: 0.55 },
];

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};

function png(size) {
  const SS = 4;
  const scale = 128 / size;
  const rows = [];
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0; // premultiplied, accumulated over samples
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) * scale;
          const y = (py + (sy + 0.5) / SS) * scale;
          let sr = 0, sg = 0, sb = 0, sa = 0;
          for (const l of layers) {
            if (!l.hit(x, y)) continue;
            const k = l.alpha;
            sr = l.color[0] * k + sr * (1 - k);
            sg = l.color[1] * k + sg * (1 - k);
            sb = l.color[2] * k + sb * (1 - k);
            sa = k + sa * (1 - k);
          }
          r += sr; g += sg; b += sb; a += sa;
        }
      }
      const n = SS * SS;
      const alpha = a / n;
      row.set(alpha ? [Math.round(r / n / alpha), Math.round(g / n / alpha), Math.round(b / n / alpha), Math.round(alpha * 255)] : [0, 0, 0, 0], 1 + px * 4);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
<rect x="4" y="4" width="120" height="120" rx="27" fill="#1d1d1f"/>
<path d="M64 21a12 12 0 0 0-12 12v29.3a23 23 0 1 0 24 0V33a12 12 0 0 0-12-12z" fill="#fff"/>
<path d="M64 45.5a5.5 5.5 0 0 0-5.5 5.5v26.6a13 13 0 1 0 11 0V51a5.5 5.5 0 0 0-5.5-5.5z" fill="#f5a524"/>
<g fill="#fff" fill-opacity=".55"><rect x="85" y="30.4" width="16" height="5.2" rx="2.6"/><rect x="87" y="44.4" width="12" height="5.2" rx="2.6"/><rect x="85" y="58.4" width="16" height="5.2" rx="2.6"/></g>
</svg>
`;

mkdirSync('extension/icons', { recursive: true });
for (const s of [16, 32, 48, 128]) writeFileSync(`extension/icons/icon${s}.png`, png(s));
writeFileSync('extension/icons/icon.svg', svg);
console.log('icons written');
