// @ts-check
// The One-Line diagram save format: sheets, templates and the schedule rows
// derived from each sheet. Moved out of oneline.js unchanged; oneline.js passes
// in its component lookups.
import { formatCablePhases } from '../../utils/cablePhases.js';
import { hasStoredPhases } from './cableChooserModel.mjs';
import { formatLoadFlowCurrentValue } from './scheduleDataModel.mjs';
import { sheetExtras } from './diagramFileModel.mjs';

/**
 * @typedef {object} ScheduleLookups
 * @property {Record<string, Array<{ name: string, getValue?: (comp: any) => any }>>} propSchemas
 * @property {(comp: any) => string} getCategory
 * @property {(comp: any) => boolean} isBusComponent
 * @property {(comp: any) => boolean} isConductorSegmentComponent
 * @property {(comp: any, comps: any[]) => any} buildCableSpecFromComponent
 * @property {(comp: any) => string} getComponentTag
 */

/**
 * Equipment, panel, load and cable schedule rows implied by one sheet.
 *
 * @param {any[]} comps
 * @param {ScheduleLookups} lookups
 */
export function extractSheetSchedules(comps, {
  propSchemas,
  getCategory,
  isBusComponent,
  isConductorSegmentComponent,
  buildCableSpecFromComponent,
  getComponentTag
}) {
  const mapFields = c => {
    const src = comps.find(s => (s.connections || []).some(conn => conn.target === c.id));
    const conn = src ? (src.connections || []).find(cc => cc.target === c.id) : null;
    const inboundCable = src && isConductorSegmentComponent(src)
      ? src
      : comps.find(item => isConductorSegmentComponent(item) && (item.connections || []).some(cc => cc.target === c.id));
    const cableInfo = inboundCable?.cable || null;
    const connPhases = hasStoredPhases(conn?.phases)
      ? formatCablePhases(conn.phases)
      : hasStoredPhases(cableInfo?.phases)
      ? formatCablePhases(cableInfo)
      : formatCablePhases(c);
    const connConductors = conn?.conductors || cableInfo?.conductors || conn?.cable?.conductors || '';
    const fields = {
      id: c.ref || c.id,
      ref: c.id,
      description: c.label,
      manufacturer: c.manufacturer ?? '',
      model: c.model ?? '',
      phases: connPhases,
      conductors: connConductors,
      notes: c.notes ?? '',
      voltage: c.voltage ?? '',
      voltage_mag: typeof c.voltage_mag === 'number' ? c.voltage_mag : '',
      voltage_angle: typeof c.voltage_angle === 'number' ? c.voltage_angle : '',
      voltage_mag_a: c.voltage_mag?.A ?? c.voltage_mag?.a ?? '',
      voltage_mag_b: c.voltage_mag?.B ?? c.voltage_mag?.b ?? '',
      voltage_mag_c: c.voltage_mag?.C ?? c.voltage_mag?.c ?? '',
      voltage_angle_a: c.voltage_angle?.A ?? c.voltage_angle?.a ?? '',
      voltage_angle_b: c.voltage_angle?.B ?? c.voltage_angle?.b ?? '',
      voltage_angle_c: c.voltage_angle?.C ?? c.voltage_angle?.c ?? '',
      category: getCategory(c),
      subCategory: c.subtype ?? '',
      x: c.x ?? '',
      y: c.y ?? '',
      z: c.z ?? ''
    };
    (propSchemas[c.subtype] || []).forEach(f => {
      const value = typeof f.getValue === 'function'
        ? f.getValue(c)
        : c[f.name];
      fields[f.name] = value ?? fields[f.name] ?? '';
    });
    return fields;
  };
  const equipment = comps
    .filter(c => getCategory(c) === 'equipment')
    .map(mapFields);
  const panels = comps
    .filter(c => getCategory(c) === 'panel')
    .map(mapFields);
  const loads = comps
    .filter(c => getCategory(c) === 'load')
    .map(mapFields);
  const buses = comps
    .filter(c => isBusComponent(c))
    .map(mapFields);
  const cables = [];
  const seenTags = new Set();
  comps
    .filter(c => isConductorSegmentComponent(c))
    .forEach(cableComp => {
      const spec = buildCableSpecFromComponent(cableComp, comps);
      if (!spec) return;
      if (spec.tag) seenTags.add(spec.tag);
      cables.push(spec);
    });
  comps.forEach(c => {
    (c.connections || []).forEach(conn => {
      if (!conn.cable) return;
      if (conn.cable.tag && seenTags.has(conn.cable.tag)) return;
      const target = comps.find(t => t.id === conn.target);
      const spec = {
        ...conn.cable,
        phases: hasStoredPhases(conn.phases) ? formatCablePhases(conn.phases) : formatCablePhases(conn.cable),
        conductors: conn.conductors || conn.cable.conductors,
        from_tag: getComponentTag(c),
        to_tag: getComponentTag(target) || conn.target
      };
      const impedanceSource = conn.impedance || conn.cable?.impedance;
      if (impedanceSource && typeof impedanceSource === 'object') {
        spec.impedance = { ...impedanceSource };
      }
      spec.load_flow_current = formatLoadFlowCurrentValue(conn.loading_amps);
      cables.push(spec);
    });
  });
  return { equipment: [...equipment, ...buses], panels: [...panels, ...buses], loads, cables };
}

/**
 * Build the saved diagram document. Each sheet's components are copied with a
 * default rotation and flip, and carry their derived schedules, layers,
 * protection zones and background image.
 *
 * @param {{ scenario: unknown, version: unknown, templates: any[], scale: unknown, sheets: any[] }} diagram
 * @param {ScheduleLookups} lookups
 */
export function serializeDiagramState({ scenario, version, templates, scale, sheets }, lookups) {
  return {
    meta: { scenario },
    version,
    templates: templates.map(t => ({ ...t })),
    scale,
    sheets: sheets.map(s => {
      const comps = s.components.map(c => ({
        ...c,
        rotation: c.rotation || 0,
        flipped: !!c.flipped
      }));
      // Gap #51: include layers in serialized state
      return { name: s.name, components: comps, schedules: extractSheetSchedules(comps, lookups), layers: Array.isArray(s.layers) ? s.layers.map(l => ({ ...l })) : [], ...sheetExtras(s) };
    })
  };
}
