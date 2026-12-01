// Makes the app icons from the owner's logo (frontend/assets/brand/logo-source.png): finds the symbol above
// the wordmark, removes the white background, centres it in a square, and writes:
//   frontend/web/public/logo-mark.png   (256 px, used in the app header and sign-in)
//   frontend/web/public/favicon.png     (64 px, browser tab)
//   frontend/desktop/build/icon.png     (256 px, Windows .exe and window icon)
// Plain Node.js only (no image libraries). Run: node frontend/scripts/make-brand-assets.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const SOURCE = new URL('assets/brand/logo-source.png', root);

// Reads an 8-bit RGB or RGBA, non-interlaced PNG into RGBA pixels.
function decodePng(buffer) {
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[12] !== 0) throw new Error('Only 8-bit, non-interlaced PNGs are supported');
      colorType = body[9];
    } else if (type === 'IDAT') {
      data.push(body);
    }
    offset += 12 + length;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!channels) throw new Error('Only RGB or RGBA PNGs are supported');
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4);
  const previous = Buffer.alloc(stride);
  const line = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? line[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      let value = row[i];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      line[i] = value & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      pixels[o] = line[x * channels];
      pixels[o + 1] = line[x * channels + 1];
      pixels[o + 2] = line[x * channels + 2];
      pixels[o + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    line.copy(previous);
  }
  return { width, height, pixels };
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

function chunk(type, body) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

function encodePng({ width, height, pixels }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6; // RGBA
  const rows = [];
  for (let y = 0; y < height; y++) {
    rows.push(Buffer.from([0]), pixels.subarray(y * width * 4, (y + 1) * width * 4));
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Turns the white page into transparency. Anti-aliased edges keep their colour by
// "un-mixing" them from white.
function removeWhite(image) {
  const { pixels } = image;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const alpha = Math.min(255, Math.round((255 - Math.min(r, g, b)) * 1.6));
    if (alpha < 8) {
      pixels[i + 3] = 0;
      continue;
    }
    const unmix = (c) => Math.max(0, Math.min(255, Math.round(255 - ((255 - c) * 255) / alpha)));
    pixels[i] = unmix(r);
    pixels[i + 1] = unmix(g);
    pixels[i + 2] = unmix(b);
    pixels[i + 3] = alpha;
  }
  return image;
}

// The bounding box of visible pixels in rows [fromY, toY).
function visibleBox(image, fromY, toY) {
  let minX = image.width;
  let minY = toY;
  let maxX = 0;
  let maxY = fromY;
  for (let y = fromY; y < toY; y++) {
    for (let x = 0; x < image.width; x++) {
      if (image.pixels[(y * image.width + x) * 4 + 3] > 40) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  }
  return { minX, minY, maxX, maxY };
}

// The symbol sits above the wordmark: the last empty row band before the text separates them.
function symbolBox(image) {
  const rowHasInk = (y) => {
    for (let x = 0; x < image.width; x++) if (image.pixels[(y * image.width + x) * 4 + 3] > 40) return true;
    return false;
  };
  let y = 0;
  while (y < image.height && !rowHasInk(y)) y++;
  const top = y;
  while (y < image.height && rowHasInk(y)) y++;
  return visibleBox(image, top, y);
}

// Copies a box into a transparent square with padding, then scales it to `size` by area averaging.
function squareIcon(image, box, size, padding) {
  const side = Math.max(box.maxX - box.minX + 1, box.maxY - box.minY + 1);
  const canvas = Math.round(side * (1 + padding * 2));
  const offsetX = Math.round((canvas - (box.maxX - box.minX + 1)) / 2);
  const offsetY = Math.round((canvas - (box.maxY - box.minY + 1)) / 2);
  const out = Buffer.alloc(size * size * 4);
  const scale = canvas / size;
  for (let oy = 0; oy < size; oy++) {
    for (let ox = 0; ox < size; ox++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      // Every output pixel reads at least one source pixel, also when scaling up.
      const y0 = Math.floor(oy * scale);
      const x0 = Math.floor(ox * scale);
      const y1 = Math.max(y0 + 1, Math.floor((oy + 1) * scale));
      const x1 = Math.max(x0 + 1, Math.floor((ox + 1) * scale));
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          count++;
          const x = sx - offsetX + box.minX;
          const y = sy - offsetY + box.minY;
          if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) continue;
          const i = (y * image.width + x) * 4;
          const alpha = image.pixels[i + 3];
          r += image.pixels[i] * alpha;
          g += image.pixels[i + 1] * alpha;
          b += image.pixels[i + 2] * alpha;
          a += alpha;
        }
      }
      const o = (oy * size + ox) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = count ? Math.round(a / count) : 0;
    }
  }
  return { width: size, height: size, pixels: out };
}

const image = removeWhite(decodePng(readFileSync(SOURCE)));
const box = symbolBox(image);
console.log(`symbol found at x ${box.minX}-${box.maxX}, y ${box.minY}-${box.maxY}`);

const outputs = [
  ['web/public/logo-mark.png', 256, 0.04],
  ['web/public/favicon.png', 64, 0.06],
  ['desktop/build/icon.png', 256, 0.1],
];
for (const [path, size, padding] of outputs) {
  const target = new URL(path, root);
  mkdirSync(new URL('.', target), { recursive: true });
  writeFileSync(target, encodePng(squareIcon(image, box, size, padding)));
  console.log(`wrote ${path}`);
}
