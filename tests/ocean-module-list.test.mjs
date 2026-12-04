import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseCatalog} from '../src/lib/catalog-projection.mjs';
import {VIEWS, moduleListModel, viewFromSearch} from '../src/lib/ocean-system.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/catalog-projection.v1.json', import.meta.url), 'utf8'));
const catalog = mutate => {
  const body = structuredClone(fixture);
  mutate(body);
  return parseCatalog(body);
};
const moduleItem = (body, id) => body.items.find(item => item.type === 'module' && item.id === id);
const addModule = (body, sourceId, {id, name, category, installed, description = null}) => {
  const item = structuredClone(moduleItem(body, sourceId));
  item.id = id;
  item.name = name;
  item.aliases = [];
  item.category = category;
  item.description = description;
  item.measured.installed = installed;
  body.items.push(item);
  body.counts.module += 1;
  body.count += 1;
};

test('module list categories use readable names and merge internal memory/control aliases', () => {
  const model = moduleListModel(catalog(body => {
    moduleItem(body, 'alpha-core').category = '.MEMORY';
    moduleItem(body, 'beta-tool').category = '.CONTROL';
    addModule(body, 'alpha-core', {id: 'connector-a', name: 'Connector A', category: 'connectors', installed: false});
  }));
  assert.deepEqual(model.categories.map(category => category.label).sort(), ['Gedächtnis', 'Koordination und Steuerung', 'Konnektoren'].sort());
  assert.equal(model.categories.find(category => category.label === 'Gedächtnis').id, 'memory');
  assert.equal(model.categories.find(category => category.label === 'Koordination und Steuerung').id, 'coordination');
  assert.equal(viewFromSearch('?tab=ocean&view=modulliste'), 'modulliste');
  assert.ok(VIEWS.some(view => view.id === 'modulliste' && view.label === 'Modulliste'));
});

test('install status uses only measured installed and orders installed, not installed, unknown', () => {
  const model = moduleListModel(catalog(body => {
    const alpha = moduleItem(body, 'alpha-core');
    alpha.name = 'Zulu Memory'; alpha.category = 'memory'; alpha.status = 'planned'; alpha.measured.installed = true;
    const beta = moduleItem(body, 'beta-tool');
    beta.name = 'Beta Control'; beta.category = 'control'; beta.measured.installed = false;
    addModule(body, 'alpha-core', {id: 'alpha-memory', name: 'Alpha Memory', category: '.MEMORY', installed: true});
    addModule(body, 'beta-tool', {id: 'gamma-connector', name: 'Gamma Connector', category: 'connectors', installed: null});
  }));
  assert.deepEqual(model.sections.map(section => section.id), ['installed', 'not-installed', 'unknown']);
  assert.deepEqual(model.sections.map(section => section.rows.map(row => row.name)), [
    ['Alpha Memory', 'Zulu Memory'], ['Beta Control'], ['Gamma Connector'],
  ]);
  assert.equal(model.sections[0].rows[1].status, 'plan'); // declared status stays separate from install measurement
  assert.equal(model.sections[0].rows[1].installationLabel, 'Installiert');
  assert.equal(model.sections[1].rows[0].installationLabel, 'Nicht installiert');
  assert.equal(model.sections[2].rows[0].installationLabel, 'Installationsstatus unbekannt');
  assert.equal(model.sections[2].rows[0].description, null);
  const memory = moduleListModel(catalog(body => {
    moduleItem(body, 'alpha-core').category = '.MEMORY';
    moduleItem(body, 'beta-tool').category = 'control';
    addModule(body, 'alpha-core', {id: 'alpha-memory', name: 'Alpha Memory', category: 'memory', installed: false});
  }), {category: 'memory'});
  assert.equal(memory.total, 3);
  assert.equal(memory.hits, 2);
  assert.deepEqual(memory.rows.map(row => row.id), ['alpha-memory', 'alpha-core']); // not installed before unknown
});
