// @ts-check
/**
 * Voltage referral for time-current curves.
 *
 * A protective device's curve is in amps at its own system voltage. Devices on
 * both sides of a transformer can only be compared, or drawn on one current
 * axis, after their currents are referred to one plot reference voltage:
 *
 *   I_ref = I_device × V_device / V_ref
 *
 * so a 13.8 kV fuse plotted at 480 V has its currents multiplied by
 * 13800 / 480 = 28.75, and 160 A at 480 V corresponds to 5.6 A at 13.8 kV.
 * The same scaling is used by the arc-flash clearing time (see
 * currentAtDeviceKA() in analysis/arcFlash.mjs). Curves are drawn for
 * three-phase currents; the delta-wye factors for line-to-line and line-to-ground
 * faults are in transformerPhaseShift.mjs, used by the coordination check and the
 * transformer damage curve.
 *
 * Device settings (pickups, instantaneous settings) stay in the device's own
 * amps; only the plotted and compared curve points are referred, and the ratio
 * is kept in `voltageReferral.ratio` for code that compares a setting with a
 * referred curve (instantaneousCeiling() in analysis/tccAutoCoord.mjs).
 */

const LOW_VOLTAGE_MAX_V = 1000;
const CURVE_KEYS = /** @type {const} */ (['curve', 'minCurve', 'maxCurve', 'envelope', 'peakCurve']);

/**
 * @param {unknown} value
 * @returns {number|null}
 */
function positiveVoltage(value) {
  if (value === null || value === undefined || value === '') return null;
  const volts = Number(value);
  return Number.isFinite(volts) && volts > 0 ? volts : null;
}

/**
 * Voltages are compared to the millivolt, so 13.8 kV × 1000 and 13800 V match.
 * @param {number} volts
 */
function voltageKey(volts) {
  return Math.round(volts * 1000) / 1000;
}

/**
 * @param {unknown} a
 * @param {unknown} b
 */
export function sameVoltage(a, b) {
  const va = positiveVoltage(a);
  const vb = positiveVoltage(b);
  return va !== null && vb !== null && voltageKey(va) === voltageKey(vb);
}

/**
 * Factor that refers a current at `deviceVoltageV` to `referenceVoltageV`.
 * Exactly 1 when the voltages match (or either is unknown).
 *
 * @param {unknown} deviceVoltageV
 * @param {unknown} referenceVoltageV
 * @returns {number}
 */
export function currentReferralRatio(deviceVoltageV, referenceVoltageV) {
  const device = positiveVoltage(deviceVoltageV);
  const reference = positiveVoltage(referenceVoltageV);
  if (device === null || reference === null || sameVoltage(device, reference)) return 1;
  return device / reference;
}

/**
 * @param {unknown} volts
 * @returns {string}
 */
export function formatVoltage(volts) {
  const value = positiveVoltage(volts);
  if (value === null) return '';
  if (value >= 1000) return `${Number((value / 1000).toPrecision(4))} kV`;
  return `${Number(value.toPrecision(4))} V`;
}

/**
 * @param {number} volts
 */
function voltageClassOf(volts) {
  return volts <= LOW_VOLTAGE_MAX_V ? 'LV' : 'MV';
}

/**
 * Library records carry voltageClass 'LV' or 'MV' (anything above 1 kV is
 * treated as one class here: it only tells whether devices may span a
 * transformer).
 * @param {unknown} value
 * @returns {string|null}
 */
function normalizeVoltageClass(value) {
  const text = String(value ?? '').trim().toUpperCase();
  if (text === 'LV') return 'LV';
  if (text === 'MV' || text === 'HV') return 'MV';
  return null;
}

/**
 * @typedef {{ voltageV?: unknown, voltageClass?: unknown, label?: unknown }} VoltageItem
 * @typedef {{
 *   referenceVoltageV: number|null,
 *   spansVoltages: boolean,
 *   ambiguous: boolean,
 *   unknownLabels: string[],
 *   message: string,
 * }} VoltageReferralResolution
 */

/**
 * Choose the plot reference voltage for a set of devices and tell whether
 * their currents can be referred to it.
 *
 * The reference is `referenceVoltageV` when given (the TCC page passes the
 * voltage of the one-line component the plot is for, which is also the
 * voltage of its fault current), otherwise the lowest known device voltage.
 *
 * The set is ambiguous when some device voltage is unknown and the devices
 * span more than one voltage: two different known voltages (counting the
 * reference), or library voltage classes that differ (an MV fuse with an LV
 * breaker). Its currents cannot then be put on one base, and callers must
 * not compare them. When every voltage is known, or none is known and nothing
 * shows that they differ, the set is not ambiguous; devices of unknown
 * voltage are then taken to be at the reference voltage, as before.
 *
 * @param {Array<VoltageItem|null|undefined>} items
 * @param {{ referenceVoltageV?: unknown }} [options]
 * @returns {VoltageReferralResolution}
 */
export function resolveVoltageReferral(items, { referenceVoltageV = null } = {}) {
  const list = (Array.isArray(items) ? items : []).filter(item => item && typeof item === 'object');
  /** @type {number[]} */
  const known = [];
  /** @type {VoltageItem[]} */
  const unknown = [];
  list.forEach(item => {
    const volts = positiveVoltage(item?.voltageV);
    if (volts !== null) known.push(volts);
    else unknown.push(/** @type {VoltageItem} */ (item));
  });
  const explicitReference = positiveVoltage(referenceVoltageV);
  const reference = explicitReference ?? (known.length ? Math.min(...known) : null);
  const distinct = new Set(known.map(voltageKey));
  if (explicitReference !== null) distinct.add(voltageKey(explicitReference));
  const classes = new Set([
    ...known.map(voltageClassOf),
    ...unknown.map(item => normalizeVoltageClass(item.voltageClass)).filter(Boolean),
  ]);
  const spansVoltages = distinct.size > 1 || classes.size > 1;
  const ambiguous = unknown.length > 0 && spansVoltages;
  const unknownLabels = unknown
    .map(item => (typeof item.label === 'string' ? item.label.trim() : ''))
    .filter(Boolean);
  let message = '';
  if (ambiguous) {
    const named = unknownLabels.length
      ? `${unknownLabels.slice(0, 3).join(', ')}${unknownLabels.length > 3 ? ` and ${unknownLabels.length - 3} more` : ''}`
      : `${unknown.length} ${unknown.length === 1 ? 'device' : 'devices'}`;
    message = 'The plotted devices are at more than one voltage, but the system voltage of '
      + `${named} is unknown, so their currents cannot be referred to one voltage and compared. `
      + 'Plot devices from one-line components with a bus voltage (or run the Short Circuit study), '
      + 'or plot devices of one voltage only.';
  }
  return { referenceVoltageV: reference, spansVoltages, ambiguous, unknownLabels, message };
}

/**
 * @param {unknown} points
 * @param {number} factor
 */
function scalePoints(points, factor) {
  if (!Array.isArray(points)) return points;
  return points.map(point => (point && typeof point === 'object' && Number.isFinite(point.current)
    ? { ...point, current: point.current * factor }
    : point));
}

/**
 * Refer a scaleCurve() result to `referenceVoltageV`. The device voltage is
 * read from `scaled.voltageV`. Returns the same object when nothing changes
 * (unknown voltage, or the device is already at the reference), so plots of a
 * single voltage are untouched. Referring an already referred curve again to
 * the same voltage is a no-op; to another voltage, it is re-based.
 *
 * @template {Record<string, any>|null|undefined} T
 * @param {T} scaled
 * @param {unknown} referenceVoltageV
 * @returns {T}
 */
export function referScaledCurve(scaled, referenceVoltageV) {
  if (!scaled || typeof scaled !== 'object') return scaled;
  const deviceVoltage = positiveVoltage(scaled.voltageV);
  const reference = positiveVoltage(referenceVoltageV);
  if (deviceVoltage === null || reference === null) return scaled;
  const previous = scaled.voltageReferral;
  if (previous && sameVoltage(previous.referenceVoltageV, reference)) return scaled;
  const previousRatio = previous && Number(previous.ratio) > 0 ? Number(previous.ratio) : 1;
  const ratio = currentReferralRatio(deviceVoltage, reference);
  if (!previous && ratio === 1) return scaled;
  const factor = ratio / previousRatio;
  /** @type {Record<string, any>} */
  const referred = { ...scaled };
  CURVE_KEYS.forEach(key => {
    if (Array.isArray(scaled[key])) referred[key] = scalePoints(scaled[key], factor);
  });
  if (ratio === 1) {
    delete referred.voltageReferral;
  } else {
    referred.voltageReferral = { deviceVoltageV: deviceVoltage, referenceVoltageV: reference, ratio };
  }
  return /** @type {T} */ (referred);
}

/**
 * Refer a transformer inrush point or damage curve, drawn in amps of the
 * winding at `operatingVoltage`, to the plot reference voltage. The winding
 * current is kept in `windingCurrent` for the equipment metrics. Motor and
 * cable overlays are on the bus of the plotted component and are not
 * referred: a motor's nameplate voltage (460 V on a 480 V bus) is not a
 * transformer ratio.
 *
 * @template {Record<string, any>} T
 * @param {T} entry
 * @param {unknown} referenceVoltageV
 * @returns {T}
 */
export function referEquipmentOverlay(entry, referenceVoltageV) {
  if (!entry || typeof entry !== 'object') return entry;
  if (entry.kind !== 'inrush' && entry.kind !== 'transformerDamage') return entry;
  const ratio = currentReferralRatio(entry.operatingVoltage, referenceVoltageV);
  if (ratio === 1) return entry;
  /** @type {Record<string, any>} */
  const referred = {
    ...entry,
    voltageReferral: {
      deviceVoltageV: positiveVoltage(entry.operatingVoltage),
      referenceVoltageV: positiveVoltage(referenceVoltageV),
      ratio,
    },
  };
  if (entry.kind === 'inrush' && Number.isFinite(entry.current)) {
    referred.windingCurrent = entry.current;
    referred.current = entry.current * ratio;
  }
  if (Array.isArray(entry.curve)) referred.curve = scalePoints(entry.curve, ratio);
  return /** @type {T} */ (referred);
}

/**
 * Referral for one TCC plot: resolves the reference voltage for the plotted
 * protective devices and refers their curves and the transformer overlays to
 * it. When the set is ambiguous nothing is referred (`usable` is false) and
 * `message` says why.
 *
 * @param {Array<VoltageItem & { uid?: unknown }>} devices
 * @param {{ referenceVoltageV?: unknown }} [options]
 */
export function buildPlotVoltageReferral(devices, { referenceVoltageV = null } = {}) {
  const list = Array.isArray(devices) ? devices.filter(Boolean) : [];
  const resolution = resolveVoltageReferral(list, { referenceVoltageV });
  /** @type {Map<string, number>} */
  const voltageByUid = new Map();
  list.forEach(device => {
    const volts = positiveVoltage(device.voltageV);
    if (device.uid !== undefined && device.uid !== null && volts !== null) voltageByUid.set(String(device.uid), volts);
  });
  const reference = resolution.referenceVoltageV;
  const usable = !resolution.ambiguous && reference !== null;
  const active = usable && [...voltageByUid.values()].some(volts => !sameVoltage(volts, reference));
  return {
    ...resolution,
    usable,
    active,
    /** @param {unknown} uid */
    voltageFor(uid) {
      return voltageByUid.get(String(uid)) ?? null;
    },
    /**
     * @template {Record<string, any>} S
     * @param {unknown} uid
     * @param {S} scaled
     * @returns {S}
     */
    referScaled(uid, scaled) {
      if (!usable || !scaled) return scaled;
      const volts = voltageByUid.get(String(uid));
      if (volts === undefined || sameVoltage(volts, reference)) return scaled;
      return referScaledCurve({ ...scaled, voltageV: volts }, reference);
    },
    /**
     * @template {Record<string, any>} E
     * @param {E} entry
     * @returns {E}
     */
    referOverlay(entry) {
      if (!usable) return entry;
      return referEquipmentOverlay(entry, reference);
    },
  };
}

/**
 * System voltage [V] of a one-line component: the Short Circuit study's
 * prefault bus voltage (it walks up the one-line to a bus or transformer
 * winding, as the arc-flash clearing time does), else a voltage field read by
 * `readComponentVoltage` (inferVoltage() of equipmentOverlayModel.mjs). The
 * study reports 1 kV when it found no voltage anywhere, so that value is not
 * trusted.
 *
 * @param {unknown} componentId
 * @param {unknown} component
 * @param {{ shortCircuit?: Record<string, any>|null, readComponentVoltage?: (component: any) => unknown }} [options]
 * @returns {number|null}
 */
export function componentSystemVoltage(componentId, component, { shortCircuit = null, readComponentVoltage } = {}) {
  const prefaultKV = Number(componentId ? shortCircuit?.[String(componentId)]?.prefaultKV : NaN);
  if (Number.isFinite(prefaultKV) && prefaultKV > 0 && prefaultKV !== 1) return prefaultKV * 1000;
  if (!component || typeof readComponentVoltage !== 'function') return null;
  return positiveVoltage(readComponentVoltage(component));
}

/**
 * Referral for the TCC page's plotted selections. The reference is the
 * voltage of the plotted one-line component (the voltage its fault current
 * is at), else the lowest device voltage. Library devices have no system
 * voltage.
 *
 * @param {Array<any>} selections - TCC device selections ({ uid, kind, name, baseDevice, componentId?, component? })
 * @param {{ contextId?: unknown, componentFor?: (id: any) => any, shortCircuit?: Record<string, any>|null, readComponentVoltage?: (component: any) => unknown }} [options]
 */
export function buildTccPlotVoltageReferral(selections, { contextId = null, componentFor = () => null, shortCircuit = null, readComponentVoltage } = {}) {
  const voltageOptions = { shortCircuit, readComponentVoltage };
  const contextComponent = contextId ? componentFor(contextId) : null;
  const referenceVoltageV = contextComponent ? componentSystemVoltage(contextId, contextComponent, voltageOptions) : null;
  const devices = (Array.isArray(selections) ? selections : [])
    .filter(selection => (selection?.kind === 'library' || selection?.kind === 'component') && selection.baseDevice)
    .map(selection => {
      const component = selection.componentId ? (selection.component || componentFor(selection.componentId) || null) : null;
      return {
        uid: selection.uid,
        label: selection.name || selection.baseDevice?.name || selection.uid,
        voltageV: component ? componentSystemVoltage(selection.componentId, component, voltageOptions) : null,
        voltageClass: selection.baseDevice?.voltageClass,
      };
    });
  return buildPlotVoltageReferral(devices, { referenceVoltageV });
}

/**
 * @param {ReturnType<typeof buildPlotVoltageReferral>|null|undefined} referral
 * @param {Array<any>} overlays
 */
function currentsReferred(referral, overlays) {
  return Boolean(referral?.usable)
    && (Boolean(referral?.active) || (Array.isArray(overlays) && overlays.some(entry => entry?.voltageReferral)));
}

/**
 * Current-axis title of a TCC plot: names the reference voltage once any
 * curve on it was referred.
 *
 * @param {ReturnType<typeof buildPlotVoltageReferral>|null|undefined} referral
 * @param {Array<any>} [overlays]
 */
export function plotCurrentAxisLabel(referral, overlays = []) {
  return currentsReferred(referral, overlays) && referral
    ? `Current (A at ${formatVoltage(referral.referenceVoltageV)})`
    : 'Current (A)';
}

/**
 * Status line after a plot: [message, variant] for updateCoordinationStatus().
 *
 * @param {number} plottedCount
 * @param {ReturnType<typeof buildPlotVoltageReferral>|null|undefined} referral
 * @param {Array<any>} [overlays]
 * @returns {[string, string]}
 */
export function plotReadyStatus(plottedCount, referral, overlays = []) {
  const curves = `${plottedCount} device ${plottedCount === 1 ? 'curve is' : 'curves are'} plotted`;
  if (referral?.ambiguous) return [`${curves}, each in amps at its own voltage. ${referral.message}`, 'warning'];
  const referred = currentsReferred(referral, overlays) && referral
    ? ` Currents are referred to ${formatVoltage(referral.referenceVoltageV)}.`
    : '';
  return [`${curves}.${referred} Run Auto-Coordinate to check margins.`, 'ok'];
}

/**
 * Equipment metric row that says a transformer overlay was referred.
 *
 * @param {any} entry
 * @returns {Array<{ label: string, value: string }>}
 */
export function plottedAtMetricRows(entry) {
  const referral = entry?.voltageReferral;
  if (!referral || !(Number(referral.ratio) > 0)) return [];
  return [{ label: 'Plotted At', value: `${formatVoltage(referral.referenceVoltageV)} (x${Number(Number(referral.ratio).toPrecision(4))})` }];
}

/**
 * The fault current the page starts with: at the plotted component, or else at the first of the devices that has one.
 * @param {Array<any>} componentIds @param {{ study: any, componentFor: (id: any) => any, readComponentVoltage: (component: any) => unknown, nameOf: (component: any) => string }} options
 */
export function projectFaultCurrent(componentIds, { study, componentFor, readComponentVoltage, nameOf }) {
  const id = componentIds.find(item => item && Number(study.results?.[item]?.threePhaseKA) > 0);
  if (!id) return null;
  const component = componentFor(id);
  return { kA: Number(study.results[id].threePhaseKA), voltageV: componentSystemVoltage(id, component, { shortCircuit: study.results, readComponentVoltage }), name: nameOf(component) || String(id), saved: study.source === 'saved' };
}
