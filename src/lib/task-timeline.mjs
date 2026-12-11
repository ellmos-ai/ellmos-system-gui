import {providerFailureSummary} from './provider-failure.mjs';

const ERROR_LABELS = Object.freeze({
  backend_error: 'Workerfehler · Backendantwort fehlgeschlagen',
  local_reserve_invalid_policy: 'Workerfehler · Ressourcenregel ungültig',
  local_reserve_unknown_model: 'Workerfehler · lokales Modell unbekannt',
  local_reserve_unsupported_provider: 'Workerfehler · Anbieter nicht unterstützt',
  local_reserve_missing_model_budget: 'Workerfehler · Modellbudget fehlt',
  local_reserve_model_budget_conflict: 'Workerfehler · Modellbudget widersprüchlich',
  local_reserve_budget_exceeds_host: 'Workerfehler · Hostkapazität überschritten',
  local_reserve_resource_policy_changed: 'Workerfehler · Ressourcenregel geändert',
  local_reserve_reserve_wait_expired: 'Workerfehler · Ressourcenwartezeit abgelaufen',
  local_reserve_reserve_wait_lease_return_required: 'Workerfehler · Lease muss vor dem Warten zurückgegeben werden',
  task_operation_unconfirmed: 'Workerfehler · Task-Operation nicht bestätigt',
});

const positiveTaskId = value => Number.isSafeInteger(value) && value > 0;
const SAFE_WORKER_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const boundedText = (value, fallback) => typeof value === 'string' && value.trim()
  ? value.trim().slice(0, 180) : fallback;

export function taskTimelineView(event) {
  const taskId = positiveTaskId(event?.task_id) ? event.task_id : null;
  const error = event?.status === 'error';
  const workerId = error && typeof event?.source === 'string' && SAFE_WORKER_ID.test(event.source)
    ? event.source : null;
  const errorLabel = error ? (providerFailureSummary(event, {includeTime: false})
    || (Object.hasOwn(ERROR_LABELS, event.reason)
      ? ERROR_LABELS[event.reason] : 'Workerfehler · Grund nicht klassifiziert')) : null;
  const title = boundedText(event?.task_title, boundedText(event?.activity || event?.event, 'Task'));
  const description = error
    ? `${taskId ? `Task #${taskId} · ` : ''}${errorLabel}`
    : taskId ? `Task #${taskId} · ${title}`
      : boundedText(event?.activity || event?.event, 'Session')
        + (typeof event?.session_id === 'string' && event.session_id.trim()
          ? ` · ${event.session_id.trim().slice(0, 120)}` : '');

  return {
    taskId,
    href: taskId ? `/tasks?task=${encodeURIComponent(String(taskId))}&from=running${workerId ? `&worker=${encodeURIComponent(workerId)}` : ''}` : null,
    workerId,
    description,
    error,
  };
}

const LEASE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{6})?Z$/;

function missingLeaseSource(body) {
  return {state: body?.detail === 'task_not_found' || body?.detail?.code === 'task_not_found'
    ? 'task_missing' : 'source_missing'};
}

export async function loadTaskLeaseEvents(taskId, request = globalThis.fetch) {
  if (!positiveTaskId(taskId) || taskId > 2_147_483_647) return {state: 'task_missing'};
  try {
    let response = await request(`/api/tasks/${taskId}/lease-events`, {cache: 'no-store'});
    if (response.status === 404) {
      const body = await response.json().catch(() => null);
      if (body?.detail !== 'Not Found') return missingLeaseSource(body);
      // The unproxied BACH origin uses its native agent-history route.
      response = await request(`/api/agent-history/tasks/${taskId}/lease-events`, {cache: 'no-store'});
    }
    if (response.status === 401 || response.status === 403) return {state: 'device_required'};
    if (response.status === 404) {
      return missingLeaseSource(await response.json().catch(() => null));
    }
    if (!response.ok) return {state: 'unavailable'};
    const body = await response.json();
    if (body?.schema !== 'bach.task-lease-events.v1' || body.task_id !== taskId
        || !Array.isArray(body.events) || body.events.length > 50 || typeof body.has_more !== 'boolean') {
      return {state: 'unavailable'};
    }
    const events = [];
    for (const event of body.events) {
      if (!event || !positiveTaskId(event.id) || event.task_id !== taskId || event.action !== 'lease_acquire'
          || event.source !== 'task_history' || typeof event.occurred_at !== 'string'
          || !LEASE_TIMESTAMP.test(event.occurred_at) || !Number.isFinite(Date.parse(event.occurred_at))) {
        return {state: 'unavailable'};
      }
      events.push({id: event.id, occurredAt: event.occurred_at});
    }
    return {state: 'available', events, hasMore: body.has_more};
  } catch {
    return {state: 'unavailable'};
  }
}
