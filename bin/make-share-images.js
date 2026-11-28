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
 * wrong, a style file leads outside the repository, web/ or one of the four
 * paths is a symlink or not a file, or a file can't be replaced. Then the
 * four files stay as they were.
 */
import { lstat, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { requireFile } from './build-site.js';
import { CARD } from '../src/brand.js';
import { resolveLayerUrl, validateManifest } from '../src/manifest.js';
import { encodePng, readPng } from '../src/png.js';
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

/** The bytes of the file at a path, or null when nothing is there. */
async function readIfThere(path) {
  return readFile(path).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

/**
 * Write the pictures under the root, all of them or none.
 *
 * Before it writes anything, it refuses when a picture's folder or the
 * picture's own path is a symlink, so a checkout can't send a write outside
 * the repository, and when something other than a file is at a picture's
 * path. Then it writes every picture to a new file next to its path. Only
 * when all of them are written does it rename each into place: a rename
 * replaces what is at the path and doesn't follow it. When a rename fails,
 * it puts back each picture it replaced, removes each one that wasn't there
 * before and removes the new files, so the old set stays as it was.
 * @param {string} root the repository folder
 * @param {{ file: string, raster: import('../src/composite.js').Raster }[]} images
 * @param {{ rename?: typeof rename }} [io] a test passes a rename that fails
 */
export async function writeShareImages(root, images, { rename: move = rename } = {}) {
  const paths = images.map(({ file }) => join(root, ...file.split('/')));
  for (const path of paths) {
    for (const candidate of [dirname(path), path]) {
      if (await isSymlink(candidate)) {
        throw new Error(`${candidate} is a symlink, and the pictures are only written into the repository`);
      }
    }
    const info = await lstat(path).catch(() => null);
    if (info && !info.isFile()) throw new Error(`${path} is not a file, so no picture is written`);
  }

  const temporaries = paths.map((path) => `${path}.${process.pid}.tmp`);
  const removeTemporaries = () => Promise.all(temporaries.map((temporary) => rm(temporary, { force: true })));
  let originals;
  try {
    for (const [index, temporary] of temporaries.entries()) {
      await writeFile(temporary, encodePng(images[index].raster), { flag: 'wx' });
    }
    originals = await Promise.all(paths.map(readIfThere));
  } catch (error) {
    await removeTemporaries();
    throw error;
  }

  const replaced = [];
  try {
    for (const [index, path] of paths.entries()) {
      await move(temporaries[index], path);
      replaced.push(index);
    }
  } catch (error) {
    for (const index of replaced) {
      if (originals[index] === null) await rm(paths[index], { force: true });
      else await writeFile(paths[index], originals[index]);
    }
    await removeTemporaries();
    throw error;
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
