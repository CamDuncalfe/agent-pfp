import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { WIDE_PAGE } from '../src/mini-preview.js';
import { WIDE_QUERY, controlOrder, laterControlsPlace, placeLaterControls, refocusAfterMove } from '../src/page-order.js';

/**
 * Ticket #127: under 900 px Copy link, Reset and Size come after the trait
 * panel, in the markup as on screen. The page has no DOM here, so these
 * tests move a small tree of stand-in elements built from web/index.html,
 * and read the numbers out of web/builder.css.
 */

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const html = await read('web/index.html');
const css = (await read('web/builder.css')).replace(/\/\*[\s\S]*?\*\//g, '');
const js = await read('web/builder.js');

/** A stand-in for an element: the properties placeLaterControls and refocusAfterMove use. */
class Node {
  constructor(id, children = []) {
    this.id = id;
    this.parentNode = null;
    this.children = [];
    for (const child of children) this.insertBefore(child, null);
  }
  insertBefore(node, before) {
    if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1);
    const at = before === null ? this.children.length : this.children.indexOf(before);
    assert.ok(at >= 0, 'the node to go before is a child');
    this.children.splice(at, 0, node);
    node.parentNode = this;
    // A browser takes the focus off a control it moves this way.
    if (document.activeElement && node.contains(document.activeElement)) document.activeElement = document.body;
    return node;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get nextElementSibling() {
    const siblings = this.parentNode?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  contains(node) {
    return node === this || this.children.some((child) => child.contains(node));
  }
  /** The ids in document order, without the containers. */
  order() {
    return [...(this.id.startsWith('#') ? [] : [this.id]), ...this.children.flatMap((child) => child.order())];
  }
}

/** A stand-in that moves with moveBefore and keeps the focus. */
class MovingNode extends Node {
  moveBefore(node, before) {
    const focus = document.activeElement;
    this.insertBefore(node, before);
    document.activeElement = focus;
  }
}

const document = { body: new Node('#body'), activeElement: null };

/** The page's parts in the order web/index.html has them. */
function page(Kind = Node) {
  const el = (id, children) => new Kind(id, children);
  const nodes = {
    shareActions: el('#share-actions', [el('copy-link'), el('reset')]),
    size: el('size'),
    status: el('status'),
  };
  nodes.actions = el('#actions', [el('randomize'), el('download'), nodes.shareActions]);
  nodes.stageColumn = el('#stage-column', [el('preview'), nodes.actions, nodes.size, nodes.status]);
  nodes.afterPanel = el('#after-panel');
  nodes.form = el('#form', [nodes.stageColumn, el('panel'), nodes.afterPanel]);
  return nodes;
}

const at = (pattern) => {
  const index = html.search(pattern);
  assert.ok(index >= 0, `web/index.html has ${pattern}`);
  return index;
};

test('web/index.html holds the parts in the wide order the stand-in tree has', () => {
  const marks = [
    /<section class="stage-column" aria-label="Preview" tabindex="-1">/,
    /<div class="stage-row">/,
    /<div id="actions" class="actions">/,
    /id="randomize"/,
    /id="download"/,
    /<div id="share-actions" class="more-actions">/,
    /id="copy-link"/,
    /id="reset"/,
    /<fieldset id="size"/,
    /<p id="status"/,
    /<section class="panel" aria-label="Traits">/,
    /<div id="after-panel" class="after-panel"><\/div>/,
    /<\/form>/,
  ].map(at);
  assert.deepEqual(marks, [...marks].sort((a, b) => a - b));
  // Copy link and Reset are the one row inside the actions, and the box after the panel starts empty.
  const actions = /<div id="actions" class="actions">([\s\S]*?)<fieldset id="size"/.exec(html)[1];
  assert.equal(actions.match(/<div\b/g).length, 1);
  assert.deepEqual(page().form.order(), controlOrder(true));
});

test('criteria 1 and 4: the order from the top under 900 px and from 900 px', () => {
  assert.deepEqual(controlOrder(false), ['preview', 'randomize', 'download', 'status', 'panel', 'copy-link', 'reset', 'size']);
  assert.deepEqual(controlOrder(true), ['preview', 'randomize', 'download', 'copy-link', 'reset', 'size', 'status', 'panel']);
  assert.equal(WIDE_QUERY, '(min-width: 900px)');
  assert.equal(WIDE_PAGE, 900);
  assert.deepEqual(laterControlsPlace(true), {
    size: { parent: 'stageColumn', before: 'status' },
    shareActions: { parent: 'actions', before: null },
  });
  assert.deepEqual(laterControlsPlace(false), {
    size: { parent: 'afterPanel', before: null },
    shareActions: { parent: 'afterPanel', before: 'size' },
  });
  // Size is placed first, so the row can go in front of it.
  assert.deepEqual(Object.keys(laterControlsPlace(false)), ['size', 'shareActions']);
});

test('criterion 3: after each move the markup has the order of the screen, at both widths and back', () => {
  for (const Kind of [Node, MovingNode]) {
    const nodes = page(Kind);
    // The page opens wide: nothing moves.
    assert.deepEqual(placeLaterControls(true, nodes), []);
    assert.deepEqual(nodes.form.order(), controlOrder(true));
    for (const wide of [false, true, false, true]) {
      assert.deepEqual(placeLaterControls(wide, nodes), [nodes.size, nodes.shareActions], `${Kind.name} to ${wide}`);
      assert.deepEqual(nodes.form.order(), controlOrder(wide));
      // A resize on the same side of 900 px moves nothing.
      assert.deepEqual(placeLaterControls(wide, nodes), []);
    }
    // Back in the wide place, Copy link and Reset are the actions' last row and Size is in front of the status line.
    assert.equal(nodes.shareActions.parentNode, nodes.actions);
    assert.equal(nodes.size.nextElementSibling, nodes.status);
  }
  // A page that opens narrow moves once.
  const narrow = page();
  assert.equal(placeLaterControls(false, narrow).length, 2);
  assert.deepEqual(narrow.form.order(), controlOrder(false));
});

test('criterion 3: the focus stays on the control that had it when the width crosses 900 px', () => {
  for (const Kind of [Node, MovingNode]) {
    for (const id of ['copy-link', 'reset', 'size']) {
      for (const wide of [false, true]) {
        const nodes = page(Kind);
        if (wide) placeLaterControls(false, nodes);
        const control = nodes.form.children.flatMap(function all(node) {
          return [node, ...node.children.flatMap(all)];
        }).find((node) => node.id === id);
        document.activeElement = control;
        const had = document.activeElement;
        const moved = placeLaterControls(wide, nodes);
        const back = refocusAfterMove({ had, now: document.activeElement, moved });
        // insertBefore takes the focus off and the page gives it back; moveBefore keeps it.
        assert.equal(back, Kind === Node, `${Kind.name} ${id} to ${wide}`);
      }
    }
  }
  const nodes = page();
  const randomize = nodes.actions.children[0];
  // A control that didn't move keeps the focus, and so does no focus at all.
  assert.equal(refocusAfterMove({ had: randomize, now: randomize, moved: placeLaterControls(false, nodes) }), false);
  assert.equal(refocusAfterMove({ had: null, now: document.body, moved: [nodes.size] }), false);
  assert.equal(refocusAfterMove({ had: randomize, now: document.body, moved: [nodes.size] }), false);
  assert.equal(refocusAfterMove({ had: nodes.size, now: document.body, moved: [nodes.size] }), true);
});

test('criterion 3: the page moves the parts when it opens and when the width crosses 900 px, and gives the focus back', () => {
  assert.match(js, /import \{ WIDE_QUERY, placeLaterControls, refocusAfterMove \} from '\.\.\/src\/page-order\.js';/);
  assert.match(js, /const widePage = matchMedia\(WIDE_QUERY\);/);
  assert.match(
    js,
    /function placeControls\(\) \{\n\s*const had = document\.activeElement;\n\s*const moved = placeLaterControls\(widePage\.matches, laterControls\);\n\s*if \(refocusAfterMove\(\{ had, now: document\.activeElement, moved \}\)\) had\.focus\(\{ preventScroll: true \}\);\n\}/,
  );
  assert.match(js, /async function start\(\) \{\n\s*placeControls\(\);\n\s*widePage\.addEventListener\('change', placeControls\);/);
  for (const [name, selector] of [
    ['actions', "document.querySelector('#actions')"],
    ['stageColumn', 'stageColumnEl'],
    ['afterPanel', "document.querySelector('#after-panel')"],
    ['status', 'statusEl'],
    ['shareActions', "document.querySelector('#share-actions')"],
    ['size', 'sizeEl'],
  ]) {
    assert.ok(js.includes(`  ${name}: ${selector},\n`), name);
  }
  // The query is the one web/builder.css switches the layout at.
  assert.match(css, /@media \(max-width: 899px\)/);
  assert.match(css, /@media \(min-width: 900px\)/);
});

test('criterion 5: the preview and its section stay where they are, so the bar with the small preview works as before', () => {
  // Only the row with Copy link and Reset and the Size picker move. The preview's section, the one the small
  // preview's button sends the focus to, stays in the layout with the big preview in it.
  for (const wide of [false, true]) assert.deepEqual(Object.keys(laterControlsPlace(wide)).sort(), ['shareActions', 'size']);
  assert.match(html, /<section class="stage-column" aria-label="Preview" tabindex="-1">\s*<div class="stage-row">[\s\S]*?id="preview"/);
  assert.doesNotMatch(css, /display:\s*contents/);
  assert.doesNotMatch(css, /\border:/);
  // The scroll clear of the bar listens on the document, so it covers a control after the panel too.
  assert.match(js, /document\.addEventListener\('focusin', keepFocusClearOfBar\);/);
});

/** The rules of a media query block, by its query. */
function block(query) {
  const start = css.indexOf(`@media ${query} {`);
  assert.ok(start >= 0, `the stylesheet has @media ${query}`);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  throw new Error('unclosed block');
}

const phone = block('(max-width: 560px)');
const narrow = block('(max-width: 899px)');
const number = (pattern, text = css) => {
  const match = pattern.exec(text);
  assert.ok(match, `the stylesheet has ${pattern}`);
  return Number(match[1]);
};

test('criterion 2: under 561 px Randomize and Download image fill one row, and stack when they do not fit', () => {
  // Each starts at the width of its text on one line and grows into the room left; they wrap before they shrink.
  assert.match(phone, /#randomize,\s*#download \{\s*flex: 1 1 auto;\s*padding: 0 12px;\s*\}/);
  assert.match(css, /\.actions,\s*\.more-actions \{\s*display: flex;\s*flex-wrap: wrap;\s*gap: 12px;/);
  // The ticket measured the two buttons with 12 px of padding at 321 px of their own, and Download image at 191 px
  // or less. The page is 16 px from each edge on a phone.
  const gap = number(/\.actions,\s*\.more-actions \{[^}]*gap: (\d+)px;/);
  const pad = number(/--page-pad: (\d+)px;/, phone);
  const both = 321 + gap;
  const row = (width) => width - 2 * pad;
  assert.ok(both <= row(390), `${both} px fit in ${row(390)} at 390 px`);
  assert.ok(both <= row(430), 'and at 430 px');
  // At 360 and 320 px Download image goes to a line of its own, and each button fills its line.
  assert.ok(both > row(360), 'they stack at 360 px');
  assert.ok(both > row(320), 'they stack at 320 px');
  assert.ok(191 <= row(320), 'Download image fits a line of its own at 320 px');
  // From 561 to 899 px they keep their own widths (no flex rule outside the phone query) and start at the left.
  assert.equal(css.match(/#randomize,\s*#download \{/g).length, 1);
  assert.doesNotMatch(narrow, /margin-left/);
  assert.match(
    css,
    /@media \(min-width: 900px\) \{\s*\.stage-row:has\(\.swatches:not\(\[hidden\]\)\) ~ \.actions,[^{]*\{\s*margin-left: calc\(var\(--swatch\) \+ 28px\);\s*\}\s*\}/,
  );
  assert.equal(css.match(/margin-left: calc\(var\(--swatch\)/g).length, 1, 'the indent is only from 900 px');
});

test('criterion 6: at 390 x 664 the panel starts 580 px down or higher', () => {
  // The ticket measured the panel 754 px down before this change, with four rows between the top of the buttons
  // and the panel: two 48 px buttons, Copy link and Reset, Size (34 px) and the gaps between them.
  const button = number(/\.button \{[^}]*min-height: (\d+)px;/);
  const column = number(/\.stage-column \{\s*display: grid;\s*gap: (\d+)px;/);
  const sizeRow = number(/\.size-picker label \{[^}]*min-height: (\d+)px;/);
  const buttonsTop = 754 - (3 * button + 2 * 12 + column + sizeRow + 28);
  // Now one row of buttons, then the panel. The status line is empty when the page opens, so it takes no room.
  const layoutGap = number(/\.layout \{\s*grid-template-columns: minmax\(0, 1fr\);\s*gap: (\d+)px;/, narrow);
  const panelTop = buttonsTop + button + layoutGap;
  assert.ok(panelTop <= 580, `the panel starts at ${panelTop} px`);
  assert.ok(buttonsTop + button <= 664, 'both buttons are on the first screen');
  // One swipe of 330 px: the bar is 124 px tall, so the buttons are in view under it.
  assert.ok(buttonsTop >= 330 + 124, 'the buttons are under the bar after a 330 px swipe');
  assert.match(css, /\.status:empty \{\s*display: none;/);
});

test('the spacing under 900 px: status 12 px under the buttons, Copy link and Reset 28 px under the panel, Size 16 px under them', () => {
  assert.match(narrow, /\.layout \{\s*grid-template-columns: minmax\(0, 1fr\);\s*gap: 24px;\s*\}/);
  assert.match(narrow, /\.status \{\s*margin-top: -8px;\s*\}/);
  const column = number(/\.stage-column \{\s*display: grid;\s*gap: (\d+)px;/);
  assert.equal(column - 8, 12);
  assert.match(css, /\.after-panel \{\s*display: grid;\s*gap: 16px;\s*min-width: 0;\s*margin-top: 4px;\s*\}/);
  assert.equal(24 + 4, 28);
  // Empty, the box takes no grid cell, so from 900 px the two columns are as they were.
  assert.match(css, /\.after-panel:empty \{\s*display: none;\s*\}/);
});

/**
 * Whether web/builder.css hides the box after the panel at a width, with
 * `children` parts in it. A box hidden from 900 px whatever it holds would
 * hide Copy link, Reset and Size in the moment before they move back.
 */
function afterPanelHidden(wide, children) {
  if (wide && /@media \(min-width: 900px\) \{\s*\.after-panel \{\s*display: none;/.test(css)) return true;
  return children === 0 && /\.after-panel:empty \{\s*display: none;/.test(css);
}

test('criterion 3: a control in the box after the panel keeps the focus when the width crosses 900 px', () => {
  // Chrome lays the page out at the new width before the matchMedia change event runs placeControls. A focused
  // control that the new width hides loses the focus then, before the page can move it or give the focus back.
  for (const Kind of [Node, MovingNode]) {
    for (const id of ['copy-link', 'reset', 'size']) {
      const nodes = page(Kind);
      placeLaterControls(false, nodes);
      const control = [nodes.shareActions, ...nodes.shareActions.children, nodes.size].find((node) => node.id === id);
      for (const wide of [true, false, true, false]) {
        document.activeElement = control;
        // The layout at the new width, then the change event.
        if (afterPanelHidden(wide, nodes.afterPanel.children.length) && nodes.afterPanel.contains(control)) {
          document.activeElement = document.body;
        }
        const had = document.activeElement;
        const moved = placeLaterControls(wide, nodes);
        if (refocusAfterMove({ had, now: document.activeElement, moved })) document.activeElement = had;
        assert.equal(document.activeElement, control, `${Kind.name} ${id} to ${wide ? 'wide' : 'narrow'}`);
      }
    }
  }
  // The box shows while it holds the controls, at both widths, and goes once it is empty.
  for (const wide of [true, false]) {
    assert.equal(afterPanelHidden(wide, 2), false);
    assert.equal(afterPanelHidden(wide, 0), true);
  }
  // Nothing in it but the parts, so it is empty once they leave.
  assert.match(html, /<div id="after-panel" class="after-panel"><\/div>/);
});

test('criterion 7: nothing new is wider than the page', () => {
  // A button is never wider than its row and its text wraps inside it at a big zoom, so nothing runs off the page.
  assert.match(css, /\.button \{[^}]*max-width: 100%;/);
  const buttons = /#randomize,\s*#download \{([^}]*)\}/.exec(phone)[1];
  assert.doesNotMatch(buttons, /width|white-space/);
  assert.match(css, /\.after-panel \{[^}]*min-width: 0;/);
  // The widest new row at 320 px is one button, which fits (criterion 2).
});

test('criterion 8: the README says the order under 900 px', async () => {
  const readme = await read('README.md');
  assert.match(
    readme,
    /Under 900 px the page is one column, and it works at 390 px wide\. From the top it has the preview with its swatches, Randomize and Download image on one row, the status line when it has text, the trait panel, Copy link and Reset on one row, then Size\./,
  );
  assert.match(readme, /\[src\/page-order\.js\]\(src\/page-order\.js\)/);
});
