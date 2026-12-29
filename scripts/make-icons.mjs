import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Generates the PWA and iOS PNG icons for the Tempo mark: an ivory metronome
 * with a vermilion pendulum and butter weight on an ink field. The geometry
 * mirrors public/favicon.svg and src/components/BrandMark.tsx.
 */

const INK = [16, 22, 18];
const PAPER = [241, 233, 212];
const VERMILION = [238, 90, 50];
const BUTTER = [240, 193, 91];

const BODY_PATH =
  'M256 86 C292 86 307 93 318 122 L410 390 C420 415 402 424 374 424 H138 C110 424 92 415 102 390 L194 122 C205 93 220 86 256 86 Z';
const WINDOW_PATH =
  'M256 148 C270 148 275 154 278 166 L330 348 C336 369 324 379 304 379 H208 C188 379 176 369 182 348 L234 166 C237 154 242 148 256 148 Z';
const PENDULUM = { x1: 256, y1: 157, x2: 214, y2: 354, radius: 10.5 };
const BOB = { cx: 234, cy: 258, radius: 21 };

const DESIGN_SIZE = 512;
const SUPERSAMPLE = 4;
const CURVE_STEPS = 24;

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Flattens the absolute M/L/H/V/C/Z commands used by the Tempo paths. */
function flattenPath(path) {
  const tokens = path.match(/[MLCHVZ]|-?\d*\.?\d+/g) ?? [];
  const points = [];
  let i = 0;
  let command = '';
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  const read = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/^[MLCHVZ]$/.test(tokens[i])) command = tokens[i++];
    if (command === 'M') {
      x = read();
      y = read();
      startX = x;
      startY = y;
      points.push([x, y]);
      command = 'L';
    } else if (command === 'L') {
      x = read();
      y = read();
      points.push([x, y]);
    } else if (command === 'H') {
      x = read();
      points.push([x, y]);
    } else if (command === 'V') {
      y = read();
      points.push([x, y]);
    } else if (command === 'C') {
      const x1 = read();
      const y1 = read();
      const x2 = read();
      const y2 = read();
      const x3 = read();
      const y3 = read();
      for (let step = 1; step <= CURVE_STEPS; step += 1) {
        const t = step / CURVE_STEPS;
        const u = 1 - t;
        points.push([
          u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
          u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
        ]);
      }
      x = x3;
      y = y3;
    } else if (command === 'Z') {
      x = startX;
      y = startY;
      command = '';
    } else {
      throw new Error(`Unsupported path command: ${command || tokens[i]}`);
    }
  }
  return points;
}

/** Scanline-fills a closed polygon into an RGB buffer at supersampled resolution. */
function fillPolygon(rgb, width, height, points, colour, mask = null) {
  const scale = width / DESIGN_SIZE;
  const scaled = points.map(([px, py]) => [px * scale, py * scale]);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, py] of scaled) {
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const edges = [];
  for (let i = 0; i < scaled.length; i += 1) {
    const [x0, y0] = scaled[i];
    const [x1, y1] = scaled[(i + 1) % scaled.length];
    if (y0 === y1) continue;
    edges.push({ x0, y0, x1, y1, minY: Math.min(y0, y1), maxY: Math.max(y0, y1) });
  }
  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(height - 1, Math.ceil(maxY));
  const xs = [];
  for (let y = yStart; y <= yEnd; y += 1) {
    const sy = y + 0.5;
    xs.length = 0;
    for (const edge of edges) {
      if (sy < edge.minY || sy >= edge.maxY) continue;
      xs.push(edge.x0 + ((sy - edge.y0) * (edge.x1 - edge.x0)) / (edge.y1 - edge.y0));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xStart = Math.max(0, Math.ceil(xs[i] - 0.5));
      const xEnd = Math.min(width - 1, Math.floor(xs[i + 1] - 0.5));
      for (let x = xStart; x <= xEnd; x += 1) {
        const pixel = y * width + x;
        const offset = pixel * 3;
        rgb[offset] = colour[0];
        rgb[offset + 1] = colour[1];
        rgb[offset + 2] = colour[2];
        if (mask) mask[pixel] = 1;
      }
    }
  }
}

/** Draws the pendulum and bob, clipped to the window mask. */
function paintPendulum(rgb, windowMask, width, height, artScale = 1) {
  const unit = width / DESIGN_SIZE;
  const mid = DESIGN_SIZE / 2;
  const map = (value) => (mid + (value - mid) * artScale) * unit;
  const { x1, y1, x2, y2, radius } = PENDULUM;
  const ax = map(x1);
  const ay = map(y1);
  const bx = map(x2);
  const by = map(y2);
  const r = radius * artScale * unit;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const xStart = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1));
  const xEnd = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + r + 1));
  const yStart = Math.max(0, Math.floor(Math.min(ay, by) - r - 1));
  const yEnd = Math.min(height - 1, Math.ceil(Math.max(ay, by) + r + 1));
  for (let y = yStart; y <= yEnd; y += 1) {
    const py = y + 0.5;
    for (let x = xStart; x <= xEnd; x += 1) {
      const pixel = y * width + x;
      if (!windowMask[pixel]) continue;
      const px = x + 0.5;
      let t = ((px - ax) * dx + (py - ay) * dy) / lengthSq;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ox = px - (ax + t * dx);
      const oy = py - (ay + t * dy);
      if (ox * ox + oy * oy <= r * r) {
        const offset = pixel * 3;
        rgb[offset] = VERMILION[0];
        rgb[offset + 1] = VERMILION[1];
        rgb[offset + 2] = VERMILION[2];
      }
    }
  }

  const bobX = map(BOB.cx);
  const bobY = map(BOB.cy);
  const bobR = BOB.radius * artScale * unit;
  const bobXStart = Math.max(0, Math.floor(bobX - bobR - 1));
  const bobXEnd = Math.min(width - 1, Math.ceil(bobX + bobR + 1));
  const bobYStart = Math.max(0, Math.floor(bobY - bobR - 1));
  const bobYEnd = Math.min(height - 1, Math.ceil(bobY + bobR + 1));
  for (let y = bobYStart; y <= bobYEnd; y += 1) {
    const py = y + 0.5;
    for (let x = bobXStart; x <= bobXEnd; x += 1) {
      const pixel = y * width + x;
      if (!windowMask[pixel]) continue;
      const ox = x + 0.5 - bobX;
      const oy = py - bobY;
      if (ox * ox + oy * oy <= bobR * bobR) {
        const offset = pixel * 3;
        rgb[offset] = BUTTER[0];
        rgb[offset + 1] = BUTTER[1];
        rgb[offset + 2] = BUTTER[2];
      }
    }
  }
}

function makeIcon(size, artScale = 1) {
  const hi = size * SUPERSAMPLE;
  const rgb = new Uint8Array(hi * hi * 3);
  for (let i = 0; i < hi * hi; i += 1) {
    rgb[i * 3] = INK[0];
    rgb[i * 3 + 1] = INK[1];
    rgb[i * 3 + 2] = INK[2];
  }

  const mid = DESIGN_SIZE / 2;
  const place = (points) =>
    points.map(([x, y]) => [mid + (x - mid) * artScale, mid + (y - mid) * artScale]);
  const body = place(flattenPath(BODY_PATH));
  const window = place(flattenPath(WINDOW_PATH));
  fillPolygon(rgb, hi, hi, body, PAPER);
  const windowMask = new Uint8Array(hi * hi);
  fillPolygon(rgb, hi, hi, window, INK, windowMask);
  paintPendulum(rgb, windowMask, hi, hi, artScale);

  const rgba = Buffer.alloc(size * size * 4);
  const samples = SUPERSAMPLE * SUPERSAMPLE;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        const row = (y * SUPERSAMPLE + sy) * hi;
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const offset = (row + x * SUPERSAMPLE + sx) * 3;
          r += rgb[offset];
          g += rgb[offset + 1];
          b += rgb[offset + 2];
        }
      }
      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(r / samples);
      rgba[offset + 1] = Math.round(g / samples);
      rgba[offset + 2] = Math.round(b / samples);
      rgba[offset + 3] = 255;
    }
  }
  return encodePng(size, size, rgba);
}

const outputs = [
  { file: 'public/icon-180.png', size: 180 },
  { file: 'public/icon-192.png', size: 192 },
  { file: 'public/icon-512.png', size: 512 },
  // Android adaptive icons crop to the central 80% safe zone, so the mark is
  // scaled down on the same full-bleed ink field for `purpose: "maskable"`.
  { file: 'public/icon-maskable-512.png', size: 512, artScale: 0.8 },
  { file: 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', size: 1024 },
];

for (const { file, size, artScale } of outputs) {
  const path = join(process.cwd(), file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, makeIcon(size, artScale));
  console.log(file);
}
