import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readTab, registryQuery, effectiveQuery, describeFailure, ageLabel, viewState, writerNotice, nextTabIndex, decisionsView, classifyBody,
  parseLocks, parseStatus, parseDecisions, parsePolicies, parseRegistry, parseEffective, parsePolarisStatus} from '../src/lib/governance-readers.mjs';
import {renderPolarisStatus, loadStatus} from '../src/scripts/governance-reader.mjs';

// Synthetic fixtures. Field names are copied from the BACH handlers at c71e4605 (system/ prefix omitted):
// gui/api/unified_api.py:1044-1128, gui/api/governance_registry.py:18-28,
// hub/_services/policy_registry_adapter.py:54-108 (pointer() and observe()).
const entry = (over = {}) => ({id: 'synthetic.policy.one', kind: 'policy', title: 'Synthetic policy', scope: 'global',
  version: '1', privacy: 'public', status: 'active', adoption: 'adopted', priority: 5, precedence: 1,
  source: {type: 'local-pointer', label: 'synthetic.policy.one'}, source_sha256: 'a'.repeat(64),
  source_state: 'ok', source_verified: true, enforcement_verified: false, ...over});
// adapter observe() result shape: policy_registry_adapter.py:84-97
const registry = (entries = [entry()], extra = {}) => ({schema: 'bach.policy-registry.v1', availability: 'available',
  observed_at: '2026-10-10T12:00:00+00:00', source: 'policy-registry',
  provider: {id: 'policy-registry', version: '0.2.4', source_commit: 'c'.repeat(40), repository: 'https://example.invalid/r', verified: true},
  registry_version: 'b'.repeat(64), read_only: true, enforcement_verified: false, entries, count: entries.length,
  // adapter line 92: bool(entries) and all(state == 'ok' and a declared hash value)
  source_verification_complete: entries.length > 0 && entries.every(e => e.source_state === 'ok' && !!e.source_sha256),
  decision_writer: {id: 'decision-clicker', available: false, reason: 'separate_explicit_adoption_required'}, ...extra});

test('tab is read from the query and defaults to status', () => {
  assert.equal(readTab('?tab=locks'), 'locks');
  assert.equal(readTab('?tab=effective&scope=x'), 'effective');
  assert.equal(readTab('?tab=evil'), 'status');
  assert.equal(readTab(''), 'status');
});

test('registry and effective queries mirror the handler parameters and limits (governance_registry.py:18-28)', () => {
  assert.equal(registryQuery({scope: ' a ', consumer: '', query: 'q', kind: 'rule'}).toString(), 'scope=a&query=q&kind=rule');
  assert.throws(() => registryQuery({kind: 'bogus'}), /kind/);
  assert.throws(() => registryQuery({scope: 'x'.repeat(257)}), /scope/);
  assert.throws(() => registryQuery({query: 'x'.repeat(513)}), /query/);
  assert.throws(() => effectiveQuery({scope: ' '}), /scope/);
  assert.equal(effectiveQuery({scope: 'g', consumer: 'c', kind: 'rule'}).toString(), 'scope=g&consumer=c');
});

test('locks: /api/governance/locks fields (unified_api.py:1103-1110, rows from :106-150)', () => {
  const model = parseLocks({locks: [{name: 'LOCK.txt', scope: 'all', type: 'lock', status: 'active'}], count: 1,
    availability: 'available', source: 'lock_scan_cache', checked_at: '2026-10-10T12:00:00+00:00',
    scanned_at: '2026-10-10T11:55:00+00:00', error: null});
  assert.equal(model.count, 1);
  assert.equal(model.rows[0].name, 'LOCK.txt');
  assert.equal(model.scannedAt, '2026-10-10T11:55:00+00:00');
  assert.equal(model.schema, null);
  assert.equal(viewState(model), 'ok');
});

test('locks: missing, stale and empty scans stay distinguishable', () => {
  const base = {locks: [], availability: 'unavailable', source: 'lock_scan_cache', checked_at: '2026-10-10T12:00:00+00:00',
    scanned_at: null, count: null, error: 'lock_cache_missing'};
  assert.equal(viewState(parseLocks(base)), 'unavailable');
  assert.equal(viewState(parseLocks({...base, availability: 'stale', error: 'lock_cache_stale'})), 'stale');
  assert.equal(viewState(parseLocks({...base, availability: 'available', count: 0, error: null})), 'empty');
  assert.equal(parseLocks(base).count, null);
});

test('status: fields of /api/governance/status (unified_api.py:1044-1063)', () => {
  const model = parseStatus({status: 'observed', timestamp: '2026-10-10T12:00:00+00:00', source: 'lock_scan_cache',
    availability: 'available', scanned_at: '2026-10-10T11:59:00+00:00', error: null,
    recent_decisions: [entry({id: 'd1', kind: 'decision'})], active_locks: [{name: 'LOCK.txt', scope: 'all', type: 'lock', status: 'active'}],
    lock_count: 1, policies: [entry()], policies_availability: 'available', policies_reason: null,
    policy_source: 'policy-registry', enforcement_verified: false});
  assert.equal(model.lockCount, 1);
  assert.equal(model.decisions[0].id, 'd1');
  assert.equal(model.enforcementVerified, false);
});

test('status: a missing list is unknown (null), an empty list is a real answer (unified_api.py:1054-1063)', () => {
  const base = {status: 'observed', timestamp: '2026-10-10T12:00:00+00:00', source: 'lock_scan_cache', availability: 'available',
    scanned_at: null, error: null, active_locks: [], lock_count: 0, policy_source: 'policy-registry', enforcement_verified: false};
  const missing = parseStatus(base);
  assert.equal(missing.decisions, null);
  assert.equal(missing.policies, null);
  const empty = parseStatus({...base, recent_decisions: [], policies: []});
  assert.deepEqual(empty.decisions, []);
  assert.deepEqual(empty.policies, []);
  assert.throws(() => parseStatus({...base, active_locks: undefined}), /status/);
});

test('source_verification_complete needs a non-empty list AND every entry verified (adapter :92)', () => {
  assert.equal(parseRegistry(registry([entry({id: 'a'}), entry({id: 'b'})])).sourceVerificationComplete, true);
  assert.equal(parseRegistry(registry([entry({id: 'a'}), entry({id: 'b', source_state: 'missing'})])).sourceVerificationComplete, false);
  assert.equal(parseRegistry(registry([entry({id: 'a'}), entry({id: 'b', source_sha256: null})])).sourceVerificationComplete, false);
  assert.equal(parseRegistry(registry([])).sourceVerificationComplete, false);
});

test('read_only is unknown (null) when the response does not carry the field', () => {
  assert.equal(parseRegistry(registry()).readOnly, true);
  assert.equal(parseRegistry(registry([entry()], {read_only: false})).readOnly, false);
  const {read_only, ...without} = registry();
  assert.equal(parseRegistry(without).readOnly, null);
});

test('status decisions: unavailable registry is unknown, empty only with an available registry (unified_api.py:1051-1058)', () => {
  const base = {status: 'observed', timestamp: '2026-10-10T12:00:00+00:00', source: 'lock_scan_cache', availability: 'available',
    scanned_at: null, error: null, active_locks: [], lock_count: 0, recent_decisions: [], policies: [],
    policies_availability: 'unavailable', policies_reason: 'policy_provider_not_configured', enforcement_verified: false};
  const unavailable = decisionsView(parseStatus(base));
  assert.equal(unavailable.state, 'unknown');
  assert.match(unavailable.label, /Registry nicht verfügbar.*policy_provider_not_configured/);
  assert.equal(decisionsView(parseStatus({...base, policies_availability: 'available'})).state, 'empty');
  assert.equal(decisionsView(parseStatus({...base, policies_availability: 'available'})).label, 'Keine Registerdateien gefunden');
  const withEntries = decisionsView(parseStatus({...base, policies_availability: 'available', recent_decisions: [entry({id: 'd', kind: 'decision'})]}));
  assert.equal(withEntries.state, 'list');
  const {recent_decisions, ...missing} = base;
  assert.equal(decisionsView(parseStatus({...missing, policies_availability: 'available'})).state, 'unknown');
  assert.equal(decisionsView(parseStatus({...base, policies_availability: undefined})).state, 'unknown');
});

test('response bodies: empty, invalid JSON and JSON null are three different problems', () => {
  assert.equal(classifyBody('').kind, 'empty');
  assert.equal(classifyBody('  \n ').kind, 'empty');
  assert.equal(classifyBody(undefined).kind, 'empty');
  assert.equal(classifyBody('{oops').kind, 'invalid');
  assert.equal(classifyBody('null').kind, 'null');
  assert.deepEqual(classifyBody('{"a":1}'), {kind: 'ok', value: {a: 1}});
  assert.deepEqual(classifyBody('[]'), {kind: 'ok', value: []});
});

test('arrow-key tab movement wraps and ignores other keys', () => {
  assert.equal(nextTabIndex('ArrowRight', 5, 6), 0);
  assert.equal(nextTabIndex('ArrowLeft', 0, 6), 5);
  assert.equal(nextTabIndex('Home', 3, 6), 0);
  assert.equal(nextTabIndex('End', 3, 6), 5);
  assert.equal(nextTabIndex('a', 3, 6), null);
  assert.equal(nextTabIndex('ArrowRight', -1, 6), null);
});

test('registry: pointer fields incl. missing ones become null, never invented (policy_registry_adapter.py:54-67)', () => {
  const model = parseRegistry(registry([entry({valid_from: undefined, supersedes: undefined})]));
  const row = model.rows[0];
  assert.equal(row.validFrom, null);
  assert.equal(row.supersedes, null);
  assert.equal(row.sourceVerified, true);
  assert.equal(row.enforcementVerified, false);
  assert.equal(model.version, '0.2.4');
  assert.equal(model.schema, 'bach.policy-registry.v1');
  assert.equal(model.readOnly, true);
  assert.equal(model.enforcementVerified, false);
});

test('consumers are never in the handler projection, so the gap is reported (#2026; adapter pointer() allowlist :54-55)', () => {
  assert.equal(parseRegistry(registry()).consumersProjected, false);
  assert.equal(parseRegistry(registry([])).consumersProjected, false);
});

test('writer notice reflects decision_writer.available=false and its reason (policy_registry_adapter.py:95-96)', () => {
  const text = writerNotice(parseRegistry(registry()));
  assert.match(text, /Writer nicht angebunden/);
  assert.match(text, /separate_explicit_adoption_required/);
  assert.match(writerNotice(parseRegistry(registry([entry()], {decision_writer: undefined}))), /unbekannt/);
});

test('decisions and policies use the handler selection lists (unified_api.py:1113-1128)', () => {
  const all = [entry({id: 'p', kind: 'policy'}), entry({id: 'd', kind: 'decision'})];
  // /decisions calls read_registry(kind="decision"): entries is already filtered (unified_api.py:1117).
  const decisions = parseDecisions({...registry([all[1]]), decisions: [all[1]]});
  assert.deepEqual(decisions.rows.map(r => r.id), ['d']);
  assert.deepEqual(decisions.rows.map(r => r.kind), ['decision']);
  // /policies rewrites "count" to the filtered length and adds name/desc/enforcement.
  const policies = parsePolicies({...registry(all), policies: [{...all[0], name: 'Synthetic policy', desc: 'x', enforcement: 'unverified'}], count: 1});
  assert.deepEqual(policies.rows.map(r => r.id), ['p']);
  assert.equal(policies.count, 1);
  assert.throws(() => parsePolicies(registry(all)), /policies/);
});

test('effective: selected is a single resolution and is kept apart from entries (adapter :98-108)', () => {
  const body = registry([entry({id: 'a'}), entry({id: 'b'})], {effective: {status: 'resolved', reason: 'highest_precedence',
    selected: entry({id: 'a'}), candidate_ids: ['a', 'b'], interaction_mode: 'ask', interaction_source: 'global',
    governance_binding: null, external_effect_gates: null}});
  const model = parseEffective(body);
  assert.equal(model.effective.selected.id, 'a');
  assert.deepEqual(model.effective.candidateIds, ['a', 'b']);
  assert.equal(model.rows.length, 2);
  assert.equal(model.effective.governanceBinding, null);
  const none = parseEffective(registry([], {effective: {status: 'none', reason: 'no_match', selected: null, candidate_ids: []}}));
  assert.equal(none.effective.selected, null);
  assert.equal(viewState(none), 'empty');
  assert.throws(() => parseEffective(registry()), /effective/);
});

test('effective: absent selected / candidate_ids is a contract error, null and [] are real answers (adapter :98-108)', () => {
  const eff = {status: 'none', reason: 'no_match', selected: null, candidate_ids: []};
  assert.equal(parseEffective(registry([], {effective: eff})).effective.selected, null);
  assert.deepEqual(parseEffective(registry([], {effective: eff})).effective.candidateIds, []);
  const {selected, ...noSelected} = eff;
  assert.throws(() => parseEffective(registry([], {effective: noSelected})), /selected/);
  const {candidate_ids, ...noCandidates} = eff;
  assert.throws(() => parseEffective(registry([], {effective: noCandidates})), /candidate_ids/);
  assert.throws(() => parseEffective(registry([], {effective: {...eff, selected: 'x'}})), /selected/);
  assert.throws(() => parseEffective(registry([], {effective: {...eff, candidate_ids: 'a'}})), /candidate_ids/);
  assert.throws(() => parseEffective(registry([], {effective: {...eff, candidate_ids: [42]}})), /candidate_ids/);
  assert.throws(() => parseEffective(registry([], {effective: {...eff, candidate_ids: ['a', null]}})), /candidate_ids/);
  assert.equal(parseEffective(registry([], {effective: eff})).sourceVerificationComplete, false);
});

test('contract violations throw instead of showing partial data', () => {
  assert.throws(() => parseRegistry({}), /Governance-Vertrag/);
  assert.throws(() => parseRegistry(registry([{kind: 'policy'}])), /ohne id/);
  assert.throws(() => parseLocks({availability: 'available'}), /locks/);
  assert.throws(() => parseLocks({availability: 'available', locks: [{scope: 'x'}]}), /name/);
});

test('failures: 401, 404, 409, 503 and network errors are distinguishable (governance_registry.py:9-15; auth gate)', () => {
  assert.equal(describeFailure(401, {error: 'Geräteanmeldung erforderlich'}).state, 'auth');
  assert.equal(describeFailure(403, null).state, 'auth');
  assert.equal(describeFailure(404, null).state, 'route');
  assert.equal(describeFailure(409, {detail: 'policy_registry_changed_during_read'}).state, 'changed');
  const unavailable = describeFailure(503, {detail: 'policy_provider_not_configured'});
  assert.equal(unavailable.state, 'unavailable');
  assert.equal(unavailable.detail, 'policy_provider_not_configured');
  assert.equal(describeFailure(0, null).state, 'network');
  assert.equal(describeFailure(500, null).state, 'error');
});

test('age labels never invent a time', () => {
  const now = Date.parse('2026-10-10T12:00:00Z');
  assert.equal(ageLabel(null, now), 'unbekannt');
  assert.equal(ageLabel('garbage', now), 'unbekannt');
  assert.equal(ageLabel('2026-10-10T11:50:00Z', now), 'vor 10 Min.');
  assert.equal(ageLabel('2026-10-10T09:00:00Z', now), 'vor 3 Std.');
  assert.match(ageLabel('2026-10-10T13:00:00Z', now), /Zukunft/);
  assert.equal(ageLabel('2026-10-10T12:00:30Z', now), 'Zeitstempel in der Zukunft');
  assert.equal(ageLabel('2026-10-10T12:00:01Z', now), 'Zeitstempel in der Zukunft');
  assert.equal(ageLabel('2026-10-10T12:00:00Z', now), 'vor weniger als 1 Min.');
  assert.equal(ageLabel(new Date(now + 1).toISOString(), now), 'Zeitstempel in der Zukunft'); // -1 ms, checked before rounding
  assert.equal(ageLabel(new Date(now - 1).toISOString(), now), 'vor weniger als 1 Min.');
});

test('the governance rules page wires tabs, keeps the old view and offers no approval control', () => {
  const page = readFileSync(new URL('../src/pages/governance/regeln.astro', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/scripts/governance-reader.mjs', import.meta.url), 'utf8');
  assert.match(page, /role="tablist"/);
  for (const tab of ['status', 'decisions', 'policies', 'registry', 'effective'])
    assert.match(page, new RegExp('href="/governance/regeln\\?tab=' + tab + '"'));
  assert.match(page, /governance-readers\.mjs/);
  assert.match(page, /\/api\/governance\/status/);
  assert.match(page, /parseStatus/);
  assert.doesNotMatch(page, /loadGovernanceStatus/);
  assert.match(page, /nextTabIndex/);
  assert.match(page, /decisionsView/);
  assert.match(page, /classifyBody/);
  assert.match(page, /parsePolarisStatus/);
  assert.match(page, /describePolarisWriteConflict/);
  assert.match(page, /id="polaris-status-panel"/);
  for (const id of ['polaris-status-badge', 'polaris-held', 'polaris-holder', 'polaris-fence', 'polaris-journal-open', 'polaris-last-rebaseline', 'polaris-conflict-hint'])
    assert.ok(page.includes(`id="${id}"`) || page.includes(`'${id}'`), id);
  assert.doesNotMatch(page, /Zugriff: nur lesend/);
  assert.doesNotMatch(page, /method:\s*['"](POST|PUT|PATCH|DELETE)/);
  assert.doesNotMatch(page, /Freigeben|Approve/i);
  const nav = JSON.parse(readFileSync(new URL('../src/config/nav_config.json', import.meta.url), 'utf8'));
  assert.ok(JSON.stringify(nav).includes('/governance/sperren'));
});

test('decision panel renders Polaris status (holder, fence, held, journal_open, last_rebaseline) and 409 Kein Stern notice (#2134)', async () => {
  const baseStatus = {
    status: 'observed', timestamp: '2026-12-02T03:00:00Z', source: 'lock_scan_cache',
    availability: 'available', scanned_at: null, error: null,
    active_locks: [], lock_count: 0, policy_source: 'policy-registry', enforcement_verified: false,
  };
  assert.equal(parseStatus(baseStatus).polaris, null);
  for (const bad of ['unavailable', [], true, 42]) {
    assert.throws(() => parseStatus({...baseStatus, polaris: bad}), /polaris/);
    assert.throws(() => parseStatus({...baseStatus, star: bad}), /polaris/);
  }
  const withPolaris = parseStatus({
    ...baseStatus,
    polaris: {held: true, holder: 'worker@mac-studio', fence: 9, journal_open: false, last_rebaseline: '2026-12-02T02:55:00Z'},
  });
  assert.equal(withPolaris.polaris.holder, 'worker@mac-studio');
  assert.equal(withPolaris.polaris.fence, 9);

  const ids = [
    'governance-status-badge', 'locks-count-badge', 'decisions-count-badge', 'locks-list', 'gov-status-meta', 'decisions-list',
    'polaris-status-badge', 'polaris-held', 'polaris-holder', 'polaris-fence', 'polaris-journal-open', 'polaris-last-rebaseline', 'polaris-conflict-hint',
  ];
  const nodes = Object.fromEntries(ids.map(id => [id, {textContent: '', replaceChildren() {}, querySelector: () => null}]));
  const getEl = id => nodes[id] ?? null;

  renderPolarisStatus(withPolaris.polaris, getEl);
  assert.match(nodes['polaris-status-badge'].textContent, /Polaris-Stern gehalten.*Fence 9/);
  assert.match(nodes['polaris-held'].textContent, /^Ja/);
  assert.equal(nodes['polaris-holder'].textContent, 'worker@mac-studio');
  assert.equal(nodes['polaris-fence'].textContent, '9');
  assert.equal(nodes['polaris-journal-open'].textContent, 'Nein');
  assert.match(nodes['polaris-last-rebaseline'].textContent, /^2026-12-02T02:55:00Z/);

  // When `held: false`, local `worker` is NOT the active lease holder -> holder must render as `unbekannt`.
  renderPolarisStatus(parsePolarisStatus({held: false, worker: 'clicker@asus', fence: 10, journal_open: true}), getEl);
  assert.match(nodes['polaris-status-badge'].textContent, /Kein Polaris-Stern gehalten/);
  assert.match(nodes['polaris-held'].textContent, /^Nein/);
  assert.equal(nodes['polaris-holder'].textContent, 'unbekannt');
  assert.match(nodes['polaris-journal-open'].textContent, /^Ja/);
  assert.match(nodes['polaris-conflict-hint'].textContent, /409 Kein Stern.*Journal/);

  // Stateless star.describe() without `held` renders `unbekannt` and passive read-only hint (no simulated `Nein`).
  renderPolarisStatus(parsePolarisStatus({star: {available: true, kind: 'local', resource: 'decisions-chain', worker: 'writer@local'}}), getEl);
  assert.match(nodes['polaris-status-badge'].textContent, /unbekannt/);
  assert.equal(nodes['polaris-held'].textContent, 'unbekannt');
  assert.equal(nodes['polaris-holder'].textContent, 'unbekannt');
  assert.match(nodes['polaris-conflict-hint'].textContent, /^Kein eigener Schreibpfad:/);

  // Passive null/absent polaris keeps passive read-only hint instead of claiming a write failed.
  renderPolarisStatus(null, getEl);
  assert.match(nodes['polaris-status-badge'].textContent, /Polaris-Status unbekannt/);
  assert.equal(nodes['polaris-holder'].textContent, 'unbekannt');
  assert.match(nodes['polaris-conflict-hint'].textContent, /^Kein eigener Schreibpfad:/);

  // Malformed truthy non-object `body.polaris` in loadStatus() is caught cleanly without unhandled rejection.
  await loadStatus(
    async () => ({ok: true, status: 200, text: async () => JSON.stringify({...baseStatus, polaris: 'unavailable'})}),
    getEl,
  );
  assert.match(nodes['governance-status-badge'].textContent, /Governance-Vertrag verletzt: \/polaris/);
  assert.match(nodes['polaris-status-badge'].textContent, /Polaris-Status unbekannt/);
  assert.match(nodes['polaris-conflict-hint'].textContent, /^Kein eigener Schreibpfad:/);
});
