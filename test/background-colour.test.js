import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';

import {
  COLOUR_INPUT_NAME,
  COLOUR_VALUE,
  START_COLOUR,
  backgroundToCarry,
  carriedBackground,
  colourLayer,
  nextBackgroundBefore,
  parseColour,
  pickedColour,
  pictureLayers,
  randomizeKeepsColour,
  selectionBackground,
} from '../src/background-colour.js';
import { canReset, defaultSelection } from '../src/builder-layout.js';
import { startingLocks } from '../src/locks.js';
import { compositeLayers } from '../src/composite.js';
import { pictureToSave, planDownload } from '../src/download.js';
import { resolveSelection, validateManifest } from '../src/manifest.js';
import { encodePng, readPng } from '../src/png.js';
import { pageChoice } from '../src/thumbnails.js';

const SHAPES = new URL('../fixtures/shapes/', import.meta.url);
const read = (name) => readFile(new URL(`../web/${name}`, import.meta.url), 'utf8');

async function shapes() {
  return JSON.parse(await readFile(new URL('manifest.json', SHAPES), 'utf8'));
}

/** The shapes fixture with its groups in another order: the background in the middle, or last. */
function reordered(manifest, order) {
  return { ...manifest, groups: order.map((id) => manifest.groups.find((group) => group.id === id)) };
}

/** Draw a picture the way the builder page does: pictureLayers, the colour layer or the layer file, compositeLayers. */
async function draw(manifest, selection, colour) {
  const { width, height } = manifest.canvas;
  const rasters = await Promise.all(
    pictureLayers(manifest, selection, colour).map((layer) =>
      'colour' in layer ? colourLayer(width, height, layer.colour) : readPng(new URL(layer.option.src, SHAPES)),
    ),
  );
  return compositeLayers(width, height, rasters);
}

function pixel(raster, x, y) {
  const i = (y * raster.width + x) * 4;
  return Array.from(raster.data.slice(i, i + 4));
}

/** Where a layer has a pixel drawn, and where it has none. */
async function layerPixels(src) {
  const raster = await readPng(new URL(src, SHAPES));
  const drawn = [];
  const empty = [];
  for (let y = 0; y < raster.height; y += 1) {
    for (let x = 0; x < raster.width; x += 1) (raster.data[(y * raster.width + x) * 4 + 3] === 255 ? drawn : empty).push([x, y]);
  }
  return { raster, drawn, empty };
}

const SELECTION = { background: 'grey', body: 'round', eyes: 'dots', mouth: 'line', headwear: 'cap' };

test('criterion 1: the swatch column has a colour input and a plain colour tile in the background radio group', async () => {
  const js = await read('builder.js');
  assert.match(js, /input\.type = 'color';\n\s*input\.name = COLOUR_INPUT_NAME;\n\s*input\.value = START_COLOUR;/);
  assert.match(js, /input\.setAttribute\('aria-label', COLOUR_INPUT_LABEL\);/);
  // The tile is a radio button of the background group, so it and the style's swatches are one radio group.
  assert.match(js, /input\.type = 'radio';\n\s*input\.name = group\.id;\n\s*input\.value = COLOUR_VALUE;/);
  assert.match(js, /grid\.append\(makeColourTile\(group, input\.value\), input\);/);
  // The input's name has a colon, so no group's radio buttons and no Lock share it.
  assert.match(COLOUR_INPUT_NAME, /:/);
  assert.match(COLOUR_VALUE, /:/);
  assert.equal(validateManifest({ ...(await shapes()) }).ok, true);
});

test('criterion 2: the colour is behind the character in the preview and in the saved PNG', async () => {
  const manifest = await shapes();
  const picture = await draw(manifest, SELECTION, '#ff8800');
  const body = await layerPixels('layers/body/round.png');
  // A corner has no character layer on it, so it shows the colour.
  assert.deepEqual(pixel(picture, 0, 0), [255, 136, 0, 255]);
  // The body is drawn over the colour.
  const [x, y] = body.drawn[0];
  assert.deepEqual(pixel(picture, x, y), pixel(await draw(manifest, SELECTION, null), x, y));
  assert.notDeepEqual(pixel(picture, x, y), [255, 136, 0, 255]);

  // Download saves the finished picture: the PNG holds the same pixels, colour included.
  const plan = planDownload(manifest, SELECTION, 'full');
  const png = PNG.sync.read(encodePng(pictureToSave(picture, plan)));
  assert.deepEqual(Array.from(png.data.subarray(0, 4)), [255, 136, 0, 255]);
  assert.deepEqual(Buffer.from(png.data), Buffer.from(picture.data));

  // The page draws the preview from pictureLayers and the colour layer, and saves that finished picture.
  const js = await read('builder.js');
  assert.match(js, /const layers = pictureLayers\(manifest, selection, readColour\(manifest\)\);/);
  assert.match(js, /'colour' in layer \? colourLayer\(width, height, layer\.colour\) : layerCache\.get\(layer\.option\.src\)/);
  assert.match(js, /const picture = compositeLayers\(width, height, rasters\);\n\s*putPicture\(previewEl, picture\);/);
  assert.match(js, /setFinished\(picture, selection\);/);
});

test('criterion 3: picking one of the style\'s backgrounds turns the colour off', async () => {
  const manifest = await shapes();
  // The input keeps its colour, and the picture draws none while a style background is picked.
  assert.equal(pickedColour('grey', '#ff8800'), null);
  assert.equal(pickedColour('blue', '#ff8800'), null);
  assert.deepEqual(pictureLayers(manifest, SELECTION, null), resolveSelection(manifest, SELECTION));
  const drawn = await draw(manifest, SELECTION, null);
  const grey = await readPng(new URL('layers/background/grey.png', SHAPES));
  assert.deepEqual(pixel(drawn, 0, 0), pixel(grey, 0, 0));
  // While the colour is on, no style swatch is checked, so picking any of them, the one picked before too, is a change.
  const js = await read('builder.js');
  assert.match(js, /\/\/ A tile's radio button changes the picture\.\n\s*else current\?\.render\(\{ settle: true \}\);/);
  // Reset goes back to the first swatch and turns the colour off. While a colour is on, Reset is on.
  assert.equal(canReset(manifest, defaultSelection(manifest), startingLocks(manifest), '#ff8800'), true);
  assert.equal(canReset(manifest, defaultSelection(manifest), startingLocks(manifest), null), false);
});

test('criterion 4: the colour is under every layer, wherever the style puts its background group', async () => {
  const manifest = await shapes();
  const ids = manifest.groups.map((group) => group.id);
  const orders = [ids, ['body', 'eyes', 'background', 'mouth', 'headwear'], ['body', 'eyes', 'mouth', 'headwear', 'background']];
  for (const order of orders) {
    const style = reordered(manifest, order);
    const layers = pictureLayers(style, SELECTION, '#123456');
    assert.deepEqual(layers[0], { colour: '#123456' }, `${order}: the colour is first, at the bottom`);
    assert.ok(layers.slice(1).every((layer) => layer.group.id !== 'background'), `${order}: the background layer is left out`);
    assert.equal(layers.length, order.length);
    const picture = await draw(style, SELECTION, '#123456');
    // Each character layer shows over the colour: where a layer is opaque, the picture has its pixel or a later layer's.
    for (const { option } of layers.slice(1)) {
      const { drawn } = await layerPixels(option.src);
      for (const [x, y] of drawn) assert.notDeepEqual(pixel(picture, x, y), [0x12, 0x34, 0x56, 255], `${order}: ${option.src} at ${x},${y}`);
    }
    // Where no character layer draws anything, the picture is the colour.
    const touched = new Set();
    for (const { option } of layers.slice(1)) {
      const { raster } = await layerPixels(option.src);
      for (let i = 0; i < raster.data.length; i += 4) if (raster.data[i + 3] > 0) touched.add(i / 4);
    }
    assert.ok(touched.size < picture.width * picture.height, 'some pixels have no character layer');
    for (let p = 0; p < picture.width * picture.height; p += 1) {
      if (touched.has(p)) continue;
      assert.deepEqual(Array.from(picture.data.subarray(p * 4, p * 4 + 4)), [0x12, 0x34, 0x56, 255], `${order}: pixel ${p}`);
    }
  }
});

test('criterion 5: only a picked colour changes the picture, not opening and closing the picker', async () => {
  const js = await read('builder.js');
  // The colour input acts on its change event, in the form's change listener, which fires once a colour is picked.
  assert.match(js, /else if \(target\.name === COLOUR_INPUT_NAME\) \{\n\s*showColour\(\);\n\s*checkColourTile\(\);\n\s*current\?\.render\(\{ settle: true \}\);/);
  // No input listener: the live value while the picker is open, or one a cancelled picker puts back, never draws.
  assert.equal(/addEventListener\('input'/.test(js), false);
  // Without a change event the tile stays as it was, so the picture reads the same colour, or none.
  assert.equal(pickedColour('grey', START_COLOUR), null);
  assert.equal(pickedColour(COLOUR_VALUE, '#ff8800'), '#ff8800');
});

test('criterion 6: any colour can be picked, black included, and the same one again after a style background', async () => {
  const manifest = await shapes();
  // The input starts on black, and the plain colour tile draws it.
  assert.equal(START_COLOUR, '#000000');
  assert.equal(pickedColour(COLOUR_VALUE, START_COLOUR), '#000000');
  const black = await draw(manifest, SELECTION, pickedColour(COLOUR_VALUE, '#000000'));
  assert.deepEqual(pixel(black, 0, 0), [0, 0, 0, 255]);
  for (const colour of ['#000000', '#ffffff', '#FF0000', '#00ff00', '#0000ff', '#7f7f7f']) {
    const layer = colourLayer(2, 2, colour);
    assert.deepEqual(Array.from(layer.data.subarray(0, 4)), [...Object.values(parseColour(colour)), 255]);
  }
  // Colour, then a style background, then the plain colour tile again: the input kept its colour, so it comes back.
  const input = '#ff8800';
  assert.equal(pickedColour(COLOUR_VALUE, input), '#ff8800');
  assert.equal(pickedColour('blue', input), null);
  assert.equal(pickedColour(COLOUR_VALUE, input), '#ff8800');
  // Checking the tile is a change of the radio group, which redraws, so no new colour is needed for it.
  const js = await read('builder.js');
  assert.match(js, /pickedColour\(pickedValue\(background\), input\.value\)/);
});

test('the page remembers the last style background through nextBackgroundBefore', async () => {
  // A style background is remembered, the plain colour tile and no checked tile keep the one before.
  assert.equal(nextBackgroundBefore(undefined, 'grey'), 'grey');
  assert.equal(nextBackgroundBefore('grey', 'blue'), 'blue');
  assert.equal(nextBackgroundBefore('blue', COLOUR_VALUE), 'blue');
  assert.equal(nextBackgroundBefore('blue', undefined), 'blue');
  assert.equal(nextBackgroundBefore(undefined, COLOUR_VALUE), undefined);
  // A read with the colour on gives the background remembered from the read before.
  let before = nextBackgroundBefore(undefined, 'blue');
  before = nextBackgroundBefore(before, COLOUR_VALUE);
  assert.equal(selectionBackground(COLOUR_VALUE, before), 'blue');
  // The page keeps the value and asks src/ for the next one.
  const js = await read('builder.js');
  assert.match(js, /backgroundBefore = nextBackgroundBefore\(backgroundBefore, value\);\n\s*value = selectionBackground\(value, backgroundBefore\);/);
});

test('the selection keeps the background picked before the colour', () => {
  assert.equal(selectionBackground(COLOUR_VALUE, 'blue'), 'blue');
  assert.equal(selectionBackground('grey', 'blue'), 'grey');
  const group = { id: 'background', options: [{ id: 'grey' }, { id: 'blue' }] };
  assert.equal(pageChoice(group, selectionBackground(COLOUR_VALUE, 'blue')), 'blue');
});

test('a value that is not a colour draws no colour and a bad colour is refused', async () => {
  const manifest = await shapes();
  for (const value of ['', '#fff', 'red', '#12345g', '#1234567', undefined, null, 7]) {
    assert.equal(parseColour(value), null, String(value));
  }
  assert.equal(pickedColour(COLOUR_VALUE, 'red'), null);
  assert.throws(() => pictureLayers(manifest, SELECTION, 'red'), TypeError);
  assert.throws(() => colourLayer(2, 2, 'red'), TypeError);
  // A colour is written in lower case, so #FF8800 and #ff8800 are one colour.
  assert.equal(pickedColour(COLOUR_VALUE, '#FF8800'), '#ff8800');
});

test('Randomize keeps the colour only while the background is locked', () => {
  assert.equal(randomizeKeepsColour({ background: true }), true);
  assert.equal(randomizeKeepsColour({ background: false }), false);
  assert.equal(randomizeKeepsColour({}), false);
});

test('a style hands on the background its selection holds, the colour and whether the colour is on', () => {
  // One of the style's backgrounds is picked: it is carried, with the colour input's colour, and the colour is off.
  assert.deepEqual(backgroundToCarry('blue', undefined, '#000000'), { background: 'blue', colour: '#000000', colourOn: false });
  assert.deepEqual(backgroundToCarry('blue', 'grey', '#FF8800'), { background: 'blue', colour: '#ff8800', colourOn: false });
  // The plain colour tile is checked: the colour is on, and the background picked before it is carried under it.
  assert.deepEqual(backgroundToCarry(COLOUR_VALUE, 'grey', '#ff8800'), { background: 'grey', colour: '#ff8800', colourOn: true });
  assert.deepEqual(backgroundToCarry(COLOUR_VALUE, undefined, '#000000'), { background: undefined, colour: '#000000', colourOn: true });
  // An input value that isn't a colour carries the input's first colour, and draws none.
  assert.deepEqual(backgroundToCarry(COLOUR_VALUE, 'grey', 'red'), { background: 'grey', colour: START_COLOUR, colourOn: false });
  assert.deepEqual(backgroundToCarry(undefined, undefined, undefined), { background: undefined, colour: START_COLOUR, colourOn: false });
});

test('the next style opens on the same background when it has one with that id', async () => {
  const manifest = await shapes();
  // The shapes fixture has the backgrounds grey and blue.
  assert.deepEqual(carriedBackground(manifest, { background: 'blue', colour: '#000000', colourOn: false }), {
    background: 'blue',
    colour: '#000000',
    colourOn: false,
  });
  // A style with no background of that id opens on its own first one, and the colour still carries.
  assert.deepEqual(carriedBackground(manifest, { background: 'tomato', colour: '#ff8800', colourOn: false }), {
    background: 'grey',
    colour: '#ff8800',
    colourOn: false,
  });
  // The first style on the page has nothing carried and opens the way it always did.
  assert.deepEqual(carriedBackground(manifest, null), { background: undefined, colour: START_COLOUR, colourOn: false });
});

test('a plain colour stays on in the next style, over the background picked before it', async () => {
  const manifest = await shapes();
  const carried = backgroundToCarry(COLOUR_VALUE, 'blue', '#ff8800');
  const opened = carriedBackground(manifest, carried);
  assert.deepEqual(opened, { background: 'blue', colour: '#ff8800', colourOn: true });
  // The page remembers the carried background, so the selection under the colour reads it.
  const before = nextBackgroundBefore(undefined, opened.background);
  assert.equal(selectionBackground(COLOUR_VALUE, before), 'blue');
  // The picture of the next style draws the colour in place of that background.
  const selection = { ...SELECTION, background: 'blue' };
  const picture = await draw(manifest, selection, pickedColour(COLOUR_VALUE, opened.colour));
  const { empty } = await layerPixels('layers/body/round.png');
  assert.ok(empty.length > 0);
  // The corner is outside every layer but the background's, so it shows the colour and not the blue layer.
  assert.deepEqual(pixel(picture, 0, 0), [255, 136, 0, 255]);
  assert.notDeepEqual(pixel(await draw(manifest, selection, null), 0, 0), [255, 136, 0, 255]);
});

test("a plain colour carried to a style without the background under it sits on that style's first background", async () => {
  const manifest = await shapes();
  // The background under the colour, or none at all, is not one of this style's: the shapes fixture has grey and blue.
  for (const carried of [backgroundToCarry(COLOUR_VALUE, 'tomato', '#ff8800'), backgroundToCarry(COLOUR_VALUE, undefined, '#ff8800')]) {
    const opened = carriedBackground(manifest, carried);
    assert.deepEqual(opened, { background: 'grey', colour: '#ff8800', colourOn: true });
    // The page goes on the way it does for a carried background: the selection under the colour reads a real option,
    // and the picture draws the colour in its place.
    const background = selectionBackground(COLOUR_VALUE, nextBackgroundBefore(undefined, opened.background));
    assert.equal(background, 'grey');
    const selection = { ...SELECTION, background };
    const layers = pictureLayers(manifest, selection, pickedColour(COLOUR_VALUE, opened.colour));
    assert.deepEqual(layers[0], { colour: '#ff8800' });
    assert.ok(!layers.some(({ group }) => group?.id === 'background'));
    assert.deepEqual(pixel(await draw(manifest, selection, pickedColour(COLOUR_VALUE, opened.colour)), 0, 0), [255, 136, 0, 255]);
  }
});

test('a style with no swatches, or a carried value that is not a colour, opens the way a first style does', async () => {
  const manifest = await shapes();
  const first = { background: undefined, colour: START_COLOUR, colourOn: false };
  // One background is nothing to pick, so the style has no swatches and no colour input.
  const single = {
    ...manifest,
    groups: manifest.groups.map((group) => (group.id === 'background' ? { ...group, options: group.options.slice(0, 1) } : group)),
  };
  assert.deepEqual(carriedBackground(single, { background: 'grey', colour: '#ff8800', colourOn: true }), first);
  const none = { ...manifest, groups: manifest.groups.filter((group) => group.id !== 'background') };
  assert.deepEqual(carriedBackground(none, { background: 'grey', colour: '#ff8800', colourOn: true }), first);
  assert.deepEqual(carriedBackground(manifest, { background: 'grey', colour: 'red', colourOn: true }), {
    background: 'grey',
    colour: START_COLOUR,
    colourOn: false,
  });
});

test('the page hands the background to the next style through src/, and a link opens on its own picks', async () => {
  const js = await read('builder.js');
  // The style on screen is read before its swatches are cleared.
  assert.match(js, /if \(current\) rememberBackground\(current\.manifest\);\n\s*clearStyle\(\);/);
  assert.match(js, /carried = backgroundToCarry\(pickedValue\(group\), backgroundBefore, input\.value\);/);
  // The next style asks src/ what it opens with, and the remembered background comes from src/ too.
  assert.match(js, /const \{ background, colour, colourOn \} = carriedBackground\(manifest, carried\);/);
  assert.match(js, /backgroundBefore = nextBackgroundBefore\(undefined, background\);/);
  // The picks of a link win over the carried background.
  assert.match(js, /if \(linkedSelection\) writeSelection\(manifest, linkedSelection\);\n\s*\/\/[^\n]*\n\s*else openWithBackground\(manifest\);/);
});
