import test from 'node:test';
import assert from 'node:assert/strict';
import {taskTimelineView} from '../src/lib/task-timeline.mjs';

test('canonical task events lead to the read-only Running detail view', () => {
  assert.deepEqual(taskTimelineView({task_id:17, task_title:'Wartung', status:'review'}), {
    taskId:17, href:'/tasks?task=17&from=running', workerId:null, description:'Task #17 · Wartung', error:false,
  });
});

test('bounded worker error codes are shown without raw provider activity', () => {
  const result = taskTimelineView({task_id:17, status:'error', reason:'backend_error',
    source:'worker-a', activity:'PRIVATE provider response'});
  assert.equal(result.href, '/tasks?task=17&from=running&worker=worker-a');
  assert.equal(result.workerId, 'worker-a');
  assert.equal(result.description, 'Task #17 · Workerfehler · Backendantwort fehlgeschlagen');
  assert.equal(result.description.includes('PRIVATE'), false);
});

test('unsafe source identities never become task-specific continuation links', () => {
  const result = taskTimelineView({task_id:17, status:'error', source:'worker/foreign'});
  assert.equal(result.taskId, 17);
  assert.equal(result.workerId, null);
  assert.equal(result.href, '/tasks?task=17&from=running');
});

test('legacy errors without task IDs remain readable and never gain a synthetic link', () => {
  const result = taskTimelineView({status:'error', activity:'PRIVATE provider response'});
  assert.equal(result.taskId, null);
  assert.equal(result.href, null);
  assert.equal(result.description, 'Workerfehler · Grund nicht klassifiziert');
});

test('malformed task IDs do not become links', () => {
  for (const task_id of [0, -1, '17', 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(taskTimelineView({task_id, status:'review'}).href, null);
  }
});
