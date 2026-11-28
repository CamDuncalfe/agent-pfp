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
 * Exit code 0: each picture is written. 2: an index, a manifest or a layer
 * could not be read.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';

import { baseLayers, basePicture } from '../src/builder-layout.js';
import { resolveLayerUrl, validateManifest } from '../src/manifest.js';
import { readPng } from '../src/png.js';
import { resolveManifestUrl, resolveTileUrl, validateStyleIndex } from '../src/styles.js';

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

/**
 * Write the tile picture of each style in the indexes that names one.
 * @param {string[]} indexPaths
 * @returns {Promise<string[]>} the paths written
 */
export async function writeTiles(indexPaths) {
  const written = [];
  for (const indexPath of indexPaths) {
    for (const style of await tileStyles(indexPath)) {
      await writeFile(style.tilePath, encodeTile(await drawTile(style.manifestPath)));
      written.push(style.tilePath);
    }
  }
  return written;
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
