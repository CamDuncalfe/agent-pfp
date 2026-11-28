/**
 * The picks in the builder's address. Next to `style=<id>` the address has
 * one parameter per group with something to pick, named by the group's id:
 * the id of the picked option, or nothing after the "=" for None. So a link
 * opens the builder on the picture it was copied from.
 *
 * This module has no Node or browser dependencies. The page reads its
 * address and writes it back through these functions.
 */
import { groupChoices } from './manifest.js';
import { choiceFromValue, choiceValue, traitTiles } from './thumbnails.js';

/** The parameter that names the style. src/styles.js reads it. */
export const STYLE_PARAM = 'style';

/** What the Copy link button says, and what it says once the address is on the clipboard. */
export const COPY_LINK_TEXT = 'Copy link';
export const LINK_COPIED_TEXT = 'Link copied';

/** How long the button says the link was copied before it says Copy link again. */
export const LINK_COPIED_MS = 2000;

/**
 * @typedef {import('./manifest.js').Manifest} Manifest
 * @typedef {import('./manifest.js').Group} Group
 * @typedef {import('./manifest.js').Selection} Selection
 */

/**
 * The groups whose pick goes in the address, in manifest order: each group
 * with tiles, the background included. A group with one choice has nothing
 * to pick, and a group with the id "style" would clash with the style's
 * parameter, so neither goes in.
 * @param {Manifest} manifest
 * @returns {Group[]}
 */
export function addressGroups(manifest) {
  return manifest.groups.filter((group) => group.id !== STYLE_PARAM && traitTiles(group).length > 0);
}

/**
 * The query string for a style and its picks: `style` first, then one
 * parameter per group in addressGroups, in manifest order.
 * @param {string} styleId
 * @param {Manifest} manifest
 * @param {Selection} selection
 * @returns {string} with a leading "?"
 */
export function picksToSearch(styleId, manifest, selection) {
  const params = new URLSearchParams();
  params.set(STYLE_PARAM, styleId);
  for (const group of addressGroups(manifest)) {
    params.set(group.id, choiceValue(selection[group.id] ?? null));
  }
  return `?${params}`;
}

/**
 * The address of the page with the style and picks in it. The path and the
 * fragment stay. The query is replaced, so the picks of the style that was
 * on screen before don't stay behind.
 * @param {string | URL} href the page's address now
 * @param {string} styleId
 * @param {Manifest} manifest
 * @param {Selection} selection
 * @returns {string}
 */
export function addressWithPicks(href, styleId, manifest, selection) {
  const url = new URL(href);
  url.search = picksToSearch(styleId, manifest, selection);
  return String(url);
}

/**
 * The selection a query string asks for. A group the address leaves out,
 * or names a choice for that the group doesn't have, gets the choice the
 * page opens with: the group's first tile, which is None for an optional
 * group. The other groups keep their picks. A parameter that names no group
 * of the style is ignored.
 * @param {Manifest} manifest
 * @param {string} search the query string, with or without "?"
 * @returns {Selection}
 */
export function picksFromSearch(manifest, search) {
  const params = new URLSearchParams(search);
  const inAddress = addressGroups(manifest);
  const selection = {};
  for (const group of manifest.groups) {
    const choices = groupChoices(group);
    const value = inAddress.includes(group) ? params.get(group.id) : null;
    const choice = value === null ? undefined : choiceFromValue(value);
    selection[group.id] = choices.includes(choice) ? choice : choices[0];
  }
  return selection;
}
