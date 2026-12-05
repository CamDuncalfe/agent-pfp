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
 * parameter, so neither goes in. validateManifest rejects a group named
 * "style" that has something to pick (downloadNameClash in src/download.js),
 * so only a one-choice "style" group is ever left out this way.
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

/**
 * The address with only the style in it, which the page shows while a style
 * loads. The path and the fragment stay.
 * @param {string | URL} href
 * @param {string} styleId
 * @returns {string}
 */
export function addressWithStyle(href, styleId) {
  const url = new URL(href);
  url.search = `?${new URLSearchParams({ [STYLE_PARAM]: styleId })}`;
  return String(url);
}

/**
 * The picks a link opened the page with, kept for the style the address
 * named. An address whose style the page doesn't have opens another style
 * with a notice, and its picks are not for that one.
 * @param {string} styleId the style the page opens
 * @param {string} notice the notice for the address, empty when the page has its style
 * @param {string} search the page's query string
 * @returns {{ styleId: string, search: string } | null}
 */
export function linkedPicks(styleId, notice, search) {
  return notice ? null : { styleId, search };
}

/**
 * Holds a link's picks until their style is on screen, and drops them once
 * another style is opened or theirs fails to load.
 * @param {{ styleId: string, search: string } | null} linked from linkedPicks
 */
export function createLinkedPicks(linked) {
  let pending = linked;
  /** The style whose link picks are still in the address, until the page writes the address again. */
  let inAddress = null;
  return {
    /**
     * A style starts to load. Returns whether the link's picks are for it,
     * so the address keeps them while it loads and a reload opens the same picture.
     * When it returns false the page writes the style alone in the address.
     * @param {string} styleId
     * @returns {boolean}
     */
    open(styleId) {
      if (pending?.styleId !== styleId) pending = null;
      inAddress = pending ? styleId : null;
      return pending !== null;
    },
    /**
     * The style is loaded. Returns the selection the link asks for, once, or
     * null when the style opens without a link's picks.
     * @param {Manifest} manifest
     * @returns {Selection | null}
     */
    take(manifest) {
      const selection = pending ? picksFromSearch(manifest, pending.search) : null;
      pending = null;
      return selection;
    },
    /**
     * The style on screen failed to load. Opened again, it opens without
     * the link's picks. Returns whether the address still has the link's picks
     * for it, which is when it failed before its first render wrote the
     * address. The page then writes the style alone, so a reload doesn't ask
     * for picks the page has dropped. A load another pick has superseded
     * never gets here: createStyleSwitcher in src/styles.js ignores its failure.
     * @param {string} styleId
     * @returns {boolean}
     */
    fail(styleId) {
      const dropFromAddress = inAddress === styleId;
      pending = null;
      inAddress = null;
      return dropFromAddress;
    },
  };
}

/** How long the page waits before it writes the address again after the browser refused a write. */
export const ADDRESS_RETRY_MS = 1000;

/**
 * Writes the page's address. A browser limits how often a page may call
 * history.replaceState and throws past that limit, for example while a key
 * is held on the trait tiles. A refused write never reaches the caller: the
 * writer waits ADDRESS_RETRY_MS and writes the newest address, and each
 * address asked for while it waits replaces the one before. An address the
 * same as the last one written is not written again.
 * @param {(href: string) => void} write puts an address in the browser, and may throw
 * @param {(run: () => void, ms: number) => unknown} later runs a function after a wait
 * @param {string} href the page's address now
 */
export function createAddressWriter(write, later, href) {
  let latest = href;
  let written = href;
  let waiting = false;
  function flush() {
    waiting = false;
    if (latest === written) return;
    const next = latest;
    try {
      write(next);
      written = next;
    } catch {
      waiting = true;
      later(flush, ADDRESS_RETRY_MS);
    }
  }
  return {
    /** @param {string} next the address the page should show */
    set(next) {
      latest = next;
      if (!waiting) flush();
    },
    /** The newest address asked for. The browser shows it now, or after its wait. */
    get latest() {
      return latest;
    },
  };
}

/**
 * What the Copy link button says: Link copied while the address on the
 * clipboard is the page's address, and Copy link once a pick changes the
 * address or the moment is over.
 * @param {string | null} copied the address the page put on the clipboard, null when none or the moment is over
 * @param {string} latest the page's address
 * @returns {string}
 */
export function copyLinkText(copied, latest) {
  return copied !== null && copied === latest ? LINK_COPIED_TEXT : COPY_LINK_TEXT;
}
