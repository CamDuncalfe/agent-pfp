import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  BELOW_BAR,
  MINI_PREVIEW_NAME,
  SHOWN_BELOW,
  WIDE_PAGE,
  focusAfterMiniPreview,
  miniPreviewShown,
  scrollBackBehavior,
  scrollClearOfBar,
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
  // The focus moves before the bar around the button turns inert, and on each look: a scroll, a resize, a style switch.
  assert.match(
    js,
    /const hadFocus = document\.activeElement === miniPreviewEl;\n\s*if \(focusAfterMiniPreview\(\{ shown, hadFocus \}\) === 'preview'\) stageColumnEl\.focus\(\{ preventScroll: true \}\);\n\s*miniBarEl\.classList\.toggle\('shown', shown\);\n\s*miniBarEl\.inert = !shown;/,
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
  // The bar and the small preview in it come and go together, on that one rule.
  assert.match(js, /miniBarEl\.classList\.toggle\('shown', shown\);/);
  assert.equal(js.match(/miniBarEl\.classList\.toggle\('shown'/g).length, 1, 'one place shows the bar');
  assert.doesNotMatch(js, /miniPreviewEl\.classList\.toggle\('shown'/);
  assert.doesNotMatch(js, /miniPreviewEl\.inert/);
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
  // The bar holds the name, hidden from screen readers, then the button, holding a canvas a screen reader skips.
  const bar = /<div id="mini-bar" class="mini-bar" inert>\s*<p id="mini-bar-name" class="wordmark mini-bar-name" aria-hidden="true"><\/p>\s*<button type="button" id="mini-preview" class="mini-preview">\s*<canvas id="mini-canvas"[^>]*aria-hidden="true"><\/canvas>\s*<\/button>\s*<\/div>/.exec(html);
  // Inert until the page shows it, so the keyboard, a tap and a screen reader don't reach it before the script runs.
  assert.ok(bar, 'an inert bar holding a hidden name and the button');
  // The button is the one control in the bar.
  assert.equal(bar[0].match(/<(button|a|input|select|textarea)\b/g).length, 1);
  assert.doesNotMatch(bar[0], /tabindex/);
  // Outside the form, so it is not one of its controls.
  assert.ok(html.indexOf('id="mini-bar"') > html.indexOf('</form>'));
  assert.match(html, /<section class="stage-column" aria-label="Preview" tabindex="-1">/);

  const js = await read('web/builder.js');
  assert.match(js, /miniPreviewEl\.setAttribute\('aria-label', MINI_PREVIEW_NAME\);/);
  assert.match(js, /miniPreviewEl\.addEventListener\('click', scrollBackToPreview\);/);
  assert.match(js, /stageColumnEl\.scrollIntoView\(\{ behavior: scrollBackBehavior\(reducedMotion\.matches\), block: 'start' \}\);/);
  assert.match(js, /const reducedMotion = matchMedia\('\(prefers-reduced-motion: reduce\)'\);/);
  // The small preview goes away after the tap, so the focus moves to the preview's section.
  assert.match(js, /if \(hadFocus\) stageColumnEl\.focus\(\{ preventScroll: true \}\);/);
});

/** The value of a custom property in the first top-level :root rule. */
const rootValue = (css, name) => rule(css, ':root')[name];

test('the bar is fixed across the top of the screen, 124 px tall, in paper with a 2 px ink line along its bottom', async () => {
  const css = await read('web/builder.css');
  const bar = rule(css, '.mini-bar');
  // Fixed, so the page scrolls under it and nothing else on the page moves when it comes or goes.
  assert.equal(bar.position, 'fixed');
  assert.equal(bar.top, '0');
  assert.equal(bar.left, '0');
  assert.equal(bar.right, '0');
  assert.equal(bar.width, undefined, 'as wide as the screen from left and right, so it never makes the page scroll sideways');
  assert.equal(bar.height, 'var(--mini-bar)');
  assert.equal(rootValue(css, '--mini-bar'), '124px');
  assert.equal(bar['border-bottom'], 'var(--stroke)');
  assert.match(css, /--stroke: 2px solid var\(--ink\);/);
  // An opaque paper ground, above the page, so nothing shows through it and a tap on it stays in it.
  assert.equal(bar.background, 'var(--paper)');
  assert.ok(Number(bar['z-index']) > 0);
  assert.equal(bar.opacity, undefined);
  assert.doesNotMatch(plain(css), /\.mini-bar[^{]*\{[^}]*pointer-events/);
  // Never on a page 900 px wide or more.
  assert.match(plain(css), /@media \(min-width: 900px\)\s*\{\s*\.mini-bar\s*\{\s*display: none;\s*\}\s*\}/);
});

test('the bar holds the name at the page left padding and the small preview at its right padding, 12 px from the top', async () => {
  const css = await read('web/builder.css');
  const bar = rule(css, '.mini-bar');
  assert.equal(bar.display, 'flex');
  assert.equal(bar['justify-content'], 'space-between');
  assert.equal(bar['align-items'], 'flex-start');
  assert.equal(bar.padding, '12px var(--page-pad) 0');
  // The bar takes its side padding from the rule the page uses: 32 px, and 16 px on a phone.
  assert.equal(rootValue(css, '--page-pad'), '32px');
  assert.equal(rule(css, 'main').padding, '8px var(--page-pad) 40px');
  assert.equal(rule(css, '.topbar').padding, '20px var(--page-pad)');
  const phone = /@media \(max-width: 560px\)\s*\{([\s\S]*?)\n\}/.exec(plain(css))[1];
  assert.match(phone, /:root \{[^}]*--page-pad: 16px;/);
  assert.match(phone, /main \{\s*padding: 4px var\(--page-pad\) 40px;/);
  assert.match(phone, /\.topbar \{\s*padding: 14px var\(--page-pad\);/);
  assert.doesNotMatch(plain(css), /padding: [^;]*\b32px/, 'no side padding of 32 px outside --page-pad');
  // 12 px above the small preview, then 96 px, its 4 px shadow and 12 px: 124 px.
  assert.equal(rootValue(css, '--mini'), '96px');
  assert.equal(12 + 96 + 4 + 12, 124);
  // The name is set by the wordmark's rule, centred in the bar's height.
  assert.equal(rule(css, '.mini-bar-name')['align-self'], 'center');
  assert.equal(rule(css, '.mini-bar-name')['white-space'], 'nowrap');
  // Taller than the wordmark's line, so the clip for the ellipsis leaves the tail of the "g".
  assert.equal(rule(css, '.mini-bar-name')['line-height'], '1.25');
  assert.equal(rule(css, '.mini-bar-name').overflow, 'hidden');
  assert.equal(rule(css, '.mini-bar-name')['font-family'], undefined, 'the face comes from .wordmark');

  const js = await read('web/builder.js');
  assert.match(js, /document\.querySelector\('#mini-bar-name'\)\.textContent = NAME;/);
  assert.match(js, /import \{ NAME, pageTitle \} from '\.\.\/src\/brand\.js';/);
});

test('the small preview is a 96 px card with its outline, tile radius and hard shadow, and no paper ring', async () => {
  const css = await read('web/builder.css');
  const mini = rule(css, '.mini-preview');
  // Laid out by the bar, which comes and goes with it.
  assert.equal(mini.position, undefined);
  assert.equal(mini.visibility, undefined);
  assert.equal(mini.transform, undefined);
  assert.equal(mini.width, 'var(--mini)');
  assert.equal(mini.height, 'var(--mini)');
  assert.equal(mini.flex, 'none');
  assert.equal(mini.border, 'var(--stroke)');
  assert.equal(mini['border-radius'], 'var(--r-tile)');
  // The hard shadow and nothing else: the bar is the paper.
  assert.equal(mini['box-shadow'], 'var(--lift)');
  assert.match(css, /--lift: 0 4px 0 var\(--ink\);/);
  assert.equal(rule(css, '.mini-preview.round')['border-radius'], '50%');
  // Round, its 2 px ink outline goes round the circle, the big preview's edge, on the paper.
  assert.equal(rule(css, '.mini-preview.round').border, undefined, 'it keeps the outline of .mini-preview');
  assert.match(css, /--stroke: 2px solid var\(--ink\);/);
  assert.equal(rule(css, '.mini-preview.round').background, 'var(--paper)');
  assert.equal(mini.overflow, 'hidden', 'the picture is cut inside the outline, so the outline is never covered');
  assert.equal(rule(css, '.mini-preview.round #mini-canvas')['object-fit'], 'cover');
  assert.equal(rule(css, '#mini-canvas')['object-fit'], 'contain');
  assert.equal(rule(css, '#mini-canvas.pixel-art')['image-rendering'], 'pixelated');
});

test('on a screen under 480 px tall the small preview is 56 px and the bar 84 px', async () => {
  const css = plain(await read('web/builder.css'));
  const short = /@media \(max-height: 479px\)\s*\{\s*:root\s*\{([^}]*)\}\s*\}/.exec(css);
  assert.ok(short, 'a rule for a short screen');
  assert.match(short[1], /--mini: 56px;/);
  assert.match(short[1], /--mini-bar: 84px;/);
  // Still 12 px above it, and 12 px below its shadow.
  assert.equal(12 + 56 + 4 + 12, 84);
});

test('while gone the bar waits above the screen out of reach, and it slides down from there', async () => {
  const css = await read('web/builder.css');
  const gone = rule(css, '.mini-bar');
  // Hidden takes it and all in it out of the Tab order, a tap and the accessibility tree.
  assert.equal(gone.visibility, 'hidden');
  // Moved up by its own height, never sideways, so the page doesn't scroll sideways at 320 px.
  assert.equal(gone.transform, 'translateY(-100%)');
  // It stays visible while it slides out, and hides at the end.
  assert.equal(gone.transition, 'transform 0.3s var(--ease-out), visibility 0s linear 0.3s');
  const shown = rule(css, '.mini-bar.shown');
  assert.equal(shown.visibility, 'visible');
  assert.equal(shown.transform, 'none');
  // The reduced-motion rule stays last and turns every transition off, so it appears and goes in place.
  const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(plain(css).trim());
  assert.match(reduced[1], /transition: none !important;/);
});

test('when the keyboard focus moves under the bar, the page scrolls the control into view below it', async () => {
  const bar = { shown: true, bottom: 124 };
  // Wholly under the bar, and half under it: up until its top is BELOW_BAR px under the bar.
  assert.equal(scrollClearOfBar({ top: 20 }, bar), 20 - 124 - BELOW_BAR);
  assert.equal(scrollClearOfBar({ top: 100 }, bar), 100 - 124 - BELOW_BAR);
  // Above the top of the screen.
  assert.equal(scrollClearOfBar({ top: -300 }, bar), -300 - 124 - BELOW_BAR);
  // At the bar's edge and in the gap below it, the focus ring would be under the bar, so it moves down too.
  assert.equal(scrollClearOfBar({ top: 124 }, bar), -BELOW_BAR);
  assert.equal(scrollClearOfBar({ top: 130 }, bar), 130 - 124 - BELOW_BAR);
  assert.equal(scrollClearOfBar({ top: 135 }, bar), -1);
  // With its ring clear of the bar, it stays.
  assert.equal(scrollClearOfBar({ top: 124 + BELOW_BAR }, bar), 0);
  assert.equal(scrollClearOfBar({ top: 500 }, bar), 0);
  // The short bar.
  assert.equal(scrollClearOfBar({ top: 40 }, { shown: true, bottom: 84 }), 40 - 84 - BELOW_BAR);
  // While the bar is gone, nothing scrolls.
  assert.equal(scrollClearOfBar({ top: 20 }, { shown: false, bottom: 124 }), 0);
  assert.equal(BELOW_BAR, 12);

  const js = await read('web/builder.js');
  assert.match(js, /document\.addEventListener\('focusin', keepFocusClearOfBar\);/);
  // The keyboard focus only, outside the bar, read a frame later from the bar's own height.
  assert.match(js, /miniBarEl\.contains\(target\)\) return;/);
  // The preview's section is skipped, so the smooth scroll back to it isn't cut short by an instant one.
  assert.match(js, /if \(!\(target instanceof Element\) \|\| target === stageColumnEl \|\| miniBarEl\.contains\(target\)\) return;/);
  assert.match(js, /!target\.matches\(':focus-visible'\)\) return;/);
  assert.match(js, /const bar = \{ shown: miniBarEl\.classList\.contains\('shown'\), bottom: miniBarEl\.offsetHeight \};/);
  assert.match(js, /const by = scrollClearOfBar\(target\.getBoundingClientRect\(\), bar\);\n\s*if \(by\) window\.scrollBy\(\{ top: by, behavior: 'instant' \}\);/);
});
