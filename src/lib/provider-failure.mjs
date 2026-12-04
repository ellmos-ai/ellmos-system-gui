const DONE_REASONS = new Map([
  ['stop', 'Stopp'], ['length', 'Längenlimit'], ['load', 'Modell geladen'],
  ['unload', 'Modell entladen'], ['unknown', null],
]);
const MAX_COUNT = 1_000_000;

function safeCount(value) {
  return value === null || (Number.isInteger(value) && value >= 0 && value <= MAX_COUNT);
}

/** Return a short UI summary only for a complete, allowlisted Ollama failure record. */
export function providerFailureSummary(agent, {locale = 'de-DE', includeTime = true, includeLabel = true} = {}) {
  if (!agent || agent.status !== 'error') return null;
  const failure = agent.provider_failure;
  if (!failure || typeof failure !== 'object' || Array.isArray(failure)
      || failure.provider !== 'ollama' || failure.kind !== 'empty_completed_reply'
      || !DONE_REASONS.has(failure.done_reason)
      || !['thinking_present', 'think_flag'].every(key => failure[key] === null || typeof failure[key] === 'boolean')
      || !['eval_count', 'prompt_eval_count', 'thinking_chars', 'chunk_count', 'num_ctx'].every(key => safeCount(failure[key]))) {
    return null;
  }
  if (typeof failure.observed_at !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(failure.observed_at)) return null;
  const observedAt = new Date(failure.observed_at);
  if (!Number.isFinite(observedAt.getTime()) || observedAt.toISOString().slice(0, 19) !== failure.observed_at.slice(0, 19)) {
    return null;
  }

  const parts = includeLabel ? ['Ollama lieferte eine leere Antwort'] : [];
  const reason = DONE_REASONS.get(failure.done_reason);
  if (reason) parts.push(`Abschlussgrund ${reason}`);
  if (failure.eval_count !== null) parts.push(`${failure.eval_count} erzeugte Tokens`);
  if (failure.thinking_present === true) parts.push('Denkphase vorhanden');
  if (includeTime) parts.push(`${observedAt.toLocaleString(locale, {dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC'})} UTC`);
  return parts.join(' · ');
}
