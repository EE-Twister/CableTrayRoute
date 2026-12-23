// @ts-check
// The Ductbank page's bill of materials around the takeoff in analysis/ductbankBom.mjs: its settings and
// optional items, how they are saved with the page, and the sheets of the Excel file. No DOM: bomView.mjs shows it.
import {
  DEFAULT_DUCTBANK_BOM_ASSUMPTIONS as ASSUMPTIONS,
  DEFAULT_DUCTBANK_BOM_OPTIONAL_MATERIALS as MATERIALS
} from '../../analysis/ductbankBom.mjs';

/**
 * @typedef {{ includeGroundWire: boolean, groundWireCount: number, groundWireWastePct: number, includeRedDye: boolean, includeShoring: boolean }} BomOptions
 * @typedef {ReturnType<typeof import('../../analysis/ductbankBom.mjs').buildDuctbankBOM>} Bom
 * @typedef {{ name: string, rows: any[][], widths: number[] }} Sheet
 */

/**
 * The takeoff setting that each field on the page holds.
 * @type {Readonly<Record<string, keyof typeof ASSUMPTIONS>>}
 */
const FIELD_SETTINGS = Object.freeze({
  bomConduitWaste: 'conduitWastePct',
  bomConcreteWaste: 'concreteWastePct',
  bomSpacerSpacing: 'spacerSpacingFt',
  bomWorkingClearance: 'workingClearanceIn',
  bomBeddingDepth: 'beddingDepthIn',
  bomConduitStickLength: 'conduitStickLengthFt'
});

/** The ids of the fields, which are also their names in the saved page. */
export const BOM_FIELD_IDS = Object.freeze(Object.keys(FIELD_SETTINGS));

/** What each field starts with. */
export const BOM_FIELD_DEFAULTS = Object.freeze(
  Object.fromEntries(BOM_FIELD_IDS.map(id => [id, String(ASSUMPTIONS[FIELD_SETTINGS[id]])]))
);

/** @type {Readonly<BomOptions>} */
export const BOM_OPTION_DEFAULTS = Object.freeze({
  includeGroundWire: MATERIALS.groundWire,
  groundWireCount: MATERIALS.groundWireCount,
  groundWireWastePct: ASSUMPTIONS.groundWireWastePct,
  includeRedDye: MATERIALS.redWarningDye,
  includeShoring: MATERIALS.excavationShoring
});

/** @param {any} value @param {number} fallback one or two runs */
const groundWireRuns = (value, fallback) => Math.min(2, Math.max(1, Number.parseInt(value, 10) || fallback));

/**
 * The optional items as the page saves them.
 * @param {BomOptions} options
 */
export function savedBomOptions(options) {
  return {
    bomGroundWireWaste: String(options.groundWireWastePct),
    bomIncludeGroundWire: options.includeGroundWire,
    bomGroundWireCount: String(options.groundWireCount),
    bomIncludeRedDye: options.includeRedDye,
    bomIncludeShoring: options.includeShoring
  };
}

/**
 * The optional items of a saved page. One saved before an item existed gets that item's default.
 * @param {Record<string, any>} saved
 * @returns {BomOptions}
 */
export function restoredBomOptions(saved) {
  /** @type {(value: any, fallback: boolean) => boolean} */
  const included = (value, fallback) => (value === undefined ? fallback : Boolean(value));
  const waste = Number(saved.bomGroundWireWaste);
  return {
    includeGroundWire: included(saved.bomIncludeGroundWire, BOM_OPTION_DEFAULTS.includeGroundWire),
    groundWireCount: groundWireRuns(saved.bomGroundWireCount, BOM_OPTION_DEFAULTS.groundWireCount),
    groundWireWastePct: Number.isFinite(waste) ? Math.max(0, waste) : BOM_OPTION_DEFAULTS.groundWireWastePct,
    includeRedDye: included(saved.bomIncludeRedDye, BOM_OPTION_DEFAULTS.includeRedDye),
    includeShoring: included(saved.bomIncludeShoring, BOM_OPTION_DEFAULTS.includeShoring)
  };
}

/** @type {Record<string, 'includeGroundWire' | 'includeRedDye' | 'includeShoring'>} */
const ITEM_OPTIONS = {
  groundWire: 'includeGroundWire',
  redWarningDye: 'includeRedDye',
  excavationShoring: 'includeShoring'
};

/**
 * The options after a change in the table.
 * @param {BomOptions} options
 * @param {{ toggle?: string, input?: string, checked?: boolean, value?: any }} change the item switched on or off,
 *   or the ground wire setting typed
 * @returns {BomOptions | null} null when the change is not about an option
 */
export function changedBomOptions(options, { toggle, input, checked, value }) {
  if (toggle && ITEM_OPTIONS[toggle]) return { ...options, [ITEM_OPTIONS[toggle]]: Boolean(checked) };
  if (input === 'groundWireCount') return { ...options, groundWireCount: groundWireRuns(value, 1) };
  if (input === 'groundWireWastePct') return { ...options, groundWireWastePct: Math.max(0, Number.parseFloat(value) || 0) };
  return null;
}

/**
 * The settings and optional items as buildDuctbankBOM() takes them.
 * @param {Record<string, any>} fields the text of each field, by id
 * @param {BomOptions} options
 */
export function bomSettings(fields, options) {
  return {
    assumptions: {
      ...Object.fromEntries(BOM_FIELD_IDS.map(id => [FIELD_SETTINGS[id], Number.parseFloat(fields[id])])),
      groundWireWastePct: options.groundWireWastePct
    },
    optionalMaterials: {
      groundWire: options.includeGroundWire,
      groundWireCount: options.groundWireCount,
      redWarningDye: options.includeRedDye,
      excavationShoring: options.includeShoring
    }
  };
}

/**
 * The sheets the bill of materials adds to an Excel file, in US units: the line items, what they assume, and the
 * route's stations and structures when there are any.
 * @param {Bom} bom
 * @param {{ points: any[], structures: any[] }} routeProfile
 * @returns {Sheet[]}
 */
export function bomSheets(bom, routeProfile) {
  const { assumptions, optionalMaterials } = bom;
  /** @param {any} on */
  const included = on => (on ? 'Included' : 'Not included');
  const sheets = [{
    name: 'Ductbank BOM',
    rows: [
      ['Category', 'Item', 'Specification', 'Quantity', 'Unit', 'Basis'],
      ...bom.rows.map(row => [row.category, row.item, row.specification, row.quantity, row.unit, row.basis])
    ],
    widths: [14, 28, 34, 12, 10, 54]
  }, {
    name: 'BOM Assumptions',
    rows: [
      ['Takeoff assumption', 'Value'],
      ['Ductbank', bom.tag || 'Not provided'],
      ['Route length (ft)', bom.summary.routeLengthFt],
      ['Route length basis', bom.routeProfileApplied ? 'Station/profile developed length' : 'Single route-length input'],
      ['Conduit waste (%)', assumptions.conduitWastePct],
      ['Concrete waste (%)', assumptions.concreteWastePct],
      ['Spacer spacing (ft)', assumptions.spacerSpacingFt],
      ['Side working clearance (in)', assumptions.workingClearanceIn],
      ['Bedding depth (in)', assumptions.beddingDepthIn],
      ['Conduit stock length (ft)', assumptions.conduitStickLengthFt],
      ['Ground wire allowance (%)', assumptions.groundWireWastePct],
      [],
      ['Optional materials'],
      ['#4/0 grounding conductor', optionalMaterials.groundWire ? `${optionalMaterials.groundWireCount} run(s)` : 'Not included'],
      ['Red warning dye / pigment', included(optionalMaterials.redWarningDye)],
      ['Excavation shoring allowance', included(optionalMaterials.excavationShoring)],
      [],
      ['Scope notes'],
      ...[...bom.warnings, ...bom.exclusions].map(note => [note])
    ],
    widths: [58, 22]
  }];
  if (routeProfile.points.length) {
    sheets.push({
      name: 'Route Profile',
      rows: [
        ['ID', 'Station (ft)', 'Easting (ft)', 'Northing (ft)', 'Grade elevation (ft)', 'Cover (in)'],
        ...routeProfile.points.map(point => [
          point.id, point.stationFt, point.eastingFt, point.northingFt, point.gradeElevationFt, point.coverIn
        ])
      ],
      widths: [14, 14, 14, 14, 22, 14]
    });
  }
  if (routeProfile.structures.length) {
    sheets.push({
      name: 'Route Structures',
      rows: [
        ['ID', 'Type', 'Station (ft)', 'Note'],
        ...routeProfile.structures.map(structure => [structure.id, structure.type, structure.stationFt, structure.note])
      ],
      widths: [16, 18, 14, 54]
    });
  }
  return sheets;
}

/** @param {string} tag the bank's name */
export function bomFileName(tag) {
  return `${(tag || 'ductbank').replace(/[^a-z0-9_-]+/gi, '-')}_BOM.xlsx`;
}
