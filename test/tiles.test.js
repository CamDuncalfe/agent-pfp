import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, cp, link, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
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

/** A folder with copies of both fixture styles and an index whose entries get these tile paths. */
async function bothCopy(t, shapesTile, blocksTile) {
  const root = await mkdtemp(join(tmpdir(), 'agent-pfp-tiles-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['shapes', 'blocks']) await cp(join(repo, 'fixtures', name), join(root, 'styles', name), { recursive: true });
  const indexPath = join(root, 'styles', 'index.json');
  const styles = [
    { id: 'fixture-shapes', name: 'Shapes', manifest: 'styles/shapes/manifest.json', tile: shapesTile },
    { id: 'fixture-blocks', name: 'Blocks', manifest: 'styles/blocks/manifest.json', tile: blocksTile },
  ];
  await writeFile(indexPath, JSON.stringify({ version: 1, styles }));
  return { root, indexPath };
}

/** Each file under a folder with its bytes, to show a refused run changed nothing. */
async function snapshot(dir) {
  const files = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) files[join(entry.parentPath, entry.name)] = await readFile(join(entry.parentPath, entry.name));
  }
  return files;
}

test('the script writes nothing when a tile path is a layer or another style\'s tile', async (t) => {
  for (const { name, tiles, says } of [
    { name: 'a layer', tiles: ['styles/shapes/tile.png', 'styles/blocks/layers/background/mint.png'], says: /tile picture of "fixture-blocks".*which a style is drawn from/ },
    { name: 'a layer of another style', tiles: ['styles/blocks/layers/background/mint.png', 'styles/blocks/tile.png'], says: /tile picture of "fixture-shapes".*which a style is drawn from/ },
    { name: 'the same path twice', tiles: ['styles/shapes/tile.png', 'styles/shapes/tile.png'], says: /is also the tile picture of "fixture-shapes"/ },
  ]) {
    await t.test(name, async (t2) => {
      const { root, indexPath } = await bothCopy(t2, ...tiles);
      const before = await snapshot(root);
      await assert.rejects(writeTiles([indexPath]), says);
      // The first style's tile was fine, and it isn't written either: the checks come before any write.
      assert.deepEqual(await snapshot(root), before);
    });
  }
});

test('the script writes nothing through a symlink, and nothing outside the index\'s folder', async (t) => {
  const outside = await mkdtemp(join(tmpdir(), 'agent-pfp-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const victim = join(outside, 'victim.txt');
  await writeFile(victim, 'not a tile');

  await t.test('a tile that is a symlink to a file outside', async (t2) => {
    const { root, indexPath } = await bothCopy(t2, 'styles/shapes/tile.png', 'styles/blocks/tile.png');
    await symlink(victim, join(root, 'styles', 'blocks', 'tile.png'));
    await assert.rejects(writeTiles([indexPath]), /tile picture of "fixture-blocks".*leads to .*victim\.txt, which is outside/);
    assert.equal(await readFile(victim, 'utf8'), 'not a tile');
    await assert.rejects(readFile(join(root, 'styles', 'shapes', 'tile.png')), { code: 'ENOENT' });
  });

  await t.test('a tile that is a symlink to another file inside', async (t2) => {
    const { root, indexPath } = await bothCopy(t2, 'styles/shapes/tile.png', 'styles/blocks/tile.png');
    const note = join(root, 'styles', 'blocks', 'note.png');
    await writeFile(note, 'x');
    await symlink(note, join(root, 'styles', 'blocks', 'tile.png'));
    await assert.rejects(writeTiles([indexPath]), /tile picture of "fixture-blocks".*is a symlink/);
    assert.equal(await readFile(note, 'utf8'), 'x');
  });

  await t.test('a tile that is a symlink to nothing yet', async (t2) => {
    const { root, indexPath } = await bothCopy(t2, 'styles/shapes/tile.png', 'styles/blocks/tile.png');
    await symlink(join(outside, 'made-later.png'), join(root, 'styles', 'blocks', 'tile.png'));
    await assert.rejects(writeTiles([indexPath]), /tile picture of "fixture-blocks".*is a symlink/);
    await assert.rejects(readFile(join(outside, 'made-later.png')), { code: 'ENOENT' });
  });

  await t.test('a tile in a folder that is a symlink to a folder outside', async (t2) => {
    const { root, indexPath } = await bothCopy(t2, 'styles/shapes/tile.png', 'styles/out/tile.png');
    await symlink(outside, join(root, 'styles', 'out'));
    await assert.rejects(writeTiles([indexPath]), /tile picture of "fixture-blocks".*which is outside/);
    await assert.rejects(readFile(join(outside, 'tile.png')), { code: 'ENOENT' });
  });

  await t.test('a tile in a folder that is missing', async (t2) => {
    const { indexPath } = await bothCopy(t2, 'styles/shapes/tile.png', 'styles/gone/tile.png');
    await assert.rejects(writeTiles([indexPath]), /tile picture of "fixture-blocks".*is in a folder that is missing/);
  });
});

test('a tile that is a hard link to a layer is replaced, and the layer keeps its bytes', async (t) => {
  const { root, indexPath } = await bothCopy(t, 'styles/shapes/tile.png', 'styles/blocks/tile.png');
  const layer = join(root, 'styles', 'blocks', 'layers', 'background', 'mint.png');
  const before = await readFile(layer);
  await link(layer, join(root, 'styles', 'blocks', 'tile.png'));
  await writeTiles([indexPath]);
  assert.deepEqual(await readFile(layer), before);
  const [, blocks] = await tileStyles(indexPath);
  assert.equal(await tileProblem(blocks), null);
});

test('a tile folder swapped for a symlink after the check writes nothing outside', async (t) => {
  const outside = await mkdtemp(join(tmpdir(), 'agent-pfp-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const victim = join(outside, 'tile.png');
  await writeFile(victim, 'not a tile');
  const { root, indexPath } = await bothCopy(t, 'styles/shapes/tile.png', 'styles/blocks/tile.png');
  // The paths pass planTiles. Then, right before the blocks tile is renamed into place, its folder is swapped.
  const swap = async (path) => {
    if (!path.endsWith(join('blocks', 'tile.png'))) return;
    await rename(join(root, 'styles', 'blocks'), join(root, 'styles', 'blocks-moved'));
    await symlink(outside, join(root, 'styles', 'blocks'));
  };
  await assert.rejects(writeTiles([indexPath], { beforeRename: swap }), /blocks is a symlink/);
  assert.equal(await readFile(victim, 'utf8'), 'not a tile');
  // All or none: the shapes tile, renamed first, is taken back out.
  await assert.rejects(readFile(join(root, 'styles', 'shapes', 'tile.png')), { code: 'ENOENT' });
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
