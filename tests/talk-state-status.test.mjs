import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const talk = readFileSync(new URL("../src/pages/talk.astro", import.meta.url), "utf8");
const start = talk.indexOf('      fetch("/api/talk/state")');
const end = talk.indexOf('      fetch("/api/voice/status")', start);
assert.ok(start >= 0 && end > start, "Talk state request must remain before the independent voice status request");
const stateRequest = talk.slice(start, end);

async function loadState(fetcher) {
  const apiStatus = {textContent: "Prüfe /api/talk/state …"};
  let applied = null;
  const context = vm.createContext({
    apiStatus,
    active: false,
    wakewordInput: {value: "Hey Buddha"},
    fetch: fetcher,
    applyVisualState: value => { applied = value; },
  });
  vm.runInContext(stateRequest, context);
  await new Promise(resolve => setImmediate(resolve));
  return {apiStatus, applied};
}

test("failed Talk state GET replaces the indefinite checking text with a clear unavailable status", async () => {
  const calls = [];
  const result = await loadState(async (url, options) => {
    calls.push({url, options});
    return {ok: false, status: 503};
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/talk/state");
  assert.equal(calls[0].options, undefined, "initial status read remains a GET");
  assert.match(result.apiStatus.textContent, /Talk-Status derzeit nicht verfügbar.*prüfe die Verbindung/);
  assert.doesNotMatch(result.apiStatus.textContent, /Verbunden|bereit/);
  assert.equal(result.applied, null);
});

test("successful Talk state still applies the state and shows the existing connected message", async () => {
  const payload = {persona: "buddha", mode: "idle"};
  const result = await loadState(async url => {
    assert.equal(url, "/api/talk/state");
    return {ok: true, json: async () => payload};
  });
  assert.deepEqual(result.applied, payload);
  assert.match(result.apiStatus.textContent, /Verbunden mit ellmos-talk Engine/);
});
