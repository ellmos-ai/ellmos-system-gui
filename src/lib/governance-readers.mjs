// Read-only governance views (#2014). Every field name comes from the BACH handlers
// (unified_api.py:1044-1128, governance_registry.py:18-28, policy_registry_adapter.py:68-115).
// Missing values stay null so the page can print "unbekannt"; nothing is simulated.
export const TABS = ['status', 'locks', 'decisions', 'policies', 'registry', 'effective'];
export const KINDS = ['policy', 'rule', 'decision', 'evidence', 'decision-candidate'];
export const LIMITS = {scope: 256, consumer: 256, query: 512};
const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

export function readTab(search = '') {
  const tab = new URLSearchParams(search).get('tab');
  return TABS.includes(tab) ? tab : 'status';
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export function isLocalLockMasterOrigin(locationLike) {
  if (!locationLike || typeof locationLike !== 'object') return false;
  const {hostname, protocol} = locationLike;
  if (typeof hostname !== 'string' || typeof protocol !== 'string') return false;
  return LOOPBACK_HOSTS.has(hostname.toLowerCase()) && (protocol === 'http:' || protocol === 'https:');
}

export function registryQuery(filters = {}) {
  const query = new URLSearchParams();
  for (const key of ['scope', 'consumer', 'query']) {
    const value = text(filters[key]);
    if (value) {
      if ([...value].length > LIMITS[key]) throw new Error(key + ' ist zu lang (max. ' + LIMITS[key] + ').');
      query.set(key, value);
    }
  }
  if (filters.kind) {
    if (!KINDS.includes(filters.kind)) throw new Error('kind ungültig.');
    query.set('kind', filters.kind);
  }
  return query;
}

export function effectiveQuery(filters = {}) {
  if (!text(filters.scope)) throw new Error('Für die Auflösung ist ein scope erforderlich.');
  return registryQuery({...filters, kind: undefined});
}

// Classifies a failed or malformed response. The auth gate answers 401 for every /api path,
// so a 401 says nothing about the route itself.
export const PUBLIC_UNAVAILABLE_CODES = new Set([
  'policy_provider_not_configured', 'policy_provider_provenance_mismatch',
  'policy_provider_import_mismatch', 'policy_provider_unavailable',
  'policy_registry_missing', 'policy_registry_too_large', 'policy_registry_read_failed',
]);
export function describeFailure(status, body) {
  const candidate = text(body?.detail) || text(body?.error);
  // Public codes only. Never print a provider exception or an arbitrary diagnostic.
  const detail = status === 503 && PUBLIC_UNAVAILABLE_CODES.has(candidate) ? candidate : null;
  if (status === 401 || status === 403) return {state:'auth', label:'Geräteanmeldung fehlt oder ungültig (HTTP ' + status + ')', detail:null};
  if (status === 404) return {state:'route', label:'Endpunkt am Backend nicht vorhanden (HTTP 404)', detail:null};
  if (status === 409) return candidate === 'policy_registry_changed_during_read'
    ? {state:'changed', label:'Registry änderte sich während des Lesens (HTTP 409)', detail:candidate}
    : {state:'conflict', label:'Lesekonflikt (HTTP 409)', detail:null};
  if (status === 503) return {state:'unavailable', label:'Quelle nicht verfügbar (HTTP 503)', detail};
  if (status === 0) return {state:'network', label:'Backend nicht erreichbar', detail:null};
  return {state:'error', label:'Fehler (HTTP ' + status + ')', detail:null};
}

export function ageLabel(iso, now = Date.now()) {
  const stamp = typeof iso === 'string' ? Date.parse(iso) : NaN;
  if (Number.isNaN(stamp)) return 'unbekannt';
  const deltaMs = now - stamp;
  if (deltaMs < 0) return 'Zeitstempel in der Zukunft'; // before rounding: -1 ms is already the future
  const seconds = Math.round(deltaMs / 1000);
  if (seconds < 60) return 'vor weniger als 1 Min.';
  if (seconds < 3600) return 'vor ' + Math.round(seconds / 60) + ' Min.';
  if (seconds < 86400) return 'vor ' + Math.round(seconds / 3600) + ' Std.';
  return 'vor ' + Math.round(seconds / 86400) + ' Tagen';
}

function fail(what) { throw new Error('Governance-Vertrag verletzt: ' + what); }

function lockRows(list) {
  if (!Array.isArray(list)) fail('locks ist keine Liste');
  return list.map(item => {
    if (!isObject(item) || !text(item.name)) fail('Lock ohne name');
    return {name: item.name, scope: text(item.scope), type: text(item.type), status: text(item.status)};
  });
}

// GET /api/governance/locks (unified_api.py:1103-1110)
export function parseLocks(body) {
  if (!isObject(body) || !text(body.availability) || !('locks' in body)) fail('/locks');
  return {
    kind: 'locks', availability: body.availability, source: text(body.source), error: text(body.error),
    observedAt: text(body.checked_at), scannedAt: text(body.scanned_at), schema: null, version: null,
    count: Number.isInteger(body.count) ? body.count : null, rows: lockRows(body.locks),
  };
}

// GET /api/governance/status (unified_api.py:1044-1063)
export function parseStatus(body) {
  if (!isObject(body) || !text(body.availability) || !Array.isArray(body.active_locks)) fail('/status');
  if (body.polaris !== undefined && body.polaris !== null && !isObject(body.polaris)) fail('/polaris');
  if (body.star !== undefined && body.star !== null && !isObject(body.star)) fail('/polaris');
  const polarisPayload = isObject(body.polaris) ? body.polaris : (isObject(body.star) ? body.star : null);
  return {
    kind: 'status', availability: body.availability, source: text(body.source), error: text(body.error),
    observedAt: text(body.timestamp), scannedAt: text(body.scanned_at), schema: null, version: null,
    lockCount: Number.isInteger(body.lock_count) ? body.lock_count : null, locks: lockRows(body.active_locks),
    // A missing list is unknown (null), an empty list is a real answer.
    decisions: Array.isArray(body.recent_decisions) ? body.recent_decisions.map(registryEntry) : null,
    policies: Array.isArray(body.policies) ? body.policies.map(registryEntry) : null,
    policiesAvailability: text(body.policies_availability), policiesReason: text(body.policies_reason),
    enforcementVerified: body.enforcement_verified === true,
    polaris: polarisPayload ? parsePolarisStatus(polarisPayload) : null,
  };
}

// Entry projection: policy_registry_adapter.py:54-67 (pointer()). "consumers" is NOT projected.
function registryEntry(entry) {
  if (!isObject(entry) || !text(entry.id) || !text(entry.kind)) fail('Registry-Eintrag ohne id/kind');
  const pick = key => entry[key] === undefined || entry[key] === '' ? null : entry[key];
  return {
    raw: entry,
    id: entry.id, kind: entry.kind, title: text(entry.title) || text(entry.name),
    scope: pick('scope'), version: pick('version'), privacy: pick('privacy'), status: pick('status'),
    adoption: pick('adoption'), priority: pick('priority'), precedence: pick('precedence'),
    validFrom: pick('valid_from'), validUntil: pick('valid_until'),
    supersedes: pick('supersedes'), supersededBy: pick('superseded_by'),
    sourceLabel: text(entry.source?.label), sourceType: text(entry.source?.type),
    sourceState: text(entry.source_state), sourceVerified: entry.source_verified === true,
    sourceSha256: text(entry.source_sha256), enforcementVerified: entry.enforcement_verified === true,
    hasConsumers: Object.prototype.hasOwnProperty.call(entry, 'consumers'),
    consumers: Array.isArray(entry.consumers) ? entry.consumers.filter(c => typeof c === 'string') : null,
    appliesToAllAgents: typeof entry.applies_to_all_agents === 'boolean' ? entry.applies_to_all_agents : null,
    enforcementStatus: text(entry.enforcement_status),
    valueKind: text(entry.value_kind),
  };
}

function registryMeta(body, kind, listKey = 'entries') {
  if (!isObject(body) || !text(body.availability) || !Array.isArray(body.entries) || !Array.isArray(body[listKey])) fail('/' + kind);
  const writer = isObject(body.decision_writer) ? body.decision_writer : null;
  return {
    raw: body,
    kind, availability: body.availability, source: text(body.source), error: null,
    observedAt: text(body.observed_at), scannedAt: null, schema: text(body.schema),
    version: text(body.provider?.version), providerId: text(body.provider?.id),
    providerCommit: text(body.provider?.source_commit), providerVerified: body.provider?.verified === true,
    registryVersion: text(body.registry_version), readOnly: typeof body.read_only === 'boolean' ? body.read_only : null,
    enforcementVerified: body.enforcement_verified === true,
    sourceVerificationComplete: body.source_verification_complete === true,
    count: Number.isInteger(body.count) ? body.count : null,
    rows: body[listKey].map(registryEntry),
    writer: writer ? {id: text(writer.id), available: writer.available === true, reason: text(writer.reason)} : null,
    // The registry projection carries no consumers; per-agent validity is not derivable (#2026).
    consumersProjected: body.entries.some(entry => isObject(entry) && 'consumers' in entry),
  };
}

// GET /api/governance/decisions and /policies spread the registry result (unified_api.py:1113-1128).
// The list keys "decisions"/"policies" carry the handler's own selection; "entries" holds the unfiltered registry.
export const parseDecisions = body => registryMeta(body, 'decisions', 'decisions');
export const parsePolicies = body => registryMeta(body, 'policies', 'policies');
// GET /api/governance/policy-registry (governance_registry.py:18-22)
export const parseRegistry = body => registryMeta(body, 'registry');

// GET /api/governance/effective-policy (governance_registry.py:25-28; adapter lines 98-108).
// effective.selected is a single resolution, never the complete effective rule set.
export function parseEffective(body) {
  const meta = registryMeta(body, 'effective');
  const eff = body.effective;
  if (!isObject(eff)) fail('effective fehlt');
  // adapter lines 98-108 always send both keys: null / [] are real answers, absence is a contract error.
  if (!('selected' in eff) || !(eff.selected === null || isObject(eff.selected))) fail('effective.selected fehlt oder hat falschen Typ');
  if (!Array.isArray(eff.candidate_ids) || eff.candidate_ids.some(id => typeof id !== 'string'))
    fail('effective.candidate_ids fehlt oder enthält Nicht-Strings');
  return {
    ...meta,
    effective: {
      raw: eff,
      status: text(eff.status), reason: text(eff.reason),
      selected: eff.selected ? registryEntry(eff.selected) : null,
      candidateIds: eff.candidate_ids,
      interactionMode: text(eff.interaction_mode), interactionSource: text(eff.interaction_source),
      governanceBinding: eff.governance_binding ?? null, externalEffectGates: eff.external_effect_gates ?? null,
    },
  };
}

// Display state shared by all tabs: empty vs unknown vs ok are distinguishable.
export function viewState(model) {
  if (model.availability !== 'available') return model.availability === 'stale' ? 'stale' : 'unavailable';
  const rows = model.kind === 'status' ? model.locks : model.rows;
  return rows.length ? 'ok' : 'empty';
}

// Decision list of the status tab. The handler (unified_api.py:1051-1058) returns an empty list
// when the registry is unavailable, so "empty" is only meaningful with an available registry.
export function decisionsView(status) {
  if (status.decisions === null) return {state: 'unknown', label: 'Entscheidungsliste unbekannt (Feld recent_decisions fehlt)'};
  if (status.policiesAvailability !== 'available')
    return {state: 'unknown', label: 'Entscheidungen unbekannt (Registry nicht verfügbar' +
      (status.policiesReason ? ': ' + status.policiesReason : '') + ')'};
  if (!status.decisions.length) return {state: 'empty', label: 'Keine Registerdateien gefunden'};
  return {state: 'list', label: status.decisions.length + ' Registerdateien; offener Status nicht geprüft'};
}

// Empty body, invalid JSON and JSON null are three different failures.
export function classifyBody(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return {kind: 'empty', value: null};
  let value;
  try { value = JSON.parse(rawText); } catch (_) { return {kind: 'invalid', value: null}; }
  return value === null ? {kind: 'null', value: null} : {kind: 'ok', value};
}

export const BODY_PROBLEM = {empty: 'Antwort leer (kein Inhalt)', invalid: 'Antwort nicht lesbar (kein gültiges JSON)',
  null: 'Antwort ist JSON null'};

export function writerNotice(model) {
  if (!model.writer) return 'Writer-Status unbekannt (Antwort enthält kein decision_writer).';
  return model.writer.available
    ? 'Writer gemeldet (' + (model.writer.id || 'unbekannt') + '); diese Ansicht schreibt nicht.'
    : 'Writer nicht angebunden (' + (model.writer.id || 'decision-clicker') + '): ' + (model.writer.reason || 'Grund unbekannt');
}

// Arrow-key movement inside the tab list (wraps around). Returns null for other keys.
export function nextTabIndex(key, index, length) {
  if (!(length > 0) || !(index >= 0 && index < length)) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  if (key === 'ArrowRight') return (index + 1) % length;
  if (key === 'ArrowLeft') return (index - 1 + length) % length;
  return null;
}

// Kit file identity and provider runtime are independent observations.
export function parseCapabilities(body) {
  if (!isObject(body) || body.schema !== 'ellmos.gui.capabilities.v1' ||
      !isObject(body.kit) || !isObject(body.modules)) fail('/capabilities');
  const policy = body.modules['policy-registry'];
  if (policy !== undefined && !isObject(policy)) fail('policy-registry capability');
  return {raw:body, observedAt:text(body.observed_at), kit:body.kit, policy:policy ?? null};
}

// GET /api/governance/hooks (governance_registry.py, hooks_and_guards): real existence check of the guard files.
// The local file path of a guard is deliberately not carried over; only name and presence are shown.
export function parseHooks(body) {
  if (!isObject(body) || typeof body.available !== 'boolean' || !Array.isArray(body.hooks)) fail('/hooks');
  return {
    kind: 'hooks', available: body.available, concept: text(body.concept), detail: text(body.detail),
    dbGuardPresent: typeof body.db_guard_present === 'boolean' ? body.db_guard_present : null,
    hooks: body.hooks.map(hook => {
      if (!isObject(hook) || !text(hook.name)) fail('Hook ohne name');
      return {name: hook.name, present: hook.present === true};
    }),
    checkedAt: text(body.checked_at),
  };
}

// GET /api/governance/permission-matrix (governance_registry.py, permission_matrix): action x actor.
// A cell is answered by the backend's effective evaluation; without it by the declared cell, then the row and
// column defaults. Nothing is filled in beyond that: no answer stays null ("unbekannt").
export function parsePermissionMatrix(body) {
  const names = value => Array.isArray(value) && value.every(item => typeof item === 'string' && item);
  if (!isObject(body) || !names(body.actions) || !names(body.actors)) fail('/permission-matrix');
  const effective = isObject(body.effective_cells) ? body.effective_cells : {};
  const declared = isObject(body.cells) ? body.cells : {};
  const rowDefaults = isObject(body.row_defaults) ? body.row_defaults : {};
  const columnDefaults = isObject(body.column_defaults) ? body.column_defaults : {};
  const fallback = text(body.fallback);
  return {
    kind: 'permission-matrix', actions: body.actions, actors: body.actors,
    decisions: names(body.decisions) ? body.decisions : [],
    revision: text(body.revision), notice: text(body.notice), fallback,
    ladder: names(body.escalation_ladder) ? body.escalation_ladder : [],
    rows: body.actions.map(action => ({
      action,
      cells: body.actors.map(actor => {
        const answer = effective[action + '|' + actor];
        const own = isObject(declared[action]) ? text(declared[action][actor]) : null;
        const decision = text(answer?.decision) || own || text(rowDefaults[action]) || text(columnDefaults[actor]) || fallback;
        return {
          actor, decision, explicit: own !== null,
          source: text(answer?.source), reason: text(answer?.reason),
          needsTicket: answer?.needs_ticket === true, escalationHint: text(answer?.escalation_hint),
        };
      }),
    })),
  };
}

// Task #2134: Polaris star lease status for the decision panel (holder, fence, held, journal_open, last_rebaseline).
// Accepts both direct Polaris status payloads and decision-clicker api.status() / star.describe() / Service.status() payloads.
// Missing fields stay null ("unbekannt"): star.describe() without an active in-process Service omits `held`, and `worker`
// names the locally configured worker ID (only the active holder when `held === true`). `journalState === null` means "not reported".
export const PUBLIC_POLARIS_CONFLICT_CODES = new Set([
  'no_star_held', 'polaris_star_required', 'fence_conflict',
  'journal_open', 'journal_unmatched', 'journal_corrupt', 'journal_not_synced',
  'stale_resource_version', 'rebaseline_unstable',
]);

export function parsePolarisStatus(body) {
  if (!isObject(body)) fail('/polaris');
  const raw = 'star' in body ? body.star : body;
  if (!isObject(raw)) fail('/polaris');
  const heldState = typeof raw.held === 'boolean' ? raw.held : null;
  const held = heldState === true;
  const configuredWorker = text(raw.worker);
  const holder = text(raw.holder) || (held ? configuredWorker : null);
  const fence = Number.isInteger(raw.fence) ? raw.fence : (text(raw.fence) ?? null);
  const journalState = typeof raw.journal_open === 'boolean' ? raw.journal_open : null;
  const journalOpen = journalState === true;
  const lastRebaseline = text(raw.last_rebaseline);
  const available = typeof raw.available === 'boolean' ? raw.available : null;
  const error = text(raw.error);
  const resource = text(raw.resource);
  const kind = text(raw.kind);
  // Note: `journalState === null` indicates `journal_open` was not reported (e.g. Service.status());
  // the read-only UI uses `canCommitDecision` solely to select its passive status explanation.
  const canCommitDecision = held && !journalOpen;
  const badgeLabel = heldState === true
    ? 'Polaris-Stern gehalten (' + (holder || 'lokal') + (fence !== null ? ', Fence ' + fence : '') + ')'
    : heldState === false
      ? 'Kein Polaris-Stern gehalten (nur Vorschau/Entwurf)'
      : 'Polaris-Halterstatus unbekannt (kein aktiver Dienst-Readback)';
  return {
    raw: body,
    available,
    heldState,
    held,
    holder,
    configuredWorker,
    fence,
    journalOpen,
    journalState,
    lastRebaseline,
    resource,
    kind,
    error,
    canCommitDecision,
    badgeLabel,
  };
}

const JOURNAL_CONFLICT_RE = /\b(?:journal_open|journal_unmatched|journal_corrupt|journal_not_synced)\b|journal\s+liegt\s+offen/i;
const STAR_TEXT_CONFLICT_RE = /kein\s+polaris\s*star|polaris\s+star\s+(?:verloren|abgelaufen)|hält\s+den\s+polaris\s+star\s+gerade\s+nicht|kette\s+ist\s+nur\s+lesbar/i;

export function describePolarisWriteConflict(status, body) {
  const candidate = text(body?.code) || text(body?.detail) || text(body?.error) || text(body?.message);
  const publicCode = PUBLIC_POLARIS_CONFLICT_CODES.has(candidate) ? candidate : null;
  const isJournalBlocked = publicCode === 'journal_open' || publicCode === 'journal_unmatched'
    || publicCode === 'journal_corrupt' || publicCode === 'journal_not_synced'
    || (typeof candidate === 'string' && JOURNAL_CONFLICT_RE.test(candidate));
  const isStarConflict = publicCode !== null || isJournalBlocked
    || (typeof candidate === 'string' && STAR_TEXT_CONFLICT_RE.test(candidate));
  if (status === 409 && isStarConflict) {
    return {
      state: 'no_star',
      badge: '409 Kein Stern',
      label: isJournalBlocked
        ? 'Schreibzugriff abgelehnt (409 Kein Stern): Offenes Polaris-Journal blockiert Rebaseline/Schreiben bis zur Operator-Auflösung.'
        : 'Schreibzugriff abgelehnt (409 Kein Stern): Vor dem Speichern zuerst den Polaris-Stern anfordern (Rebaseline nur durch Server-Rolle bei stabiler Kette).',
      code: publicCode ?? (isJournalBlocked ? 'journal_open' : 'no_star_held'),
    };
  }
  return describeFailure(status, body);
}
