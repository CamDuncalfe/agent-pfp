#!/usr/bin/env node
/**
 * Draw the share card and the browser icons from the layers in styles/.
 *
 * Usage: node bin/make-share-images.js   (run it from the repository root, or use npm run share-images)
 *
 * It writes web/card.png, web/icon-16.png, web/icon-32.png and
 * web/apple-touch-icon.png. src/brand.js says what goes in them and
 * src/share.js draws them. The card is cut to a palette of 256 colours by
 * cutToPalette in src/palette.js and written as a PNG with a palette, so it
 * stays under 300,000 bytes. The icons are written in full colour. Run it again after a layer they use changes, and
 * commit the four files: a test fails when they don't match the layers.
 *
 * Exit code 0: the four files are written. 1: a pick, a style or a layer is
 * wrong, a style file leads outside the repository, web/ or one of the four
 * paths is a symlink or not a file, or a file can't be replaced. Then the
 * four files stay as they were.
 */
import { readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { requireFile } from './build-site.js';
import { CARD } from '../src/brand.js';
import { resolveLayerUrl, validateManifest } from '../src/manifest.js';
import { cutToPalette } from '../src/palette.js';
import { encodePalettePng, encodePng, readPng } from '../src/png.js';
import { replaceFiles } from '../src/replace-files.js';
import { drawCard, drawIcons } from '../src/share.js';
import { resolveManifestUrl, styleMismatch, validateStyleIndex } from '../src/styles.js';

export const STYLE_INDEX = 'styles/index.json';

/**
 * A reader for the styles that styles/index.json lists, through the path
 * rules the builder page uses. Each style is read once. The index, each
 * manifest and each layer has to be a file inside the repository once its
 * symlinks are followed, as in the site build, so no picture takes in a
 * file from outside.
 * @param {string} root the repository folder
 * @returns {import('../src/share.js').OpenStyle}
 */
export function styleReader(root) {
  const indexPath = join(root, ...STYLE_INDEX.split('/'));
  const indexUrl = pathToFileURL(indexPath);
  let index;
  const opened = new Map();
  return async (styleId) => {
    index ??= (async () => {
      const realRoot = await realpath(root);
      await requireFile(realRoot, indexPath, 'the style index');
      const parsed = JSON.parse(await readFile(indexUrl, 'utf8'));
      const result = validateStyleIndex(parsed);
      if (!result.ok) throw new Error(`${STYLE_INDEX} is not a valid style index: ${result.errors.join('; ')}`);
      return { parsed, realRoot };
    })();
    if (!opened.has(styleId)) {
      opened.set(
        styleId,
        index.then(async ({ parsed, realRoot }) => {
          const entry = parsed.styles.find((candidate) => candidate.id === styleId);
          if (!entry) throw new Error(`${STYLE_INDEX} lists no style "${styleId}"`);
          const manifestUrl = resolveManifestUrl(entry, indexUrl);
          const manifestPath = fileURLToPath(manifestUrl);
          await requireFile(realRoot, manifestPath, 'the manifest');
          const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));
          const result = validateManifest(manifest);
          if (!result.ok) throw new Error(`${manifestPath} is not a valid manifest: ${result.errors.join('; ')}`);
          const mismatch = styleMismatch(entry, manifest);
          if (mismatch) throw new Error(`${manifestPath}: ${mismatch}`);
          const loadLayer = async (option) => {
            const layerUrl = resolveLayerUrl(option.src, manifestUrl);
            await requireFile(realRoot, fileURLToPath(layerUrl), `layer ${option.src}`);
            return readPng(layerUrl);
          };
          return { manifest, loadLayer };
        }),
      );
    }
    return opened.get(styleId);
  };
}

/**
 * @typedef {{ file: string, raster: import('../src/composite.js').Raster, palette?: boolean }} ShareImage
 *   `palette` says the picture is cut to a palette and written as a PNG with one
 */

/**
 * The bytes of a picture's file: a PNG with a palette when `palette` is set,
 * else a PNG in full colour.
 * @param {ShareImage} image
 * @returns {Buffer}
 */
export function shareImageBytes({ raster, palette }) {
  return palette ? encodePalettePng(cutToPalette(raster)) : encodePng(raster);
}

/**
 * Draw the four pictures. Nothing is written.
 * @param {{ root: string, picks?: readonly import('../src/brand.js').CardPick[] }} options
 *   `picks` defaults to the card's picks in src/brand.js
 * @returns {Promise<ShareImage[]>} the card first, then the icons, each with
 *   its path from the root. The card's raster is in full colour, before the
 *   cut to its palette.
 */
export async function makeShareImages({ root, picks }) {
  const openStyle = styleReader(root);
  const card = await drawCard(openStyle, picks);
  const icons = await drawIcons(openStyle);
  return [{ file: CARD.file, raster: card, palette: true }, ...icons];
}

/**
 * Write the pictures under the root, all of them or none, through
 * replaceFiles in src/replace-files.js, the one write path the tile script
 * uses too. It refuses a symlinked folder or path, something other than a
 * file at a path, and a folder outside the root, and writes each picture to
 * a new file that it renames into place.
 * @param {string} root the repository folder
 * @param {ShareImage[]} images
 * @param {{ rename?: typeof import('node:fs/promises').rename }} [io] a test passes a rename that fails
 */
export async function writeShareImages(root, images, io) {
  const files = images.map((image) => ({ path: join(root, ...image.file.split('/')), bytes: shareImageBytes(image), root }));
  await replaceFiles(files, io);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) {
    console.error('Usage: node bin/make-share-images.js   (run it from the repository root)');
    process.exit(1);
  }
  const root = process.cwd();
  let images;
  try {
    images = await makeShareImages({ root });
    await writeShareImages(root, images);
  } catch (error) {
    console.error(`Share images not made: ${error.message}`);
    process.exit(1);
  }
  for (const { file, raster, palette } of images) {
    console.log(`Wrote ${file} (${raster.width} x ${raster.height}${palette ? ', with a palette' : ''}).`);
  }
}
