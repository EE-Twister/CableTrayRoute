import { getPanelCircuitCount } from "./phaseModel.js";
import { ensureBreakerDetails, getBreakerBlock, getLoadBreakerSpan, getBlockCircuits } from "./breakerLayoutModel.js";
import { getPhaseLabel, getPhaseLoadKey } from "./phaseLoadModel.js";
import { loadKva, number as enteredNumber } from "./loadKva.js";

/** A demand of 0 is a real value (a spare at 0%); only a missing one falls back to the connected load. */
function numberOr(value, fallback) {
  const number = parseFloat(value);
  return Number.isFinite(number) ? number : fallback;
}

export function calculatePanelTotalsFromData(panel, loads) {
  if (!panel) {
    return loads.reduce((acc, l) => {
      const kva = loadKva(l);
    const cKva = kva.connected || 0;
      const cKw = enteredNumber(l.kw) || 0;
      const dKva = numberOr(kva.demand, cKva);
      const dKw = kva.demandKw ?? cKw;
      acc.connectedKva += cKva;
      acc.connectedKw += cKw;
      acc.demandKva += dKva;
      acc.demandKw += dKw;
      return acc;
    }, { connectedKva: 0, connectedKw: 0, demandKva: 0, demandKw: 0 });
  }

  const circuitCount = getPanelCircuitCount(panel);
  const breakerStarts = new Set();
  for (let circuit = 1; circuit <= circuitCount; circuit++) {
    const block = getBreakerBlock(panel, circuit);
    const start = block && Number.isFinite(Number(block.start)) ? Number(block.start) : circuit;
    if (start >= 1 && start <= circuitCount) {
      breakerStarts.add(start);
    }
  }

  const breakerDetails = ensureBreakerDetails(panel);

  const totals = loads.reduce((acc, l) => {
    // A VA typed on the breaker replaces that of the Load List, and its kW goes along at the same power factor.
    const typed = (connected, demand, kva) => {
      acc.connectedKva += connected / 1000;
      acc.demandKva += demand / 1000;
      if (kva.connected > 0) acc.connectedKw += connected / 1000 * Math.min(1, (enteredNumber(l.kw) || 0) / kva.connected);
      if (kva.demand > 0) acc.demandKw += demand / 1000 * Math.min(1, (kva.demandKw ?? 0) / kva.demand);
    };
    const span = getLoadBreakerSpan(l, panel, circuitCount);
    const startCircuit = span.length ? span[0] : null;
    const kva = loadKva(l);
    const cKva = kva.connected || 0;
    const cKw = enteredNumber(l.kw) || 0;
    const dKva = numberOr(kva.demand, cKva);
    const dKw = kva.demandKw ?? cKw;
    acc.connectedKva += cKva;
    acc.connectedKw += cKw;
    acc.demandKva += dKva;
    acc.demandKw += dKw;

    if (startCircuit == null || !breakerStarts.has(startCircuit)) {
      return acc;
    }

    const detail = breakerDetails[String(startCircuit)];
    if (!detail || detail.loadVaPerPhase == null) {
      return acc;
    }

    if (detail.loadVaPerPhase && typeof detail.loadVaPerPhase === "object" && !Array.isArray(detail.loadVaPerPhase)) {
      const connectedShare = span.length > 0 ? (cKva * 1000) / span.length : 0;
      const demandShare = span.length > 0 ? (dKva * 1000) / span.length : 0;
      span.forEach(slot => {
        const phase = getPhaseLabel(panel, slot);
        const block = getBreakerBlock(panel, slot);
        const phaseKey = getPhaseLoadKey(phase, block);
        const rawValue = phaseKey ? detail.loadVaPerPhase[phaseKey] : null;
        const parsed = parseFloat(rawValue);
        if (!Number.isFinite(parsed) || parsed < 0) return;
        typed(parsed - connectedShare, parsed - demandShare, kva);
      });
      return acc;
    }

    const parsed = parseFloat(detail.loadVaPerPhase);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return acc;
    }
    typed(parsed - (cKva * 1000), parsed - (dKva * 1000), kva);
    return acc;
  }, { connectedKva: 0, connectedKw: 0, demandKva: 0, demandKw: 0 });

  breakerStarts.forEach(startCircuit => {
    const matchedLoad = loads.find(l => {
      const span = getLoadBreakerSpan(l, panel, circuitCount);
      return span.length && span[0] === startCircuit;
    });
    if (matchedLoad) return;

    const detail = breakerDetails[String(startCircuit)];
    if (!detail || detail.loadVaPerPhase == null) return;

    if (detail.loadVaPerPhase && typeof detail.loadVaPerPhase === "object" && !Array.isArray(detail.loadVaPerPhase)) {
      const block = getBreakerBlock(panel, startCircuit);
      const span = block ? getBlockCircuits(panel, block, circuitCount) : [startCircuit];
      span.forEach(slot => {
        const phase = getPhaseLabel(panel, slot);
        const slotBlock = getBreakerBlock(panel, slot);
        const phaseKey = getPhaseLoadKey(phase, slotBlock);
        const rawValue = phaseKey ? detail.loadVaPerPhase[phaseKey] : null;
        const parsed = parseFloat(rawValue);
        if (!Number.isFinite(parsed) || parsed < 0) return;
        totals.connectedKva += parsed / 1000;
        totals.demandKva += parsed / 1000;
      });
      return;
    }

    const parsed = parseFloat(detail.loadVaPerPhase);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    totals.connectedKva += parsed / 1000;
    totals.demandKva += parsed / 1000;
  });

  return totals;
}

