const DONE_REASONS = new Set(['stop', 'length', 'load', 'unload', 'unknown']);
const MAX_COUNT = 1_000_000;

function safeCount(value) {
  return value === null || (Number.isInteger(value) && value >= 0 && value <= MAX_COUNT);
}

/** Return a short UI summary only for a complete, allowlisted Ollama failure record. */
export function providerFailureSummary(agent, locale = 'de-DE') {
  if (!agent || agent.status !== 'error') return null;
  const failure = agent.provider_failure;
  if (!failure || typeof failure !== 'object' || Array.isArray(failure)
      || failure.provider !== 'ollama' || failure.kind !== 'empty_completed_reply'
      || !DONE_REASONS.has(failure.done_reason)
      || !['thinking_present', 'think_flag'].every(key => typeof failure[key] === 'boolean')
      || !['eval_count', 'prompt_eval_count', 'thinking_chars', 'chunk_count', 'num_ctx'].every(key => safeCount(failure[key]))) {
    return null;
  }
  if (typeof failure.observed_at !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(failure.observed_at)
      || !Number.isFinite(Date.parse(failure.observed_at))) return null;

  const parts = ['Ollama lieferte eine leere Antwort'];
  if (failure.done_reason !== 'unknown') parts.push(`Abschluss: ${failure.done_reason}`);
  if (failure.eval_count !== null) parts.push(`${failure.eval_count} Ausgabetokens`);
  const observedAt = new Date(failure.observed_at);
  parts.push(`${observedAt.toLocaleString(locale, {dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC'})} UTC`);
  return parts.join(' · ');
}
