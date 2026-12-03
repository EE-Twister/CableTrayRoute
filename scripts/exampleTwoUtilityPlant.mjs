// Builds the example "50 loads, two utility services" project.
//
// Design Synthesis models one supply per run, so each utility area is
// synthesised on its own from an equipment list (ratings and locations only)
// and the two results are merged into one project: both service switchgear
// lineups sit on one one-line sheet, joined by a normally-open tie breaker.
// Everything a person would have to supply (loads, locations, corridors,
// utility fault levels, criteria) is in AREAS; everything else is generated.

import { generateMultiSupplyDesign } from '../analysis/designSynthesisMultiSupply.mjs';

export const PROJECT_ID = 'example-50-load-two-utility';

/** Rows of [tag, kW, power factor]; positions come from SLOTS. */
const AREAS = [
  {
    key: 'A',
    name: 'North process area',
    utility: 'Utility service A',
    supplyTag: 'SWGR-A',
    availableFaultCurrentKA: 25,
    capacityKva: 1500,
    originY: 0,
    loads: [
      ['PMP-101A', 22, 0.9], ['PMP-101B', 22, 0.9], ['PMP-102A', 30, 0.88], ['PMP-102B', 30, 0.88],
      ['PMP-103A', 45, 0.9], ['PMP-103B', 45, 0.9], ['PMP-104A', 55, 0.92], ['PMP-104B', 55, 0.92],
      ['BFP-201A', 37, 0.9], ['BFP-201B', 37, 0.9], ['CMP-201', 75, 0.91], ['CMP-202', 75, 0.91],
      ['MIX-301', 15, 0.86], ['MIX-302', 15, 0.86], ['CNV-401', 11, 0.84], ['CNV-402', 11, 0.84],
      ['FAN-501', 7.5, 0.86], ['FAN-502', 7.5, 0.86], ['FAN-503', 7.5, 0.86], ['FAN-504', 7.5, 0.86],
      ['HTR-601', 12, 1], ['HTR-602', 12, 1],
      ['UPS-701', 40, 0.95], ['AHU-801', 25, 0.9], ['LTG-901', 8, 0.98]
    ]
  },
  {
    key: 'B',
    name: 'South utilities and packaging area',
    utility: 'Utility service B',
    supplyTag: 'SWGR-B',
    availableFaultCurrentKA: 22,
    capacityKva: 1500,
    originY: 400,
    loads: [
      ['CHP-101A', 37, 0.9], ['CHP-101B', 37, 0.9], ['CHP-102A', 22, 0.9], ['CHP-102B', 22, 0.9],
      ['CTF-201', 30, 0.88], ['CTF-202', 30, 0.88], ['ACU-301', 55, 0.92], ['ACU-302', 55, 0.92],
      ['PKG-401', 18, 0.86], ['PKG-402', 18, 0.86], ['PKG-403', 18, 0.86], ['PKG-404', 18, 0.86],
      ['CMP-501', 90, 0.91], ['CMP-502', 90, 0.91], ['VAC-601', 15, 0.86], ['VAC-602', 15, 0.86],
      ['WWT-701', 11, 0.84], ['WWT-702', 11, 0.84], ['WWT-703', 11, 0.84],
      ['EXH-801', 7.5, 0.86], ['EXH-802', 7.5, 0.86], ['HTR-B01', 20, 1],
      ['UPS-B01', 40, 0.95], ['LTG-B01', 8, 0.98], ['SEC-B01', 5, 0.98]
    ]
  }
];

/** Where each of an area's 25 loads sits on the shared corridor grid, in feet. */
const SLOTS = [
  ...[40, 60, 80, 100, 120, 140, 160, 180].map(x => [x, -20]),
  ...[40, 60, 80, 100, 120, 140, 160, 180].map(x => [x, 20]),
  ...[40, 60, 80, 100, 120, 140].map(x => [x, 60]),
  ...[40, 80, 120].map(x => [x, 100])
];

const GRID_NODES = [
  ['N0', 0, 0], ['N1', 60, 0], ['N2', 120, 0], ['N3', 180, 0],
  ['N4', 60, 50], ['N5', 120, 50], ['N6', 180, 50], ['N7', 120, 100], ['N8', 180, 100]
];
const GRID_EDGES = [
  ['E01', 'N0', 'N1', 24], ['E12', 'N1', 'N2', 24], ['E23', 'N2', 'N3', 24],
  ['E14', 'N1', 'N4', 18], ['E25', 'N2', 'N5', 18], ['E36', 'N3', 'N6', 18],
  ['E47', 'N4', 'N7', 18], ['E57', 'N5', 'N7', 18], ['E68', 'N6', 'N8', 18], ['E78', 'N7', 'N8', 18]
];

export const AREA_SUMMARY = AREAS.map(({ key, name, utility, supplyTag, availableFaultCurrentKA, capacityKva }) => (
  { key, name, utility, supplyTag, availableFaultCurrentKA, capacityKva }
));

export function buildAreaInput(area) {
  return {
    provenance: { kind: 'synthetic', note: `${area.name}: example equipment list. Ratings and locations are invented for the example.` },
    supply: {
      id: area.supplyTag, tag: area.supplyTag, voltage: 480, phases: 3, frequencyHz: 60,
      capacityKva: area.capacityKva, availableFaultCurrentKA: area.availableFaultCurrentKA,
      x: 0, y: area.originY, z: 0
    },
    equipment: area.loads.map(([tag, kw, powerFactor], index) => ({
      id: `${area.key}-${tag}`, tag, kw, voltage: 480, phases: 3, powerFactor,
      x: SLOTS[index][0], y: area.originY + SLOTS[index][1], z: 0
    })),
    corridors: {
      nodes: GRID_NODES.map(([id, x, y]) => ({ id: `${area.key}-${id}`, x, y: area.originY + y, z: 0 })),
      edges: GRID_EDGES.map(([id, from, to, widthIn]) => ({
        id: `${area.key}-${id}`, from: `${area.key}-${from}`, to: `${area.key}-${to}`, widthIn, depthIn: 6
      }))
    },
    criteria: {
      maxPanelLoadKva: 250, maxLoadsPerPanel: 10, maxEndpointAttachmentFt: 90, voltageDropLimitPct: 3,
      conductorMaterial: 'cu', temperatureRatingC: 75, code: 'NEC',
      endpointInstallation: { method: 'dedicated-emt', minimumTradeSize: '1/2', maximumTradeSize: '4' }
    }
  };
}

/**
 * The example's equipment-list file: one entry per utility service, each a
 * complete Design Synthesis input. `--input` on the package generator accepts
 * any file of this shape.
 */
export function buildEquipmentListFile() {
  return {
    format: 'ctr-multi-supply-equipment-list-v1',
    project: PROJECT_META,
    areas: AREAS.map(area => ({
      key: area.key, name: area.name, utility: area.utility, input: buildAreaInput(area)
    }))
  };
}

/** Design every service in an equipment-list file and merge them (see analysis/designSynthesisMultiSupply.mjs). */
export function buildExample(list = buildEquipmentListFile()) {
  const design = generateMultiSupplyDesign({ areas: list.areas });
  if (design.status !== 'proposal') {
    throw new Error(`The equipment list could not be designed: ${JSON.stringify(design.issues).slice(0, 800)}`);
  }
  return { ...design, inputs: list.areas.map(area => area.input), list };
}

function installStorageStub() {
  if (globalThis.localStorage) return;
  const store = {};
  globalThis.localStorage = {
    getItem: key => (key in store ? store[key] : null),
    setItem: (key, value) => { store[key] = String(value); },
    removeItem: key => { delete store[key]; },
    key: index => Object.keys(store)[index] ?? null,
    get length() { return Object.keys(store).length; }
  };
}

/** Thevenin MVA of a source from its available three-phase fault current. */
export function theveninMva(voltageV, faultKa) {
  return Math.round(Math.sqrt(3) * (voltageV / 1000) * faultKa * 100) / 100;
}

/** X/R ratio assumed for both utility services (not supplied by either utility). */
export const ASSUMED_SOURCE_XR = 10;

const PROJECT_META = {
  projectName: 'Example Plant - 50 Loads, Two Utility Services',
  projectNumber: 'CTR-EX-050',
  client: 'Example Owner',
  site: 'Example Industrial Site',
  location: 'United States',
  engineer: 'CableTrayRoute Design Synthesis (generated)',
  revision: '0',
  issueStatus: 'Example - Not for Construction',
  date: new Date().toISOString().slice(0, 10)
};

const DEVICE_SUMMARY_FIELDS = [
  'id', 'type', 'subtype', 'manufacturer', 'series', 'name', 'catalogNumber', 'continuousCurrentA', 'ratedVoltageVac',
  'evaluatedVoltageVac', 'interruptingRatingKA', 'voltageApplicability', 'faultBasis', 'selectionStatus',
  'libraryStatus', 'coordinationStatus', 'lastVerified', 'sourceUrls'
];

/**
 * A generated cable carries the full research record of its protective-device
 * candidate (about 7 KB each) and its generation evidence. The stored project keeps the identifying and
 * rating fields; the full records stay in the proposal files.
 */
export function compactCable(cable) {
  // Generation-time evidence (thermal re-check, installation coverage, catalog fingerprint) is read
  // only by Design Synthesis; the schedules never use it, and it stays in the proposal files.
  const { protectiveDeviceCandidates: _candidates, thermalAssessment: _thermal, installationCoverage: _coverage, cableCatalogFingerprint: _fingerprint, protectiveDevice, ...rest } = cable;
  if (!protectiveDevice) return rest;
  const summary = {};
  for (const field of DEVICE_SUMMARY_FIELDS) if (protectiveDevice[field] !== undefined) summary[field] = protectiveDevice[field];
  return { ...rest, protectiveDevice: summary };
}

/**
 * The whole example: generated design, short-circuit and arc-flash studies for
 * each service with the tie open, and the project record that the application
 * can open.
 */
export async function buildExampleProject(list = buildEquipmentListFile()) {
  installStorageStub();
  const example = buildExample(list);
  const meta = { ...PROJECT_META, ...(list.project || {}) };
  const root = new URL('../', import.meta.url);
  const dataStore = await import(new URL('dataStore.mjs', root).href);
  const { runShortCircuit } = await import(new URL('analysis/shortCircuit.mjs', root).href);
  const { runArcFlash } = await import(new URL('analysis/arcFlash.mjs', root).href);

  const sheet = example.oneLine.sheets[0];
  for (const component of sheet.components) {
    if (component.type !== 'utility_source') continue;
    component.thevenin_mva = theveninMva(component.voltage, component.availableFaultCurrentKA);
    component.xr_ratio = ASSUMED_SOURCE_XR;
  }

  // Studies run with the tie open: each service feeds its own area.
  const withoutTie = {
    activeSheet: 0,
    sheets: [{
      ...sheet,
      components: sheet.components.filter(component => !example.tieIds.includes(component.id)).map(component => ({
        ...component,
        connections: (component.connections || []).filter(connection => !example.tieIds.includes(connection.target))
      }))
    }]
  };
  dataStore.setCables(example.canonical.cables);
  dataStore.setOneLine(withoutTie);
  const shortCircuit = runShortCircuit({ oneLine: withoutTie, cables: example.canonical.cables });
  const arcFlash = await runArcFlash({});

  // The browser keeps several copies of the project (scenario clone, undo history, derived
  // schedules), so the stored copy drops the bulky research and basis detail. The full
  // records stay in design-synthesis-proposals.json.
  const storedOneLine = structuredClone(example.oneLine);
  for (const component of storedOneLine.sheets[0].components) delete component.physical;
  // Duty results matter on buses and sources, where the diagram shows them; breakers, cables and loads
  // carry no fault or arc-flash rating of their own, and keeping a row for each of the 185 symbols
  // would triple what the browser stores (four copies per scenario) and fill local storage.
  const studiedIds = new Set(storedOneLine.sheets[0].components.filter(component => component.type === 'bus' || component.type === 'utility_source').map(component => component.id));
  const onlyStudied = rows => Object.fromEntries(Object.entries(rows).filter(([id]) => studiedIds.has(id)));
  const storedStudies = {
    shortCircuit: Object.fromEntries(Object.entries(onlyStudied(shortCircuit)).map(([id, row]) => [id, Object.fromEntries(Object.entries(row).filter(([key]) => !['provenance', 'impedanceProvenance', 'modelLimits'].includes(key)))])),
    arcFlash: Object.fromEntries(Object.entries(onlyStudied(arcFlash)).map(([id, row]) => [id, Object.fromEntries(Object.entries(row).filter(([key]) => !['notes', 'requiredInputs'].includes(key)))]))
  };
  const project = {
    schemaVersion: 1,
    meta: { version: 1, scenario: 'default', scenarios: ['default'] },
    ductbanks: [],
    conduits: example.canonical.conduits,
    trays: example.canonical.trays,
    cables: example.canonical.cables.map(compactCable),
    cableTypicals: [],
    panels: example.canonical.panels,
    equipment: example.canonical.equipment,
    loads: example.canonical.loads,
    oneLine: storedOneLine,
    mccLineups: [],
    settings: {
      projectMeta: meta,
      studies: storedStudies
    }
  };
  return { ...example, project, shortCircuit, arcFlash };
}
