const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_WORKER_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const positive = value => Number.isSafeInteger(value) && value > 0;
export function parseTaskId(value) {
  if (typeof value !== 'string' || !/^\d{1,16}$/.test(value)) return null;
  const taskId = Number(value);
  return positive(taskId) && taskId <= 2147483647 ? taskId : null;
}
const timestamp = value => typeof value === 'string'
  && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));

async function jsonResponse(response) {
  if (!response.ok) throw new Error('readback_unavailable');
  const raw = await response.text();
  if (raw.length > 128 * 1024) throw new Error('readback_too_large');
  try { return JSON.parse(raw); } catch { throw new Error('readback_invalid'); }
}

/** Read current task/status and lease only; this never grants or acquires a lease. */
export async function inspectTaskContinuation(taskId, workerId, {fetchImpl = fetch} = {}) {
  if (!positive(taskId) || typeof workerId !== 'string' || !SAFE_WORKER_ID.test(workerId)) {
    return {state:'unavailable', reason:'invalid_identity'};
  }
  let task;
  let lease;
  try {
    [task, lease] = await Promise.all([
      fetchImpl(`/api/tasks/${taskId}`, {cache:'no-store', redirect:'error'}).then(jsonResponse),
      fetchImpl(`/api/tasks/${taskId}/lease`, {cache:'no-store', redirect:'error'}).then(jsonResponse),
    ]);
  } catch {
    return {state:'unavailable', reason:'task_or_lease_unavailable'};
  }
  if (!task || task.id !== taskId || typeof task.status !== 'string' || !SHA256.test(task.task_version || '')
      || typeof task.is_blocked_by_dep !== 'boolean') {
    return {state:'unavailable', reason:'task_readback_unconfirmed'};
  }
  if (!['pending', 'open'].includes(task.status)) {
    return {state:'blocked', reason:'task_not_pending', status:task.status};
  }
  if (task.is_blocked_by_dep !== false) return {state:'blocked', reason:'dependency_blocked'};
  if (typeof task.assigned_slot === 'string' && task.assigned_slot.trim()
      && task.assigned_slot !== workerId) {
    return {state:'blocked', reason:'assigned_to_another_worker'};
  }
  if (!lease || lease.task_id !== taskId || lease.task_version !== task.task_version
      || lease.status !== task.status || typeof lease.leased !== 'boolean'
      || typeof lease.legacy !== 'boolean' || !Number.isSafeInteger(lease.fence) || lease.fence < 0
      || !timestamp(lease.server_now)) {
    return {state:'unavailable', reason:'lease_readback_unconfirmed'};
  }
  if (lease.leased) return {state:'blocked', reason:'lease_held'};
  if (lease.legacy) return {state:'unavailable', reason:'legacy_lease_state_unconfirmed'};
  return {
    state:'ready_for_native_worker_claim', reason:null, taskId, workerId,
    taskVersion:task.task_version, status:task.status, fence:lease.fence, observedAt:lease.server_now,
  };
}
