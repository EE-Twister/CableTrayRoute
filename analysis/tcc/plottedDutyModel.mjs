// @ts-check
// Interrupting duty of the devices on a TCC plot. Each device is checked against the fault at its own
// place on the one-line, not at the plotted component: a 13.8 kV fuse above a 480 V bus with 42 kA
// carries 1.46 kA for that fault, and its rating is compared with the fault current at 13.8 kV.
import { DEVICE_INTERRUPTING_FIELDS, deviceInterruptingRating, enteredValues, governingRating } from '../equipmentRatings.mjs';
import { interruptingDuty } from '../interruptingDuty.mjs';
import { roundApart } from '../roundApart.mjs';
import { sameVoltage } from './voltageReferralModel.mjs';

/** Device types that clear a fault themselves, so a missing rating is worth saying. A relay trips a breaker. */
const CLEARS_FAULTS = /^(breaker|fuse|recloser)$/i;

/**
 * @param {{ selection?: any, scaled?: any }} entry a plotted device
 * @param {{ contextId?: string | null, shortCircuit?: Record<string, any> | null, voltageReferral?: any, componentFor?: (id: any) => any }} context
 * @returns {{ violation: string | null, unchecked: string | null }} at most one of the two is set
 */
export function plottedDeviceDuty(entry, { contextId = null, shortCircuit = null, voltageReferral = null, componentFor = () => null } = {}) {
  const none = { violation: null, unchecked: null };
  const { selection = {}, scaled = {} } = entry || {};
  // The rating is checked with the breaker itself, not again with its ground-fault trip.
  if (selection.baseDevice?.groundTripOf) return none;
  const name = scaled.name || selection.name || 'Device';
  const component = selection.component || (selection.componentId ? componentFor(selection.componentId) : null) || null;
  const usable = (/** @type {any} */ result) => (Number(result?.threePhaseKA) > 0 ? result : null);
  let result = usable(selection.componentId ? shortCircuit?.[selection.componentId] : null);
  if (!result) {
    const atContext = usable(contextId ? shortCircuit?.[contextId] : null);
    const volts = voltageReferral?.voltageFor?.(selection.uid) ?? null;
    const elsewhere = volts === null ? Boolean(voltageReferral?.ambiguous) : !sameVoltage(volts, voltageReferral?.referenceVoltageV);
    if (atContext && elsewhere) {
      return { violation: null, unchecked: `${name}: interrupting rating not checked, because there is no fault current at this device's own voltage. Run Short Circuit with the device on the One-Line.` };
    }
    result = atContext;
  }
  if (!result) return none;
  const systemKV = Number(result.prefaultKV) > 0 ? Number(result.prefaultKV) : null;
  const { ratingKA } = governingRating(enteredValues(component, DEVICE_INTERRUPTING_FIELDS), deviceInterruptingRating(scaled, systemKV));
  const duty = interruptingDuty(result, { component: component || { type: scaled.type }, device: scaled, ratingKA, systemKV });
  if (!duty) return none;
  if (ratingKA === null) {
    return CLEARS_FAULTS.test(String(component?.type || scaled.type || ''))
      ? { violation: null, unchecked: `${name}: interrupting rating not checked, because no rating is known at this voltage.` } : none;
  }
  if (duty.dutyKA <= ratingKA) {
    return duty.needsReview ? { violation: null, unchecked: `${name}: interrupting rating not checked. ${duty.note}` } : none;
  }
  const adjusted = duty.factor > 1 ? ` (${roundApart(duty.dutyKA, ratingKA)[0]}kA at the X/R the rating was tested at)` : '';
  return { violation: `${name} interrupt rating ${ratingKA}kA < fault ${duty.faultKA}kA${adjusted}`, unchecked: null };
}

/**
 * @param {Array<{ selection?: any, scaled?: any }>} plotted
 * @param {Parameters<typeof plottedDeviceDuty>[1]} context
 */
export function plottedDutyResults(plotted, context) {
  const results = new Map(plotted.map(entry => [entry, plottedDeviceDuty(entry, context)]));
  const list = (/** @type {'violation' | 'unchecked'} */ key) => [...results.values()].map(item => item[key]).filter(item => item !== null);
  return { violations: list('violation'), unchecked: list('unchecked'), overRating: (/** @type {any} */ entry) => Boolean(results.get(entry)?.violation) };
}
