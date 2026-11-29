# Agent PFP

Try it: https://camduncalfe.github.io/agent-pfp/

Agent PFP is a builder for coding-agent profile pictures. You pick an art style, choose one layer in each trait group (body, eyes, headwear and so on), hit randomize if you want a surprise, and download the picture.

Each style is a fixed set of layers prepared ahead of time. The app does not generate images.

I'm building it during the [Qodo Software Factory Hackathon](https://hackathon.qodo.ai/). Coding agents write the code and Qodo reviews each pull request before I merge it.

![The builder page showing the alien in a cowboy hat, heart shades and a purple hoodie](docs/img/builder.png)

The alien in the screenshot is the first style I've made, and the builder opens on it. The bear, fox, cat, raccoon and frog are styles too. Each one's layers are in its own folder in [styles/](styles/), like [styles/alien/](styles/alien/). I own the artwork, and no license on the code covers it. Each folder's `NOTICE.md`, like [styles/alien/NOTICE.md](styles/alien/NOTICE.md), says what you can do with it.

## What works today

- A manifest format that describes one style: the canvas size, the trait groups in draw order and the options in each group. It is documented in [docs/manifest.md](docs/manifest.md).
- `validateManifest` in [src/manifest.js](src/manifest.js), which checks a manifest and lists what is wrong with it.
- `compositeLayers` in [src/composite.js](src/composite.js), which draws the layers of a selection into one picture.
- A render check that fails a style when a layer is the wrong size, blank, cut off by a canvas edge, outside its zone or overlapping another group, or when a finished picture has a hole, a download size isn't the size asked for or has see-through pixels, or a see-through layer hides what it should show. It is documented in [docs/render-check.md](docs/render-check.md).
- A builder page with one large preview of the picture and downloads it as a PNG. The background group's options are round swatches in a column on the left of the preview, with its Lock under them. The panel next to the preview has tabs. The first is Character: one tile per style in the style index, each showing the picture the style opens with and its name, and picking one loads that style's manifest. After the styles it shows the characters the index lists as coming soon, each as a tile with its picture, its name and a small "Coming soon" tag. Those can't be picked. The page opens on the Character tab when there is more than one style to pick, and on the first trait tab otherwise. Each other group with something to pick is a tab after it, with the name of its pick and its Lock above a grid of thumbnails. When the panel is too narrow for the tabs in one row, they wrap as pills. [src/builder-layout.js](src/builder-layout.js) decides which group goes where.
  - Each thumbnail is the current picture with that option swapped in, zoomed in on the part its layer draws in: a square around the layer with some room, at most 60% of the canvas's shorter side, and for a layer that runs off an edge of the canvas, as deep as the layer with a tenth of its depth as room on each side, so a Clothes tile ends at the bottom of the canvas and shows the clothes more than the chin. A layer that covers the whole canvas, like a background colour, shows on its own. A thumbnail leaves out the layers of each group that the manifest says goes over its group (`over`), so the alien's Eyes tiles show the eyes with no eyewear or headwear and its Eyewear tiles show no headwear. A group with no `over`, like the Headwear of the bear, fox, raccoon and owl, stays in every tile, so their Eyes and Eyewear tiles show the hat that is picked, or No hat. The preview and the download still draw every picked layer. [src/thumbnails.js](src/thumbnails.js) draws the thumbnails, in a worker ([web/thumbnail-worker.js](web/thumbnail-worker.js)) so the page keeps answering while they draw.
  - What loads when: a style loads its preview's own layers first. Once the preview is drawn, the swatches' layers load, and the tile picture of each style in the Character tab. A trait tab's layers load the first time the tab is opened. Randomize or a link that picks an option of a tab that was never opened loads that option's layer for the preview, and the tab's other layers wait until it opens. Opening the alien with no tab clicked downloads about 1.2 MB in 46 files from the site, under the 2.5 MB that `npm run opening` ([bin/opening-bytes.js](bin/opening-bytes.js)) checks; the Adobe Fonts kit is not counted. [src/builder-layout.js](src/builder-layout.js) decides it (`thumbnailGroups`, `layersToLoad`).
  - A style's Character tile is one small picture per style, `tile.png` in its folder, which its entry in the index names. `npm run tiles` ([bin/make-tiles.js](bin/make-tiles.js)) draws each one from the style's opening picks with the same code the page used before (`basePicture`), and a test in `npm test` fails when a picture no longer matches its layers. Run the script and commit the pictures when you change an opening layer. A style without a tile picture, like a local one, has its tile drawn by the worker from its opening layers.
  - The layer cache: the page fetches each layer file once, for the preview and the worker both, and keeps the files while it is open. The worker asks the page for a file and never fetches one. The page and the worker read layers through [web/layers.js](web/layers.js) and keep the decoded ones up to a size limit, and a decoded layer that was dropped is decoded again from its file with no new fetch. Both caches are in [src/layer-cache.js](src/layer-cache.js).
  - An optional group's grid starts with a None tile. A group with one option and no None, like the alien's Character, gets no tiles and no Lock, and Randomize keeps it. Its layer is still in the picture.
  - Under the preview are Randomize, Download image, Copy link and Reset; on a page under 900 px Copy link and Reset come after the trait panel. Randomize picks again in each group whose Lock is off. Reset puts each group back on its first tile, the one the page opens with, and turns each Lock off. When the picture changes it settles into place with a short soft scale, and Randomize sends a few stars out from the preview. With reduced motion on, nothing moves.
  - The address carries the picture: the style, then the pick in each group that has something to pick, the background included, like `?style=bear&background=sky&clothes=hoodie&eyes=wink&eyewear=heart-shades&headwear=crown`. A group whose pick is None has nothing after the `=`, like `eyewear=`. A group with one choice, like the bear's Character, stays out. The address changes with each pick and adds no entry to the browser's history. A link opens on its picture. A pick the style doesn't have opens that group on its first tile, the one the page opens with, and the other picks still load. Copy link puts the address on the clipboard and says Link copied once it is there. [src/address.js](src/address.js) decides what goes in the address and how it is read back.
  - A Circle switch on the preview shows the picture the way GitHub shows a profile picture: the circle in the middle square of the picture, with a thin ink edge on the page's paper. The small preview turns round with the same edge. Download saves the picture as it is. [src/round-preview.js](src/round-preview.js) describes the square.
  - When the style offers more than one size, a Size picker under the buttons offers Full size, which is the style's canvas, and GitHub (500 x 500), which is the finished picture scaled down. The render check makes that copy of each combination it draws and checks it too. A style whose canvas isn't square or is smaller than 500 px offers Full size only, and the page shows no picker for it. The page shows no picker while a style loads or after one fails to load, either. The file is named `agent-pfp-<style id>.png`, or `agent-pfp-<style id>-500.png` for the GitHub size. The sizes are decided in [src/download.js](src/download.js) and the scaling is in [src/scale.js](src/scale.js).
  - On a page 900 px wide or more, the preview, its swatches and its buttons stay on screen while the panel scrolls. On a page 1280 px wide or more the preview's column is 600 px and the panel 576 px. Under 1280 px the preview's column is as wide as the preview and its swatches need in that window, and never narrower than Randomize and Download image on one row, with room for the column's own scrollbar in a short window. The panel takes the rest, up to 576 px, and is never narrower than 366 px; where that leaves the preview less room than it could fill, the preview takes the whole width of its column. A trait tab shows three tiles a row or more, and the Character tab keeps its own rule. Under 900 px the page is one column, and it works at 390 px wide. From the top it has the preview with its swatches, Randomize and Download image on one row, the status line when it has text, the trait panel, Copy link and Reset on one row, then Size. Under 561 px Randomize and Download image fill their row, and each takes a row of its own when the two don't fit, on a 320 px screen or with the page zoomed in. The page script moves Copy link, Reset and Size when the width crosses 900 px, so the keyboard and a screen reader meet the controls in the order they are on screen, and the focus stays where it was; [src/page-order.js](src/page-order.js) decides where they go. Under 900 px, once less than half of the big picture is on screen, a bar slides down across the top of the screen. It holds the name on the left and a 96 px copy of the picture on the right, which follows each pick and is round when Circle is on. The page scrolls under the bar, so a button is either in view or under it, never half covered, and when the keyboard focus moves to a control under it, the page scrolls the control into view. On a screen under 480 px tall the copy is 56 px. The bar goes when half of the big picture is back. Tapping the copy scrolls back up to the big preview. [src/mini-preview.js](src/mini-preview.js) decides when it shows. The type comes from Adobe Fonts through LayerTwo's subscription, loaded by one kit from `use.typekit.net` in [web/index.html](web/index.html): Owners Narrow Bold for the wordmark and the headings, and Neue Haas Grotesk Text for everything else. The system face stands in until the kit loads. The wordmark is the logo. The name in it and in the page title is written once, in [src/brand.js](src/brand.js).
  - At the foot of the page, under the builder, one small line says the builder is made during the Qodo Software Factory Hackathon, by coding agents with Qodo reviewing each pull request. It links to the code and to the [factory log](docs/factory-log.md) on GitHub. Its words and both addresses are in [src/brand.js](src/brand.js), and a test fails when [web/index.html](web/index.html) differs from them.
- A style index, [styles/index.json](styles/index.json), that lists the styles the builder offers and the characters it shows as coming soon. It is documented in [docs/styles.md](docs/styles.md).

The builder offers the twelve styles in [styles/index.json](styles/index.json): the alien, bear, fox, cat, raccoon, frog, duck, penguin, owl, rabbit, skeleton and cyclops. The index lists no coming-soon character, so the Character tab shows the twelve styles only. The files under `fixtures/` are plain shapes used as test data. [fixtures/index.json](fixtures/index.json) lists the fixture styles that pass the render check, and the builder doesn't offer them.

## Run it

You need Node 22 or newer.

```sh
npm ci
npm test         # unit tests
npm run check    # render check on each style in styles/index.json and fixtures/index.json
npm start        # builder page at http://127.0.0.1:4173/web/
npm run check:broken  # breaks the fixture styles on purpose and shows the render check catches each copy
npm run tiles    # draws each style's Character tile picture from its opening picks
npm run opening  # lists what the page downloads when it opens, and fails over 2.5 MB
```

To build the builder as a static site for GitHub Pages, run `npm run build:site`. It empties `_site/` and writes the builder page, its code, `styles/index.json`, the manifests, tile pictures and layers that index lists and its coming-soon pictures there. `_site/index.html` takes you to the builder, and each link in the site is relative, so it works from a sub-path like `https://camduncalfe.github.io/agent-pfp/`. There are two exceptions. The share tags described under [A pasted link](#a-pasted-link) hold full addresses, because a pasted link needs the site's and the card's. The line at the foot of the builder page links to the code and the factory log on GitHub, and the page makes no request to them. The build exits with 1 and says what is wrong when the index or a manifest isn't valid or a file it names is missing. [docs/styles.md](docs/styles.md#the-static-site) has the details. After each merge to `main`, the Pages workflow in [.github/workflows/pages.yml](.github/workflows/pages.yml) runs `npm test` and `npm run check`, and only when both pass does it build the site and deploy it to that address.

To check another style, pass its manifest: `node bin/render-check.js path/to/manifest.json`.

To look at a style that isn't in this repository yet, start the server with the folder that holds its style folder: `npm start -- --styles ../my-styles`. The Character tab shows it as a tile with "(local)" after its name. [docs/styles.md](docs/styles.md) has the details.

## A pasted link

A link to the site pasted into Slack, X, LinkedIn or iMessage shows the title "Agent PFP", a one-line description and [web/card.png](web/card.png): eight characters from the builder in two rows of four, with no text. The browser tab shows the alien's head from [web/icon-16.png](web/icon-16.png) and [web/icon-32.png](web/icon-32.png), and a phone's home screen uses [web/apple-touch-icon.png](web/apple-touch-icon.png). The tags that say so are in the head of [web/index.html](web/index.html) and of the entry page the site build writes. The title, the description, the site's address, the eight picks with the part of each picture its cell shows and the icon's square are written once, in [src/brand.js](src/brand.js). The site build writes the entry page's tags from it. A link preview doesn't run the builder page's script, so [web/index.html](web/index.html) holds its tags as text, and a test fails when they differ from the module. After you change a value there, copy the new tags into the page.

The card and the icons are drawn from the layers in `styles/`, stacked with `compositeLayers` and scaled with `scaleDown`, and the four files are kept in the repository. The card is a palette PNG under 300,000 bytes, below the size each app gives for a preview picture. `cutToPalette` in [src/palette.js](src/palette.js) picks its 256 colours from the card's own pixels by a median cut and puts each pixel on its nearest colour, with no dithering. The icons stay in full colour. After a layer they use changes, make them again and commit them:

```sh
npm run share-images
```

`npm test` draws them again and fails when a file's pixels don't match (for the card, after the same cut to its palette), when the card is 300,000 bytes or more, when a pick names an option its style doesn't have or when a part of a picture leaves the canvas.

## Layout

| Path | What it holds |
| --- | --- |
| `src/` | Code shared by the builder page and the command line tools |
| `web/` | The builder page |
| `bin/` | Command line tools |
| `styles/` | The style index the builder reads and each style's manifest and layers |
| `fixtures/` | Test data: manifests, plain-shape layers and an index of the fixture styles |
| `factory/` | The runner that starts the coding agent on a ticket with the `ready-for-agent` label, see [docs/factory.md](docs/factory.md) |
| `docs/` | Format and runner documentation |
| `test/` | Unit tests, run with `node --test` |
| `AGENTS.md` | Setup, checks and house rules for the coding agents and reviewers |
