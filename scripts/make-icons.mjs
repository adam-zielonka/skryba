// Rysuje ikony aplikacji (pióro na papierze) bez zewnętrznych narzędzi graficznych.
// Uruchomienie: node scripts/make-icons.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const out = path.join(import.meta.dirname, "../apps/web/public");
const PAPER = [247, 243, 234];
const INK = [42, 37, 32];
const ACCENT = [138, 59, 42];

function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
      raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const smooth = (edge, d, soft) => Math.min(1, Math.max(0, (edge - d) / soft + 0.5));

/** Kształt w układzie 0..1: liść pióra (elipsa pochylona o 45°), stosina i kreska atramentu. */
function shade(u, v, soft) {
  let color = PAPER;
  // pióro: elipsa obrócona, zwężona ku dołowi
  const cx = 0.56, cy = 0.42;
  const dx = u - cx, dy = v - cy;
  const along = (dx - dy) / Math.SQRT2; // wzdłuż osi pióra (w górę w prawo)
  const across = (dx + dy) / Math.SQRT2;
  const half = 0.34;
  const t = (along + half) / (2 * half); // 0 u nasady, 1 na czubku
  if (t > -0.2 && t < 1.2) {
    const width = 0.15 * Math.sin(Math.PI * Math.min(1, Math.max(0, t)) ** 0.75);
    color = mix(color, INK, smooth(width, Math.abs(across), soft));
    // stosina: jasna kreska przez środek
    color = mix(color, PAPER, smooth(0.012, Math.abs(across), soft) * smooth(0.5, Math.abs(t - 0.5), soft));
  }
  // dutka: cienka kreska od nasady pióra w dół w lewo
  const qa = -(along + half);
  if (qa > 0 && qa < 0.17) color = mix(color, INK, smooth(0.016, Math.abs(across), soft));
  // kreska atramentu pod piórem
  const lineY = 0.86;
  if (u > 0.2 && u < 0.56) color = mix(color, ACCENT, smooth(0.022, Math.abs(v - lineY), soft));
  return color;
}

function icon(size, { rounded, padding }) {
  const soft = 1.5 / size;
  const radius = rounded ? 0.22 : 0;
  return png(size, (x, y) => {
    const u0 = (x + 0.5) / size;
    const v0 = (y + 0.5) / size;
    let alpha = 255;
    if (rounded) {
      const qx = Math.max(Math.abs(u0 - 0.5) - (0.5 - radius), 0);
      const qy = Math.max(Math.abs(v0 - 0.5) - (0.5 - radius), 0);
      alpha = Math.round(255 * smooth(radius, Math.hypot(qx, qy), soft));
    }
    // maskowalna ikona potrzebuje marginesu, bo system przycina ją do własnego kształtu
    const u = (u0 - 0.5) / (1 - 2 * padding) + 0.5;
    const v = (v0 - 0.5) / (1 - 2 * padding) + 0.5;
    return [...shade(u, v, soft), alpha];
  });
}

fs.writeFileSync(path.join(out, "icon-192.png"), icon(192, { rounded: false, padding: 0.1 }));
fs.writeFileSync(path.join(out, "icon-512.png"), icon(512, { rounded: false, padding: 0.1 }));
fs.writeFileSync(path.join(out, "apple-touch-icon.png"), icon(180, { rounded: false, padding: 0.06 }));
console.log("Zapisano ikony w", out);
