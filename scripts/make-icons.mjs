import { deflateSync } from 'node:zlib';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Generates the PWA PNG icons from the same two-bar mark as favicon.svg. */

const PAPER = [241, 233, 212];
const INK = [22, 29, 23];
const VERMILION = [238, 90, 50];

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

function insidePill(px, py, x0, x1, top, bottom) {
  if (px < x0 || px > x1 || py > bottom) return false;
  const radius = (x1 - x0) / 2;
  const cx = (x0 + x1) / 2;
  if (py >= top + radius) return true;
  const dx = px - cx;
  const dy = py - (top + radius);
  return dx * dx + dy * dy <= radius * radius;
}

function makeIcon(size) {
  const supersample = 3;
  const rgba = Buffer.alloc(size * size * 4);
  const unit = size / 36;
  // Coordinates mirror favicon.svg: left bar starts at y=13, right at y=8, both end at 36.
  const shapes = [
    { colour: INK, x0: 8.5 * unit, x1: 15.5 * unit, top: 13 * unit, bottom: 36 * unit },
    { colour: VERMILION, x0: 20.5 * unit, x1: 27.5 * unit, top: 8 * unit, bottom: 36 * unit },
  ];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < supersample; sy += 1) {
        for (let sx = 0; sx < supersample; sx += 1) {
          const px = x + (sx + 0.5) / supersample;
          const py = y + (sy + 0.5) / supersample;
          let colour = PAPER;
          for (const shape of shapes) {
            if (insidePill(px, py, shape.x0, shape.x1, shape.top, shape.bottom)) {
              colour = shape.colour;
            }
          }
          r += colour[0];
          g += colour[1];
          b += colour[2];
        }
      }
      const count = supersample * supersample;
      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(r / count);
      rgba[offset + 1] = Math.round(g / count);
      rgba[offset + 2] = Math.round(b / count);
      rgba[offset + 3] = 255;
    }
  }
  return encodePng(size, size, rgba);
}

const outDir = join(process.cwd(), 'public');
for (const size of [180, 192, 512]) {
  await writeFile(join(outDir, `icon-${size}.png`), makeIcon(size));
  console.log(`public/icon-${size}.png`);
}
