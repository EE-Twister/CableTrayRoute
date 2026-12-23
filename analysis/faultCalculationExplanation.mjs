// @ts-check
// Plain-language explanation of a short-circuit result: the impedance segments from the source to
// the fault, their total, and the current they give, so an engineer can check the number by hand.
// It uses only what the solver already reports (the impedance provenance and the reported current);
// the voltage factor is whatever the solver applied, worked out from its own result, never assumed.

import { governingFault } from './governingFault.mjs';
import { interruptingDuty } from './interruptingDuty.mjs';
/** @typedef {{ type?: string, tag?: string, method?: string, rOhm?: number, xOhm?: number, conductorTemperatureC?: number }} ImpedanceSegment */

/** @param {number} ohm */
function formatOhm(ohm) {
  const abs = Math.abs(ohm);
  if (abs === 0) return '0 ohm';
  if (abs < 0.1) return `${Number((ohm * 1000).toPrecision(4))} mohm`;
  return `${Number(ohm.toPrecision(4))} ohm`;
}

/** @param {number} value */
const sig = value => Number(value.toPrecision(4));

/**
 * @param {Record<string, any> | null | undefined} shortCircuit one component's short-circuit result
 * @param {{ ratingKA?: number | null, component?: any }} [options]
 * @returns {string[] | null} lines, or null when the result carries no impedance provenance to explain
 */
export function explainFaultCurrent(shortCircuit, { ratingKA = null, component = null } = {}) {
  const provenance = shortCircuit?.impedanceProvenance || shortCircuit?.provenance?.impedance;
  const reportedKA = Number(shortCircuit?.threePhaseKA);
  const totalR = Number(provenance?.totalR);
  const totalX = Number(provenance?.totalX);
  const kv = Number(provenance?.faultBusVoltageKV ?? shortCircuit?.prefaultKV);
  if (!provenance || !Number.isFinite(totalR) || !Number.isFinite(totalX) || !(kv > 0) || !(reportedKA > 0)) return null;
  /** @type {ImpedanceSegment[]} */
  const segments = Array.isArray(provenance.segments) ? provenance.segments : [];
  const magnitude = Math.hypot(totalR, totalX);
  if (!(magnitude > 0)) return null;

  /** @type {string[]} */
  const lines = [`Fault bus voltage: ${sig(kv)} kV line to line.`];
  for (const segment of segments) {
    const label = `${segment.tag || segment.type || 'segment'}${segment.type ? ` (${segment.type}${segment.method ? `, ${segment.method}` : ''}${segment.conductorTemperatureC ? ` at ${segment.conductorTemperatureC} °C` : ''})` : ''}`;
    lines.push(`${label}: R ${formatOhm(Number(segment.rOhm) || 0)}, X ${formatOhm(Number(segment.xOhm) || 0)}.`);
  }
  const motors = provenance.network?.motors;
  const sourcePath = motors?.sourcePath;
  if (sourcePath && Number.isFinite(sourcePath.r) && Number.isFinite(sourcePath.x)) {
    lines.push(`Source path alone: R ${formatOhm(sourcePath.r)} + jX ${formatOhm(sourcePath.x)}, |Z| ${formatOhm(Math.hypot(sourcePath.r, sourcePath.x))}.`);
  }
  lines.push(`Total ${motors ? 'with running motors in parallel' : 'from source to fault'}: R ${formatOhm(totalR)} + jX ${formatOhm(totalX)}, |Z| ${formatOhm(magnitude)}.`);
  if (motors) {
    lines.push(`${motors.count} running motor${motors.count === 1 ? '' : 's'} supply about ${sig(motors.sharePct)}% of this current (${sig((reportedKA * motors.sharePct) / 100)} kA).`);
    for (const note of Array.isArray(motors.assumptions) ? motors.assumptions : []) lines.push(`Assumed: ${note}`);
  }
  const supply = provenance.supply;
  if (supply && Math.hypot(supply.r, supply.x) > 0) {
    lines.push(`For the voltage dip of a motor start and for flicker, the supply is taken with cables at ${supply.cableTemperatureC} °C and without running motors: R ${formatOhm(supply.r)} + jX ${formatOhm(supply.x)}.`);
  }
  if (provenance.xrNote) lines.push(provenance.xrNote);
  if (shortCircuit?.kappaMethod === 'c') {
    lines.push(`Peak factor ${sig(Number(shortCircuit.kappa))} by IEC 60909-0 method (c): the network solved again at 0.4 of the system frequency, because more than one path feeds this fault.`);
  } else if (shortCircuit?.kappaMethod === 'b') {
    lines.push(`Peak factor ${sig(Number(shortCircuit.kappa))} by IEC 60909-0 method (b): 1.15 times the factor for the X/R of the total impedance, limited to 1.8 at low voltage and 2.0 above, because the paths into this fault could not be solved.`);
  }
  if (Number.isFinite(Number(shortCircuit?.interruptingKA))) {
    lines.push(`ANSI interrupting duty (C37.010 E/X with the rotating-machine reactance multipliers): ${sig(Number(shortCircuit.interruptingKA))} kA, against the first-cycle ${sig(reportedKA)} kA above. The AC-decay E/X multipliers of the guide's Figs 8 and 9 are not applied, so this is not the complete interrupting duty.`);
    for (const note of Array.isArray(shortCircuit.interruptingAssumptions) ? shortCircuit.interruptingAssumptions.slice(1) : []) lines.push(`Assumed: ${note}`);
  }
  const decay = shortCircuit?.motorBreaking;
  if (decay) {
    lines.push(`Breaking current: ${decay.decayedMotors} motor${decay.decayedMotors === 1 ? '' : 's'} with a known pole count decay (IEC 60909-0 section 9.1.2, I_bM = mu q I"kM at t_min ${sig(decay.minTimeDelayS)} s), lowering I_b by ${sig(decay.reductionKA)} kA${decay.motorsWithoutPoleData ? `; ${decay.motorsWithoutPoleData} without a pole count are not decayed` : ''}. The initial current above is unchanged.`);
  }
  if (provenance.motorContribution?.included === false) {
    lines.push(`Motor contribution was not included: ${provenance.motorContribution.reason}`);
  }

  // The reported current can include converter current and an EMF-angle effect on top of the impedance
  // calculation, so each is taken out before the voltage factor is worked out. uncappedKA is only on
  // results saved before the let-through stopped replacing the available current.
  const network = provenance.network;
  const uncapped = Number(provenance.uncappedKA);
  const beforeCap = Number.isFinite(uncapped) && uncapped > 0 ? uncapped : reportedKA;
  const injectionKA = Number(network?.injectionKA) || 0;
  const emfFactor = Number(network?.emfFactor) || 1;
  const impedanceKA = Math.max(0, beforeCap - injectionKA) / emfFactor;
  const bolted = kv / (Math.sqrt(3) * magnitude);
  const factor = impedanceKA / bolted;
  const factorText = Math.abs(factor - 1) < 0.005 ? '' : `${sig(factor)} x `;
  lines.push(`Three-phase current = ${factorText}${sig(kv)} kV / (sqrt 3 x ${formatOhm(magnitude)}) = ${sig(impedanceKA)} kA${factorText ? ` (the ${sig(factor)} is the voltage factor the solver applied)` : ''}.`);
  if (emfFactor !== 1) {
    lines.push(`Source EMF angles reduce the driving voltage to ${sig(emfFactor)} of the in-phase value, giving ${sig(impedanceKA * emfFactor)} kA.`);
  }
  if (injectionKA > 0) {
    const names = (Array.isArray(network?.injections) ? network.injections : []).map(item => `${item.tag} ${sig(item.kA)} kA`).join(', ');
    lines.push(`Current-limited converters add ${sig(injectionKA)} kA${names ? ` (${names})` : ''}, added as magnitudes because their phase is not known (conservative).`);
  }
  if (beforeCap !== reportedKA) {
    const through = Number(provenance.throughDeviceKA);
    lines.push(`A protective device limits the ${Number.isFinite(through) ? sig(through) : sig(beforeCap)} kA that passes through it, so the reported current is ${sig(reportedKA)} kA (motors and converters on the fault side of it are not limited).`);
  }
  const limit = shortCircuit?.protectionLimit;
  const letThroughKA = Number(shortCircuit?.letThroughKA ?? limit?.letThroughKA);
  if (limit && letThroughKA > 0 && beforeCap === reportedKA) {
    const through = Number(provenance.throughDeviceKA);
    const passing = Number.isFinite(through) ? sig(through) : sig(reportedKA);
    lines.push(`${limit.name || 'The upstream protective device'} would let through about ${sig(Number(limit.limitKA))} kA of the ${passing} kA that passes it (${sig(letThroughKA)} kA at this bus with fault-side motors and converters). This is shown for information only: equipment duty and arc flash use the available ${sig(reportedKA)} kA, because a lower downstream rating may rely on the upstream device only as a tested series-rated combination.`);
  }

  const zeroSequence = provenance.zeroSequence;
  if (zeroSequence?.solver === 'network') {
    lines.push(zeroSequence.open
      ? 'Zero sequence: no ground-return path reaches this bus (a delta or ungrounded winding is in the way), so line-to-ground fault current is zero.'
      : 'Zero sequence: solved from the transformer windings and neutral grounding on the way to this bus.');
    for (const note of Array.isArray(zeroSequence.assumptions) ? zeroSequence.assumptions : []) lines.push(`Assumed: ${note}`);
  } else if (zeroSequence?.solver === 'positive-sequence-assumed') {
    lines.push(`Zero sequence taken equal to positive sequence: ${zeroSequence.reason}`);
  }
  const governing = governingFault(shortCircuit);
  const duty = interruptingDuty(shortCircuit, { component, ratingKA });
  const dutyKA = duty ? duty.dutyKA : reportedKA;
  if (governing && governing.kind !== 'three-phase') {
    const name = governing.kind === 'line-to-ground' ? 'Line-to-ground' : 'Double-line-to-ground';
    lines.push(`${name} current ${sig(governing.kA)} kA exceeds the three-phase ${sig(reportedKA)} kA, so it is the duty the equipment must clear.`);
  }

  if (ratingKA !== null && ratingKA > 0) {
    if (duty?.note) lines.push(duty.note);
    const margin = ratingKA - dutyKA;
    lines.push(margin >= 0
      ? `Interrupting rating ${sig(ratingKA)} kA covers this with ${sig(margin)} kA (${sig((margin / ratingKA) * 100)}%) to spare.`
      : `Interrupting rating ${sig(ratingKA)} kA is exceeded by ${sig(-margin)} kA (${sig((-margin / ratingKA) * 100)}% of the rating).`);
  }
  return lines;
}
