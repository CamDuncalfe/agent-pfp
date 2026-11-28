/**
 * What a pasted link to the site shows: the share tags in the page heads,
 * and the share card and browser icons drawn from the layers. The values
 * come from src/brand.js. bin/make-share-images.js writes the pictures and
 * bin/build-site.js writes the tags into the entry page.
 *
 * The pictures are drawn the way the builder draws one: resolveSelection
 * turns a pick into layers, compositeLayers stacks them at full size and
 * scaleDown makes the finished picture smaller. Nothing else is drawn.
 *
 * This module has no Node or browser dependencies.
 */
import { CARD, CARD_PICKS, DESCRIPTION, ICON, SHARE_TITLE, SITE_URL } from './brand.js';
import { defaultSelection } from './builder-layout.js';
import { compositeLayers, createRaster } from './composite.js';
import { hasOneChoice, resolveSelection } from './manifest.js';
import { scaleDown } from './scale.js';

/**
 * @typedef {import('./manifest.js').Manifest} Manifest
 * @typedef {import('./manifest.js').Option} Option
 * @typedef {import('./composite.js').Raster} Raster
 * @typedef {import('./brand.js').CardPick} CardPick
 * @typedef {(styleId: string) => Promise<{ manifest: Manifest, loadLayer: (option: Option) => Promise<Raster> }>} OpenStyle
 *   reads a style from the style index: its checked manifest and a way to read each option's layer
 */

/** The card's absolute address, the one a pasted link loads. */
export const CARD_URL = new URL(CARD.file, SITE_URL).href;

/**
 * The height of a card rectangle: its width times 1.05, so it has the
 * shape of a 300 x 315 cell.
 * @param {number} width
 */
export function rectHeight(width) {
  return (width * 21) / 20;
}

/**
 * The full rectangle of a pick, checked against the style's canvas.
 * Throws when it is not whole pixels or leaves the canvas.
 * @param {CardPick} pick
 * @param {Manifest} manifest
 * @param {string} where names the cell in an error message
 */
export function pickRect(pick, manifest, where) {
  const { x, y, width } = pick.rect;
  const height = rectHeight(width);
  const { width: canvasWidth, height: canvasHeight } = manifest.canvas;
  if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width <= 0) {
    throw new RangeError(`${where}: the rectangle ${x}, ${y}, ${width} is not whole pixels with a height of width x 1.05`);
  }
  if (x + width > canvasWidth || y + height > canvasHeight) {
    throw new RangeError(
      `${where}: the rectangle ${x}, ${y}, ${width} x ${height} leaves the ${canvasWidth}x${canvasHeight} canvas`,
    );
  }
  return { x, y, width, height };
}

/**
 * The whole selection of a pick. A group the pick leaves out keeps its one
 * option when it has one choice, like `character`. Throws when the pick
 * leaves out any other group, or names a group or an option the style
 * doesn't have.
 * @param {CardPick} pick
 * @param {Manifest} manifest
 * @param {string} where names the cell in an error message
 */
export function pickSelection(pick, manifest, where) {
  const selection = {};
  for (const group of manifest.groups) {
    if (Object.hasOwn(pick.selection, group.id)) continue;
    if (!hasOneChoice(group)) throw new Error(`${where}: the pick doesn't say what to use in group "${group.id}"`);
    selection[group.id] = group.options[0].id;
  }
  Object.assign(selection, pick.selection);
  try {
    resolveSelection(manifest, selection);
  } catch (error) {
    throw new Error(`${where}: ${error.message} in style "${manifest.style}"`);
  }
  return selection;
}

/**
 * The finished picture of a selection at canvas size, stacked with
 * compositeLayers as the builder stacks it.
 * @param {Manifest} manifest
 * @param {Record<string, string | null>} selection
 * @param {(option: Option) => Promise<Raster>} loadLayer
 */
export async function finishedPicture(manifest, selection, loadLayer) {
  const layers = await Promise.all(resolveSelection(manifest, selection).map(({ option }) => loadLayer(option)));
  return compositeLayers(manifest.canvas.width, manifest.canvas.height, layers);
}

/** Copy a raster into a bigger one with its top left corner at x, y. */
function place(target, raster, x, y) {
  for (let row = 0; row < raster.height; row += 1) {
    const from = row * raster.width * 4;
    target.data.set(raster.data.subarray(from, from + raster.width * 4), ((y + row) * target.width + x) * 4);
  }
}

/**
 * Draw the share card.
 * @param {OpenStyle} openStyle
 * @param {readonly CardPick[]} [picks] one per cell, top row left to right
 * @returns {Promise<Raster>}
 */
export async function drawCard(openStyle, picks = CARD_PICKS) {
  const cells = CARD.columns * CARD.rows;
  if (picks.length !== cells) throw new Error(`the card has ${cells} cells and ${picks.length} picks`);
  if (CARD.columns * CARD.cellWidth !== CARD.width || CARD.rows * CARD.cellHeight !== CARD.height) {
    throw new Error(`${CARD.columns} x ${CARD.rows} cells of ${CARD.cellWidth} x ${CARD.cellHeight} don't fill ${CARD.width} x ${CARD.height}`);
  }
  // Check each pick before any layer is read, so a wrong pick fails fast.
  const styles = [];
  for (const [index, pick] of picks.entries()) {
    const where = `card cell ${index + 1} (${pick.style})`;
    const style = await openStyle(pick.style);
    styles.push({ style, selection: pickSelection(pick, style.manifest, where), rect: pickRect(pick, style.manifest, where) });
  }
  const card = createRaster(CARD.width, CARD.height);
  for (const [index, { style, selection, rect }] of styles.entries()) {
    const picture = await finishedPicture(style.manifest, selection, style.loadLayer);
    const cell = scaleDown(picture, CARD.cellWidth, CARD.cellHeight, rect);
    place(card, cell, (index % CARD.columns) * CARD.cellWidth, Math.floor(index / CARD.columns) * CARD.cellHeight);
  }
  return card;
}

/**
 * The icon's selection: the style's opening picture with nothing in the
 * groups ICON.without names. Throws when the style lacks one of them.
 * @param {Manifest} manifest the manifest of ICON.style
 */
export function iconSelection(manifest) {
  const selection = defaultSelection(manifest);
  for (const group of ICON.without) {
    if (!Object.hasOwn(selection, group)) throw new Error(`the icon's style "${ICON.style}" has no group "${group}"`);
    selection[group] = null;
  }
  return selection;
}

/**
 * Draw the browser icons: the alien's opening picture with nothing in the
 * groups ICON.without names, cut to ICON.square and scaled to each size.
 * @param {OpenStyle} openStyle
 * @returns {Promise<{ file: string, raster: Raster }[]>}
 */
export async function drawIcons(openStyle) {
  const { manifest, loadLayer } = await openStyle(ICON.style);
  const selection = iconSelection(manifest);
  const { x, y, size } = ICON.square;
  const square = { x, y, width: size, height: size };
  if (
    ![x, y, size].every(Number.isInteger) ||
    x < 0 ||
    y < 0 ||
    size <= 0 ||
    x + size > manifest.canvas.width ||
    y + size > manifest.canvas.height
  ) {
    throw new RangeError(
      `the icon's square ${x}, ${y}, ${size} is not whole pixels inside the ${manifest.canvas.width}x${manifest.canvas.height} canvas`,
    );
  }
  const picture = await finishedPicture(manifest, selection, loadLayer);
  return ICON.files.map(({ file, size: target }) => ({ file, raster: scaleDown(picture, target, target, square) }));
}

/** Text safe in an HTML attribute. */
function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
}

/**
 * The tags that make a pasted link show a title, a description and the
 * card, and give the browser its icons. Icon links are relative to the
 * page, so they work from a sub-path.
 * @param {string} pageFolder the page's folder from the site root: '' for
 *   the entry page, 'web/' for the builder page
 * @returns {string[]} one tag per entry
 */
export function shareTags(pageFolder) {
  const href = (file) => {
    if (!file.startsWith(pageFolder)) throw new Error(`${file} is not under ${pageFolder}`);
    return file.slice(pageFolder.length);
  };
  const meta = (attribute, key, value) => `<meta ${attribute}="${key}" content="${escapeHtml(value)}" />`;
  return [
    meta('name', 'description', DESCRIPTION),
    meta('property', 'og:title', SHARE_TITLE),
    meta('property', 'og:description', DESCRIPTION),
    meta('property', 'og:type', 'website'),
    meta('property', 'og:url', SITE_URL),
    meta('property', 'og:image', CARD_URL),
    meta('property', 'og:image:width', CARD.width),
    meta('property', 'og:image:height', CARD.height),
    meta('property', 'og:image:alt', CARD.alt),
    meta('name', 'twitter:card', 'summary_large_image'),
    ...ICON.files.map(
      ({ file, size, rel }) => `<link rel="${rel}" type="image/png" sizes="${size}x${size}" href="${escapeHtml(href(file))}" />`,
    ),
  ];
}
