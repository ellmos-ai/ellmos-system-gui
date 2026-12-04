import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {providerFailureSummary} from '../src/lib/provider-failure.mjs';

const record = {
  provider: 'ollama', kind: 'empty_completed_reply', observed_at: '2026-12-04T10:15:00Z',
  done_reason: 'stop', eval_count: 0, prompt_eval_count: 12, thinking_chars: 0,
  chunk_count: 1, num_ctx: 4096, thinking_present: false, think_flag: false,
};

test('shows only the typed empty-reply diagnosis, safe completion reason, output count and time', () => {
  const text = providerFailureSummary({status: 'error', provider_failure: record}, 'en-GB');
  assert.match(text, /^Ollama lieferte eine leere Antwort · Abschluss: stop · 0 Ausgabetokens · /);
  assert.doesNotMatch(text, /prompt_eval_count|thinking_chars|num_ctx/);
});

test('does not show provider diagnostics outside an error state or for malformed records', () => {
  assert.equal(providerFailureSummary({status: 'running', provider_failure: record}), null);
  assert.equal(providerFailureSummary({status: 'error', provider_failure: {...record, provider: 'other'}}), null);
  assert.equal(providerFailureSummary({status: 'error', provider_failure: {...record, observed_at: 'not-a-time'}}), null);
  assert.equal(providerFailureSummary({status: 'error', provider_failure: {...record, eval_count: 1_000_001}}), null);
  assert.equal(providerFailureSummary({status: 'error', provider_failure: {...record, done_reason: 'PRIVATE'}}), null);
});

test('the existing running page puts the typed diagnosis in the shared tile error slot', () => {
  const page = readFileSync(new URL('../src/pages/agenten/running.astro', import.meta.url), 'utf8');
  assert.match(page, /import \{providerFailureSummary\} from '\.\.\/\.\.\/lib\/provider-failure\.mjs'/);
  assert.match(page, /BachProviderFailureSummary\?\.\(agent\)/);
  assert.match(page, /provider-failure-diagnostic/);
});
