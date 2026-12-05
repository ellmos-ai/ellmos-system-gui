import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const root = new URL('../', import.meta.url);
const running = readFileSync(new URL('src/pages/agenten/running.astro', root), 'utf8');
const tasks = readFileSync(new URL('src/pages/tasks.astro', root), 'utf8');

test('Running opens the exact canonical task in a dedicated read-only context', () => {
  assert.match(running, /link\.href = view\.href/);
  assert.match(running, /link\.textContent = view\.description/);
  assert.match(tasks, /get\('from'\) === 'running'/);
  assert.match(tasks, /task-running-readonly-notice/);
  assert.match(tasks, /task-running-next-step/);
  assert.match(tasks, /prepare=task&task=/);
  assert.match(running, /prepareTaskPinFromQuery\(workers\)/);
  assert.match(running, /BachInspectTaskContinuation/);
  assert.match(running, /ready_for_native_worker_claim/);
  assert.match(running, /persistent_opt_in === true/);
  assert.match(running, /configuration_version/);
  assert.match(running, /native Auswahl kann die Task beim tatsächlichen Claim erneut ablehnen/);
  assert.doesNotMatch(running.match(/async function prepareTaskPinFromQuery[\s\S]*?\n    }/)?.[0] || '', /runWorkerAction\(|\/start|lease\/claim/i);
});

test('the Running result read does not retrieve or send a result-operator key', () => {
  const operatorKey = tasks.match(/function operatorKey\(\) \{[\s\S]*?\n    \}/)?.[0] || '';
  assert.match(operatorKey, /if \(runningTaskReadOnly\) return ''/);
  assert.ok(operatorKey.indexOf('runningTaskReadOnly') < operatorKey.indexOf('sessionStorage'));
  assert.match(tasks, /html\.running-task-readonly #task-result-key-details/);
  assert.match(tasks, /html\.running-task-readonly #task-result-accept/);
  assert.match(tasks, /html\.running-task-readonly #task-result-correction/);
});

test('task detail retains native result, history, and lease readbacks', () => {
  assert.match(tasks, /loadTaskResult\(id, revision\)/);
  assert.match(tasks, /loadTaskResultHistory\(id, revision\)/);
  assert.match(tasks, /readTaskHindrances\(task\)/);
  const hindrances = readFileSync(new URL('src/lib/task-hindrances.mjs', root), 'utf8');
  assert.match(hindrances, /readNativeTaskLease/);
});
