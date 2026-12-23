import { assignConduitCables } from '../analysis/conduitCableAssignments.mjs';
import { normalizeConduitType as listedConduitType, normalizeTradeSize } from '../analysis/conduitFill.mjs';

function text(value) {
  return String(value ?? '').trim();
}

function conduitId(conduit = {}) {
  return text(conduit.conduit_id || conduit.id || conduit.tag);
}

/** The name the Raceway Schedule shows for the ductbank. The stored `id` of a ductbank can be a bare number. */
function ductbankName(conduit = {}) {
  return text(conduit.ductbankTag || conduit.ductbank_tag || conduit.ductbank_id || conduit.parent_id);
}

function normalizeConduitType(conduit = {}) {
  const value = text(conduit.conduit_type || conduit.type || conduit.material);
  const listed = listedConduitType(value);
  if (listed) return listed;
  const normalized = value.toLowerCase().replace(/[-_]+/g, ' ');
  if (normalized.includes('pvc') && normalized.includes('80')) return 'PVC Sch 80';
  if (normalized.includes('pvc')) return 'PVC Sch 40';
  if (normalized.includes('rmc') || normalized.includes('rigid') || normalized.includes('steel')) return 'RMC';
  if (normalized.includes('emt')) return 'EMT';
  return value;
}

function readProject({ conduits, ductbanks, cables } = {}) {
  const list = value => (Array.isArray(value) ? value : []);
  const { conduits: named, cablesById, unclear } = assignConduitCables({ conduits: list(conduits), ductbanks: list(ductbanks), cables: list(cables) });
  const byId = new Map(named.map(conduit => [conduitId(conduit), conduit]).filter(([id]) => id));
  return { conduits: [...byId].map(([id, conduit]) => ({ ...conduit, conduit_id: id })), cablesById, unclear };
}

/**
 * Every conduit of the project once. C1 of two ductbanks is two conduits, listed as "DB-1-C1" and "DB-2-C1".
 */
export function listProjectConduits(project = {}) {
  return readProject(project).conduits;
}

export function buildProjectConduitFillContext({ conduits = [], ductbanks = [], cables = [], selectedConduitId = '' } = {}) {
  const { conduits: availableConduits, cablesById, unclear } = readProject({ conduits, ductbanks, cables });
  const cablesIn = conduit => cablesById.get(conduitId(conduit)) || [];
  const requested = text(selectedConduitId).toLowerCase();
  // An address or a link can hold the short ID or the full name of the conduit.
  const hasName = test => (requested ? availableConduits.find(conduit => test(conduitId(conduit).toLowerCase(), ductbankName(conduit).toLowerCase())) : null);
  const selected = hasName(id => id === requested)
    || hasName((id, parent) => parent && `${parent}-${id}` === requested)
    || hasName((id, parent) => parent && id === `${parent}-${requested}`)
    || availableConduits.find(conduit => cablesIn(conduit).length)
    || availableConduits[0]
    || null;
  if (!selected) return null;
  const id = conduitId(selected);
  const [unclearName, unclearCables] = [...unclear].find(([name]) => id.toLowerCase() === `${ductbankName(selected)}-${name}`.toLowerCase()) || ['', []];
  return {
    conduitId: id,
    ductbankId: ductbankName(selected),
    type: normalizeConduitType(selected),
    tradeSize: normalizeTradeSize(selected.trade_size || selected.size, normalizeConduitType(selected)),
    cables: cablesIn(selected),
    /** Cables that name only "C1" where several ductbanks have one, so that nobody knows which is meant. */
    unclear: { name: unclearName, cables: unclearCables.map(cable => text(cable.name || cable.tag)).filter(Boolean) },
    availableConduits: availableConduits.map(conduit => ({
      id: conduitId(conduit),
      ductbankId: ductbankName(conduit),
      type: normalizeConduitType(conduit),
      tradeSize: normalizeTradeSize(conduit.trade_size || conduit.size, normalizeConduitType(conduit)),
      cableCount: cablesIn(conduit).length,
    })),
  };
}
