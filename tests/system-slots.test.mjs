import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createAvatar} from '../src/lib/agent-avatar.mjs';
import {createSymbol} from '../src/lib/ticket-symbol.mjs';
import * as AgentOverview from '../src/lib/agent-overview.mjs';
import * as AgentTile from '../src/lib/agent-tile.mjs';

const page = readFileSync(new URL('../src/pages/agenten/running.astro', import.meta.url), 'utf8');
const snippet = (start, end) => page.slice(page.indexOf(start), page.indexOf(end, page.indexOf(start))).trim();

test('Running inline scripts parse', () => {
  for (const source of [page]) {
    for (const script of source.matchAll(/<script\b(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
      // Astro compiles its module imports; vm.Script checks browser inline code.
      if(!/\bis:inline\b/.test(script[1]))continue;
      new vm.Script(script[2]);
    }
  }
});

test('core configuration conflicts reject before a success response', async () => {
  const request = vm.runInNewContext('(' + snippet('async function coreRequest(', 'async function loadCoreSlots(') + ')', {
    coreRefreshEpoch: 0,
    fetch: async () => ({ok:false, status:409, json:async () => ({detail:'Konfiguration wurde inzwischen geändert'})})
  });
  await assert.rejects(request('/buddha_chat', 'PUT', {configuration_version:'a'.repeat(64)}), /inzwischen geändert/);
});

function renderer() {
  const elements = [];
  const target = {children:[], replaceChildren(...children) {this.children = children;}, append(...children) {this.children.push(...children);}};
  const runningTarget = {children:[],replaceChildren(...children){this.children=children;},append(...children){this.children.push(...children);}};
  const document = {
    getElementById: id => id==='core-slot-editor'?{dataset:{portraitAtlas:'/_astro/portraits.abc.png',
      ticketSymbols:JSON.stringify({topics_ai:'/_astro/topics_ai.abc.svg'})}}:id==='running-system-slots-list'?runningTarget:target,
    createElement(tag) {
      const node = {tag, dataset:{}, style:{}, attributes:{}, children:[], handlers:{},
        append(...children) {this.children.push(...children);},
        setAttribute(name, value) {this.attributes[name] = value;},
        addEventListener(name, handler) {this.handlers[name] = handler;}
      };
      elements.push(node); return node;
    }
  };
  const switches = [];
  const context = vm.createContext({document, coreRefreshEpoch:0, coreConfigVersion:null, coreAgents:[], coreCatalog:{},
    window:{BachAvatars:{createAvatar},BachSymbols:{createSymbol},BachAgentOverview:AgentOverview,BachAgentTile:AgentTile},
    openCoreEditor(){}, toggleCoreSlot(...args){switches.push(args);}});
  vm.runInContext(snippet('function coreAgentAccessLabel(', 'const runningGroupStates'), context);
  vm.runInContext(snippet('function coreElement(', 'function coreField('), context);
  const render = vm.runInContext('(' + snippet('function renderCoreAgents(', 'async function coreRequest(') + ')', context);
  return {render, elements, target, runningTarget, switches};
}

test('stored Running alone cannot produce a Running badge or visible editor form', () => {
  const h = renderer();
  h.render({configuration_version:'a'.repeat(64), agents:[{id:'buddha_chat', name:'Assistent', enabled:true,
    backend:'ollama', model:'qwen', running:true, status:'running', runtime_verified:false}]});
  assert.ok(h.elements.some(element => element.textContent === 'Status unbekannt'));
  assert.ok(!h.elements.some(element => element.textContent === 'Running'));
  assert.ok(!h.elements.some(element => ['input','textarea','select'].includes(element.tag)));
  assert.ok(h.elements.some(element=>element.dataset.avatarPreset==='preset:companion'));
});

test('action buttons use clear verbs (Pausieren, Starten, Fortsetzen) and send the matching desired state', () => {
  const h = renderer();
  h.render({configuration_version:'a'.repeat(64), agents:[
    {id:'buddha_chat', name:'Buddha Chat', enabled:true, backend:'ollama', model:'qwen', runtime_verified:true, running:false},
    {id:'worker-idle', name:'Boss', execution_kind:'worker', enabled:true, status:'ready', backend:'ollama', model:'qwen', runtime_verified:true, running:false, worker_active:false},
    {id:'worker-paused', name:'Experte', execution_kind:'worker', enabled:false, status:'paused', backend:'ollama', model:'qwen', runtime_verified:true, running:false, worker_active:false},
  ]});
  const runButtons = h.elements.filter(element => element.dataset?.action === 'run');
  assert.deepEqual(runButtons.map(b => b.textContent), ['Pausieren', 'Starten', 'Fortsetzen']);
  runButtons[0].handlers.click();
  runButtons[1].handlers.click();
  runButtons[2].handlers.click();
  assert.deepEqual(h.switches, [['buddha_chat', false], ['worker-idle', true], ['worker-paused', true]]);
  assert.ok(h.elements.some(element => element.href === '/chat?slot_id=buddha_chat'));
});



test('a rejected worker toggle shows the backend detail verbatim and reloads confirmed slot state', async () => {
  const feedback = {textContent:''};
  let reloads = 0;
  const toggle = vm.runInNewContext('(' + snippet('async function toggleCoreSlot(', '// ── OPENROUTER CATALOG ──') + ')', {
    coreConfigVersion:'revision-test',
    coreRequest:async () => { throw new Error('Konfiguration gespeichert; Start blockiert: Ressourcenreserve fehlt.'); },
    document:{getElementById:id => id === 'core-agent-feedback' ? feedback : null},
    loadCoreSlots:async () => { reloads += 1; },
  });
  await toggle('worker-synthetic', true);
  assert.equal(feedback.textContent, 'Konfiguration gespeichert; Start blockiert: Ressourcenreserve fehlt.');
  assert.equal(reloads, 1);
});

test('timeline uses real activity events with safe DOM text rendering', () => {
  const source = snippet('async function refreshActivity()', '// ── WERKSTATT ABHOLEN');
  assert.match(source, /core-agents\/timeline/);
  assert.doesNotMatch(source, /created_at|\/api\/tasks/);
  assert.match(source, /BachTaskTimelineView/);
  assert.match(source, /link\.textContent = view\.description/);
  assert.match(source, /descriptionCell\.append\(link\)/);
  assert.doesNotMatch(source, /innerHTML/);
});



test('Hermes access stays unknown without route evidence', () => {
  const h = renderer();
  h.render({agents:[{id:'buddha_chat', name:'Hermes', enabled:true, backend:'hermes', model:'api-model'}]});
  assert.ok(h.elements.some(element => element.textContent === 'Unbekannt · hermes'));
});
