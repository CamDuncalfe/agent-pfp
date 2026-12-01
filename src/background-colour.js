/**
 * A plain colour behind the character, picked with the colour input in the
 * swatch column. While a colour is on, it is drawn in place of the layer of
 * the background group (SWATCH_GROUP_ID), as a full-canvas layer of that one
 * colour, and compositeLayers stacks it with the other layers. The preview,
 * the small preview and Download all use that one picture.
 *
 * The background group keeps its pick while the colour is on, so the
 * address, the locks and the thumbnails work as before. Picking one of the
 * style's own backgrounds turns the colour off, the swatch that was picked
 * included. So do Reset, Randomize when the background isn't locked, and
 * opening another style.
 *
 * A colour is a string `#rrggbb` in lower case, the value of an
 * `<input type="color">`, or null when the colour is off.
 *
 * This module has no Node or browser dependencies.
 */
import { createRaster } from './composite.js';
import { resolveSelection } from './manifest.js';
import { swatchGroup } from './builder-layout.js';

/** The accessible name and tooltip of the colour input. */
export const COLOUR_INPUT_NAME = 'Background colour';

/**
 * The colour a value of the colour input stands for, in lower case, or null
 * when the value is not `#rrggbb`.
 * @param {unknown} value
 * @returns {string | null}
 */
export function readColour(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

/**
 * Whether the style offers the colour: it does when it has a background
 * group with swatches to pick from, because the colour input sits with them.
 * @param {import('./manifest.js').Manifest} manifest
 */
export function offersColour(manifest) {
  return swatchGroup(manifest) !== null;
}

/**
 * A full-canvas layer of one opaque colour.
 * @param {number} width
 * @param {number} height
 * @param {string} colour `#rrggbb`
 * @returns {import('./composite.js').Raster}
 */
export function colourLayer(width, height, colour) {
  const hex = readColour(colour);
  if (hex === null) throw new RangeError(`"${colour}" is not a colour like #rrggbb`);
  const red = parseInt(hex.slice(1, 3), 16);
  const green = parseInt(hex.slice(3, 5), 16);
  const blue = parseInt(hex.slice(5, 7), 16);
  const raster = createRaster(width, height);
  const { data } = raster;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = red;
    data[i + 1] = green;
    data[i + 2] = blue;
    data[i + 3] = 255;
  }
  return raster;
}

/**
 * The layers of the picture, bottom first: the layers resolveSelection
 * gives, with the background group's layer swapped for the colour while one
 * is on. The colour goes where the background group is in the manifest, also
 * when that group is optional and its pick is None. A style with no swatch
 * group, or a colour of null, gives resolveSelection's layers as they are.
 * @param {import('./manifest.js').Manifest} manifest
 * @param {import('./manifest.js').Selection} selection
 * @param {string | null} colour
 * @returns {({ group: import('./manifest.js').Group, option: import('./manifest.js').Option }
 *   | { group: import('./manifest.js').Group, colour: string })[]}
 */
export function pictureLayers(manifest, selection, colour) {
  const layers = resolveSelection(manifest, selection);
  const group = swatchGroup(manifest);
  const hex = readColour(colour);
  if (group === null || hex === null) return layers;
  const at = manifest.groups.indexOf(group);
  const out = layers.filter((layer) => layer.group !== group);
  // The first layer of a group drawn after the background's place.
  const before = out.findIndex((layer) => manifest.groups.indexOf(layer.group) > at);
  out.splice(before === -1 ? out.length : before, 0, { group, colour: hex });
  return out;
}

/**
 * The colour after Randomize: it stays while the background group is
 * locked, and goes off when Randomize may pick a new background.
 * @param {import('./manifest.js').Manifest} manifest
 * @param {string | null} colour
 * @param {Record<string, boolean>} locks
 * @returns {string | null}
 */
export function colourAfterRandomize(manifest, colour, locks) {
  const group = swatchGroup(manifest);
  if (group === null) return null;
  return locks[group.id] === true ? readColour(colour) : null;
}
