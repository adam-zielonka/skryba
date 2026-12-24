import { zlibSync } from "fflate";

/**
 * Obrazy wersji pokazowej: dwa zmyślone rysunki, które powstają w kodzie dopiero wtedy, gdy ktoś chce je
 * zobaczyć. Są prawdziwymi plikami PNG (cztery kolory, dwa bity na punkt), więc składanie do EPUB-u i Worda
 * ma co wstawić, a w repozytorium nie leży żaden plik graficzny ani żadne zdjęcie.
 */

/** Skróty są zmyślone: wersja pokazowa nie ma składu, w którym plik rozpoznaje się po treści. */
export const DEMO_MAP = "ca27a".padEnd(64, "0");
export const DEMO_SKETCH = "5ce7c4".padEnd(64, "0");

type Rgb = [number, number, number];

/** Rysunek z kilku kolorów: tablica numerów kolorów i parę narzędzi, którymi da się narysować mapę ołówkiem. */
class Sheet {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height);
  }

  dot(x: number, y: number, color: number): void {
    const column = Math.round(x);
    const row = Math.round(y);
    if (column >= 0 && row >= 0 && column < this.width && row < this.height) this.pixels[row * this.width + column] = color;
  }

  /** Wypełnia punkty prostokąta, dla których `inside` jest prawdą. */
  fill(left: number, top: number, right: number, bottom: number, color: number, inside: (x: number, y: number) => boolean = () => true): void {
    for (let y = Math.max(0, Math.floor(top)); y <= Math.min(this.height - 1, Math.ceil(bottom)); y++) {
      for (let x = Math.max(0, Math.floor(left)); x <= Math.min(this.width - 1, Math.ceil(right)); x++) if (inside(x, y)) this.pixels[y * this.width + x] = color;
    }
  }

  disc(cx: number, cy: number, radius: number, color: number): void {
    this.fill(cx - radius, cy - radius, cx + radius, cy + radius, color, (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= radius * radius);
  }

  /** Kreska o grubości `thick`; `dash` rysuje ją przerywaną (tyle punktów kreski i tyle przerwy). */
  line(x0: number, y0: number, x1: number, y1: number, color: number, thick = 1, dash = 0): void {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    for (let step = 0; step <= steps; step++) {
      if (dash > 0 && Math.floor(step / dash) % 2 === 1) continue;
      const x = x0 + ((x1 - x0) * step) / steps;
      const y = y0 + ((y1 - y0) * step) / steps;
      if (thick <= 1) this.dot(x, y, color);
      else this.disc(x, y, thick / 2, color);
    }
  }

  /** Krzywa przez punkty `at(t)` dla t od 0 do 1. */
  curve(at: (t: number) => [number, number], color: number, thick = 1, dash = 0, pieces = 240): void {
    let [px, py] = at(0);
    for (let piece = 1; piece <= pieces; piece++) {
      const [x, y] = at(piece / pieces);
      // Przerywana krzywa liczy przerwy odcinkami, nie punktami: inaczej każdy odcinek zaczynałby kreskę od nowa.
      if (dash === 0 || Math.floor(piece / dash) % 2 === 0) this.line(px, py, x, y, color, thick);
      px = x;
      py = y;
    }
  }

  /** Plik PNG z paletą: dwa bity na punkt, wiersze bez filtra. */
  png(palette: Rgb[]): Uint8Array {
    const stride = Math.ceil(this.width / 4);
    const raw = new Uint8Array(this.height * (stride + 1));
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const at = y * (stride + 1) + 1 + (x >> 2);
        raw[at] = (raw[at] ?? 0) | (((this.pixels[y * this.width + x] ?? 0) & 3) << (6 - 2 * (x & 3)));
      }
    }
    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, this.width);
    view.setUint32(4, this.height);
    header.set([2, 3, 0, 0, 0], 8);
    const colors = new Uint8Array(12);
    palette.slice(0, 4).forEach((color, index) => colors.set(color, index * 3));
    const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", header), chunk("PLTE", colors), chunk("IDAT", zlibSync(raw)), chunk("IEND", new Uint8Array(0))];
    const file = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      file.set(part, at);
      at += part.length;
    }
    return file;
  }
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Kawałek pliku PNG: długość, nazwa, treść i suma kontrolna nazwy z treścią. */
function chunk(name: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) out[4 + index] = name.charCodeAt(index);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Drżenie ręki: ta sama liczba daje zawsze to samo odchylenie, od -1 do 1. */
const shake = (seed: number) => Math.sin(seed * 12.9898) * Math.cos(seed * 4.1414 + 1.7);

const PAPER = 0;
const INK = 1;
const WASH = 2;
const ACCENT = 3;

/** Linia brzegu wyspy: okrąg pofalowany kilkoma sinusami, rozciągnięty w poziomie. */
function coast(cx: number, cy: number, size: number, turn: number): (t: number) => [number, number] {
  return (t) => {
    const angle = t * Math.PI * 2;
    const radius = size * (1 + 0.2 * Math.sin(2 * angle + turn) + 0.12 * Math.sin(3 * angle + 2.1 * turn) + 0.06 * Math.sin(5 * angle + 0.3) + 0.03 * Math.sin(9 * angle + turn));
    return [cx + 1.35 * radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  };
}

/** Mapa kartografa: wyspa z poziomicami, kurs statku, róża wiatrów i druga wyspa, narysowana tylko przerywaną kreską. */
function map(): Uint8Array {
  const sheet = new Sheet(720, 450);
  sheet.fill(22, 22, 697, 427, WASH);
  // Fale: krótkie kreski rozrzucone po morzu.
  for (let index = 0; index < 150; index++) {
    const x = 40 + ((index * 97) % 640);
    const y = 40 + ((index * 61) % 370);
    sheet.line(x, y, x + 9 + 5 * shake(index), y + shake(index + 3), INK);
  }
  const island = coast(290, 235, 108, 0.6);
  // Wnętrze wyspy: punkt jest w środku, gdy leży bliżej środka niż brzeg pod tym samym kątem.
  const inside = (scale: number) => (x: number, y: number) => {
    const angle = Math.atan2(y - 235, (x - 290) / 1.35);
    const [edgeX, edgeY] = island(((angle / (Math.PI * 2)) % 1) + (angle < 0 ? 1 : 0));
    return Math.hypot((x - 290) / 1.35, y - 235) <= scale * Math.hypot((edgeX - 290) / 1.35, edgeY - 235);
  };
  sheet.fill(80, 80, 500, 390, PAPER, inside(1));
  sheet.curve(island, INK, 3);
  for (const scale of [0.72, 0.46, 0.22]) sheet.curve((t) => [290 + (island(t)[0] - 290) * scale + 10 * (1 - scale), 235 + (island(t)[1] - 235) * scale - 14 * (1 - scale)], INK, 1);
  // Kurs statku od ramki do zatoki i krzyżyk w miejscu, do którego prowadzi.
  sheet.curve((t) => [640 - 300 * t - 40 * Math.sin(t * Math.PI), 400 - 150 * t - 50 * Math.sin(t * Math.PI * 2) * (1 - t)], ACCENT, 2, 4, 120);
  sheet.line(318, 228, 338, 248, ACCENT, 3);
  sheet.line(338, 228, 318, 248, ACCENT, 3);
  // Wyspa, której nie ma: sam przerywany zarys, bez lądu w środku.
  sheet.curve(coast(560, 150, 38, 2.4), ACCENT, 2, 3, 150);
  // Róża wiatrów.
  for (let spoke = 0; spoke < 8; spoke++) {
    const angle = (spoke * Math.PI) / 4;
    const reach = spoke % 2 === 0 ? 40 : 20;
    sheet.line(108, 108, 108 + reach * Math.sin(angle), 108 - reach * Math.cos(angle), INK, spoke % 2 === 0 ? 2 : 1);
  }
  sheet.curve((t) => [108 + 26 * Math.cos(t * Math.PI * 2), 108 + 26 * Math.sin(t * Math.PI * 2)], INK, 1);
  sheet.disc(108, 62, 4, ACCENT);
  // Podziałka i ramka.
  sheet.line(60, 396, 220, 396, INK, 2);
  for (let tick = 0; tick <= 4; tick++) sheet.line(60 + tick * 40, 388, 60 + tick * 40, 396, INK, 2);
  for (const [x0, y0, x1, y1] of [
    [22, 22, 697, 22],
    [697, 22, 697, 427],
    [697, 427, 22, 427],
    [22, 427, 22, 22],
  ] as const)
    sheet.line(x0, y0, x1, y1, INK, 3);
  return sheet.png([
    [244, 236, 216],
    [59, 49, 39],
    [207, 224, 230],
    [181, 83, 60],
  ]);
}

/** Szkic z notesu: latarnia na cyplu, morze, dwie łodzie i słońce nisko nad wodą. */
function sketch(): Uint8Array {
  const sheet = new Sheet(720, 480);
  const horizon = 300;
  // Słońce nad samą wodą: nad horyzontem krąg, pod nim pasy odbicia.
  sheet.fill(110, horizon - 62, 240, horizon, ACCENT, (x, y) => (x - 175) ** 2 + (y - horizon) ** 2 <= 58 * 58);
  sheet.fill(0, horizon, 719, 479, WASH);
  for (let stripe = 0; stripe < 7; stripe++) {
    const y = horizon + 10 + stripe * 13;
    const half = 52 - stripe * 6 + 6 * shake(stripe);
    sheet.line(175 - half, y, 175 + half, y + shake(stripe + 9), ACCENT, 3);
  }
  // Fale i kreska horyzontu, lekko drżąca jak rysowana od ręki.
  for (let index = 0; index < 90; index++) {
    const x = 20 + ((index * 131) % 680);
    const y = horizon + 14 + ((index * 53) % 150);
    sheet.line(x, y, x + 12 + 6 * shake(index), y + 2 * shake(index + 5), INK);
  }
  sheet.curve((t) => [720 * t, horizon + 1.5 * shake(t * 40)], INK, 2, 0, 120);
  // Cypel: wzniesienie po prawej, zakreskowane od strony cienia.
  const ridge = (x: number) => horizon - 70 * Math.sin(((x - 430) / 290) * Math.PI * 0.62) - 3 * shake(x / 110);
  sheet.fill(430, horizon - 90, 719, horizon + 60, PAPER, (x, y) => y >= ridge(x) && y <= horizon + 22 + 16 * Math.sin((x - 430) / 60));
  sheet.curve((t) => [430 + 290 * t, ridge(430 + 290 * t)], INK, 2);
  sheet.curve((t) => [430 + 290 * t, horizon + 22 + 16 * Math.sin((290 * t) / 60)], INK, 1);
  for (let stroke = 0; stroke < 22; stroke++) {
    const x = 560 + stroke * 7;
    sheet.line(x, ridge(x) + 8, x - 16, ridge(x) + 34, INK);
  }
  // Latarnia: wieża zwężająca się ku górze, trzy pasy, galeria, lampa i daszek.
  const foot = ridge(585);
  const tower = (y: number) => 9 + (15 * (y - (foot - 150))) / 150;
  sheet.fill(555, foot - 150, 615, foot, PAPER, (x, y) => Math.abs(x - 585) <= tower(y));
  for (const band of [0, 2, 4]) sheet.fill(555, foot - 150 + band * 30, 615, foot - 120 + band * 30, ACCENT, (x, y) => Math.abs(x - 585) <= tower(y));
  sheet.line(585 - tower(foot - 150), foot - 150, 585 - tower(foot), foot, INK, 2);
  sheet.line(585 + tower(foot - 150), foot - 150, 585 + tower(foot), foot, INK, 2);
  sheet.line(569, foot - 150, 601, foot - 150, INK, 3);
  sheet.fill(576, foot - 172, 594, foot - 152, PAPER);
  for (const x of [576, 585, 594]) sheet.line(x, foot - 172, x, foot - 152, INK, 1);
  sheet.line(572, foot - 172, 585, foot - 188, INK, 2);
  sheet.line(598, foot - 172, 585, foot - 188, INK, 2);
  sheet.line(572, foot - 172, 598, foot - 172, INK, 2);
  // Światło: trzy cienkie promienie w stronę morza.
  for (const tilt of [-0.16, 0, 0.16]) sheet.line(574, foot - 162, 574 - 150 * Math.cos(tilt), foot - 162 + 150 * Math.sin(tilt), INK, 1, 5);
  // Dwie łodzie: kadłub łukiem, maszt i żagiel jedną kreską.
  for (const [x, y, size] of [
    [330, 352, 1],
    [118, 398, 1.5],
  ] as const) {
    sheet.curve((t) => [x - 24 * size + 48 * size * t, y + 9 * size * Math.sin(t * Math.PI)], INK, 2, 0, 40);
    sheet.line(x - 24 * size, y, x + 24 * size, y, INK, 2);
    sheet.line(x, y, x, y - 40 * size, INK, 2);
    sheet.line(x, y - 40 * size, x + 20 * size, y - 6 * size, INK, 1);
    sheet.line(x + 20 * size, y - 6 * size, x, y - 6 * size, INK, 1);
  }
  return sheet.png([
    [246, 240, 226],
    [70, 64, 58],
    [214, 224, 226],
    [196, 122, 64],
  ]);
}

const MAKERS: Record<string, () => Uint8Array> = { [DEMO_MAP]: map, [DEMO_SKETCH]: sketch };
const made = new Map<string, Uint8Array>();

/** Plik obrazu wersji pokazowej o tym skrócie albo nic, gdy to nie jej obraz. */
export function demoImage(sha: string): Uint8Array | null {
  const maker = MAKERS[sha];
  if (!maker) return null;
  let file = made.get(sha);
  if (!file) {
    file = maker();
    made.set(sha, file);
  }
  return file;
}
