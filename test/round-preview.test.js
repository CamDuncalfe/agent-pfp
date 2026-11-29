import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { middleSquare } from '../src/round-preview.js';

const readWeb = (path) => readFile(new URL(`../web/${path}`, import.meta.url), 'utf8');

/** A stylesheet with its comments left out. */
const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of each rule with this selector, in the order of the stylesheet. */
function rulesFor(css, selector) {
  return [...withoutComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) => selectors.split(',').some((item) => item.trim() === selector))
    .map(([, , body]) =>
      Object.fromEntries(
        body
          .split(';')
          .filter((line) => line.includes(':'))
          .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]),
      ),
    );
}

/** The declarations of the one rule with this selector. */
function rule(css, selector) {
  const found = rulesFor(css, selector);
  assert.equal(found.length, 1, `one rule for ${selector}`);
  return found[0];
}

test('the middle square of a square canvas is the whole canvas', () => {
  assert.deepEqual(middleSquare({ width: 64, height: 64 }), { x: 0, y: 0, side: 64 });
  assert.deepEqual(middleSquare({ width: 1024, height: 1024 }), { x: 0, y: 0, side: 1024 });
});

test('a wide canvas loses the same width on each side, and a tall one the same height', () => {
  assert.deepEqual(middleSquare({ width: 96, height: 64 }), { x: 16, y: 0, side: 64 });
  assert.deepEqual(middleSquare({ width: 64, height: 100 }), { x: 0, y: 18, side: 64 });
  // An odd pixel left over stays on the right or at the bottom.
  assert.deepEqual(middleSquare({ width: 9, height: 4 }), { x: 2, y: 0, side: 4 });
  assert.deepEqual(middleSquare({ width: 4, height: 9 }), { x: 0, y: 2, side: 4 });
});

test('a canvas without a whole positive size is refused', () => {
  for (const canvas of [{ width: 0, height: 4 }, { width: 4, height: -1 }, { width: 4.5, height: 4 }, {}]) {
    assert.throws(() => middleSquare(canvas), RangeError);
  }
});

test('the page has one preview canvas and its small copy, and its Circle switch cuts that preview to a circle', async () => {
  const html = await readWeb('index.html');
  // The small preview (src/mini-preview.js) is the other canvas. It gets the same finished picture.
  assert.equal(html.match(/<canvas\b/g).length, 2, 'two canvases in the page markup: the preview and the small preview');
  assert.match(html, /<canvas id="preview"/);
  assert.match(html, /<canvas id="mini-canvas"/);
  assert.doesNotMatch(html, /round-preview/);
  // The switch is a checkbox in a label, so it has a name and keeps focus.
  assert.match(html, /<label class="circle-switch">\s*<input type="checkbox" id="circle" \/>\s*<span>Circle<\/span>/);

  // Round, the preview is clipped to the circle in its middle square: half the shorter side, centred.
  const css = await readWeb('builder.css');
  assert.equal(rule(css, '.stage-card.round #preview')['clip-path'], 'circle(closest-side at 50% 50%)');

  // The switch only toggles that class. It draws nothing and leaves the picture Download saves alone.
  const js = await readWeb('builder.js');
  assert.match(
    js,
    /if \(target === circleEl\) \{\n\s*stageCardEl\.classList\.toggle\('round', circleEl\.checked\);\n\s*miniPreviewEl\.classList\.toggle\('round', circleEl\.checked\);\n\s*\}/,
  );
  assert.doesNotMatch(js, /roundPreview/);
});

test('the circle CSS draws is the circle in middleSquare', () => {
  // closest-side at the centre of a w x h box is a circle of radius min(w, h) / 2 around (w / 2, h / 2).
  for (const canvas of [{ width: 64, height: 64 }, { width: 96, height: 64 }, { width: 64, height: 100 }]) {
    const { x, y, side } = middleSquare(canvas);
    assert.equal(side / 2, Math.min(canvas.width, canvas.height) / 2);
    assert.ok(Math.abs(x + side / 2 - canvas.width / 2) <= 0.5);
    assert.ok(Math.abs(y + side / 2 - canvas.height / 2) <= 0.5);
  }
});

test('with Circle on, the circle has a 2 px ink edge all the way round, on the same circle as the clip', async () => {
  const css = await readWeb('builder.css');
  // The stage holds the ring, so the ring has the canvas's box and settles with the picture.
  assert.equal(rule(css, '.stage').position, 'relative');
  assert.equal(rule(css, '.stage').overflow, 'hidden');
  const ring = rule(css, '.stage::after');
  assert.equal(ring.content, "''");
  assert.equal(ring.position, 'absolute');
  assert.equal(ring.inset, '0');
  assert.equal(ring['pointer-events'], 'none');
  // closest-side at the centre is the circle clip-path cuts, so the edge sits on the cut for a canvas of any shape.
  // Transparent inside the ring and outside it, so the picture and the paper show, and ink in a 2 px band.
  assert.equal(
    ring.background.replace(/\s+/g, ' '),
    'radial-gradient( circle closest-side at 50% 50%, transparent calc(100% - 2.5px), var(--ink) calc(100% - 2px), var(--ink) calc(100% - 0.5px), transparent 100% )',
  );
  assert.match(css, /--ink: #232e41;/);
  assert.match(css, /--stroke: 2px solid var\(--ink\);/, 'the width of the page outline');
  // Off when square, on when round.
  assert.equal(ring.opacity, '0');
  assert.equal(rule(css, '.stage-card.round .stage::after').opacity, '1');
});

test('the ring switches at the same moment as the clip, in both directions', async () => {
  const css = await readWeb('builder.css');
  // Square the clip is an inset(), round a circle(). Two shapes of a different kind don't
  // interpolate, so the browser changes the clip at once, whatever its transition says.
  assert.match(rule(css, '#preview')['clip-path'], /^inset\(/);
  assert.match(rule(css, '.stage-card.round #preview')['clip-path'], /^circle\(/);
  // So the ring has no fade of its own: a fade would leave it over the square picture
  // after Circle goes off, and faint on the round crop after Circle goes on.
  for (const selector of ['.stage::after', '.stage-card.round .stage::after']) {
    const ring = rule(css, selector);
    assert.equal(ring.transition, undefined, `${selector} has no transition`);
    assert.equal(ring['transition-duration'], undefined, `${selector} has no transition duration`);
  }
  assert.doesNotMatch(css, /\.stage::after[^{]*\{[^}]*transition/);
});

test('with Circle on, the room round the circle is the paper token the page background uses', async () => {
  const css = await readWeb('builder.css');
  assert.equal(rule(css, 'body').background, 'var(--paper)');
  assert.equal(rule(css, '.stage-card.round').background, 'var(--paper)');
  // The stage has no ground of its own, so the part the circle cuts away shows the card's paper.
  assert.equal(rule(css, '.stage').background, undefined);
  // Square, the card stays white with its dark edge and hard shadow, and round keeps both.
  const card = rulesFor(css, '.stage-card').find((found) => found.border);
  assert.equal(card.background, 'var(--card)');
  assert.equal(card.border, 'var(--stroke)');
  assert.equal(card['box-shadow'], '0 6px 0 var(--ink)');
  assert.equal(rule(css, '.stage-card.round').border, undefined);
  assert.equal(rule(css, '.stage-card.round')['box-shadow'], undefined);
});

test('the downloaded picture does not depend on Circle', async () => {
  const js = await readWeb('builder.js');
  // The switch is read in one place: the toggle of the two round classes.
  assert.equal(js.match(/circleEl/g).length, 4, 'the query and the three uses in the toggle');
  // Download saves the preview canvas's pixels at full size, or a canvas made from the finished picture.
  // The circle and its edge are CSS on that canvas and its box, and CSS leaves a canvas's pixels alone.
  const save = js.slice(js.indexOf('function canvasToSave('), js.indexOf('function download('));
  const download = js.slice(js.indexOf('function download('));
  const both = save + download.slice(0, download.indexOf('\n}\n'));
  assert.match(both, /canvasToSave\(plan\)\.toBlob\(/);
  assert.doesNotMatch(both, /circle|round|clip/i);
  // The page draws no circle or ring into a canvas.
  assert.doesNotMatch(js, /\.(arc|ellipse|clip)\(/);
  const plan = await readFile(new URL('../src/download.js', import.meta.url), 'utf8');
  assert.doesNotMatch(plan, /circle|clip/i);
});
