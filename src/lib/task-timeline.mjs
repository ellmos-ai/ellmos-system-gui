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
