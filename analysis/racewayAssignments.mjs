// @ts-check
/**
 * Which raceways a cable is assigned to, and whether they are on the schedule.
 * Apart from scheduleWorkflow.mjs because dataStore.mjs needs it on every page.
 */

export function hasValue(value) {
  if (Array.isArray(value)) return value.some(hasValue);
  if (value && typeof value === 'object') return Object.values(value).some(hasValue);
  return value !== null && value !== undefined && String(value).trim() !== '';
}

export function meaningfulRecords(records) {
  return Array.isArray(records)
    ? records.filter(row => row && typeof row === 'object' && Object.values(row).some(hasValue))
    : [];
}

export function fieldValue(record, names) {
  for (const name of names) {
    if (hasValue(record?.[name])) return record[name];
  }
  return '';
}

export function normalized(value) {
  return String(value || '').trim();
}

export function normalizedKey(value) {
  return normalized(value).toLowerCase();
}

export function cableTag(cable) {
  return fieldValue(cable, ['tag', 'name', 'id', 'cable_id', 'cableId', 'ref']);
}

export function cableRaceway(cable) {
  return fieldValue(cable, [
    'raceway_ids',
    'racewayIds',
    'raceway_id',
    'racewayId',
    'raceway',
    'route_preference',
    'manual_path',
    'tray_id',
    'trayId',
    'conduit_id',
    'conduitId',
    'ductbank_id',
    'ductbankId',
    'route',
    'path'
  ]);
}

function splitRacewayRefs(value) {
  if (Array.isArray(value)) {
    return value.flatMap(item => splitRacewayRefs(item));
  }
  if (value && typeof value === 'object') {
    return splitRacewayRefs(fieldValue(value, ['tray_id', 'trayId', 'raceway_id', 'racewayId', 'conduit_id', 'conduitId', 'id', 'tag', 'ref']));
  }
  const text = normalized(value);
  if (!text) return [];
  const coordinatePath = /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?(\s*;\s*-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?)+$/;
  if (coordinatePath.test(text)) return [];
  return text
    .split(/[,;|>\n]+/)
    .map(part => part.trim())
    .filter(Boolean);
}

export function getCableAssignedRacewayIds(cable) {
  return splitRacewayRefs(cableRaceway(cable));
}

function addRacewayAliases(map, values) {
  values.map(normalized).filter(Boolean).forEach(value => {
    const key = normalizedKey(value);
    if (key && !map.has(key)) map.set(key, value);
  });
}

/** @param {{ ductbanks?: object[], trays?: object[], conduits?: object[] }} [input] */
function collectRacewayAliases({ ductbanks = [], trays = [], conduits = [] } = {}) {
  const aliases = new Map();
  meaningfulRecords(trays).forEach(tray => {
    addRacewayAliases(aliases, ['tray_id', 'trayId', 'id', 'tag', 'ref'].map(field => tray[field]));
  });
  meaningfulRecords(conduits).forEach(conduit => {
    const conduitIds = ['tray_id', 'trayId', 'conduit_id', 'conduitId', 'id', 'tag', 'ref'].map(field => conduit[field]);
    const parentIds = ['ductbankTag', 'ductbank_id', 'ductbankId'].map(field => conduit[field]).filter(hasValue);
    addRacewayAliases(aliases, conduitIds);
    parentIds.forEach(parent => {
      ['conduit_id', 'conduitId', 'id', 'tag', 'ref'].forEach(field => {
        if (hasValue(conduit[field])) addRacewayAliases(aliases, [`${parent}-${conduit[field]}`]);
      });
    });
  });
  meaningfulRecords(ductbanks).forEach(ductbank => {
    const parentIds = ['tag', 'ductbank_id', 'ductbankId', 'id', 'ref'].map(field => ductbank[field]).filter(hasValue);
    addRacewayAliases(aliases, parentIds);
    meaningfulRecords(ductbank.conduits).forEach(conduit => {
      addRacewayAliases(aliases, ['tray_id', 'trayId', 'conduit_id', 'conduitId', 'id', 'tag', 'ref'].map(field => conduit[field]));
      parentIds.forEach(parent => {
        ['conduit_id', 'conduitId', 'id', 'tag', 'ref'].forEach(field => {
          if (hasValue(conduit[field])) addRacewayAliases(aliases, [`${parent}-${conduit[field]}`]);
        });
      });
    });
  });
  return aliases;
}

/**
 * Raceway assignments that name no raceway on the schedule.
 * @param {{cables?: Object[], trays?: Object[], conduits?: Object[], ductbanks?: Object[]}} [records]
 * @returns {Array<{ cable: string, raceway: string }>}
 */
export function findMissingRacewayAssignments({ cables = [], trays = [], conduits = [], ductbanks = [] } = {}) {
  const racewayAliases = collectRacewayAliases({ ductbanks, trays, conduits });
  return meaningfulRecords(cables).flatMap(cable => {
    const cableId = normalized(cableTag(cable)) || normalized(cable.name) || '(untagged cable)';
    return getCableAssignedRacewayIds(cable)
      .filter(racewayRef => !racewayAliases.has(normalizedKey(racewayRef)))
      .map(raceway => ({ cable: cableId, raceway }));
  });
}
