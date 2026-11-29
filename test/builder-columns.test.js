import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * How the preview's column and the trait panel share a wide page. The page
 * has no DOM here, so these tests read the numbers out of web/builder.css
 * and work the layout out the way the browser does: the page's width, the
 * two tracks of .layout, the card's limit and the tiles of a trait tab.
 */

const css = (await readFile(new URL('../web/builder.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');

/** The first match of a pattern in the stylesheet, as numbers. */
function numbers(pattern) {
  const match = pattern.exec(css);
  assert.ok(match, `the stylesheet has ${pattern}`);
  return match.slice(1).map(Number);
}

const [columnMax, panelMinRoom, panelMaxRoom] = numbers(
  /\.layout \{[^}]*grid-template-columns: minmax\(0, min\((\d+)px, 100% - (\d+)px, max\(var\(--stage-width\), 100% - (\d+)px\)\)\) minmax\(0, 1fr\);/,
);
const [wideFrom, wideColumn] = numbers(
  /@media \(min-width: (\d+)px\)\s*\{\s*\.layout\s*\{\s*grid-template-columns: minmax\(0, (\d+)px\) minmax\(0, 1fr\);\s*\}\s*\}/,
);
const [layoutGap] =numbers(/\.layout \{[^}]*gap: (\d+)px;/);
// The buttons' row and the room the preview column's own scrollbar takes from it in a short window.
const [buttonRow, columnScrollbar, stageOffset, swatchRoom] = numbers(
  /\.layout \{\s*--stage-width: calc\(max\((\d+)px \+ (\d+)px, 100vh - (\d+)px\) \+ var\(--swatch\) \+ (\d+)px\);\s*\}/,
);
/** The least width beside the swatches: the buttons' row with the column's scrollbar showing. */
const buttonRoom = buttonRow + columnScrollbar;
const [cardMin, cardOffset] = numbers(/@media \(min-width: 900px\)\s*\{\s*\.stage-card\s*\{\s*max-width: max\((\d+)px, calc\(100vh - (\d+)px\)\);/);
const [swatch] = numbers(/--swatch: (\d+)px;/);
const [shortHeight, shortSwatch] = numbers(/@media \(min-width: 900px\) and \(max-height: (\d+)px\)\s*\{\s*:root\s*\{\s*--swatch: (\d+)px;/);
// The narrow swatches go by the width main holds inside its padding, not by the window.
const [narrowContent, narrowSwatch] = numbers(
  /@media \(min-width: 900px\)\s*\{\s*@container page \(max-width: (\d+)px\)\s*\{\s*\.layout\s*\{\s*--swatch: (\d+)px;/,
);
const [mainMax] = numbers(/main \{\s*max-width: (\d+)px;/);
const [pagePad] = numbers(/--page-pad: (\d+)px;/);
// From 900 px the side padding gives up width on a page narrower than the columns need with it.
const [padMin, columnsMin, padMax] = numbers(
  /@media \(min-width: 900px\)\s*\{\s*:root\s*\{\s*--page-pad: clamp\((\d+)px, \(100% - (\d+)px\) \/ 2, (\d+)px\);\s*\}\s*main\s*\{\s*container: page \/ inline-size;\s*\}\s*\}/,
);
const [thumbnail] = numbers(/--thumbnail: (\d+)px;/);
const [tileGap] = numbers(/\.tiles \{[^}]*gap: (\d+)px;/);
const [traitPad] = numbers(/\.trait \{[^}]*padding: (\d+)px;/);
const [threeTilesBelow] = numbers(
  /@media \(min-width: 900px\)\s*\{\s*@container \(max-width: (\d+)px\)\s*\{\s*\.tiles:not\(\.characters\)\s*\{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);\s*\}\s*\}\s*\}/,
);
const panelBorder = 2;

/** The swatch width from 900 px up, in a window `height` tall with `content` px inside main's padding. */
const swatchAt = (content, height) => (height <= shortHeight || content <= narrowContent ? shortSwatch : swatch);

/**
 * The boxes in a window 900 px wide or more. `scrollbar` is the width a
 * page scrollbar takes from the page, as on Windows; the media queries still
 * see the whole window. `before` works them out with the 600 px column and
 * the 32 px padding the page had before this change. `columnBar` is the
 * width the preview column's own scrollbar takes from its content, in a
 * window too short for the column, and `buttons` is what is left for them.
 */
function layout(width, height, { swatches = true, before = false, scrollbar = 0, columnBar = 0 } = {}) {
  const page = width - scrollbar;
  const pad = before ? pagePad : Math.min(padMax, Math.max(padMin, (page - columnsMin) / 2));
  const content = Math.min(page, mainMax) - 2 * pad;
  const side = swatchAt(content, height);
  const stageWidth = Math.max(buttonRoom, height - stageOffset) + side + swatchRoom;
  // From a 1280 px window the old track holds (wideColumn), whatever the scrollbar takes.
  const column = before || width >= wideFrom
    ? Math.min(before ? 600 : wideColumn, content)
    : Math.min(columnMax, content - panelMinRoom, Math.max(stageWidth, content - panelMaxRoom));
  const panel = content - column - layoutGap;
  const beside = swatches ? side + swatchRoom : 0;
  const card =Math.min(Math.max(cardMin, height - cardOffset), column - columnBar - beside);
  return { content, column, panel, card, buttons: column - columnBar - beside, stageWidth, side, pad };
}

/** The widths a thin scrollbar takes inside the preview column: none (an overlay scrollbar, as on macOS) and thin ones up to 12 px. */
const columnBars = [0, 8, 11, 12];

/** The widths a page scrollbar takes: none (macOS, a phone), a thin one, and Windows' classic 15 and 17 px. */
const scrollbars = [0, 12, 15, 17];

/** How many tiles a trait tab or the Character tab shows to a row in a panel this wide. */
function tilesPerRow(panel, { characters = false } = {}) {
  const container = panel - 2 * panelBorder;
  const inside = container - 2 * traitPad;
  if (!characters && container <= threeTilesBelow) return 3;
  return Math.floor((inside + tileGap) / (Math.min(thumbnail, inside) + tileGap));
}

const tileWidth = (panel, perRow) => (panel - 2 * panelBorder - 2 * traitPad - (perRow - 1) * tileGap) / perRow;

const heights = [500, 600, 700, 768, 800, 820, 821, 900, 1000, 1100, 1400];

test('the numbers in the column rule come from the panel, the gap and the swatch column', () => {
  // The panel is 576 px at 1280 and never narrower than 366 px, each with the 40 px gap.
  assert.equal(layoutGap, 40);
  assert.equal(panelMaxRoom, 576 + layoutGap);
  assert.equal(panelMinRoom, 366 + layoutGap);
  assert.equal(columnMax, 600);
  // The column's limit is the card's own limit.
  assert.equal(stageOffset, cardOffset);
  assert.ok(buttonRow >= cardMin);
  // The swatch column and its gap are the room the buttons are moved past.
  assert.match(css, /\.stage-row \{[^}]*grid-template-columns: calc\(var\(--swatch\) \+ (\d+)px\) minmax\(0, 1fr\);[^}]*gap: (\d+)px;/);
  const [extra, rowGap] = numbers(/\.stage-row \{[^}]*grid-template-columns: calc\(var\(--swatch\) \+ (\d+)px\) minmax\(0, 1fr\);[^}]*gap: (\d+)px;/);
  assert.equal(swatchRoom, extra + rowGap);
  assert.match(css, /@media \(min-width: 900px\) \{\s*\.stage-row:has\(\.swatches:not\(\[hidden\]\)\) ~ \.actions,\s*\.stage-row:has\(\.swatches:not\(\[hidden\]\)\) ~ \.size-picker,\s*\.stage-row:has\(\.swatches:not\(\[hidden\]\)\) ~ \.status \{\s*margin-left: calc\(var\(--swatch\) \+ 28px\);/);
  assert.equal(swatchRoom, 28);
  // The buttons' row is kept with room for the column's thin scrollbar beside it.
  assert.equal(buttonRow, 376);
  assert.equal(columnScrollbar, 12);
  assert.ok(columnScrollbar >= Math.max(...columnBars));
  assert.match(css, /\.stage-column \{[^}]*max-height: calc\(100vh - 16px\);\s*overflow-y: auto;\s*scrollbar-width: thin;/);
  // The least room the columns need: the panel and its gap, the buttons with the scrollbar, and the small swatches with their room.
  assert.equal(columnsMin, panelMinRoom + buttonRoom + shortSwatch + swatchRoom);
  // The full-size swatches need 8 px more, so they go under that.
  assert.equal(narrowContent + 1, panelMinRoom + buttonRoom + swatch + swatchRoom);
  assert.equal(narrowSwatch, shortSwatch);
  assert.equal(padMax, pagePad);
  assert.equal(padMin, 16);
});

test('with no scrollbar the padding is 32 px from 912 px and the small swatches stop at 920 px', () => {
  for (let width = 912; width <= 2560; width += 1) {
    assert.equal(layout(width, 1100).pad, pagePad, `${width}`);
  }
  // From 900 to 911 px the padding gives up the 12 px the column's scrollbar may take, 6 px a side at 900.
  assert.equal(layout(900, 1100).pad, 26);
  assert.equal(layout(911, 1100).pad, 31.5);
  assert.equal(layout(919, 1100).side, shortSwatch);
  assert.equal(layout(920, 1100).side, swatch);
});

test('a short window keeps the buttons on one row when the preview column scrolls with a scrollbar that takes room', () => {
  // At 900 x 500 the column is taller than the window, so it scrolls on its own.
  const short = layout(900, 500, { columnBar: 12 });
  assert.deepEqual([short.column, short.panel, short.buttons, short.side], [442, 366, buttonRow, shortSwatch]);
  for (const scrollbar of scrollbars) {
    for (const columnBar of columnBars) {
      for (let width = 900; width <= 2560; width += 1) {
        for (const height of heights) {
          const { buttons, panel } = layout(width, height, { scrollbar, columnBar });
          const at = `${width} x ${height}, ${scrollbar} px page scrollbar, ${columnBar} px column scrollbar`;
          assert.ok(buttons >= buttonRow, `${at}: buttons ${buttons}`);
          assert.ok(panel >= 366, `${at}: panel ${panel}`);
        }
      }
    }
  }
});

test('a scrollbar that takes room keeps the buttons on one row and the panel at 366 px or more', () => {
  for (const scrollbar of scrollbars) {
    for (let width = 900; width <= 1279; width += 1) {
      for (const height of heights) {
        const { content, column, panel, buttons } = layout(width, height, { scrollbar });
        const at = `${width} x ${height}, ${scrollbar} px scrollbar`;
        assert.equal(column + layoutGap + panel, content, at);
        assert.ok(panel >= 366, `${at}: panel ${panel}`);
        assert.ok(buttons >= buttonRoom, `${at}: buttons ${buttons}`);
      }
    }
  }
  // At 900 px with a 15 px scrollbar the page is 885 px: 18.5 px a side, a 442 px column and 388 px for the buttons and the column's scrollbar.
  const narrow = layout(900, 700, { scrollbar: 15 });
  assert.deepEqual([narrow.pad, narrow.column, narrow.panel, narrow.buttons, narrow.side], [18.5, 442, 366, buttonRoom, shortSwatch]);
  // From 920 to 934 px the page is under 920 px, so the columns have under 856 px and the swatches stay small.
  for (let width = 920; width <= 934; width += 1) {
    const { side, buttons, pad } = layout(width, 1100, { scrollbar: 15 });
    assert.equal(side, shortSwatch, `${width}`);
    assert.ok(buttons >= buttonRoom, `${width}: buttons ${buttons}`);
    assert.ok(pad <= pagePad);
  }
  // At 935 px the page is 920 px and the swatches are full size again, beside the same room.
  assert.equal(layout(935, 1100, { scrollbar: 15 }).side, swatch);
  assert.equal(layout(935, 1100, { scrollbar: 15 }).buttons, buttonRoom);
});

test('criterion 1: at 1280 px wide or more the column is 600 px and the panel where it was', () => {
  for (const width of [1280, 1300, 1366, 1440, 1600, 1920, 2560]) {
    for (const height of heights) {
      for (const scrollbar of scrollbars) {
        const now = layout(width, height, { scrollbar });
        const then = layout(width, height, { before: true, scrollbar });
        assert.deepEqual([now.column, now.panel, now.card], [then.column, then.panel, then.card], `${width} x ${height}, ${scrollbar} px scrollbar`);
      }
    }
  }
  assert.deepEqual(layout(1280, 720).column, 600);
  assert.deepEqual(layout(1280, 720).panel, 576);
  assert.deepEqual(layout(1440, 900).panel, 576);
  // The swatches keep their size there.
  assert.equal(layout(1440, 900).side, swatch);
  assert.equal(layout(1280, 900, { scrollbar: 17 }).side, swatch);
  // The 600 px track holds from a 1280 px window, the window the media query sees.
  assert.equal(wideFrom, 1280);
  assert.equal(wideColumn, 600);
  assert.equal(layout(1280, 720, { scrollbar: 15 }).column, 600);
  assert.equal(layout(1280, 720, { scrollbar: 15 }).panel, 561);
});

test('criteria 2 and 3: from 900 to 1279 px the column takes what the preview needs and the panel the rest, 366 to 576 px', () => {
  for (let width = 900; width <= 1279; width += 1) {
    for (const height of heights) {
      const { content, column, panel, card, buttons, stageWidth } = layout(width, height);
      const at = `${width} x ${height}`;
      assert.equal(column + layoutGap + panel, content, `${at}: the two columns fill the page`);
      assert.ok(panel >= 366, `${at}: panel ${panel}`);
      assert.ok(panel <= 576, `${at}: panel ${panel}`);
      // The buttons always have their row, with room for the column's scrollbar.
      assert.ok(buttons >= buttonRoom, `${at}: buttons ${buttons}`);
      // The column is as wide as the preview needs, unless the panel is at one of its ends or the column at its 600 px.
      assert.ok(column === stageWidth || panel === 576 || panel === 366 || column === columnMax, `${at}: column ${column}`);
      assert.ok(column <= columnMax, at);
      if (column < stageWidth) {
        // The panel holds its 366 px or the column its 600 px, and the preview fills its column.
        assert.ok(panel === 366 || column === columnMax, at);
        assert.equal(card, buttons, `${at}: card ${card}`);
      }
      // A style with no swatches keeps the column, and its card is at its limit or the column's width.
      const plain = layout(width, height, { swatches: false });
      assert.equal(plain.column, column);
      assert.equal(plain.card, Math.min(Math.max(cardMin, height - cardOffset), column));
    }
  }
});

test('the boxes match what was measured on the live page', () => {
  const at = (width, height) => {
    const { card, panel } = layout(width, height);
    return { card, panel };
  };
  // At 1024 x 700 the panel was 490 px on the live page. The column's 12 px for its scrollbar make it 478 px.
  assert.deepEqual(at(1024, 700), { card: 360, panel: 490 - columnScrollbar });
  assert.deepEqual(at(900, 700), { card: 360, panel: 366 });
  assert.deepEqual(at(1100, 800), { card: 400, panel: 542 });
  assert.deepEqual(at(1024, 1100), { card: 492, panel: 366 });
  // At 900 x 1100 the swatches are 26 px, so the buttons keep their row beside a 366 px panel.
  assert.deepEqual(layout(900, 1100).buttons, buttonRoom);
  assert.equal(layout(919, 1100).side, shortSwatch);
  assert.equal(layout(920, 1100).side, swatch);
  assert.ok(layout(920, 1100).buttons >= buttonRoom);
});

test('criterion 4: a trait tab shows three tiles a row or more from 900 px, and the Character tab keeps its rule', () => {
  // Three 120 px tiles, two gaps and the trait's padding fill 424 px inside the panel.
  assert.equal(threeTilesBelow + 1, 3 * thumbnail + 2 * tileGap + 2 * traitPad);
  for (let width = 900; width <= 2560; width += 1) {
    for (const height of [700, 1100]) {
      const { panel } = layout(width, height);
      const perRow = tilesPerRow(panel);
      assert.ok(perRow >= 3, `${width} x ${height}: ${perRow} a row`);
    }
  }
  // 1024 x 700: three a row at about 137 px, so the cat's nine hats are three rows.
  const laptop = layout(1024, 700).panel;
  assert.equal(laptop, 478);
  assert.equal(tilesPerRow(laptop), 3);
  assert.equal(Math.round(tileWidth(laptop, 3)), 137);
  assert.equal(Math.ceil(9 / tilesPerRow(laptop)), 3);
  // 900 px: three a row at about 100 px.
  assert.equal(tilesPerRow(366), 3);
  assert.equal(Math.round(tileWidth(366, 3)), 99);
  // The Character tab goes by the wide rule in the same panel.
  assert.equal(tilesPerRow(366, { characters: true }), 2);
  assert.match(css, /\.tiles \{\s*display: grid;\s*grid-template-columns: repeat\(auto-fill, minmax\(min\(var\(--thumbnail\), 100%\), 1fr\)\);/);
  assert.match(css, /\.tiles\.characters > \* \{\s*max-width: var\(--character-tile\);/);
});

test('criterion 7: the rules for the page under 900 px are as they were', () => {
  // The new rules all sit in a min-width: 900px query, or are overridden by the one-column rule.
  // Ticket #127 changed the gap under 900 px (test/page-order.test.js).
  assert.match(css, /@media \(max-width: 899px\)\s*\{\s*\.layout\s*\{\s*grid-template-columns: minmax\(0, 1fr\);\s*gap: 24px;\s*\}/);
  const phone = /@media \(max-width: 560px\)\s*\{([\s\S]*?)\n\}/.exec(css)[1];
  assert.match(phone, /\.tiles \{\s*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);\s*gap: 8px;/);
  assert.match(phone, /--swatch: 24px;/);
  // The three-a-row rule is the only container query on the tiles, and only from 900 px.
  assert.equal(css.match(/\.tiles:not\(\.characters\)/g).length, 1);
  // The padding only gives up width from 900 px, and a 900 px window with a 17 px scrollbar still fits the columns.
  assert.ok(columnsMin + 2 * padMin <= 900 - 17);
});
