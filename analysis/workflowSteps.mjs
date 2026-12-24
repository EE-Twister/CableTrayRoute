/**
 * The eight steps of a project and what counts as an entered record. It reads nothing by itself, so that the project
 * steps can be worked out apart from a page (src/projectSteps.js). src/workflowStatus.js reads the open project.
 */
import { cableHasRaceway, cableHasRoutingCoordinates, isCableScheduleReady } from './scheduleWorkflow.mjs';

export const workflowOrder = [
  {
    key: 'equipmentList',
    label: '1. Equipment List',
    short: '1. Equipment',
    href: 'equipmentlist.html',
    hint: 'Start with major equipment tags, ratings, and locations.',
    standaloneHint: 'Equipment register ready for direct entry, imports, and exports.'
  },
  {
    key: 'loadList',
    label: '2. Load List',
    short: '2. Loads',
    href: 'loadlist.html',
    hint: 'Capture loads and connect them to source equipment or panels.',
    standaloneHint: 'Load schedule ready for direct entry, imports, and exports.'
  },
  {
    key: 'oneLineDiagram',
    label: '3. One-Line',
    short: '3. One-Line',
    href: 'oneline.html',
    hint: 'Model electrical relationships; linked project records update automatically when the diagram is saved.',
    standaloneHint: 'Diagram editor ready for focused work in the active project.'
  },
  {
    key: 'cableSchedule',
    label: '4. Cable Schedule',
    short: '4. Cables',
    href: 'cableschedule.html',
    hint: 'Complete tags, endpoints, conductor size, and length before routing.',
    standaloneHint: 'Cable schedule ready for direct row editing, templates, imports, and exports.'
  },
  {
    key: 'racewaySchedule',
    label: '5. Raceway Schedule',
    short: '5. Raceways',
    href: 'racewayschedule.html',
    hint: 'Define trays, conduits, and ductbanks available for routing.',
    standaloneHint: 'Raceway schedule ready for direct tray, conduit, ductbank, and CAD workflows.'
  },
  {
    key: 'fillRouting',
    label: '6. Fill / Routing',
    short: '6. Fill / Routing',
    href: 'cabletrayfill.html',
    hint: 'Run tray fill, conduit fill, ductbank checks, and route assignments.',
    standaloneHint: 'Fill and routing tools ready for direct studies or imported schedules.',
    aliases: ['conduitfill.html', 'ductbankroute.html', 'optimalRoute.html']
  },
  {
    key: 'studies',
    label: '7. Studies',
    short: '7. Studies',
    href: 'demandschedule.html',
    hint: 'Run power system studies after the model is coordinated.',
    standaloneHint: 'Study pages ready for direct calculations and report exports.',
    aliases: ['shortCircuit.html', 'arcFlash.html', 'loadFlow.html', 'tcc.html', 'harmonics.html', 'motorStart.html']
  },
  {
    key: 'deliverables',
    label: '8. Deliverables',
    short: '8. Deliverables',
    href: 'projectreport.html',
    hint: 'Publish reports, pull cards, procurement, cost, and release packages.',
    standaloneHint: 'Deliverable tools ready for imported route data or direct report assembly.',
    aliases: ['spoolsheets.html', 'pullcards.html', 'procurementschedule.html', 'costestimate.html', 'submittal.html']
  }
];

export function hasValue(value) {
  if (Array.isArray(value)) return value.some(hasValue);
  if (value && typeof value === 'object') return Object.keys(value).length > 0;
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function isMeaningfulRecord(record) {
  if (!record || typeof record !== 'object') return false;
  return Object.entries(record).some(([key, value]) => {
    if (key.startsWith('_')) return false;
    return hasValue(value);
  });
}

export function meaningfulRecords(records) {
  return Array.isArray(records) ? records.filter(isMeaningfulRecord) : [];
}

export function getCableReadiness(cables) {
  const rows = meaningfulRecords(cables);
  const scheduleReadyRows = rows.filter(isCableScheduleReady);
  const routingReadyRows = scheduleReadyRows.filter(cableHasRaceway);
  const coordinateReadyRows = routingReadyRows.filter(cableHasRoutingCoordinates);
  return {
    total: rows.length,
    scheduleReady: scheduleReadyRows.length,
    routingReady: routingReadyRows.length,
    coordinateReady: coordinateReadyRows.length,
    missingSchedule: rows.length - scheduleReadyRows.length,
    missingRaceway: scheduleReadyRows.length - routingReadyRows.length,
    missingCoordinates: routingReadyRows.length - coordinateReadyRows.length
  };
}

export function countOneLineComponents(oneLine) {
  const sheets = Array.isArray(oneLine?.sheets) ? oneLine.sheets : [];
  return sheets.reduce((sum, sheet) => {
    const components = Array.isArray(sheet?.components) ? sheet.components : [];
    return sum + components.length;
  }, 0);
}
