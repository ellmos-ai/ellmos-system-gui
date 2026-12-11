// View models for System/Ocean (#2017 Schaltplan + Gesamtschaltplan, #2019 Satelliten).
// Input: a catalog validated by parseCatalog(). Its `architecture` (areas, edges, layers) is the CURATED intent projected by the
// adapter from the authored Schaltplan file (basis "declared"), never a measurement; modules, counts and git facts come
// from the other catalog sources. Without an available architecture every module is shown as unassigned.
import {itemsOfType} from './catalog-projection.mjs';
import {gitSnapshot, measuredSummary} from './catalog-views.mjs';

export const VIEWS = [
  {id: 'schaltplan', label: 'Schaltplan'},
  {id: 'modulliste', label: 'Modulliste'},
  {id: 'gesamtschaltplan', label: 'Gesamtschaltplan'},
  {id: 'satelliten', label: 'Satelliten'},
];
export const viewFromSearch = search => {
  const view = new URLSearchParams(search).get('view');
  return VIEWS.some(v => v.id === view) ? view : VIEWS[0].id;
};

// Status buckets follow the legacy map: ok = active/released, plan = planned, everything else with a value = dev.
// No status at all stays "unknown" - it is never rounded up to "ok".
export function statusClass(status) {
  if (!status) return 'unknown';
  const s = status.toLowerCase();
  if (['active', 'released', 'stable', 'ok'].includes(s)) return 'ok';
  if (s === 'planned' || s === 'plan') return 'plan';
  return 'dev';
}
// The catalog status is DECLARED. "aktiv" here never means "läuft": runtime semantics only come from measured values.
export const STATUS_LABEL = {ok: 'Katalogstatus aktiv (deklariert)', dev: 'Katalogstatus in Entwicklung (deklariert)',
  plan: 'Katalogstatus geplant (deklariert)', unknown: 'Katalogstatus unbekannt'};
export const isPublic = item => typeof item.visibility === 'string' && item.visibility.toLowerCase().startsWith('public');
export const visibilityLabel = item => item.visibility || 'Sichtbarkeit unbekannt';

export function safeRepoUrl(item) {
  if (!item.repository || isPublic(item) === false) return null;
  try { const url = new URL(item.repository.replace(/\.git$/, '')); return url.protocol === 'https:' ? url.href : null; }
  catch { return null; }
}

// Org of a module: only what its repository URL declares (https://github.com/<org>/<repo>); otherwise unknown.
export function moduleOrg(item) {
  if (item.org) return item.org;
  const match = /^https:\/\/github\.com\/([^/]+)\//.exec(item.repository || '');
  return match ? match[1] : null;
}

const matches = (item, query) => {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return true;
  return [item.id, item.name, item.description, item.category, ...item.provides, ...item.requires].some(v => v && v.toLowerCase().includes(needle));
};

// Who provides a capability: declared in provides[] of catalog modules. Unresolved requirements stay visible.
export function capabilityLinks(catalog, item) {
  const modules = itemsOfType(catalog, 'module');
  return {
    provides: item.provides.map(cap => ({capability: cap, consumers: modules.filter(m => m.id !== item.id && m.requires.concat(m.optional).includes(cap)).map(m => m.name)})),
    requires: item.requires.map(cap => ({capability: cap, requirement: 'required', providers: modules.filter(m => m.id !== item.id && m.provides.includes(cap)).map(m => m.name)})).concat(
      item.optional.map(cap => ({capability: cap, requirement: 'optional', providers: modules.filter(m => m.id !== item.id && m.provides.includes(cap)).map(m => m.name)}))),
  };
}

export function moduleCard(catalog, item) {
  return {
    key: 'module:' + item.id, id: item.id, name: item.name, description: item.description, descriptionI18n: item.descriptionI18n, version: item.version, area: item.category,
    status: statusClass(item.status), statusRaw: item.status, visibility: visibilityLabel(item), isPublic: isPublic(item),
    repoUrl: safeRepoUrl(item), git: gitSnapshot(item.git), measured: measuredSummary(item), links: capabilityLinks(catalog, item),
    ...(item.publicArchiveUrl ? {publicArchiveUrl: item.publicArchiveUrl} : {}),
  };
}

const CATEGORY_GROUPS = new Map([
  ['memory', 'memory'], ['memories', 'memory'],
  ['control', 'coordination'], ['coordination', 'coordination'], ['orchestration', 'coordination'],
  ['connector', 'connectors'], ['connectors', 'connectors'], ['integration', 'connectors'], ['integrations', 'connectors'],
  ['runtime', 'runtime'], ['run time', 'runtime'], ['execution', 'runtime'],
  ['tool', 'tools'], ['tools', 'tools'], ['knowledge', 'knowledge'], ['sync', 'sync'], ['quality', 'quality'],
  ['domains', 'domains'], ['meta', 'meta'],
]);
const CATEGORY_LABELS = {
  memory: 'Gedächtnis', coordination: 'Koordination und Steuerung', connectors: 'Konnektoren', runtime: 'Laufzeit',
  tools: 'Werkzeuge', knowledge: 'Wissen', sync: 'Synchronisierung', quality: 'Qualität', domains: 'Fachbereiche', meta: 'Metadaten',
};
const normalizedCategory = value => String(value || '').trim().replace(/^\.+/, '').toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');

function categoryDescriptor(category, areas) {
  const raw = typeof category === 'string' ? category.trim() : '';
  if (!raw) return {id: 'uncategorized', label: 'Ohne Kategorie'};
  const normalized = normalizedCategory(raw);
  const group = CATEGORY_GROUPS.get(normalized);
  if (group) return {id: group, label: CATEGORY_LABELS[group]};
  const area = areas.get(raw);
  const declared = area?.name?.de?.trim();
  if (declared && !declared.startsWith('.')) return {id: 'category:' + raw, label: declared};
  const label = normalized.split(' ').filter(Boolean).map(word => word[0].toLocaleUpperCase('de') + word.slice(1)).join(' ');
  return {id: 'category:' + raw, label: label || 'Ohne Kategorie'};
}

const installState = item => item.measured.installed === true ? 'installed' : item.measured.installed === false ? 'not-installed' : 'unknown';
const INSTALLATION_LABELS = {installed: 'Installiert', 'not-installed': 'Nicht installiert', unknown: 'Installationsstatus unbekannt'};

export function moduleListModel(catalog, filters = {}) {
  const areas = new Map(catalog.architecture.areas.map(area => [area.id, area]));
  const modules = itemsOfType(catalog, 'module').map(item => {
    const category = categoryDescriptor(item.category, areas);
    const state = installState(item);
    return {...moduleCard(catalog, item), categoryId: category.id, categoryLabel: category.label, installationState: state, installationLabel: INSTALLATION_LABELS[state]};
  });
  const counts = new Map();
  for (const module of modules) {
    const current = counts.get(module.categoryId) || {id: module.categoryId, label: module.categoryLabel, count: 0};
    current.count += 1;
    counts.set(module.categoryId, current);
  }
  const categories = [...counts.values()].sort((a, b) => a.label.localeCompare(b.label, 'de') || a.id.localeCompare(b.id));
  const needle = String(filters.query || '').trim().toLocaleLowerCase('de');
  const rows = modules.filter(module => (!filters.category || module.categoryId === filters.category) &&
    (!needle || [module.name, module.id, module.description, module.descriptionI18n?.de, module.descriptionI18n?.en, module.categoryLabel].some(value => typeof value === 'string' && value.toLocaleLowerCase('de').includes(needle))))
    .sort((a, b) => {
      const stateOrder = {installed: 0, 'not-installed': 1, unknown: 2};
      return stateOrder[a.installationState] - stateOrder[b.installationState] || a.name.localeCompare(b.name, 'de', {sensitivity: 'base'}) || a.id.localeCompare(b.id);
    });
  const sections = ['installed', 'not-installed', 'unknown'].map(id => ({
    id, label: INSTALLATION_LABELS[id], rows: rows.filter(module => module.installationState === id),
  })).filter(section => section.rows.length);
  return {categories, rows, sections, total: modules.length, hits: rows.length};
}

// ---------------------------------------------------------------- Schaltplan
export function schaltplanModel(catalog, filters = {}) {
  const authored = catalog.architecture;
  const modules = itemsOfType(catalog, 'module');
  const areaIds = new Set(authored.areas.map(a => a.id));
  const visible = item => matches(item, filters.query) && (!filters.publicOnly || isPublic(item));
  const zone = (id, dir, name, q, desc, items, cross) => ({id, dir, name, q, desc, cross: !!cross, modules: items.map(item => Object.assign(moduleCard(catalog, item), {hit: visible(item)}))});
  const zones = authored.areas.map(a => zone(a.id, a.dir, a.name, a.q, a.desc, modules.filter(m => m.category === a.id), a.cross));
  const orphans = modules.filter(m => !areaIds.has(m.category));
  const unassigned = orphans.length ? zone('_unassigned', '', {de: 'Ohne deklarierten Bereich', en: 'No declared area'},
    {de: 'Kategorie nicht im kuratierten Schaltplan', en: 'Category not in the curated map'},
    {de: 'Diese Module tragen eine Kategorie, die der kuratierte Schaltplan nicht kennt. Sie sind nicht verdrahtet.', en: 'These modules carry a category the curated map does not know. They are not wired.'}, orphans) : null;
  return {
    zones, unassigned, edges: authored.edges, layers: authored.layers, icons: authored.icons, ui: authored.ui,
    architecture: {available: authored.available, adapterSupport: authored.adapterSupport, sourceId: authored.sourceId, note: authored.edgesNote},
    total: catalog.counts.module ?? 0, hits: modules.filter(visible).length,
    emptyZones: zones.filter(z => !z.modules.length).map(z => z.id),
  };
}

// ---------------------------------------------------------------- Gesamtschaltplan
// Modules + satellites in the architecture columns. The projection carries NO repo tier, so none is shown or invented.
function entry(catalog, item) {
  return {
    key: item.type + ':' + item.id, type: item.type, kind: item.type === 'module' ? 'Modul' : 'Satellit', id: item.id, name: item.name,
    org: moduleOrg(item), visibility: visibilityLabel(item), isPublic: isPublic(item), column: item.category,
    ...(item.publicArchiveUrl ? {publicArchiveUrl: item.publicArchiveUrl} : {}),
    provides: item.provides.length, requires: item.requires.length + item.optional.length, git: gitSnapshot(item.git), description: item.description, descriptionI18n: item.descriptionI18n,
  };
}

export function gesamtModel(catalog, filters = {}) {
  const authored = catalog.architecture;
  const items = itemsOfType(catalog, 'module').concat(itemsOfType(catalog, 'satellite'));
  const all = items.map(item => entry(catalog, item));
  const areaIds = new Set(authored.areas.map(a => a.id));
  const keep = (e, item) => matches(item, filters.query) && (!filters.org || e.org === filters.org) && (!filters.visibility || e.visibility === filters.visibility);
  const hits = all.filter((e, i) => keep(e, items[i]));
  const columns = authored.areas.map(a => ({id: a.id, dir: a.dir, name: a.name, entries: hits.filter(e => e.column === a.id)}));
  const other = hits.filter(e => !areaIds.has(e.column));
  const countBy = key => { const m = new Map(); for (const e of all) { const k = e[key] || 'unbekannt'; m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  const modules = itemsOfType(catalog, 'module');
  const provisions = modules.filter(m => m.provides.length).map(m => ({module: m.name, capabilities: capabilityLinks(catalog, m).provides}));
  const wiring = modules.filter(m => m.requires.length || m.optional.length).map(m => ({module: m.name, links: capabilityLinks(catalog, m).requires}));
  return {
    columns, other, orgs: countBy('org'), visibilities: countBy('visibility'),
    total: (catalog.counts.module ?? 0) + (catalog.counts.satellite ?? 0), hits: hits.length, wiring, provisions,
    tierNote: 'Die Katalogprojektion enthält keine Repo-Tiers; sie werden hier weder gezeigt noch ergänzt.',
  };
}

// ---------------------------------------------------------------- Satelliten
export function satelliteRows(catalog) {
  return itemsOfType(catalog, 'satellite').map(item => ({
    key: 'satellite:' + item.id, id: item.id, name: item.name, description: item.description, org: item.org, domain: item.category,
    visibility: visibilityLabel(item), provenance: item.provenance, upstream: item.upstream,
    gitState: item.git.state, git: gitSnapshot(item.git), gitHost: item.git.host, gitBranch: item.git.branch, observedAt: item.git.observedAt,
    gitHosts: item.gitHosts.map(g => g.host).filter(Boolean),
  }));
}

export function satelliteModel(catalog, filters = {}) {
  const rows = satelliteRows(catalog);
  const needle = String(filters.query || '').trim().toLowerCase();
  const hits = rows.filter(r => (!filters.org || r.org === filters.org) && (!filters.domain || r.domain === filters.domain) &&
    (!filters.gitState || r.gitState === filters.gitState) &&
    (!needle || [r.id, r.name, r.description, r.domain, r.upstream].some(v => v && v.toLowerCase().includes(needle))));
  const tally = key => { const m = new Map(); for (const r of rows) { const k = r[key] || 'unbekannt'; m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  return {
    rows: hits, total: catalog.counts.satellite ?? 0, hits: hits.length,
    orgs: tally('org'), domains: tally('domain'), gitStates: tally('gitState'),
  };
}
