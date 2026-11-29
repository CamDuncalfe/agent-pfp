import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

import { MAX_COLOURS, cutToPalette, nearestColour, paletteRaster } from '../src/palette.js';
import { encodePalettePng, readPng } from '../src/png.js';

/** An opaque raster whose pixels come from a seeded generator, so each run gets the same one. */
function noisyRaster(width, height, seed = 1) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 24;
  };
  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    // A smooth gradient with noise on it, so it has far more than 256 colours.
    data[pixel * 4] = ((pixel % width) * 255) / (width - 1);
    data[pixel * 4 + 1] = next();
    data[pixel * 4 + 2] = (Math.floor(pixel / width) * 255) / (height - 1);
    data[pixel * 4 + 3] = 255;
  }
  return { width, height, data };
}

function colourCount(raster) {
  const colours = new Set();
  for (let at = 0; at < raster.data.length; at += 4) {
    colours.add((raster.data[at] << 16) | (raster.data[at + 1] << 8) | raster.data[at + 2]);
  }
  return colours.size;
}

test('a picture of many colours gets a palette of 256, and each pixel its nearest palette colour', () => {
  const raster = noisyRaster(64, 48);
  assert.ok(colourCount(raster) > 1000);
  const picture = cutToPalette(raster);
  assert.equal(picture.palette.length, MAX_COLOURS * 3);
  assert.equal(picture.indices.length, 64 * 48);
  // No dithering: each pixel is on the colour nearest to it, whatever its neighbours are.
  for (let pixel = 0; pixel < picture.indices.length; pixel += 1) {
    const [r, g, b] = raster.data.subarray(pixel * 4, pixel * 4 + 3);
    assert.equal(picture.indices[pixel], nearestColour(picture.palette, r, g, b), `pixel ${pixel}`);
  }
});

test('the same picture always gives the same palette and the same pixels', () => {
  const first = cutToPalette(noisyRaster(64, 48));
  const second = cutToPalette(noisyRaster(64, 48));
  assert.deepEqual(second.palette, first.palette);
  assert.deepEqual(second.indices, first.indices);
});

test('two pixels of one colour take the same palette colour wherever they are', () => {
  const raster = noisyRaster(40, 40, 7);
  raster.data.set([10, 200, 30, 255], 0);
  raster.data.set([10, 200, 30, 255], (40 * 40 - 1) * 4);
  const { indices } = cutToPalette(raster);
  assert.equal(indices[0], indices[40 * 40 - 1]);
});

test('a picture with 256 colours or fewer keeps each one exactly', () => {
  const raster = { width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4) };
  for (let pixel = 0; pixel < 256; pixel += 1) raster.data.set([pixel, 255 - pixel, (pixel * 7) % 256, 255], pixel * 4);
  assert.equal(colourCount(raster), 256);
  assert.deepEqual(paletteRaster(cutToPalette(raster)).data, raster.data);

  const flat = { width: 3, height: 2, data: new Uint8ClampedArray(3 * 2 * 4).fill(255) };
  const one = cutToPalette(flat);
  assert.deepEqual([...one.palette], [255, 255, 255]);
  assert.deepEqual(paletteRaster(one).data, flat.data);
});

test('a smaller palette holds at most the colours it is asked for', () => {
  const picture = cutToPalette(noisyRaster(32, 32), 16);
  assert.equal(picture.palette.length, 16 * 3);
  assert.ok(picture.indices.every((index) => index < 16));
});

test('a see-through pixel or a wrong palette size is refused', () => {
  const raster = noisyRaster(4, 4);
  raster.data[4 * 5 + 3] = 254;
  assert.throws(() => cutToPalette(raster), /pixel 5 is see-through/);
  for (const size of [0, 257, 1.5]) assert.throws(() => cutToPalette(noisyRaster(4, 4), size), /1 to 256 colours/);
  assert.throws(() => cutToPalette({ width: 2, height: 2, data: new Uint8ClampedArray(12) }), /not width x height/);
});

test('a tie for the nearest colour goes to the lower index', () => {
  const palette = Uint8Array.from([0, 0, 0, 20, 0, 0, 10, 0, 0]);
  assert.equal(nearestColour(palette, 10, 0, 0), 2);
  assert.equal(nearestColour(palette, 5, 0, 0), 0, '5 from black and 5 from 10, 0, 0');
});

test('src/palette.js imports nothing, so it has no Node or browser dependency', async () => {
  // Comments go first: a JSDoc type like import('./composite.js') loads nothing.
  const source = (await readFile(new URL('../src/palette.js', import.meta.url), 'utf8'))
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(source, /^\s*import\b|\brequire\(|\bimport\(/m);
  assert.doesNotMatch(source, /\b(document|window|process|Buffer|OffscreenCanvas|ImageData)\b/);
});

/** The chunks of a PNG file, as [type, body]. */
function chunks(bytes) {
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const out = [];
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    out.push([bytes.toString('latin1', at + 4, at + 8), bytes.subarray(at + 8, at + 8 + length)]);
    at += 12 + length;
  }
  return out;
}

test('encodePalettePng writes a PNG with a palette that readPng reads back to the same pixels', async () => {
  const picture = cutToPalette(noisyRaster(37, 23));
  const bytes = encodePalettePng(picture);
  const parts = chunks(bytes);
  assert.deepEqual(parts.map(([type]) => type), ['IHDR', 'PLTE', 'IDAT', 'IEND']);
  const header = parts[0][1];
  assert.deepEqual([header.readUInt32BE(0), header.readUInt32BE(4), ...header.subarray(8)], [37, 23, 8, 3, 0, 0, 0]);
  assert.equal(parts[1][1].length, picture.palette.length);
  // The rows are zlib data, each row filter type 0 then one index a pixel.
  const rows = inflateSync(parts[2][1]);
  assert.equal(rows.length, (37 + 1) * 23);
  for (let row = 0; row < 23; row += 1) assert.equal(rows[row * 38], 0);

  const dir = await mkdtemp(join(tmpdir(), 'agent-pfp-palette-'));
  try {
    const path = join(dir, 'picture.png');
    await writeFile(path, bytes);
    const read = await readPng(path);
    assert.deepEqual([read.width, read.height], [37, 23]);
    assert.deepEqual(Buffer.from(read.data), Buffer.from(paletteRaster(picture).data));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('encodePalettePng writes the same bytes for the same picture', () => {
  const raster = noisyRaster(30, 20);
  assert.ok(encodePalettePng(cutToPalette(raster)).equals(encodePalettePng(cutToPalette(noisyRaster(30, 20)))));
});

test('encodePalettePng refuses a palette, an index or a size that is wrong', () => {
  const good = { width: 2, height: 1, palette: Uint8Array.from([0, 0, 0, 255, 255, 255]), indices: Uint8Array.from([0, 1]) };
  assert.throws(() => encodePalettePng({ ...good, palette: new Uint8Array(0) }), /1 to 256 colours/);
  assert.throws(() => encodePalettePng({ ...good, palette: new Uint8Array(257 * 3) }), /1 to 256 colours/);
  assert.throws(() => encodePalettePng({ ...good, palette: new Uint8Array(4) }), /1 to 256 colours/);
  assert.throws(() => encodePalettePng({ ...good, indices: Uint8Array.from([0, 2]) }), /pixel 1 names colour 2 of a palette of 2/);
  assert.throws(() => encodePalettePng({ ...good, indices: Uint8Array.from([0]) }), /need 2 indices/);
  assert.throws(() => encodePalettePng({ ...good, width: 0 }), /positive integers/);
});
