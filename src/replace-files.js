/**
 * Replace a set of files in the repository, all of them or none. Node only.
 * bin/make-tiles.js and bin/make-share-images.js both write their pictures
 * through it, so there is one way to write a generated file.
 *
 * A file is never written into. Each new file is written next to its path
 * and renamed into place, and a rename replaces the entry at the path: a file
 * that was there keeps its bytes, also when it is a hard link to a layer or
 * to a file outside the repository.
 */
import { lstat, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, sep } from 'node:path';

/** Whether `path` is inside the folder `root`, both real paths. */
function isInside(root, path) {
  const rel = relative(root, path);
  return rel !== '' && !isAbsolute(rel) && !rel.split(sep).includes('..');
}

/** The path is a symlink. A path with nothing at it is not. */
async function isSymlink(path) {
  const info = await lstat(path).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return info?.isSymbolicLink() ?? false;
}

/** The bytes of the file at a path, or null when nothing is there. */
async function readIfThere(path) {
  return readFile(path).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

/**
 * Throw when a file may not be written now: its folder or its own path is a
 * symlink, something other than a file is at its path, or its folder is not
 * inside `root` once each symlink on the way is followed.
 * @param {{ path: string, root: string }} file
 */
async function checkPlace({ path, root }) {
  for (const candidate of [dirname(path), path]) {
    if (await isSymlink(candidate)) throw new Error(`${candidate} is a symlink, and the pictures are only written into the repository`);
  }
  const info = await lstat(path).catch(() => null);
  if (info && !info.isFile()) throw new Error(`${path} is not a file, so no picture is written`);
  const folder = await realpath(dirname(path));
  const realRoot = await realpath(root);
  if (!isInside(realRoot, folder) && folder !== realRoot) {
    throw new Error(`${dirname(path)} leads to ${folder}, which is outside ${realRoot}, so no picture is written`);
  }
}

/**
 * Write each file, all of them or none.
 *
 * Before it writes anything, it checks each place (checkPlace). Then it
 * writes every file to a new file next to its path, which fails rather than
 * follow anything already at that name. Only when all of them are written
 * does it rename each into place. It checks each folder again right before
 * the new file is written there and right before the rename, so a folder
 * swapped for a symlink after the first check is refused then. When a check
 * or a rename fails, it puts back each file it replaced, the same way, removes
 * each one that wasn't there before and removes the new files, so the old
 * set stays as it was.
 *
 * @param {{ path: string, bytes: Uint8Array, root: string }[]} files `root` is the folder the file has to stay in
 * @param {{ rename?: typeof rename, beforeRename?: (path: string) => Promise<void> | void }} [io]
 *   a test passes a rename that fails, or a step that runs just before a rename
 */
export async function replaceFiles(files, { rename: move = rename, beforeRename } = {}) {
  for (const file of files) await checkPlace(file);

  const temporaries = files.map(({ path }) => `${path}.${process.pid}.tmp`);
  const removeTemporaries = () => Promise.all(temporaries.map((temporary) => rm(temporary, { force: true })));
  let originals;
  try {
    for (const [index, file] of files.entries()) {
      await checkPlace(file);
      // 'wx' makes a new file and fails when anything is at that name, a symlink included.
      await writeFile(temporaries[index], file.bytes, { flag: 'wx' });
    }
    originals = await Promise.all(files.map(({ path }) => readIfThere(path)));
  } catch (error) {
    await removeTemporaries();
    throw error;
  }

  const replaced = [];
  try {
    for (const [index, file] of files.entries()) {
      await beforeRename?.(file.path);
      await checkPlace(file);
      await move(temporaries[index], file.path);
      replaced.push(index);
    }
  } catch (error) {
    for (const index of replaced) {
      const { path } = files[index];
      if (originals[index] === null) {
        await rm(path, { force: true });
      } else {
        await writeFile(temporaries[index], originals[index], { flag: 'wx' });
        await rename(temporaries[index], path);
      }
    }
    await removeTemporaries();
    throw error;
  }
}
