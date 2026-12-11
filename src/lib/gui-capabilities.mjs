function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function capabilityProvider(value) {
  if (!isRecord(value)) return null;
  if (value.schema === 'ellmos.gui.capabilities.v1') return 'bach';
  if (value.schema === 'mile201.gui.capabilities.v1' && value.system?.id === 'mile201') return 'mile201';
  return null;
}

export function nativeGuiFacts(value, {includeSourceCommit = true} = {}) {
  if (capabilityProvider(value) !== 'mile201') return [];
  const count = value.gui?.files_verified;
  const revision = value.gui?.source_commit;
  const yesNo = flag => flag === true ? 'Ja' : flag === false ? 'Nein' : 'Unbekannt';
  const facts = [
    ['DB-Schema', Number.isSafeInteger(value.schema_version) && value.schema_version > 0 ? value.schema_version : 'Unbekannt'],
    ['GUI-Dateiintegrität', yesNo(value.gui?.integrity_verified)],
    ['Geprüfte GUI-Dateien', Number.isSafeInteger(count) && count >= 0 ? count : 'Unbekannt'],
    ['GUI-Release-Pin bestätigt', yesNo(value.gui?.release_pin_verified)],
  ];
  if (includeSourceCommit) {
    facts.push(['GUI-Quellcommit', typeof revision === 'string' && /^[a-f0-9]{40}$/.test(revision) ? revision : 'Unbekannt']);
  }
  return facts;
}
