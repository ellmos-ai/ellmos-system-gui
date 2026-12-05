import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildResourceReservePayload,
  fetchResourceReserve,
  formatOptionalMib,
  bytesToMibInput,
  parseOptionalMibToBytes,
  parseResourceReserveSeconds,
  saveResourceReserve,
  validateResourceReserveResponse,
} from '../src/lib/model-resource-reserve.mjs';

const sample = overrides => ({
  ok: true, model: 'qwen3:8b', revision: null, digest: 'sha256:abc',
  weight_floor_bytes: 1048576, num_ctx: 8192, enabled: false,
  memory_reserve_bytes: null, disk_reserve_bytes: null, wait_seconds: null, poll_seconds: null,
  weight_budget_bytes: null, kv_headroom_bytes: null, overhead_bytes: null,
  ...overrides,
});

const response = (status, payload) => ({ status, ok: status >= 200 && status < 300, json: async () => payload });

test('validates nullable initial policy without inventing resource values', () => {
  const value = validateResourceReserveResponse(sample(), 'qwen3:8b');
  assert.equal(value.memory_reserve_bytes, null);
  assert.equal(value.enabled, false);
  assert.equal(formatOptionalMib(null), 'Nicht festgelegt');
  assert.equal(formatOptionalMib(1572864), '1,5 MiB');
});

test('accepts optional saved budget context and rejects invalid values', () => {
  assert.equal(validateResourceReserveResponse(sample({ budget_num_ctx: 4096 }), 'qwen3:8b').budget_num_ctx, 4096);
  assert.equal(validateResourceReserveResponse(sample({ budget_num_ctx: null }), 'qwen3:8b').budget_num_ctx, null);
  assert.throws(() => validateResourceReserveResponse(sample({ budget_num_ctx: '8192' }), 'qwen3:8b'), /ungültig/);
});

test('GET uses the exact selected model, URL encoding, and no-store', async () => {
  let call;
  const result = await fetchResourceReserve('qwen3:8b / test', async (url, options) => {
    call = { url, options };
    return response(200, sample({ model: 'qwen3:8b / test' }));
  });
  assert.match(call.url, /model=qwen3%3A8b%20%2F%20test/);
  assert.equal(call.options.cache, 'no-store');
  assert.equal(result.num_ctx, 8192);
});

test('PUT converts MiB to bytes and sends only the CAS contract', async () => {
  let call;
  const form = {
    enabled: true, memory_reserve_bytes: '1,5', disk_reserve_bytes: '0', wait_seconds: '8', poll_seconds: '2',
    weight_budget_bytes: '1024', kv_headroom_bytes: '0,5', overhead_bytes: '0',
  };
  const payload = buildResourceReservePayload('qwen3:8b', sample(), form);
  assert.deepEqual(payload, {
    model: 'qwen3:8b', expected_revision: null, expected_digest: 'sha256:abc', expected_num_ctx: 8192,
    enabled: true, memory_reserve_bytes: 1572864, disk_reserve_bytes: 0, wait_seconds: 8, poll_seconds: 2,
    weight_budget_bytes: 1073741824, kv_headroom_bytes: 524288, overhead_bytes: 0,
  });
  await saveResourceReserve('qwen3:8b', sample(), form, async (url, options) => {
    call = { url, options };
    return response(200, sample({ ...payload, revision: 'r2', enabled: true }));
  });
  const body = JSON.parse(call.options.body);
  assert.deepEqual(Object.keys(body).sort(), Object.keys(payload).sort());
  assert.equal(body.expected_num_ctx, 8192);
  assert.equal('num_ctx' in body, false);
  assert.equal(call.options.method, 'PUT');
});

test('MiB display and parsing preserve arbitrary exact byte values', () => {
  const rawBytes = 104857601;
  const text = bytesToMibInput(rawBytes);
  assert.equal(parseOptionalMibToBytes(text), rawBytes);
  assert.equal(parseOptionalMibToBytes('1,5'), 1572864);
  assert.throws(() => parseOptionalMibToBytes('0,0000001'), /Bytezahl/);
});

test('wait and poll intervals enforce their native integer ranges', () => {
  assert.equal(parseResourceReserveSeconds('1', 'wait_seconds'), 1);
  assert.equal(parseResourceReserveSeconds('3600', 'wait_seconds'), 3600);
  assert.equal(parseResourceReserveSeconds('60', 'poll_seconds'), 60);
  assert.throws(() => parseResourceReserveSeconds('', 'wait_seconds'), /festlegen/);
  assert.throws(() => parseResourceReserveSeconds('3601', 'wait_seconds'), /zwischen 1 und 3600/);
  assert.throws(() => parseResourceReserveSeconds('61', 'poll_seconds'), /zwischen 1 und 60/);
});

test('409 is surfaced after one PUT and never retried automatically', async () => {
  let puts = 0;
  await assert.rejects(saveResourceReserve('qwen3:8b', sample(), {
    enabled: false, memory_reserve_bytes: '0', disk_reserve_bytes: '0', wait_seconds: '1', poll_seconds: '1',
    weight_budget_bytes: '0', kv_headroom_bytes: '0', overhead_bytes: '0',
  }, async (_url, options) => {
    puts += options.method === 'PUT' ? 1 : 0;
    return response(409, {});
  }), error => error.kind === 'conflict');
  assert.equal(puts, 1);
});

test('rejects invalid snapshots and unsafe form values', () => {
  assert.throws(() => validateResourceReserveResponse(sample({ digest: '' }), 'qwen3:8b'), /ungültig/);
  assert.throws(() => parseOptionalMibToBytes('-1'), /MiB/);
  assert.throws(() => parseOptionalMibToBytes('0,0000001'), /Bytezahl/);
});
