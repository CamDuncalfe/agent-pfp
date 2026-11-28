/**
 * Reads layer images in the browser. The builder page and the thumbnail
 * worker both load layers through this file, so a layer path turns into a
 * file one way (resolveLayerUrl) and is read one way.
 *
 * Only the page fetches a layer file, once, through its file cache
 * (createFileCache in src/layer-cache.js). The worker asks the page for the
 * file, so the two never fetch the same layer twice.
 */
import { resolveLayerUrl } from '../src/manifest.js';
import { createLayerCache } from '../src/layer-cache.js';

/**
 * Fetch one layer file. The page's file cache calls this, and nothing else does.
 * @param {string} url
 * @returns {Promise<Blob>}
 */
export async function fetchLayerFile(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${new URL(url).pathname} (HTTP ${response.status}).`);
  return response.blob();
}

/**
 * Read one layer file's pixels at the manifest's canvas size. A layer of
 * another size is refused, the same way the render check refuses it.
 *
 * The pixels come back through a 2D canvas, which stores premultiplied
 * alpha. Alpha values and opaque pixels come back exact. The colour of a
 * see-through pixel can shift by a few levels (see docs/render-check.md).
 * @param {URL} url
 * @param {{ width: number, height: number }} canvas
 * @param {(url: string) => Promise<Blob>} readFile the file, from the page's file cache
 */
export async function loadLayerPixels(url, canvas, readFile) {
  const file = await readFile(String(url));
  // Ignore embedded colour profiles, like the PNG reader the render check uses.
  const bitmap = await createImageBitmap(file, { colorSpaceConversion: 'none' });
  try {
    if (bitmap.width !== canvas.width || bitmap.height !== canvas.height) {
      throw new Error(
        `${url.pathname} is ${bitmap.width}x${bitmap.height}, the canvas is ${canvas.width}x${canvas.height}.`,
      );
    }
    const scratch = new OffscreenCanvas(canvas.width, canvas.height);
    const context = scratch.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
}

/**
 * The layers of one style, decoded on first use and kept up to `maxBytes`.
 * @param {import('../src/manifest.js').Manifest} manifest
 * @param {string | URL} manifestUrl
 * @param {number} maxBytes
 * @param {(url: string) => Promise<Blob>} readFile the file, from the page's file cache
 */
export function createLayerLoader(manifest, manifestUrl, maxBytes, readFile) {
  return createLayerCache((src) => loadLayerPixels(resolveLayerUrl(src, manifestUrl), manifest.canvas, readFile), maxBytes);
}
