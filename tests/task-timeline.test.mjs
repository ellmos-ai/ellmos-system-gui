import test from 'node:test';
import assert from 'node:assert/strict';
import {loadTaskLeaseEvents, taskTimelineView} from '../src/lib/task-timeline.mjs';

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

const leaseEvent = {
  id: 21, task_id: 17, action: 'lease_acquire', occurred_at: '2026-12-10T12:15:40.123456Z',
  source: 'task_history',
};
const leaseResponse = events => ({schema:'bach.task-lease-events.v1', task_id:17, events, has_more:false});

test('lease read uses one fixed task path and projects only the public fields', async () => {
  const result = await loadTaskLeaseEvents(17, async (url, options) => {
    assert.equal(url, '/api/tasks/17/lease-events');
    assert.deepEqual(options, {cache:'no-store'});
    return Response.json(leaseResponse([{...leaseEvent, raw_audit:'must stay out of the view'}]));
  });
  assert.deepEqual(result, {state:'available', events:[{id:21, occurredAt:leaseEvent.occurred_at}], hasMore:false});
});

test('lease read distinguishes empty, missing task, missing source and unavailable', async () => {
  assert.deepEqual(await loadTaskLeaseEvents(17, async () => Response.json(leaseResponse([]))),
    {state:'available', events:[], hasMore:false});
  for (const [status, payload, state] of [
    [404, {detail:'task_not_found'}, 'task_missing'],
    [404, {detail:'Not Found'}, 'source_missing'],
    [401, {}, 'device_required'],
    [403, {}, 'device_required'],
    [503, {}, 'unavailable'],
    [200, leaseResponse([{...leaseEvent, task_id:18}]), 'unavailable'],
    [200, leaseResponse([{...leaseEvent, source:'arbitrary'}]), 'unavailable'],
    [200, leaseResponse([{...leaseEvent, occurred_at:'not a date'}]), 'unavailable'],
  ]) {
    assert.deepEqual(await loadTaskLeaseEvents(17, async () => Response.json(payload, {status})), {state});
  }
  assert.deepEqual(await loadTaskLeaseEvents(17, async () => { throw new Error('offline'); }), {state:'unavailable'});
  assert.deepEqual(await loadTaskLeaseEvents(2_147_483_648, () => assert.fail('Out-of-range task fetched')),
    {state:'task_missing'});
});

test('only a missing Ocean route resolves through the BACH origin for the same task', async () => {
  const requested = [];
  const result = await loadTaskLeaseEvents(17, async url => {
    requested.push(url);
    if (requested.length === 1) return Response.json({detail:'Not Found'}, {status:404});
    return Response.json(leaseResponse([leaseEvent]));
  });
  assert.deepEqual(requested, ['/api/tasks/17/lease-events', '/api/agent-history/tasks/17/lease-events']);
  assert.equal(result.state, 'available');
  for (const [status, payload] of [[401, {}], [403, {}], [404, {detail:'task_not_found'}], [503, {}]]) {
    let requests = 0;
    await loadTaskLeaseEvents(17, async () => {
      requests++;
      return Response.json(payload, {status});
    });
    assert.equal(requests, 1);
  }
});
