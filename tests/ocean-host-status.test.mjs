import test from 'node:test';
import assert from 'node:assert/strict';
import { oceanHostStatus } from '../src/lib/ocean-host-status.mjs';

const now = Date.parse('2026-12-11T10:00:00Z');
const origin = {
  schema: 'ellmos-system-gui.backend-origin.v1',
  mode: 'server',
  connection_verified: true,
  schema_verified: true,
  instance_verified: true,
  adapter_binding_verified: true,
  instance_label: 'Fiktives Backend',
};
const cockpit = (overrides = {}) => ({
  fackel: {
    capacity: {
      state: 'measured',
      source: 'ollama_ps_and_fackel_capacity',
      observed_at: '2026-12-11T09:59:00Z',
      loaded_models: ['Fiktives Modell'],
      loaded_model_count: 1,
      used_gib: 5.5,
      capacity_gib: 24,
      ...overrides,
    },
  },
});

test('no source leaves every status unconfirmed', () => {
  assert.deepEqual(oceanHostStatus(null, null, now), {
    backend: 'Backend-Herkunft nicht bestätigt',
    models: 'Modellbelegung nicht bestätigt.',
    memory: 'RAM-Belegung nicht bestätigt.',
  });
});

test('the verified instance and measured readings are displayed independently', () => {
  assert.deepEqual(oceanHostStatus(origin, cockpit(), now), {
    backend: 'Backend bestätigt · Server. Bestätigte Instanz: Fiktives Backend',
    models: 'Fiktives Modell',
    memory: '5,5 von 24 GiB belegt',
  });
  assert.equal(oceanHostStatus(origin, null, now).memory, 'RAM-Belegung nicht bestätigt.');
  assert.equal(oceanHostStatus(null, cockpit(), now).models, 'Fiktives Modell');
});

test('an observed empty provider list is distinct from absent or unsupported model data', () => {
  const empty = { loaded_models: [], loaded_model_count: 0 };
  assert.deepEqual(oceanHostStatus(origin, cockpit({ ...empty, state: 'partial' }), now), {
    backend: 'Backend bestätigt · Server. Bestätigte Instanz: Fiktives Backend',
    models: 'Ollama meldet keine geladenen Modelle.',
    memory: 'RAM-Belegung nicht bestätigt.',
  });
  for (const overrides of [
    { ...empty, state: 'unknown' },
    { ...empty, source: 'example' },
    { ...empty, observed_at: '2026-12-11T09:50:00Z' },
    { ...empty, observed_at: {} },
    { loaded_models: [], loaded_model_count: 1 },
  ]) {
    const status = oceanHostStatus({ ...origin, instance_verified: false }, cockpit(overrides), now);
    assert.equal(status.backend, 'Backend-Herkunft nicht bestätigt');
    assert.equal(status.models, 'Modellbelegung nicht bestätigt.');
    assert.equal(status.memory, 'RAM-Belegung nicht bestätigt.');
  }
});
