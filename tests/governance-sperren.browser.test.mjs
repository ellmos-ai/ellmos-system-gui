// T-20261203-409977992: Lock-Master pilot view on /governance/sperren.
// Real browser (Playwright), real built Astro page, injected /api/governance/locks answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync, readFileSync} from 'node:fs';
import {extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

import {sharedDist} from './fixtures/shared-dist.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const LOCKS_RESPONSE = {
  availability: 'available',
  source: 'lock_scan_cache',
  checked_at: '2026-12-06T03:00:00+00:00',
  scanned_at: '2026-12-06T02:59:00+00:00',
  count: 1,
  error: null,
  locks: [{name: 'LOCK.user.demo', scope: 'demo', type: 'user', status: 'active'}],
};

let dist, server, baseUrl, browser;
test.before(async () => {
  try {
    const {chromium} = await import('playwright-core');
    const executablePath = [
      process.env.EDGE_PATH,
      process.env.A12_BROWSER_EXECUTABLE,
      chromium.executablePath(),
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ].find(path => path && existsSync(path));
    if (!executablePath) return;
    browser = await chromium.launch({executablePath});
  } catch {
    return;
  }
  dist = await sharedDist(root);
  server = createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/' || path === '') path = '/index';
    const file = [join(dist, path), join(dist, path + '.html'), join(dist, path, 'index.html')]
      .find(f => existsSync(f) && extname(f));
    if (!file) {
      res.writeHead(404);
      return res.end('nicht gefunden');
    }
    res.writeHead(200, {'content-type': TYPES[extname(file)] || 'application/octet-stream'});
    res.end(readFileSync(file));
  }).listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  baseUrl = 'http://127.0.0.1:' + server.address().port;
});

test.after(async () => {
  await browser?.close();
  server?.close();
});

function serveStaticAndLocks(context) {
  return context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/governance/locks') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(LOCKS_RESPONSE),
      });
    }
    if (url.hostname === 'remote.example') {
      let path = decodeURIComponent(url.pathname);
      if (path === '/' || path === '') path = '/index';
      const file = [join(dist, path), join(dist, path + '.html'), join(dist, path, 'index.html')]
        .find(f => existsSync(f) && extname(f));
      if (!file) return route.fulfill({status: 404, body: 'nicht gefunden'});
      return route.fulfill({
        status: 200,
        contentType: TYPES[extname(file)] || 'application/octet-stream',
        body: readFileSync(file),
      });
    }
    if (url.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
}

test('sperren: loopback shows single Lock-Master full-view link and renders lock rows', async t => {
  if (!browser) return t.skip('kein Playwright-Browser installiert');
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  await serveStaticAndLocks(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(baseUrl + '/governance/sperren');
    await page.locator('#lock-master-card').waitFor();
    const links = await page.locator('#lock-master-card a').evaluateAll(nodes =>
      nodes.map(node => ({href: node.getAttribute('href'), text: node.textContent.trim()})),
    );
    assert.deepEqual(links, [{href: 'http://127.0.0.1:8095/', text: 'Vollansicht öffnen'}]);
    await page.locator('#gov-rows table').waitFor();
    assert.match(await page.locator('#gov-rows').textContent(), /LOCK\.user\.demo/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('sperren: non-loopback origin keeps Lock-Master full-view card hidden while reader stays active', async t => {
  if (!browser) return t.skip('kein Playwright-Browser installiert');
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  await serveStaticAndLocks(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('http://remote.example/governance/sperren');
    await page.locator('#gov-rows table').waitFor();
    assert.equal(await page.locator('#lock-master-card').count(), 0);
    assert.equal(await page.locator('#lock-master-local-view').count(), 1);
    assert.match(await page.locator('#gov-rows').textContent(), /LOCK\.user\.demo/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('sperren: disabled JavaScript keeps Lock-Master full-view template inert and reader markup intact', async t => {
  if (!browser) return t.skip('kein Playwright-Browser installiert');
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, javaScriptEnabled: false});
  const page = await context.newPage();
  try {
    await page.goto(baseUrl + '/governance/sperren');
    assert.equal(await page.locator('#lock-master-card').count(), 0);
    assert.equal(await page.locator('#lock-master-local-view').count(), 1);
    assert.equal(await page.locator('#gov-panel-reader').count(), 1);
  } finally {
    await context.close();
  }
});
