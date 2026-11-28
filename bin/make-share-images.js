#!/usr/bin/env node
/**
 * Draw the share card and the browser icons from the layers in styles/.
 *
 * Usage: node bin/make-share-images.js   (run it from the repository root, or use npm run share-images)
 *
 * It writes web/card.png, web/icon-16.png, web/icon-32.png and
 * web/apple-touch-icon.png. src/brand.js says what goes in them and
 * src/share.js draws them. Run it again after a layer they use changes, and
 * commit the four files: a test fails when they don't match the layers.
 *
 * Exit code 0: the four files are written. 1: a pick, a style or a layer is
 * wrong, or web/ or one of the four paths is a symlink, and no file is
 * written.
 */
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CARD } from '../src/brand.js';
import { resolveLayerUrl, validateManifest } from '../src/manifest.js';
import { encodePng, readPng } from '../src/png.js';
import { drawCard, drawIcons } from '../src/share.js';
import { resolveManifestUrl, styleMismatch, validateStyleIndex } from '../src/styles.js';

export const STYLE_INDEX = 'styles/index.json';

/**
 * A reader for the styles that styles/index.json lists, through the path
 * rules the builder page uses. Each style is read once.
 * @param {string} root the repository folder
 * @returns {import('../src/share.js').OpenStyle}
 */
export function styleReader(root) {
  const indexUrl = pathToFileURL(join(root, ...STYLE_INDEX.split('/')));
  let index;
  const opened = new Map();
  return async (styleId) => {
    index ??= readFile(indexUrl, 'utf8').then((text) => {
      const parsed = JSON.parse(text);
      const result = validateStyleIndex(parsed);
      if (!result.ok) throw new Error(`${STYLE_INDEX} is not a valid style index: ${result.errors.join('; ')}`);
      return parsed;
    });
    if (!opened.has(styleId)) {
      opened.set(
        styleId,
        index.then(async (parsed) => {
          const entry = parsed.styles.find((candidate) => candidate.id === styleId);
          if (!entry) throw new Error(`${STYLE_INDEX} lists no style "${styleId}"`);
          const manifestUrl = resolveManifestUrl(entry, indexUrl);
          const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));
          const result = validateManifest(manifest);
          if (!result.ok) throw new Error(`${fileURLToPath(manifestUrl)} is not a valid manifest: ${result.errors.join('; ')}`);
          const mismatch = styleMismatch(entry, manifest);
          if (mismatch) throw new Error(`${fileURLToPath(manifestUrl)}: ${mismatch}`);
          return { manifest, loadLayer: (option) => readPng(resolveLayerUrl(option.src, manifestUrl)) };
        }),
      );
    }
    return opened.get(styleId);
  };
}

/**
 * Draw the four pictures. Nothing is written.
 * @param {{ root: string, picks?: readonly import('../src/brand.js').CardPick[] }} options
 *   `picks` defaults to the card's picks in src/brand.js
 * @returns {Promise<{ file: string, raster: import('../src/composite.js').Raster }[]>}
 *   the card first, then the icons, each with its path from the root
 */
export async function makeShareImages({ root, picks }) {
  const openStyle = styleReader(root);
  const card = await drawCard(openStyle, picks);
  const icons = await drawIcons(openStyle);
  return [{ file: CARD.file, raster: card }, ...icons];
}

/** The path is a symlink. A path with nothing at it is not. */
async function isSymlink(path) {
  const info = await lstat(path).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return info?.isSymbolicLink() ?? false;
}

/**
 * Write the pictures under the root. Before it writes any file, it refuses
 * when a picture's folder or the picture's own path is a symlink, so a
 * checkout can't send a write outside the repository. Each file is written
 * to a new file next to it and renamed into place: a rename replaces what is
 * at the path and doesn't follow it.
 * @param {string} root the repository folder
 * @param {{ file: string, raster: import('../src/composite.js').Raster }[]} images
 */
export async function writeShareImages(root, images) {
  const paths = images.map(({ file }) => join(root, ...file.split('/')));
  for (const path of paths) {
    for (const candidate of [dirname(path), path]) {
      if (await isSymlink(candidate)) {
        throw new Error(`${candidate} is a symlink, and the pictures are only written into the repository`);
      }
    }
  }
  for (const [index, path] of paths.entries()) {
    const temporary = `${path}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, encodePng(images[index].raster), { flag: 'wx' });
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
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
  for (const { file, raster } of images) {
    console.log(`Wrote ${file} (${raster.width} x ${raster.height}).`);
  }
}
