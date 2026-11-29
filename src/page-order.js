/**
 * Where Copy link, Reset and Size sit on the builder page, so the order on
 * screen and the order in the markup are the same at each width. The
 * keyboard and a screen reader follow the markup.
 *
 * - On a page WIDE_PAGE px wide or more they are in the preview's column,
 *   which stays on screen: Randomize and Download image, then Copy link and
 *   Reset in the same grid, then Size and the status line.
 * - Under WIDE_PAGE px they come after the trait panel, in the box
 *   web/index.html has there (#after-panel), so the panel starts right
 *   under Randomize and Download image. The status line stays between the
 *   buttons and the panel.
 *
 * web/index.html holds the wide order. web/builder.js reads WIDE_QUERY,
 * moves the two parts with placeLaterControls when the page opens and each
 * time the width crosses WIDE_PAGE, and gives the focus back with
 * refocusAfterMove when a move took it away. The browser lays the page out
 * at the new width before that, so web/builder.css hides #after-panel only
 * while it is empty: a focused control in it is never hidden before it
 * moves, which would take the focus off it before the page could look.
 *
 * This module has no Node or browser dependencies. placeLaterControls only
 * uses the element properties it names.
 */
import { WIDE_PAGE } from './mini-preview.js';

/** The media query of the wide page. web/builder.css uses the same width. */
export const WIDE_QUERY = `(min-width: ${WIDE_PAGE}px)`;

/**
 * The page's parts and controls from the top, as on screen, at a width.
 * The preview is the preview's section with its swatches, and the panel is
 * the trait panel. The status line shows only when it has text.
 * @param {boolean} wide whether the page is WIDE_PAGE px wide or more
 * @returns {string[]} ids, and 'preview' and 'panel'
 */
export function controlOrder(wide) {
  return wide
    ? ['preview', 'randomize', 'download', 'copy-link', 'reset', 'size', 'status', 'panel']
    : ['preview', 'randomize', 'download', 'status', 'panel', 'copy-link', 'reset', 'size'];
}

/**
 * Where the two parts that move go, in the order they are placed: Size,
 * then the row with Copy link and Reset (shareActions). `parent` names the
 * element a part goes in and `before` the one it goes in front of, or null
 * for the end. Under WIDE_PAGE px Size is placed first, so the row can go
 * in front of it.
 * @param {boolean} wide whether the page is WIDE_PAGE px wide or more
 * @returns {{ size: { parent: string, before: string | null }, shareActions: { parent: string, before: string | null } }}
 */
export function laterControlsPlace(wide) {
  return wide
    ? { size: { parent: 'stageColumn', before: 'status' }, shareActions: { parent: 'actions', before: null } }
    : { size: { parent: 'afterPanel', before: null }, shareActions: { parent: 'afterPanel', before: 'size' } };
}

/**
 * Move Size and the row with Copy link and Reset where laterControlsPlace
 * says, in its order. A part already in its place is left alone, so
 * nothing moves while the width stays on one side of WIDE_PAGE. A parent
 * with moveBefore moves a part and keeps its focus; otherwise insertBefore
 * moves it.
 * @param {boolean} wide whether the page is WIDE_PAGE px wide or more
 * @param {Record<'actions' | 'stageColumn' | 'afterPanel' | 'status' | 'shareActions' | 'size', any>} nodes the elements
 * @returns {any[]} the parts it moved
 */
export function placeLaterControls(wide, nodes) {
  const place = laterControlsPlace(wide);
  const moved = [];
  for (const name of Object.keys(place)) {
    const node = nodes[name];
    const parent = nodes[place[name].parent];
    const before = place[name].before === null ? null : nodes[place[name].before];
    const inPlace =
      node.parentNode === parent && (before === null ? parent.lastElementChild === node : node.nextElementSibling === before);
    if (inPlace) continue;
    if (typeof parent.moveBefore === 'function') parent.moveBefore(node, before);
    else parent.insertBefore(node, before);
    moved.push(node);
  }
  return moved;
}

/**
 * Whether the focus goes back to the control that had it before a move. A
 * browser without moveBefore takes the focus off a control it moves, so a
 * phone turned on its side or a window crossing WIDE_PAGE would leave the
 * keyboard at the top of the page. It goes back when the control was in a
 * part that moved and has lost the focus.
 * @param {{ had: any, now: any, moved: { contains(node: any): boolean }[] }} state had and now are
 *   document.activeElement before and after the move, and moved is what placeLaterControls gave
 * @returns {boolean}
 */
export function refocusAfterMove({ had, now, moved }) {
  return had != null && now !== had && moved.some((part) => part === had || part.contains(had));
}
