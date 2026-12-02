import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';

import {
  COLOUR_INPUT_NAME,
  colourAfterRandomize,
  colourLayer,
  offersColour,
  pictureLayers,
  readColour,
} from '../src/background-colour.js';
import { canReset, defaultSelection } from '../src/builder-layout.js';
import { compositeLayers } from '../src/composite.js';
import { resolveLayerUrl } from '../src/manifest.js';
import { downloadFileName, FULL_SIZE, GITHUB_SIZE, pictureToSave, planDownload } from '../src/download.js';
import { encodePng, readPng } from '../src/png.js';

const shapesUrl = new URL('../fixtures/shapes/manifest.json', import.meta.url);
const shapes = JSON.parse(await readFile(shapesUrl, 'utf8'));
const read = (path) => readFile(new URL(`../web/${path}`, import.meta.url), 'utf8');

/** The picture the page draws: pictureLayers, each layer read from its file or filled with the colour, then compositeLayers. */
async function drawPicture(manifest, selection, colour) {
  const { width, height } = manifest.canvas;
  const rasters = await Promise.all(
    pictureLayers(manifest, selection, colour).map((layer) =>
      'colour' in layer ? colourLayer(width, height, layer.colour) : readPng(resolveLayerUrl(layer.option.src, shapesUrl)),
    ),
  );
  return compositeLayers(width, height, rasters);
}

const pixel = (raster, x, y) => [...raster.data.subarray((y * raster.width + x) * 4, (y * raster.width + x) * 4 + 4)];

const selection = { background: 'grey', body: 'round', eyes: 'dots', mouth: 'line', headwear: 'cap' };

test('readColour takes #rrggbb in either case and nothing else', () => {
  assert.equal(readColour('#FF8800'), '#ff8800');
  assert.equal(readColour('#0a0b0c'), '#0a0b0c');
  for (const bad of [null, undefined, '', 'ff8800', '#f80', '#ff88001', '#gg0000', 12]) assert.equal(readColour(bad), null);
});

test('colourLayer is a full-canvas layer of one opaque colour, and refuses a value that is not a colour', () => {
  const layer = colourLayer(3, 2, '#102030');
  assert.equal(layer.width, 3);
  assert.equal(layer.height, 2);
  for (let i = 0; i < 6; i += 1) assert.deepEqual([...layer.data.subarray(i * 4, i * 4 + 4)], [16, 32, 48, 255]);
  assert.throws(() => colourLayer(3, 2, 'red'), RangeError);
});

test('pictureLayers puts the colour in place of the background layer, and draws the background with no colour', () => {
  const plain = pictureLayers(shapes, selection, null);
  assert.deepEqual(plain.map((layer) => layer.option.id), ['grey', 'round', 'dots', 'line', 'cap']);
  const coloured = pictureLayers(shapes, selection, '#FF8800');
  assert.equal(coloured.length, 5);
  assert.deepEqual(coloured[0], { group: shapes.groups[0], colour: '#ff8800' });
  assert.deepEqual(coloured.slice(1).map((layer) => layer.option.id), ['round', 'dots', 'line', 'cap']);
  // A value that is not a colour is the colour off.
  assert.deepEqual(pictureLayers(shapes, selection, 'nope'), plain);
});

test('the colour goes in the background group\'s place, also when that group is optional and its pick is None', () => {
  const groups = [shapes.groups[1], { ...shapes.groups[0], optional: true }, ...shapes.groups.slice(2)];
  const manifest = { ...shapes, groups };
  const layers = pictureLayers(manifest, { ...selection, background: null }, '#000000');
  assert.deepEqual(
    layers.map((layer) => ('colour' in layer ? layer.colour : layer.option.id)),
    ['round', '#000000', 'dots', 'line', 'cap'],
  );
});

test('a style with no background swatches offers no colour and draws its layers as they are', () => {
  const groups = shapes.groups.map((group) => (group.id === 'background' ? { ...group, id: 'backdrop' } : group));
  const manifest = { ...shapes, groups };
  assert.equal(offersColour(manifest), false);
  assert.equal(offersColour(shapes), true);
  const picks = { ...selection, backdrop: 'grey' };
  delete picks.background;
  assert.deepEqual(pictureLayers(manifest, picks, '#ff8800').map((layer) => layer.option.id), ['grey', 'round', 'dots', 'line', 'cap']);
  assert.equal(colourAfterRandomize(manifest, '#ff8800', {}), null);
});

test('the colour shows behind the character in the preview picture, and the character stays as it is', async () => {
  const plain = await drawPicture(shapes, selection, null);
  const coloured = await drawPicture(shapes, selection, '#ff8800');
  // The corner is background: grey with no colour, the colour with one.
  assert.notDeepEqual(pixel(plain, 0, 0), [255, 136, 0, 255]);
  assert.deepEqual(pixel(coloured, 0, 0), [255, 136, 0, 255]);
  // Each pixel the background shows through changes, and each other pixel is the same.
  const background = await readPng(resolveLayerUrl('layers/background/grey.png', shapesUrl));
  let changed = 0;
  let same = 0;
  for (let i = 0; i < plain.data.length; i += 4) {
    const shows = [0, 1, 2, 3].every((c) => plain.data[i + c] === background.data[i + c]);
    if (shows) {
      changed += 1;
      assert.deepEqual([...coloured.data.subarray(i, i + 4)], [255, 136, 0, 255]);
    } else {
      same += 1;
      assert.deepEqual([...coloured.data.subarray(i, i + 4)], [...plain.data.subarray(i, i + 4)]);
    }
  }
  assert.ok(changed > 0 && same > 0, 'the picture has background and character both');
});

test('the downloaded PNG has the colour behind the character, at full size and scaled down', async () => {
  const picture = await drawPicture(shapes, selection, '#336699');
  const plan = planDownload(shapes, selection, FULL_SIZE.id, '#336699');
  const saved = PNG.sync.read(encodePng(pictureToSave(picture, plan)));
  assert.deepEqual([...saved.data.subarray(0, 4)], [0x33, 0x66, 0x99, 255]);
  assert.deepEqual([...saved.data], [...picture.data]);
  const small = pictureToSave(picture, { scaled: true, width: 32, height: 32 });
  assert.deepEqual(pixel(small, 0, 0), [0x33, 0x66, 0x99, 255]);
});

test('the file name carries the colour in place of the background pick', () => {
  assert.equal(downloadFileName(shapes, selection, FULL_SIZE), 'agent-pfp-fixture-shapes-grey-round-dots-line-cap.png');
  assert.equal(downloadFileName(shapes, selection, FULL_SIZE, '#FF8800'), 'agent-pfp-fixture-shapes-ff8800-round-dots-line-cap.png');
  assert.equal(downloadFileName(shapes, selection, GITHUB_SIZE, '#ff8800'), 'agent-pfp-fixture-shapes-ff8800-round-dots-line-cap-500.png');
  assert.equal(planDownload(shapes, selection, FULL_SIZE.id, '#ff8800').fileName, 'agent-pfp-fixture-shapes-ff8800-round-dots-line-cap.png');
});

test('Randomize keeps the colour only while the background is locked', () => {
  assert.equal(colourAfterRandomize(shapes, '#ff8800', { background: true }), '#ff8800');
  assert.equal(colourAfterRandomize(shapes, '#ff8800', { background: false }), null);
  assert.equal(colourAfterRandomize(shapes, '#ff8800', {}), null);
  assert.equal(colourAfterRandomize(shapes, null, { background: true }), null);
});

test('Reset is on while a colour is on, also with the opening picks', () => {
  const start = defaultSelection(shapes);
  assert.equal(canReset(shapes, start, {}), false);
  assert.equal(canReset(shapes, start, {}, '#ff8800'), true);
});

test('the builder puts a colour input with its name in the swatch column', async () => {
  const js = await read('builder.js');
  assert.match(js, /input\.type = 'color';/);
  assert.match(js, /input\.setAttribute\('aria-label', COLOUR_INPUT_NAME\);/);
  assert.match(js, /swatchesEl\.append\(title, grid, makeColourInput\(\), makeLock\(group, locks\[group\.id\], true\)\);/);
  assert.equal(COLOUR_INPUT_NAME, 'Background colour');
});

test('the page draws with pictureLayers and the colour, and saves the colour the picture shows', async () => {
  const js = await read('builder.js');
  assert.match(js, /const layers = pictureLayers\(manifest, selection, colour\);/);
  assert.match(js, /'colour' in layer \? colourLayer\(width, height, layer\.colour\) : layerCache\.get\(layer\.option\.src\)/);
  assert.match(js, /const picture = compositeLayers\(width, height, rasters\);/);
  assert.match(js, /setFinished\(picture, selection, colour\);/);
  assert.match(js, /planDownload\(manifest, finishedSelection, pickedSize\(\), finishedColour\)/);
});

test('only a pick in the colour input turns the colour on, so opening the picker and closing it changes nothing', async () => {
  const js = await read('builder.js');
  const on = [...js.matchAll(/setBackgroundColour\(([^)]*)\)/g)].map((match) => match[1]).filter((arg) => arg !== 'null');
  // The change and input events, and Randomize keeping a colour behind a locked background. Nothing else.
  assert.deepEqual(on.sort(), ['colour', 'colourAfterRandomize(manifest, backgroundColour, locks', 'colourInputEl.value', 'target.value'].sort());
  const click = /swatchesEl\.addEventListener\('click', \(event\) => \{([\s\S]*?)\n    \}\);/.exec(js)[1];
  assert.doesNotMatch(click, /colourInputEl/);
  const input = /controlsEl\.addEventListener\('input', \(event\) => \{([\s\S]*?)\n    \}\);/.exec(js)[1];
  assert.match(input, /if \(event\.target !== colourInputEl/);
});

test('picking one of the style\'s backgrounds turns the colour off, the swatch picked before included', async () => {
  const js = await read('builder.js');
  // A swatch that changes the pick: the change event.
  assert.match(js, /if \(isSwatchInput\(target\)\) setBackgroundColour\(null\);\n\s*current\?\.render\(\{ settle: true \}\);/);
  // The swatch that was picked already: no change event comes, so the click turns the colour off.
  assert.match(js, /if \(!isSwatchInput\(event\.target\) \|\| backgroundColour === null\) return;\n\s*setBackgroundColour\(null\);\n\s*current\?\.render\(\{ settle: true \}\);/);
  // Reset and another style turn it off too, and Randomize asks colourAfterRandomize.
  const reset = /resetEl\.addEventListener\('click', \(\) => \{([\s\S]*?)\n    \}\);/.exec(js)[1];
  assert.match(reset, /setBackgroundColour\(null\);/);
  assert.match(js, /setBackgroundColour\(null\);\n\s*buildControls\(manifest\);/);
  assert.match(js, /setBackgroundColour\(colourAfterRandomize\(manifest, backgroundColour, locks\)\);/);
});
