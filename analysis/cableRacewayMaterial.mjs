// @ts-check
/**
 * Which raceway column of NEC Chapter 9 Table 9 a cable takes: PVC, aluminum or steel conduit.
 *
 * The Cable Schedule has no field for the conduit material. It is on the conduit the cable is assigned to, so every
 * voltage drop looks it up here. In steel conduit a 500 kcmil copper feeder drops about 14% more than in PVC.
 */
import { table9ConduitType } from '../src/necTable9.mjs';
import { recordId } from './conduitFill.mjs';
import { listEveryConduit } from './projectConduits.mjs';
import { cableRacewayPlaces } from './racewayAssignments.mjs';

/** @typedef {'pvc'|'aluminum'|'steel'} Table9Column */
/**
 * @typedef {{ column: Table9Column, source: 'conduit'|'tray'|'cable'|'assumed', raceway: string, text: string }} RacewayMaterial
 *   `text` says which column was used and why, for the page and the export
 */

/** @type {Record<Table9Column, string>} */
export const COLUMN_NAMES = Object.freeze({ pvc: 'PVC', aluminum: 'Aluminum', steel: 'Steel' });
/** The columns by their drop, highest first, for a cable that runs through conduits of different materials. */
const HIGHEST_FIRST = /** @type {Table9Column[]} */ (['steel', 'aluminum', 'pvc']);

const text = value => String(value ?? '').trim();
const key = value => text(value).toLowerCase();
const known = value => Boolean(text(value)) && table9ConduitType(value, '') !== '';

/**
 * The column for a conduit of the Raceway Schedule, or '' when neither its type nor its material says. The type
 * decides whether it is metal: a stale "PVC" under Material doesn't make EMT plastic. The material then tells
 * aluminum conduit from steel, because RMC and EMT are made in both. IMC is steel by its definition in the NEC.
 * @param {any} conduit
 * @returns {Table9Column | ''}
 */
export function conduitTable9Column(conduit) {
  const type = [conduit?.conduit_type, conduit?.type].find(known) ?? '';
  const material = [conduit?.conduit_material, conduit?.material, conduit?.raceway_material].find(known) ?? '';
  const byType = table9ConduitType(type, '');
  const byMaterial = table9ConduitType(material, '');
  if (byType === 'steel' && byMaterial === 'aluminum' && !/\bimc\b|intermediate/i.test(type)) return 'aluminum';
  return byType || byMaterial;
}

/** The material typed or imported on the cable itself. */
const enteredOn = cable => [cable?.conduit_material, cable?.raceway_material, cable?.conduit_type].map(text).find(Boolean) || '';

/** What a cable takes when no conduit of the project decides it. @param {any} cable @param {string} why @returns {RacewayMaterial} */
function withoutConduit(cable, why) {
  const entered = enteredOn(cable);
  const column = /** @type {Table9Column} */ (table9ConduitType(entered));
  if (known(entered)) return { column, source: 'cable', raceway: '', text: `${COLUMN_NAMES[column]} column, from "${entered}" entered on the cable` };
  return { column, source: 'assumed', raceway: '', text: `${COLUMN_NAMES[column]} column, assumed: ${why}` };
}

/**
 * @param {{ trays?: any[], conduits?: any[], ductbanks?: any[] }} [project]
 * @returns {(cable: any) => RacewayMaterial}
 */
export function createCableRacewayMaterial({ trays = [], conduits = [], ductbanks = [] } = {}) {
  /** @type {Map<string, any[]>} conduits by each name a cable may use: "C1", and "DB-1-C1" for C1 of ductbank DB-1 */
  const byName = new Map();
  /** @type {Map<string, any[]>} */
  const byDuctbank = new Map();
  const add = (map, name, conduit) => { if (name) map.set(name, [...(map.get(name) || []), conduit]); };
  const parentsOf = conduit => [...new Set([conduit.ductbankTag, conduit.ductbank_id, conduit.ductbankId].map(key).filter(Boolean))];
  listEveryConduit({ conduits, ductbanks }).forEach(conduit => {
    const names = new Set([recordId(conduit), conduit.conduit_id, conduit.tray_id, conduit.tag, conduit.id].map(key).filter(Boolean));
    names.forEach(name => add(byName, name, conduit));
    parentsOf(conduit).forEach(parent => {
      names.forEach(name => add(byName, `${parent}-${name}`, conduit));
      add(byDuctbank, parent, conduit);
    });
  });
  const trayNames = new Set((Array.isArray(trays) ? trays : []).flatMap(tray => [tray?.tray_id, tray?.id, tray?.tag].map(key).filter(Boolean)));

  /** The conduits an assignment stands for. A saved route names a conduit and its ductbank, and C1 is in more than one ductbank. */
  function conduitsOf(ids) {
    const wanted = new Set(ids.map(key));
    const named = ids.flatMap(id => {
      const found = byName.get(key(id)) || [];
      const inWanted = found.filter(conduit => parentsOf(conduit).some(parent => wanted.has(parent)));
      return inWanted.length ? inWanted : found;
    });
    return [...new Set(named.length ? named : ids.flatMap(id => byDuctbank.get(key(id)) || []))];
  }

  return cable => {
    const { ids } = cableRacewayPlaces(cable);
    if (!ids.length) return withoutConduit(cable, 'no conduit is assigned to this cable');
    const assigned = conduitsOf(ids);
    if (!assigned.length) {
      const [tray] = ids.filter(id => trayNames.has(key(id)));
      if (tray && !known(enteredOn(cable))) return { column: 'pvc', source: 'tray', raceway: tray, text: `PVC column, because the cable is in tray ${tray} and Table 9 has none for tray` };
      return withoutConduit(cable, `${ids.join(', ')} is not in the Raceway Schedule`);
    }
    const nameOf = conduit => text(recordId(conduit)) || 'the conduit';
    const rated = assigned.map(conduit => ({ conduit, column: conduitTable9Column(conduit) }));
    const column = HIGHEST_FIRST.find(name => rated.some(item => item.column === name));
    if (!column) return withoutConduit(cable, `conduit ${assigned.map(nameOf).join(', ')} has no type`);
    const [{ conduit }] = rated.filter(item => item.column === column);
    const type = text(conduit.conduit_type || conduit.type || conduit.material);
    const mixed = new Set(rated.map(item => item.column)).size > 1 || ids.some(id => trayNames.has(key(id)));
    return {
      column, source: 'conduit', raceway: nameOf(conduit),
      text: `${COLUMN_NAMES[column]} column, for conduit ${nameOf(conduit)}${type ? ` (${type})` : ''}${mixed ? ', taken for the whole run' : ''}`,
    };
  };
}

/**
 * The cable with the material the voltage drop reads, and where it came from in `_racewayMaterial`.
 * @param {any} cable @param {(cable: any) => RacewayMaterial} materialOf from createCableRacewayMaterial()
 */
export function withRacewayMaterial(cable, materialOf) {
  const found = materialOf(cable);
  return {
    ...cable,
    ...(found.source === 'conduit' || found.source === 'tray' ? { conduit_material: COLUMN_NAMES[found.column] } : {}),
    _racewayMaterial: found,
  };
}

/**
 * Gives a drawn cable the material of the conduit that its Cable Schedule row is assigned to.
 * @param {any[]} rows of the Cable Schedule
 * @param {{ trays?: any[], conduits?: any[], ductbanks?: any[] }} project
 * @returns {(cable: any) => any}
 */
export function createDrawnCableConduits(rows, project) {
  const byTag = new Map(rows.map(row => [row.tag, row]));
  const materialOf = createCableRacewayMaterial(project);
  return cable => withRacewayMaterial({ ...byTag.get(cable.tag), ...cable }, materialOf);
}
