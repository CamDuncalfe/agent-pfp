/**
 * Replace a set of files in the repository, all of them or none. Node only.
 * bin/make-tiles.js and bin/make-share-images.js both write their pictures
 * through it, so there is one way to write a generated file.
 *
 * A file is never written into. Each new file is written next to its path,
 * synced to disk and renamed into place, and a rename replaces the entry at
 * the path: a file that was there keeps its bytes, also when it is a hard
 * link to a layer or to a file outside the repository.
 *
 * Every step that touches a path checks first that the path is still where
 * it was checked: the folder is the same folder (its real path and its
 * device and inode), not a symlink, and inside the root. A file the module
 * made is held open from the moment it exists until the end, and is only
 * renamed or removed while the path still holds the file of that open
 * handle. When a check fails, the path is left alone and the error says so.
 *
 * A run ends in one of two ways. Either every path holds its new file, or
 * replaceFiles throws, and then every path is as it was before the run (the
 * same bytes and mode, and no new file left beside it), except each path
 * the error names with why it could not be put right. A file that fails to
 * close changes nothing on disk, because it was synced before its rename.
 * The error names it too, and when every file was renamed into place, the
 * error says so.
 *
 * Node can't act relative to an open folder, so a swap in the instant
 * between a check and the step itself is not caught. A process that is
 * killed mid-run can leave a new file beside its path.
 */
import { constants } from 'node:fs';
import { lstat, open, realpath, rename, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, sep } from 'node:path';

/** Whether `path` is inside the folder `root`, both real paths. */
function isInside(root, path) {
  const rel = relative(root, path);
  return rel !== '' && !isAbsolute(rel) && !rel.split(sep).includes('..');
}

/** The lstat of a path, or null when nothing is there. */
async function lstatIfThere(path) {
  return lstat(path).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

/** Whether two stats are of the same folder or file: the same device and inode. */
const sameFile = (info, id) => info !== null && info.dev === id.dev && info.ino === id.ino;

/** The parts of a file to put back: its bytes and its mode. Null when no file was there. */
async function readOriginal(path) {
  let handle;
  try {
    // O_NOFOLLOW: a symlink swapped in at the path is refused, never read. Windows has no such flag.
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error(`${path} is not a file, so no picture is written`);
    return { bytes: await handle.readFile(), mode: info.mode & 0o7777 };
  } finally {
    await handle.close();
  }
}

/**
 * Check a file's place and record its folder: throw when the folder or the
 * path is a symlink, something other than a file is at the path, or the
 * folder is not inside `root` once each symlink on the way is followed.
 * @param {{ path: string, root: string }} file
 * @returns {Promise<{ real: string, id: { dev: number, ino: number } }>} the folder as it is now
 */
async function checkPlace({ path, root }) {
  const folder = dirname(path);
  for (const candidate of [folder, path]) {
    if ((await lstatIfThere(candidate))?.isSymbolicLink()) {
      throw new Error(`${candidate} is a symlink, and the pictures are only written into the repository`);
    }
  }
  const info = await lstatIfThere(path);
  if (info && !info.isFile()) throw new Error(`${path} is not a file, so no picture is written`);
  const real = await realpath(folder);
  const realRoot = await realpath(root);
  if (!isInside(realRoot, real) && real !== realRoot) {
    throw new Error(`${folder} leads to ${real}, which is outside ${realRoot}, so no picture is written`);
  }
  const { dev, ino } = await stat(folder);
  return { real, id: { dev, ino } };
}

/**
 * Throw when a path is no longer in the folder that was checked: its folder
 * is a symlink now, another folder, or its real path moved. With `made`, the
 * path also has to hold that file, the one this module made and still holds
 * open: a file system may give a removed file's inode number to the next new
 * file (ext4 does), but never while a handle holds the inode.
 * @param {string} path
 * @param {{ real: string, id: { dev: number, ino: number } }} folder as checkPlace recorded it
 * @param {import('node:fs/promises').FileHandle} [made]
 */
async function checkStill(path, folder, made) {
  const at = dirname(path);
  const now = await lstatIfThere(at);
  if (now === null || now.isSymbolicLink() || !sameFile(now, folder.id)) throw new Error(`${at} is not the folder that was checked`);
  if ((await realpath(at)) !== folder.real) throw new Error(`${at} no longer leads to ${folder.real}`);
  if (made && !sameFile(await lstatIfThere(path), await made.stat())) throw new Error(`${path} is not the file this run made`);
}

/** Write a new file's bytes and sync them, so a write error shows here and not at close. */
async function writeAndSync(handle, bytes) {
  await handle.writeFile(bytes);
  await handle.sync();
}

/**
 * Write each file, all of them or none.
 *
 * It checks each place first (checkPlace) and records each folder, and reads
 * each file that is there, with its mode, to put back. Then it makes a new
 * file next to each path, which fails rather than follow anything already
 * at that name, holds it open, writes it and syncs it. Only when all of them
 * are written does it rename each into place. Before each step it checks the
 * place again (checkStill), so a folder swapped after the first check is
 * refused then.
 *
 * When a step fails, it undoes what it did, each undo checked the same way:
 * it puts back each file it replaced, through a new file with the old bytes
 * and mode and a rename, removes each one that wasn't there before and
 * removes each new file it made, also one whose write failed halfway. A path
 * whose undo fails is left alone, and the error names it.
 *
 * @param {{ path: string, bytes: Uint8Array, root: string }[]} files `root` is the folder the file has to stay in
 * @param {{
 *   rename?: typeof rename,
 *   beforeRead?: (path: string) => Promise<void> | void,
 *   beforeRename?: (path: string) => Promise<void> | void,
 *   write?: (handle: import('node:fs/promises').FileHandle, bytes: Uint8Array, path: string) => Promise<void>,
 *   close?: (handle: import('node:fs/promises').FileHandle, path: string) => Promise<void>,
 * }} [io] a test passes a rename, a write or a close that fails, or a step that runs just before a read or a rename
 */
export async function replaceFiles(
  files,
  { rename: move = rename, beforeRead, beforeRename, write = writeAndSync, close = (handle) => handle.close() } = {},
) {
  const folders = [];
  for (const file of files) folders.push(await checkPlace(file));

  const temporaries = files.map(({ path }) => `${path}.${process.pid}.tmp`);
  /** Each file the run made, from the moment it exists, held open until the end. */
  const handles = [];
  const notes = [];
  let failure = null;
  try {
    await replaceWith({ files, folders, temporaries, handles, notes, move, beforeRead, beforeRename, write });
  } catch (error) {
    failure = error;
  }

  // Closing changes nothing on disk: each new file was synced before it was renamed.
  const unclosed = [];
  for (const { handle, path } of handles) {
    try {
      await close(handle, path);
    } catch (error) {
      unclosed.push(`${path} (${error.message})`);
    }
  }

  if (failure) {
    const parts = [failure.message];
    if (notes.length > 0) parts.push(`The undo left these paths alone: ${notes.join('; ')}`);
    if (unclosed.length > 0) parts.push(`These files did not close, which changed nothing on disk: ${unclosed.join('; ')}`);
    if (parts.length === 1) throw failure;
    throw new Error(parts.join('. '), { cause: failure });
  }
  if (unclosed.length > 0) {
    // Every path holds its new, synced file. Only a close failed, and the error says which.
    const paths = files.map(({ path }) => path).join(', ');
    throw new Error(`Every file was written and renamed into place (${paths}), but these did not close, which changed nothing on disk: ${unclosed.join('; ')}`);
  }
}

/** The steps of replaceFiles. Each new file goes into `handles` the moment it exists. */
async function replaceWith({ files, folders, temporaries, handles, notes, move, beforeRead, beforeRename, write }) {
  /** The new file at each temporary name, until it is renamed. */
  const made = files.map(() => null);
  /** The file renamed into each path, the one this run put there. */
  const placed = files.map(() => null);

  /** Make a new file at a temporary name, track it at once, then write it. */
  const makeAt = async (index, bytes, path) => {
    // 'wx' fails when anything is at that name, a symlink included.
    const handle = await open(temporaries[index], 'wx');
    handles.push({ handle, path: temporaries[index] });
    made[index] = handle;
    await write(handle, bytes, path);
    return handle;
  };

  /** Run one undo step, or leave the path alone and note why. */
  const undo = async (path, step) => {
    try {
      await step();
    } catch (error) {
      notes.push(`${path} (${error.message})`);
    }
  };
  const removeMade = async () => {
    for (const [index, handle] of made.entries()) {
      if (handle === null) continue;
      await undo(temporaries[index], async () => {
        await checkStill(temporaries[index], folders[index], handle);
        await rm(temporaries[index]);
      });
      made[index] = null;
    }
  };

  let originals;
  try {
    originals = [];
    for (const [index, file] of files.entries()) {
      await beforeRead?.(file.path);
      await checkStill(file.path, folders[index]);
      originals.push(await readOriginal(file.path));
    }
    for (const [index, file] of files.entries()) {
      await checkStill(file.path, folders[index]);
      await makeAt(index, file.bytes, file.path);
    }
  } catch (error) {
    await removeMade();
    throw error;
  }

  try {
    for (const [index, file] of files.entries()) {
      await beforeRename?.(file.path);
      await checkPlace(file);
      await checkStill(temporaries[index], folders[index], made[index]);
      await move(temporaries[index], file.path);
      placed[index] = made[index];
      made[index] = null;
    }
  } catch (error) {
    // A rename that threw after it moved the file still put the run's file at the path. Count it as placed.
    for (const [index, handle] of made.entries()) {
      if (handle === null) continue;
      const atPath = await lstatIfThere(files[index].path).catch(() => null);
      if (sameFile(atPath, await handle.stat())) {
        placed[index] = handle;
        made[index] = null;
      }
    }
    for (const [index, ours] of placed.entries()) {
      if (ours === null) continue;
      const { path } = files[index];
      const original = originals[index];
      await undo(path, async () => {
        await checkStill(path, folders[index], ours);
        if (original === null) {
          await rm(path);
          return;
        }
        const back = await makeAt(index, original.bytes, path);
        await back.chmod(original.mode);
        await checkStill(path, folders[index], ours);
        await checkStill(temporaries[index], folders[index], back);
        await rename(temporaries[index], path);
        made[index] = null;
      });
    }
    await removeMade();
    throw error;
  }
}
