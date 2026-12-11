import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const page = readFileSync(new URL('src/pages/life.astro', root), 'utf8');

const healthStart = page.indexOf('<div class="tab-pane" id="pane-gesundheit">');
const healthEnd = page.indexOf('<!-- AGENDA & SCHWERPUNKTE -->', healthStart);
const healthPane = healthStart !== -1 && healthEnd !== -1 ? page.slice(healthStart, healthEnd) : '';

const financeStart = page.indexOf('<div class="tab-pane" id="pane-finanzen">');
const financeEnd = page.indexOf('<!-- TAB 6: LEBENSBEREICHE -->', financeStart);
const financePane = financeStart !== -1 && financeEnd !== -1 ? page.slice(financeStart, financeEnd) : '';

const wishStart = page.indexOf('let _financeWishlistLoaded = false;');
const wishEnd = page.indexOf('// ── TIMER ──', wishStart);
const wishAndHealthCode = wishStart !== -1 && wishEnd !== -1 ? page.slice(wishStart, wishEnd) : '';

test('Health and wishlist panes start unchecked and expose required elements', () => {
  assert.ok(healthPane.length > 0, 'pane-gesundheit should exist');
  assert.doesNotMatch(healthPane, /enthält nur geplante Funktionen/);
  assert.match(healthPane, /id="health-energy-summary"[^>]*data-source="unchecked"/);
  assert.match(financePane, /id="finance-wishlist"[^>]*data-source="unchecked"/);
  assert.ok(page.includes("if (tab === 'finanzen') loadFinanceWishlist();"));
  assert.ok(page.includes("if (tab === 'gesundheit') loadHealthSummary();"));
});

test('Health and wishlist loaders never log to console or assign innerHTML', () => {
  assert.ok(wishAndHealthCode.length > 0);
  assert.doesNotMatch(wishAndHealthCode, /console\.\w+\s*\(/);
  assert.doesNotMatch(wishAndHealthCode, /\.innerHTML\s*=/);
});

function createDomHarness(responses) {
  class Element {
    children = [];
    style = {};
    dataset = {};
    textContent = '';
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = [...nodes]; }
  }
  const elements = {
    'finance-wishlist': new Element(),
    'finance-wishlist-status': new Element(),
    'finance-wishlist-badge': new Element(),
    'health-energy-summary': new Element(),
    'health-provider-status': new Element(),
    'health-provider-badge': new Element(),
  };
  const context = vm.createContext({
    document: {
      getElementById: (id) => elements[id],
      createElement: () => new Element(),
    },
    lifeApiFetch: async () => ({ ok: true, json: async () => responses.shift() }),
  });
  vm.runInContext(wishAndHealthCode, context);
  return {
    elements,
    loadHealthSummary: context.loadHealthSummary,
    loadFinanceWishlist: context.loadFinanceWishlist,
  };
}

test('loadHealthSummary renders empty_configured, measured, and cloud_path_forbidden honestly', async () => {
  const { elements, loadHealthSummary } = createDomHarness([
    {
      schema: 'bach.life_overview.v1',
      health_energy: {
        status: 'ok',
        data_source: 'empty_configured',
        local_only: true,
        zero_pii: true,
        reason_code: 'health_store_not_created_yet',
        upcoming_exams_30d: 0,
        active_entries_count: 0,
        spoon_budget: null,
        last_recorded_at: null,
      },
    },
  ]);

  await loadHealthSummary();
  assert.equal(elements['health-energy-summary'].dataset.source, 'empty_configured');
  const emptyMetrics = elements['health-energy-summary'].children[0].children;
  assert.equal(emptyMetrics[1].children[1].textContent, '0');
  assert.equal(emptyMetrics[2].children[1].textContent, '0');
  assert.match(elements['health-provider-status'].textContent, /Der lokale Gesundheitsspeicher wurde noch nicht eingerichtet\./);
  assert.doesNotMatch(elements['health-provider-status'].textContent, /store\.db|MEDIZIN_STORE/);
  assert.match(elements['health-provider-status'].textContent, /\/medizin-daten/);

  const measuredHarness = createDomHarness([
    {
      schema: 'bach.life_overview.v1',
      health_energy: {
        status: 'ok',
        data_source: 'measured',
        local_only: true,
        zero_pii: true,
        upcoming_exams_30d: 2,
        active_entries_count: 3,
        spoon_budget: 7,
        last_recorded_at: '2026-12-02',
      },
    },
  ]);
  await measuredHarness.loadHealthSummary();
  assert.equal(measuredHarness.elements['health-energy-summary'].dataset.source, 'measured');
  const dl = measuredHarness.elements['health-energy-summary'].children[0];
  assert.equal(dl.children.length, 4);
  assert.equal(dl.children[0].children[0].textContent, 'Energie / Spoon-Budget (1–10)');
  assert.equal(dl.children[0].children[1].textContent, '7 / 10');
  assert.equal(dl.children[1].children[1].textContent, '2');
  assert.equal(dl.children[2].children[1].textContent, '3');
  assert.equal(dl.children[3].children[1].textContent, '2026-12-02');

  const cloudHarness = createDomHarness([
    {
      schema: 'bach.life_overview.v1',
      health_energy: {
        status: 'unavailable',
        data_source: 'unavailable',
        local_only: true,
        zero_pii: true,
        reason_code: 'cloud_path_forbidden',
      },
    },
  ]);
  await cloudHarness.loadHealthSummary();
  assert.equal(cloudHarness.elements['health-energy-summary'].dataset.source, 'unavailable');
  assert.match(cloudHarness.elements['health-provider-status'].textContent, /Cloud-Sync-Pfad/);
});

test('measured health counts distinguish unreported values from explicit zeroes', async () => {
  for (const [counts, expected] of [
    [{}, ['–', '–']],
    [{upcoming_exams_30d: null, active_entries_count: null}, ['–', '–']],
    [{upcoming_exams_30d: 0, active_entries_count: null}, ['0', '–']],
    [{upcoming_exams_30d: null, active_entries_count: 0}, ['–', '0']],
    [{upcoming_exams_30d: '0', active_entries_count: -1}, ['–', '–']],
  ]) {
    const {elements, loadHealthSummary} = createDomHarness([{
      schema: 'bach.life_overview.v1',
      health_energy: {status: 'ok', data_source: 'measured', local_only: true, zero_pii: true, ...counts},
    }]);
    await loadHealthSummary();
    const summary = elements['health-energy-summary'];
    assert.equal(summary.dataset.source, 'measured');
    const metrics = summary.children[0].children;
    assert.deepEqual([metrics[1].children[1].textContent, metrics[2].children[1].textContent], expected);
  }
});

test('loadFinanceWishlist renders measured wishlist items and empty state via textContent', async () => {
  const emptyHarness = createDomHarness([
    {
      schema: 'bach.financial_wishlist.v1',
      status: 'ok',
      data_source: 'measured',
      source_checked: true,
      summary: { total_count: 0 },
      items: [],
    },
  ]);
  await emptyHarness.loadFinanceWishlist();
  assert.equal(emptyHarness.elements['finance-wishlist'].dataset.source, 'measured');
  assert.match(emptyHarness.elements['finance-wishlist-status'].textContent, /Noch keine Konsumwünsche/);

  const filledHarness = createDomHarness([
    {
      schema: 'bach.financial_wishlist.v1',
      status: 'ok',
      data_source: 'measured',
      source_checked: true,
      summary: {
        total_count: 2,
        review_due_count: 1,
        active_saving_count: 1,
        total_saved_cents: 10_000,
        total_target_cents: 50_000,
        total_interest_saved_cents: 2_350,
      },
      items: [
        {
          id: 1,
          title: 'Monitor',
          status: 'review_due',
          days_remaining: 0,
          saved_cents: 0,
          price_cents: 20_000,
          monthly_rate_cents: 5_000,
          target_date: '2027-04-02',
          interest_saved_cents: 800,
        },
        {
          id: 2,
          title: 'Werkbank',
          status: 'saving',
          days_remaining: 0,
          saved_cents: 10_000,
          price_cents: 30_000,
          monthly_rate_cents: 10_000,
          target_date: '2027-02-02',
          interest_saved_cents: 1_550,
        },
      ],
    },
  ]);
  await filledHarness.loadFinanceWishlist();
  const box = filledHarness.elements['finance-wishlist'];
  assert.equal(box.dataset.source, 'measured');
  assert.equal(box.children.length, 2);
  const rows = box.children[1].children[1].children;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].children[1].textContent, 'Prüffällig: Willst du es immer noch?');
  assert.equal(rows[1].children[1].textContent, 'Ansparen');
});
