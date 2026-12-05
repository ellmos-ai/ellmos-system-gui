import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectTaskContinuation, parseTaskId} from '../src/lib/task-continuation.mjs';

const taskVersion = 'a'.repeat(64);
const baseTask = {id:23, status:'pending', task_version:taskVersion, is_blocked_by_dep:false, assigned_slot:'worker-a'};
const baseLease = {task_id:23, status:'pending', task_version:taskVersion, leased:false,
  legacy:false, fence:2, server_now:'2026-12-03T10:00:00Z'};

test('task query IDs follow the native worker task-pin API boundary', () => {
  assert.equal(parseTaskId('2147483647'), 2147483647);
  for (const value of ['', '0', '-1', '1.1', '1e2', '2147483648', '9007199254740992', '12345678901234567']) {
    assert.equal(parseTaskId(value), null, value);
  }
});
function fetchReadbacks(task = baseTask, lease = baseLease) {
  return async url => ({ok:true, text:async () => JSON.stringify(url.endsWith('/lease') ? lease : task)});
}

test('fresh matching task and unleased observations only offer the native worker path', async () => {
  const result = await inspectTaskContinuation(23, 'worker-a', {fetchImpl:fetchReadbacks()});
  assert.deepEqual(result, {state:'ready_for_native_worker_claim', reason:null, taskId:23,
    workerId:'worker-a', taskVersion, status:'pending', fence:2, observedAt:'2026-12-03T10:00:00Z'});
});

test('non-pending task, blocked dependency, slot mismatch, and held lease are explained', async () => {
  assert.equal((await inspectTaskContinuation(23, 'worker-a', {fetchImpl:fetchReadbacks({...baseTask, status:'review'}, baseLease)})).reason,
    'task_not_pending');
  assert.equal((await inspectTaskContinuation(23, 'worker-a', {fetchImpl:fetchReadbacks({...baseTask, is_blocked_by_dep:true}, baseLease)})).reason,
    'dependency_blocked');
  assert.equal((await inspectTaskContinuation(23, 'worker-b', {fetchImpl:fetchReadbacks()})).reason,
    'assigned_to_another_worker');
  assert.equal((await inspectTaskContinuation(23, 'worker-a', {fetchImpl:fetchReadbacks(baseTask, {...baseLease, leased:true})})).reason,
    'lease_held');
});

test('stale status/version, malformed IDs, and missing evidence fail closed', async () => {
  assert.equal((await inspectTaskContinuation(0, 'worker-a', {fetchImpl:fetchReadbacks()})).reason,
    'invalid_identity');
  assert.equal((await inspectTaskContinuation(23, 'worker-a', {fetchImpl:fetchReadbacks(baseTask, {...baseLease, task_version:'b'.repeat(64)})})).reason,
    'lease_readback_unconfirmed');
  assert.equal((await inspectTaskContinuation(23, 'worker-a', {fetchImpl:async () => ({ok:false})})).reason,
    'task_or_lease_unavailable');
});
