import { test } from 'node:test';
import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { replaceFiles } from '../src/replace-files.js';

/** A repository folder with a pictures/ folder, and a folder outside it. */
async function place(t) {
  const root = await mkdtemp(join(tmpdir(), 'agent-pfp-replace-'));
  const outside = await mkdtemp(join(tmpdir(), 'agent-pfp-replace-outside-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(outside, { recursive: true, force: true })]));
  await mkdir(join(root, 'pictures'));
  const files = (names) => names.map((name) => ({ path: join(root, 'pictures', name), bytes: Buffer.from(`new ${name}`), root }));
  return { root, outside, files };
}

const listed = (dir) => readdir(dir).then((names) => names.sort());

test('each file is written, new or in place of an old one, and no new file is left beside it', async (t) => {
  const { root, files } = await place(t);
  await writeFile(join(root, 'pictures', 'a.png'), 'old a');
  await replaceFiles(files(['a.png', 'b.png']));
  assert.equal(await readFile(join(root, 'pictures', 'a.png'), 'utf8'), 'new a.png');
  assert.equal(await readFile(join(root, 'pictures', 'b.png'), 'utf8'), 'new b.png');
  assert.deepEqual(await listed(join(root, 'pictures')), ['a.png', 'b.png']);
});

test('a path that is a hard link is replaced, and the file it shares bytes with keeps them', async (t) => {
  const { root, outside, files } = await place(t);
  // One link to a layer inside the repository, one to a file outside it.
  const layer = join(root, 'layer.png');
  const elsewhere = join(outside, 'elsewhere.png');
  await writeFile(layer, 'layer bytes');
  await writeFile(elsewhere, 'outside bytes');
  await link(layer, join(root, 'pictures', 'a.png'));
  await link(elsewhere, join(root, 'pictures', 'b.png'));
  await replaceFiles(files(['a.png', 'b.png']));
  assert.equal(await readFile(layer, 'utf8'), 'layer bytes');
  assert.equal(await readFile(elsewhere, 'utf8'), 'outside bytes');
  assert.equal(await readFile(join(root, 'pictures', 'a.png'), 'utf8'), 'new a.png');
  assert.notEqual((await stat(layer)).ino, (await stat(join(root, 'pictures', 'a.png'))).ino);
  assert.equal((await stat(layer)).nlink, 1);
});

test('a path that is a symlink, a folder that is a symlink, or a folder at a path is refused, and nothing is written', async (t) => {
  await t.test('a symlinked path', async (t2) => {
    const { root, outside, files } = await place(t2);
    const victim = join(outside, 'victim.png');
    await writeFile(victim, 'victim');
    await symlink(victim, join(root, 'pictures', 'b.png'));
    await assert.rejects(replaceFiles(files(['a.png', 'b.png'])), /b\.png is a symlink/);
    assert.equal(await readFile(victim, 'utf8'), 'victim');
    assert.deepEqual(await listed(join(root, 'pictures')), ['b.png']);
  });
  await t.test('a symlinked folder', async (t2) => {
    const { root, outside, files } = await place(t2);
    await rm(join(root, 'pictures'), { recursive: true });
    await symlink(outside, join(root, 'pictures'));
    await assert.rejects(replaceFiles(files(['a.png'])), /pictures is a symlink/);
    assert.deepEqual(await listed(outside), []);
  });
  await t.test('a folder at a path', async (t2) => {
    const { root, files } = await place(t2);
    await writeFile(join(root, 'pictures', 'a.png'), 'old a');
    await mkdir(join(root, 'pictures', 'b.png'));
    await assert.rejects(replaceFiles(files(['a.png', 'b.png'])), /b\.png is not a file/);
    assert.equal(await readFile(join(root, 'pictures', 'a.png'), 'utf8'), 'old a');
  });
  await t.test('a folder outside the root through a symlink higher up', async (t2) => {
    const { root, outside } = await place(t2);
    await symlink(outside, join(root, 'out'));
    await mkdir(join(outside, 'deeper'));
    const file = { path: join(root, 'out', 'deeper', 'a.png'), bytes: Buffer.from('x'), root };
    await assert.rejects(replaceFiles([file]), /which is outside/);
    assert.deepEqual(await listed(join(outside, 'deeper')), []);
  });
});

test('when a later rename fails, the old set is put back', async (t) => {
  const { root, files } = await place(t);
  await writeFile(join(root, 'pictures', 'a.png'), 'old a');
  let calls = 0;
  const failSecond = async (from, to) => {
    calls += 1;
    if (calls === 2) throw new Error('rename failed');
    await rename(from, to);
  };
  await assert.rejects(replaceFiles(files(['a.png', 'b.png']), { rename: failSecond }), /rename failed/);
  // a.png was replaced first and is back to its old bytes; b.png wasn't there and still isn't.
  assert.equal(await readFile(join(root, 'pictures', 'a.png'), 'utf8'), 'old a');
  assert.deepEqual(await listed(join(root, 'pictures')), ['a.png']);
});

test('a folder swapped for a symlink after the first check is refused at the rename, and nothing outside changes', async (t) => {
  const { root, outside, files } = await place(t);
  await writeFile(join(root, 'pictures', 'a.png'), 'old a');
  const victim = join(outside, 'a.png');
  await writeFile(victim, 'victim');
  // Right before the first rename, the checked folder goes and a symlink to the outside folder takes its place.
  const swap = async () => {
    await rename(join(root, 'pictures'), join(root, 'moved'));
    await symlink(outside, join(root, 'pictures'));
  };
  await assert.rejects(replaceFiles(files(['a.png']), { beforeRename: swap }), /pictures is a symlink/);
  assert.equal(await readFile(victim, 'utf8'), 'victim');
  assert.deepEqual(await listed(outside), ['a.png']);
  assert.equal(await readFile(join(root, 'moved', 'a.png'), 'utf8'), 'old a');
});
