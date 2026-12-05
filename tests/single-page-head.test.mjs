import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {dirname, join, relative} from 'node:path';
import test from 'node:test';

const root = process.cwd();
const pagesRoot = join(root, 'src', 'pages');

function pageFiles(dir = pagesRoot) {
  return readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? pageFiles(full) : entry.name.endsWith('.astro') ? [full] : [];
  });
}
const h1Count = (source) => (source.match(/<h1[\s>]/g) || []).length;

// <h1> elements a page ships: its own plus those of the components it renders (one level, as the pages do).
function h1sOf(file) {
  const source = readFileSync(file, 'utf8');
  let total = h1Count(source);
  const parts = total ? ['page'] : [];
  for (const match of source.matchAll(/import\s+(\w+)\s+from\s+['"]([^'"]*components\/[^'"]+\.astro)['"]/g)) {
    const component = join(dirname(file), match[2]);
    if (!existsSync(component) || !new RegExp(`<${match[1]}[\\s/>]`).test(source)) continue;
    const count = h1Count(readFileSync(component, 'utf8'));
    if (count) { total += count; parts.push(`${match[1]}:${count}`); }
  }
  return {total, parts};
}

test('no page ships a second <h1> (A12 N4): a stacked second head is an <h2> inside the page', () => {
  const offenders = pageFiles()
    .map((file) => ({route: relative(pagesRoot, file).replaceAll('\\', '/'), ...h1sOf(file)}))
    .filter((entry) => entry.total > 1);
  assert.deepEqual(offenders, [], 'pages with more than one <h1> (page plus rendered components)');
});

test('the legacy-route hint and the chains panel head are sub-headings, not page heads', () => {
  for (const file of ['LegacyRouteFallback.astro', 'DaemonChains.astro']) {
    assert.equal(h1Count(readFileSync(join(root, 'src', 'components', file), 'utf8')), 0, file);
  }
});
