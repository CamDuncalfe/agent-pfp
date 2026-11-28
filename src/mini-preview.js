/**
 * The small preview: on a page under 900 px wide, a 96 px copy of the big
 * preview pinned in the top right corner of the screen while the big one is
 * scrolled out of view. It shows the finished picture the big preview shows,
 * scaled down by the browser. Nothing is stacked for it (AGENTS.md rule 3).
 * Tapping it scrolls the page back up to the big preview.
 *
 * web/builder.js reads the page's width and how much of the big picture is
 * on screen, and these functions say whether the small preview shows and
 * how the page scrolls back.
 *
 * This module has no Node or browser dependencies.
 */

/** From this width up the page has two columns and the preview column stays on screen, so there is no small preview. */
export const WIDE_PAGE = 900;

/** The small preview shows while less than this share of the big picture is on screen. */
export const SHOWN_BELOW = 0.5;

/**
 * The share of a box that is inside the screen, from 0 to 1: the area of the
 * part on screen over the box's whole area. A box with no area counts as all
 * on screen, so the small preview doesn't show for a picture not laid out yet.
 * @param {{ top: number, left: number, width: number, height: number }} box the box, as getBoundingClientRect gives it
 * @param {{ width: number, height: number }} screen the size of the viewport
 * @returns {number}
 */
export function shareOnScreen(box, screen) {
  if (!(box.width > 0) || !(box.height > 0)) return 1;
  const across = Math.max(0, Math.min(box.left + box.width, screen.width) - Math.max(box.left, 0));
  const down = Math.max(0, Math.min(box.top + box.height, screen.height) - Math.max(box.top, 0));
  return (across * down) / (box.width * box.height);
}

/**
 * Whether the small preview shows: on a page under WIDE_PAGE px wide, while
 * less than half of the big picture is on screen and a finished picture is
 * in it. At exactly half it is gone. While a style loads and after one
 * failed to load, the small preview is empty, so it is gone too. A redraw
 * after a pick keeps the last picture until the next is drawn, so the
 * small preview stays through it.
 * @param {{ pageWidth: number, share: number, hasPicture: boolean }} state pageWidth is the width the page's media
 *   queries see, share is the part of the big picture on screen (shareOnScreen), and hasPicture is whether a
 *   finished picture is in the small preview
 * @returns {boolean}
 */
export function miniPreviewShown({ pageWidth, share, hasPicture }) {
  return hasPicture && pageWidth < WIDE_PAGE && share < SHOWN_BELOW;
}

/**
 * Where the focus goes when the small preview goes away: to the preview's
 * section when the small preview had the focus, so a keyboard user doesn't
 * lose their place. It goes after a tap, a scroll, a resize or a style
 * switch. Otherwise the focus stays where it is.
 * @param {{ shown: boolean, hadFocus: boolean }} state shown is whether the small preview shows now, and hadFocus
 *   whether it has the focus
 * @returns {'preview' | null}
 */
export function focusAfterMiniPreview({ shown, hadFocus }) {
  return !shown && hadFocus ? 'preview' : null;
}

/**
 * How the page scrolls back to the big preview when the small one is
 * tapped: smoothly, or in one jump with reduced motion on.
 * @param {boolean} reducedMotion whether prefers-reduced-motion is reduce
 * @returns {'smooth' | 'auto'} the behavior for scrollIntoView
 */
export function scrollBackBehavior(reducedMotion) {
  return reducedMotion ? 'auto' : 'smooth';
}

/** The name a screen reader reads for the small preview. */
export const MINI_PREVIEW_NAME = 'Back to the preview';
