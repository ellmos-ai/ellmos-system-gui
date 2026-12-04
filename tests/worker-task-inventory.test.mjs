import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {installWorkerTaskInventoryBrowser, renderWorkerTaskInventory, validateWorkerTaskInventory} from '../src/lib/worker-task-inventory.mjs';

const inventory = {
  schema: 'bach.worker-task-inventory.v1',
  observed_at: '2026-12-04T18:00:00Z',
  open_total: 5,
  selector_candidates: 3,
  selector_pending: 2,
  selector_in_progress: 1,
  ticket_lease_markers: 1,
  review_entries: 1,
};

class Element {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.dataset = {}; this._text = ''; this.className = ''; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this._text = ''; this.children = [...children]; }
}

const document = {createElement: tagName => new Element(tagName)};

test('validates the exact task-inventory schema, UTC time and consistent nonnegative counts', () => {
  assert.deepEqual(validateWorkerTaskInventory(inventory), inventory);
  for (const invalid of [
    null,
    {...inventory, schema: 'bach.worker-queue.v1'},
    {...inventory, observed_at: '2026-12-04T18:00:00'},
    {...inventory, observed_at: '2026-02-31T18:00:00Z'},
    {...inventory, selector_candidates: -1},
    {...inventory, selector_candidates: 2, selector_pending: 2, selector_in_progress: 1},
    {...inventory, selector_in_progress: 0},
    {...inventory, open_total: 4},
    {...inventory, open_total: 6},
    {...inventory, review_entries: 1.5},
  ]) assert.equal(validateWorkerTaskInventory(invalid), null);
});

test('renders candidate and exclusion totals separately from status, with a clear handoff caveat', () => {
  const container = new Element('div');
  assert.equal(renderWorkerTaskInventory(document, container, inventory), true);
  assert.equal(container.dataset.state, 'available');
  assert.match(container.textContent, /3 Aufgaben in der Worker-Auswahl/);
  assert.match(container.textContent, /1 Ticket-Sperrmarker/);
  assert.match(container.textContent, /1 Prüfeintrag/);
  assert.match(container.textContent, /2 ausstehend, 1 als in Bearbeitung erfasst/);
  assert.match(container.textContent, /Konfiguration und einer gültigen Task-Sperre/);
  assert.deepEqual(container.children[0].children.map(node => node.dataset.inventoryCount),
    ['selector-candidates', 'ticket-lease-markers', 'review-entries']);
});

test('unavailable or invalid reads clear old counts instead of showing stale data', () => {
  const container = new Element('div');
  renderWorkerTaskInventory(document, container, inventory);
  assert.equal(renderWorkerTaskInventory(document, container, null), false);
  assert.equal(container.dataset.state, 'unavailable');
  assert.equal(container.children.length, 1);
  assert.equal(container.textContent, 'Aufgabenübersicht nicht verfügbar');
  renderWorkerTaskInventory(document, container, inventory);
  renderWorkerTaskInventory(document, container, {...inventory, schema: 'wrong'});
  assert.equal(container.dataset.state, 'unavailable');
  assert.equal(container.textContent, 'Aufgabenübersicht nicht verfügbar');
});

test('browser bridge refreshes via the processed module and clears values on HTTP failure', async () => {
  const container = new Element('div');
  const documentRef = {...document, getElementById: () => container};
  const windowRef = {};
  const responses = [
    {ok: true, json: async () => inventory},
    {ok: false, status: 503},
  ];
  const fetchCalls = [];
  installWorkerTaskInventoryBrowser({documentRef, windowRef, fetcher: async (...args) => {
    fetchCalls.push(args);
    return responses.shift();
  }});
  assert.equal(typeof windowRef.BachWorkerTaskInventory.refresh, 'function');
  await windowRef.BachWorkerTaskInventory.refresh();
  assert.equal(container.dataset.state, 'available');
  assert.match(container.textContent, /3 Aufgaben in der Worker-Auswahl/);
  await windowRef.BachWorkerTaskInventory.refresh();
  assert.equal(container.dataset.state, 'unavailable');
  assert.equal(container.textContent, 'Aufgabenübersicht nicht verfügbar');
  assert.equal(fetchCalls.length, 2);
  assert.deepEqual(fetchCalls[0], ['/api/system/worker-queue', {cache:'no-store', redirect:'error'}]);
});

test('refresh requested before the Astro module executes is delivered once on bridge install', async () => {
  const container = new Element('div');
  const windowRef = {BachWorkerTaskInventoryPending: true};
  let calls = 0;
  installWorkerTaskInventoryBrowser({documentRef: {...document, getElementById: () => container}, windowRef,
    fetcher: async () => { calls += 1; return {ok:true, json:async () => inventory}; }});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(windowRef.BachWorkerTaskInventoryPending, undefined);
  assert.equal(calls, 1);
  assert.equal(container.dataset.state, 'available');
});

test('Running uses the window bridge at initial refresh and manual refresh, outside the 6-second worker loop', () => {
  const page = readFileSync(new URL('../src/pages/agenten/running.astro', import.meta.url), 'utf8');
  assert.match(page, /id="worker-task-inventory"[^>]+data-state="loading"/);
  assert.match(page, /import \{installWorkerTaskInventoryBrowser\} from '\.\.\/\.\.\/lib\/worker-task-inventory\.mjs';[\s\S]*installWorkerTaskInventoryBrowser\(\);/);
  assert.match(page, /function refreshWorkerTaskInventory\(\) \{\s*const refresh = window\.BachWorkerTaskInventory\?\.refresh;[\s\S]*window\.BachWorkerTaskInventoryPending = true;/);
  const refreshAllStart = page.indexOf('async function refreshAll(');
  const refreshAll = page.slice(refreshAllStart, page.indexOf('let agentModalState', refreshAllStart));
  assert.match(refreshAll, /refreshWorkerTaskInventory\(\)/);
  assert.match(page, /onclick="loadBackgroundWorkers\(\); loadCoreSlots\(\); refreshWorkerTaskInventory\(\);"/);
  const workerLoaderStart = page.indexOf('async function loadBackgroundWorkers(');
  const workerLoader = page.slice(workerLoaderStart, page.indexOf('async function runWorkerAction(', workerLoaderStart));
  assert.doesNotMatch(workerLoader, /refreshWorkerTaskInventory/);
  assert.match(page, /setInterval\(loadBackgroundWorkers, 6000\)/);
});

test('page inventory read uses the optional same-origin GET contract', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/page-reads.v1.json', import.meta.url), 'utf8'));
  assert.ok(manifest.pages['/agenten/running'].some(entry => entry.method === 'GET'
    && entry.path === '/api/system/worker-queue' && entry.required === false));
});
