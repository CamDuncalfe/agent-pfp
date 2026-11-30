import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { addressGroups, picksFromSearch, picksToSearch } from '../src/address.js';
import { countCombinations, walkCombinations } from '../src/combinations.js';
import { compositeLayers, createRaster } from '../src/composite.js';
import {
  DOWNLOAD_SIZES,
  FULL_SIZE,
  GITHUB_SIZE,
  chooseSize,
  downloadFileName,
  downloadNameClash,
  pictureToSave,
  planDownload,
  sizePicker,
  sizePickerShown,
  sizesFor,
} from '../src/download.js';
import { validateManifest } from '../src/manifest.js';
import { readPng, writePng } from '../src/png.js';

const fixture = async (name) =>
  JSON.parse(await readFile(new URL(`../fixtures/${name}/manifest.json`, import.meta.url), 'utf8'));

const ids = (sizes) => sizes.map((size) => size.id);

function solid(width, height, colour) {
  const raster = createRaster(width, height);
  for (let i = 0; i < raster.data.length; i += 4) raster.data.set(colour, i);
  return raster;
}

/** A style like the real ones: a square 1024 px canvas, with a background and an optional hat. */
const big = {
  style: 'big-style',
  canvas: { width: 1024, height: 1024 },
  groups: [
    { id: 'background', options: [{ id: 'sky' }, { id: 'mint' }] },
    { id: 'hat', optional: true, options: [{ id: 'cap' }] },
  ],
};
const bigPicks = { background: 'sky', hat: 'cap' };

test('Full size is the first size and GitHub is 500 px', () => {
  assert.equal(DOWNLOAD_SIZES[0], FULL_SIZE);
  assert.deepEqual(ids(DOWNLOAD_SIZES), ['full', 'github']);
  assert.equal(FULL_SIZE.label, 'Full size');
  assert.equal(GITHUB_SIZE.label, 'GitHub (500 x 500)');
  assert.equal(GITHUB_SIZE.side, 500);
});

test('a square canvas of 500 px or more offers Full size and GitHub', () => {
  for (const side of [500, 501, 1024, 4096]) {
    assert.deepEqual(ids(sizesFor({ width: side, height: side })), ['full', 'github'], `${side} px`);
  }
});

test('a canvas that is not square or is under 500 px offers Full size only', () => {
  for (const [width, height] of [[499, 499], [64, 64], [96, 64], [1024, 500], [500, 1024], [1024, 1023]]) {
    assert.deepEqual(ids(sizesFor({ width, height })), ['full'], `${width}x${height}`);
  }
});

test('both fixture styles offer Full size only', async () => {
  for (const name of ['shapes', 'blocks']) {
    const manifest = await fixture(name);
    assert.deepEqual(ids(sizesFor(manifest.canvas)), ['full'], name);
    assert.deepEqual(sizePicker(manifest.canvas, 'github'), {
      options: [{ id: 'full', label: 'Full size' }],
      value: 'full',
      shown: false,
    });
  }
});

test('the picker lists Full size first and starts on it', () => {
  // Before the first style opens no size is picked.
  for (const before of ['full', '', undefined, null]) {
    assert.deepEqual(sizePicker(big.canvas, before), {
      options: [
        { id: 'full', label: 'Full size' },
        { id: 'github', label: 'GitHub (500 x 500)' },
      ],
      value: 'full',
      shown: true,
    });
  }
});

test('the picker is on screen only for a style on screen that offers more than one size', () => {
  // No style on screen: one is loading, or one failed to load.
  assert.equal(sizePickerShown(null), false);
  assert.equal(sizePickerShown(big.canvas), true);
  for (const [width, height] of [[499, 499], [64, 64], [96, 64], [1024, 500]]) {
    assert.equal(sizePickerShown({ width, height }), false, `${width}x${height}`);
  }
  // sizePicker reports the same answer for the style it lists.
  for (const canvas of [big.canvas, { width: 64, height: 64 }, { width: 96, height: 64 }]) {
    assert.equal(sizePicker(canvas, 'github').shown, sizePickerShown(canvas));
  }
});

test('switching style keeps a pick the new style offers and goes back to Full size otherwise', () => {
  assert.equal(sizePicker({ width: 2048, height: 2048 }, 'github').value, 'github');
  assert.equal(sizePicker({ width: 64, height: 64 }, 'github').value, 'full');
  assert.equal(sizePicker({ width: 96, height: 64 }, 'github').value, 'full');
  assert.equal(sizePicker({ width: 1024, height: 1024 }, 'full').value, 'full');
});

test('a size the page does not know is treated as Full size', () => {
  for (const picked of ['slack', '500', 'GITHUB', '', null, undefined, 500, {}]) {
    assert.equal(chooseSize(big.canvas, picked), FULL_SIZE);
    const plan = planDownload(big, bigPicks, picked);
    assert.equal(plan.fileName, 'agent-pfp-big-style-sky-cap.png');
    assert.equal(plan.scaled, false);
  }
});

test('a known size the canvas does not offer is treated as Full size', async () => {
  const manifest = await fixture('blocks');
  const picks = { background: 'mint', body: 'tall', visor: 'split', antenna: 'two' };
  assert.deepEqual(planDownload(manifest, picks, 'github'), {
    size: FULL_SIZE,
    width: 96,
    height: 64,
    fileName: 'agent-pfp-fixture-blocks-mint-tall-split-two.png',
    scaled: false,
  });
});

test('Full size keeps the canvas size and the file name without a size', async () => {
  assert.deepEqual(planDownload(big, bigPicks, 'full'), {
    size: FULL_SIZE,
    width: 1024,
    height: 1024,
    fileName: 'agent-pfp-big-style-sky-cap.png',
    scaled: false,
  });
  const shapes = await fixture('shapes');
  const picks = { background: 'blue', body: 'square', eyes: 'bars', mouth: 'open', headwear: 'tall' };
  const plan = planDownload(shapes, picks, 'full');
  assert.equal(plan.fileName, 'agent-pfp-fixture-shapes-blue-square-bars-open-tall.png');
  assert.deepEqual([plan.width, plan.height, plan.scaled], [64, 64, false]);
  assert.equal(downloadFileName(big, { background: 'mint', hat: null }, FULL_SIZE), 'agent-pfp-big-style-mint.png');
});

test('Full size saves the finished picture itself, with no pixel changed', async () => {
  const picture = compositeLayers(96, 64, [solid(96, 64, [10, 20, 30, 255])]);
  const blocks = await fixture('blocks');
  const plan = planDownload(blocks, { background: 'sand', body: 'block', visor: 'bar', antenna: null }, 'full');
  assert.equal(pictureToSave(picture, plan), picture);
});

test('GitHub is 500 x 500 and its file name ends with the picks and 500', () => {
  assert.deepEqual(planDownload(big, bigPicks, 'github'), {
    size: GITHUB_SIZE,
    width: 500,
    height: 500,
    fileName: 'agent-pfp-big-style-sky-cap-500.png',
    scaled: true,
  });
  assert.equal(downloadFileName(big, { background: 'mint', hat: null }, GITHUB_SIZE), 'agent-pfp-big-style-mint-500.png');
});

test('a 500 px canvas saves GitHub under the GitHub name without scaling', () => {
  const half = { ...big, style: 'half', canvas: { width: 500, height: 500 } };
  const plan = planDownload(half, bigPicks, 'github');
  assert.deepEqual([plan.width, plan.height, plan.scaled, plan.fileName], [500, 500, false, 'agent-pfp-half-sky-cap-500.png']);
});

test('the picks in the name come in the order the address lists the groups, the background included', async () => {
  const shapes = await fixture('shapes');
  const picks = { headwear: 'cap', mouth: 'line', eyes: 'dots', body: 'round', background: 'grey' };
  const name = downloadFileName(shapes, picks, FULL_SIZE);
  assert.equal(name, 'agent-pfp-fixture-shapes-grey-round-dots-line-cap.png');
  // The same picks, in the order the address has them.
  const inAddress = [...new URLSearchParams(picksToSearch(shapes.style, shapes, picks))]
    .filter(([key]) => key !== 'style')
    .map(([, value]) => value);
  assert.deepEqual(inAddress, ['grey', 'round', 'dots', 'line', 'cap']);
  assert.equal(name, `agent-pfp-${shapes.style}-${inAddress.join('-')}.png`);
});

test('a None pick puts nothing in the name', async () => {
  const shapes = await fixture('shapes');
  const picks = { background: 'grey', body: 'round', eyes: 'dots', mouth: 'line', headwear: null };
  assert.equal(downloadFileName(shapes, picks, FULL_SIZE), 'agent-pfp-fixture-shapes-grey-round-dots-line.png');
  // A missing pick is None too, as resolveSelection reads it.
  const { headwear, ...withoutHat } = picks;
  assert.equal(headwear, null);
  assert.equal(downloadFileName(shapes, withoutHat, FULL_SIZE), 'agent-pfp-fixture-shapes-grey-round-dots-line.png');
});

test("a group with one choice, like the bear's Character, stays out of the name as it does the address", async () => {
  const bear = JSON.parse(await readFile(new URL('../styles/bear/manifest.json', import.meta.url), 'utf8'));
  assert.ok(!addressGroups(bear).some((group) => group.id === 'character'));
  const picks = { background: 'sky', character: 'bear', clothes: 'hoodie', eyes: 'wink', eyewear: 'visor', headwear: 'crown' };
  assert.equal(downloadFileName(bear, picks, FULL_SIZE), 'agent-pfp-bear-sky-hoodie-wink-visor-crown.png');
  assert.equal(downloadFileName(bear, { ...picks, eyewear: null }, GITHUB_SIZE), 'agent-pfp-bear-sky-hoodie-wink-crown-500.png');
});

/** A valid manifest with these groups, each option named after its id. */
function madeUp(groups, canvas = { width: 1024, height: 1024 }) {
  return {
    version: 1,
    style: 'odd',
    name: 'Odd',
    canvas,
    groups: groups.map(([id, options, optional]) => ({
      id,
      label: id,
      ...(optional ? { optional: true } : {}),
      options: options.map((option) => ({ id: option, label: option, src: `${id}/${option}.png` })),
    })),
  };
}

/** Checks the clash is real: two different pictures, one name. */
function assertClash(manifest, name) {
  const clash = downloadNameClash(manifest);
  assert.ok(clash, 'a clash is found');
  const { first, second } = clash;
  assert.notDeepEqual([first.selection, first.size.id], [second.selection, second.size.id]);
  assert.equal(downloadFileName(manifest, first.selection, first.size), name);
  assert.equal(downloadFileName(manifest, second.selection, second.size), name);
  const result = validateManifest(manifest);
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], new RegExp(`^two different pictures get the download name "${name.replaceAll('.', '\\.')}"`));
}

test('a style where two pictures would share a download name is not valid', () => {
  // Two optional groups with an option of the same id: the hat alone or the badge alone.
  assertClash(madeUp([['bg', ['sky', 'sea']], ['hat', ['cap'], true], ['badge', ['cap'], true]]), 'agent-pfp-odd-sky-cap.png');
  // Hyphenated ids across groups: red + cap-blue and red-cap + blue.
  assertClash(madeUp([['shirt', ['red', 'red-cap']], ['hat', ['cap-blue', 'blue']]]), 'agent-pfp-odd-red-cap-blue.png');
  // A full-size pick ending in -500 and the GitHub size of another pick.
  assertClash(madeUp([['bg', ['sky', 'sky-500']]]), 'agent-pfp-odd-sky-500.png');
  // A group named "style" with something to pick is out of the name, as it is out of the address.
  assertClash(madeUp([['bg', ['sky', 'sea']], ['style', ['plain', 'fancy']]]), 'agent-pfp-odd-sky.png');
});

test('a style where each picture has a name of its own stays valid', async () => {
  // The -500 pick is fine where the canvas offers no GitHub size.
  const small = madeUp([['bg', ['sky', 'sky-500']]], { width: 64, height: 64 });
  assert.equal(downloadNameClash(small), null);
  assert.deepEqual(validateManifest(small).errors, []);
  // A single required sky-500 option on a canvas that offers the GitHub size:
  // its group has one choice, so it stays out of the name, and the two sizes differ.
  const lone = madeUp([['bg', ['sky-500']]]);
  assert.deepEqual(ids(sizesFor(lone.canvas)), ['full', 'github']);
  assert.equal(downloadFileName(lone, { bg: 'sky-500' }, FULL_SIZE), 'agent-pfp-odd.png');
  assert.equal(downloadFileName(lone, { bg: 'sky-500' }, GITHUB_SIZE), 'agent-pfp-odd-500.png');
  assert.equal(downloadNameClash(lone), null);
  assert.deepEqual(validateManifest(lone).errors, []);
  // A sky-500 pick in the name, with no sky option to share a name with it.
  const picked = madeUp([['bg', ['sky-500', 'sea']]]);
  const names = ['sky-500', 'sea'].flatMap((bg) => [FULL_SIZE, GITHUB_SIZE].map((size) => downloadFileName(picked, { bg }, size)));
  assert.deepEqual(names, ['agent-pfp-odd-sky-500.png', 'agent-pfp-odd-sky-500-500.png', 'agent-pfp-odd-sea.png', 'agent-pfp-odd-sea-500.png']);
  assert.equal(downloadNameClash(picked), null);
  assert.deepEqual(validateManifest(picked).errors, []);
  // A group named "style" with one choice, hyphenated ids that can't be read two ways, and one-choice groups.
  const fine = madeUp([['bg', ['sky', 'deep-sea']], ['style', ['plain']], ['hat', ['top-hat', 'cap'], true], ['body', ['bear']]]);
  assert.equal(downloadNameClash(fine), null);
  assert.deepEqual(validateManifest(fine).errors, []);
  // Each shipped style and fixture style.
  for (const index of ['styles/index.json', 'fixtures/index.json']) {
    const { styles } = JSON.parse(await readFile(new URL(`../${index}`, import.meta.url), 'utf8'));
    for (const entry of styles) {
      const manifest = JSON.parse(await readFile(new URL(`../${entry.manifest}`, import.meta.url), 'utf8'));
      assert.equal(downloadNameClash(manifest), null, entry.id);
    }
  }
});

test('the clash search agrees with naming every combination', () => {
  // Small made-up styles built from ids that run into each other, checked both ways.
  const pool = ['a', 'a-b', 'b', 'b-a', 'a-500', 'c'];
  let clashes = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    let state = seed;
    const next = (n) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor(state / 65536) % n;
    };
    const groups = [];
    const count = 1 + next(3);
    for (let g = 0; g < count; g += 1) {
      const options = [...new Set(Array.from({ length: 1 + next(3) }, () => pool[next(pool.length)]))];
      groups.push([`g${g}`, options, next(2) === 1]);
    }
    const manifest = madeUp(groups, next(2) ? { width: 1024, height: 1024 } : { width: 64, height: 64 });
    const names = new Set();
    let total = 0;
    for (const size of sizesFor(manifest.canvas)) {
      for (const selection of walkCombinations(manifest)) {
        names.add(downloadFileName(manifest, selection, size));
        total += 1;
      }
    }
    const shared = names.size !== total;
    assert.equal(downloadNameClash(manifest) !== null, shared, JSON.stringify(groups));
    if (shared) clashes += 1;
  }
  // Both kinds of style come up, so the comparison means something.
  assert.ok(clashes > 30 && clashes < 270, `${clashes} of 300 clash`);
});

test('the same picture always gets the same name', async () => {
  const shapes = await fixture('shapes');
  const picks = { background: 'blue', body: 'round', eyes: 'bars', mouth: 'open', headwear: null };
  const first = planDownload(shapes, picks, 'full').fileName;
  // The same picks read from the address, and with their keys in another order.
  assert.equal(planDownload(shapes, picksFromSearch(shapes, picksToSearch(shapes.style, shapes, picks)), 'full').fileName, first);
  const reversed = Object.fromEntries(Object.entries(picks).reverse());
  assert.equal(planDownload(shapes, reversed, 'full').fileName, first);
});

test('in each style of the two indexes, two combinations that differ in any pick get different names', async () => {
  const entries = [];
  for (const index of ['styles/index.json', 'fixtures/index.json']) {
    const { styles } = JSON.parse(await readFile(new URL(`../${index}`, import.meta.url), 'utf8'));
    entries.push(...styles);
  }
  assert.ok(entries.length >= 3);
  for (const entry of entries) {
    const manifest = JSON.parse(await readFile(new URL(`../${entry.manifest}`, import.meta.url), 'utf8'));
    for (const size of sizesFor(manifest.canvas)) {
      const names = new Set();
      let count = 0;
      for (const selection of walkCombinations(manifest)) {
        names.add(downloadFileName(manifest, selection, size));
        count += 1;
      }
      assert.equal(count, countCombinations(manifest), entry.id);
      assert.equal(names.size, count, `${entry.id} ${size.id}: ${count - names.size} names are used twice`);
    }
  }
});

test('the GitHub picture is the composited picture scaled down, and it saves as a 500 x 500 PNG', async () => {
  // Two full-canvas layers: an opaque background and a see-through one on top.
  const picture = compositeLayers(1024, 1024, [
    solid(1024, 1024, [40, 80, 120, 255]),
    solid(1024, 1024, [200, 0, 0, 128]),
  ]);
  const before = Array.from(picture.data.slice(0, 8));
  const plan = planDownload(big, bigPicks, 'github');
  const saved = pictureToSave(picture, plan);

  assert.equal(saved.width, 500);
  assert.equal(saved.height, 500);
  assert.notEqual(saved, picture);
  assert.deepEqual(Array.from(picture.data.slice(0, 8)), before, 'the full-size picture is left as it is');
  // One colour in, the same colour out, and it stays opaque.
  for (let i = 0; i < saved.data.length; i += 4) {
    assert.deepEqual(Array.from(saved.data.slice(i, i + 4)), before.slice(0, 4));
  }

  const folder = await mkdtemp(join(tmpdir(), 'agent-pfp-download-'));
  try {
    const path = join(folder, plan.fileName);
    await writePng(path, saved);
    const png = await readPng(path);
    assert.equal(png.width, 500);
    assert.equal(png.height, 500);
    assert.deepEqual(Array.from(png.data), Array.from(saved.data));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
