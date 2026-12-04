import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {renderWorkerTaskInventory, validateWorkerTaskInventory} from '../src/lib/worker-task-inventory.mjs';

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

test('Running refreshes the independent inventory on initial load and its existing refresh action', () => {
  const page = readFileSync(new URL('../src/pages/agenten/running.astro', import.meta.url), 'utf8');
  assert.match(page, /id="worker-task-inventory"[^>]+data-state="loading"/);
  assert.match(page, /fetch\('\/api\/system\/worker-queue', \{cache:'no-store', redirect:'error'\}\)/);
  assert.match(page, /async function loadBackgroundWorkers\(\) \{\s*const epoch = \+\+workerRefreshEpoch;\s*void refreshWorkerTaskInventory\(\);/);
  assert.match(page, /onclick="loadBackgroundWorkers\(\); loadCoreSlots\(\);"/);
});

test('page inventory read uses the optional same-origin GET contract', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/page-reads.v1.json', import.meta.url), 'utf8'));
  assert.ok(manifest.pages['/agenten/running'].some(entry => entry.method === 'GET'
    && entry.path === '/api/system/worker-queue' && entry.required === false));
});

test('503 refresh path renders unavailable and invalidates a prior successful snapshot', async () => {
  const page = readFileSync(new URL('../src/pages/agenten/running.astro', import.meta.url), 'utf8');
  const start = page.indexOf('async function refreshWorkerTaskInventory()');
  const end = page.indexOf('function renderWorkerSelectionPolicies(', start);
  const container = new Element('div');
  const context = {
    document: {...document, getElementById: () => container},
    workerTaskInventoryEpoch: 0,
    renderWorkerTaskInventory,
    fetch: async () => ({ok: false, status: 503}),
  };
  const refresh = vm.runInNewContext('(' + page.slice(start, end).trim() + ')', context);
  renderWorkerTaskInventory(document, container, inventory);
  await refresh();
  assert.equal(container.dataset.state, 'unavailable');
  assert.equal(container.textContent, 'Aufgabenübersicht nicht verfügbar');
});
