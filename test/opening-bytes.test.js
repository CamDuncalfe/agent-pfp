import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { OPENING_LIMIT_BYTES, openingFiles } from '../bin/opening-bytes.js';
import { writeTiles } from '../bin/make-tiles.js';

const repo = fileURLToPath(new URL('..', import.meta.url));

test('opening the page on the alien with no tab clicked downloads under 2.5 MB from the site', async () => {
  const { files, total } = await openingFiles(repo);
  const paths = files.map((file) => file.path);
  // The measure: npm run opening prints this list.
  assert.ok(total < OPENING_LIMIT_BYTES, `${total} bytes: ${JSON.stringify(files)}`);
  assert.equal(OPENING_LIMIT_BYTES, 2_500_000);
  // Each file once, the character layer too.
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(paths.filter((path) => path === 'styles/alien/layers/character/alien.png').length, 1);
  // The preview's layers and the swatches' backgrounds, and no layer of a trait tab nobody opened.
  for (const path of ['styles/alien/layers/clothes/default.png', 'styles/alien/layers/eyes/default.png', 'styles/alien/layers/background/sage.png']) {
    assert.ok(paths.includes(path), path);
  }
  assert.ok(!paths.includes('styles/alien/layers/clothes/hoodie.png'));
  assert.ok(!paths.some((path) => path.startsWith('styles/alien/layers/headwear/') || path.startsWith('styles/alien/layers/eyewear/')));
  // One small picture per style for the Character tab, and no layer or manifest of another style.
  const index = JSON.parse(await readFile(join(repo, 'styles', 'index.json'), 'utf8'));
  for (const entry of index.styles) assert.ok(paths.includes(entry.tile), entry.tile);
  assert.ok(!paths.some((path) => /^styles\/(?!alien\/)[^/]+\/(layers\/|manifest\.json)/.test(path)));
  // The page and the code of both entry points are counted.
  for (const path of ['web/index.html', 'web/builder.css', 'web/builder.js', 'web/thumbnail-worker.js', 'web/layers.js', 'src/composite.js']) {
    assert.ok(paths.includes(path), path);
  }
});

test('the README gives the numbers npm run opening prints, rounded to a tenth of a MB', async () => {
  const { files, total } = await openingFiles(repo);
  const readme = await readFile(join(repo, 'README.md'), 'utf8');
  const said = [...readme.matchAll(/downloads about ([\d.]+) MB in (\d+) files from the site/g)];
  assert.equal(said.length, 1, 'the README gives the numbers once');
  const [, megabytes, count] = said[0];
  assert.equal(Number(count), files.length, `npm run opening lists ${files.length} files`);
  assert.equal(megabytes, (total / 1_000_000).toFixed(1), `npm run opening counts ${total} bytes`);
});

test('a style without a tile picture counts its manifest and opening layers, and a missing file stops the measure', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'agent-pfp-opening-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ['web', 'src', 'fixtures']) await cp(join(repo, dir), join(root, dir), { recursive: true });
  await mkdir(join(root, 'styles'));
  const index = JSON.parse(await readFile(join(repo, 'fixtures', 'index.json'), 'utf8'));
  index.styles[0].tile = 'fixtures/shapes/tile.png';
  const indexPath = join(root, 'styles', 'index.json');
  await writeFile(indexPath, JSON.stringify(index));

  await assert.rejects(openingFiles(root), /fixtures\/shapes\/tile\.png \(fixture-shapes tile picture\) is missing/);

  await writeTiles([indexPath]);
  const { files, total } = await openingFiles(root);
  const paths = files.map((file) => file.path);
  assert.ok(paths.includes('fixtures/shapes/tile.png'));
  // The blocks fixture names no tile, so the worker draws it from its manifest and opening layers.
  assert.ok(paths.includes('fixtures/blocks/manifest.json'));
  assert.ok(paths.some((path) => path.startsWith('fixtures/blocks/layers/')));
  let sum = 0;
  for (const path of paths) sum += (await stat(join(root, path))).size;
  assert.equal(total, sum);
});
