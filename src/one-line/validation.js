// One-line diagram validation passes.
//
// Pure issue-collecting checks extracted from oneline.js#validateDiagram.
// The caller still owns side effects (rendering the lint panel, applying SVG
// markers, toasting), but the underlying topology + connection rules now live
// here so they can be unit-tested and reused without booting the editor.

import { cablePerKmImpedance, isCalculatedCableImpedance } from '../../utils/cableImpedance.js';

/**
 * Message for a cable whose stored impedance is more than twice, or less than
 * half, what its own Ω/km values and length give; '' when there is nothing to
 * check. Earlier versions kept a calculated impedance when the length changed.
 * A typed impedance is also listed once the Cable Schedule changes the size or
 * length it was entered for.
 */
export function cableImpedanceIssue(cable) {
  if (cable?.impedance_entered_for && cable.impedance) {
    return `Cable ${cable.tag || ''} impedance was entered for ${cable.impedance_entered_for}; the Cable Schedule now shows ${[cable.conductor_size, cable.length && `${cable.length} ft`].filter(Boolean).join(', ')}. Check it in the cable details and save.`;
  }
  const stored = cable?.impedance;
  const expected = stored && typeof stored === 'object' ? cablePerKmImpedance(cable) : null;
  if (!expected || isCalculatedCableImpedance(cable)) return '';
  const part = key => {
    const value = Number(stored[key]);
    return expected[key] > 0 && value > 0 && (value > 2 * expected[key] || value < expected[key] / 2)
      ? `${key.toUpperCase()} is ${value} Ω and its Ω/km value over ${cable.length} ft gives ${Number(expected[key].toPrecision(3))} Ω`
      : '';
  };
  const parts = ['r', 'x'].map(part).filter(Boolean);
  return parts.length
    ? `Cable ${cable.tag || ''} impedance ${parts.join('; ')}. Clear the impedance in the cable details to recalculate it.`.replace('  ', ' ')
    : '';
}

/**
 * Normalize a `phases` value (array, count, or delimited string) to a
 * deduplicated, upper-cased letter set. Returns an empty array when no phases
 * can be inferred.
 */
export function phaseSet(val) {
  if (Array.isArray(val)) return val.map(p => String(p).toUpperCase());
  if (typeof val === 'number') {
    if (val === 3) return ['A', 'B', 'C'];
    if (val === 2) return ['A', 'B'];
    if (val === 1) return ['A'];
    return [];
  }
  if (typeof val === 'string') {
    if (/^\d+$/.test(val.trim())) return phaseSet(parseInt(val, 10));
    return val
      .split(/[\s,]+/)
      .map(p => p.trim().toUpperCase())
      .filter(Boolean);
  }
  return [];
}

/**
 * Run the topology + connection-rule passes against a diagram's components.
 *
 * @param {Array<object>} components - Components on the active sheet.
 * @param {object} deps
 * @param {(component: object, connection: object, role: 'source'|'target') => number|null} deps.resolveConnectionVoltageVolts
 * @param {(volts: number) => string} deps.formatVoltage
 * @param {(source: object, target: object|undefined, conn: object) => any} deps.getCableForConnection
 * @param {(component: object) => string} deps.getComponentTag
 * @param {(component: object) => string} deps.scheduleKeyForComponent
 * @param {(component: object) => boolean} deps.hasResolvedScheduleLink
 * @returns {Array<{ component: string, target?: string, code: string, message: string, connectionIndex?: number }>}
 */
export function runDiagramValidationPasses(components, deps) {
  const {
    resolveConnectionVoltageVolts,
    formatVoltage,
    getCableForConnection,
    getComponentTag,
    scheduleKeyForComponent,
    hasResolvedScheduleLink
  } = deps;
  const issues = [];
  const idMap = new Map();
  const inbound = new Map();

  components.forEach(c => {
    if (c.type === 'dimension') return;
    idMap.set(c.id, (idMap.get(c.id) || 0) + 1);
    inbound.set(c.id, 0);
  });

  components.forEach(c => {
    if (c.type === 'dimension') return;
    (c.connections || []).forEach(conn => {
      inbound.set(conn.target, (inbound.get(conn.target) || 0) + 1);
      const target = components.find(t => t.id === conn.target);
      if (target) {
        const srcVolt = resolveConnectionVoltageVolts(c, conn, 'source');
        const tgtVolt = resolveConnectionVoltageVolts(target, conn, 'target');
        if (srcVolt !== null && tgtVolt !== null) {
          const diff = Math.abs(srcVolt - tgtVolt);
          const tolerance = Math.max(1, Math.min(srcVolt, tgtVolt) * 0.005);
          if (diff > tolerance) {
            const srcLabel = formatVoltage(srcVolt);
            const tgtLabel = formatVoltage(tgtVolt);
            issues.push({
              component: c.id,
              target: target.id,
              code: 'voltage-mismatch',
              message: `Voltage mismatch with ${target.label || target.subtype || target.id} (${srcLabel} vs ${tgtLabel})`
            });
            issues.push({
              component: target.id,
              target: c.id,
              code: 'voltage-mismatch',
              message: `Voltage mismatch with ${c.label || c.subtype || c.id} (${tgtLabel} vs ${srcLabel})`
            });
          }
        }
      }
      if (target) {
        const srcPh = phaseSet(c.phases);
        const tgtPh = phaseSet(target.phases);
        const connPh = conn.phases ? phaseSet(conn.phases) : null;
        if (connPh && connPh.length) {
          if (srcPh.length && !connPh.every(p => srcPh.includes(p))) {
            issues.push({
              component: c.id,
              target: target.id,
              code: 'phase-mismatch',
              message: `Phase mismatch with ${target.label || target.subtype || target.id}`
            });
          }
          if (tgtPh.length && !connPh.every(p => tgtPh.includes(p))) {
            issues.push({
              component: target.id,
              target: c.id,
              code: 'phase-mismatch',
              message: `Phase mismatch with ${c.label || c.subtype || c.id}`
            });
          }
        } else if (srcPh.length && tgtPh.length && !tgtPh.every(p => srcPh.includes(p))) {
          issues.push({
            component: c.id,
            target: target.id,
            code: 'phase-mismatch',
            message: `Phase mismatch with ${target.label || target.subtype || target.id}`
          });
          issues.push({
            component: target.id,
            target: c.id,
            code: 'phase-mismatch',
            message: `Phase mismatch with ${c.label || c.subtype || c.id}`
          });
        }
      }
      const cableInfo = getCableForConnection(c, target, conn);
      // The inside part of a wire split at a subsystem pin never carries the cable; its outside part does.
      const atPin = [c, target].some(end => end?.type === 'subsystem' && /pin$/.test(end.subtype || ''));
      if (target && !atPin && (!cableInfo?.tag || cableInfo?.provisional || conn.reviewStatus === 'assumed')) {
        issues.push({
          component: c.id,
          target: target.id,
          connectionIndex: (c.connections || []).indexOf(conn),
          code: 'provisional-cable',
          message: `Cable details need review for ${getComponentTag(c) || c.id} to ${getComponentTag(target) || target.id}`
        });
      }
    });
  });

  components.forEach(c => {
    // Gap #48: sheet_link components are intentional terminators, as are subsystem symbols and pins;
    // exclude them from the unconnected check
    if (c.type === 'dimension' || c.type === 'annotation' || c.type === 'sheet_link' || c.type === 'subsystem') return;
    if ((c.connections || []).length + (inbound.get(c.id) || 0) === 0) {
      issues.push({ component: c.id, code: 'unconnected', message: 'Unconnected component' });
    }
    const key = scheduleKeyForComponent(c);
    if (key && !hasResolvedScheduleLink(c)) {
      issues.push({ component: c.id, code: 'missing-schedule-link', message: 'Missing schedule link' });
    }
  });

  const impedanceChecked = new Set(); // a drawn cable is reached from the wire on each side
  components.forEach(c => {
    if (c.type === 'dimension') return;
    (c.connections || []).forEach(conn => {
      const target = components.find(t => t.id === conn.target);
      const cableInfo = getCableForConnection(c, target, conn);
      const impedanceMessage = impedanceChecked.has(cableInfo) ? '' : cableImpedanceIssue(cableInfo);
      impedanceChecked.add(cableInfo);
      if (impedanceMessage) issues.push({ component: c.id, code: 'cable-impedance', message: impedanceMessage });
      if (cableInfo && cableInfo.sizing_warning) {
        issues.push({ component: c.id, code: 'sizing-warning', message: cableInfo.sizing_warning });
      }
    });
  });

  idMap.forEach((count, id) => {
    if (count > 1) {
      components.filter(c => c.id === id).forEach(c => {
        issues.push({ component: c.id, code: 'duplicate-id', message: `Duplicate ID "${id}"` });
      });
    }
  });

  return issues;
}
