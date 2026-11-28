import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { validateManifest } from '../src/manifest.js';
import { defaultSelection } from '../src/builder-layout.js';
import {
  COPY_LINK_TEXT,
  LINK_COPIED_TEXT,
  STYLE_PARAM,
  addressGroups,
  addressWithPicks,
  picksFromSearch,
  picksToSearch,
} from '../src/address.js';

const shapes = JSON.parse(await readFile(new URL('../fixtures/shapes/manifest.json', import.meta.url), 'utf8'));

/** The fixture with a group that has one choice and so nothing to pick. */
function withOneChoiceGroup() {
  const manifest = structuredClone(shapes);
  manifest.groups.splice(1, 0, {
    id: 'skin',
    label: 'Skin',
    base: true,
    options: [{ id: 'plain', label: 'Plain', src: 'layers/body/round.png' }],
  });
  return manifest;
}

const picked = { background: 'blue', body: 'square', eyes: 'bars', mouth: 'open', headwear: 'tall' };

test('the fixture is a valid manifest', () => {
  assert.equal(validateManifest(shapes).ok, true);
});

test('the address carries the style and the pick in every group, the background included, in manifest order', () => {
  assert.equal(
    picksToSearch('fixture-shapes', shapes, picked),
    '?style=fixture-shapes&background=blue&body=square&eyes=bars&mouth=open&headwear=tall',
  );
  assert.deepEqual(addressGroups(shapes).map((group) => group.id), ['background', 'body', 'eyes', 'mouth', 'headwear']);
});

test('None in an optional group is the group with nothing after the "="', () => {
  const search = picksToSearch('fixture-shapes', shapes, { ...picked, headwear: null });
  assert.match(search, /&headwear=$/);
  assert.equal(picksFromSearch(shapes, search).headwear, null);
});

test('a group with one choice has no pick and stays out of the address, and its option is still in the selection', () => {
  const manifest = withOneChoiceGroup();
  assert.equal(validateManifest(manifest).ok, true);
  const search = picksToSearch('fixture-shapes', manifest, { ...picked, skin: 'plain' });
  assert.doesNotMatch(search, /skin/);
  assert.equal(picksFromSearch(manifest, `${search}&skin=other`).skin, 'plain');
});

test('a group called "style" stays out, so the style parameter is never overwritten', () => {
  const manifest = structuredClone(shapes);
  manifest.groups[1].id = STYLE_PARAM;
  const search = picksToSearch('fixture-shapes', manifest, { ...picked, style: 'square', body: undefined });
  assert.equal(new URLSearchParams(search).getAll('style').length, 1);
  assert.equal(new URLSearchParams(search).get('style'), 'fixture-shapes');
  assert.equal(picksFromSearch(manifest, search).style, 'round');
});

test('the address follows the picks: each change replaces the query, keeps the path and the fragment, and drops the last style\'s picks', () => {
  const first = addressWithPicks('https://example.com/agent-pfp/web/?style=other&hat=crown#top', 'fixture-shapes', shapes, picked);
  assert.equal(
    first,
    'https://example.com/agent-pfp/web/?style=fixture-shapes&background=blue&body=square&eyes=bars&mouth=open&headwear=tall#top',
  );
  const next = addressWithPicks(first, 'fixture-shapes', shapes, { ...picked, background: 'grey' });
  assert.equal(new URL(next).searchParams.get('background'), 'grey');
  assert.equal([...new URL(next).searchParams.keys()].length, 6);
});

test('an address with picks reads back to the same selection', () => {
  assert.deepEqual(picksFromSearch(shapes, picksToSearch('fixture-shapes', shapes, picked)), picked);
  assert.deepEqual(picksFromSearch(shapes, picksToSearch('fixture-shapes', shapes, { ...picked, headwear: null })), {
    ...picked,
    headwear: null,
  });
});

test('a pick the style doesn\'t have falls back to the first option in its group, and the other picks still load', () => {
  const selection = picksFromSearch(shapes, '?style=fixture-shapes&background=purple&body=square&eyes=bars&mouth=open&headwear=crown');
  assert.deepEqual(selection, { background: 'grey', body: 'square', eyes: 'bars', mouth: 'open', headwear: null });
  // An empty value is None, which a required group doesn't have, so it falls back too.
  assert.equal(picksFromSearch(shapes, '?background=').background, 'grey');
});

test('a group the address leaves out opens on its first tile, and with no picks the page opens as it always has', () => {
  assert.deepEqual(picksFromSearch(shapes, '?style=fixture-shapes&eyes=bars'), { ...defaultSelection(shapes), eyes: 'bars' });
  for (const search of ['', '?', '?style=fixture-shapes']) {
    assert.deepEqual(picksFromSearch(shapes, search), defaultSelection(shapes), search);
  }
});

test('a parameter that names no group is ignored, and a repeated one counts once, the first', () => {
  const selection = picksFromSearch(shapes, 'style=fixture-shapes&crown=gold&eyes=bars&eyes=dots&__proto__=x');
  assert.deepEqual(selection, { ...defaultSelection(shapes), eyes: 'bars' });
  assert.deepEqual(Object.keys(selection), shapes.groups.map((group) => group.id));
});

test('the Copy link button says Copy link, then Link copied', () => {
  assert.equal(COPY_LINK_TEXT, 'Copy link');
  assert.equal(LINK_COPIED_TEXT, 'Link copied');
});
