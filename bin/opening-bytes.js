#!/usr/bin/env node
/**
 * Measure what the builder page downloads from its own site when it opens
 * on its first style with no tab clicked.
 *
 * Usage: node bin/opening-bytes.js   (run it from the repository root)
 *
 * It lists each file the page asks for and adds up their sizes on disk:
 * the page, its stylesheet and each module the page and the thumbnail
 * worker import, styles/index.json, the first style's manifest, the layers
 * of its preview and of its swatches (layersToLoad in
 * src/builder-layout.js, with no trait tab opened), the tile picture of each
 * style and the picture of each coming-soon character. A style without a
 * tile picture counts its manifest and its opening layers, which the worker
 * then loads to draw its tile. The Adobe Fonts kit comes from another site
 * and is not counted.
 *
 * Exit code 0: the total is under OPENING_LIMIT_BYTES. 1: it is not. 2: a
 * file could not be read.
 */
import { readFile, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { baseLayers, defaultSelection, layersToLoad } from '../src/builder-layout.js';
import { resolveLayerUrl } from '../src/manifest.js';
import { comingSoonEntries, resolveManifestUrl, resolvePictureUrl, resolveTileUrl, styleFromSearch } from '../src/styles.js';

/** The most the page may download from its own site when it opens: 2.5 MB. */
export const OPENING_LIMIT_BYTES = 2_500_000;

/** The files the page loads before any of its code runs. */
const PAGE_FILES = ['web/index.html', 'web/builder.css'];
/** The modules the page starts: the page's own and the thumbnail worker's, which starts with the first render. */
const ENTRY_MODULES = ['web/builder.js', 'web/thumbnail-worker.js'];

/** Each module a module imports, followed through each of theirs. */
async function moduleGraph(root, entries) {
  const found = new Set();
  const queue = entries.map((path) => join(root, ...path.split('/')));
  while (queue.length > 0) {
    const path = queue.shift();
    if (found.has(path)) continue;
    found.add(path);
    const code = await readFile(path, 'utf8');
    for (const [, specifier] of code.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)) {
      if (specifier.startsWith('.')) queue.push(fileURLToPath(new URL(specifier, pathToFileURL(path))));
    }
  }
  return [...found];
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

/**
 * The files the page downloads from its site when it opens, with their sizes.
 * @param {string} root the repository folder
 * @returns {Promise<{ files: { path: string, bytes: number, why: string }[], total: number }>}
 */
export async function openingFiles(root) {
  const listed = new Map();
  const add = (path, why) => {
    if (!listed.has(path)) listed.set(path, why);
  };
  for (const file of PAGE_FILES) add(join(root, ...file.split('/')), 'page');
  for (const path of await moduleGraph(root, ENTRY_MODULES)) add(path, 'code');

  const indexPath = join(root, 'styles', 'index.json');
  const indexUrl = pathToFileURL(indexPath);
  add(indexPath, 'style index');
  const index = await readJson(indexPath);

  const { entry: first } = styleFromSearch(index, '');
  const firstUrl = resolveManifestUrl(first, indexUrl);
  add(fileURLToPath(firstUrl), `${first.id} manifest`);
  const manifest = await readJson(fileURLToPath(firstUrl));
  const { preview, thumbnails } = layersToLoad(manifest, defaultSelection(manifest), []);
  for (const src of preview) add(fileURLToPath(resolveLayerUrl(src, firstUrl)), `${first.id} preview layer`);
  for (const src of thumbnails) add(fileURLToPath(resolveLayerUrl(src, firstUrl)), `${first.id} swatch layer`);

  for (const entry of index.styles) {
    const tileUrl = resolveTileUrl(entry, indexUrl);
    if (tileUrl) {
      add(fileURLToPath(tileUrl), `${entry.id} tile picture`);
      continue;
    }
    // Without a tile picture, the worker draws the tile from the style's opening layers.
    const manifestUrl = resolveManifestUrl(entry, indexUrl);
    add(fileURLToPath(manifestUrl), `${entry.id} manifest, for its tile`);
    const style = await readJson(fileURLToPath(manifestUrl));
    for (const { option } of baseLayers(style)) add(fileURLToPath(resolveLayerUrl(option.src, manifestUrl)), `${entry.id} layer, for its tile`);
  }
  for (const entry of comingSoonEntries(index)) add(fileURLToPath(resolvePictureUrl(entry, indexUrl)), `${entry.id} coming-soon picture`);

  const files = [];
  for (const [path, why] of listed) {
    let bytes;
    try {
      bytes = (await stat(path)).size;
    } catch {
      throw new Error(`${relative(root, path)} (${why}) is missing`);
    }
    files.push({ path: relative(root, path).split(sep).join('/'), bytes, why });
  }
  return { files, total: files.reduce((sum, file) => sum + file.bytes, 0) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let result;
  try {
    result = await openingFiles(process.cwd());
  } catch (error) {
    console.error(`Could not measure the opening download: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  for (const file of result.files) console.log(`${String(file.bytes).padStart(9)}  ${file.path}  (${file.why})`);
  const verdict = result.total < OPENING_LIMIT_BYTES ? 'under' : 'over';
  console.log(`${result.files.length} files, ${result.total} bytes, ${verdict} the limit of ${OPENING_LIMIT_BYTES}.`);
  process.exit(result.total < OPENING_LIMIT_BYTES ? 0 : 1);
}
