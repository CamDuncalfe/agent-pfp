#!/usr/bin/env node
/**
 * Write the picture on each style's tile in the Character tab.
 *
 * Usage: node bin/make-tiles.js [path/to/index.json ...]   (styles/index.json when none is given)
 *
 * For each style in the index that has a `tile` path, it draws the picture
 * the style opens with from the style's layers (basePicture in
 * src/builder-layout.js) and writes it as a PNG at that path. The builder
 * page shows that file on the style's tile, so it never loads a style's
 * layers to draw its tile. A test in test/tiles.test.js fails when a
 * picture no longer matches its layers: run this script again then.
 *
 * It writes nothing when a tile path is another style's tile, a file a
 * style is drawn from, a symlink, or leads outside the folder the index's
 * paths are relative to (planTiles).
 *
 * Exit code 0: each picture is written. 2: an index, a manifest or a layer
 * could not be read, or a tile path was refused, and no file was written.
 */
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';

import { baseLayers, basePicture } from '../src/builder-layout.js';
import { resolveLayerUrl, validateManifest } from '../src/manifest.js';
import { readPng } from '../src/png.js';
import { replaceFiles } from '../src/replace-files.js';
import {
  comingSoonEntries,
  resolveManifestUrl,
  resolvePictureUrl,
  resolveTileUrl,
  styleRootUrl,
  validateStyleIndex,
} from '../src/styles.js';

export const DEFAULT_INDEX = 'styles/index.json';

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

/**
 * The styles of an index that name a tile picture, with the file paths of
 * their manifest and their picture, found by the page's path rules.
 * @param {string} indexPath
 * @returns {Promise<{ id: string, manifestPath: string, tilePath: string }[]>}
 */
export async function tileStyles(indexPath) {
  const index = await readJson(indexPath);
  const result = validateStyleIndex(index);
  if (!result.ok) throw new Error(`${indexPath} is not a valid style index: ${result.errors.join('; ')}`);
  const indexUrl = pathToFileURL(resolve(indexPath));
  return index.styles
    .filter((entry) => entry.tile !== undefined)
    .map((entry) => ({
      id: entry.id,
      manifestPath: fileURLToPath(resolveManifestUrl(entry, indexUrl)),
      tilePath: fileURLToPath(resolveTileUrl(entry, indexUrl)),
    }));
}

/**
 * The picture a style's tile shows, drawn from its layers.
 * @param {string} manifestPath
 * @returns {Promise<import('../src/composite.js').Raster>}
 */
export async function drawTile(manifestPath) {
  const manifest = await readJson(manifestPath);
  const result = validateManifest(manifest);
  if (!result.ok) throw new Error(`${manifestPath} is not a valid manifest: ${result.errors.join('; ')}`);
  const manifestUrl = pathToFileURL(manifestPath);
  // Only the layers of the opening picture are read.
  const pixels = new Map();
  for (const { option } of baseLayers(manifest)) {
    pixels.set(option.src, await readPng(fileURLToPath(resolveLayerUrl(option.src, manifestUrl))));
  }
  return basePicture(manifest, (src) => pixels.get(src));
}

/**
 * What is wrong with a style's tile picture: null when the file holds the
 * picture its layers draw, else why not.
 * @param {{ manifestPath: string, tilePath: string }} style
 * @returns {Promise<string | null>}
 */
export async function tileProblem({ manifestPath, tilePath }) {
  let stored;
  try {
    stored = await readPng(tilePath);
  } catch (error) {
    return `${tilePath} could not be read (${error.message})`;
  }
  const drawn = await drawTile(manifestPath);
  if (stored.width !== drawn.width || stored.height !== drawn.height) {
    return `${tilePath} is ${stored.width}x${stored.height}, its layers draw ${drawn.width}x${drawn.height}`;
  }
  for (let at = 0; at < drawn.data.length; at += 1) {
    if (stored.data[at] !== drawn.data[at]) {
      const pixel = Math.floor(at / 4);
      return `${tilePath} differs from its layers at ${pixel % drawn.width},${Math.floor(pixel / drawn.width)}`;
    }
  }
  return null;
}

/**
 * A tile picture as a PNG file. An opaque picture, which is what a style
 * with an opaque canvas draws, is saved without its alpha channel, so the
 * file is a quarter smaller and reads back as the same pixels.
 * @param {import('../src/composite.js').Raster} raster
 * @returns {Buffer}
 */
export function encodeTile(raster) {
  const png = new PNG({ width: raster.width, height: raster.height });
  png.data.set(raster.data);
  let opaque = true;
  for (let at = 3; at < raster.data.length; at += 4) {
    if (raster.data[at] !== 255) {
      opaque = false;
      break;
    }
  }
  return PNG.sync.write(png, { colorType: opaque ? 2 : 6 });
}

/** Whether `path` is inside the folder `root`, both real paths. */
function isInside(root, path) {
  const rel = relative(root, path);
  return rel !== '' && !isAbsolute(rel) && !rel.split(sep).includes('..');
}

/** The real path of a file, or of where it would go when it doesn't exist yet. */
async function realTarget(path) {
  try {
    return await realpath(path);
  } catch {
    return join(await realpath(dirname(path)), basename(path));
  }
}

/** Each file an index's styles are drawn from: their manifests and layers, and its coming-soon pictures. */
async function artworkFiles(indexPath) {
  const index = await readJson(indexPath);
  const indexUrl = pathToFileURL(resolve(indexPath));
  const files = [];
  for (const entry of index.styles) {
    const manifestUrl = resolveManifestUrl(entry, indexUrl);
    files.push(fileURLToPath(manifestUrl));
    const manifest = await readJson(fileURLToPath(manifestUrl));
    for (const group of manifest.groups) {
      for (const option of group.options) files.push(fileURLToPath(resolveLayerUrl(option.src, manifestUrl)));
    }
  }
  for (const entry of comingSoonEntries(index)) files.push(fileURLToPath(resolvePictureUrl(entry, indexUrl)));
  return files;
}

/**
 * The tile pictures the indexes name, checked before any is written. It
 * throws, and nothing is written, when a tile path:
 * - is the path of another style's tile picture,
 * - is a manifest, a layer or a coming-soon picture of one of the indexes,
 * - is a symlink, or is not a file,
 * - or leads outside the folder its index's paths are relative to, once
 *   each symlink on its way is followed.
 * A tile path that is a hard link to another file is let through: the write
 * replaces the tile path's entry, and the other file keeps its bytes.
 * @param {string[]} indexPaths
 * @returns {Promise<{ id: string, manifestPath: string, tilePath: string, root: string }[]>}
 *   `root` is the real folder the tile has to stay in
 */
export async function planTiles(indexPaths) {
  const styles = [];
  const artwork = new Map();
  for (const indexPath of indexPaths) {
    const root = await realpath(fileURLToPath(styleRootUrl(pathToFileURL(resolve(indexPath)))));
    for (const file of await artworkFiles(indexPath)) artwork.set(await realTarget(file), file);
    for (const style of await tileStyles(indexPath)) styles.push({ ...style, root });
  }
  const taken = new Map();
  for (const style of styles) {
    const { id, tilePath, root } = style;
    let target;
    try {
      target = await realTarget(tilePath);
    } catch {
      throw new Error(`the tile picture of "${id}", ${tilePath}, is in a folder that is missing`);
    }
    if (!isInside(root, target)) throw new Error(`the tile picture of "${id}", ${tilePath}, leads to ${target}, which is outside ${root}`);
    const info = await lstat(tilePath).catch(() => null);
    if (info?.isSymbolicLink()) throw new Error(`the tile picture of "${id}", ${tilePath}, is a symlink`);
    if (info && !info.isFile()) throw new Error(`the tile picture of "${id}", ${tilePath}, is not a file`);
    if (artwork.has(target)) throw new Error(`the tile picture of "${id}", ${tilePath}, is ${artwork.get(target)}, which a style is drawn from`);
    if (taken.has(target)) throw new Error(`the tile picture of "${id}", ${tilePath}, is also the tile picture of "${taken.get(target)}"`);
    taken.set(target, id);
  }
  return styles;
}

/**
 * Write the tile picture of each style in the indexes that names one. Each
 * path is checked (planTiles) and each picture is drawn before the first
 * file is written. The pictures are written through replaceFiles in
 * src/replace-files.js, the share script's write path: all or none, each to
 * a new file renamed into place, so a file at a tile path is replaced and
 * never written into, a hard link to a layer included.
 * @param {string[]} indexPaths
 * @param {Parameters<typeof replaceFiles>[1]} [io] a test passes a step that runs before a rename
 * @returns {Promise<string[]>} the paths written
 */
export async function writeTiles(indexPaths, io) {
  const styles = await planTiles(indexPaths);
  const files = [];
  for (const style of styles) files.push({ path: style.tilePath, bytes: encodeTile(await drawTile(style.manifestPath)), root: style.root });
  await replaceFiles(files, io);
  return styles.map((style) => style.tilePath);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const indexPaths = process.argv.length > 2 ? process.argv.slice(2) : [DEFAULT_INDEX];
  try {
    const written = await writeTiles(indexPaths);
    for (const path of written) console.log(`Wrote ${path}`);
    console.log(`Tile pictures written: ${written.length}.`);
  } catch (error) {
    console.error(`Tile pictures not written: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}
