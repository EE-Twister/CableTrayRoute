// Generates the example "50 loads, two utility services" design package:
// the project file, schedules as CSV, and a PDF/HTML report with the
// application-rendered one-line. See docs/example-design-package.md.
//
//   node scripts/generateExampleDesignPackage.mjs [--input <equipment-list.json>] [--output-dir <dir>] [--skip-pdf]
//
// With no --input it builds the built-in example. An equipment-list file has the
// shape written to equipment-list.json in the output directory.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import { ASSUMED_SOURCE_XR, buildEquipmentListFile, buildExampleProject } from './exampleTwoUtilityPlant.mjs';
import { buildReportHtml, csvOf } from './exampleTwoUtilityReport.mjs';
import { startStaticServer } from './exampleStaticServer.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = { outputDir: join(ROOT, 'output', 'example-50-load-two-utility'), skipPdf: false, input: null };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--output-dir') args.outputDir = resolve(ROOT, argv[++index]);
    else if (value === '--input') args.input = resolve(ROOT, argv[++index]);
    else if (value === '--skip-pdf') args.skipPdf = true;
    else throw new Error(`Unknown argument: ${value}`);
  }
  return args;
}

async function launchBrowser() {
  const attempts = [{ headless: true }, { channel: 'chrome', headless: true }, { channel: 'msedge', headless: true }];
  const errors = [];
  for (const options of attempts) {
    try {
      return await chromium.launch(options);
    } catch (error) {
      errors.push(error.message.split('\n')[0]);
    }
  }
  throw new Error(`No supported browser could be launched. ${errors.join(' | ')}`);
}

/**
 * Open the project in the application and capture its one-line: the whole
 * sheet and one crop per area, all drawn by the application's renderer.
 */
async function captureOneLine(project, groups, outputDir) {
  const server = await startStaticServer(ROOT);
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ deviceScaleFactor: 2, serviceWorkers: 'block', viewport: { width: 1600, height: 1100 } });
    const page = await context.newPage();
    page.on('pageerror', error => console.warn(`[one-line capture] ${error.message}`));
    const appErrors = [];
    page.on('console', message => {
      if (message.type() !== 'error') return;
      appErrors.push(message.text().slice(0, 240));
      console.warn(`[one-line capture] ${message.text().slice(0, 240)}`);
    });
    await page.goto(`${server.origin}/samplegallery.html`, { waitUntil: 'domcontentloaded' });
    const imported = await page.evaluate(async payload => {
      const storage = await import('/projectStorage.js');
      const data = await import('/dataStore.mjs');
      storage.setProjectState({ ...storage.getProjectState(), name: 'example-50-load-two-utility' });
      // The design lays components out on exact columns; grid snapping would shift them off their bus ports.
      storage.writeAppSetting('ctr:oneline:view:gridEnabled', JSON.stringify(false));
      return Boolean(data.importProject(payload));
    }, project);
    if (!imported) throw new Error('The application refused the generated project.');
    await page.goto(`${server.origin}/oneline.html`, { waitUntil: 'domcontentloaded' });
    const expected = project.oneLine.sheets[0].components.length;
    await page.waitForFunction(count => document.querySelectorAll('#diagram g.component').length === count, expected, { timeout: 60000 });
    await page.evaluate(() => {
      const select = document.getElementById('drawing-mode-select');
      select.value = 'engineeringPrint';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => document.body.classList.contains('engineering-print-mode'));
    await page.waitForTimeout(600);
    // The application must accept and keep the generated project: a storage failure means the
    // project is too large for the browser, and the diagram would be lost on reload.
    const storageFull = await page.evaluate(() => /Local storage is full/i.test(document.body.innerText));
    const saveFailures = appErrors.filter(text => /Failed to save project|quota/i.test(text));
    if (storageFull || saveFailures.length) {
      throw new Error(`The application could not store the generated project (${saveFailures[0] || 'storage full banner'}). Reduce the size of the project records.`);
    }
    const connectionCount = await page.evaluate(() => document.querySelectorAll('#diagram polyline.connection').length);

    const shots = {};
    const widths = {};
    const audits = {};
    const targets = [
      ...[0, 1, 2].map(tile => [`overview-${tile + 1}`, { ids: null, hide: [...groups.loadIds, ...groups.panelCableIds], hideSources: [...groups.panelIds, ...groups.panelCableIds], hideLabels: groups.panelCableTags, tile: { index: tile, count: 3 } }, 0]),
      ...groups.panels.map(panel => [`panel-${panel.id}`, { ids: [panel.id, ...panel.loadIds, ...panel.cableIds, ...panel.feederIds], hide: [], hideSources: [], keepLabels: groups.cableTagsBySource[panel.id] || [] }, 0])
    ];
    for (const [key, spec, width] of targets) {
      await page.evaluate(() => document.getElementById('example-capture-surface')?.remove());
      const selector = await page.locator('#diagram').evaluate((svg, options) => {
        const selected = options.ids ? new Set(options.ids) : null;
        const hidden = new Set(options.hide);
        const hiddenSources = new Set(options.hideSources);
        // An element belongs to a component (data-id: its symbol, label and datablock) or to a
        // connection (data-comp: the component it starts at). Symbols and their labels must be
        // kept or dropped together, or the capture shows tags without shapes.
        const keep = element => {
          const id = element.dataset.id;
          const source = element.dataset.comp;
          if (id && (hidden.has(id) || (selected && !selected.has(id)))) return false;
          if (source && (hiddenSources.has(source) || (selected && !selected.has(source)))) return false;
          return true;
        };
        const elements = Array.from(svg.querySelectorAll('g.component, polyline.connection')).filter(keep);
        const boxes = elements.map(element => element.getBBox()).filter(box => box.width > 0 || box.height > 0);
        const left = Math.min(...boxes.map(box => box.x));
        const top = Math.min(...boxes.map(box => box.y));
        const right = Math.max(...boxes.map(box => box.x + box.width));
        const bottom = Math.max(...boxes.map(box => box.y + box.height));
        const padding = 60;
        const fullWidth = right - left + padding * 2;
        // A tile is one slice of the full width, overlapping its neighbours a little so a feeder is never cut at a seam.
        const overlap = 120;
        const tile = options.tile;
        const tileWidth = tile ? fullWidth / tile.count + overlap : fullWidth;
        const viewLeft = tile ? left - padding + (fullWidth / tile.count) * tile.index - (tile.index ? overlap / 2 : 0) : left - padding;
        const viewWidth = tile ? tileWidth : fullWidth;
        const viewHeight = bottom - top + padding * 2 + 70;
        const width = options.width || Math.round(viewWidth);
        const height = Math.round(width * viewHeight / viewWidth);
        document.getElementById('example-capture-surface')?.remove();
        const surface = document.createElement('div');
        surface.id = 'example-capture-surface';
        Object.assign(surface.style, { position: 'absolute', left: '0', top: '0', width: `${width}px`, height: `${height}px`, background: '#ffffff', zIndex: '2147483647' });
        const clone = svg.cloneNode(true);
        clone.querySelector('#grid-bg')?.remove();
        clone.querySelectorAll('[data-id], [data-comp]').forEach(element => {
          if (!keep(element)) element.remove();
        });
        // Each feeder is a cable segment symbol with its own tag, so the line labels would only repeat it,
        // and a cable's voltage datablock adds nothing the schedule does not say.
        clone.querySelectorAll('text.conn-label').forEach(label => label.remove());
        clone.querySelectorAll('.component-datablock, .component-datablock-leader').forEach(element => {
          if (/^(CBL?|MCB)-/.test(String(element.dataset.id || ''))) element.remove();
        });
        const symbolSelector = 'image, use, path, rect, circle, line, polygon, polyline, ellipse';
        const componentIds = new Set(Array.from(clone.querySelectorAll('g.component')).map(element => element.dataset.id));
        const audit = {
          components: componentIds.size,
          orphanLabels: Array.from(clone.querySelectorAll('text.component-label')).filter(label => !componentIds.has(label.dataset.id)).map(label => label.textContent),
          emptySymbols: Array.from(clone.querySelectorAll('g.component')).filter(element => !element.querySelector(symbolSelector)).map(element => element.dataset.id)
        };
        clone.setAttribute('viewBox', `${viewLeft} ${top - padding - 30} ${viewWidth} ${viewHeight}`);
        clone.setAttribute('width', String(width));
        clone.setAttribute('height', String(height));
        Object.assign(clone.style, { width: `${width}px`, height: `${height}px`, maxWidth: 'none', background: '#ffffff' });
        surface.appendChild(clone);
        document.body.appendChild(surface);
        return { selector: '#example-capture-surface', width, audit };
      }, { ids: spec.ids, hide: spec.hide, hideSources: spec.hideSources, tile: spec.tile || null, hideLabels: spec.hideLabels || [], keepLabels: spec.keepLabels || null, width });
      const path = join(outputDir, `one-line-${key}.png`);
      await page.locator(selector.selector).screenshot({ path, animations: 'disabled' });
      shots[key] = path;
      widths[key] = selector.width;
      audits[key] = selector.audit;
    }
    const problems = [];
    for (const [key, audit] of Object.entries(audits)) {
      const expectedCount = key.startsWith('overview')
        ? groups.overviewComponentCount
        : (panel => 1 + panel.loadIds.length + panel.cableIds.length + panel.feederIds.length)(groups.panels.find(panel => `panel-${panel.id}` === key));
      // Overview tiles each show a slice of the sheet, so only the whole-image counts are checked on panel crops.
      if (!key.startsWith('overview-') && audit.components !== expectedCount) problems.push(`${key}: ${audit.components} components drawn, ${expectedCount} expected`);
      if (audit.orphanLabels.length) problems.push(`${key}: labels without a symbol: ${audit.orphanLabels.join(', ')}`);
      if (audit.emptySymbols.length) problems.push(`${key}: components without a symbol: ${audit.emptySymbols.join(', ')}`);
    }
    if (problems.length) throw new Error(['One-line capture audit failed:', ...problems].join(String.fromCharCode(10)));
    return { shots, widths, audits, componentCount: expected, connectionCount };
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * The narrative that depends on the input: what was supplied, the criteria, and
 * what could not be evaluated. Everything is read from the equipment list.
 */
function describeDesign(list, example) {
  const areas = list.areas;
  const tieIds = example.tieIds;
  const first = areas[0].input;
  const criteria = first.criteria || {};
  const synthetic = areas.every(area => area.input.provenance?.kind === 'synthetic');
  const loadCount = areas.reduce((total, area) => total + area.input.equipment.length, 0);
  const material = criteria.conductorMaterial === 'cu' ? 'copper' : criteria.conductorMaterial || '-';
  const services = areas.map(area => {
    const supply = area.input.supply;
    return `${area.utility || area.name || area.key} (${supply.id}): ${supply.voltage} V, ${supply.phases}-phase, ${supply.frequencyHz || 60} Hz, ${supply.capacityKva} kVA, ${supply.availableFaultCurrentKA} kA available`;
  });
  const endpoint = criteria.endpointInstallation || {};
  const multi = areas.length > 1;
  return {
    xr: ASSUMED_SOURCE_XR,
    supplied: [
      `${areas.length} utility service${multi ? 's' : ''}: ${services.join('; ')}.`,
      `${loadCount} loads (${areas.map(area => `${area.input.equipment.length} in ${area.key}`).join(', ')}): tag, electrical-input kW, power factor and an x/y location in feet. No source, panel, cable or route was assigned.`,
      `A permitted corridor graph per area (${areas.map(area => `${area.key}: ${area.input.corridors.nodes.length} nodes, ${area.input.corridors.edges.length} edges`).join('; ')}).`,
      `Design criteria: ${criteria.maxPanelLoadKva ?? '-'} kVA and ${criteria.maxLoadsPerPanel ?? '-'} loads per panel at most, ${criteria.voltageDropLimitPct ?? '-'}% voltage drop, ${material}, ${criteria.temperatureRatingC ?? '-'} °C, ${criteria.code || '-'}.`,
      'For the studies only: X/R = 10 for every utility (none was supplied).',
      ...(tieIds.length ? [`The normally-open tie${tieIds.length > 1 ? 's' : ''} (${tieIds.join(', ')}) between the services, and their position on the sheet.`] : [])
    ],
    generated: [
      "Which loads share a panel, the panels' locations, their main and bus ratings, and their feeder sizing.",
      'A feeder cable for every load and panel: conductor size from NEC ampacity and sourced cable data, route through the permitted corridors, length, voltage drop, and thermal ampacity.',
      'Tray segments and endpoint conduits, with tray fill screened to NEC 392.22(A).',
      'A breaker candidate for every feeder, chosen from the manufacturer-sourced screening catalog against the supplied fault current.',
      'The one-line, equipment, load, panel, cable, tray and conduit records, as one project the application opens.',
      `Short-circuit and arc-flash results from the application's own engines, per bus${tieIds.length ? ', with the tie open' : ''}.`
    ],
    criteria: [
      ['Voltage system', `${first.supply.voltage} V, ${first.supply.phases}-phase, ${first.supply.frequencyHz || 60} Hz`],
      ['Code basis', `${criteria.code || '-'}, ${criteria.temperatureRatingC ?? '-'} °C conductors and terminals, ${material}`],
      ['Panel limits', `${criteria.maxPanelLoadKva ?? '-'} kVA and ${criteria.maxLoadsPerPanel ?? '-'} loads per panel`],
      ['Voltage drop', `${criteria.voltageDropLimitPct ?? '-'}% maximum, evaluated per cable and along the whole path`],
      ['Endpoint installation', `${endpoint.method || '-'}, ${endpoint.minimumTradeSize ?? '-'} in to ${endpoint.maximumTradeSize ?? '-'} in trade size, up to ${criteria.maxEndpointAttachmentFt ?? '-'} ft from a corridor node`],
      ['Short-circuit method', 'ANSI/IEEE symmetrical components (screening)'],
      ['Arc-flash method', 'IEEE 1584-2018 model; 0.2 s clearing-time assumption']
    ],
    studyAssumptions: [
      `Each utility is a Thevenin source from its supplied available fault current, with X/R = ${ASSUMED_SOURCE_XR}. No utility transformer is modeled; the service switchgear is the point of supply.`,
      ...(tieIds.length ? ['The tie is open for every study, so no fault current is exchanged between the services.'] : []),
      'Arc-flash defaults: VCB electrodes, 25 mm gap, 508 mm cube enclosure, 455 mm working distance, 0.2 s clearing time.'
    ],
    notDone: [
      ...(multi ? [
        'The generator models one supply per run. The services were designed separately and joined: no load was shared or transferred between them, and the tie has no cable, protection or interlock design.',
        'Closed-tie operation (parallel sources, a higher fault level, transfer and restoration) was not studied.'
      ] : []),
      'No time-current coordination, protective-device settings or selective-coordination check. Arc-flash clearing times are therefore assumptions.',
      'Motor protection, starters, overload devices and motor-start voltage dip are not designed or studied; loads are treated as electrical-input kW.',
      'No utility transformer, grounding or bonding design, lightning protection, lighting or receptacle layout, or hazardous-area review.',
      'Cable pulling tension, tray loading, supports, fittings, bends, ductbanks and underground routes are not designed.',
      "Harmonics, flicker, load-flow beyond the generator's own check, and reliability studies were not run.",
      synthetic
        ? 'The loads, locations and utility data are invented. The result shows the workflow and the generators; it is not engineering for a real site.'
        : "The inputs were supplied by the user and are not independently verified here; field data and a qualified engineer's review are required."
    ]
  };
}

async function main() {
  const { outputDir, skipPdf, input } = parseArgs(process.argv.slice(2));
  await mkdir(outputDir, { recursive: true });
  const list = input ? JSON.parse(await readFile(input, 'utf8')) : buildEquipmentListFile();
  if (list.format !== 'ctr-multi-supply-equipment-list-v1') throw new Error(`${input || 'The equipment list'} is not a ctr-multi-supply-equipment-list-v1 file.`);
  const example = await buildExampleProject(list);
  const { project, shortCircuit, arcFlash } = example;
  const meta = project.settings.projectMeta;

  const panelGroups = example.proposals.flatMap(({ proposal }) => [...proposal.panels]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map(panel => ({ id: panel.id, loadIds: [...panel.loadIds] })));
  // Each feeder is drawn as a cable segment component, id CBL-<tag>.
  // Each feeder is a protective device (CB-<tag>) and a cable segment (CBL-<tag>); a panel is a bus with a main (MCB-<id>).
  const deviceIdsOf = cable => [`CB-${cable.tag}`, `CBL-${cable.tag}`];
  for (const panel of panelGroups) {
    panel.cableIds = example.canonical.cables.filter(cable => cable.from === panel.id).flatMap(deviceIdsOf);
    panel.feederIds = [...example.canonical.cables.filter(cable => cable.to === panel.id).flatMap(deviceIdsOf), `MCB-${panel.id}`];
  }
  const groups = {
    panels: panelGroups,
    panelIds: panelGroups.map(panel => panel.id),
    loadIds: panelGroups.flatMap(panel => panel.loadIds),
    panelCableIds: panelGroups.flatMap(panel => panel.cableIds)
  };
  groups.cableTagsBySource = {};
  for (const cable of project.cables) (groups.cableTagsBySource[cable.from] ||= []).push(cable.tag);
  groups.panelCableTags = groups.panelIds.flatMap(id => groups.cableTagsBySource[id] || []);
  groups.overviewComponentCount = project.oneLine.sheets[0].components.length - groups.loadIds.length - groups.panelCableIds.length;

  const capture = await captureOneLine(project, groups, outputDir);
  const toDataUri = async path => `data:image/png;base64,${(await readFile(path)).toString('base64')}`;
  const images = Object.fromEntries(await Promise.all(Object.entries(capture.shots).map(async ([key, path]) => [key, await toDataUri(path)])));

  const html = buildReportHtml({ example, project, shortCircuit, arcFlash, images, imageWidths: capture.widths, meta, sourceDescriptions: describeDesign(list, example) });
  await writeFile(join(outputDir, 'design-package.html'), html);
  await writeFile(join(outputDir, 'project.ctr.json'), JSON.stringify(project));
  await writeFile(join(outputDir, 'equipment-list.json'), JSON.stringify(list, null, 1));
  await writeFile(join(outputDir, 'design-synthesis-proposals.json'), JSON.stringify({
    inputs: example.inputs,
    proposals: example.proposals.map(({ area, proposal }) => ({ area: area.key, proposal }))
  }));

  const cables = example.canonical.cables;
  await writeFile(join(outputDir, 'cable-schedule.csv'), csvOf([
    { label: 'Cable', value: 'tag' }, { label: 'From', value: 'from_tag' }, { label: 'To', value: 'to_tag' },
    { label: 'Conductors', value: 'conductor_count' }, { label: 'Size', value: 'conductor_size' }, { label: 'Material', value: 'conductor_material' },
    { label: 'Length (ft)', value: row => Number(row.lengthFt).toFixed(1) }, { label: 'Load (A)', value: row => Number(row.currentA).toFixed(1) },
    { label: 'Ampacity (A)', value: 'ampacityA' }, { label: 'VD (%)', value: row => Number(row.voltageDropPct).toFixed(3) },
    { label: 'Path VD (%)', value: row => Number(row.combinedVoltageDropPct).toFixed(3) },
    { label: 'Breaker candidate', value: row => row.protectiveDevice?.catalogNumber || '' },
    { label: 'Route', value: row => (row.raceway_ids || []).join(' > ') }
  ], cables));
  await writeFile(join(outputDir, 'load-list.csv'), csvOf([
    { label: 'Load', value: 'tag' }, { label: 'Panel', value: 'panelRef' }, { label: 'kW', value: 'kw' }, { label: 'PF', value: 'powerFactor' },
    { label: 'kVA', value: row => Number(row.kva).toFixed(2) }, { label: 'Current (A)', value: row => Number(row.currentA).toFixed(1) },
    { label: 'X (ft)', value: 'x' }, { label: 'Y (ft)', value: 'y' }
  ], example.canonical.loads));
  await writeFile(join(outputDir, 'raceway-schedule.csv'), csvOf([
    { label: 'Raceway', value: 'id' }, { label: 'Kind', value: 'kind' }, { label: 'Type', value: 'type' }, { label: 'Size', value: 'size' },
    { label: 'Start (x,y)', value: 'start' }, { label: 'End (x,y)', value: 'end' }
  ], [
    ...example.canonical.trays.map(tray => ({ id: tray.id, kind: 'tray', type: tray.tray_type, size: `${tray.width}x${tray.depth} in`, start: `${tray.start_x},${tray.start_y}`, end: `${tray.end_x},${tray.end_y}` })),
    ...example.canonical.conduits.map(conduit => ({ id: conduit.id, kind: 'conduit', type: conduit.conduit_type, size: `${conduit.trade_size} in`, start: `${conduit.start_x},${conduit.start_y}`, end: `${conduit.end_x},${conduit.end_y}` }))
  ]));

  let pdfPath = null;
  if (!skipPdf) {
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      pdfPath = join(outputDir, 'design-package.pdf');
      await page.pdf({
        path: pdfPath, format: 'Letter', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true,
        headerTemplate: `<div style="font:7pt Arial;width:100%;padding:0 .55in;color:#43566a">${meta.projectName} &mdash; ${meta.issueStatus}</div>`,
        footerTemplate: '<div style="font:7pt Arial;width:100%;padding:0 .55in;color:#43566a;text-align:right">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>'
      });
    } finally {
      await browser.close();
    }
  }

  const summary = {
    outputDir,
    loads: example.canonical.loads.length,
    utilities: list.areas.length,
    panels: example.canonical.panels.length,
    cables: cables.length,
    trays: example.canonical.trays.length,
    conduits: example.canonical.conduits.length,
    oneLineComponents: capture.componentCount,
    oneLineConnections: capture.connectionCount,
    pdf: pdfPath
  };
  await writeFile(join(outputDir, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
