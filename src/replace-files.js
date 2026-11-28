/**
 * Replace a set of files in the repository, all of them or none. Node only.
 * bin/make-tiles.js and bin/make-share-images.js both write their pictures
 * through it, so there is one way to write a generated file.
 *
 * A file is never written into. Each new file is written next to its path
 * and renamed into place, and a rename replaces the entry at the path: a file
 * that was there keeps its bytes, also when it is a hard link to a layer or
 * to a file outside the repository.
 *
 * Every step that touches a path checks first that the path is still where
 * it was checked: the folder is the same folder (its real path and its
 * device and inode), not a symlink, and inside the root. A file the module
 * made is held open until the end, and is only renamed or removed while the
 * path still holds the file of that open handle. When a check fails, the
 * path is left alone and the error says so. Node can't act relative to an open folder, so a swap in the instant
 * between a check and the step itself is not caught.
 */
import { lstat, open, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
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

/** The bytes of the file at a path, or null when nothing is there. */
async function readIfThere(path) {
  return readFile(path).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

/** Whether two stats are of the same folder or file: the same device and inode. */
const sameFile = (info, id) => info !== null && info.dev === id.dev && info.ino === id.ino;

/**
 * Make a new file and keep it open. The open handle is how the run knows its
 * own file later: a file system may give a removed file's inode number to
 * the next new file (ext4 does), but never while a handle holds the inode.
 * 'wx' fails when anything is at that name, a symlink included.
 * @param {string} path
 * @param {Uint8Array} bytes
 * @returns {Promise<import('node:fs/promises').FileHandle>}
 */
async function makeFile(path, bytes) {
  const handle = await open(path, 'wx');
  try {
    await handle.writeFile(bytes);
  } catch (error) {
    await handle.close();
    throw error;
  }
  return handle;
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
 * open.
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

/**
 * Write each file, all of them or none.
 *
 * It checks each place first (checkPlace) and records each folder. Then it
 * writes every file to a new file next to its path, which fails rather than
 * follow anything already at that name, and holds each one open (makeFile).
 * Only when all of them are written does it rename each into place. Before
 * each step it checks the place again (checkStill), so a folder swapped
 * after the first check is refused then.
 *
 * When a step fails, it undoes what it did, each undo checked the same way:
 * it puts back each file it replaced, through a new file and a rename,
 * removes each one that wasn't there before and removes the new files it
 * made. A path whose check fails is left alone, and the error names it.
 *
 * @param {{ path: string, bytes: Uint8Array, root: string }[]} files `root` is the folder the file has to stay in
 * @param {{ rename?: typeof rename, beforeRename?: (path: string) => Promise<void> | void }} [io]
 *   a test passes a rename that fails, or a step that runs just before a rename
 */
export async function replaceFiles(files, { rename: move = rename, beforeRename } = {}) {
  const folders = [];
  for (const file of files) folders.push(await checkPlace(file));

  const temporaries = files.map(({ path }) => `${path}.${process.pid}.tmp`);
  /** Each file the run made, held open until the end, so its inode can't go to another file. */
  const handles = [];
  const make = async (path, bytes) => {
    const handle = await makeFile(path, bytes);
    handles.push(handle);
    return handle;
  };
  try {
    return await replaceWith(files, folders, temporaries, make, move, beforeRename);
  } finally {
    await Promise.all(handles.map((handle) => handle.close()));
  }
}

/** The steps of replaceFiles, with `make` making and holding each new file. */
async function replaceWith(files, folders, temporaries, make, move, beforeRename) {
  /** The new file made at each temporary name, until it is renamed. */
  const made = files.map(() => null);
  /** The file renamed into each path, the one this run put there. */
  const placed = files.map(() => null);
  const leftAlone = [];

  /** Run one undo step after its check, or leave the path alone and note why. */
  const undo = async (path, step) => {
    try {
      await step();
    } catch (error) {
      leftAlone.push(`${path} (${error.message})`);
    }
  };
  const removeMade = async () => {
    for (const [index, id] of made.entries()) {
      if (id === null) continue;
      await undo(temporaries[index], async () => {
        await checkStill(temporaries[index], folders[index], id);
        await rm(temporaries[index]);
      });
      made[index] = null;
    }
  };
  const fail = (error) => {
    if (leftAlone.length === 0) return error;
    return new Error(`${error.message}. The undo left these paths alone: ${leftAlone.join('; ')}`, { cause: error });
  };

  let originals;
  try {
    for (const [index, file] of files.entries()) {
      await checkStill(file.path, folders[index]);
      made[index] = await make(temporaries[index], file.bytes);
    }
    originals = await Promise.all(files.map(({ path }) => readIfThere(path)));
  } catch (error) {
    await removeMade();
    throw fail(error);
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
    for (const [index, id] of placed.entries()) {
      if (id === null) continue;
      const { path } = files[index];
      if (originals[index] === null) {
        await undo(path, async () => {
          await checkStill(path, folders[index], id);
          await rm(path);
        });
        continue;
      }
      await undo(path, async () => {
        await checkStill(path, folders[index], id);
        const back = await make(temporaries[index], originals[index]);
        made[index] = back;
        await checkStill(path, folders[index], id);
        await checkStill(temporaries[index], folders[index], back);
        await rename(temporaries[index], path);
        made[index] = null;
      });
    }
    await removeMade();
    throw fail(error);
  }
}
