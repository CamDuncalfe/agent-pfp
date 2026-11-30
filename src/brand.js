/**
 * The product's name and what a pasted link to the site shows. The builder
 * page writes the name into the wordmark and the page title, and the site
 * build (bin/build-site.js) writes it into the entry page's title and link.
 *
 * This module also holds the site's address, the description, the eight
 * picks on the share card and the square of the browser icon. The share
 * tags in the entry page come from here through src/share.js, and
 * bin/make-share-images.js draws web/card.png and the icons from the picks.
 *
 * The one exception is web/index.html. A link preview doesn't run the
 * page's script, so its head holds the share tags as text. They are the
 * lines shareTags('web/') in src/share.js writes, and test/share.test.js fails
 * when they differ. After a change here, paste those lines into the page.
 * The line at the foot of the page works the same way: the page holds the
 * paragraph footerParagraph() writes as text, and a test checks it. So does
 * the page's <title>: it holds pageTitle(NAME) as text, so a fetch of the page
 * shows the name, and test/builder-page.test.js fails when they differ.
 *
 * This module has no Node or browser dependencies.
 */
export const NAME = 'Agent PFP';

/**
 * The page title for a name.
 * @param {string} name
 */
export function pageTitle(name) {
  return `${name} builder`;
}

/** The address GitHub Pages serves the site from. */
export const SITE_URL = 'https://camduncalfe.github.io/agent-pfp/';

/** The title a pasted link shows. */
export const SHARE_TITLE = NAME;

/** The text under the title in a pasted link, and the page's description. */
export const DESCRIPTION =
  'Give your coding agent a face: pick a character, choose its clothes, eyes and hat or let Randomize pick, and download the picture.';

/**
 * @typedef {{ x: number, y: number, width: number }} CellRect
 *   a square-ish part of a finished picture: its height is width times 1.05
 * @typedef {{ style: string, selection: Record<string, string | null>, rect: CellRect }} CardPick
 *   `selection` names a choice for each group of the style except a group
 *   with one choice, like `character`, which keeps its one option. `null` is
 *   no option in an optional group.
 */

/**
 * The share card: two rows of four cells, no gap, each cell one rectangle
 * of a finished picture scaled down to the cell. It has no text.
 */
export const CARD = Object.freeze({
  file: 'web/card.png',
  width: 1200,
  height: 630,
  columns: 4,
  rows: 2,
  cellWidth: 300,
  cellHeight: 315,
  alt: 'Eight characters from the builder in two rows: an alien, a bear, a penguin, a fox, a duck, a rabbit, a raccoon and a cyclops, each on its own background colour.',
});

/** The card's cells, top row left to right, then the bottom row. */
export const CARD_PICKS = Object.freeze([
  {
    style: 'alien',
    selection: { background: 'lilac', clothes: 'space-suit', mouth: 'toothpick', eyes: 'default', eyewear: null, headwear: 'tinfoil-hat' },
    rect: { x: 150, y: 20, width: 700 },
  },
  {
    style: 'bear',
    selection: { background: 'yellow', clothes: 'hawaiian-shirt', eyes: 'default', eyewear: 'aviators', headwear: 'bucket-hat' },
    rect: { x: 200, y: 140, width: 700 },
  },
  {
    style: 'penguin',
    selection: { background: 'sky', clothes: 'scarf', eyes: 'default', eyewear: 'ski-goggles', headwear: 'beanie' },
    rect: { x: 115, y: 135, width: 800 },
  },
  {
    style: 'fox',
    selection: { background: 'mint', clothes: 'denim-jacket', eyes: 'yellow', eyewear: null, headwear: 'cowboy-hat' },
    rect: { x: 135, y: 115, width: 800 },
  },
  {
    style: 'duck',
    selection: { background: 'pink', clothes: 'striped-tee', eyes: 'default', eyewear: 'heart-shades', headwear: 'party-hat' },
    rect: { x: 150, y: 35, width: 780 },
  },
  {
    style: 'rabbit',
    selection: { background: 'tomato', clothes: 'varsity-jacket', eyes: 'default', eyewear: 'round-shades', headwear: 'beret' },
    rect: { x: 110, y: 30, width: 800 },
  },
  {
    style: 'raccoon',
    selection: { background: 'sage', clothes: 'turtleneck', eyes: 'default', eyewear: 'x-3d-glasses', headwear: 'no-hat' },
    rect: { x: 140, y: 150, width: 760 },
  },
  {
    style: 'cyclops',
    selection: { background: 'peach', clothes: 'track-jacket', eyes: 'lizard', eyewear: null, headwear: 'propeller-cap' },
    rect: { x: 120, y: 45, width: 740 },
  },
]);

/**
 * The browser icon: the alien's opening picture with no eyewear and no
 * headwear, cut to one square and scaled down to each size.
 */
export const ICON = Object.freeze({
  style: 'alien',
  without: Object.freeze(['eyewear', 'headwear']),
  square: Object.freeze({ x: 205, y: 145, size: 640 }),
  files: Object.freeze([
    { file: 'web/icon-16.png', size: 16, rel: 'icon' },
    { file: 'web/icon-32.png', size: 32, rel: 'icon' },
    { file: 'web/apple-touch-icon.png', size: 180, rel: 'apple-touch-icon' },
  ]),
});

/** The repository on GitHub. */
export const REPO_URL = 'https://github.com/CamDuncalfe/agent-pfp';

/** The factory log on GitHub. */
export const FACTORY_LOG_URL = `${REPO_URL}/blob/main/docs/factory-log.md`;

/**
 * The line at the foot of the builder page, as its text and its two links
 * in order. web/index.html holds it as the paragraph footerParagraph()
 * writes, and test/builder-page.test.js fails when they differ. A visitor
 * follows the links. The page makes no request to them.
 * @type {readonly (string | { text: string, href: string })[]}
 */
export const FOOTER = Object.freeze([
  'I’m building this during the Qodo Software Factory Hackathon. Coding agents write the code and Qodo reviews each pull request before I merge it. You can read ',
  Object.freeze({ text: 'the code', href: REPO_URL }),
  ' and ',
  Object.freeze({ text: 'the factory log', href: FACTORY_LOG_URL }),
  ' on GitHub.',
]);

/** Text safe in HTML, in an attribute too. */
function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
}

/** The footer's paragraph as HTML, the way web/index.html holds it. */
export function footerParagraph() {
  const parts = FOOTER.map((part) =>
    typeof part === 'string' ? escapeHtml(part) : `<a href="${escapeHtml(part.href)}">${escapeHtml(part.text)}</a>`,
  );
  return `<p>${parts.join('')}</p>`;
}
