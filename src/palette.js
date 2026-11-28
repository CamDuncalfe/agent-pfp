/**
 * Cut an opaque picture to a palette of at most 256 colours, for a PNG with
 * a palette. bin/make-share-images.js writes web/card.png this way, so the
 * card stays small enough for every app a link is pasted into.
 *
 * The palette comes from the picture's own colours by a median cut. Each
 * colour is counted once per pixel. The cut starts with one box around all
 * of them and splits a box until there are as many boxes as colours allowed
 * or no box holds two colours. The box it splits is the one with the widest
 * range in one channel times the square root of its pixel count. It splits
 * on that channel at the pixel that has half the box's pixels on each side.
 * Each box gives the palette its pixel-weighted mean colour. Then each pixel
 * takes the palette colour nearest to it, by the sum of the squared channel
 * differences. Nothing is dithered. Each tie goes the same way every time,
 * so the same picture always gives the same palette and the same pixels.
 *
 * A picture with as many colours as the palette allows or fewer keeps each
 * of its colours exactly.
 *
 * This module has no Node or browser dependencies.
 */

/**
 * @typedef {{ width: number, height: number, palette: Uint8Array, indices: Uint8Array }} IndexedPicture
 *   `palette` holds red, green and blue for each colour, so it is three
 *   bytes per colour. `indices` holds one palette index per pixel, row by row.
 */

/** The most colours a PNG palette holds at 8 bits a pixel. */
export const MAX_COLOURS = 256;

const channelOf = (key, channel) => (key >>> (16 - channel * 8)) & 0xff;

/**
 * Cut an opaque raster to a palette.
 * @param {import('./composite.js').Raster} raster every pixel opaque
 * @param {number} [maxColours] 1 to 256
 * @returns {IndexedPicture}
 */
export function cutToPalette(raster, maxColours = MAX_COLOURS) {
  if (!Number.isInteger(maxColours) || maxColours < 1 || maxColours > MAX_COLOURS) {
    throw new RangeError(`a palette holds 1 to ${MAX_COLOURS} colours, not ${maxColours}`);
  }
  const { width, height, data } = raster;
  const pixels = width * height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || data.length !== pixels * 4) {
    throw new RangeError('the raster is not width x height pixels of four bytes');
  }

  // Count each colour.
  const counts = new Map();
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const at = pixel * 4;
    if (data[at + 3] !== 255) throw new RangeError(`pixel ${pixel} is see-through, and a palette here holds opaque colours only`);
    const key = (data[at] << 16) | (data[at + 1] << 8) | data[at + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const keys = Uint32Array.from(counts.keys()).sort();
  const weights = Float64Array.from(keys, (key) => counts.get(key));

  // Boxes are ranges of `order`, which holds indexes into `keys`.
  const order = Uint32Array.from(keys, (_, index) => index);
  const boxes = [makeBox(order, keys, weights, 0, keys.length)];
  while (boxes.length < maxColours) {
    let best = -1;
    let bestScore = 0;
    for (const [index, box] of boxes.entries()) {
      if (box.end - box.start < 2) continue;
      const score = box.range * Math.sqrt(box.weight);
      if (score > bestScore) {
        best = index;
        bestScore = score;
      }
    }
    if (best < 0) break;
    const [low, high] = splitBox(boxes[best], order, keys, weights);
    boxes.splice(best, 1, low, high);
  }

  const palette = new Uint8Array(boxes.length * 3);
  for (const [index, box] of boxes.entries()) {
    const sums = [0, 0, 0];
    for (let at = box.start; at < box.end; at += 1) {
      const key = keys[order[at]];
      for (let channel = 0; channel < 3; channel += 1) sums[channel] += channelOf(key, channel) * weights[order[at]];
    }
    for (let channel = 0; channel < 3; channel += 1) palette[index * 3 + channel] = Math.round(sums[channel] / box.weight);
  }

  // Each colour takes its nearest palette colour, once.
  const nearestOf = new Map();
  for (const key of keys) nearestOf.set(key, nearestColour(palette, channelOf(key, 0), channelOf(key, 1), channelOf(key, 2)));
  const indices = new Uint8Array(pixels);
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const at = pixel * 4;
    indices[pixel] = nearestOf.get((data[at] << 16) | (data[at + 1] << 8) | data[at + 2]);
  }
  return { width, height, palette, indices };
}

/**
 * The index of the palette colour nearest to a colour. A tie goes to the
 * lower index.
 * @param {Uint8Array} palette three bytes per colour
 * @param {number} red
 * @param {number} green
 * @param {number} blue
 */
export function nearestColour(palette, red, green, blue) {
  let best = 0;
  let bestDistance = Infinity;
  for (let index = 0; index * 3 < palette.length; index += 1) {
    const dr = palette[index * 3] - red;
    const dg = palette[index * 3 + 1] - green;
    const db = palette[index * 3 + 2] - blue;
    const distance = dr * dr + dg * dg + db * db;
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The pixels of a picture cut to a palette, as an opaque raster.
 * @param {IndexedPicture} picture
 * @returns {import('./composite.js').Raster}
 */
export function paletteRaster({ width, height, palette, indices }) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < indices.length; pixel += 1) {
    const from = indices[pixel] * 3;
    data[pixel * 4] = palette[from];
    data[pixel * 4 + 1] = palette[from + 1];
    data[pixel * 4 + 2] = palette[from + 2];
    data[pixel * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** A box around order[start..end): its pixel count and its widest channel. */
function makeBox(order, keys, weights, start, end) {
  const min = [255, 255, 255];
  const max = [0, 0, 0];
  let weight = 0;
  for (let at = start; at < end; at += 1) {
    const key = keys[order[at]];
    weight += weights[order[at]];
    for (let channel = 0; channel < 3; channel += 1) {
      const value = channelOf(key, channel);
      if (value < min[channel]) min[channel] = value;
      if (value > max[channel]) max[channel] = value;
    }
  }
  // A tie goes to red, then green.
  let channel = 0;
  for (let candidate = 1; candidate < 3; candidate += 1) {
    if (max[candidate] - min[candidate] > max[channel] - min[channel]) channel = candidate;
  }
  return { start, end, weight, channel, range: max[channel] - min[channel] };
}

/**
 * Split a box of two colours or more on its widest channel, at the pixel
 * that has half its pixels on each side. Each side keeps one colour at least.
 */
function splitBox(box, order, keys, weights) {
  const { start, end, channel } = box;
  const sorted = Array.from(order.subarray(start, end)).sort(
    (a, b) => channelOf(keys[a], channel) - channelOf(keys[b], channel) || keys[a] - keys[b],
  );
  order.set(sorted, start);
  let cut = end - 1;
  let below = 0;
  for (let at = start; at < end - 1; at += 1) {
    below += weights[order[at]];
    if (below >= box.weight / 2) {
      cut = at + 1;
      break;
    }
  }
  return [makeBox(order, keys, weights, start, cut), makeBox(order, keys, weights, cut, end)];
}
