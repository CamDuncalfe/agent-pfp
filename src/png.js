/**
 * PNG files to and from rasters. Node only: the builder page reads pixels
 * through a canvas instead.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { PNG } from 'pngjs';

/**
 * @param {string | URL} path
 * @returns {Promise<import('./composite.js').Raster>}
 */
export async function readPng(path) {
  const png = PNG.sync.read(await readFile(path));
  return {
    width: png.width,
    height: png.height,
    data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length),
  };
}

/**
 * The bytes of a PNG file of a raster.
 * @param {import('./composite.js').Raster} raster
 * @returns {Buffer}
 */
export function encodePng(raster) {
  const png = new PNG({ width: raster.width, height: raster.height });
  png.data.set(raster.data);
  return PNG.sync.write(png);
}

/** The CRC-32 of PNG chunks, with its table made once. */
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'latin1');
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The bytes of a PNG file with a palette (colour type 3, 8 bits a pixel)
 * of a picture from cutToPalette in src/palette.js. Every pixel is opaque,
 * so the file has no tRNS chunk. Each row has filter type 0, and the rows
 * are compressed with Node's own zlib at level 9.
 * @param {import('./palette.js').IndexedPicture} picture
 * @returns {Buffer}
 */
export function encodePalettePng({ width, height, palette, indices }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError('a picture\'s width and height must be positive integers');
  }
  const colours = palette.length / 3;
  if (!Number.isInteger(colours) || colours < 1 || colours > 256) {
    throw new RangeError(`a palette holds 1 to 256 colours of three bytes, not ${palette.length} bytes`);
  }
  if (indices.length !== width * height) throw new RangeError(`${width} x ${height} pixels need ${width * height} indices, not ${indices.length}`);
  const rows = Buffer.alloc((width + 1) * height);
  for (let row = 0; row < height; row += 1) {
    // The first byte of each row is its filter type, 0.
    for (let x = 0; x < width; x += 1) {
      const index = indices[row * width + x];
      if (index >= colours) throw new RangeError(`pixel ${row * width + x} names colour ${index} of a palette of ${colours}`);
      rows[row * (width + 1) + 1 + x] = index;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits a pixel
  header[9] = 3; // colour type: palette
  // compression, filter method and interlace stay 0
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('PLTE', Buffer.from(palette.buffer, palette.byteOffset, palette.length)),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * @param {string | URL} path
 * @param {import('./composite.js').Raster} raster
 */
export async function writePng(path, raster) {
  await writeFile(path, encodePng(raster));
}
