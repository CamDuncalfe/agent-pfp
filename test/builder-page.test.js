import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { COPY_LINK_TEXT, LINK_COPIED_TEXT } from '../src/address.js';

/**
 * The builder page has no DOM to run in here. These tests read its source
 * and check the parts the layout of the trait rows depends on.
 */

const read = (path) => readFile(new URL(`../web/${path}`, import.meta.url), 'utf8');

/** Each rule of a stylesheet as { selectors, body }, comments left out. */
function rules(css) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors.split(',').map((item) => item.trim()),
    body,
  }));
}

/** The declarations of each rule with exactly this selector, as [property, value] pairs. */
function declarations(css, selector) {
  const found = [];
  for (const rule of rules(css)) {
    if (!rule.selectors.includes(selector)) continue;
    for (const line of rule.body.split(';')) {
      const colon = line.indexOf(':');
      if (colon !== -1) found.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
    }
  }
  return found;
}

/** Split a track list at the spaces outside brackets. */
function tracks(value) {
  const list = [];
  let depth = 0;
  let track = '';
  for (const char of value) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (/\s/.test(char) && depth === 0) {
      if (track) list.push(track);
      track = '';
    } else {
      track += char;
    }
  }
  if (track) list.push(track);
  return list;
}

const plain = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('the page takes the lock text and the aria-label from src/locks.js and sets no inline style', async () => {
  const js = await read('builder.js');
  assert.match(js, /checkbox\.setAttribute\('aria-label', lockAccessibleName\(group\)\);/);
  assert.match(js, /text\.textContent = lockText\(\);/);
  assert.match(js, /lock\.append\(checkbox, icon, text\);/);
  assert.doesNotMatch(js, /\.style\./);
  assert.doesNotMatch(js, /\.style\s*=/);
});

test('the page has four buttons under the preview: Randomize, Download image, Copy link and Reset', async () => {
  const html = await read('index.html');
  const actions = /<div id="actions" class="actions">([\s\S]*?)<fieldset id="size"/.exec(html)[1];
  // A button's name is its text, without the parts hidden from screen readers.
  const name = (inner) =>
    inner
      .replace(/<svg[\s\S]*?<\/svg>/g, '')
      .replace(/<span class="copy-link-sizer" aria-hidden="true">[^<]*<\/span>/g, '')
      .replace(/<[^>]+>/g, '')
      .trim();
  const buttons = [...actions.matchAll(/<button type="button" id="([^"]+)" class="([^"]+)" disabled>([\s\S]*?)<\/button>/g)].map((match) => [
    match[1],
    match[2],
    name(match[3]),
  ]);
  assert.deepEqual(buttons, [
    ['randomize', 'button primary', 'Randomize'],
    ['download', 'button', 'Download image'],
    ['copy-link', 'button', COPY_LINK_TEXT],
    ['reset', 'button quiet', 'Reset'],
  ]);
  // Each icon is hidden from screen readers, so the text is the button's name.
  assert.equal(actions.match(/<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">/g).length, 4);
});

test('Copy link puts the address on the clipboard and says so only once the clipboard has it', async () => {
  const html = await read('index.html');
  // The text is a live region, so a screen reader reads Link copied.
  assert.match(html, /<span id="copy-link-text" aria-live="polite">Copy link<\/span>/);
  const js = await read('builder.js');
  const copy = /async function copyLink\(\) \{([\s\S]*?)\n\}/.exec(js)[1];
  // The address is read before the clipboard is asked, so the button can tell when a pick changed it meanwhile.
  assert.match(
    copy,
    /const href = address\.latest;\n\s*try \{\n\s*await navigator\.clipboard\.writeText\(href\);\n\s*\} catch \(error\) \{\n\s*setStatus\(`Could not copy the link\. \$\{reason\(error\)\}`, true\);\n\s*return;\n\s*\}\n\s*clearTimeout\(copiedTimer\);\n(?:\s*\/\/.*\n)*\s*copiedHref = href;\n\s*showCopyLinkText\(\);/,
  );
  assert.match(copy, /copiedHref = null;\n\s*showCopyLinkText\(\);\n\s*\}, LINK_COPIED_MS\);/);
  // copyLinkText in src/address.js picks the text, and is the one place the page sets it.
  assert.match(js, /copyLinkTextEl\.textContent = copyLinkText\(copiedHref, address\.latest\);/);
  assert.equal(js.match(/copyLinkTextEl\.textContent\s*=/g).length, 1);
  // Each new address puts Copy link back unless it is the one on the clipboard.
  assert.match(
    js,
    /function showAddress\(href\) \{\n\s*address\.set\(href\);\n\s*if \(copiedHref !== null && copiedHref !== address\.latest\) copiedHref = null;\n\s*showCopyLinkText\(\);\n\}/,
  );
  assert.match(js, /copyLinkEl\.addEventListener\('click', copyLink\);/);
  // It is enabled with Download, while a finished picture is on screen.
  assert.match(js, /sizeEl\.disabled = picture === null;\n\s*copyLinkEl\.disabled = picture === null;/);
  assert.equal(js.match(/copyLinkEl\.disabled\s*=/g).length, 1);
});

test('the address follows the picks with replaceState, and a link opens on its picks, read in src/address.js', async () => {
  const js = await read('builder.js');
  // Each render writes the picks it draws. replaceState adds no history entry, and nothing calls pushState.
  assert.match(js, /const selection = readSelection\(manifest\);\n\s*const colour = backgroundColour;\n\s*showPicks\(manifest, selection\);\n\s*updateButtons\(\);\n\s*showPicksInAddress\(manifest, selection\);/);
  assert.match(js, /showAddress\(addressWithPicks\(address\.latest, manifest\.style, manifest, selection\)\);/);
  assert.match(js, /showAddress\(addressWithStyle\(address\.latest, id\)\);/);
  // Every write goes through createAddressWriter in src/address.js, so a write the browser refuses never stops a render.
  assert.equal(js.match(/history\.replaceState\(/g).length, 1);
  assert.match(js, /const address = createAddressWriter\(\n\s*\(href\) => history\.replaceState\(null, '', href\),\n\s*\(run, ms\) => setTimeout\(run, ms\),\n\s*location\.href,\n\);/);
  assert.equal(js.match(/address\.set\(/g).length, 1);
  assert.doesNotMatch(js, /pushState/);
  // The picks apply to the style the address named, before its first render, and only once.
  // createLinkedPicks in src/address.js decides when; the page only applies what it returns.
  assert.match(js, /createSwitcher\(index\.styles\.length, linkedPicks\(entry\.id, notice, location\.search\)\)/);
  assert.match(js, /const picks = createLinkedPicks\(linked\);/);
  assert.match(js, /if \(!picks\.open\(entry\.id\)\) showStyleInAddress\(entry\.id\);/);
  assert.match(js, /buildControls\(manifest\);\n(?:\s*\/\/.*\n)*\s*const linkedSelection = picks\.take\(manifest\);\n\s*if \(linkedSelection\) writeSelection\(manifest, linkedSelection\);/);
  assert.match(js, /setStatus\(`Could not open \$\{entry\.name\}\. \$\{reason\(error\)\}`, true\);\n(?:\s*\/\/.*\n)*\s*if \(picks\.fail\(entry\.id\)\) showStyleInAddress\(entry\.id\);/);
  assert.doesNotMatch(js, /picksFromSearch/);
  // The page reads no group parameter itself.
  assert.doesNotMatch(js, /searchParams\.get\(/);
});

test('the Size picker sits under the buttons, starts hidden and disabled, and is disabled whenever Download is', async () => {
  const html = await read('index.html');
  assert.match(html, /<\/div>\s*<fieldset id="size" class="size-picker" hidden disabled>\s*<legend>Size<\/legend>\s*<\/fieldset>/);
  const js = await read('builder.js');
  // One function sets both, from the same value, and nothing else sets either.
  assert.match(js, /downloadEl\.disabled = picture === null;\n\s*sizeEl\.disabled = picture === null;/);
  assert.equal(js.match(/downloadEl\.disabled\s*=/g).length, 1);
  assert.equal(js.match(/sizeEl\.disabled\s*=/g).length, 1);
  // A style with one size gets no picker.
  assert.match(js, /const \{ options, value, shown \} = sizePicker\(manifest\.canvas, pickedSize\(\)\);/);
  assert.match(js, /sizeEl\.hidden = !shown;/);
  // With no style on screen the picker is hidden, so a style that fails to load never leaves the last style's choices behind.
  // clearStyle runs before each load and after a failed one, and src/download.js gives the answer.
  assert.match(js, /function clearStyle\(\) \{\n\s*current = null;\n\s*updateButtons\(\);\n\s*setFinished\(null\);\n\s*sizeEl\.hidden = !sizePickerShown\(null\);/);
  // Nothing else shows or hides it, and the choices are replaced only when a style opens, so the pick lasts through a failed load.
  assert.equal(js.match(/sizeEl\.hidden\s*=/g).length, 2);
  assert.equal(js.match(/sizeEl\.replaceChildren\(/g).length, 1);
  // The sizes are radio buttons of one name no group can have, since a group id has no colon.
  assert.match(js, /const SIZE_NAME = 'download:size';/);
  assert.match(js, /input\.type = 'radio';\n\s*input\.name = SIZE_NAME;/);
});

test('the page takes the sizes, the saved picture and the file name from src/download.js', async () => {
  const js = await read('builder.js');
  // The name comes from the picks and the background colour of the finished picture, which the render stores with it.
  assert.match(js, /planDownload\(manifest, finishedSelection, pickedSize\(\), finishedColour\)/);
  assert.match(js, /setFinished\(picture, selection, colour\);/);
  assert.match(js, /finishedSelection = picture === null \? null : selection;/);
  assert.match(js, /finishedColour = picture === null \? null : colour;/);
  assert.match(js, /pictureToSave\(finished, plan\)/);
  assert.match(js, /link\.download = plan\.fileName;/);
  // The page holds no size, no file name and no scaling of its own.
  assert.doesNotMatch(js, /agent-pfp-|\.png|\b500\b|scaleDown/);
});

test('Full size saves the preview canvas as it is, and a failed PNG is reported', async () => {
  const js = await read('builder.js');
  assert.match(js, /if \(!plan\.scaled\) return previewEl;/);
  assert.match(js, /canvasToSave\(plan\)\.toBlob\(/);
  assert.match(js, /'image\/png'/);
  assert.match(js, /setStatus\('Could not make the PNG file\.', true\)/);
});

test('compositeLayers draws the picture once and nothing else stacks layers', async () => {
  const js = await read('builder.js');
  assert.equal(js.match(/compositeLayers\(/g).length, 1, 'the page composites in one place');
  assert.equal(js.match(/drawImage\(/g), null, 'the page draws no image itself');
  // The one drawImage is the layer loader the page and the thumbnail worker share, at 0,0 with no size.
  const loader = await read('layers.js');
  assert.deepEqual(loader.match(/drawImage\([^)]*\)/g), ['drawImage(bitmap, 0, 0)']);
  assert.match(loader, /loadLayerPixels\(resolveLayerUrl\(src, manifestUrl\), manifest\.canvas, readFile\)/);
  // The worker draws with src/thumbnails.js, which composites with compositeLayers, and loads through layers.js.
  const worker = await read('thumbnail-worker.js');
  assert.equal(worker.match(/compositeLayers|drawImage|fetch\(|fetchLayerFile/g), null);
  assert.match(worker, /from '\.\/layers\.js'/);
  for (const source of [js, loader, worker]) {
    assert.doesNotMatch(source, /globalCompositeOperation|\.scale\(|setTransform/);
  }

  // The download and scaling modules take a finished picture. Neither composites.
  for (const name of ['download.js', 'scale.js']) {
    const source = await readFile(new URL(`../src/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /compositeLayers\(|^import[^;]*compositeLayers/m, name);
  }
});

test('the type comes from one Adobe Fonts kit, and the page loads nothing else from another origin', async () => {
  const html = await read('index.html');
  // The one request to another origin is the kit's stylesheet, before the page's own. The footer's two links
  // to GitHub are <a> elements a visitor follows, and the page loads nothing from them.
  const external = [...html.matchAll(/<(\w+)\b[^>]*\b(?:href|src)="(https?:[^"]+)"/g)].map(([, tag, url]) => [tag, url]);
  assert.deepEqual(external.filter(([tag]) => tag !== 'a').map(([, url]) => url), ['https://use.typekit.net/dll3tpt.css']);
  const { REPO_URL, FACTORY_LOG_URL } = await import('../src/brand.js');
  assert.deepEqual(external.filter(([tag]) => tag === 'a').map(([, url]) => url), [REPO_URL, FACTORY_LOG_URL]);
  assert.doesNotMatch(html, /<(?:link|script|img|iframe|source|video|audio)\b[^>]*github\.com/);
  assert.doesNotMatch(html, /\brel="(?:preload|prefetch|preconnect|dns-prefetch|prerender)"/);
  assert.ok(html.indexOf('use.typekit.net') < html.indexOf('href="builder.css"'), 'the kit comes first');
  // The stylesheet loads no font file of its own, and its only images are inline.
  const css = plain(await read('builder.css'));
  assert.doesNotMatch(css, /@font-face|@import/);
  for (const [, url] of css.matchAll(/url\(\s*["']?([^"')]+)/g)) assert.match(url, /^data:/);
  // Neue Haas Grotesk Text for the page, then the system face while the kit loads or when it can't. No free font in the stack.
  assert.match(css, /body \{[^}]*font-family: 'neue-haas-grotesk-text', system-ui, -apple-system, 'Segoe UI', sans-serif;/);
  // Owners Narrow is the face of the wordmark and the headings, through one custom property, in Bold.
  assert.match(css, /--font-head: 'owners-narrow', system-ui, -apple-system, 'Segoe UI', sans-serif;/);
  assert.equal(css.match(/owners-narrow/g).length, 1);
  const headed = rules(css).filter((rule) => /font-family:\s*var\(--font-head\)/.test(rule.body));
  assert.deepEqual(headed.map((rule) => rule.selectors.join(', ')).sort(), ['.trait-heading h2', '.wordmark', 'h1']);
  for (const rule of headed) assert.match(rule.body, /font-weight:\s*700;/, rule.selectors.join(', '));
  // The kit holds Neue Haas Grotesk Text in 400, 500 and 700, so the page uses those weights only.
  const weights = new Set([...css.matchAll(/font-weight:\s*(\d+)/g)].map((match) => match[1]));
  assert.deepEqual([...weights].sort(), ['400', '500', '700']);
});

test('the logo is the wordmark, with no image, and the name is written in src/brand.js only', async () => {
  const html = await read('index.html');
  assert.match(html, /<header class="topbar">\s*<p id="wordmark" class="wordmark"><\/p>\s*<\/header>/);
  assert.doesNotMatch(html, /<img/);
  const { NAME, pageTitle } = await import('../src/brand.js');
  assert.equal(typeof NAME, 'string');
  assert.ok(NAME.trim().length > 0, 'a name');
  assert.ok(pageTitle(NAME).includes(NAME), 'the title holds the name');
  // The page writes the name into the wordmark, the small preview's bar and the title from src/brand.js, and no
  // page file holds it. There are two exceptions in the head of index.html, because a fetch or a link preview doesn't
  // run the page's script: the share tags, which test/share.test.js checks against src/brand.js, and the <title>,
  // which the next test checks.
  const js = await read('builder.js');
  assert.match(
    js,
    /document\.querySelector\('#wordmark'\)\.textContent = NAME;\n\s*document\.querySelector\('#mini-bar-name'\)\.textContent = NAME;\n\s*document\.title = pageTitle\(NAME\);/,
  );
  // The name in the bar is set like the wordmark.
  assert.match(html, /<p id="mini-bar-name" class="wordmark mini-bar-name" aria-hidden="true"><\/p>/);
  assert.match(js, /async function start\(\) \{\n(?:\s*placeControls\(\);\n\s*widePage\.addEventListener\('change', placeControls\);\n)?\s*showName\(\);/);
  const withoutShareTags = (text) =>
    text.replace(/<meta (name|property)="(description|og:[a-z:]+|twitter:[a-z]+)" content="[^"]*" \/>/g, '').replace(/<title>[^<]*<\/title>/g, '');
  for (const file of ['index.html', 'builder.js', 'builder.css', 'thumbnail-worker.js', 'layers.js']) {
    assert.ok(!withoutShareTags(await read(file)).includes(NAME), file);
  }
  // The site build takes it from src/brand.js too, so a new name needs no other edit.
  const build = await readFile(new URL('../bin/build-site.js', import.meta.url), 'utf8');
  assert.ok(!build.includes(NAME), 'bin/build-site.js holds no name of its own');
  assert.match(build, /import \{ NAME, pageTitle \} from '\.\.\/src\/brand\.js';/);
});

test('the <title> in web/index.html is pageTitle(NAME) from src/brand.js', async () => {
  const html = await read('index.html');
  const { NAME, pageTitle } = await import('../src/brand.js');
  // A fetch of the page doesn't run its script, so the title it shows is the one in the file.
  const titles = [...html.matchAll(/<title>([^<]*)<\/title>/g)].map((match) => match[1]);
  assert.deepEqual(titles, [pageTitle(NAME)]);
  // The page escapes nothing in it, so the name has to be plain text.
  assert.doesNotMatch(pageTitle(NAME), /[<>&"]/);
});

test('the Character tab is the first tab, with one tile per style in the index, as a radio group', async () => {
  const html = await read('index.html');
  // The tab and its panel are in the page, before any trait tab, so a new style never removes them.
  const tablist = /<div id="tabs" class="tabs" role="tablist" aria-label="Character and traits">\s*<button ([^>]*)>Character<\/button>\s*<\/div>/.exec(html);
  assert.ok(tablist, 'the tablist starts with the Character tab and holds nothing else in the markup');
  assert.match(tablist[1], /id="character-tab"/);
  assert.match(tablist[1], /role="tab"/);
  assert.match(tablist[1], /aria-controls="character-panel"/);
  assert.match(html, /<div id="character-panel" class="trait" role="tabpanel" aria-labelledby="character-tab" hidden>/);
  assert.match(html, /<h2 id="character-heading">Character<\/h2>\s*<p id="character-pick" class="pick"><\/p>/);
  // The grid is the last thing in the panel. The coming-soon tiles say what the "More characters on the way." line used to.
  assert.match(html, /<div id="bases" class="tiles characters" role="radiogroup" aria-labelledby="character-heading"><\/div>\s*<\/div>/);
  assert.doesNotMatch(html, /on the way|bases-note/);
  // No row of styles sits above the panel.
  assert.doesNotMatch(html, /class="bases"|class="top"/);
  const js = await read('builder.js');
  assert.match(js, /const tiles = characterTiles\(index\.styles, index\.comingSoon\);\n\s*buildBaseRow\(tiles, indexUrl\);/);
  // The address is read with the coming-soon characters in the index, so their ids get the coming-soon notice.
  assert.match(js, /comingSoon: comingSoonEntries\(repoIndex\),\n\s*\};/);
  assert.match(js, /const \{ entry, notice \} = styleFromSearch\(index, location\.search\);/);
  assert.match(js, /input\.type = 'radio';\n\s*input\.name = BASE_NAME;\n\s*input\.value = tile\.id;/);
  assert.match(js, /const BASE_NAME = 'style:base';/);
  // A character tile is a trait tile with a caption: same classes, a canvas hidden from screen readers, and the
  // style's name under the picture, which is the radio button's accessible name.
  assert.match(js, /label\.className = 'tile base';/);
  assert.match(js, /thumb\.className = 'thumb base-thumb';[\s\S]{0,120}thumb\.setAttribute\('aria-hidden', 'true'\);/);
  assert.match(js, /label\.append\(input, thumb, makeCaption\(tile\.name, null\)\);/);
  // The caption cuts a long name short, so the tooltip carries the whole name.
  assert.match(js, /label\.title = tile\.name;/);
  assert.match(js, /nameEl\.className = 'base-name';\n\s*nameEl\.textContent = name;/);
  // Picking a tile opens its style, and opening a style checks its tile and names it in the panel heading.
  assert.match(js, /const entry = index\.styles\.find\(\(candidate\) => candidate\.id === target\.value\);\n\s*if \(entry\) switcher\.open\(entry\);/);
  // characterPick in src/builder-layout.js says which tile, and one function writes it to the page.
  assert.match(js, /clear\(entry\) \{\n\s*clearStyle\(\);\n\s*showCharacterPick\(characterPick\(entry, false\)\);/);
  assert.match(
    js,
    /function showCharacterPick\(\{ id, name \}\) \{\n\s*for \(const input of basesEl\.querySelectorAll\(`input\[name="\$\{BASE_NAME\}"\]`\)\) input\.checked = input\.value === id;\n\s*characterPickEl\.textContent = name;\n\}/,
  );
  assert.equal(js.match(/characterPickEl\.textContent\s*=/g).length, 1);
  // A new style replaces the trait tabs only: they carry data-trait, and the Character tab doesn't.
  assert.match(js, /if \(element\.hasAttribute\('data-trait'\)\) element\.remove\(\);/);
  assert.doesNotMatch(js, /tabsEl\.replaceChildren\(|panelsEl\.replaceChildren\(/);
  // Which tab opens comes from src/builder-layout.js.
  // It counts the styles, never the tiles, so eleven coming-soon tiles don't change which tab opens.
  // The page passes what it sees and opens the tab it gets back: it holds no tab position of its own.
  assert.match(js, /const tab = tabToOpen\(\{ styleCount, firstStyle: !shownBefore, tabCount: tabsEl\.children\.length \}\);\n\s*openTab\(tab, false\);/);
  assert.doesNotMatch(js, /characterTabOpens|\? 0 : 1/);
  // A style that fails to load leaves the Character tab open, so its tiles can be reached to pick another.
  assert.match(js, /fail\(entry, error\) \{\n\s*clearStyle\(\);\n[^\n]*\n\s*openTab\(tabAfterFailedStyle\(\), false\);/);
  // After a failed load no tile is checked, so a click or Space on the failed tile fires a change and opens it once more.
  assert.match(js, /openTab\(tabAfterFailedStyle\(\), false\);\n[^\n]*\n\s*showCharacterPick\(characterPick\(entry, true\)\);/);
  assert.match(js, /const switcher = createSwitcher\(index\.styles\.length, /);
  assert.doesNotMatch(js, /basesEl\.children\.length/);
  // A tile shows the picture the style opens with, after the first style is on screen, so the preview's layers
  // load first. A style whose entry names a tile shows that file, which bin/make-tiles.js draws with basePicture.
  assert.match(js, /await switcher\.open\(entry\);\n\s*await drawBaseTiles\(index\.styles\);/);
  const draw = /async function drawBaseTiles\(styles\) \{([\s\S]*?)\n\}/.exec(js)[1];
  assert.match(draw, /tileUrl = resolveTileUrl\(entry, entry\.indexUrl\);/);
  assert.match(draw, /if \(tileUrl\) showTilePicture\(entry\.id, tileUrl\);\n\s*else drawLater\.push\(entry\);/);
  // The file takes the canvas's place once it has decoded, with the same classes, hidden from screen readers.
  const show = /function showTilePicture\(id, url\) \{([\s\S]*?)\n\}/.exec(js)[1];
  assert.match(show, /picture\.className = 'thumb base-thumb';/);
  assert.match(show, /picture\.setAttribute\('aria-hidden', 'true'\);/);
  assert.match(show, /picture\.classList\.toggle\('pixel-art', tilePictureIsPixelArt\(picture\.naturalWidth\)\);\n\s*baseCanvas\(id\)\?\.replaceWith\(picture\);/);
  // Only a style without a tile picture, a local one, asks the thumbnail worker, which draws it with basePicture
  // from src/builder-layout.js. With no such style, the worker doesn't start for the tiles.
  assert.match(draw, /if \(drawLater\.length === 0\) return;/);
  assert.match(draw, /for \(const entry of drawLater\) \{/);
  assert.match(js, /worker\.postMessage\(\{ kind: 'base', id: entry\.id, manifest, manifestUrl: String\(url\) \}\);/);
  assert.match(js, /if \(event\.data\.type === 'base'\) paintBaseTile\(event\.data\);/);
  assert.doesNotMatch(js, /basePicture|baseLayers/, 'the main thread composites no tile picture');
  const worker = await read('thumbnail-worker.js');
  assert.match(worker, /return basePicture\(manifest, \(src\) => loaded\.get\(src\)\);/);
  // The style on screen reuses the layers its thumbnails loaded. The decision is reusesThumbnailLayers in src/builder-layout.js.
  assert.match(worker, /reusesThumbnailLayers\(style\?\.manifestUrl \?\? null, manifestUrl\)\s*\? style\.layers\s*: createLayerLoader\(manifest, manifestUrl, THUMBNAIL_LAYER_BYTES, readFile\)/);
  // A tile request has no ticket and a queue of its own, so it neither drops nor is dropped by a thumbnail request.
  assert.match(worker, /if \(request\.kind === 'base'\) \{\n\s*baseQueue\.push\(request\);\n\s*if \(!basesRunning\) runBases\(\);\n\s*return;\n\s*\}\n\s*latest = Math\.max\(latest, request\.ticket\);/);
  // Trait thumbnails go first: the thumbnail loop never draws a character picture, and a character picture
  // composites only while no thumbnail request is running or waiting.
  const run = /async function run\(\) \{([\s\S]*?)\n\}/.exec(worker)[1];
  assert.doesNotMatch(run, /drawBase|base/);
  // The decision is mayDrawBase in src/builder-layout.js (test/builder-layout.test.js); the worker calls it before compositing.
  // It looks every BASE_POLL_MS and tells mayDrawBase how long it has waited, so the wait has an end and no tight loop.
  assert.match(worker, /const waitingSince = performance\.now\(\);\n\s*while \(!mayDrawBase\(\{ running, waiting: queue\.length, waitedMs: performance\.now\(\) - waitingSince \}\)\) await pause\(BASE_POLL_MS\);\n\s*return basePicture\(/);
  assert.match(worker, /function pause\(milliseconds\) \{\n\s*return new Promise\(\(resolve\) => setTimeout\(resolve, milliseconds\)\);/);
  // The character tiles take the trait tiles' look. Their own rules are the caption, the sharp-pixel rule and the coming-soon tile.
  const css = await read('builder.css');
  assert.ok(declarations(css, '.base-thumb.pixel-art').length > 0);
  assert.doesNotMatch(plain(css), /label\.base\b|\.base-list|\.bases-row/);
});

test('a coming-soon tile shows its picture, its name and a small tag, and can\'t be picked', async () => {
  const js = await read('builder.js');
  const make = /function makeComingSoonTile\(tile, indexUrl\) \{([\s\S]*?)\n\}/.exec(js)[1];
  // The trait tile's classes, so it is the same tile, and one more for what differs.
  assert.match(make, /item\.className = 'tile base coming-soon';/);
  // It holds no radio button and no other form control: it is never the group's pick, and neither
  // readSelection, Randomize, Reset nor Download, which read the form's inputs and the manifest, reach it.
  assert.doesNotMatch(make, /createElement\('(input|button|select|label)'\)|BASE_NAME|\.checked|\.name =/);
  // To a screen reader it is a radio of the group that is disabled and not checked.
  assert.match(make, /item\.setAttribute\('role', 'radio'\);/);
  assert.match(make, /item\.setAttribute\('aria-checked', 'false'\);/);
  assert.match(make, /item\.setAttribute\('aria-disabled', 'true'\);/);
  // Tab passes it and the arrow keys reach it, so a keyboard user gets to the tag.
  assert.match(make, /item\.tabIndex = -1;/);
  // Its picture is one image of this site, found through resolvePictureUrl, and loaded when the tile is on screen.
  assert.match(make, /picture\.src = String\(resolvePictureUrl\(tile, indexUrl\)\);/);
  assert.match(make, /picture\.alt = '';/);
  assert.match(make, /picture\.loading = 'lazy';/);
  // The name and the tag are the caption, and the tag's text is COMING_SOON_TAG from src/builder-layout.js.
  assert.match(make, /item\.append\(picture, makeCaption\(tile\.name, COMING_SOON_TAG\)\);/);
  assert.doesNotMatch(js, /['"`]Coming soon/i, 'the page holds no copy of the tag');
  // Nothing asks the thumbnail worker for a coming-soon picture or loads a manifest for one: both walk the styles.
  assert.match(js, /await drawBaseTiles\(index\.styles\);/);
  assert.equal(js.match(/comingSoonEntries\(/g).length, 1);
  assert.doesNotMatch(make, /manifest|worker|canvas/i);

  // A click does nothing: only an input of the group opens a style.
  assert.match(js, /if \(!\(target instanceof HTMLInputElement\) \|\| target\.name !== BASE_NAME\) return;/);
  // The arrow keys come from characterKeyMove, and only a tile with a radio button becomes the pick.
  const keys = /basesEl\.addEventListener\('keydown', \(event\) => \{([\s\S]*?)\n    \}\);/.exec(js)[1];
  assert.match(keys, /const move = characterKeyMove\(/);
  assert.match(keys, /event\.key,\n\s*event\.altKey \|\| event\.ctrlKey \|\| event\.metaKey,\n\s*\);/);
  assert.match(keys, /if \(move === null\) return;\n\s*event\.preventDefault\(\);/);
  assert.match(keys, /\(input \?\? element\)\.focus\(\);/);
  assert.match(keys, /if \(move\.pick && input && !input\.checked\) \{\n\s*input\.checked = true;\n\s*input\.dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\);/);
});

test('the tag is small and quiet, the picture stays clear, and a focused coming-soon tile has an outline', async () => {
  const css = plain(await read('builder.css'));
  const caption = Object.fromEntries(declarations(css, '.base-caption'));
  const tag = Object.fromEntries(declarations(css, '.base-tag'));
  // One size from the page's scale for the caption, and the tag sets none of its own.
  assert.equal(caption['font-size'], 'var(--t-small)');
  assert.equal(tag['font-size'], undefined);
  assert.equal(tag.color, 'var(--muted)');
  assert.equal(tag.background, 'var(--paper)');
  assert.equal(tag['white-space'], 'nowrap');
  // Sentence case as written: nothing in the stylesheet turns text into capitals.
  assert.doesNotMatch(css, /text-transform|font-variant(-caps)?:\s*(all-)?small-caps/);
  // The tag sits in the caption under the picture, never across it.
  assert.equal(tag.position, undefined);
  assert.equal(caption.position, undefined);
  // No grey-out: no rule for a coming-soon tile dims or filters it.
  for (const rule of rules(css).filter((item) => item.selectors.some((selector) => selector.includes('coming-soon')))) {
    assert.doesNotMatch(rule.body, /opacity|filter|grayscale|mix-blend-mode/, rule.selectors.join(', '));
  }
  // It is no button to press: the default pointer, and no lift on hover.
  assert.equal(Object.fromEntries(declarations(css, '.tile.coming-soon')).cursor, 'default');
  assert.equal(declarations(css, '.tile.coming-soon:hover').length, 0);
  assert.match(Object.fromEntries(declarations(css, '.tile.coming-soon:focus-visible')).outline ?? '', /solid/);
  // The cut-out picture sits on the yellow the alien's tile opens on.
  assert.equal(Object.fromEntries(declarations(css, '.tile.coming-soon .thumb')).background, 'var(--character-ground)');
  assert.match(css, /--character-ground: #f6d44a;/);
  // On a phone the Character tab keeps the wide rule, so a tile is wide enough for its tag on one line.
  assert.match(
    css,
    /@media \(max-width: 560px\)[\s\S]*?\.tiles\.characters\s*\{\s*grid-template-columns: repeat\(auto-fill, minmax\(min\(var\(--thumbnail\), 100%\), 1fr\)\);/,
  );
});

test('each group gets tiles and no dropdown', async () => {
  const js = await read('builder.js');
  const html = await read('index.html');
  // The page has no dropdown. Styles are tiles in the Character tab.
  assert.doesNotMatch(html, /<select/);
  assert.equal(js.match(/createElement\('select'\)/g), null, 'the page makes no dropdown');
  // One tile per entry of traitTiles, each a radio button named after its group. The first one starts picked.
  assert.match(js, /traitTiles\(group\)\.forEach\(\(tile, index\) => grid\.append\(makeTile\(group, tile, index === 0, tileClass, pixelArt\)\)\);/);
  assert.match(js, /input\.type = 'radio';\n\s*input\.name = group\.id;\n\s*input\.value = tile\.value;/);
});

test('each grid is a radio group named by its heading, and each tile is named by its option label', async () => {
  const js = await read('builder.js');
  const css = await read('builder.css');
  assert.match(js, /grid\.setAttribute\('role', 'radiogroup'\);\n\s*grid\.setAttribute\('aria-labelledby', labelId\);/);
  // The panel's heading and the swatch column's hidden heading both have the id the grid points at.
  assert.equal(js.match(/title\.id = `trait-\$\{group\.id\}`;/g).length, 2);
  assert.match(js, /makeGrid\(group, 'swatch-list', 'tile swatch', title\.id, pixelArt\)/);
  assert.match(js, /makeGrid\(group, 'tiles', 'tile', title\.id, pixelArt\)/);
  // The radio button sits in the tile's label with the option's label as its text. The canvas is hidden from screen readers.
  assert.match(js, /name\.textContent = tile\.label;/);
  assert.match(js, /label\.append\(input, thumb, name\);/);
  assert.match(js, /thumb\.setAttribute\('aria-hidden', 'true'\);/);
  // The radio button is hidden by opacity, not display or visibility, so Tab and the arrow keys still reach it.
  const input = Object.fromEntries(declarations(css, 'label.tile input'));
  assert.equal(input.opacity, '0');
  assert.equal(input.display, undefined);
  assert.equal(input.visibility, undefined);
  const name = Object.fromEntries(declarations(css, '.tile-name'));
  assert.equal(name.display, undefined, 'the hidden label stays in the accessibility tree');
  assert.equal(name.visibility, undefined);
});

test('the background group is a column of swatches on the left of the preview', async () => {
  const html = await read('index.html');
  const row = /<div class="stage-row">([\s\S]*?)<div id="actions" class="actions">/.exec(html)[1];
  assert.ok(row.indexOf('id="swatches"') < row.indexOf('class="stage-card"'), 'the column comes first, on the left');
  const js = await read('builder.js');
  assert.match(js, /buildSwatches\(swatchGroup\(manifest\), locks, pixelArt\);/);
  // The column is as tall as the preview: it takes no height of its own and scrolls when a style has more colours.
  const css = await read('builder.css');
  const column = Object.fromEntries(declarations(css, '.swatches'));
  assert.equal(column.contain, 'size');
  assert.equal(column['flex-direction'], 'column');
  // When the swatches don't fit, only the list scrolls, with a scrollbar, and the Lock stays in view at the foot.
  assert.equal(column.overflow, 'hidden');
  const list = Object.fromEntries(declarations(css, '.swatch-list'));
  assert.equal(list['overflow-y'], 'auto');
  assert.equal(list['min-height'], '0');
  assert.match(list.flex, /^0 1 /, 'the list shrinks, the Lock does not');
  assert.notEqual(list['scrollbar-width'], 'none', 'the scrollbar shows');
  assert.equal(Object.fromEntries(declarations(css, 'label.lock.compact')).flex, 'none');
  const grid = Object.fromEntries(declarations(css, '.stage-row'));
  assert.deepEqual(tracks(grid['grid-template-columns']), ['calc(var(--swatch) + 12px)', 'minmax(0, 1fr)']);
  // The picked swatch has two rings, so it doesn't show by colour alone.
  assert.match(Object.fromEntries(declarations(css, 'label.swatch:has(input:checked)'))['box-shadow'], /var\(--ink\)/);
});

test('ten swatches and the Lock fit beside the preview at 390 px, with room for each ring', async () => {
  const css = plain(await read('builder.css'));
  const phone = /@media \(max-width: 560px\) \{\s*:root \{([^}]*)\}/.exec(css)[1];
  const value = (name) => Number.parseFloat(new RegExp(`--${name}:\\s*([\\d.]+)px`).exec(phone)[1]);
  const [swatch, gap, ring] = [value('swatch'), value('swatch-gap'), value('ring')];
  const reach = Number.parseFloat(/--swatch-reach:\s*([\d.]+)px/.exec(css)[1]);
  const rowGap = Number.parseFloat(/@media \(max-width: 560px\)[\s\S]*?\.stage-row \{\s*gap: ([\d.]+)px;/.exec(css)[1]);
  // The page is 16 px from each edge and the column is the swatch plus 12 px.
  const card = 390 - 2 * 16 - (swatch + 12) - rowGap;
  // Ten swatches and the Lock with a gap between each, the reach at both ends of the list and 2 px under the Lock.
  const column = 11 * swatch + 10 * gap + 2 * reach + 2;
  assert.ok(column <= card, `${column} px of swatches beside a ${card} px preview`);
  // The picked ring (paper, then 2 px of ink) and the focus ring (3 px of yellow, then 2 px of ink) stay inside the reach.
  assert.ok(ring + 2 <= reach, 'the picked ring fits');
  const focus = Object.fromEntries(declarations(css, 'label.swatch:has(input:focus-visible)'));
  const outline = Number.parseFloat(focus.outline);
  const offset = Number.parseFloat(focus['outline-offset']);
  assert.equal(focus['box-shadow'], '0 0 0 3px var(--accent)');
  assert.ok(offset >= 3, 'the outline sits outside the yellow halo');
  assert.ok(outline + offset <= reach, 'the focus ring fits');
  // The list keeps the reach at its ends and the column keeps 6 px a side.
  assert.equal(Object.fromEntries(declarations(css, '.swatch-list')).padding, 'var(--swatch-reach) 0');
  assert.ok(reach <= 6, 'the column has 6 px a side');
});

test('the other groups are tabs in one panel, and the arrow keys move along them', async () => {
  const js = await read('builder.js');
  const html = await read('index.html');
  assert.match(html, /<div id="tabs" class="tabs" role="tablist" aria-label="Character and traits">/);
  assert.match(js, /buildTabs\(tabGroups\(manifest\), locks, pixelArt\);/);
  assert.match(js, /tab\.setAttribute\('role', 'tab'\);\n\s*tab\.setAttribute\('aria-controls', `panel-\$\{group\.id\}`\);\n\s*tab\.setAttribute\('aria-selected', 'false'\);/);
  assert.match(js, /panel\.setAttribute\('role', 'tabpanel'\);\n\s*panel\.setAttribute\('aria-labelledby', tab\.id\);\n\s*panel\.hidden = true;/);
  // One tab is in the Tab order, the open one, and openTab opens one tab and closes the others.
  assert.match(js, /const open = at === index;\n\s*tab\.setAttribute\('aria-selected', String\(open\)\);\n\s*tab\.tabIndex = open \? 0 : -1;/);
  // A key held with Alt, Control or Meta stays the browser's: tabAfterKey gets told and gives null.
  assert.match(js, /const modified = event\.altKey \|\| event\.ctrlKey \|\| event\.metaKey;\n\s*const next = tabAfterKey\(tabs\.indexOf\(document\.activeElement\), event\.key, tabs\.length, modified\);\n\s*if \(next === null\) return;\n\s*event\.preventDefault\(\);/);
  // The panel names the group's pick.
  assert.match(js, /pick\.textContent = choiceLabel\(group, selection\[group\.id\] \?\? null\);/);
});

test('a click on a tile redraws the preview with a settle, and a lock, the Circle switch, a size or a character tile do not', async () => {
  const js = await read('builder.js');
  const change = /controlsEl\.addEventListener\('change', \(event\) => \{([\s\S]*?)\n    \}\);/.exec(js)[1];
  assert.match(change, /if \(target === circleEl\)/);
  assert.match(change, /else if \(target\.name === SIZE_NAME \|\| target\.name === BASE_NAME\) return;/);
  assert.match(change, /else if \(target\.type === 'checkbox'\) updateButtons\(\);/);
  assert.match(change, /else \{\n\s*if \(isSwatchInput\(target\)\) setBackgroundColour\(null\);\n\s*current\?\.render\(\{ settle: true \}\);\n\s*\}/);
  // The colour input redraws too, with its colour on.
  assert.match(change, /else if \(target === colourInputEl\) \{\n\s*setBackgroundColour\(target\.value\);\n\s*current\?\.render\(\{ settle: true \}\);/);
  // The render reads the picked tiles and writes the preview.
  assert.match(js, /const selection = readSelection\(manifest\);\n\s*const colour = backgroundColour;\n\s*showPicks\(manifest, selection\);/);
  assert.match(js, /selection\[group\.id\] = pageChoice\(group, picked\?\.value\);/);
  assert.match(js, /if \(settle\) replay\(stageCardEl, 'settle'\);/);
  // The form never submits.
  assert.match(js, /controlsEl\.addEventListener\('submit', \(event\) => event\.preventDefault\(\)\);/);
});

test('the preview and the download draw every picked layer, and only the thumbnails leave out the groups drawn over', async () => {
  const js = await read('builder.js');
  // Each layer pictureLayers gives: its file, or the background colour in the background's place (test/background-colour.test.js).
  assert.match(
    js,
    /const rasters = await Promise\.all\(\n\s*layers\.map\(\(layer\) => \('colour' in layer \? colourLayer\(width, height, layer\.colour\) : layerCache\.get\(layer\.option\.src\)\)\),\n\s*\);/,
  );
  assert.match(
    js,
    /const picture = compositeLayers\(width, height, rasters\);\n\s*putPicture\(previewEl, picture\);\n(?:\s*\/\/.*\n)?\s*putPicture\(miniCanvasEl, picture\);\n\s*miniHasPicture = true;\n\s*updateMiniPreview\(\);\n\s*setFinished\(picture, selection, colour\);/,
  );
  assert.match(js, /if \(!plan\.scaled\) return previewEl;\n\s*const picture = pictureToSave\(finished, plan\);/);
  // The page never filters layers by over. That is drawThumbnail's job, in the worker.
  assert.doesNotMatch(js, /thumbnailLayers|coversInThumbnails|\.over\b/);
});

test('a group with one choice gets no tiles, no Lock and no thumbnails on the page', async () => {
  const js = await read('builder.js');
  // The column and the tabs come from swatchGroup and tabGroups, which leave such a group out (test/builder-layout.test.js).
  assert.match(js, /buildSwatches\(swatchGroup\(manifest\), locks, pixelArt\);\n\s*buildTabs\(tabGroups\(manifest\), locks, pixelArt\);/);
  assert.match(js, /for \(const group of manifest\.groups\.filter\(hasLock\)\) \{\n\s*locks\[group\.id\] = lockInput\(group\)\.checked;/);
  // The thumbnails go by thumbnailGroups, which takes only the swatch group and the tab groups (test/builder-layout.test.js).
  assert.match(js, /for \(const group of thumbnailGroups\(manifest, opened\)\) \{\n\s*const key = thumbnailKey/);
});

test('at 900 px and wider the preview column stays in view, and below that the page scrolls as one', async () => {
  const css = plain(await read('builder.css'));
  const html = await read('index.html');
  const column = /<section class="stage-column" aria-label="Preview"[^>]*>([\s\S]*?)<\/section>/.exec(html);
  assert.ok(column, 'the preview section has the class');
  for (const id of ['swatches', 'preview', 'circle', 'randomize', 'download', 'reset', 'size']) {
    assert.match(column[1], new RegExp(`id="${id}"`), id);
  }
  const wide = /@media \(min-width: 900px\)\s*\{\s*\.stage-column\s*\{([^}]*)\}\s*\}/.exec(css);
  assert.ok(wide, 'the sticky rule sits in a min-width: 900px query');
  assert.match(wide[1], /position: sticky;/);
  // A column taller than the window scrolls on its own, so Download is always in reach.
  assert.match(wide[1], /max-height: calc\(100vh - 16px\);/);
  assert.match(wide[1], /overflow-y: auto;/);
  // The padding, taken back by the margin, is as wide as the stars reach past the card (.sparkles inset -16px).
  assert.match(wide[1], /padding: 16px;\s*margin: -16px;/);
  assert.match(css, /\.sparkles \{[^}]*inset: -16px;/);
  for (const [, offset] of css.matchAll(/\.sparkles span:nth-child\(\d\) \{[^}]*?(?:left|right|top|bottom): (-?\d+)px/g)) {
    assert.ok(Number(offset) >= 0, 'no star reaches past the sparkles box');
  }
  assert.equal(css.match(/position:\s*sticky/g).length, 1);
  assert.equal(Object.fromEntries(declarations(css, '.layout'))['align-items'], 'start');
  // Under 900 px one column.
  assert.match(css, /@media \(max-width: 899px\)\s*\{\s*\.layout\s*\{\s*grid-template-columns: minmax\(0, 1fr\);/);
});

test('the thumbnails are drawn in a worker after each render, and the page paints a whole group at once', async () => {
  const js = await read('builder.js');
  assert.match(js, /new Worker\(new URL\('thumbnail-worker\.js', import\.meta\.url\), \{ type: 'module' \}\)/);
  assert.match(js, /requestThumbnails\(selection\);/);
  assert.match(js, /if \(!redraws\.needsRedraw\(group\.id, key\)\) continue;/);
  // An answer for an older request is dropped.
  assert.match(js, /if \(answer\.ticket !== thumbnailTicket \|\| !isOnScreen\(\)\) return;/);
  // A new style moves the ticket on before it takes answers, so an answer the last style asked for is dropped
  // while the new preview loads, before the new style has asked for any thumbnail of its own.
  const renderer = /function createRenderer\(manifest, baseUrl, isOnScreen\) \{([\s\S]*?)\n\}/.exec(js)[1];
  const bump = renderer.search(/^ {2}thumbnailTicket \+= 1;$/m);
  assert.ok(bump !== -1, 'createRenderer moves the ticket on itself, outside requestThumbnails');
  assert.ok(bump < renderer.indexOf('receiveThumbnails = (answer) =>'), 'before the new receiver is installed');
  assert.ok(bump < renderer.indexOf('async function render('), 'before the first render can ask for thumbnails');
  // The style switch makes the renderer before its first render.
  assert.match(js, /const \{ render, openGroup \} = createRenderer\(manifest, url, isOnScreen\);[\s\S]{0,400}await render\(\);/);
  // The group's key is cleared before the first tile is painted and set after the last one.
  const paint = /redraws\.start\(answer\.groupId\);([\s\S]*?)redraws\.finish\(answer\.groupId, answer\.key\);/.exec(js);
  assert.ok(paint, 'start, then the tiles, then finish');
  assert.match(paint[1], /for \(const tile of answer\.tiles\)/);
  assert.match(paint[1], /putPicture\(canvasEl, tile\);/);
  assert.doesNotMatch(paint[1], /await/, 'the tiles of a group are painted in one go');

  const worker = await read('thumbnail-worker.js');
  assert.match(worker, /drawThumbnail\(\{ manifest, selection, group, choice: tile\.choice, pixelsOf, boundsOf \}\)/);
  assert.match(worker, /if \(request\.ticket < latest\) return null;/);
  assert.match(worker, /self\.postMessage\(\{ type: 'tiles', ticket, groupId, key, tiles \}/);
  assert.match(worker, /createLayerLoader\(manifest, manifestUrl, THUMBNAIL_LAYER_BYTES, readFile\)/);
});

test('a trait tab\'s thumbnails are asked for the first time it opens, and after the preview\'s layers', async () => {
  const js = await read('builder.js');
  // Opening a tab tells the style on screen which group it shows. groupOfTab is in src/builder-layout.js.
  const open = /function openTab\(index, focus\) \{([\s\S]*?)\n\}/.exec(js)[1];
  assert.match(open, /if \(current\) current\.openGroup\(groupOfTab\(current\.manifest, index\)\);/);
  // The first time, the group joins the opened ones and its thumbnails are asked for the picture on screen.
  const group = /function openGroup\(group\) \{([\s\S]*?)\n {2}\}/.exec(js)[1];
  assert.match(group, /if \(!group \|\| opened\.has\(group\.id\)\) return;\n\s*opened\.add\(group\.id\);\n\s*if \(drawn === null \|\| !isOnScreen\(\)\) return;/);
  assert.match(group, /requestThumbnails\(drawn\);/);
  // A style that opens on a trait tab counts that tab as opened before its first render.
  assert.match(js, /current = \{ manifest, render, openGroup \};\n[^\n]*\n\s*openGroup\(groupOfTab\(manifest, tab\)\);\n\s*await render\(\);/);
  // The render waits for the preview's own layers, then asks for the thumbnails.
  const render = /async function render\(\{ settle = false \} = \{\}\) \{([\s\S]*?)\n {2}\}/.exec(js)[1];
  const layers = render.indexOf('await Promise.all(\n        layers.map(');
  assert.ok(layers !== -1 && layers < render.indexOf('requestThumbnails(selection);'));
  // A tab opened while a render loads waits for that render, which asks for its thumbnails.
  assert.match(render, /setFinished\(null\);\n[^\n]*\n\s*drawn = null;/);
  assert.match(render, /setFinished\(picture, selection, colour\);\n\s*drawn = selection;/);
});

test('the page keeps the layers of the picture on screen up to its limit, and fetches each layer file once', async () => {
  const js = await read('builder.js');
  assert.match(js, /createLayerLoader\(manifest, baseUrl, PAGE_LAYER_BYTES, readLayerFile\)/);
  assert.doesNotMatch(js, /new Map\(\);\n\s*let latest/, 'no cache without a limit');
  // One file cache for the whole page, made once, outside any style's renderer.
  assert.match(js, /^const layerFiles = createFileCache\(fetchLayerFile\);\nconst readLayerFile = \(url\) => layerFiles\.get\(url\);$/m);
  assert.equal(js.match(/createFileCache\(/g).length, 1);
  // The worker asks the page for a file, and the page answers from that cache.
  assert.match(js, /if \(event\.data\.type === 'file'\) sendLayerFile\(thumbnailWorker, event\.data\.url\);/);
  assert.match(js, /readLayerFile\(url\)\.then\(\n\s*\(file\) => worker\.postMessage\(\{ kind: 'file', url, file \}\),\n\s*\(error\) => worker\.postMessage\(\{ kind: 'file', url, message: reason\(error\) \}\),/);
  const worker = await read('thumbnail-worker.js');
  assert.match(worker, /asked\.set\(url, \{ resolve, reject \}\);\n\s*self\.postMessage\(\{ type: 'file', url \}\);/);
  assert.match(worker, /if \(request\.kind === 'file'\) \{\n\s*receiveFile\(request\);\n\s*return;\n\s*\}/);
  // Only layers.js fetches a layer file, and only the page's file cache calls it.
  const loader = await read('layers.js');
  assert.equal(loader.match(/fetch\(/g).length, 1);
  assert.match(loader, /const file = await readFile\(String\(url\)\);/);
});

test('Lock sits in the heading row of its group, Randomize keeps the locked groups and Reset puts back the defaults', async () => {
  const js = await read('builder.js');
  assert.match(js, /heading\.className = 'trait-heading';/);
  assert.match(js, /heading\.append\(title, pick, makeLock\(group, locks\[group\.id\], false\)\);/);
  assert.match(js, /swatchesEl\.append\(title, grid, makeColourInput\(\), makeLock\(group, locks\[group\.id\], true\)\);/);
  // Randomize keeps the locked groups, then checks the tile of each choice, sets the background colour, sparkles and redraws.
  assert.match(
    js,
    /writeSelection\(manifest, randomizeUnlocked\(manifest, readSelection\(manifest\), locks\)\);\n(?:\s*\/\/.*\n)?\s*setBackgroundColour\(colourAfterRandomize\(manifest, backgroundColour, locks\)\);\n\s*replay\(sparklesEl, 'go'\);\n\s*current\.render\(\{ settle: true \}\);/,
  );
  assert.match(js, /for \(const input of tileInputs\(group\)\) input\.checked = input\.value === value;/);
  // Reset takes its picks and its locks from src/builder-layout.js.
  assert.match(js, /const \{ selection, locks \} = resetState\(manifest\);\n\s*writeSelection\(manifest, selection\);\n\s*writeLocks\(manifest, locks\);/);
  assert.match(js, /resetEl\.disabled = !canReset\(manifest, readSelection\(manifest\), locks, backgroundColour\);/);
  assert.match(js, /randomizeEl\.disabled = !canRandomize\(manifest, locks\);/);
});

test('the picked tile shows a check mark and a ring, not only another colour', async () => {
  const css = await read('builder.css');
  const picked = Object.fromEntries(declarations(css, 'label.tile:not(.swatch):has(input:checked)'));
  assert.ok(picked['box-shadow'], 'a ring inside the frame');
  const mark = Object.fromEntries(declarations(css, 'label.tile:not(.swatch):has(input:checked)::after'));
  assert.equal(mark.content, "'✓'");
  assert.equal(mark.position, 'absolute');
  // The mark sits inside the tile, so it never sticks out of the panel.
  assert.ok(Number.parseFloat(mark.top) >= 0 && Number.parseFloat(mark.right) >= 0);
  const focus = Object.fromEntries(declarations(css, 'label.tile:not(.swatch):has(input:focus-visible)'));
  assert.match(focus.outline ?? '', /solid/, 'a focused tile has an outline');
});

test('the tiles fill the panel at each width and four go to a row at 390 px', async () => {
  const css = plain(await read('builder.css'));
  // The first .tiles rule is the one for each width. The phone query comes later and sets four columns.
  const first = (property) => declarations(css, '.tiles').find(([name]) => name === property)?.[1];
  assert.equal(first('display'), 'grid');
  assert.equal(first('grid-template-columns'), 'repeat(auto-fill, minmax(min(var(--thumbnail), 100%), 1fr))');
  assert.match(css, /@media \(max-width: 560px\)[\s\S]*?\.tiles\s*\{\s*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
  // Nothing in a trait panel sets a width that could push past the column.
  for (const selector of ['.trait', '.trait-heading', '.tiles', 'label.tile:not(.swatch)']) {
    const rule = Object.fromEntries(declarations(css, selector));
    assert.equal(rule.width, undefined, selector);
    assert.equal(rule['min-width'] ?? '0', '0', selector);
  }
});

test('the settle, the sparkle and the pop stop with reduced motion on', async () => {
  const css = plain(await read('builder.css'));
  const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(css.trim());
  assert.ok(reduced, 'the reduced-motion query is the last rule');
  assert.match(reduced[1], /\*,\s*\*::before,\s*\*::after\s*\{\s*animation: none !important;\s*transition: none !important;/);
  for (const name of ['settle', 'sparkle', 'pop']) assert.match(css, new RegExp(`@keyframes ${name}\\b`));
  // A star is see-through until it plays, so with no animation it never shows.
  assert.equal(Object.fromEntries(declarations(css, '.sparkles span')).opacity, '0');
  const js = await read('builder.js');
  assert.match(js, /function replay\(element, className\) \{\n\s*element\.classList\.remove\(className\);\n\s*void element\.offsetWidth;\n\s*element\.classList\.add\(className\);/);
});

test('the buttons sit in two rows on a wide page, and a button wraps before two buttons overlap', async () => {
  const css = plain(await read('builder.css'));
  // Under 900 px Randomize and Download image are one flex row that wraps, and Copy link and Reset another.
  assert.match(css, /\.actions,\s*\.more-actions \{\s*display: flex;\s*flex-wrap: wrap;\s*gap: 12px;\s*\}/);
  // From 900 px, two columns in source order: Randomize and Download image, then Copy link and Reset.
  // The tracks can shrink, so a button's text wraps inside it before the row runs off the column.
  const wide = /@media \(min-width: 900px\)\s*\{\s*\.actions\s*\{([^}]*)\}\s*\.more-actions\s*\{([^}]*)\}\s*\}/.exec(css);
  assert.ok(wide, 'the grid sits in a min-width: 900px query');
  assert.match(wide[1], /display: grid;\s*grid-template-columns: repeat\(2, minmax\(0, max-content\)\);\s*justify-items: start;/);
  // Copy link and Reset are the grid's second row and share its two columns, as when they were its items.
  assert.match(wide[2], /grid-column: 1 \/ -1;\s*display: grid;\s*grid-template-columns: subgrid;\s*justify-items: start;/);
  const html = await read('index.html');
  const actionsHtml = /<div id="actions" class="actions">([\s\S]*?)<fieldset id="size"/.exec(html)[1];
  assert.deepEqual([...actionsHtml.matchAll(/<button type="button" id="([^"]+)"/g)].map((match) => match[1]), ['randomize', 'download', 'copy-link', 'reset']);
  const share = /<div id="share-actions" class="more-actions">([\s\S]*?)<\/div>/.exec(actionsHtml)[1];
  assert.deepEqual([...share.matchAll(/<button type="button" id="([^"]+)"/g)].map((match) => match[1]), ['copy-link', 'reset']);
  // On a phone the rule for Randomize and Download image is the only one for a button of its own.
  const phone = /@media \(max-width: 560px\)\s*\{([\s\S]*?)\n\}/.exec(css)[1];
  assert.match(phone, /#randomize,\s*#download\s*\{\s*flex: 1 1 auto;/);
  assert.doesNotMatch(phone, /#copy-link|#reset/);
  // A button is never wider than its row.
  assert.equal(Object.fromEntries(declarations(css, '.button'))['max-width'], '100%');
});

test('Copy link keeps one width whichever text it shows, so pressing it moves nothing', async () => {
  const html = await read('index.html');
  const label = /<span class="copy-link-label">([\s\S]*?)<\/span><\/span>/.exec(html);
  assert.ok(label, 'the text sits in a label with both texts beside it');
  // Both texts take room, hidden from screen readers. The shown one is the live region.
  const sizers = [...`${label[1]}</span>`.matchAll(/<span class="copy-link-sizer" aria-hidden="true">([^<]*)<\/span>/g)].map((match) => match[1]);
  assert.deepEqual(sizers, [COPY_LINK_TEXT, LINK_COPIED_TEXT]);
  const css = plain(await read('builder.css'));
  assert.equal(Object.fromEntries(declarations(css, '.copy-link-label')).display, 'inline-grid');
  assert.equal(Object.fromEntries(declarations(css, '.copy-link-label > span'))['grid-area'], '1 / 1');
  assert.equal(Object.fromEntries(declarations(css, '.copy-link-sizer')).visibility, 'hidden');
});

test('the two rows of buttons leave the preview and the swatches at their sizes', async () => {
  const css = plain(await read('builder.css'));
  // The Size picker still fits under the two rows: measured, its bottom edge is at 741 of 768 at 1366 x 768 and 873 of 900 at 1440 x 900.
  assert.match(css, /@media \(min-width: 900px\)\s*\{\s*\.stage-card\s*\{\s*max-width: max\(360px, calc\(100vh - 400px\)\);\s*\}\s*\}/);
  assert.match(css, /@media \(min-width: 900px\) and \(max-height: 820px\)\s*\{\s*:root\s*\{\s*--swatch: 26px;\s*--swatch-gap: 5px;\s*\}\s*\}/);
  assert.equal(css.match(/@media \(min-width: 900px\) and \(max-height:/g).length, 1);
});

test('Reset hands the focus to Randomize when it turns itself off, and the decision is focusAfterReset', async () => {
  const js = await read('builder.js');
  const reset = /resetEl\.addEventListener\('click', \(\) => \{([\s\S]*?)\n    \}\);/.exec(js)[1];
  // Whether Reset has the focus is read before the render turns it off, and the buttons after.
  assert.match(reset, /const resetHadFocus = document\.activeElement === resetEl;[\s\S]*current\.render\(\{ settle: true \}\);\n\s*const target = focusAfterReset\(\{ resetHadFocus, resetDisabled: resetEl\.disabled, randomizeDisabled: randomizeEl\.disabled \}\);\n\s*if \(target === 'randomize'\) randomizeEl\.focus\(\);/);
  // render turns Reset off in its first step, before it waits for a layer.
  assert.match(js, /const selection = readSelection\(manifest\);\n\s*const colour = backgroundColour;\n\s*showPicks\(manifest, selection\);\n\s*updateButtons\(\);\n\s*showPicksInAddress\(manifest, selection\);\n[^\n]*\n\s*const layers = pictureLayers\(manifest, selection, colour\);\n\s*const \{ width, height \} = manifest\.canvas;\n\s*const rasters = await/);
});

/** The page's footer element, its markup and where it starts and ends in the page. */
function footer(html) {
  const match = /<footer class="foot">\s*([\s\S]*?)\s*<\/footer>/.exec(html);
  assert.ok(match, 'the page has a footer with the class foot');
  return { inner: match[1], start: match.index, end: match.index + match[0].length };
}

test('the foot of the page holds one paragraph with the words and the two links from src/brand.js', async () => {
  const { FACTORY_LOG_URL, FOOTER, REPO_URL, footerParagraph } = await import('../src/brand.js');
  const html = await read('index.html');
  assert.equal(html.match(/<footer\b/g).length, 1, 'one footer');
  const { inner } = footer(html);
  // Word for word what src/brand.js writes, and nothing else in the footer.
  assert.equal(inner, footerParagraph(), "paste footerParagraph() from src/brand.js into the footer of web/index.html");
  assert.equal(inner.match(/<p>/g).length, 1, 'one paragraph');

  // The words, with the curly apostrophe in "I’m".
  const words = FOOTER.map((part) => (typeof part === 'string' ? part : part.text)).join('');
  assert.equal(
    words,
    'I’m building this during the Qodo Software Factory Hackathon. Coding agents write the code and Qodo reviews each pull request before I merge it. You can read the code and the factory log on GitHub.',
  );
  assert.equal(inner.replace(/<[^>]+>/g, ''), words);
  assert.ok(!words.includes("'"), 'no straight apostrophe');

  // "the code" goes to the repository and "the factory log" to the log, both on GitHub.
  assert.equal(REPO_URL, 'https://github.com/CamDuncalfe/agent-pfp');
  assert.equal(FACTORY_LOG_URL, 'https://github.com/CamDuncalfe/agent-pfp/blob/main/docs/factory-log.md');
  const links = [...inner.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(([, href, text]) => [text, href]);
  assert.deepEqual(links, [
    ['the code', REPO_URL],
    ['the factory log', FACTORY_LOG_URL],
  ]);
  // Plain links in the page's own tab: no target, no script and no other attribute.
  assert.equal(inner.match(/<a\b/g).length, 2);
  assert.doesNotMatch(inner, /\b(?:target|rel|onclick|style|class|id)=/);
});

test('the test of the footer fails when web/index.html differs from src/brand.js', async () => {
  const { footerParagraph } = await import('../src/brand.js');
  const html = await read('index.html');
  const { inner } = footer(html);
  const changed = [
    inner.replace('the factory log', 'the log'),
    inner.replace('I’m', "I'm"),
    inner.replace('https://github.com/CamDuncalfe/agent-pfp"', 'https://github.com/CamDuncalfe/agent-pfp/"'),
    inner.replace('/blob/main/docs/factory-log.md', '/blob/main/docs/factory.md'),
  ];
  for (const text of changed) {
    assert.notEqual(text, inner, 'the change is made');
    assert.notEqual(text, footerParagraph());
  }
});

test('the footer is the last thing on the page, after the whole builder and outside main', async () => {
  const html = await read('index.html');
  const { start, end } = footer(html);
  // After main, so the preview's sticky column, which lives in the form in main, stops before it.
  assert.ok(start > html.indexOf('</main>'), 'after main');
  assert.ok(html.indexOf('</form>') < html.indexOf('</main>'));
  // After it come only the small preview's bar, fixed at the top of the screen, and the script.
  const after = html.slice(end).replace(/<!--[\s\S]*?-->/g, '');
  const tags = [...after.matchAll(/<([a-z]+)\b/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(tags)].filter((tag) => !['p', 'button', 'canvas'].includes(tag)), ['div', 'script']);
  assert.match(after, /^\s*<div id="mini-bar" class="mini-bar" inert>/);
  const css = plain(await read('builder.css'));
  assert.match(css, /\.mini-bar \{[^}]*position: fixed;/);
});

test('the footer is a small muted line on the page\'s left edge, 40 px under the builder and 40 px above the end', async () => {
  const css = plain(await read('builder.css'));
  const foot = Object.fromEntries(declarations(css, '.foot'));
  const p = Object.fromEntries(declarations(css, '.foot p'));
  const a = Object.fromEntries(declarations(css, '.foot a'));

  // As wide as main and centred like it, with the page's side padding, so its left edge is main's.
  const main = /\nmain \{([^}]*)\}/.exec(css)[1];
  assert.match(main, /max-width: 1280px;/);
  assert.match(main, /margin: 0 auto;/);
  assert.equal(foot['max-width'], '1280px');
  assert.equal(foot.margin, '0 auto');
  assert.equal(foot.padding, '0 var(--page-pad) 40px');
  // 40 px between the builder and the line: main's padding at its foot, on a wide page and on a phone. 40 px under it.
  assert.match(main, /padding: 8px var\(--page-pad\) 40px;/);
  const phone = /@media \(max-width: 560px\)\s*\{([\s\S]*?)\n\}/.exec(css)[1];
  assert.match(phone, /main \{\s*padding: 4px var\(--page-pad\) 40px;/);
  assert.doesNotMatch(phone, /\.foot/, 'the same on a phone, with the phone\'s --page-pad');
  // Not sticky or fixed: it stays at the foot and doesn't scroll with the preview's column.
  assert.equal(foot.position, undefined);
  assert.equal(p.position, undefined);

  // The body face at --t-small in the muted colour, on the left, not centred.
  assert.equal(p['font-family'], undefined, 'the face comes from body');
  assert.equal(p['font-size'], 'var(--t-small)');
  assert.equal(p.color, 'var(--muted)');
  assert.equal(p['text-align'], 'left');
  assert.equal(p.margin, undefined, 'no auto margin to centre it');
  // 68 characters at most to a line, and a balanced wrap, so no word sits alone on the last line.
  assert.equal(p['max-width'], '68ch');
  assert.equal(p['text-wrap'], 'balance');

  // The links in ink, underlined, in a weight the font kit holds.
  assert.equal(a.color, 'var(--ink)');
  assert.equal(a['text-decoration'], 'underline');
  assert.equal(a['font-weight'], '500');
  // The page's focus ring: no rule takes the outline from a link.
  assert.match(css, /(?:^|\n|\})\s*:focus-visible \{\s*outline: 3px solid var\(--ink\);\s*outline-offset: 3px;\s*\}/);
  for (const rule of rules(css)) {
    if (rule.selectors.some((selector) => /\.foot|(?:^|\s)a\b/.test(selector))) assert.doesNotMatch(rule.body, /outline/, rule.selectors.join(', '));
  }
});

test('on a page under 900 px a footer link that gets the keyboard focus under the bar scrolls clear of it', async () => {
  const { scrollClearOfBar, BELOW_BAR } = await import('../src/mini-preview.js');
  const js = await read('builder.js');
  // The page listens for the focus on the whole document, so the footer's links are covered like each other control.
  assert.match(js, /document\.addEventListener\('focusin', keepFocusClearOfBar\);/);
  // It leaves out only the preview's section and the bar, and the footer is in neither.
  assert.match(js, /if \(!\(target instanceof Element\) \|\| target === stageColumnEl \|\| miniBarEl\.contains\(target\)\) return;/);
  const html = await read('index.html');
  const { start } = footer(html);
  assert.ok(start < html.indexOf('id="mini-bar"') && start > html.indexOf('</section>\n      </form>'));
  // A link under the 124 px bar moves down to 12 px under it.
  assert.equal(scrollClearOfBar({ top: 60 }, { shown: true, bottom: 124 }), 60 - 124 - BELOW_BAR);
});
