import { normalizeConduitType as listedConduitType, normalizeTradeSize } from '../analysis/conduitFill.mjs';

function text(value) {
  return String(value ?? '').trim();
}

function conduitId(conduit = {}) {
  return text(conduit.conduit_id || conduit.id || conduit.tag);
}

function ductbankId(ductbank = {}) {
  return text(ductbank.ductbank_id || ductbank.id || ductbank.tag);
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

// Samples, templates and imported files name a cable's conduit in several fields at once.
function cableAssignments(cable = {}) {
  const values = [cable.conduit_id, cable.conduit, cable.raceway_id, cable.route_preference];
  if (Array.isArray(cable.raceway_ids)) values.push(...cable.raceway_ids);
  else if (cable.raceway_ids) values.push(...text(cable.raceway_ids).split(','));
  return new Set(values.map(value => text(value).toLowerCase()).filter(Boolean));
}

/** What cables call a conduit: its own id, or "DB-1-C1" for conduit C1 of ductbank DB-1. */
function conduitNames(conduit) {
  const id = conduitId(conduit);
  const parents = [conduit.ductbankTag, conduit.ductbank_tag, conduit.ductbank_id].map(text).filter(Boolean);
  return [id, text(conduit.tray_id), ...parents.map(parent => `${parent}-${id}`)].filter(Boolean).map(name => name.toLowerCase());
}

export function listProjectConduits({ conduits = [], ductbanks = [] } = {}) {
  const byId = new Map();
  (Array.isArray(conduits) ? conduits : []).forEach(conduit => {
    const id = conduitId(conduit);
    if (id) byId.set(id, { ...conduit, conduit_id: id, ductbank_id: text(conduit.ductbank_id || conduit.parent_id) });
  });
  (Array.isArray(ductbanks) ? ductbanks : []).forEach(ductbank => {
    const parentId = ductbankId(ductbank);
    (Array.isArray(ductbank.conduits) ? ductbank.conduits : []).forEach(conduit => {
      const id = conduitId(conduit);
      if (!id) return;
      byId.set(id, {
        ...(byId.get(id) || {}),
        ...conduit,
        conduit_id: id,
        ductbank_id: parentId,
        ductbankTag: text(ductbank.tag) || text(conduit.ductbankTag),
      });
    });
  });
  return Array.from(byId.values());
}

export function buildProjectConduitFillContext({ conduits = [], ductbanks = [], cables = [], selectedConduitId = '' } = {}) {
  const availableConduits = listProjectConduits({ conduits, ductbanks });
  const cablesByConduit = new Map();
  const order = new Map();
  (Array.isArray(cables) ? cables : []).forEach(cable => {
    order.set(cable, order.size);
    cableAssignments(cable).forEach(assignment => {
      if (!cablesByConduit.has(assignment)) cablesByConduit.set(assignment, new Set());
      cablesByConduit.get(assignment).add(cable);
    });
  });
  // A cable is one cable in its conduit, however many of its fields name the conduit.
  const cablesIn = conduit => [...new Set(conduitNames(conduit).flatMap(name => [...(cablesByConduit.get(name) || [])]))]
    .sort((left, right) => order.get(left) - order.get(right));
  const requested = text(selectedConduitId);
  const selected = availableConduits.find(conduit => conduitId(conduit) === requested)
    || availableConduits.find(conduit => cablesIn(conduit).length)
    || availableConduits[0]
    || null;
  if (!selected) return null;
  const id = conduitId(selected);
  return {
    conduitId: id,
    ductbankId: text(selected.ductbank_id),
    type: normalizeConduitType(selected),
    tradeSize: normalizeTradeSize(selected.trade_size || selected.size, normalizeConduitType(selected)),
    cables: cablesIn(selected),
    availableConduits: availableConduits.map(conduit => ({
      id: conduitId(conduit),
      ductbankId: text(conduit.ductbank_id),
      type: normalizeConduitType(conduit),
      tradeSize: normalizeTradeSize(conduit.trade_size || conduit.size, normalizeConduitType(conduit)),
      cableCount: cablesIn(conduit).length,
    })),
  };
}
