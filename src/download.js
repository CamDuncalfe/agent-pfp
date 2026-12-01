/**
 * What Download saves: which sizes a style offers, how big the saved picture
 * is and what the file is called. The builder page reads its Size picker and
 * the picks of the picture on screen, asks this module and saves the result.
 *
 * The picture is put together once, at canvas size, by compositeLayers. A
 * smaller size is that finished picture scaled down with scaleDown.
 *
 * This module has no Node or browser dependencies.
 */
import { addressGroups } from './address.js';
import { readColour } from './background-colour.js';
import { swatchGroup } from './builder-layout.js';
import { groupChoices } from './manifest.js';
import { scaleDown } from './scale.js';

/**
 * @typedef {{ id: string, label: string, side: number | null }} DownloadSize
 *   `side` is the width and height in pixels, or null for the canvas size
 */

/** The style's canvas as it is. Each style offers it. */
export const FULL_SIZE = Object.freeze({ id: 'full', label: 'Full size', side: null });

/** The size GitHub recommends for a profile picture. */
export const GITHUB_SIZE = Object.freeze({ id: 'github', label: 'GitHub (500 x 500)', side: 500 });

/** Each size the page knows, in the order the picker lists them. Full size is first. */
export const DOWNLOAD_SIZES = Object.freeze([FULL_SIZE, GITHUB_SIZE]);

/**
 * The sizes a style offers. A fixed size is offered only when the canvas is
 * square and at least that big, so no picture is stretched or cropped.
 * @param {{ width: number, height: number }} canvas the manifest's canvas
 * @returns {DownloadSize[]} Full size first
 */
export function sizesFor(canvas) {
  return DOWNLOAD_SIZES.filter(
    (size) => size.side === null || (canvas.width === canvas.height && canvas.width >= size.side),
  );
}

/**
 * The size a picked id stands for on this canvas. An id the page doesn't
 * know, or a size this canvas doesn't offer, is Full size.
 * @param {{ width: number, height: number }} canvas
 * @param {unknown} pickedId the value of the Size picker
 * @returns {DownloadSize}
 */
export function chooseSize(canvas, pickedId) {
  return sizesFor(canvas).find((size) => size.id === pickedId) ?? FULL_SIZE;
}

/**
 * What the Size picker shows for a style: its options, and the one that is
 * picked. The pick made on the last style is kept when this style offers it
 * too. Otherwise the picker goes back to Full size. `shown` is false when
 * the style offers one size, because there is nothing to pick: the page
 * hides the picker and Download saves Full size.
 * @param {{ width: number, height: number }} canvas
 * @param {unknown} pickedId the picker's value before this style opened
 * @returns {{ options: { id: string, label: string }[], value: string, shown: boolean }}
 */
export function sizePicker(canvas, pickedId) {
  const options = sizesFor(canvas).map(({ id, label }) => ({ id, label }));
  return { options, value: chooseSize(canvas, pickedId).id, shown: sizePickerShown(canvas) };
}

/**
 * Whether the Size picker is on screen. It is hidden while no style is on
 * screen, which is while one loads and after one failed to load, so the
 * choices of the last style never show beside an empty preview. It is also
 * hidden for a style that offers one size.
 * @param {{ width: number, height: number } | null} canvas the canvas of the
 *   style on screen, or null when there is none
 * @returns {boolean}
 */
export function sizePickerShown(canvas) {
  return canvas !== null && sizesFor(canvas).length > 1;
}

/**
 * The file name of a download: `agent-pfp-<style id>-<picks>.png`. The
 * picks are the id of each group's pick, joined by hyphens, for the groups
 * the address lists and in its order (addressGroups in src/address.js), the
 * background included. A group whose pick is None adds nothing, and a group
 * with one choice is left out, as in the address. A size with a side, like
 * GitHub, adds `-<side>` before `.png`. Full size has no size in its name.
 * While a background colour is on (src/background-colour.js), its six hex
 * digits take the place of the background's pick, like `ff8800`.
 * @param {import('./manifest.js').Manifest} manifest
 * @param {import('./manifest.js').Selection} selection the picks the picture shows
 * @param {DownloadSize} size
 * @param {string | null} [colour] the background colour, or null when it is off
 * @returns {string}
 */
export function downloadFileName(manifest, selection, size, colour = null) {
  const parts = [manifest.style];
  const hex = readColour(colour);
  const colourGroup = hex === null ? null : swatchGroup(manifest);
  for (const group of addressGroups(manifest)) {
    if (group === colourGroup) {
      parts.push(hex.slice(1));
      continue;
    }
    const choice = selection[group.id] ?? null;
    if (choice !== null) parts.push(choice);
  }
  if (size.side !== null) parts.push(String(size.side));
  return `agent-pfp-${parts.join('-')}.png`;
}

/**
 * Two different pictures of a style that downloadFileName gives one name,
 * or null when each picture, at each size the style offers, has a name of
 * its own. validateManifest rejects a style when this finds two such
 * pictures, and only then.
 *
 * The name runs the picks together with hyphens and leaves out a None pick,
 * a group the address leaves out and Full size, so in some styles two
 * pictures do get one name. Some examples: `cap` alone in one optional
 * group and `cap` alone in another; `red` + `cap-blue` and `red-cap` +
 * `blue`; `sky-500` at Full size and `sky` at GitHub size, in a style that
 * offers both; two picks in a group named `style`. An id ending in `-500`
 * without such a twin is fine: with `sky-500` and `sea` as the backgrounds,
 * the names are `...-sky-500.png`, `...-sky-500-500.png`, `...-sea.png` and
 * `...-sea-500.png`.
 *
 * The search reads each name as the list of its hyphen-separated parts and
 * looks for two ways to spell one list, one pick at a time. So it never
 * walks every combination.
 * @param {import('./manifest.js').Manifest} manifest a manifest that is valid otherwise
 * @returns {{ name: string, first: { selection: import('./manifest.js').Selection, size: DownloadSize },
 *   second: { selection: import('./manifest.js').Selection, size: DownloadSize } } | null}
 */
export function downloadNameClash(manifest) {
  const named = new Set(addressGroups(manifest));
  // One slot per group in manifest order, then the size. Each choice has the
  // parts it adds to the name, none for a choice the name leaves out.
  const slots = manifest.groups.map((group) =>
    groupChoices(group).map((choice) => ({
      choice,
      parts: choice === null || !named.has(group) ? [] : choice.split('-'),
    })),
  );
  slots.push(sizesFor(manifest.canvas).map((size) => ({ choice: size, parts: size.side === null ? [] : String(size.side).split('-') })));
  const n = slots.length;
  const isPrefix = (short, long) => short.length <= long.length && short.every((part, i) => part === long[i]);

  // Two spellings, A and B, have used slots a and b. `rest` is what the one
  // that is ahead has written past the other. Search for both reaching the
  // end with nothing left over. A state that cannot get there is kept in `dead`.
  const dead = new Set();
  function search(a, b, rest, aheadIsA) {
    if (a === n && b === n && rest.length === 0) return [];
    const key = JSON.stringify([a, b, rest, aheadIsA]);
    if (dead.has(key)) return null;
    dead.add(key);
    // With nothing left over either spelling may take its next pick.
    // Otherwise the one behind does.
    const movers = rest.length === 0 ? [true, false] : [!aheadIsA];
    for (const movesA of movers) {
      const slot = movesA ? a : b;
      if (slot === n) continue;
      for (const option of slots[slot]) {
        let next;
        if (rest.length === 0) next = [option.parts, movesA];
        else if (isPrefix(option.parts, rest)) next = [rest.slice(option.parts.length), aheadIsA];
        else if (isPrefix(rest, option.parts)) next = [option.parts.slice(rest.length), movesA];
        else continue;
        const path = search(movesA ? a + 1 : a, movesA ? b : b + 1, next[0], next[1]);
        if (path) return [{ movesA, slot, choice: option.choice }, ...path];
      }
    }
    return null;
  }

  // The two pictures make the same picks up to some slot, where they part.
  for (let k = 0; k < n; k += 1) {
    for (const longer of slots[k]) {
      for (const shorter of slots[k]) {
        if (longer === shorter || !isPrefix(shorter.parts, longer.parts)) continue;
        const path = search(k + 1, k + 1, longer.parts.slice(shorter.parts.length), true);
        if (!path) continue;
        const first = slots.map((options) => options[0].choice);
        const second = [...first];
        first[k] = longer.choice;
        second[k] = shorter.choice;
        for (const step of path) (step.movesA ? first : second)[step.slot] = step.choice;
        const picture = (choices) => ({
          selection: Object.fromEntries(manifest.groups.map((group, i) => [group.id, choices[i]])),
          size: choices[n - 1],
        });
        const one = picture(first);
        return { name: downloadFileName(manifest, one.selection, one.size), first: one, second: picture(second) };
      }
    }
  }
  return null;
}

/**
 * What one click on Download saves.
 * @param {import('./manifest.js').Manifest} manifest
 * @param {import('./manifest.js').Selection} selection the picks the picture shows
 * @param {unknown} pickedId the value of the Size picker
 * @param {string | null} [colour] the background colour the picture shows, or null when it is off
 * @returns {{ size: DownloadSize, width: number, height: number, fileName: string, scaled: boolean }}
 *   `scaled` is false when the saved picture is the canvas-size picture as it is
 */
export function planDownload(manifest, selection, pickedId, colour = null) {
  const { canvas } = manifest;
  const size = chooseSize(canvas, pickedId);
  const width = size.side ?? canvas.width;
  const height = size.side ?? canvas.height;
  return {
    size,
    width,
    height,
    fileName: downloadFileName(manifest, selection, size, colour),
    scaled: width !== canvas.width || height !== canvas.height,
  };
}

/**
 * The picture to save: the finished canvas-size picture itself when the plan
 * doesn't scale, or a scaled-down copy of it.
 * @param {import('./composite.js').Raster} picture the picture compositeLayers drew
 * @param {{ width: number, height: number, scaled: boolean }} plan from planDownload
 * @returns {import('./composite.js').Raster}
 */
export function pictureToSave(picture, plan) {
  return plan.scaled ? scaleDown(picture, plan.width, plan.height) : picture;
}
