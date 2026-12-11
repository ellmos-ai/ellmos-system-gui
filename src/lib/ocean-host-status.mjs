import { describeBackendOrigin } from './settings-connections.mjs';

const format = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

export function oceanHostStatus(origin, cockpit, now = Date.now()) {
  const backend = describeBackendOrigin(origin);
  const capacity = cockpit?.fackel?.capacity;
  const observed = typeof capacity?.observed_at === 'string' ? Date.parse(capacity.observed_at) : NaN;
  const names = capacity?.loaded_models;
  const modelsObserved = capacity?.source === 'ollama_ps_and_fackel_capacity'
    && ['measured', 'partial'].includes(capacity.state)
    && Number.isFinite(observed) && Math.abs(now - observed) <= 300000
    && Array.isArray(names) && names.every(name => typeof name === 'string' && name.trim())
    && capacity.loaded_model_count === names.length;
  const memoryObserved = modelsObserved && capacity.state === 'measured'
    && Number.isFinite(capacity.used_gib) && capacity.used_gib >= 0
    && Number.isFinite(capacity.capacity_gib) && capacity.capacity_gib > 0;

  return {
    backend: backend.verified ? backend.summary + '. ' + backend.instance : backend.summary,
    models: modelsObserved
      ? (names.length ? names.join(', ') : 'Ollama meldet keine geladenen Modelle.')
      : 'Modellbelegung nicht bestätigt.',
    memory: memoryObserved
      ? format.format(capacity.used_gib) + ' von ' + format.format(capacity.capacity_gib) + ' GiB belegt'
      : 'RAM-Belegung nicht bestätigt.',
  };
}
