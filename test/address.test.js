import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { validateManifest } from '../src/manifest.js';
import { defaultSelection } from '../src/builder-layout.js';
import {
  ADDRESS_RETRY_MS,
  COPY_LINK_TEXT,
  LINK_COPIED_TEXT,
  STYLE_PARAM,
  addressGroups,
  addressWithPicks,
  addressWithStyle,
  copyLinkText,
  createAddressWriter,
  createLinkedPicks,
  linkedPicks,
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

const page = 'https://example.test/web/';
const linkSearch = '?style=fixture-shapes&eyes=bars';

test('Link copied shows only while the address on the clipboard is the page\'s address', () => {
  const copied = `${page}${linkSearch}`;
  assert.equal(copyLinkText(null, copied), COPY_LINK_TEXT);
  assert.equal(copyLinkText(copied, copied), LINK_COPIED_TEXT);
  // A pick changed the address, during the moment or while the clipboard was busy.
  assert.equal(copyLinkText(copied, `${page}?style=fixture-shapes&eyes=dots`), COPY_LINK_TEXT);
});

test('while a style loads the address has its style and nothing else, and keeps the path and the fragment', () => {
  assert.equal(addressWithStyle(`${page}?style=old&eyes=bars#top`, 'fixture-shapes'), `${page}?style=fixture-shapes#top`);
});

test('a link\'s picks are kept for the style it names, and dropped when the page has no such style', () => {
  assert.deepEqual(linkedPicks('fixture-shapes', '', linkSearch), { styleId: 'fixture-shapes', search: linkSearch });
  assert.equal(linkedPicks('fixture-shapes', 'There is no style called "gone". Here is Shapes.', '?style=gone&eyes=bars'), null);
});

test('the link\'s style opens on its picks, once', () => {
  const picks = createLinkedPicks(linkedPicks('fixture-shapes', '', linkSearch));
  assert.equal(picks.open('fixture-shapes'), true);
  assert.deepEqual(picks.take(shapes), { ...defaultSelection(shapes), eyes: 'bars' });
  // Opened again later, the style opens without the link's picks.
  assert.equal(picks.open('fixture-shapes'), false);
  assert.equal(picks.take(shapes), null);
});

test('another style picked while the link\'s style loads drops the picks, and they don\'t come back', () => {
  const picks = createLinkedPicks(linkedPicks('fixture-shapes', '', linkSearch));
  assert.equal(picks.open('fixture-shapes'), true);
  assert.equal(picks.open('other'), false);
  assert.equal(picks.take(shapes), null);
  assert.equal(picks.open('fixture-shapes'), false);
});

test('the link\'s style failing before its first render drops the picks, from the address too', () => {
  const picks = createLinkedPicks(linkedPicks('fixture-shapes', '', linkSearch));
  assert.equal(picks.open('fixture-shapes'), true);
  // The address still has the link's picks, so the page writes the style alone.
  assert.equal(picks.fail('fixture-shapes'), true);
  // Opened again, the style opens without the link's picks.
  assert.equal(picks.open('fixture-shapes'), false);
  assert.equal(picks.take(shapes), null);
  // A second failure finds the address already without the picks.
  assert.equal(picks.fail('fixture-shapes'), false);
});

test('a failure after the picks were taken, before the render wrote the address, still drops them from the address', () => {
  const picks = createLinkedPicks(linkedPicks('fixture-shapes', '', linkSearch));
  picks.open('fixture-shapes');
  picks.take(shapes);
  assert.equal(picks.fail('fixture-shapes'), true);
});

test('a style failing without the link\'s picks in the address leaves the address alone', () => {
  // Another style was opened, and the page wrote that style alone in the address when it started to load.
  const picks = createLinkedPicks(linkedPicks('fixture-shapes', '', linkSearch));
  picks.open('fixture-shapes');
  picks.open('other');
  assert.equal(picks.fail('other'), false);
  // An address with an unknown style never kept picks.
  const unknown = createLinkedPicks(linkedPicks('fixture-shapes', 'notice', '?style=gone&eyes=bars'));
  unknown.open('fixture-shapes');
  assert.equal(unknown.fail('fixture-shapes'), false);
});

test('an address with an unknown style has no picks to keep', () => {
  const picks = createLinkedPicks(linkedPicks('fixture-shapes', 'notice', '?style=gone&eyes=bars'));
  assert.equal(picks.open('fixture-shapes'), false);
  assert.equal(picks.take(shapes), null);
});

/** A writer whose browser refuses writes while `refuse` is true, with the waits run by hand. */
function writerWithLimit(start) {
  const browser = { href: start, refuse: false, calls: 0 };
  const waits = [];
  const writer = createAddressWriter(
    (href) => {
      browser.calls += 1;
      if (browser.refuse) throw new DOMException('Attempt to use history.replaceState() more than 100 times per 10 seconds', 'SecurityError');
      browser.href = href;
    },
    (run, ms) => waits.push({ run, ms }),
    start,
  );
  return { browser, waits, writer };
}

test('the address is written at once while the browser allows it, and the same address is not written again', () => {
  const { browser, waits, writer } = writerWithLimit(`${page}?style=fixture-shapes`);
  writer.set(`${page}${linkSearch}`);
  assert.equal(browser.href, `${page}${linkSearch}`);
  writer.set(`${page}${linkSearch}`);
  assert.equal(browser.calls, 1);
  assert.equal(waits.length, 0);
});

test('a refused write never throws, and the newest address is written after the wait', () => {
  const { browser, waits, writer } = writerWithLimit(`${page}?style=fixture-shapes`);
  browser.refuse = true;
  assert.doesNotThrow(() => writer.set(`${page}?style=fixture-shapes&eyes=bars`));
  assert.equal(writer.latest, `${page}?style=fixture-shapes&eyes=bars`);
  assert.deepEqual(waits.map(({ ms }) => ms), [ADDRESS_RETRY_MS]);
  // Picks made during the wait replace each other and ask the browser nothing.
  writer.set(`${page}?style=fixture-shapes&eyes=dots`);
  writer.set(`${page}?style=fixture-shapes&eyes=none`);
  assert.equal(browser.calls, 1);
  assert.equal(waits.length, 1);
  // Still refused after the wait: one more try, one more wait.
  waits.shift().run();
  assert.equal(browser.calls, 2);
  assert.equal(waits.length, 1);
  browser.refuse = false;
  waits.shift().run();
  assert.equal(browser.href, `${page}?style=fixture-shapes&eyes=none`);
  assert.equal(waits.length, 0);
  // Back to writing at once.
  writer.set(`${page}?style=fixture-shapes&eyes=bars`);
  assert.equal(browser.href, `${page}?style=fixture-shapes&eyes=bars`);
});

test('a wait that ends on the address already written writes nothing', () => {
  const start = `${page}?style=fixture-shapes`;
  const { browser, waits, writer } = writerWithLimit(start);
  browser.refuse = true;
  writer.set(`${page}${linkSearch}`);
  writer.set(start);
  browser.refuse = false;
  waits.shift().run();
  assert.equal(browser.calls, 1);
  assert.equal(browser.href, start);
});
