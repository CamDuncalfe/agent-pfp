/**
 * The plain colour a user can pick for the background (rule 4's one
 * exception). The colour is one full-canvas layer, drawn in place of the
 * background group's layer and below every other layer, and
 * compositeLayers stacks it with the others.
 *
 * On the page the colour is one more swatch in the background's radio
 * group, the plain colour tile, with a colour input next to the swatches.
 * - Picking a colour in the input checks the plain colour tile. Only the
 *   input's change event counts, so opening the picker and closing it
 *   without a pick leaves the picture as it was.
 * - Checking the plain colour tile draws the input's colour, so the same
 *   colour comes back after one of the style's backgrounds, and black, the
 *   input's first colour, can be picked too.
 * - Checking one of the style's backgrounds turns the colour off.
 *
 * While the colour is on, the selection keeps the background the user had
 * picked before (selectionBackground), so the address, the thumbnails and
 * the file name read a real option.
 *
 * The background stays when the user opens another style. The page hands
 * what the style on screen shows to backgroundToCarry before it clears it,
 * and asks carriedBackground what the next style opens with: the same
 * background when that style has one with the same id, the same colour in
 * the input, and the plain colour tile checked when it was.
 *
 * This module has no Node or browser dependencies.
 */
import { createRaster } from './composite.js';
import { resolveSelection } from './manifest.js';
import { SWATCH_GROUP_ID, swatchGroup } from './builder-layout.js';

/** The radio value of the plain colour tile. An option id has no colon, so no option has it. */
export const COLOUR_VALUE = 'colour:plain';

/** The name of the colour input. A group id has no colon, so no group's tiles share it. */
export const COLOUR_INPUT_NAME = 'background:colour';

/** The colour the input starts with. */
export const START_COLOUR = '#000000';

/** The plain colour tile's name, for a screen reader and the tooltip. */
export const COLOUR_TILE_LABEL = 'Plain colour';

/** The colour input's name, for a screen reader and the tooltip. */
export const COLOUR_INPUT_LABEL = 'Pick a colour';

/**
 * The red, green and blue of a colour written `#rrggbb`, the way a colour
 * input gives it. Null for anything else.
 * @param {unknown} value
 * @returns {{ red: number, green: number, blue: number } | null}
 */
export function parseColour(value) {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) return null;
  return {
    red: Number.parseInt(value.slice(1, 3), 16),
    green: Number.parseInt(value.slice(3, 5), 16),
    blue: Number.parseInt(value.slice(5, 7), 16),
  };
}

/**
 * One opaque full-canvas layer of a plain colour.
 * @param {number} width
 * @param {number} height
 * @param {string} colour `#rrggbb`
 * @returns {import('./composite.js').Raster}
 */
export function colourLayer(width, height, colour) {
  const rgb = parseColour(colour);
  if (!rgb) throw new TypeError(`"${colour}" is not a colour written #rrggbb`);
  const raster = createRaster(width, height);
  const { data } = raster;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb.red;
    data[i + 1] = rgb.green;
    data[i + 2] = rgb.blue;
    data[i + 3] = 255;
  }
  return raster;
}

/**
 * The colour the picture draws: the input's colour while the plain colour
 * tile is checked, else null. An input value that isn't a colour draws none.
 * @param {string | undefined} pickedValue the value of the background's checked tile
 * @param {string} inputValue the colour input's value
 * @returns {string | null}
 */
export function pickedColour(pickedValue, inputValue) {
  if (pickedValue !== COLOUR_VALUE || !parseColour(inputValue)) return null;
  return inputValue.toLowerCase();
}

/**
 * The background value to remember for the next read: the picked tile's
 * value when it is one of the style's backgrounds, else the one remembered
 * before. The plain colour tile and no checked tile keep the old one.
 * @param {string | undefined} before the background value remembered so far
 * @param {string | undefined} pickedValue the value of the background's checked tile
 * @returns {string | undefined}
 */
export function nextBackgroundBefore(before, pickedValue) {
  return pickedValue === undefined || pickedValue === COLOUR_VALUE ? before : pickedValue;
}

/**
 * The background the selection holds: the picked tile's value, or while the
 * plain colour tile is checked, the background picked before it.
 * @param {string | undefined} pickedValue the value of the background's checked tile
 * @param {string | undefined} before the background value picked before the colour
 * @returns {string | undefined}
 */
export function selectionBackground(pickedValue, before) {
  return pickedValue === COLOUR_VALUE ? before : pickedValue;
}

/**
 * The layers of the picture, bottom first. Without a colour they are
 * resolveSelection's. With one, the colour comes first and the background
 * group's layer is left out, wherever the manifest puts that group, so the
 * colour is behind every other layer.
 * @param {import('./manifest.js').Manifest} manifest
 * @param {import('./manifest.js').Selection} selection
 * @param {string | null} colour `#rrggbb`, or null for none
 * @returns {({ colour: string } | { group: import('./manifest.js').Group, option: import('./manifest.js').Option })[]}
 */
export function pictureLayers(manifest, selection, colour) {
  const layers = resolveSelection(manifest, selection);
  if (colour === null) return layers;
  if (!parseColour(colour)) throw new TypeError(`"${colour}" is not a colour written #rrggbb`);
  return [{ colour }, ...layers.filter(({ group }) => group.id !== SWATCH_GROUP_ID)];
}

/**
 * Whether Randomize keeps the colour: only while the background is locked.
 * Randomize picks one of the style's backgrounds otherwise.
 * @param {Record<string, boolean>} locks
 */
export function randomizeKeepsColour(locks) {
  return locks[SWATCH_GROUP_ID] === true;
}

/**
 * The background a style on screen hands to the next style the user opens.
 * @typedef {object} CarriedBackground
 * @property {string | undefined} background the id of the style background the selection holds
 * @property {string} colour the colour input's colour, `#rrggbb`
 * @property {boolean} colourOn whether the plain colour tile is checked
 */

/**
 * What to carry from the style on screen: the background the selection
 * holds, the colour input's colour and whether the picture draws it. An
 * input value that isn't a colour carries the input's first colour.
 * @param {string | undefined} pickedValue the value of the background's checked tile
 * @param {string | undefined} before the background value picked before the colour
 * @param {unknown} inputValue the colour input's value
 * @returns {CarriedBackground}
 */
export function backgroundToCarry(pickedValue, before, inputValue) {
  const colour = parseColour(inputValue) ? /** @type {string} */ (inputValue).toLowerCase() : START_COLOUR;
  return {
    background: selectionBackground(pickedValue, before),
    colour,
    colourOn: pickedValue === COLOUR_VALUE && parseColour(inputValue) !== null,
  };
}

/**
 * What a style opens with after another one. `background` is the id of the
 * style background to check: the carried one when the style has a
 * background with that id, and the style's first background when it
 * hasn't, so a plain colour that carries over always sits on one of the
 * style's own backgrounds. The colour and the plain colour tile carry over
 * as they were. A style with no swatches, or nothing carried, opens the
 * way a first style does, with `background` undefined.
 * @param {import('./manifest.js').Manifest} manifest the style that opens
 * @param {CarriedBackground | null} carried from backgroundToCarry, or null when no style was on screen before
 * @returns {CarriedBackground}
 */
export function carriedBackground(manifest, carried) {
  const group = swatchGroup(manifest);
  if (!group || !carried) return { background: undefined, colour: START_COLOUR, colourOn: false };
  const has = group.options.some((option) => option.id === carried.background);
  return {
    background: has ? carried.background : group.options[0].id,
    colour: parseColour(carried.colour) ? carried.colour.toLowerCase() : START_COLOUR,
    colourOn: carried.colourOn === true && parseColour(carried.colour) !== null,
  };
}
