const MIB = 1024 * 1024;

export const RESOURCE_RESERVE_FIELDS = Object.freeze([
  { key: 'memory_reserve_bytes', label: 'RAM-Reserve', unit: 'mib' },
  { key: 'disk_reserve_bytes', label: 'Datenträger-Reserve', unit: 'mib' },
  { key: 'wait_seconds', label: 'Wartezeit', unit: 'seconds' },
  { key: 'poll_seconds', label: 'Prüfintervall', unit: 'seconds' },
  { key: 'weight_budget_bytes', label: 'Modellgewichts-Budget', unit: 'mib' },
  { key: 'kv_headroom_bytes', label: 'KV-Cache-Spielraum', unit: 'mib' },
  { key: 'overhead_bytes', label: 'Zusätzlicher Speicher-Spielraum', unit: 'mib' },
]);

const integerOrNull = value => value === null || (Number.isSafeInteger(value) && value >= 0);

export class ResourceReserveError extends Error {
  constructor(kind, message, status = null) {
    super(message);
    this.name = 'ResourceReserveError';
    this.kind = kind;
    this.status = status;
  }
}

export function validateResourceReserveResponse(payload, expectedModel) {
  if (!payload || payload.ok !== true || payload.model !== expectedModel
      || !(payload.revision === null || typeof payload.revision === 'string')
      || typeof payload.digest !== 'string' || payload.digest.length === 0
      || !Number.isSafeInteger(payload.weight_floor_bytes) || payload.weight_floor_bytes < 0
      || !Number.isSafeInteger(payload.num_ctx) || payload.num_ctx < 1
      || !(payload.budget_num_ctx === undefined || payload.budget_num_ctx === null
        || (Number.isSafeInteger(payload.budget_num_ctx) && payload.budget_num_ctx > 0))
      || typeof payload.enabled !== 'boolean'
      || !RESOURCE_RESERVE_FIELDS.every(field => integerOrNull(payload[field.key]))) {
    throw new ResourceReserveError('invalid_response', 'Die Antwort des Ressourcen-Adapters ist unvollständig oder ungültig.');
  }
  return payload;
}

export function parseOptionalNonNegativeInteger(raw, label = 'Wert') {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error(`${label}: bitte einen Wert festlegen.`);
  if (!/^\d+$/.test(text)) throw new Error(`${label}: bitte eine nichtnegative ganze Zahl eingeben.`);
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new Error(`${label}: Zahl ist zu groß.`);
  return value;
}

export function parseOptionalMibToBytes(raw, label = 'Speicherwert') {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error(`${label}: bitte einen Wert festlegen.`);
  const normalized = text.replace(',', '.');
  if (!/^\d+(?:\.\d{1,20})?$/.test(normalized)) {
    throw new Error(`${label}: MiB als nichtnegative Zahl mit höchstens 20 Nachkommastellen eingeben.`);
  }
  const [wholeText, fractionText = ''] = normalized.split('.');
  const decimals = BigInt(fractionText.length);
  const numerator = BigInt(wholeText + fractionText) * 1048576n;
  const denominator = 10n ** decimals;
  if (numerator % denominator !== 0n) throw new Error(`${label}: dieser MiB-Wert entspricht keiner ganzen Bytezahl.`);
  const bytes = numerator / denominator;
  if (bytes > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${label}: Speicherwert ist zu groß.`);
  return Number(bytes);
}

export function formatOptionalMib(bytes) {
  if (bytes === null) return 'Nicht festgelegt';
  if (!Number.isSafeInteger(bytes) || bytes < 0) return 'Nicht verfügbar';
  return `${new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }).format(bytes / MIB)} MiB`;
}

export function bytesToMibInput(bytes) {
  if (bytes === null) return '';
  const value = BigInt(bytes);
  const whole = value / 1048576n;
  const remainder = value % 1048576n;
  if (remainder === 0n) return String(whole);
  const fraction = String(remainder * (5n ** 20n)).padStart(20, '0').replace(/0+$/, '');
  return `${whole}.${fraction}`;
}

export function parseResourceReserveSeconds(raw, key) {
  const value = parseOptionalNonNegativeInteger(raw, key === 'wait_seconds' ? 'Wartezeit' : 'Prüfintervall');
  const minimum = 1;
  const maximum = key === 'wait_seconds' ? 3600 : 60;
  if (value < minimum || value > maximum) {
    throw new Error(`${key === 'wait_seconds' ? 'Wartezeit' : 'Prüfintervall'} muss zwischen ${minimum} und ${maximum} Sekunden liegen.`);
  }
  return value;
}

export function buildResourceReservePayload(model, snapshot, form) {
  if (!snapshot || snapshot.model !== model) throw new Error('Zuerst aktuelle Werte für dieses Modell laden.');
  const payload = {
    model,
    expected_revision: snapshot.revision,
    expected_digest: snapshot.digest,
    expected_num_ctx: snapshot.num_ctx,
    enabled: Boolean(form.enabled),
  };
  for (const field of RESOURCE_RESERVE_FIELDS) {
    payload[field.key] = field.unit === 'mib'
      ? parseOptionalMibToBytes(form[field.key], field.label)
      : parseResourceReserveSeconds(form[field.key], field.key);
  }
  return payload;
}

async function requestResourceReserve(url, options, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, { cache: 'no-store', ...options });
  } catch (_) {
    throw new ResourceReserveError('network', 'Ressourcen-Adapter nicht erreichbar.');
  }
  if (response.status === 401 || response.status === 403) {
    throw new ResourceReserveError('auth', 'Geräteanmeldung erforderlich. Bitte den offiziellen Anmeldeweg verwenden.', response.status);
  }
  if (response.status === 409) {
    throw new ResourceReserveError('conflict', 'Die gespeicherte Richtlinie wurde zwischenzeitlich geändert. Aktuelle Werte werden neu geladen.', 409);
  }
  if (!response.ok) throw new ResourceReserveError('http', `Ressourcen-Adapter meldet HTTP ${response.status}.`, response.status);
  let payload;
  try { payload = await response.json(); }
  catch (_) { throw new ResourceReserveError('invalid_response', 'Der Ressourcen-Adapter hat keine gültige JSON-Antwort geliefert.'); }
  return payload;
}

export async function fetchResourceReserve(model, fetchImpl = fetch) {
  const url = `/api/system/models/resource-reserve?model=${encodeURIComponent(model)}`;
  const payload = await requestResourceReserve(url, undefined, fetchImpl);
  return validateResourceReserveResponse(payload, model);
}

export async function saveResourceReserve(model, snapshot, form, fetchImpl = fetch) {
  const payload = buildResourceReservePayload(model, snapshot, form);
  const url = `/api/system/models/resource-reserve?model=${encodeURIComponent(model)}`;
  const result = await requestResourceReserve(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, fetchImpl);
  return validateResourceReserveResponse(result, model);
}

export function mountResourceReservePanel(doc = document, fetchImpl = fetch) {
  const modelSelect = doc.getElementById('resource-reserve-model');
  const enabled = doc.getElementById('resource-reserve-enabled');
  const status = doc.getElementById('resource-reserve-status');
  const saveButton = doc.getElementById('resource-reserve-save');
  const refreshButton = doc.getElementById('resource-reserve-refresh');
  const discardButton = doc.getElementById('resource-reserve-discard');
  const details = doc.getElementById('resource-reserve-details');
  const numCtx = doc.getElementById('resource-reserve-num-ctx');
  const floor = doc.getElementById('resource-reserve-weight-floor');
  const digest = doc.getElementById('resource-reserve-digest');
  const contextWarning = doc.getElementById('resource-reserve-context-warning');
  const budgetContext = doc.getElementById('resource-reserve-budget-num-ctx');
  const revisionLabel = doc.getElementById('resource-reserve-revision');
  const suggestFloorButton = doc.getElementById('resource-reserve-suggest-floor');
  if (!modelSelect || !enabled || !status || !saveButton || !refreshButton || !discardButton) return null;

  let snapshot = null;
  let dirty = false;
  let draftAfterConflict = null;
  let selectedModel = '';
  let requestGeneration = 0;
  let busy = false;
  const inputs = new Map(RESOURCE_RESERVE_FIELDS.map(field => [field.key, doc.getElementById(`resource-reserve-${field.key}`)]));
  const controls = [modelSelect, enabled, ...inputs.values(), saveButton, refreshButton, discardButton, suggestFloorButton].filter(Boolean);
  const setBusy = value => {
    busy = value;
    for (const control of controls) {
      control.disabled = value
        || (control === saveButton && !snapshot)
        || (control === discardButton && (!dirty && !draftAfterConflict))
        || (control === suggestFloorButton && (!snapshot || snapshot.weight_floor_bytes <= 0));
    }
  };
  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.dataset.state = isError ? 'error' : 'info';
  };
  const setDirty = value => {
    dirty = value;
    saveButton.disabled = !snapshot;
    discardButton.disabled = !dirty && !draftAfterConflict;
  };
  const populate = value => {
    snapshot = value;
    enabled.checked = value.enabled;
    for (const field of RESOURCE_RESERVE_FIELDS) {
      const input = inputs.get(field.key);
      if (input) input.value = field.unit === 'mib'
        ? bytesToMibInput(value[field.key])
        : value[field.key] === null ? '' : String(value[field.key]);
    }
    if (numCtx) numCtx.textContent = new Intl.NumberFormat('de-DE').format(value.num_ctx) + ' Token';
    if (budgetContext) budgetContext.textContent = value.budget_num_ctx == null
      ? 'Nicht festgelegt' : new Intl.NumberFormat('de-DE').format(value.budget_num_ctx) + ' Token';
    if (revisionLabel) revisionLabel.textContent = value.revision ?? 'Noch keine Revision';
    if (floor) floor.textContent = formatOptionalMib(value.weight_floor_bytes);
    if (digest) digest.textContent = value.digest;
    if (contextWarning) {
      const savedContext = value.budget_num_ctx;
      const mismatched = Number.isSafeInteger(savedContext) && savedContext > 0 && savedContext !== value.num_ctx;
      contextWarning.hidden = !mismatched;
      contextWarning.textContent = mismatched
        ? 'Das gespeicherte Budget gilt für einen anderen Modellkontext. Prüfe die Werte und speichere für den aktuellen Kontext.'
        : '';
    }
    if (suggestFloorButton) suggestFloorButton.disabled = busy || value.weight_floor_bytes <= 0;
    setDirty(false);
  };
  async function load({ keepDraft = false } = {}) {
    const model = modelSelect.value;
    if (!model) { snapshot = null; saveButton.disabled = true; return; }
    const generation = ++requestGeneration;
    const draft = keepDraft ? draftAfterConflict : null;
    setBusy(true);
    setStatus('Lade aktuelle Ressourcenrichtlinie…');
    try {
      const value = await fetchResourceReserve(model, fetchImpl);
      if (generation !== requestGeneration || modelSelect.value !== model) return;
      populate(value);
      if (draft) {
        enabled.checked = draft.enabled;
        for (const [key, input] of inputs) if (input) input.value = draft.values[key] ?? '';
        setDirty(true);
        setStatus('Konflikt erkannt. Die neue Serverrevision ist geladen; dein Entwurf blieb erhalten. Verwirf ihn, um die gespeicherten Werte zu sehen, oder prüfe ihn vor einem erneuten Speichern.', true);
        draftAfterConflict = null;
      } else {
        setStatus(value.enabled ? 'Richtlinie geladen.' : 'Keine aktive Reserve-Richtlinie. Werte sind noch nicht festgelegt; fülle die Pflichtfelder vor dem Speichern aus.');
      }
    } catch (error) {
      if (generation !== requestGeneration || modelSelect.value !== model) return;
      snapshot = null;
      saveButton.disabled = true;
      if (draft) {
        setDirty(true);
        setStatus('Der aktuelle Stand konnte nicht neu geladen werden. Dein Entwurf blieb erhalten; aktualisiere erneut oder verwirf ihn. ' + (error.message || ''), true);
      } else {
        setStatus(error.message || 'Ressourcenrichtlinie nicht verfügbar.', true);
      }
    } finally { if (generation === requestGeneration) setBusy(false); }
  }
  async function save() {
    if (!snapshot || !modelSelect.value) return;
    const model = modelSelect.value;
    const generation = ++requestGeneration;
    setBusy(true);
    try {
      const value = await saveResourceReserve(model, snapshot, { enabled: enabled.checked, ...Object.fromEntries([...inputs].map(([key, input]) => [key, input?.value ?? ''])) }, fetchImpl);
      if (generation !== requestGeneration || modelSelect.value !== model) return;
      populate(value);
      setStatus('Ressourcenrichtlinie gespeichert und vom Adapter bestätigt. Es wurde keine Inferenz gestartet.');
    } catch (error) {
      if (generation !== requestGeneration || modelSelect.value !== model) return;
      if (error.kind === 'conflict') {
        draftAfterConflict = { model, enabled: enabled.checked, values: Object.fromEntries([...inputs].map(([key, input]) => [key, input?.value ?? ''])) };
        setStatus('Konflikt erkannt. Dein Entwurf bleibt erhalten; aktuelle Werte werden geladen. Es erfolgt kein automatischer erneuter Schreibversuch.', true);
        await load({ keepDraft: true });
      } else {
        setStatus(error.message || 'Richtlinie nicht gespeichert.', true);
        saveButton.disabled = !snapshot;
      }
    } finally { if (generation === requestGeneration) setBusy(false); }
  }
  for (const input of inputs.values()) input?.addEventListener('input', () => setDirty(true));
  enabled.addEventListener('change', () => setDirty(true));
  modelSelect.addEventListener('change', () => {
    if (busy) { modelSelect.value = selectedModel; return; }
    if (dirty) {
      modelSelect.value = selectedModel;
      setStatus('Entwurf zuerst speichern oder verwerfen, bevor du das Modell wechselst.', true);
      return;
    }
    selectedModel = modelSelect.value;
    snapshot = null;
    setDirty(false);
    load();
  });
  refreshButton.addEventListener('click', () => {
    if (busy) return;
    if (dirty && draftAfterConflict?.model === modelSelect.value) {
      load({ keepDraft: true });
      return;
    }
    if (dirty) {
      setStatus('Dein Entwurf ist noch nicht gespeichert. Speichere ihn oder verwirf ihn vor dem Aktualisieren.', true);
      return;
    }
    load();
  });
  discardButton.addEventListener('click', () => {
    if (snapshot) populate(snapshot);
    else {
      enabled.checked = false;
      for (const input of inputs.values()) if (input) input.value = '';
      dirty = false;
      saveButton.disabled = true;
      discardButton.disabled = true;
    }
    draftAfterConflict = null;
    setStatus(snapshot ? 'Entwurf verworfen; gespeicherte Werte werden angezeigt.' : 'Entwurf verworfen. Lade aktuelle Werte erneut.');
  });
  saveButton.addEventListener('click', save);
  suggestFloorButton?.addEventListener('click', () => {
    if (!snapshot) return;
    const input = inputs.get('weight_budget_bytes');
    if (input) input.value = bytesToMibInput(snapshot.weight_floor_bytes);
    setDirty(true);
    setStatus('Mindestgröße als Vorschlag in das Modellgewichts-Budget übernommen. Noch nicht gespeichert.');
  });
  if (details) details.addEventListener('toggle', () => { if (details.open && modelSelect.value && !snapshot) load(); });

  return {
    setModels(models) {
      if (busy) return;
      const current = modelSelect.value;
      const names = [...new Set((Array.isArray(models) ? models : []).filter(item => item?.installed === true).map(item => item?.model).filter(name => typeof name === 'string' && name.trim()))];
      if (dirty && current && !names.includes(current)) {
        const stale = doc.createElement('option');
        stale.value = current;
        stale.textContent = `${current} (nicht mehr im Katalog)`;
        stale.disabled = true;
        modelSelect.replaceChildren(stale);
        modelSelect.value = current;
        selectedModel = current;
        saveButton.disabled = true;
        setStatus('Das Modell ist nicht mehr im lokalen Katalog. Dein Entwurf bleibt erhalten, kann für dieses Modell aber nicht gespeichert werden.', true);
        return;
      }
      modelSelect.replaceChildren(...names.map(name => { const option = doc.createElement('option'); option.value = name; option.textContent = name; return option; }));
      if (names.includes(current)) modelSelect.value = current;
      if (!current && names.length) modelSelect.value = names[0];
      selectedModel = modelSelect.value;
      if (dirty && snapshot && selectedModel === snapshot.model) return;
      snapshot = null;
      saveButton.disabled = true;
      if (modelSelect.value && (!details || details.open)) load();
      else if (modelSelect.value) setStatus('Öffne den Abschnitt, um die gespeicherte Richtlinie zu laden.');
      else setStatus('Kein lokal installiertes Modell aus dem Tuning-Katalog verfügbar.');
    },
  };
}
