// Gera os ícones (halter) e copia o site para public/. Sem dependências.
// O desenho dos ícones segue o logo FORJA_LOGO do index.html (grade de 10x10 unidades).
const fs = require('fs'), zlib = require('zlib'), path = require('path');

function crc32(b) {
  let c, t = [];
  for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  let r = 0xffffffff;
  for (const x of b) r = t[(r ^ x) & 255] ^ (r >>> 8);
  return (r ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const l = Buffer.alloc(4); l.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td));
  return Buffer.concat([l, td, c]);
}
function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const BG = [167, 211, 196], INK = [21, 56, 45], HI = [98, 160, 140];
function inRR(px, py, x0, y0, x1, y1, r) {
  if (px < x0 || px > x1 || py < y0 || py > y1) return false;
  const cx = Math.min(Math.max(px, x0 + r), x1 - r), cy = Math.min(Math.max(py, y0 + r), y1 - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}
/* [x0, y0, x1, y1, raio, cor], de cima para baixo: destaques, anilhas, pontas, barra */
const RECTS = [
  [2.05, 3.1, 2.4, 5.2, .17, HI], [7.6, 3.1, 7.95, 5.2, .17, HI],
  [1.7, 2.4, 3.0, 7.6, .55, INK], [7.0, 2.4, 8.3, 7.6, .55, INK],
  [0.6, 3.5, 1.5, 6.5, .4, INK], [8.5, 3.5, 9.4, 6.5, .4, INK],
  [2.2, 4.6, 7.8, 5.4, .4, INK]
];
function icon(size, pad) {
  const u = size * (1 - 2 * pad) / 10, o = size * pad, SS = 3, buf = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const acc = [0, 0, 0];
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const gx = (x + (sx + .5) / SS - o) / u, gy = (y + (sy + .5) / SS - o) / u;
      let col = BG;
      for (const r of RECTS) if (inRR(gx, gy, r[0], r[1], r[2], r[3], r[4])) { col = r[5]; break; }
      acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2];
    }
    const i = (y * size + x) * 3;
    buf[i] = Math.round(acc[0] / (SS * SS)); buf[i + 1] = Math.round(acc[1] / (SS * SS)); buf[i + 2] = Math.round(acc[2] / (SS * SS));
  }
  return png(size, size, buf);
}

// Deploy pela API do Vercel: o index.html pode chegar dividido em parts/p00.txt, p01.txt...
// (cada chamada aceita um arquivo pequeno). Se a pasta existir, junta as partes antes de copiar.
const partsDir = path.join(__dirname, 'parts');
if (fs.existsSync(partsDir)) {
  const parts = fs.readdirSync(partsDir).filter((f) => /^p\d+\.txt$/.test(f)).sort();
  fs.writeFileSync(path.join(__dirname, 'index.html'), Buffer.concat(parts.map((f) => fs.readFileSync(path.join(partsDir, f)))));
}

const out = path.join(process.cwd(), 'public');
fs.mkdirSync(out, { recursive: true });
const files = [];
for (const [name, size, pad] of [['icon-192.png', 192, .16], ['icon-512.png', 512, .16], ['icon-maskable-512.png', 512, .24], ['apple-touch-icon.png', 180, .16]]) {
  fs.writeFileSync(path.join(out, name), icon(size, pad)); files.push(name);
}
for (const name of ['index.html', 'manifest.webmanifest', 'sw.js', 'harness.html', 'h-gate.html', 'h-sheet.html']) {
  fs.copyFileSync(path.join(__dirname, name), path.join(out, name)); files.push(name);
}
console.log('ok ' + files.sort().join(', '));
