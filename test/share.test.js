import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { REDIRECT_PAGE, buildSite } from '../bin/build-site.js';
import { makeShareImages, shareImageBytes, styleReader, writeShareImages } from '../bin/make-share-images.js';
import { CARD, CARD_PICKS, DESCRIPTION, ICON, SHARE_TITLE, SITE_URL } from '../src/brand.js';
import { createRaster } from '../src/composite.js';
import { cutToPalette, paletteRaster } from '../src/palette.js';
import { encodePng, readPng } from '../src/png.js';
import { checkPicture } from '../src/render-check.js';
import { CARD_URL, finishedPicture, iconSelection, pickRect, pickSelection, rectHeight, shareTags } from '../src/share.js';

const repo = fileURLToPath(new URL('..', import.meta.url));

/** The nine selections the pictures are drawn from: the card's eight, then the icon's. */
async function shareSelections() {
  const openStyle = styleReader(repo);
  const selections = [];
  for (const [index, pick] of CARD_PICKS.entries()) {
    const where = `card cell ${index + 1} (${pick.style})`;
    const style = await openStyle(pick.style);
    selections.push({ where, ...style, selection: pickSelection(pick, style.manifest, where) });
  }
  const icon = await openStyle(ICON.style);
  selections.push({ where: `the icon (${ICON.style})`, ...icon, selection: iconSelection(icon.manifest) });
  return selections;
}

test('each of the nine selections passes the checks npm run check runs on a combination it draws', async () => {
  // A big style is sampled, so npm run check may never draw these nine.
  const selections = await shareSelections();
  assert.equal(selections.length, 9);
  for (const { where, manifest, loadLayer, selection } of selections) {
    const picture = await finishedPicture(manifest, selection, loadLayer);
    const issues = checkPicture(manifest, picture, selection);
    assert.deepEqual(issues.map((issue) => issue.message), [], where);
  }
});

test('checkPicture reports a see-through pixel in a share selection', async () => {
  const [{ manifest, loadLayer, selection }] = await shareSelections();
  assert.equal(manifest.canvas.opaque, true);
  const picture = await finishedPicture(manifest, selection, loadLayer);
  picture.data[3] = 0;
  assert.deepEqual(checkPicture(manifest, picture, selection).map((issue) => issue.kind).slice(0, 1), ['hole']);
});

test('the head of web/index.html holds the lines shareTags writes, in order and word for word', async () => {
  const html = await readFile(join(repo, 'web', 'index.html'), 'utf8');
  const block = shareTags('web/').map((tag) => `    ${tag}\n`).join('');
  assert.ok(html.includes(block), 'paste the lines of shareTags(\'web/\') from src/share.js into the head of web/index.html');
});

test('the card\'s alt text names each character and says nothing a cell may not show', () => {
  for (const pick of CARD_PICKS) assert.match(CARD.alt, new RegExp(`\\b${pick.style}\\b`), pick.style);
  // The alien's cell ends above its clothes and the raccoon wears no hat.
  assert.doesNotMatch(CARD.alt, /cloth|hat/i);
});

/** A root with web/ and two tiny pictures to write. */
async function writeRoot() {
  const base = await mkdtemp(join(tmpdir(), 'agent-pfp-write-'));
  const root = join(base, 'repo');
  await mkdir(join(root, 'web'), { recursive: true });
  const outside = join(base, 'outside.txt');
  await writeFile(outside, 'keep me');
  const card = createRaster(2, 2);
  card.data.set([10, 20, 30, 255, 40, 50, 60, 255, 10, 20, 30, 255, 200, 100, 0, 255]);
  const images = [
    { file: 'web/card.png', raster: card, palette: true },
    { file: 'web/icon-16.png', raster: createRaster(1, 1) },
  ];
  return { base, root, outside, images };
}

test('writeShareImages writes each picture into web/', async () => {
  const { base, root, images } = await writeRoot();
  try {
    await writeShareImages(root, images);
    const cardBytes = await readFile(join(root, 'web', 'card.png'));
    assert.equal(cardBytes[25], 3, 'the card is written with a palette');
    assert.deepEqual(Buffer.from((await readPng(join(root, 'web', 'card.png'))).data), Buffer.from(images[0].raster.data));
    const icon = await readFile(join(root, 'web', 'icon-16.png'));
    assert.ok(icon.equals(encodePng(images[1].raster)), 'the icon is written in full colour');
    assert.deepEqual((await readdir(join(root, 'web'))).sort(), ['card.png', 'icon-16.png'], 'no temporary file is left');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('writeShareImages refuses a picture path that is a symlink, and writes nothing', async () => {
  const { base, root, outside, images } = await writeRoot();
  try {
    await symlink(outside, join(root, 'web', 'icon-16.png'));
    await assert.rejects(writeShareImages(root, images), /icon-16\.png is a symlink/);
    assert.equal(await readFile(outside, 'utf8'), 'keep me');
    assert.deepEqual((await readdir(join(root, 'web'))).sort(), ['icon-16.png'], 'the card is not written either');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('a see-through card is refused before writeShareImages writes any picture', async () => {
  const { base, root, images } = await writeRoot();
  try {
    await writeFile(join(root, 'web', 'card.png'), 'old card');
    images[0].raster.data[3] = 0;
    await assert.rejects(writeShareImages(root, images), /pixel 0 is see-through/);
    assert.equal(await readFile(join(root, 'web', 'card.png'), 'utf8'), 'old card');
    assert.deepEqual(await readdir(join(root, 'web')), ['card.png'], 'no icon and no temporary file');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('writeShareImages refuses a web/ that is a symlink', async () => {
  const { base, root, images } = await writeRoot();
  try {
    const elsewhere = join(base, 'elsewhere');
    await mkdir(elsewhere);
    await rm(join(root, 'web'), { recursive: true });
    await symlink(elsewhere, join(root, 'web'));
    await assert.rejects(writeShareImages(root, images), /web is a symlink/);
    assert.deepEqual(await readdir(elsewhere), []);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('writeShareImages refuses a picture path that is a folder, and leaves the old card', async () => {
  const { base, root, images } = await writeRoot();
  try {
    await writeFile(join(root, 'web', 'card.png'), 'old card');
    await mkdir(join(root, 'web', 'icon-16.png'));
    await assert.rejects(writeShareImages(root, images), /icon-16\.png is not a file/);
    assert.equal(await readFile(join(root, 'web', 'card.png'), 'utf8'), 'old card');
    assert.deepEqual((await readdir(join(root, 'web'))).sort(), ['card.png', 'icon-16.png'], 'no temporary file is left');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('when a later rename fails, writeShareImages puts the old set back', async () => {
  const { base, root, images } = await writeRoot();
  try {
    await writeFile(join(root, 'web', 'card.png'), 'old card');
    let calls = 0;
    const failSecond = async (from, to) => {
      calls += 1;
      if (calls === 2) throw new Error('rename failed');
      const { rename } = await import('node:fs/promises');
      await rename(from, to);
    };
    await assert.rejects(writeShareImages(root, images, { rename: failSecond }), /rename failed/);
    assert.equal(calls, 2, 'the card was replaced before the icon failed');
    assert.equal(await readFile(join(root, 'web', 'card.png'), 'utf8'), 'old card');
    assert.deepEqual(await readdir(join(root, 'web')), ['card.png'], 'no new icon and no temporary file');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

/** A root whose styles/index.json lists the fixture styles, with the fixtures copied in. */
async function styleRoot() {
  const base = await mkdtemp(join(tmpdir(), 'agent-pfp-read-'));
  const root = join(base, 'repo');
  await cp(join(repo, 'fixtures'), join(root, 'fixtures'), { recursive: true });
  await mkdir(join(root, 'styles'));
  await cp(join(repo, 'fixtures', 'index.json'), join(root, 'styles', 'index.json'));
  const index = JSON.parse(await readFile(join(root, 'styles', 'index.json'), 'utf8'));
  const entry = index.styles[0];
  const manifestPath = join(root, ...entry.manifest.split('/'));
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  return { base, root, styleId: entry.id, manifestPath, manifest };
}

test('styleReader reads a layer inside the repository and refuses one that leads outside it', async () => {
  const { base, root, styleId, manifestPath, manifest } = await styleRoot();
  try {
    const option = manifest.groups[0].options[0];
    const style = await styleReader(root)(styleId);
    const layer = await style.loadLayer(option);
    assert.equal(layer.width, manifest.canvas.width);

    const layerPath = join(dirname(manifestPath), ...option.src.split('/'));
    const outside = join(base, 'outside.png');
    await cp(layerPath, outside);
    await rm(layerPath);
    await symlink(outside, layerPath);
    const again = await styleReader(root)(styleId);
    await assert.rejects(again.loadLayer(option), /leads to .*outside\.png, which is outside/);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('styleReader refuses a manifest and a style index that lead outside the repository', async () => {
  const { base, root, styleId, manifestPath } = await styleRoot();
  try {
    const outsideManifest = join(base, 'manifest.json');
    await cp(manifestPath, outsideManifest);
    await rm(manifestPath);
    await symlink(outsideManifest, manifestPath);
    await assert.rejects(styleReader(root)(styleId), /the manifest .* is outside/);

    const indexPath = join(root, 'styles', 'index.json');
    const outsideIndex = join(base, 'index.json');
    await cp(indexPath, outsideIndex);
    await rm(indexPath);
    await symlink(outsideIndex, indexPath);
    await assert.rejects(styleReader(root)(styleId), /the style index .* is outside/);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

/** A copy of the card's picks with one changed. */
function picksWith(index, change) {
  return CARD_PICKS.map((pick, at) => {
    const copy = { style: pick.style, selection: { ...pick.selection }, rect: { ...pick.rect } };
    if (at === index) change(copy);
    return copy;
  });
}

test('package.json runs bin/make-share-images.js', async () => {
  const pkg = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['share-images'], 'node bin/make-share-images.js');
});

test('the card is two rows of four 300 x 315 cells, and each rectangle has a cell\'s shape', () => {
  assert.equal(CARD_PICKS.length, 8);
  assert.deepEqual([CARD.width, CARD.height, CARD.columns, CARD.rows, CARD.cellWidth, CARD.cellHeight], [1200, 630, 4, 2, 300, 315]);
  assert.deepEqual(
    CARD_PICKS.map((pick) => pick.style),
    ['alien', 'bear', 'penguin', 'fox', 'duck', 'rabbit', 'raccoon', 'cyclops'],
  );
  for (const pick of CARD_PICKS) {
    assert.equal(rectHeight(pick.rect.width) / pick.rect.width, CARD.cellHeight / CARD.cellWidth, pick.style);
  }
  assert.equal(CARD_URL, 'https://camduncalfe.github.io/agent-pfp/web/card.png');
});

test('the pictures in web/ match the layers: the card and the three icons drawn again give the same pixels', async () => {
  const images = await makeShareImages({ root: repo });
  assert.deepEqual(
    images.map(({ file, raster }) => [file, raster.width, raster.height]),
    [
      ['web/card.png', 1200, 630],
      ['web/icon-16.png', 16, 16],
      ['web/icon-32.png', 32, 32],
      ['web/apple-touch-icon.png', 180, 180],
    ],
  );
  assert.deepEqual(images.map(({ palette }) => Boolean(palette)), [true, false, false, false], 'only the card has a palette');
  for (const { file, raster, palette } of images) {
    const saved = await readPng(join(repo, ...file.split('/')));
    assert.equal(`${saved.width}x${saved.height}`, `${raster.width}x${raster.height}`, `${file} has the size it is drawn at`);
    // The card is cut to its palette the way the script cuts it.
    const expected = palette ? paletteRaster(cutToPalette(raster)) : raster;
    // Compare without printing a million bytes when they differ.
    const differ = Buffer.compare(Buffer.from(saved.data), Buffer.from(expected.data)) !== 0;
    assert.ok(!differ, `${file} doesn't match the layers. Run npm run share-images and commit the result.`);
  }
});

/** The chunks of a PNG file, as [type, body]. */
function pngChunks(bytes) {
  const out = [];
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    out.push([bytes.toString('latin1', at + 4, at + 8), bytes.subarray(at + 8, at + 8 + length)]);
    at += 12 + length;
  }
  return out;
}

test('web/card.png is a PNG with a palette of 256 colours at most, 1200 x 630, opaque and under 300,000 bytes', async () => {
  const bytes = await readFile(join(repo, 'web', 'card.png'));
  assert.ok(bytes.length < 300_000, `web/card.png is ${bytes.length} bytes, and it has to be under 300,000`);
  const parts = pngChunks(bytes);
  const types = parts.map(([type]) => type);
  const header = parts[0][1];
  assert.equal(types[0], 'IHDR');
  assert.deepEqual([header.readUInt32BE(0), header.readUInt32BE(4)], [1200, 630]);
  assert.equal(header[9], 3, 'colour type 3, a palette');
  assert.equal(header[8], 8, '8 bits a pixel');
  const palette = parts.find(([type]) => type === 'PLTE')[1];
  assert.ok(palette.length % 3 === 0 && palette.length / 3 <= 256, `the palette holds ${palette.length / 3} colours`);
  assert.ok(!types.includes('tRNS'), 'no palette colour is see-through');
});

test('the card with a palette is off the full-colour card by 64 at most in a channel, and by under 2 on average', async () => {
  const [{ raster }] = await makeShareImages({ root: repo });
  const saved = await readPng(join(repo, 'web', 'card.png'));
  assert.equal(saved.data.length, raster.data.length);
  let worst = 0;
  let total = 0;
  for (let at = 0; at < raster.data.length; at += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      const off = Math.abs(saved.data[at + channel] - raster.data[at + channel]);
      total += off;
      if (off > worst) worst = off;
    }
  }
  const average = total / ((raster.data.length / 4) * 3);
  assert.ok(worst <= 64, `a channel is off by ${worst}`);
  assert.ok(average < 2, `the average is ${average}`);
});

test('the icon files hold the bytes the script writes for them, in full colour', async () => {
  const icons = (await makeShareImages({ root: repo })).slice(1);
  for (const image of icons) {
    const bytes = await readFile(join(repo, ...image.file.split('/')));
    assert.ok(shareImageBytes(image).equals(bytes), `${image.file} is not the bytes encodePng writes`);
    assert.ok(shareImageBytes(image).equals(encodePng(image.raster)), image.file);
  }
});

test('package.json still has pngjs as its one dependency', async () => {
  const pkg = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), ['pngjs']);
});

test('the card is opaque, so no cell shows through', async () => {
  const card = await readPng(join(repo, 'web', 'card.png'));
  for (let i = 3; i < card.data.length; i += 4) {
    if (card.data[i] !== 255) assert.fail(`pixel ${(i - 3) / 4} of web/card.png is see-through`);
  }
});

test('a pick that names an option its style does not have fails', async () => {
  const picks = picksWith(1, (pick) => {
    pick.selection.headwear = 'tinfoil-hat'; // the alien has it, the bear doesn't
  });
  await assert.rejects(makeShareImages({ root: repo, picks }), /card cell 2 \(bear\): group "headwear" has no option "tinfoil-hat"/);
});

test('a pick that names a group its style does not have fails', async () => {
  // Cell 2 has no mouth, because the bear has no mouth group.
  const picks = picksWith(1, (pick) => {
    pick.selection.mouth = 'toothpick';
  });
  await assert.rejects(makeShareImages({ root: repo, picks }), /card cell 2 \(bear\): selection names unknown group "mouth"/);
});

test('a pick that leaves out a group with a choice fails, and one that leaves out the character keeps its one option', async () => {
  assert.ok(CARD_PICKS.every((pick) => !Object.hasOwn(pick.selection, 'character')));
  const picks = picksWith(0, (pick) => {
    delete pick.selection.eyewear; // optional, but the pick has to say "none" with null
  });
  await assert.rejects(makeShareImages({ root: repo, picks }), /card cell 1 \(alien\): the pick doesn't say what to use in group "eyewear"/);
});

test('a pick of a style the index does not list fails', async () => {
  const picks = picksWith(7, (pick) => {
    pick.style = 'dragon';
  });
  await assert.rejects(makeShareImages({ root: repo, picks }), /lists no style "dragon"/);
});

test('a rectangle that leaves the canvas fails', async (t) => {
  const cases = [
    ['right edge', { x: 400, y: 20, width: 700 }, /card cell 1 \(alien\): the rectangle 400, 20, 700 x 735 leaves the 1024x1024 canvas/],
    ['bottom edge', { x: 150, y: 300, width: 700 }, /leaves the 1024x1024 canvas/],
    ['left of the canvas', { x: -1, y: 20, width: 700 }, /not whole pixels/],
    ['height not whole pixels', { x: 150, y: 20, width: 701 }, /not whole pixels/],
  ];
  for (const [name, rect, error] of cases) {
    await t.test(name, async () => {
      const picks = picksWith(0, (pick) => {
        pick.rect = rect;
      });
      await assert.rejects(makeShareImages({ root: repo, picks }), error);
    });
  }
});

test('a rectangle that touches the canvas edge is inside it', () => {
  const manifest = { canvas: { width: 1024, height: 1024 } };
  assert.deepEqual(pickRect({ rect: { x: 324, y: 289, width: 700 } }, manifest, 'edge'), { x: 324, y: 289, width: 700, height: 735 });
  assert.throws(() => pickRect({ rect: { x: 325, y: 289, width: 700 } }, manifest, 'edge'), /leaves the 1024x1024 canvas/);
});

/** The share tags of a page, as [tag, key, value] in the order they appear. */
function readShareTags(html) {
  const head = /<head>([\s\S]*?)<\/head>/.exec(html)[1];
  const tags = [];
  for (const match of head.matchAll(/<meta (name|property)="([^"]+)" content="([^"]*)" \/>/g)) {
    tags.push(['meta', match[2], match[3]]);
  }
  for (const match of head.matchAll(/<link rel="(icon|apple-touch-icon)"([^>]*)\/>/g)) {
    const sizes = /sizes="([^"]+)"/.exec(match[2])?.[1];
    const href = /href="([^"]+)"/.exec(match[2])?.[1];
    tags.push([match[1], sizes, href]);
  }
  return tags.filter(([kind, key]) => kind !== 'meta' || key !== 'viewport');
}

const unescape = (text) => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** What each page has to have, from src/brand.js. */
function expectedTags(pageFolder) {
  return [
    ['meta', 'description', DESCRIPTION],
    ['meta', 'og:title', SHARE_TITLE],
    ['meta', 'og:description', DESCRIPTION],
    ['meta', 'og:type', 'website'],
    ['meta', 'og:url', SITE_URL],
    ['meta', 'og:image', `${SITE_URL}web/card.png`],
    ['meta', 'og:image:width', String(CARD.width)],
    ['meta', 'og:image:height', String(CARD.height)],
    ['meta', 'og:image:alt', CARD.alt],
    ['meta', 'twitter:card', 'summary_large_image'],
    ['icon', '16x16', `${pageFolder}icon-16.png`],
    ['icon', '32x32', `${pageFolder}icon-32.png`],
    ['apple-touch-icon', '180x180', `${pageFolder}apple-touch-icon.png`],
  ];
}

test('the builder page and the entry page have the share tags from src/brand.js', async () => {
  const builder = await readFile(join(repo, 'web', 'index.html'), 'utf8');
  const pages = [
    ['web/index.html', builder, ''],
    ['the entry page', REDIRECT_PAGE, 'web/'],
  ];
  assert.equal(SITE_URL, 'https://camduncalfe.github.io/agent-pfp/');
  for (const [name, html, folder] of pages) {
    const tags = readShareTags(html).map(([kind, key, value]) => [kind, key, unescape(value)]);
    assert.deepEqual(tags, expectedTags(folder), name);
  }
  // The icon files are the ones the script writes.
  assert.deepEqual(
    ICON.files.map(({ file }) => file),
    ['web/icon-16.png', 'web/icon-32.png', 'web/apple-touch-icon.png'],
  );
});

test('in the built site each icon link of both pages leads to a file the site holds', async () => {
  const out = await mkdtemp(join(tmpdir(), 'agent-pfp-share-'));
  try {
    await buildSite({ root: repo, out });
    for (const [page, folder] of [['index.html', ''], ['web/index.html', 'web/']]) {
      const html = await readFile(join(out, ...page.split('/')), 'utf8');
      const links = readShareTags(html).filter(([kind]) => kind !== 'meta');
      assert.equal(links.length, 3, page);
      for (const [, sizes, href] of links) {
        assert.ok(!href.startsWith('/') && !/^[a-z]+:/i.test(href), `${page}: ${href} is relative`);
        const icon = await readPng(join(out, ...`${folder}${href}`.split('/')));
        assert.equal(`${icon.width}x${icon.height}`, sizes, `${page}: ${href}`);
      }
    }
    const card = await readPng(join(out, 'web', 'card.png'));
    assert.equal(`${card.width}x${card.height}`, '1200x630');
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
