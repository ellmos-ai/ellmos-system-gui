import assert from 'node:assert/strict';
import test from 'node:test';
import {capabilityProvider, nativeGuiFacts} from '../src/lib/gui-capabilities.mjs';
import {parseCapabilities} from '../src/lib/governance-readers.mjs';
import {hasAdvertisedReadRoute, installerActionState, liveReleaseState} from '../src/lib/installation-updates-model.mjs';
import {declarationState, SUBSCRIPTION_AGENTS_PATHS} from '../src/lib/subscription-agents-client.mjs';

const native = {
  schema: 'mile201.gui.capabilities.v1', schema_version: 7,
  system: {id: 'mile201', adapter_version: '0.1.0'},
  gui: {source_commit: 'a'.repeat(40), files_verified: 421, integrity_verified: true, release_pin_verified: false},
  kit: {installed: true, served: true, installed_files_verified: 421, release_pin_verified: false},
  modules: {'policy-registry': {adapter_registered: true, available: false, runtime_verified: false, reason_code: 'optional_module_not_installed'}},
  endpoints: [{method: 'GET', path: '/api/gui/capabilities', kind: 'read', available: true, auth: 'device-bearer'}],
};

test('mile201 reports database schema, file integrity, and release pin independently', () => {
  const parsed = parseCapabilities(native);
  assert.deepEqual(Object.fromEntries(parsed.nativeFacts), {
    'DB-Schema': 7, 'GUI-Quellcommit': 'a'.repeat(40), 'GUI-Dateiintegrität': 'Ja',
    'Geprüfte GUI-Dateien': 421, 'GUI-Release-Pin bestätigt': 'Nein',
  });
  assert.equal(parsed.policy.adapter_registered, true);
  assert.equal(parsed.policy.available, false);
  assert.equal(parsed.policy.runtime_verified, false);
  assert.equal(parsed.nativePolicyReadDeclared, false);
  assert.equal(hasAdvertisedReadRoute(native, '/api/gui/capabilities'), true);
  assert.equal(installerActionState(native).enabled, false);
  assert.equal(liveReleaseState(native), 'unavailable');
  assert.equal(declarationState(native), 'unavailable');
});

test('an installed native kit or declared POST does not confer an unsupported action', () => {
  const missing = {...native, gui: undefined};
  assert.equal(Object.fromEntries(nativeGuiFacts(missing))['GUI-Dateiintegrität'], 'Unbekannt');
  assert.equal(Object.fromEntries(nativeGuiFacts(missing))['GUI-Release-Pin bestätigt'], 'Unbekannt');
  const route = {method: 'POST', path: SUBSCRIPTION_AGENTS_PATHS.compose, available: true};
  assert.equal(declarationState({...native, endpoints: [route]}), 'unknown');
  assert.equal(declarationState({...native, system: {id: 'unverified'}}), 'unknown');
  const installed = {...native, modules: {'policy-registry': {available:true,runtime_verified:true}}};
  assert.equal(parseCapabilities(installed).nativePolicyReadDeclared, false);
  assert.equal(parseCapabilities({...installed, endpoints:undefined}).nativePolicyReadDeclared, null);
  assert.throws(() => parseCapabilities({...native, schema: 'unknown'}));
});

test('BACH retains its original kit and compose contract', () => {
  const legacy = {
    schema: 'ellmos.gui.capabilities.v1', schema_version: 1,
    kit: {verified: true, revision: 'synthetic'}, modules: {},
    endpoints: [{method: 'POST', path: SUBSCRIPTION_AGENTS_PATHS.compose, available: true}],
  };
  assert.equal(capabilityProvider(legacy), 'bach');
  assert.equal(parseCapabilities(legacy).kit.verified, true);
  assert.deepEqual(nativeGuiFacts(legacy), []);
  assert.equal(declarationState(legacy), 'available');
});
