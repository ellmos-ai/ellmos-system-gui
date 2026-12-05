import test from 'node:test';
import assert from 'node:assert/strict';
import {filterMcpStandardItems, isLegacyBachMcp} from '../src/lib/capability-board-ui.mjs';

const legacyIds = [
  'bach-codecommander',
  'bach-filecommander',
  'bach-servercommander',
  'bach-homebase',
];

const inventory = [
  ...legacyIds.map(id => ({id, name: id})),
  {id: 'ellmos-codecommander-mcp', name: 'CodeCommander'},
  {id: 'ellmos-filecommander-mcp', name: 'FileCommander'},
  {id: 'ellmos-homebase-mcp', name: 'Homebase'},
  {id: 'ellmos-servercommander-mcp', name: 'ServerCommander'},
  {id: 'bach-codecommander-next', name: 'CodeCommander Next'},
];

test('only exact historical BACH MCP aliases are classified as legacy', () => {
  for (const id of legacyIds) assert.equal(isLegacyBachMcp({id}), true, id);
  for (const id of [
    'ellmos-codecommander-mcp',
    'ellmos-filecommander-mcp',
    'ellmos-homebase-mcp',
    'ellmos-servercommander-mcp',
    'bach-codecommander-next',
  ]) assert.equal(isLegacyBachMcp({id}), false, id);
});

test('the MCP standard list hides legacy aliases but preserves an exact direct-link target', () => {
  assert.deepEqual(
    filterMcpStandardItems(inventory).map(item => item.id),
    ['ellmos-codecommander-mcp', 'ellmos-filecommander-mcp', 'ellmos-homebase-mcp', 'ellmos-servercommander-mcp', 'bach-codecommander-next'],
  );

  for (const id of legacyIds) {
    const visible = filterMcpStandardItems(inventory, id).map(item => item.id);
    assert.ok(visible.includes(id), `${id} direct link remains visible`);
    assert.equal(visible.filter(itemId => legacyIds.includes(itemId)).length, 1);
  }
});
