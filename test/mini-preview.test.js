import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  MINI_PREVIEW_NAME,
  SHOWN_BELOW,
  WIDE_PAGE,
  focusAfterMiniPreview,
  miniPreviewShown,
  scrollBackBehavior,
  shareOnScreen,
} from '../src/mini-preview.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const plain = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the first rule with exactly this selector at the top level, as an object. */
function rule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\#]/g, '\\$&');
  const found = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(plain(css));
  assert.ok(found, `a rule for ${selector}`);
  return Object.fromEntries(
    found[1]
      .split(';')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim().replace(/\s+/g, ' ')]),
  );
}

const phone = { width: 390, height: 844 };
/** The big picture at 390 px: 300 px a side, `top` px from the top of the screen. */
const picture = (top) => ({ top, left: 45, width: 300, height: 300 });

test('the share of the big picture on screen', () => {
  assert.equal(shareOnScreen(picture(100), phone), 1);
  assert.equal(shareOnScreen(picture(-150), phone), 0.5);
  assert.equal(shareOnScreen(picture(-225), phone), 0.25);
  assert.equal(shareOnScreen(picture(-300), phone), 0);
  assert.equal(shareOnScreen(picture(-2000), phone), 0, 'far above the screen');
  // Below the screen counts too, as on a page opened scrolled down and then zoomed.
  assert.equal(shareOnScreen(picture(844 - 75), phone), 0.25);
  // A picture cut on the side counts the part across too.
  assert.equal(shareOnScreen({ top: 0, left: -150, width: 300, height: 300 }, phone), 0.5);
});

test('a picture not laid out yet counts as on screen, so the small preview waits', () => {
  assert.equal(shareOnScreen({ top: 0, left: 0, width: 0, height: 0 }, phone), 1);
  assert.equal(shareOnScreen({ top: -500, left: 0, width: 300, height: 0 }, phone), 1);
  const share = shareOnScreen({ top: 0, left: 0, width: 0, height: 0 }, phone);
  assert.equal(miniPreviewShown({ pageWidth: 390, share, hasPicture: true }), false);
});

test('under 900 px it shows once less than half of the big picture is on screen, and goes at half', () => {
  assert.equal(WIDE_PAGE, 900);
  assert.equal(SHOWN_BELOW, 0.5);
  const hasPicture = true;
  assert.equal(miniPreviewShown({ pageWidth: 390, share: 1, hasPicture }), false);
  assert.equal(miniPreviewShown({ pageWidth: 390, share: 0.5, hasPicture }), false, 'exactly half is back on screen');
  assert.equal(miniPreviewShown({ pageWidth: 390, share: 0.4999, hasPicture }), true);
  assert.equal(miniPreviewShown({ pageWidth: 390, share: 0, hasPicture }), true);
  assert.equal(miniPreviewShown({ pageWidth: 899, share: 0, hasPicture }), true);
  // Scrolling down and back up again.
  const shown = [100, -100, -151, -300, -149, 0].map((top) =>
    miniPreviewShown({ pageWidth: 390, share: shareOnScreen(picture(top), phone), hasPicture }),
  );
  assert.deepEqual(shown, [false, false, true, true, false, false]);
});

test('it never shows on a page 900 px wide or more', () => {
  for (const pageWidth of [900, 901, 1366, 2560]) {
    for (const share of [0, 0.25, 0.49, 0.5, 1]) {
      assert.equal(miniPreviewShown({ pageWidth, share, hasPicture: true }), false, `${pageWidth} ${share}`);
    }
  }
});

test('it never shows empty: not while a style loads, nor after one failed to load', () => {
  for (const share of [0, 0.25, 0.49]) assert.equal(miniPreviewShown({ pageWidth: 390, share, hasPicture: false }), false);
  const js = read('web/builder.js');
  return js.then((source) => {
    // Clearing the preview empties the small one and looks again, so it goes without a scroll.
    assert.match(
      source,
      /miniCanvasEl\.getContext\('2d'\)\.clearRect\(0, 0, miniCanvasEl\.width, miniCanvasEl\.height\);\n\s*miniHasPicture = false;\n\s*updateMiniPreview\(\);/,
    );
    // clearStyle clears the preview, on a switch and after a failed load.
    assert.match(source, /function clearStyle\(\) \{[^}]*clearPreview\(\);/);
    // A finished picture fills it and looks again, so it comes back without a scroll.
    assert.match(source, /putPicture\(miniCanvasEl, picture\);\n\s*miniHasPicture = true;\n\s*updateMiniPreview\(\);/);
    assert.match(source, /miniPreviewShown\(\{ pageWidth: window\.innerWidth, share, hasPicture: miniHasPicture \}\)/);
  });
});

test('when it goes while it has the focus, the focus goes to the preview section', async () => {
  assert.equal(focusAfterMiniPreview({ shown: false, hadFocus: true }), 'preview');
  assert.equal(focusAfterMiniPreview({ shown: false, hadFocus: false }), null);
  assert.equal(focusAfterMiniPreview({ shown: true, hadFocus: true }), null);
  assert.equal(focusAfterMiniPreview({ shown: true, hadFocus: false }), null);
  const js = await read('web/builder.js');
  // The focus moves before the button turns inert, and on each look: a scroll, a resize, a style switch.
  assert.match(
    js,
    /const hadFocus = document\.activeElement === miniPreviewEl;\n\s*if \(focusAfterMiniPreview\(\{ shown, hadFocus \}\) === 'preview'\) stageColumnEl\.focus\(\{ preventScroll: true \}\);\n\s*miniPreviewEl\.classList\.toggle\('shown', shown\);\n\s*miniPreviewEl\.inert = !shown;/,
  );
});

test('the preview section shows the page focus ring when the focus lands on it', async () => {
  const css = plain(await read('web/builder.css'));
  assert.doesNotMatch(css, /\.stage-column:focus\b/, 'no rule takes the ring off the section');
  assert.match(css, /:focus-visible \{\s*outline: 3px solid var\(--ink\);/);
});

test('tapping it scrolls smoothly, and in one jump with reduced motion on', () => {
  assert.equal(scrollBackBehavior(false), 'smooth');
  assert.equal(scrollBackBehavior(true), 'auto');
});

test('the page shows the small preview from src/mini-preview.js, with the picture the big preview shows', async () => {
  const js = await read('web/builder.js');
  assert.match(js, /import \{[^}]*\bminiPreviewShown,[^}]*\bshareOnScreen,?\s*\} from '\.\.\/src\/mini-preview\.js';/);
  // The share is read from the big picture's box and the screen, and the width is the one the media queries see.
  assert.match(js, /const share = shareOnScreen\(previewEl\.getBoundingClientRect\(\), screen\);/);
  assert.match(js, /const shown = miniPreviewShown\(\{ pageWidth: window\.innerWidth, share, hasPicture: miniHasPicture \}\);/);
  assert.match(js, /miniPreviewEl\.classList\.toggle\('shown', shown\);/);
  assert.match(js, /window\.addEventListener\('scroll', scheduleMiniPreview, \{ passive: true \}\);/);
  assert.match(js, /window\.addEventListener\('resize', scheduleMiniPreview\);/);
  // The finished picture goes into it after each render. Nothing is composited for it.
  assert.match(js, /putPicture\(previewEl, picture\);\n(?:\s*\/\/.*\n)?\s*putPicture\(miniCanvasEl, picture\);/);
  assert.equal(js.match(/compositeLayers\(/g).length, 1, 'one call to compositeLayers on the page');
  assert.match(js, /miniCanvasEl\.width = manifest\.canvas\.width;\n\s*miniCanvasEl\.height = manifest\.canvas\.height;/);
  assert.match(js, /miniCanvasEl\.getContext\('2d'\)\.clearRect/);
  // It is round with Circle on.
  assert.match(js, /miniPreviewEl\.classList\.toggle\('round', circleEl\.checked\);/);
});

test('it is a button with a name that scrolls back to the big preview', async () => {
  assert.equal(MINI_PREVIEW_NAME, 'Back to the preview');
  const html = await read('web/index.html');
  const button = /<button type="button" id="mini-preview" class="mini-preview" inert>\s*<canvas id="mini-canvas"[^>]*aria-hidden="true"><\/canvas>\s*<\/button>/.exec(html);
  // Inert until the page shows it, so the keyboard doesn't reach it before the script runs.
  assert.ok(button, 'an inert button holding a canvas a screen reader skips');
  // Outside the form, so it is not one of its controls.
  assert.ok(html.indexOf('id="mini-preview"') > html.indexOf('</form>'));
  assert.match(html, /<section class="stage-column" aria-label="Preview" tabindex="-1">/);

  const js = await read('web/builder.js');
  assert.match(js, /miniPreviewEl\.setAttribute\('aria-label', MINI_PREVIEW_NAME\);/);
  assert.match(js, /miniPreviewEl\.addEventListener\('click', scrollBackToPreview\);/);
  assert.match(js, /stageColumnEl\.scrollIntoView\(\{ behavior: scrollBackBehavior\(reducedMotion\.matches\), block: 'start' \}\);/);
  assert.match(js, /const reducedMotion = matchMedia\('\(prefers-reduced-motion: reduce\)'\);/);
  // The small preview goes away after the tap, so the focus moves to the preview's section.
  assert.match(js, /if \(hadFocus\) stageColumnEl\.focus\(\{ preventScroll: true \}\);/);
});

test('it is a 96 px card pinned 12 px from the top and the right, with a paper ring round it and its shadow', async () => {
  const css = await read('web/builder.css');
  const mini = rule(css, '.mini-preview');
  assert.equal(mini.position, 'fixed', 'fixed, so nothing else on the page moves');
  assert.equal(mini.top, '12px');
  assert.equal(mini.right, '12px');
  assert.equal(mini.width, '96px');
  assert.equal(mini.height, '96px');
  assert.equal(mini.border, 'var(--stroke)');
  assert.equal(mini['border-radius'], 'var(--r-tile)');
  // The hard shadow on top, then a 4 px paper ring around the card and one around the shadow under it.
  assert.equal(mini['box-shadow'], 'var(--lift), 0 0 0 4px var(--paper), 0 4px 0 4px var(--paper)');
  assert.match(css, /--stroke: 2px solid var\(--ink\);/);
  assert.match(css, /--lift: 0 4px 0 var\(--ink\);/);
  assert.equal(rule(css, '.mini-preview.round')['border-radius'], '50%');
  assert.equal(rule(css, '.mini-preview.round #mini-canvas')['object-fit'], 'cover');
  assert.equal(rule(css, '#mini-canvas')['object-fit'], 'contain');
  assert.equal(rule(css, '#mini-canvas.pixel-art')['image-rendering'], 'pixelated');
  assert.match(plain(css), /@media \(min-width: 900px\)\s*\{\s*\.mini-preview\s*\{\s*display: none;\s*\}\s*\}/);
});

test('while gone it waits above the screen out of reach, and it slides in from there', async () => {
  const css = await read('web/builder.css');
  const gone = rule(css, '.mini-preview');
  // Hidden takes it out of the Tab order and the accessibility tree.
  assert.equal(gone.visibility, 'hidden');
  // Moved up, never sideways, so the page doesn't scroll sideways at 390 px.
  assert.equal(gone.transform, 'translateY(calc(-100% - 24px))');
  // It stays visible while it slides out, and hides at the end.
  assert.equal(gone.transition, 'transform 0.3s var(--ease-out), visibility 0s linear 0.3s');
  const shown = rule(css, '.mini-preview.shown');
  assert.equal(shown.visibility, 'visible');
  assert.equal(shown.transform, 'none');
  // The reduced-motion rule stays last and turns every transition off, so it appears and goes in place.
  const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(plain(css).trim());
  assert.match(reduced[1], /transition: none !important;/);
});
