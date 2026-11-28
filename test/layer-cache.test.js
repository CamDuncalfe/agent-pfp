import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PAGE_LAYER_BYTES, THUMBNAIL_LAYER_BYTES, createFileCache, createLayerCache } from '../src/layer-cache.js';

/** A loader that makes a layer of `bytes` bytes and counts its loads. */
function counting(bytes = 10) {
  const loads = [];
  const load = (src) => {
    loads.push(src);
    return { width: 1, height: 1, data: new Uint8ClampedArray(bytes) };
  };
  return { load, loads };
}

test('a layer is loaded once and comes back from the cache after that', async () => {
  const { load, loads } = counting();
  const cache = createLayerCache(load, 100);
  const first = await cache.get('a.png');
  assert.equal(await cache.get('a.png'), first);
  assert.deepEqual(loads, ['a.png']);
  assert.equal(cache.bytes, 10);
});

test('the oldest layers are dropped when the cache goes over its limit', async () => {
  const { load, loads } = counting(10);
  const cache = createLayerCache(load, 25);
  for (const src of ['a', 'b', 'c', 'd']) await cache.get(src);
  assert.deepEqual(cache.sources, ['c', 'd']);
  assert.equal(cache.bytes, 20);
  await cache.get('a');
  assert.deepEqual(loads, ['a', 'b', 'c', 'd', 'a'], 'a dropped layer is loaded again');
});

test('a layer used again becomes the newest and stays', async () => {
  const { load } = counting(10);
  const cache = createLayerCache(load, 25);
  await cache.get('a');
  await cache.get('b');
  await cache.get('a');
  await cache.get('c');
  assert.deepEqual(cache.sources, ['a', 'c']);
});

test('a layer bigger than the limit is kept until the next one comes', async () => {
  const { load } = counting(50);
  const cache = createLayerCache(load, 25);
  await cache.get('big');
  assert.deepEqual(cache.sources, ['big']);
  await cache.get('next');
  assert.deepEqual(cache.sources, ['next']);
});

test('a layer that is still loading is never dropped', async () => {
  let release;
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  const cache = createLayerCache((src) => (src === 'slow' ? slow : { data: new Uint8ClampedArray(30) }), 25);
  const pending = cache.get('slow');
  await cache.get('fast');
  assert.ok(cache.sources.includes('slow'));
  release({ data: new Uint8ClampedArray(30) });
  await pending;
  assert.deepEqual(cache.sources, ['slow'], 'the newest load stays, the older one goes');
});

test('a failed load is dropped, so the next get tries again', async () => {
  let fail = true;
  const cache = createLayerCache(() => {
    if (fail) throw new Error('HTTP 404');
    return { data: new Uint8ClampedArray(4) };
  }, 100);
  await assert.rejects(cache.get('a'), /HTTP 404/);
  assert.deepEqual(cache.sources, []);
  fail = false;
  assert.equal((await cache.get('a')).data.length, 4);
});

test('the limits fit the alien: the page holds its 7 layers and the worker one group with them', () => {
  const layer = 1024 * 1024 * 4;
  assert.ok(PAGE_LAYER_BYTES >= 7 * layer);
  // 7 layers on screen and the 10 options of the biggest group.
  assert.ok(THUMBNAIL_LAYER_BYTES >= 17 * layer);
  assert.throws(() => createLayerCache(() => null, -1), RangeError);
});

test('a file is fetched once, also when two callers ask for it at the same time', async () => {
  const url = 'https://example.test/styles/alien/layers/character/alien.png';
  const fetched = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const files = createFileCache(async (key) => {
    fetched.push(key);
    await gate;
    return `bytes of ${key}`;
  });
  // The preview and the thumbnail worker both ask for the character layer before it has arrived.
  const preview = files.get(url);
  const worker = files.get(new URL(url));
  release();
  assert.equal(await preview, `bytes of ${url}`);
  assert.equal(await worker, await preview);
  // Asked again later, it comes from the cache.
  assert.equal(await files.get(url), await preview);
  assert.deepEqual(fetched, [url]);
  assert.deepEqual(files.urls, [url]);
});

test('a failed fetch is dropped, so the next ask fetches again', async () => {
  let calls = 0;
  const files = createFileCache((url) => {
    calls += 1;
    if (calls === 1) throw new Error(`HTTP 503 for ${url}`);
    return 'bytes';
  });
  await assert.rejects(files.get('a.png'), /HTTP 503/);
  assert.deepEqual(files.urls, []);
  assert.equal(await files.get('a.png'), 'bytes');
  assert.equal(calls, 2);
});

test('a decoded layer the layer cache dropped is decoded again from its file, with no new fetch', async () => {
  let fetches = 0;
  const files = createFileCache((url) => {
    fetches += 1;
    return url;
  });
  let decodes = 0;
  const layers = createLayerCache(async (src) => {
    await files.get(src);
    decodes += 1;
    return { width: 1, height: 1, data: new Uint8ClampedArray(10) };
  }, 15);
  for (const src of ['a', 'b', 'a', 'b']) await layers.get(src);
  // The cache holds one decoded layer at a time, so each get decodes again, from the file fetched the first time.
  assert.equal(decodes, 4);
  assert.equal(fetches, 2);
});
