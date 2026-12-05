import { validateManifest } from '../src/manifest.js';
import { choiceValue, createRedrawTracker, pageChoice, thumbnailKey, traitTiles } from '../src/thumbnails.js';
import { PAGE_LAYER_BYTES, createFileCache } from '../src/layer-cache.js';
import { createLayerLoader, fetchLayerFile } from './layers.js';
import {
  canRandomize,
  hasLock,
  lockAccessibleName,
  lockControlName,
  lockText,
  randomizeUnlocked,
  startingLocks,
} from '../src/locks.js';
import {
  COMING_SOON_TAG,
  canReset,
  characterKeyMove,
  characterPick,
  characterTiles,
  choiceLabel,
  focusAfterReset,
  groupOfTab,
  SWATCH_GROUP_ID,
  resetState,
  swatchGroup,
  tabAfterFailedStyle,
  tabAfterKey,
  tabGroups,
  tabToOpen,
  thumbnailGroups,
  tilePictureIsPixelArt,
} from '../src/builder-layout.js';
import { NAME, pageTitle } from '../src/brand.js';
import {
  LINK_COPIED_MS,
  addressWithPicks,
  addressWithStyle,
  copyLinkText,
  createAddressWriter,
  createLinkedPicks,
  linkedPicks,
} from '../src/address.js';
import { compositeLayers } from '../src/composite.js';
import {
  COLOUR_INPUT_LABEL,
  COLOUR_INPUT_NAME,
  COLOUR_TILE_LABEL,
  COLOUR_VALUE,
  START_COLOUR,
  backgroundToCarry,
  carriedBackground,
  colourLayer,
  nextBackgroundBefore,
  parseColour,
  pickedColour,
  pictureLayers,
  randomizeKeepsColour,
  selectionBackground,
} from '../src/background-colour.js';
import { pictureToSave, planDownload, sizePicker, sizePickerShown } from '../src/download.js';
import { LOCAL_STYLES_PREFIX, isPixelArt, mayLoadLocalStyles, mergeStyleLists } from '../src/local-styles.js';
import {
  MINI_PREVIEW_NAME,
  focusAfterMiniPreview,
  miniPreviewShown,
  scrollBackBehavior,
  scrollClearOfBar,
  shareOnScreen,
} from '../src/mini-preview.js';
import { WIDE_QUERY, placeLaterControls, refocusAfterMove } from '../src/page-order.js';

import {
  comingSoonEntries,
  createStyleSwitcher,
  resolveManifestUrl,
  resolvePictureUrl,
  resolveTileUrl,
  styleFromSearch,
  styleMismatch,
  validateStyleIndex,
} from '../src/styles.js';

const STYLE_INDEX = '../styles/index.json';
/** The local preview server lists style folders kept outside the repository here. */
const LOCAL_STYLE_INDEX = `../${LOCAL_STYLES_PREFIX}/index.json`;
/** The name of the Size radio buttons. A group id has no colon, so no group's tiles share it. */
const SIZE_NAME = 'download:size';
/** The name of the Character tab's radio buttons. It has a colon too, so no group's tiles share it. */
const BASE_NAME = 'style:base';

const statusEl = document.querySelector('#status');
const noticeEl = document.querySelector('#notice');
const basesEl = document.querySelector('#bases');
const characterPickEl = document.querySelector('#character-pick');
const controlsEl = document.querySelector('#controls');
const swatchesEl = document.querySelector('#swatches');
const tabsEl = document.querySelector('#tabs');
const panelsEl = document.querySelector('#panels');
const randomizeEl = document.querySelector('#randomize');
const downloadEl = document.querySelector('#download');
const copyLinkEl = document.querySelector('#copy-link');
const copyLinkTextEl = document.querySelector('#copy-link-text');
const resetEl = document.querySelector('#reset');
const sizeEl = document.querySelector('#size');
const previewEl = document.querySelector('#preview');
const stageCardEl = document.querySelector('.stage-card');
const sparklesEl = document.querySelector('.sparkles');
const circleEl = document.querySelector('#circle');
const stageColumnEl = document.querySelector('.stage-column');
const miniBarEl = document.querySelector('#mini-bar');
const miniPreviewEl = document.querySelector('#mini-preview');
const miniCanvasEl = document.querySelector('#mini-canvas');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const widePage = matchMedia(WIDE_QUERY);
/** The parts placeLaterControls moves, and the places they go. */
const laterControls = {
  actions: document.querySelector('#actions'),
  stageColumn: stageColumnEl,
  afterPanel: document.querySelector('#after-panel'),
  status: statusEl,
  shareActions: document.querySelector('#share-actions'),
  size: sizeEl,
};

/**
 * Put Copy link, Reset and Size where src/page-order.js says for the
 * page's width: in the preview's column from 900 px, after the trait panel
 * under it. The markup then has the order the screen shows, so the keyboard
 * and a screen reader meet the controls in that order. This runs when the
 * page opens and each time the width crosses 900 px, before the browser
 * lays the page out again. When a move took the focus off a control, it
 * goes back to it (refocusAfterMove).
 */
function placeControls() {
  const had = document.activeElement;
  const moved = placeLaterControls(widePage.matches, laterControls);
  if (refocusAfterMove({ had, now: document.activeElement, moved })) had.focus({ preventScroll: true });
}

/**
 * The style on screen: its manifest, the function that redraws it and the
 * one that draws a group's thumbnails once its tab opens. It is null while a
 * style is loading and after one failed to load.
 * @type {{
 *   manifest: import('../src/manifest.js').Manifest,
 *   render: (motion?: { settle?: boolean }) => Promise<void>,
 *   openGroup: (group: import('../src/manifest.js').Group | null) => void,
 * } | null}
 */
let current = null;

/**
 * Each layer file the page fetched, for every style, so the preview and the
 * thumbnail worker fetch a layer once between them (createFileCache in
 * src/layer-cache.js). The worker asks for a file with a message.
 */
const layerFiles = createFileCache(fetchLayerFile);
const readLayerFile = (url) => layerFiles.get(url);

/**
 * The picture in the preview, as compositeLayers drew it at canvas size. It
 * is null whenever Download is disabled.
 * @type {import('../src/composite.js').Raster | null}
 */
let finished = null;

/**
 * The picks the finished picture shows, which name the downloaded file. It
 * is null whenever `finished` is.
 * @type {import('../src/manifest.js').Selection | null}
 */
let finishedSelection = null;

/**
 * Download, Copy link and the Size picker are enabled together, while a
 * finished picture is on screen.
 * @param {import('../src/composite.js').Raster | null} picture
 * @param {import('../src/manifest.js').Selection | null} [selection] the picks it shows
 */
function setFinished(picture, selection = null) {
  finished = picture;
  finishedSelection = picture === null ? null : selection;
  downloadEl.disabled = picture === null;
  sizeEl.disabled = picture === null;
  copyLinkEl.disabled = picture === null;
}

/** Put a picture's pixels on a canvas of the picture's size. */
function putPicture(canvasEl, picture) {
  canvasEl.getContext('2d').putImageData(new ImageData(picture.data, picture.width, picture.height), 0, 0);
}

/** Whether a finished picture is in the small preview. clearPreview empties it and a render fills it. */
let miniHasPicture = false;

/** Empty the preview and the small preview, and take the small preview off screen. */
function clearPreview() {
  previewEl.getContext('2d').clearRect(0, 0, previewEl.width, previewEl.height);
  miniCanvasEl.getContext('2d').clearRect(0, 0, miniCanvasEl.width, miniCanvasEl.height);
  miniHasPicture = false;
  updateMiniPreview();
}

/**
 * Show the bar with the small preview in it while miniPreviewShown in
 * src/mini-preview.js says so. The bar is fixed to the screen, so nothing
 * else on the page moves. web/builder.css slides it down and up with the
 * shown class. While it is gone, its slide out included, the bar is inert,
 * so the keyboard, a tap and a screen reader don't reach the small preview
 * or anything else in it. When the small preview had the focus, the focus
 * goes to the preview's section first (focusAfterMiniPreview).
 */
function updateMiniPreview() {
  const screen = { width: window.innerWidth, height: window.innerHeight };
  const share = shareOnScreen(previewEl.getBoundingClientRect(), screen);
  const shown = miniPreviewShown({ pageWidth: window.innerWidth, share, hasPicture: miniHasPicture });
  const hadFocus = document.activeElement === miniPreviewEl;
  if (focusAfterMiniPreview({ shown, hadFocus }) === 'preview') stageColumnEl.focus({ preventScroll: true });
  miniBarEl.classList.toggle('shown', shown);
  miniBarEl.inert = !shown;
}

/**
 * When the keyboard focus moves to a control under the bar, scroll the page
 * so the control is in view below it (scrollClearOfBar). This runs a frame
 * after the focus moves, once the browser has scrolled the control into
 * the screen itself. A tap focuses only what is in view, so it is left as
 * it is. The preview's section is left out: only the page's script focuses
 * it, when the page scrolls back to it (scrollBackToPreview) or the bar has
 * gone, and a scroll here would cut the smooth scroll back short.
 */
function keepFocusClearOfBar(event) {
  const target = event.target;
  if (!(target instanceof Element) || target === stageColumnEl || miniBarEl.contains(target)) return;
  requestAnimationFrame(() => {
    if (document.activeElement !== target || !target.matches(':focus-visible')) return;
    // The bar is fixed at the top, so its bottom edge is its height, also while it slides in.
    const bar = { shown: miniBarEl.classList.contains('shown'), bottom: miniBarEl.offsetHeight };
    const by = scrollClearOfBar(target.getBoundingClientRect(), bar);
    if (by) window.scrollBy({ top: by, behavior: 'instant' });
  });
}

/** Look again once a frame at most, on each scroll and resize. */
let miniPreviewFrame = 0;
function scheduleMiniPreview() {
  if (miniPreviewFrame) return;
  miniPreviewFrame = requestAnimationFrame(() => {
    miniPreviewFrame = 0;
    updateMiniPreview();
  });
}

/**
 * Tapping the small preview scrolls the page back up to the big one, in one
 * jump with reduced motion on. When the small preview had the focus, the
 * focus goes to the preview's section, because the small preview goes away.
 */
function scrollBackToPreview() {
  const hadFocus = document.activeElement === miniPreviewEl;
  stageColumnEl.scrollIntoView({ behavior: scrollBackBehavior(reducedMotion.matches), block: 'start' });
  if (hadFocus) stageColumnEl.focus({ preventScroll: true });
}

/**
 * Start a CSS animation again from its first frame: take the class off,
 * make the browser see it gone, and put it back. web/builder.css turns each
 * of these animations off for prefers-reduced-motion.
 */
function replay(element, className) {
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle('error', isError);
}

function reason(error) {
  return error instanceof Error ? error.message : String(error);
}

async function loadJson(url, what) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${what} (HTTP ${response.status}).`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${what[0].toUpperCase()}${what.slice(1)} is not valid JSON.`);
  }
}

/** The index is a file of this site, next to the page's folder. */
async function loadStyleIndex(url) {
  const index = await loadJson(url, 'the list of styles');
  const result = validateStyleIndex(index);
  if (!result.ok) throw new Error(`The list of styles is not valid: ${result.errors.join('; ')}`);
  return index;
}

/**
 * The local styles, when the page runs on the local preview server and it
 * was started with a styles folder. Anything else gives null: local styles
 * are an extra, and the page works without them.
 */
async function loadLocalStyleIndex(url) {
  if (!mayLoadLocalStyles(location.hostname)) return null;
  try {
    const response = await fetch(url);
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function loadManifest(entry, url) {
  const manifest = await loadJson(url, 'the manifest');
  const result = validateManifest(manifest);
  if (!result.ok) throw new Error(`The manifest is not valid: ${result.errors.join('; ')}`);
  const mismatch = styleMismatch(entry, manifest);
  if (mismatch) throw new Error(`The manifest is for another style: ${mismatch}.`);
  return manifest;
}

/** The radio buttons of a group's tiles, in order. */
function tileInputs(group) {
  return [...controlsEl.querySelectorAll(`input[type="radio"][name="${group.id}"]`)];
}

/**
 * The background value picked before the plain colour tile, which the
 * selection keeps while the colour is on (selectionBackground in
 * src/background-colour.js). Each new style starts it again, from the
 * background it keeps from the style before (openWithBackground).
 * @type {string | undefined}
 */
let backgroundBefore;

/**
 * The background of the last style on screen that had swatches, for the
 * next style to open with. Null until a style has been on screen.
 * @type {import('../src/background-colour.js').CarriedBackground | null}
 */
let carried = null;

/** The value of a group's checked tile, or undefined when none is checked. */
function pickedValue(group) {
  return tileInputs(group).find((input) => input.checked)?.value;
}

/**
 * The picked tile of each group, and the one option of a group with no
 * tiles. While the plain colour tile is checked, the background is the one
 * picked before it.
 */
function readSelection(manifest) {
  const selection = {};
  for (const group of manifest.groups) {
    // A group with one choice has no tiles. pageChoice gives its one option.
    let value = pickedValue(group);
    if (group.id === SWATCH_GROUP_ID) {
      backgroundBefore = nextBackgroundBefore(backgroundBefore, value);
      value = selectionBackground(value, backgroundBefore);
    }
    selection[group.id] = pageChoice(group, value);
  }
  return selection;
}

/** The colour input in the swatch column, while the style has one. */
function colourInput() {
  return controlsEl.elements.namedItem(COLOUR_INPUT_NAME);
}

/** The plain colour the picture draws, or null while one of the style's backgrounds is picked. */
function readColour(manifest) {
  const input = colourInput();
  const background = manifest.groups.find((group) => group.id === SWATCH_GROUP_ID);
  if (!input || !background) return null;
  return pickedColour(pickedValue(background), input.value);
}

/** Check the plain colour tile, so the picture draws the input's colour. */
function checkColourTile() {
  const tile = [...controlsEl.querySelectorAll(`input[type="radio"][name="${SWATCH_GROUP_ID}"]`)].find(
    (input) => input.value === COLOUR_VALUE,
  );
  if (tile) tile.checked = true;
}

/**
 * Keep the background of the style on screen for the next one, before its
 * controls are cleared. backgroundToCarry in src/background-colour.js says
 * what is kept. A style with no swatches leaves the one kept before.
 */
function rememberBackground(manifest) {
  const group = swatchGroup(manifest);
  const input = colourInput();
  if (!group || !input) return;
  carried = backgroundToCarry(pickedValue(group), backgroundBefore, input.value);
}

/**
 * Open a style on the background of the style before it. carriedBackground
 * in src/background-colour.js decides it: the same swatch when this style
 * has one with that id, the same colour in the colour input, and the plain
 * colour tile checked when it was.
 */
function openWithBackground(manifest) {
  const group = swatchGroup(manifest);
  const input = colourInput();
  if (!group || !input) return;
  const { background, colour, colourOn } = carriedBackground(manifest, carried);
  input.value = colour;
  showColour();
  if (background !== undefined) {
    for (const tile of tileInputs(group)) tile.checked = tile.value === background;
  }
  backgroundBefore = nextBackgroundBefore(undefined, background);
  if (colourOn) checkColourTile();
}

/** Check the tile of each group's choice in `selection`, so the tiles match the preview. */
function writeSelection(manifest, selection) {
  for (const group of manifest.groups) {
    const value = choiceValue(selection[group.id] ?? null);
    for (const input of tileInputs(group)) input.checked = input.value === value;
  }
}

/** The Lock checkbox of a group. */
function lockInput(group) {
  return controlsEl.elements.namedItem(lockControlName(group.id));
}

function readLocks(manifest) {
  const locks = {};
  for (const group of manifest.groups.filter(hasLock)) {
    locks[group.id] = lockInput(group).checked;
  }
  return locks;
}

function writeLocks(manifest, locks) {
  for (const group of manifest.groups.filter(hasLock)) {
    lockInput(group).checked = locks[group.id] === true;
  }
}

/**
 * Randomize is off while no style is on screen and while each group with a
 * Lock is locked. Reset is off while each pick is its group's first tile,
 * no Lock is on and no plain colour is drawn.
 */
function updateButtons() {
  if (!current) {
    randomizeEl.disabled = true;
    resetEl.disabled = true;
    return;
  }
  const { manifest } = current;
  const locks = readLocks(manifest);
  randomizeEl.disabled = !canRandomize(manifest, locks);
  resetEl.disabled = !canReset(manifest, readSelection(manifest), locks, readColour(manifest));
}

/**
 * A Lock: a checkbox in a label with a padlock and the word Lock. The
 * aria-label names the group. In the swatch column the word is hidden on
 * screen and stays the label's text for screen readers.
 */
function makeLock(group, locked, compact) {
  const lock = document.createElement('label');
  lock.className = compact ? 'lock compact' : 'lock';
  lock.title = lockAccessibleName(group);
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.name = lockControlName(group.id);
  checkbox.checked = locked;
  checkbox.setAttribute('aria-label', lockAccessibleName(group));
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('class', 'icon padlock');
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path class="shackle" d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />';
  const text = document.createElement('span');
  text.className = 'lock-text';
  text.textContent = lockText();
  lock.append(checkbox, icon, text);
  return lock;
}

/**
 * One tile: a radio button with the option's label as its name, so a grid
 * of tiles is a radio group. Tab reaches the picked tile and the arrow keys
 * move the pick. The canvas holds the thumbnail and is hidden from screen
 * readers.
 */
function makeTile(group, tile, picked, className, pixelArt) {
  const label = document.createElement('label');
  label.className = className;
  label.title = tile.label;
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = group.id;
  input.value = tile.value;
  input.checked = picked;
  const thumb = document.createElement('canvas');
  thumb.className = pixelArt ? 'thumb pixel-art' : 'thumb';
  thumb.width = 1;
  thumb.height = 1;
  thumb.dataset.group = group.id;
  thumb.dataset.value = tile.value;
  thumb.setAttribute('aria-hidden', 'true');
  // The option's label is the radio button's accessible name. It is hidden on screen.
  const name = document.createElement('span');
  name.className = 'tile-name';
  name.textContent = tile.label;
  label.append(input, thumb, name);
  return label;
}

/** A grid of a group's tiles, named by the element with `labelId`. The first tile starts picked. */
function makeGrid(group, className, tileClass, labelId, pixelArt) {
  const grid = document.createElement('div');
  grid.className = className;
  grid.setAttribute('role', 'radiogroup');
  grid.setAttribute('aria-labelledby', labelId);
  traitTiles(group).forEach((tile, index) => grid.append(makeTile(group, tile, index === 0, tileClass, pixelArt)));
  return grid;
}

/**
 * The swatch column: the background group's options as round swatches, its
 * name for screen readers and its Lock at the foot of the column.
 */
function buildSwatches(group, locks, pixelArt) {
  if (!group) {
    swatchesEl.hidden = true;
    return;
  }
  const title = document.createElement('h2');
  title.id = `trait-${group.id}`;
  title.className = 'visually-hidden';
  title.textContent = group.label;
  const grid = makeGrid(group, 'swatch-list', 'tile swatch', title.id, pixelArt);
  // The plain colour tile and the colour input end the list, so they scroll with the swatches and the Lock stays in view.
  const input = makeColourInput();
  grid.append(makeColourTile(group, input.value), input);
  swatchesEl.append(title, grid, makeLock(group, locks[group.id], true));
  swatchesEl.hidden = false;
}

/**
 * The plain colour tile: the last swatch of the background's radio group,
 * filled with the colour input's colour. Checking it draws that colour in
 * place of the background's layer (src/background-colour.js).
 */
function makeColourTile(group, colour) {
  const label = document.createElement('label');
  label.className = 'tile swatch colour-tile';
  label.title = COLOUR_TILE_LABEL;
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = group.id;
  input.value = COLOUR_VALUE;
  // The page sets no inline style, so the fill is a one-pixel canvas holding the colour, stretched over the tile.
  const fill = document.createElement('canvas');
  fill.className = 'colour-fill';
  fill.width = 1;
  fill.height = 1;
  putPicture(fill, colourLayer(1, 1, colour));
  fill.setAttribute('aria-hidden', 'true');
  const name = document.createElement('span');
  name.className = 'tile-name';
  name.textContent = COLOUR_TILE_LABEL;
  label.append(input, fill, name);
  return label;
}

/**
 * The colour input under the swatches. Its change event, which fires once a
 * colour is picked and not when the picker closes with none, checks the
 * plain colour tile.
 */
function makeColourInput() {
  const input = document.createElement('input');
  input.type = 'color';
  input.name = COLOUR_INPUT_NAME;
  input.value = START_COLOUR;
  input.className = 'colour-input';
  input.title = COLOUR_INPUT_LABEL;
  input.setAttribute('aria-label', COLOUR_INPUT_LABEL);
  return input;
}

/** Fill the plain colour tile with the colour input's colour. */
function showColour() {
  const fill = swatchesEl.querySelector('.colour-fill');
  const input = colourInput();
  if (fill && input && parseColour(input.value)) putPicture(fill, colourLayer(1, 1, input.value));
}

/**
 * The trait panel: after the Character tab, one tab per group, and under
 * the tabs that group's panel. A panel's heading holds the group's name,
 * the name of its pick and its Lock, then its grid of tiles. The trait tabs
 * and panels carry data-trait, so a new style replaces them and leaves the
 * Character tab as it is.
 */
function buildTabs(groups, locks, pixelArt) {
  for (const group of groups) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `tab-${group.id}`;
    tab.className = 'tab';
    tab.dataset.trait = '';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `panel-${group.id}`);
    tab.setAttribute('aria-selected', 'false');
    tab.tabIndex = -1;
    tab.textContent = group.label;
    tabsEl.append(tab);

    const panel = document.createElement('div');
    panel.id = `panel-${group.id}`;
    panel.className = 'trait';
    panel.dataset.trait = '';
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    panel.hidden = true;

    const heading = document.createElement('div');
    heading.className = 'trait-heading';
    const title = document.createElement('h2');
    title.id = `trait-${group.id}`;
    title.textContent = group.label;
    const pick = document.createElement('p');
    pick.className = 'pick';
    pick.dataset.group = group.id;
    heading.append(title, pick, makeLock(group, locks[group.id], false));

    panel.append(heading, makeGrid(group, 'tiles', 'tile', title.id, pixelArt));
    panelsEl.append(panel);
  }
}

function buildControls(manifest) {
  clearControls();
  backgroundBefore = undefined;
  const locks = startingLocks(manifest);
  const pixelArt = isPixelArt(manifest.canvas.width);
  buildSwatches(swatchGroup(manifest), locks, pixelArt);
  buildTabs(tabGroups(manifest), locks, pixelArt);
}

/** Take the last style's swatches and trait tabs off the page. The Character tab stays. */
function clearControls() {
  swatchesEl.replaceChildren();
  for (const element of [...tabsEl.children, ...panelsEl.children]) {
    if (element.hasAttribute('data-trait')) element.remove();
  }
}

/** Open the tab at `index` and close the others. */
function openTab(index, focus) {
  const tabs = [...tabsEl.querySelectorAll('[role="tab"]')];
  tabs.forEach((tab, at) => {
    const open = at === index;
    tab.setAttribute('aria-selected', String(open));
    tab.tabIndex = open ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !open;
  });
  if (focus) tabs[index]?.focus();
  // A trait tab's thumbnails, and so its layers, load the first time it opens.
  if (current) current.openGroup(groupOfTab(current.manifest, index));
}

/** Write the name of each group's pick next to the group's name. */
function showPicks(manifest, selection) {
  for (const pick of panelsEl.querySelectorAll('p.pick[data-group]')) {
    const group = manifest.groups.find((item) => item.id === pick.dataset.group);
    pick.textContent = choiceLabel(group, selection[group.id] ?? null);
  }
}

/** The thumbnail canvas of one tile. */
function thumbCanvas(groupId, value) {
  return [...controlsEl.querySelectorAll('canvas.thumb')].find(
    (canvasEl) => canvasEl.dataset.group === groupId && canvasEl.dataset.value === value,
  );
}

/**
 * Thumbnails are drawn in web/thumbnail-worker.js, so compositing a big
 * canvas for each tile doesn't hold up the page. One worker serves each
 * style. `thumbnailTicket` goes up with each request and with each new
 * style, and an answer for an older ticket is dropped.
 */
let thumbnailWorker = null;
let thumbnailTicket = 0;
/** The renderer on screen takes the worker's answers. */
let receiveThumbnails = null;

function startThumbnailWorker() {
  if (thumbnailWorker) return thumbnailWorker;
  thumbnailWorker = new Worker(new URL('thumbnail-worker.js', import.meta.url), { type: 'module' });
  thumbnailWorker.addEventListener('message', (event) => {
    if (event.data.type === 'file') sendLayerFile(thumbnailWorker, event.data.url);
    else if (event.data.type === 'base') paintBaseTile(event.data);
    // A tile whose picture failed stays blank. Opening the style reports the problem in the status line.
    else if (event.data.type !== 'base-error') receiveThumbnails?.(event.data);
  });
  thumbnailWorker.addEventListener('error', (event) => {
    event.preventDefault();
    receiveThumbnails?.({ type: 'error', ticket: thumbnailTicket, message: event.message || 'The thumbnail worker stopped.' });
  });
  return thumbnailWorker;
}

/** Answer the worker's ask for a layer file from the page's file cache. */
function sendLayerFile(worker, url) {
  readLayerFile(url).then(
    (file) => worker.postMessage({ kind: 'file', url, file }),
    (error) => worker.postMessage({ kind: 'file', url, message: reason(error) }),
  );
}

function createRenderer(manifest, baseUrl, isOnScreen) {
  // The layers of the picture on screen, up to PAGE_LAYER_BYTES. A failed load is dropped, so the next render tries again.
  const layerCache = createLayerLoader(manifest, baseUrl, PAGE_LAYER_BYTES, readLayerFile);
  let latest = 0;

  /** The thumbnailKey each group's tiles show. */
  const redraws = createRedrawTracker();
  /** The trait groups whose tab has been opened, so their thumbnails are drawn. */
  const opened = new Set();
  /** The selection of the picture in the preview, while one is drawn. Null while a render loads or after it failed. */
  let drawn = null;

  /** Ask the worker for each group in thumbnailGroups whose tiles show another picture now. */
  function requestThumbnails(selection) {
    const ticket = (thumbnailTicket += 1);
    const worker = startThumbnailWorker();
    for (const group of thumbnailGroups(manifest, opened)) {
      const key = thumbnailKey(manifest, selection, group.id);
      if (!redraws.needsRedraw(group.id, key)) continue;
      worker.postMessage({ ticket, manifest, manifestUrl: String(baseUrl), selection, groupId: group.id, key });
    }
  }

  // A new style starts a new ticket before it takes the worker's answers, so an answer the last style asked for
  // is dropped while this style's preview loads, also when its group and key match a group of this style.
  thumbnailTicket += 1;

  /** Paint a group's tiles from the worker's answer, all of them at once. */
  receiveThumbnails = (answer) => {
    if (answer.ticket !== thumbnailTicket || !isOnScreen()) return;
    if (answer.type === 'error') {
      setStatus(`Could not draw the thumbnails. ${answer.message}`, true);
      return;
    }
    // The key goes before the first tile changes, so a paint that fails halfway is redrawn next time.
    redraws.start(answer.groupId);
    for (const tile of answer.tiles) {
      const canvasEl = thumbCanvas(answer.groupId, tile.value);
      if (!canvasEl) continue;
      canvasEl.width = tile.width;
      canvasEl.height = tile.height;
      putPicture(canvasEl, tile);
    }
    redraws.finish(answer.groupId, answer.key);
  };

  /**
   * A tab opened. The first time a trait group's tab opens, its thumbnails
   * are drawn for the picture on screen. Before the first picture, the
   * render draws them.
   */
  function openGroup(group) {
    if (!group || opened.has(group.id)) return;
    opened.add(group.id);
    if (drawn === null || !isOnScreen()) return;
    try {
      requestThumbnails(drawn);
    } catch (error) {
      setStatus(`Could not draw the thumbnails. ${reason(error)}`, true);
    }
  }

  /**
   * Draw the picked layers into the preview. `settle` plays the short scale
   * that shows the picture changed, after a pick, Randomize or Reset. The
   * thumbnails are asked for after the preview's layers are in.
   */
  async function render({ settle = false } = {}) {
    const ticket = (latest += 1);
    setFinished(null);
    // A tab opened while this render loads gets its thumbnails from this render, for its picture.
    drawn = null;
    try {
      const selection = readSelection(manifest);
      showPicks(manifest, selection);
      updateButtons();
      showPicksInAddress(manifest, selection);
      // A plain background colour is one full-canvas layer under the others, in place of the background's layer.
      const layers = pictureLayers(manifest, selection, readColour(manifest));
      const { width, height } = manifest.canvas;
      const rasters = await Promise.all(
        layers.map((layer) => ('colour' in layer ? colourLayer(width, height, layer.colour) : layerCache.get(layer.option.src))),
      );
      // A newer selection or another style started while these layers were loading.
      if (ticket !== latest || !isOnScreen()) return;
      const picture = compositeLayers(width, height, rasters);
      putPicture(previewEl, picture);
      // The small preview gets the same finished picture. The browser scales it down, and nothing is stacked again.
      putPicture(miniCanvasEl, picture);
      miniHasPicture = true;
      updateMiniPreview();
      setFinished(picture, selection);
      drawn = selection;
      if (settle) replay(stageCardEl, 'settle');
      setStatus('');
      try {
        requestThumbnails(selection);
      } catch (error) {
        // A browser without module workers keeps the preview and shows blank tiles.
        setStatus(`Could not draw the thumbnails. ${reason(error)}`, true);
      }
    } catch (error) {
      if (ticket !== latest || !isOnScreen()) return;
      setStatus(reason(error), true);
    }
  }

  return { render, openGroup };
}

/** The picked size, or an empty string when the style offers one size and the picker is hidden. */
function pickedSize() {
  const picked = sizeEl.querySelector(`input[name="${SIZE_NAME}"]:checked`);
  return picked ? picked.value : '';
}

/**
 * List the sizes this style offers as radio buttons. The pick is kept when
 * the style offers it. A style with one size gets no picker.
 */
function buildSizePicker(manifest) {
  const { options, value, shown } = sizePicker(manifest.canvas, pickedSize());
  const legend = sizeEl.querySelector('legend');
  sizeEl.replaceChildren(
    legend,
    ...options.map(({ id, label }) => {
      const choice = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = SIZE_NAME;
      input.value = id;
      input.checked = id === value;
      const text = document.createElement('span');
      text.textContent = label;
      choice.append(input, text);
      return choice;
    }),
  );
  sizeEl.hidden = !shown;
}

/**
 * The canvas whose pixels are saved. Full size is the preview canvas as it
 * is. A smaller size is the finished picture scaled down, on a canvas of
 * its own. No layer is drawn here.
 */
function canvasToSave(plan) {
  if (!plan.scaled) return previewEl;
  const picture = pictureToSave(finished, plan);
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  putPicture(canvas, picture);
  return canvas;
}

function download(manifest) {
  if (!finished || !finishedSelection) return;
  const failed = () => setStatus('Could not make the PNG file.', true);
  const plan = planDownload(manifest, finishedSelection, pickedSize());
  try {
    canvasToSave(plan).toBlob((blob) => {
      if (!blob) {
        failed();
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = plan.fileName;
      link.click();
      // Give the browser time to start the download before the URL is released.
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }, 'image/png');
  } catch {
    failed();
  }
}

/**
 * The page's address goes through one writer, so a write the browser
 * refuses never stops a render, and the newest address is written after a wait.
 */
const address = createAddressWriter(
  (href) => history.replaceState(null, '', href),
  (run, ms) => setTimeout(run, ms),
  location.href,
);

/** The address the page last put on the clipboard, while the button says so. */
let copiedHref = null;
/** The timer that puts the Copy link text back. */
let copiedTimer = 0;

/** The button's text, which copyLinkText in src/address.js picks. Only the text changes, never the button's width. */
function showCopyLinkText() {
  copyLinkTextEl.textContent = copyLinkText(copiedHref, address.latest);
}

/** Put an address in the page's address bar. Link copied stays only while the address is the one copied. */
function showAddress(href) {
  address.set(href);
  if (copiedHref !== null && copiedHref !== address.latest) copiedHref = null;
  showCopyLinkText();
}

/**
 * Put the page's address on the clipboard. The button says the link was
 * copied once the clipboard has it, and says Copy link again a moment later
 * or as soon as a pick changes the address. Its text is a live region, so a
 * screen reader reads the change.
 */
async function copyLink() {
  const href = address.latest;
  try {
    await navigator.clipboard.writeText(href);
  } catch (error) {
    setStatus(`Could not copy the link. ${reason(error)}`, true);
    return;
  }
  clearTimeout(copiedTimer);
  // When a pick changed the address while the clipboard was busy, the clipboard has an older link and the button keeps Copy link.
  copiedHref = href;
  showCopyLinkText();
  copiedTimer = setTimeout(() => {
    copiedHref = null;
    showCopyLinkText();
  }, LINK_COPIED_MS);
}

/**
 * Empty the page of the last style, so a failed switch never shows a mix of
 * two styles. The Size picker goes off screen with its choices left in
 * place: buildSizePicker reads the pick from them for the next style that
 * opens, and shows the picker again when that style offers more than one size.
 */
function clearStyle() {
  current = null;
  updateButtons();
  setFinished(null);
  sizeEl.hidden = !sizePickerShown(null);
  clearControls();
  clearPreview();
}

/**
 * Check the tile of the Character tab's pick and name it beside the heading.
 * characterPick in src/builder-layout.js says which: with no pick, no tile
 * is checked and the name is empty.
 * @param {{ id: string | null, name: string }} pick
 */
function showCharacterPick({ id, name }) {
  for (const input of basesEl.querySelectorAll(`input[name="${BASE_NAME}"]`)) input.checked = input.value === id;
  characterPickEl.textContent = name;
}

/** The radio button of a style in the Character tab. */
function baseInput(id) {
  return [...basesEl.querySelectorAll(`input[name="${BASE_NAME}"]`)].find((input) => input.value === id);
}

/** The caption under a character tile's picture: the character's name, and the tag when it has one. */
function makeCaption(name, tag) {
  const caption = document.createElement('span');
  caption.className = 'base-caption';
  const nameEl = document.createElement('span');
  nameEl.className = 'base-name';
  nameEl.textContent = name;
  caption.append(nameEl);
  if (tag) {
    const tagEl = document.createElement('span');
    tagEl.className = 'base-tag';
    tagEl.textContent = tag;
    caption.append(tagEl);
  }
  return caption;
}

/**
 * The tile of a style: a radio button named by the style's name, so the
 * styles are a radio group like a trait's tiles. The canvas holds the
 * picture the style opens with and is hidden from screen readers.
 */
function makeStyleTile(tile) {
  const label = document.createElement('label');
  label.className = 'tile base';
  // A name too long for the caption is cut short there, and the tooltip has all of it.
  label.title = tile.name;
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = BASE_NAME;
  input.value = tile.id;
  const thumb = document.createElement('canvas');
  thumb.className = 'thumb base-thumb';
  thumb.width = 1;
  thumb.height = 1;
  thumb.setAttribute('aria-hidden', 'true');
  label.append(input, thumb, makeCaption(tile.name, null));
  return label;
}

/**
 * The tile of a coming-soon character: its picture, its name and the tag.
 * It holds no radio button, so it is never the group's pick and no form
 * control of the page reads it. It is a radio that says it is disabled
 * (aria-disabled) and its name ends with the tag, the reason. The arrow keys
 * reach it (see the keydown listener on the tiles) and Tab passes it.
 */
function makeComingSoonTile(tile, indexUrl) {
  const item = document.createElement('div');
  item.className = 'tile base coming-soon';
  item.setAttribute('role', 'radio');
  item.setAttribute('aria-checked', 'false');
  item.setAttribute('aria-disabled', 'true');
  item.tabIndex = -1;
  const picture = document.createElement('img');
  picture.className = 'thumb base-thumb';
  // The name and the tag are in the caption, so the picture adds nothing for a screen reader.
  picture.alt = '';
  // The picture loads when its tile is first on screen, so a page that opens on another tab doesn't fetch it.
  picture.loading = 'lazy';
  picture.decoding = 'async';
  try {
    picture.src = String(resolvePictureUrl(tile, indexUrl));
  } catch {
    // A picture path that leaves the site is not loaded. The tile keeps its name and its tag.
  }
  item.append(picture, makeCaption(tile.name, COMING_SOON_TAG));
  return item;
}

/**
 * The Character tab's tiles, styled like the trait tiles: one per style in
 * the style index, in its order, then one per coming-soon character
 * (characterTiles in src/builder-layout.js). A new style in the index is a
 * new tile.
 * @param {ReturnType<typeof characterTiles>} tiles
 * @param {URL} indexUrl the index the coming-soon pictures are relative to
 */
function buildBaseRow(tiles, indexUrl) {
  basesEl.replaceChildren(...tiles.map((tile) => (tile.comingSoon ? makeComingSoonTile(tile, indexUrl) : makeStyleTile(tile))));
}

/** The canvas of a style's tile in the Character tab. */
function baseCanvas(id) {
  return baseInput(id)?.parentElement.querySelector('canvas.base-thumb') ?? null;
}

/**
 * Put a style's tile picture on its tile, in place of the blank canvas.
 * bin/make-tiles.js draws the file from the style's opening picks, so the
 * page loads one small file and no layer for it. A picture that doesn't load
 * leaves the tile blank: the tile still opens the style.
 */
function showTilePicture(id, url) {
  const picture = document.createElement('img');
  picture.className = 'thumb base-thumb';
  // The style's name is the radio button's accessible name, so the picture adds nothing for a screen reader.
  picture.alt = '';
  picture.setAttribute('aria-hidden', 'true');
  picture.decoding = 'async';
  picture.src = String(url);
  picture.decode().then(
    () => {
      picture.classList.toggle('pixel-art', tilePictureIsPixelArt(picture.naturalWidth));
      baseCanvas(id)?.replaceWith(picture);
    },
    () => {},
  );
}

/**
 * Show the picture each style opens with on its tile, after the first style
 * is on screen, so the preview's layers load first. A style whose index
 * entry names a `tile` shows that file. For another one, a local style, the
 * thumbnail worker draws the picture from its layers, off the main thread,
 * and reuses the layers of the style on screen. Such a style whose manifest
 * doesn't load keeps a blank tile: picking it shows why.
 */
async function drawBaseTiles(styles) {
  const drawLater = [];
  for (const entry of styles) {
    let tileUrl = null;
    try {
      tileUrl = resolveTileUrl(entry, entry.indexUrl);
    } catch {
      // A tile path that leaves the site is not loaded, and the tile stays blank.
      continue;
    }
    if (tileUrl) showTilePicture(entry.id, tileUrl);
    else drawLater.push(entry);
  }
  if (drawLater.length === 0) return;
  let worker;
  try {
    worker = startThumbnailWorker();
  } catch {
    // A browser without module workers shows blank tiles. The row still works.
    return;
  }
  for (const entry of drawLater) {
    try {
      const url = resolveManifestUrl(entry, entry.indexUrl);
      const manifest = await loadManifest(entry, url);
      // Small fixture pictures are scaled up on the tile, so keep their pixels sharp.
      baseCanvas(entry.id)?.classList.toggle('pixel-art', isPixelArt(manifest.canvas.width));
      worker.postMessage({ kind: 'base', id: entry.id, manifest, manifestUrl: String(url) });
    } catch {
      // The tile stays blank. Opening the style reports the problem in the status line.
    }
  }
}

/** Put the worker's picture on a style's tile in the Character tab. */
function paintBaseTile({ id, width, height, data }) {
  const canvasEl = baseCanvas(id);
  if (!canvasEl) return;
  canvasEl.width = width;
  canvasEl.height = height;
  putPicture(canvasEl, { width, height, data });
}

/**
 * Put the style and each group's pick in the address, in place of the
 * last ones. replaceState adds no history entry, so Back leaves the page
 * and doesn't step through the picks. src/address.js decides what goes in,
 * and its writer keeps a refused write from stopping the render.
 */
function showPicksInAddress(manifest, selection) {
  showAddress(addressWithPicks(address.latest, manifest.style, manifest, selection));
}

/** While a style loads, the address names it and nothing else. */
function showStyleInAddress(id) {
  showAddress(addressWithStyle(address.latest, id));
}

/**
 * Puts one style on screen at a time. The Character tab stays usable the
 * whole time, so a style that fails to load can be swapped for another one.
 * createStyleSwitcher drops a style that finishes loading after a newer pick.
 * @param {number} styleCount how many styles the Character tab offers
 * @param {{ styleId: string, search: string } | null} linked from linkedPicks in src/address.js:
 *   the style the page's address opened and its query string, whose picks that style opens with.
 */
function createSwitcher(styleCount, linked) {
  /** Whether a style was on screen before this one. */
  let shownBefore = false;
  /** The address's picks wait for their style. createLinkedPicks in src/address.js decides when they apply. */
  const picks = createLinkedPicks(linked);
  return createStyleSwitcher({
    clear(entry) {
      // The style on screen hands its background to the next one before its swatches go.
      if (current) rememberBackground(current.manifest);
      clearStyle();
      showCharacterPick(characterPick(entry, false));
      // The address keeps its picks while their style loads, so a reload then still opens the same picture.
      if (!picks.open(entry.id)) showStyleInAddress(entry.id);
      setStatus(`Loading ${entry.name}...`);
    },
    async load(entry) {
      const url = resolveManifestUrl(entry, entry.indexUrl);
      return { url, manifest: await loadManifest(entry, url) };
    },
    async show(entry, { url, manifest }, isOnScreen) {
      previewEl.width = manifest.canvas.width;
      previewEl.height = manifest.canvas.height;
      previewEl.classList.toggle('pixel-art', isPixelArt(manifest.canvas.width));
      miniCanvasEl.width = manifest.canvas.width;
      miniCanvasEl.height = manifest.canvas.height;
      miniCanvasEl.classList.toggle('pixel-art', isPixelArt(manifest.canvas.width));
      // Another canvas size can change how much of the big picture is on screen without a scroll.
      scheduleMiniPreview();
      buildControls(manifest);
      // A link opens on its picture. src/address.js reads the picks and falls back for one the style doesn't have.
      const linkedSelection = picks.take(manifest);
      if (linkedSelection) writeSelection(manifest, linkedSelection);
      // A style picked in the Character tab keeps the background of the one before. A link opens on its own picks.
      else openWithBackground(manifest);
      // Which tab opens is tabToOpen in src/builder-layout.js. styleCount is the styles that can be picked:
      // a coming-soon tile is not one.
      const tab = tabToOpen({ styleCount, firstStyle: !shownBefore, tabCount: tabsEl.children.length });
      openTab(tab, false);
      shownBefore = true;
      buildSizePicker(manifest);
      const { render, openGroup } = createRenderer(manifest, url, isOnScreen);
      current = { manifest, render, openGroup };
      // A style that opens on a trait tab draws that tab's thumbnails after the preview.
      openGroup(groupOfTab(manifest, tab));
      await render();
    },
    fail(entry, error) {
      clearStyle();
      // The Character tab opens, so another style can be picked, with the keyboard too.
      openTab(tabAfterFailedStyle(), false);
      // No tile is the pick now, so a click or Space on the failed one picks it and opens it once more.
      showCharacterPick(characterPick(entry, true));
      setStatus(`Could not open ${entry.name}. ${reason(error)}`, true);
      // Opened again, the style opens without the link's picks, and the address drops them for it.
      if (picks.fail(entry.id)) showStyleInAddress(entry.id);
    },
  });
}

/** The name in the wordmark, the small preview's bar and the title comes from src/brand.js, the one place it is written. */
function showName() {
  document.querySelector('#wordmark').textContent = NAME;
  document.querySelector('#mini-bar-name').textContent = NAME;
  document.title = pageTitle(NAME);
}

async function start() {
  placeControls();
  widePage.addEventListener('change', placeControls);
  showName();
  miniPreviewEl.setAttribute('aria-label', MINI_PREVIEW_NAME);
  miniPreviewEl.addEventListener('click', scrollBackToPreview);
  document.addEventListener('focusin', keepFocusClearOfBar);
  window.addEventListener('scroll', scheduleMiniPreview, { passive: true });
  window.addEventListener('resize', scheduleMiniPreview);
  updateMiniPreview();
  try {
    const indexUrl = new URL(STYLE_INDEX, location.href);
    const localIndexUrl = new URL(LOCAL_STYLE_INDEX, location.href);
    const [repoIndex, localIndex] = await Promise.all([loadStyleIndex(indexUrl), loadLocalStyleIndex(localIndexUrl)]);
    // The coming-soon characters come from the repository's index only. They are tiles, never styles:
    // the index keeps them apart, so the notice for the address can name one and nothing opens it.
    const index = {
      styles: mergeStyleLists(repoIndex, indexUrl, localIndex, localIndexUrl),
      comingSoon: comingSoonEntries(repoIndex),
    };
    const tiles = characterTiles(index.styles, index.comingSoon);
    buildBaseRow(tiles, indexUrl);
    const { entry, notice } = styleFromSearch(index, location.search);
    // An address whose style the page doesn't have opens another style, and its picks are not for that one.
    const switcher = createSwitcher(index.styles.length, linkedPicks(entry.id, notice, location.search));
    basesEl.addEventListener('change', (event) => {
      const { target } = event;
      if (!(target instanceof HTMLInputElement) || target.name !== BASE_NAME) return;
      noticeEl.textContent = '';
      const entry = index.styles.find((candidate) => candidate.id === target.value);
      if (entry) switcher.open(entry);
    });
    // The arrow keys walk every tile, coming-soon ones too, so a keyboard user reaches each tag.
    // A style becomes the pick when focus lands on it, as in any radio group. A coming-soon tile never does.
    basesEl.addEventListener('keydown', (event) => {
      const elements = [...basesEl.children];
      const move = characterKeyMove(
        tiles,
        elements.findIndex((element) => element.contains(document.activeElement)),
        event.key,
        event.altKey || event.ctrlKey || event.metaKey,
      );
      if (move === null) return;
      event.preventDefault();
      const element = elements[move.index];
      const input = element.querySelector('input');
      (input ?? element).focus();
      if (move.pick && input && !input.checked) {
        input.checked = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    controlsEl.addEventListener('submit', (event) => event.preventDefault());
    controlsEl.addEventListener('change', (event) => {
      const { target } = event;
      if (!(target instanceof HTMLInputElement)) return;
      // The Circle switch shows the preview cut to a circle. The picture stays as it is.
      if (target === circleEl) {
        stageCardEl.classList.toggle('round', circleEl.checked);
        miniPreviewEl.classList.toggle('round', circleEl.checked);
      }
      // A colour picked in the colour input checks the plain colour tile and changes the picture.
      else if (target.name === COLOUR_INPUT_NAME) {
        showColour();
        checkColourTile();
        current?.render({ settle: true });
      }
      // A size changes what Download saves next, and a character tile opens another style (see basesEl). Neither redraws here.
      else if (target.name === SIZE_NAME || target.name === BASE_NAME) return;
      // A lock changes what Randomize does next. The picture stays as it is.
      else if (target.type === 'checkbox') updateButtons();
      // A tile's radio button changes the picture.
      else current?.render({ settle: true });
    });
    tabsEl.addEventListener('click', (event) => {
      const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null;
      if (tab) openTab([...tabsEl.children].indexOf(tab), false);
    });
    tabsEl.addEventListener('keydown', (event) => {
      const tabs = [...tabsEl.children];
      const modified = event.altKey || event.ctrlKey || event.metaKey;
      const next = tabAfterKey(tabs.indexOf(document.activeElement), event.key, tabs.length, modified);
      if (next === null) return;
      event.preventDefault();
      openTab(next, true);
    });
    randomizeEl.addEventListener('click', () => {
      if (!current) return;
      const { manifest } = current;
      const locks = readLocks(manifest);
      if (!canRandomize(manifest, locks)) return;
      const colour = readColour(manifest);
      writeSelection(manifest, randomizeUnlocked(manifest, readSelection(manifest), locks));
      // A locked background keeps its plain colour. An unlocked one gets one of the style's backgrounds.
      if (colour !== null && randomizeKeepsColour(locks)) checkColourTile();
      replay(sparklesEl, 'go');
      current.render({ settle: true });
    });
    resetEl.addEventListener('click', () => {
      if (!current) return;
      const { manifest } = current;
      const { selection, locks } = resetState(manifest);
      writeSelection(manifest, selection);
      writeLocks(manifest, locks);
      const resetHadFocus = document.activeElement === resetEl;
      // The render turns Reset off before it waits for a layer, so the buttons are read right after the call.
      current.render({ settle: true });
      const target = focusAfterReset({ resetHadFocus, resetDisabled: resetEl.disabled, randomizeDisabled: randomizeEl.disabled });
      if (target === 'randomize') randomizeEl.focus();
    });
    downloadEl.addEventListener('click', () => {
      if (current) download(current.manifest);
    });
    copyLinkEl.addEventListener('click', copyLink);
    noticeEl.textContent = notice;
    await switcher.open(entry);
    await drawBaseTiles(index.styles);
  } catch (error) {
    setStatus(reason(error), true);
  }
}

start();
