import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const text = await readFile(new URL('../AGENTS.md', import.meta.url), 'utf8');

/** The numbered rules under "## Rules" as { number, heading, body }. */
function rules(markdown) {
  const start = markdown.indexOf('\n## Rules\n');
  assert.notEqual(start, -1, 'AGENTS.md has a "Rules" section');
  const rest = markdown.slice(start + '\n## Rules\n'.length);
  const next = rest.search(/^## /m);
  const section = next === -1 ? rest : rest.slice(0, next);
  return section
    .split(/^### /m)
    .slice(1)
    .map((part) => {
      const [first, ...lines] = part.split('\n');
      const match = /^(\d+)\. (.+)$/.exec(first);
      assert.ok(match, `rule heading "${first}" is a number, a dot and a title`);
      return { number: Number(match[1]), heading: match[2], body: lines.join('\n').trim() };
    });
}

const all = rules(text);

test('the rules are numbered from 1 with no gap or repeat', () => {
  assert.ok(all.length > 0, 'AGENTS.md has at least one rule');
  assert.deepEqual(
    all.map((rule) => rule.number),
    all.map((_, i) => i + 1),
  );
});

test('each rule is one paragraph, then a Where line, then a Why line', () => {
  for (const rule of all) {
    const lines = rule.body.split('\n').filter((line) => line.trim() !== '');
    assert.equal(lines.length, 3, `rule ${rule.number} has three parts`);
    assert.ok(!lines[0].startsWith('- '), `rule ${rule.number} starts with the rule itself`);
    assert.ok(lines[1].startsWith('- **Where:** '), `rule ${rule.number} has a Where line second`);
    assert.ok(lines[2].startsWith('- **Why:** '), `rule ${rule.number} has a Why line last`);
  }
});

test('the docs name the footer\'s two links to GitHub beside the share tags as the full addresses in the site', async () => {
  const doc = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
  // AGENTS.md: the sentence about relative paths, then the two exceptions.
  const agents = /Keep each path in the site relative[^\n]*/.exec(text)[0];
  assert.match(agents, /share tags/);
  assert.match(agents, /footer of the builder page, two links go to the code and the factory log on GitHub/);
  // REVIEW.md: the line about full addresses.
  const review = /^- A pasted link needs full addresses[^\n]*/m.exec(await doc('REVIEW.md'))[0];
  assert.match(review, /share tags/);
  assert.match(review, /two links in the builder page's footer to the code and the factory log on GitHub/);
  // README.md: the part about the page says the line is there, and the part about the site names its links.
  const readme = await doc('README.md');
  assert.match(readme, /\n {2}- At the foot of the page, under the builder, one small line says/);
  assert.match(readme, /The line at the foot of the builder page links to the code and the factory log on GitHub/);
});
