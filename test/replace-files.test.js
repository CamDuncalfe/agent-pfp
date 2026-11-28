import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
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

test('a folder swapped for a symlink after the first check is refused at the rename, and the cleanup touches nothing outside', async (t) => {
  const { root, outside, files } = await place(t);
  await writeFile(join(root, 'pictures', 'a.png'), 'old a');
  // Outside: a file at the path and one with the name of the new file the run makes.
  const temporary = `a.png.${process.pid}.tmp`;
  await writeFile(join(outside, 'a.png'), 'victim');
  await writeFile(join(outside, temporary), 'victim temp');
  // Right before the first rename, the checked folder goes and a symlink to the outside folder takes its place.
  const swap = async () => {
    await rename(join(root, 'pictures'), join(root, 'moved'));
    await symlink(outside, join(root, 'pictures'));
  };
  const error = await replaceFiles(files(['a.png']), { beforeRename: swap }).catch((caught) => caught);
  assert.match(error.message, /pictures is a symlink/);
  // The cleanup doesn't remove the new file through the symlink. It leaves that path alone and says so.
  assert.match(error.message, new RegExp(`left these paths alone: .*${temporary.replaceAll('.', '\\.')} \\(.*pictures is not the folder that was checked\\)`));
  assert.equal(await readFile(join(outside, 'a.png'), 'utf8'), 'victim');
  assert.equal(await readFile(join(outside, temporary), 'utf8'), 'victim temp');
  assert.deepEqual(await listed(outside), ['a.png', temporary]);
  // The moved folder keeps its old file, and the new file the run made there.
  assert.equal(await readFile(join(root, 'moved', 'a.png'), 'utf8'), 'old a');
  assert.deepEqual(await listed(join(root, 'moved')), ['a.png', temporary]);
});

test('a put-back whose folder was swapped leaves the path alone, and nothing outside changes', async (t) => {
  const { root, outside, files } = await place(t);
  await writeFile(join(root, 'pictures', 'a.png'), 'old a');
  const outsideNames = ['a.png', 'b.png', `a.png.${process.pid}.tmp`, `b.png.${process.pid}.tmp`];
  for (const name of outsideNames) await writeFile(join(outside, name), `victim ${name}`);
  // a.png is renamed into place. Before b.png's rename the folder is swapped, so the run fails and has to put a.png back.
  const swap = async (path) => {
    if (!path.endsWith('b.png')) return;
    await rename(join(root, 'pictures'), join(root, 'moved'));
    await symlink(outside, join(root, 'pictures'));
  };
  const error = await replaceFiles(files(['a.png', 'b.png']), { beforeRename: swap }).catch((caught) => caught);
  assert.match(error.message, /pictures is a symlink/);
  // The put-back of a.png and the removal of b.png's new file are both refused and named.
  assert.match(error.message, /left these paths alone: .*pictures\/a\.png \(.*not the folder that was checked\)/);
  assert.match(error.message, /b\.png\.\d+\.tmp \(.*not the folder that was checked\)/);
  for (const name of outsideNames) assert.equal(await readFile(join(outside, name), 'utf8'), `victim ${name}`, name);
  // In the moved folder a.png keeps the new picture: it couldn't be put back, and the error says so.
  assert.equal(await readFile(join(root, 'moved', 'a.png'), 'utf8'), 'new a.png');
});

test('a new file that is no longer the one the run made is not removed', async (t) => {
  const { root, files } = await place(t);
  const temporary = join(root, 'pictures', `b.png.${process.pid}.tmp`);
  let calls = 0;
  // The first rename fails, and by then something else has taken the new file's name.
  const failFirst = async () => {
    calls += 1;
    await rm(temporary);
    await writeFile(temporary, 'someone else');
    throw new Error('rename failed');
  };
  const error = await replaceFiles(files(['b.png']), { rename: failFirst }).catch((caught) => caught);
  assert.equal(calls, 1);
  assert.match(error.message, /rename failed\. The undo left these paths alone: .*b\.png\.\d+\.tmp \(.*is not the file this run made\)/);
  assert.equal(await readFile(temporary, 'utf8'), 'someone else');
});

test('a file already at the new file\'s name is not made, and the cleanup doesn\'t remove it', async (t) => {
  const { root, files } = await place(t);
  const taken = join(root, 'pictures', `b.png.${process.pid}.tmp`);
  await writeFile(taken, 'not ours');
  await assert.rejects(replaceFiles(files(['a.png', 'b.png'])), { code: 'EEXIST' });
  assert.equal(await readFile(taken, 'utf8'), 'not ours');
  // a.png's new file was made and is removed: the folder holds what it held before.
  assert.deepEqual(await listed(join(root, 'pictures')), [`b.png.${process.pid}.tmp`]);
});

test('a write that fails halfway leaves no partial file, and every path stays as it was', async (t) => {
  const { root, files } = await place(t);
  await writeFile(join(root, 'pictures', 'a.png'), 'old a');
  // b.png's new file gets half its bytes, then the disk is full.
  const halfThenFull = async (handle, bytes, path) => {
    if (!path.endsWith('b.png')) {
      await handle.writeFile(bytes);
      return;
    }
    await handle.write(bytes.subarray(0, 3));
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  };
  await assert.rejects(replaceFiles(files(['a.png', 'b.png']), { write: halfThenFull }), (error) => {
    assert.equal(error.message, 'ENOSPC: no space left on device', 'the write error, with no path left alone');
    return true;
  });
  assert.deepEqual(await listed(join(root, 'pictures')), ['a.png']);
  assert.equal(await readFile(join(root, 'pictures', 'a.png'), 'utf8'), 'old a');
  // The same process can run again: no new file is left at its name.
  await replaceFiles(files(['a.png', 'b.png']));
  assert.equal(await readFile(join(root, 'pictures', 'b.png'), 'utf8'), 'new b.png');
});

test('a rename that moved the file and then threw is put back like any other', async (t) => {
  const { root, files } = await place(t);
  await writeFile(join(root, 'pictures', 'a.png'), 'old a');
  const moveThenThrow = async (from, to) => {
    await rename(from, to);
    throw new Error('rename reported a failure');
  };
  await assert.rejects(replaceFiles(files(['a.png', 'b.png']), { rename: moveThenThrow }), { message: 'rename reported a failure' });
  assert.equal(await readFile(join(root, 'pictures', 'a.png'), 'utf8'), 'old a');
  assert.deepEqual(await listed(join(root, 'pictures')), ['a.png']);
});

test('a put-back brings back the old file\'s mode as well as its bytes', async (t) => {
  const { root, files } = await place(t);
  const a = join(root, 'pictures', 'a.png');
  await writeFile(a, 'old a');
  await chmod(a, 0o600);
  let calls = 0;
  const failSecond = async (from, to) => {
    calls += 1;
    if (calls === 2) throw new Error('rename failed');
    await rename(from, to);
  };
  await assert.rejects(replaceFiles(files(['a.png', 'b.png']), { rename: failSecond }), { message: 'rename failed' });
  assert.equal(await readFile(a, 'utf8'), 'old a');
  assert.equal((await stat(a)).mode & 0o777, 0o600);
  assert.deepEqual(await listed(join(root, 'pictures')), ['a.png']);
});

test('a put-back whose write fails names the path, and leaves no partial file', async (t) => {
  const { root, files } = await place(t);
  await writeFile(join(root, 'pictures', 'a.png'), 'old a');
  let renames = 0;
  const failSecond = async (from, to) => {
    renames += 1;
    if (renames === 2) throw new Error('rename failed');
    await rename(from, to);
  };
  // The first two writes are the new files. The third is the put-back of a.png, and the disk is full by then.
  let writes = 0;
  const thirdFails = async (handle, bytes) => {
    writes += 1;
    if (writes === 3) {
      await handle.write(Buffer.from('ol'));
      throw new Error('ENOSPC: no space left on device');
    }
    await handle.writeFile(bytes);
  };
  const error = await replaceFiles(files(['a.png', 'b.png']), { rename: failSecond, write: thirdFails }).catch((caught) => caught);
  assert.match(error.message, /^rename failed\. The undo left these paths alone: .*pictures\/a\.png \(ENOSPC: no space left on device\)$/);
  // a.png holds the new picture, as the error says. Neither new file nor the partial put-back is left beside it.
  assert.equal(await readFile(join(root, 'pictures', 'a.png'), 'utf8'), 'new a.png');
  assert.deepEqual(await listed(join(root, 'pictures')), ['a.png']);
});

test('the old file is read without following a symlink swapped in at its path', async (t) => {
  const { root, outside, files } = await place(t);
  const secret = join(outside, 'secret.png');
  await writeFile(secret, 'outside bytes');
  await writeFile(join(root, 'pictures', 'a.png'), 'old a');
  // After the first check, a.png is swapped for a symlink to a file outside.
  const swap = async () => {
    await rm(join(root, 'pictures', 'a.png'));
    await symlink(secret, join(root, 'pictures', 'a.png'));
  };
  await assert.rejects(replaceFiles(files(['a.png']), { beforeRead: swap }), { code: 'ELOOP' });
  assert.equal(await readFile(secret, 'utf8'), 'outside bytes');
  assert.deepEqual(await listed(join(root, 'pictures')), ['a.png']);
});

test('a file that fails to close keeps the run\'s own error, and after a whole run the error says every file is in place', async (t) => {
  await t.test('on a failed run', async (t2) => {
    const { root, files } = await place(t2);
    await writeFile(join(root, 'pictures', 'a.png'), 'old a');
    const failAll = async () => {
      throw new Error('rename failed');
    };
    const closeFails = async (handle) => {
      await handle.close();
      throw new Error('EIO: i/o error, close');
    };
    const error = await replaceFiles(files(['a.png']), { rename: failAll, close: closeFails }).catch((caught) => caught);
    assert.match(error.message, /^rename failed\. These files did not close, which changed nothing on disk: .*a\.png\.\d+\.tmp \(EIO: i\/o error, close\)$/);
    assert.equal(error.cause.message, 'rename failed');
    assert.equal(await readFile(join(root, 'pictures', 'a.png'), 'utf8'), 'old a');
    assert.deepEqual(await listed(join(root, 'pictures')), ['a.png']);
  });
  // After every rename, a close fails: the new files are whole on disk, and the error names the paths and says so.
  await t.test('after every file is renamed into place', async (t2) => {
    const { root, files } = await place(t2);
    const closeFails = async (handle) => {
      await handle.close();
      throw new Error('EIO: i/o error, close');
    };
    const error = await replaceFiles(files(['a.png', 'b.png']), { close: closeFails }).catch((caught) => caught);
    assert.match(error.message, /^Every file was written and renamed into place \(.*pictures\/a\.png, .*pictures\/b\.png\), but these did not close, which changed nothing on disk: /);
    assert.equal(await readFile(join(root, 'pictures', 'a.png'), 'utf8'), 'new a.png');
    assert.equal(await readFile(join(root, 'pictures', 'b.png'), 'utf8'), 'new b.png');
    assert.deepEqual(await listed(join(root, 'pictures')), ['a.png', 'b.png']);
  });
});
