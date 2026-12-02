# AGENTS.md

Instructions for the coding agents and reviewers that work in this repository.

## The project

Agent PFP is a builder for coding-agent profile pictures. A user picks an art style, chooses one layer in each trait group (background, clothes, mouth, eyes, eyewear, headwear), or a plain colour in place of the background layer, and downloads the picture. Each style's art starts in Midjourney, and I cut it into layers ahead of time. The app stacks them and never generates an image.

A style is a folder with a `manifest.json` and the layer images it names. [docs/manifest.md](docs/manifest.md) describes the format. The render check reads a style and fails it when a layer is the wrong size, blank, cut off by a canvas edge, outside its zone or overlapping another group. [docs/render-check.md](docs/render-check.md) lists each failure.

## Setup

You need Node 22 or newer.

```sh
npm ci
```

## Check your work

Run these before you open a pull request. CI runs `npm test`, `npm run check` and `npm run check:broken` again on the pull request.

```sh
npm test         # each test in test/ (node --test), the render check on each style included, about 11 minutes, all of them have to pass
npm run check    # render check on each style in styles/index.json and fixtures/index.json, has to end with "Render check passed."
npm run check:broken  # broken copies of the fixture styles, has to end with "Broken styles caught: N of N. Clean styles passed: 2 of 2."
npm start        # builder page at http://127.0.0.1:4173/web/, open it when you change web/
```

`npm run build:site` writes the builder as a static site to `_site/`, for GitHub Pages. It holds `web/`, `src/`, `styles/index.json`, the manifests, tile pictures and layers that index lists and the pictures of its coming-soon characters, and `_site/index.html` takes the visitor to `web/`. Keep each path in the site relative, because Pages serves it from a sub-path. There are two exceptions, both with full addresses from `src/brand.js`. In the share tags, `og:url` and `og:image` hold the site's and the card's addresses, because a pasted link needs them. In the footer of the builder page, two links go to the code and the factory log on GitHub. A visitor follows them, and the page makes no request to them. The build exits with 1 when the index or a manifest isn't valid or a file it names is missing. Run it when you change what the builder loads.

`npm start -- --styles <folder>` also lists the style folders inside `<folder>` in the builder. Use it to look at a style that is not in this repository.

To check one style, pass its manifest: `node bin/render-check.js path/to/manifest.json`. Exit code 0 means it passed, 1 means it found issues and 2 means it could not run.

## How to work here

- One branch and one pull request per change. Nobody pushes to `main`.
- Qodo reviews each pull request. Answer each finding on the pull request with the commit that fixes it or with what you did about it. The quality gate at the end of this file says which findings you fix and when a task is done.
- I merge. An agent never merges its own pull request.
- A ticket with the `ready-for-agent` label is started by the factory runner on my Mac. [docs/factory.md](docs/factory.md) has the labels and the limits. The runner pushes the branch and opens the pull request, so an agent it starts commits and stops there. Leave `factory/` and `.github/` alone in such a run.
- The one dependency is `pngjs`. Ask in the pull request before you add another.
- Add a test in `test/` when you change what the code does.
- Put each decision the builder page makes in `src/` and test it there: which style opens, what a notice says, how the preview is scaled. `web/` reads the page, calls `src/` and writes the result back.

## Rules

### 1. Full canvas

A layer image is the exact size of the canvas in its manifest, and code draws it at 0,0 at full size. Don't add an x or y offset, a scale or a crop for a layer, in the manifest format or in code.

- **Where:** layer images in a style folder, `src/composite.js`, `src/render-check.js`, `web/builder.js` and `docs/manifest.md`.
- **Why:** I cut the layers of a character from one drawing, and each one lines up with the others when it keeps its place on the full canvas. When a hat sits 2 px off, the art is wrong and I fix the art.

### 2. Keep the check strict

When the render check fails a style, change the layer. Don't raise `overlapTolerance` or `alphaThreshold`, and don't add a `bleed` edge, a wider `zone` or an `over` entry to get a style through. Those manifest fields say how the art is meant to layer, for example a hat that may cover the eyes. A pull request that changes one names the layers it is for.

- **Where:** the defaults in `src/render-check.js`, `bin/render-check.js`, each `manifest.json` and `.github/workflows/ci.yml`.
- **Why:** A user can pick any combination. Two traits that share pixels end up in a picture somebody downloads.

### 3. One compositor

The builder page and the render check draw with `compositeLayers` from `src/composite.js`, and they read manifests through `validateManifest` and `resolveSelection` from `src/manifest.js`. Don't write a second way to stack layers or to turn a layer path into a file.

- **Where:** `src/`, `web/` and `bin/`.
- **Why:** The check has to look at the same picture the user gets. Qodo's review of [pull request #1](https://github.com/CamDuncalfe/agent-pfp/pull/1) found a layer path that the browser and the check read as two different files. The fix was one path rule that both of them use.

### 4. No generated images

The picture a user builds and downloads is drawn from the layer files a manifest names and nothing else. No image-generation API and no model call. The one exception is the plain colour a user can pick for the background. The app draws that colour as one full-canvas layer in place of the background's layer, and `compositeLayers` stacks it with the others. From its own origin the app loads a style index (`styles/index.json`, and `/local-styles/index.json` on the local server), the manifests it lists and their layers, and the picture the index lists for each coming-soon character. The Character tab shows that picture on the character's tile, and it is never drawn into a picture a user builds. The page's type loads from the one Adobe Fonts kit that `web/index.html` names: the kit's stylesheet and the files that stylesheet loads from Adobe. The app makes no other network request.

- **Where:** `web/`, `src/`, `bin/`, `styles/` and the dependencies in `package.json`.
- **Why:** I pick and cut each option before it goes in the builder. A user only gets art I've looked at. The type and the coming-soon pictures are my picks too, and I allowed both in [pull request #41](https://github.com/CamDuncalfe/agent-pfp/pull/41). A plain background colour holds no art for me to look at, so I allowed it in [pull request #145](https://github.com/CamDuncalfe/agent-pfp/pull/145).

### 5. Art needs a sign-off

Tests and fixtures use the plain shapes drawn by `fixtures/make-fixtures.js`. Add artwork only in a pull request where I've said that art is approved. Don't copy art in from anywhere else, and don't use real art in a test or a screenshot before then.

- **Where:** `fixtures/`, `test/`, `docs/img/` and each style folder.
- **Why:** This repository is public, and I release each character when it's ready.

### 6. Keep the docs true

A pull request corrects each sentence in AGENTS.md, README.md, `docs/` or a code comment that its change makes untrue. In two cases it leaves the sentence as it is and names it in its description, so I can decide. One is a numbered rule, because the rules are mine to change. The other is a file the pull request isn't allowed to edit. "How to work here" says which folders a run started by the factory runner leaves alone.

- **Where:** `AGENTS.md`, `README.md`, `docs/`, the comments in code and the pull request description.
- **Why:** A sentence that is no longer true sends the next agent or reviewer the wrong way. Qodo's review of [pull request #5](https://github.com/CamDuncalfe/agent-pfp/pull/5#issuecomment-6804310388) found that the page had started to load `styles/index.json` while rule 4 still said the manifest and its layers were the only requests allowed. Its review of [pull request #1](https://github.com/CamDuncalfe/agent-pfp/pull/1#issuecomment-6799376654) found a comment in `src/composite.js` that said the page and the check use identical pixels.

## Quality gate

Qodo puts each finding in a severity group, High, Medium or Low, and gives it a type: Bug, Rule violation or Requirement gap. This is what you do with them, on a pull request and on a local review of uncommitted code.

Qodo's review comment on a pull request lists each finding under its group. Its command line and its skills give the same severity as `action_level`: `action_required` is High, `remediation_recommended` is Medium and `informational` is Low.

- Fix each valid High and Medium finding, whatever its type. Check it against the code and the ticket first. When the problem is real in this change, fix it, with a test when the fix changes what the code does.
- Leave the code of a Low finding as it is, Low Rule violations included. List each Low finding for me with its title, type and file.
- A finding you think is wrong stays open. Write your evidence next to it: the file and line, and the test or command that shows it. I decide.
- A finding whose severity you can't read counts as High. When you can't tell its type or whether the ticket covers it, ask me in your report.

A task is done when all three are true:

1. `npm test` and `npm run check` pass on the newest commit. On a pull request, CI passes too.
2. The newest Qodo review is complete and covers the newest code. Locally, that is a review you ran after your last change. On a pull request, the commit Qodo's review comment names is the head of the branch, and Qodo reports the review run on that commit as completed.
3. No High or Medium finding is open.

When one of them isn't true, the task is not done. Your report says which one, lists the findings still open and says what you need from me. You get two fix rounds. If a High or Medium finding is still open after the second, stop and report.

The factory runner follows this gate. It sends the agent the High and Medium findings, never starts a fix round for a Low one, and lists the open Low findings in its last comment on the ticket.
