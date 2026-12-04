const countFields = [
  'open_total',
  'selector_candidates',
  'selector_pending',
  'selector_in_progress',
  'ticket_lease_markers',
  'review_entries',
];

function isUtcIsoTimestamp(value) {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|\+00:00)$/.exec(value);
  if (!match) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    && date.getUTCFullYear() === Number(match[1])
    && date.getUTCMonth() + 1 === Number(match[2])
    && date.getUTCDate() === Number(match[3])
    && date.getUTCHours() === Number(match[4])
    && date.getUTCMinutes() === Number(match[5])
    && date.getUTCSeconds() === Number(match[6]);
}

export function validateWorkerTaskInventory(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || raw.schema !== 'bach.worker-task-inventory.v1'
      || !isUtcIsoTimestamp(raw.observed_at)) return null;

  const counts = {};
  for (const field of countFields) {
    if (!Number.isSafeInteger(raw[field]) || raw[field] < 0) return null;
    counts[field] = raw[field];
  }

  if (counts.selector_pending + counts.selector_in_progress !== counts.selector_candidates
      || counts.selector_candidates + counts.ticket_lease_markers + counts.review_entries !== counts.open_total) return null;

  return {schema: raw.schema, observed_at: raw.observed_at, ...counts};
}

export function renderWorkerTaskInventory(document, container, raw) {
  if (!container || typeof container.replaceChildren !== 'function') return false;
  const inventory = validateWorkerTaskInventory(raw);
  container.replaceChildren();
  container.dataset.state = inventory ? 'available' : 'unavailable';

  if (!inventory) {
    const unavailable = document.createElement('p');
    unavailable.className = 'worker-task-inventory-unavailable text-muted';
    unavailable.textContent = 'Aufgabenübersicht nicht verfügbar';
    container.append(unavailable);
    return false;
  }

  const summary = document.createElement('p');
  summary.className = 'worker-task-inventory-summary';
  const items = [
    ['selector-candidates', inventory.selector_candidates,
      inventory.selector_candidates === 1 ? 'Aufgabe in der Worker-Auswahl' : 'Aufgaben in der Worker-Auswahl'],
    ['ticket-lease-markers', inventory.ticket_lease_markers, 'Ticket-Sperrmarker'],
    ['review-entries', inventory.review_entries,
      inventory.review_entries === 1 ? 'Prüfeintrag' : 'Prüfeinträge'],
  ];
  for (const [index, [key, count, label]] of items.entries()) {
    const value = document.createElement('span');
    value.dataset.inventoryCount = key;
    value.textContent = `${index ? ' · ' : ''}${count} ${label}`;
    summary.append(value);
  }

  const status = document.createElement('small');
  status.className = 'worker-task-inventory-status text-muted';
  status.dataset.inventoryCount = 'selector-statuses';
  status.textContent = `${inventory.selector_pending} ausstehend, ${inventory.selector_in_progress} als in Bearbeitung erfasst · Stand ${new Date(inventory.observed_at).toLocaleTimeString('de-DE')}`;

  const clarification = document.createElement('small');
  clarification.className = 'worker-task-inventory-clarification text-muted';
  clarification.textContent = 'Ob ein Worker die Aufgabe übernimmt, hängt von seiner Konfiguration und einer gültigen Task-Sperre ab.';
  container.append(summary, status, clarification);
  return true;
}

export function installWorkerTaskInventoryBrowser({
  documentRef = globalThis.document,
  fetcher = globalThis.fetch,
  windowRef = globalThis.window,
} = {}) {
  if (!documentRef || !windowRef || typeof fetcher !== 'function') return null;
  let epoch = 0;

  const refresh = async () => {
    const request = ++epoch;
    const container = documentRef.getElementById('worker-task-inventory');
    if (!container) return false;
    try {
      const response = await fetcher('/api/system/worker-queue', {cache:'no-store', redirect:'error'});
      if (!response?.ok) throw new Error('Task-Inventar ist nicht verfügbar');
      const inventory = await response.json();
      if (request !== epoch) return false;
      return renderWorkerTaskInventory(documentRef, container, inventory);
    } catch {
      if (request !== epoch) return false;
      try {
        return renderWorkerTaskInventory(documentRef, container, null);
      } catch {
        return false;
      }
    }
  };

  windowRef.BachWorkerTaskInventory = {refresh};
  if (windowRef.BachWorkerTaskInventoryPending === true) {
    delete windowRef.BachWorkerTaskInventoryPending;
    void refresh();
  }
  return refresh;
}
