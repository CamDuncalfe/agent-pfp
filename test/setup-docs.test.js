import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

/** The text of a "## " section, up to the next one. */
function section(markdown, heading) {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  assert.notEqual(start, -1, `a "${heading}" section`);
  const rest = markdown.slice(start + heading.length + 5);
  const next = rest.search(/^## /m);
  return next === -1 ? rest : rest.slice(0, next);
}

/** The numbered steps of a section, each with the lines under it, by number. */
function steps(text) {
  const found = new Map();
  for (const part of text.split(/^(?=\d+\. )/m).slice(1)) found.set(Number(/^(\d+)\. /.exec(part)[1]), part);
  return found;
}

test('the README\'s Run it block says what npm test and npm run check run and how long they take, and leaves npm run tiles out', async () => {
  const runIt = section(await read('README.md'), 'Run it');
  const block = /```sh\n([\s\S]*?)```/.exec(runIt)[1];
  const line = (script) => block.split('\n').find((text) => text.startsWith(`${script} `));
  assert.match(line('npm test'), /every test in test\/, the render check on each style included, about \d+ minutes/);
  assert.match(line('npm run check'), /render check on each style in styles\/index\.json and fixtures\/index\.json, about \d+(?:\.\d+)? minutes/);
  assert.doesNotMatch(block, /npm run tiles/);
  // The text under the block says where the time goes and what npm run check adds.
  assert.match(runIt, /`test\/styles\.test\.js` runs the render check on each style in `styles\/index\.json` and `fixtures\/index\.json`/);
  assert.match(runIt, /The times are from the Mac the factory runs on\./);
  assert.match(runIt, /`npm run check` runs the same render check, so it catches nothing `npm test` misses/);
  // npm run tiles is the step after an opening layer changes, and it writes over committed files.
  assert.match(runIt, /`npm run tiles` \(\[bin\/make-tiles\.js\]\(bin\/make-tiles\.js\)\) is not a setup step\. Run it after you change a style's opening layer/);
  assert.match(runIt, /writes over the `styles\/\*\/tile\.png` files in the repository/);
});

test('npm test runs the render check on both indexes, as the README says', async () => {
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(pkg.scripts.test, 'node --test');
  const styles = await read('test/styles.test.js');
  assert.match(styles, /runCli\(\[fileURLToPath\(new URL\('fixtures\/index\.json', rootUrl\)\)\]\)/);
  assert.match(styles, /run\(process\.execPath, \[cli, 'styles\/index\.json'\]/);
});

test('docs/factory.md installs, signs in and checks each tool before the labels and the dry run', async () => {
  const setup = section(await read('docs/factory.md'), 'Setup on a Mac');
  const list = steps(setup);
  const install = list.get(1);
  assert.match(install, /^1\. Install each tool from its install page, sign it in and check it\./);
  for (const [tool, page, signIn, check] of [
    ['`gh`', 'https://cli.github.com', 'gh auth login', 'gh auth status'],
    ['Claude Code', 'https://code.claude.com/docs/en/setup', 'claude auth login', 'claude auth status'],
    ['`qodo`', 'https://docs.qodo.ai/agentic-toolbox/cli', 'qodo login', 'qodo whoami'],
  ]) {
    assert.ok(install.includes(`| ${tool} | ${page} | \`${signIn}\` | \`${check}\` |`), tool);
  }
  assert.match(install, /gh 2\.93\.0, Claude Code 2\.1\.322 and qodo 2\.7\.0/);
  // The labels need gh, so they come after it, and the dry run after the clone.
  assert.match(list.get(2), /^2\. Make the labels once/);
  assert.match(list.get(3), /^3\. Clone the repository/);
  assert.match(list.get(4), /^4\. Try it: `factory\/tick\.sh --dry-run`/);
  assert.match(list.get(5), /^5\. Save this/);
});

test('the clone step says the runner pushes over SSH with a key the owner\'s account has', async () => {
  const clone = steps(section(await read('docs/factory.md'), 'Setup on a Mac')).get(3);
  assert.match(clone, /The runner pushes each branch with `git push origin`, and its clone pushes over SSH/);
  assert.match(clone, /`git clone git@github\.com:CamDuncalfe\/agent-pfp\.git`/);
  assert.match(clone, /an SSH key on this Mac that the repository owner's GitHub account has/);
  // The runner pushes to origin, so the address the clone was made from is the one it pushes to.
  const tick = await read('factory/tick.js');
  for (const push of tick.matchAll(/must\('git', \['push'[^\]]*\]/g)) assert.match(push[0], /'origin'/);
});

test('the dry-run step says it needs gh signed in, reads origin and prints what tick.js prints without gh', async () => {
  const dryRun = steps(section(await read('docs/factory.md'), 'Setup on a Mac')).get(4);
  assert.match(dryRun, /It needs `gh` signed in\. It asks `gh repo view` for the repository, and `gh` reads it from the clone's `origin`\./);
  const printed = /```\n(.*)\n\s*```/.exec(dryRun)[1].trim();
  assert.match(printed, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z The run failed: gh repo view --json nameWithOwner,owner failed: To get started with GitHub CLI, please run: {2}gh auth login$/);
  assert.match(dryRun, /exits with 1/);
  // The line is the one tick.js writes: the dry run asks gh with no --repo, and a failed command ends main with that message.
  const tick = await read('factory/tick.js');
  assert.match(tick, /async function main\(\) \{\n\s*const \{ nameWithOwner: repo, owner \} = await ghJson\(\['repo', 'view', '--json', 'nameWithOwner,owner'\]\);\n\n\s*if \(DRY_RUN\)/);
  assert.match(tick, /throw new Error\(`\$\{command\} \$\{args\.join\(' '\)\} failed: /);
  assert.match(tick, /await log\(`The run failed: \$\{error\.message\}`\);\n\s*process\.exit\(1\);/);
  assert.match(tick, /const line = `\$\{new Date\(\)\.toISOString\(\)\} \$\{message\}`;\n\s*console\.log\(line\);/);
});
