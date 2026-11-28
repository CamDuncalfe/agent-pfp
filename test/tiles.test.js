import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_INDEX, drawTile, encodeTile, tileProblem, tileStyles, writeTiles } from '../bin/make-tiles.js';
import { basePicture } from '../src/builder-layout.js';
import { readPng, writePng } from '../src/png.js';
import { createRaster } from '../src/composite.js';

const repo = fileURLToPath(new URL('..', import.meta.url));

/** A folder with a copy of the shapes fixture and an index that names its tile picture. */
async function shapesCopy(t) {
  const root = await mkdtemp(join(tmpdir(), 'agent-pfp-tiles-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(join(repo, 'fixtures', 'shapes'), join(root, 'styles', 'shapes'), { recursive: true });
  const indexPath = join(root, 'styles', 'index.json');
  await writeFile(
    indexPath,
    JSON.stringify({
      version: 1,
      styles: [{ id: 'fixture-shapes', name: 'Shapes', manifest: 'styles/shapes/manifest.json', tile: 'styles/shapes/tile.png' }],
    }),
  );
  return { root, indexPath, tilePath: join(root, 'styles', 'shapes', 'tile.png'), layers: join(root, 'styles', 'shapes', 'layers') };
}

test('each style in styles/index.json has a tile picture that matches its opening picks', async () => {
  const index = JSON.parse(await readFile(join(repo, DEFAULT_INDEX), 'utf8'));
  const styles = await tileStyles(join(repo, DEFAULT_INDEX));
  // Every style the builder offers names its picture, next to its manifest.
  assert.deepEqual(
    styles.map((style) => style.id),
    index.styles.map((entry) => entry.id),
  );
  for (const entry of index.styles) assert.equal(entry.tile, `styles/${entry.id}/tile.png`, entry.id);
  for (const style of styles) {
    // When this fails, the layers changed: run npm run tiles and commit the pictures.
    assert.equal(await tileProblem(style), null, style.id);
  }
});

test('the script writes the picture the style opens with, drawn by basePicture', async (t) => {
  const { indexPath, tilePath, layers } = await shapesCopy(t);
  assert.deepEqual(await writeTiles([indexPath]), [tilePath]);
  const written = await readPng(tilePath);
  // The opening picks of the shapes: grey, round, dots and line, and no headwear.
  const files = {
    'layers/background/grey.png': 'background/grey.png',
    'layers/body/round.png': 'body/round.png',
    'layers/eyes/dots.png': 'eyes/dots.png',
    'layers/mouth/line.png': 'mouth/line.png',
  };
  const pixels = new Map();
  for (const [src, file] of Object.entries(files)) pixels.set(src, await readPng(join(layers, file)));
  const manifest = JSON.parse(await readFile(join(layers, '..', 'manifest.json'), 'utf8'));
  const expected = basePicture(manifest, (src) => {
    assert.ok(pixels.has(src), `the opening picture draws ${src}`);
    return pixels.get(src);
  });
  assert.deepEqual({ width: written.width, height: written.height }, { width: 64, height: 64 });
  assert.deepEqual(Buffer.from(written.data), Buffer.from(expected.data));
  assert.equal(await tileProblem((await tileStyles(indexPath))[0]), null);
});

test('the check fails when an opening layer changes, and not when a layer the tile does not draw changes', async (t) => {
  const { indexPath, tilePath, layers } = await shapesCopy(t);
  await writeTiles([indexPath]);
  const [style] = await tileStyles(indexPath);

  // Tall hat is not an opening pick, so the tile stays right.
  await copyFile(join(layers, 'headwear', 'cap.png'), join(layers, 'headwear', 'tall.png'));
  assert.equal(await tileProblem(style), null);

  // The round body is, so the tile is out of date.
  await copyFile(join(layers, 'body', 'square.png'), join(layers, 'body', 'round.png'));
  assert.match(await tileProblem(style), /tile\.png differs from its layers at \d+,\d+/);

  // Run again, the script brings it back in line.
  await writeTiles([indexPath]);
  assert.equal(await tileProblem(style), null);
  assert.deepEqual(Buffer.from((await readPng(tilePath)).data), Buffer.from((await drawTile(style.manifestPath)).data));
});

test('an opaque tile picture is saved as RGB, a see-through one keeps its alpha, and both read back the same', async (t) => {
  const { indexPath, tilePath } = await shapesCopy(t);
  await writeTiles([indexPath]);
  // Byte 25 of a PNG is its colour type: 2 is RGB, 6 is RGB with alpha.
  assert.equal((await readFile(tilePath))[25], 2);
  const clear = createRaster(2, 1);
  clear.data.set([10, 20, 30, 255, 40, 50, 60, 128]);
  const file = encodeTile(clear);
  assert.equal(file[25], 6);
  await writeFile(tilePath, file);
  assert.deepEqual([...(await readPng(tilePath)).data], [10, 20, 30, 255, 40, 50, 60, 128]);
});

test('the check fails when the tile picture is missing or the wrong size', async (t) => {
  const { indexPath, tilePath } = await shapesCopy(t);
  const [style] = await tileStyles(indexPath);
  assert.match(await tileProblem(style), /tile\.png could not be read/);
  await writePng(tilePath, createRaster(32, 32));
  assert.match(await tileProblem(style), /tile\.png is 32x32, its layers draw 64x64/);
});

test('a style without a tile path is left to the page, and npm run tiles runs the script', async () => {
  // fixtures/index.json names no tile picture, so the script writes nothing for it.
  assert.deepEqual(await tileStyles(join(repo, 'fixtures', 'index.json')), []);
  const pkg = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.tiles, 'node bin/make-tiles.js');
});
