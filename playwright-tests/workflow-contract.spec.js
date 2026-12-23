import { test, expect } from '@playwright/test';
import fsp from 'fs/promises';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import * as XLSX from 'xlsx';
import { PAGE_CONTRACTS_BY_HREF } from '../src/pageContracts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

const CONTRACT_HANDOFFS = [
  { label: 'equipment -> loads', from: 'equipmentlist.html', output: 'equipment', to: 'loadlist.html', input: 'equipment' },
  { label: 'loads -> one-line', from: 'loadlist.html', output: 'loadList', to: 'oneline.html', input: 'loadList' },
  { label: 'one-line -> cables', from: 'oneline.html', output: 'oneLineDiagram', to: 'cableschedule.html', input: 'oneLineDiagram' },
  { label: 'cables -> raceways', from: 'cableschedule.html', output: 'cableSchedule', to: 'racewayschedule.html', input: 'cableSchedule' },
  { label: 'raceway trays -> routing', from: 'racewayschedule.html', output: 'traySchedule', to: 'optimalRoute.html', input: 'traySchedule' },
  { label: 'raceway conduits -> routing', from: 'racewayschedule.html', output: 'conduitSchedule', to: 'optimalRoute.html', input: 'conduitSchedule' },
  { label: 'raceway ductbanks -> routing', from: 'racewayschedule.html', output: 'ductbankSchedule', to: 'optimalRoute.html', input: 'ductbankSchedule' },
  { label: 'raceway trays -> tray fill', from: 'racewayschedule.html', output: 'traySchedule', to: 'cabletrayfill.html', input: 'traySchedule' },
  { label: 'raceway conduits -> conduit fill', from: 'racewayschedule.html', output: 'conduitSchedule', to: 'conduitfill.html', input: 'conduitSchedule' },
  { label: 'routing -> deliverables', from: 'optimalRoute.html', output: 'settings.latestRouteResults', to: 'projectreport.html', input: 'settings.latestRouteResults' },
  { label: 'load flow -> deliverables', from: 'loadFlow.html', output: 'studyResults.loadFlow', to: 'projectreport.html', input: 'studyResults' },
  { label: 'short circuit -> deliverables', from: 'shortCircuit.html', output: 'studyResults.shortCircuit', to: 'projectreport.html', input: 'studyResults' },
  { label: 'short circuit -> arc flash', from: 'shortCircuit.html', output: 'studyResults.shortCircuit', to: 'arcFlash.html', input: 'studyResults.shortCircuit' },
  { label: 'TCC -> deliverables', from: 'tcc.html', output: 'studyResults.duty', to: 'projectreport.html', input: 'studyResults' },
  { label: 'arc flash -> deliverables', from: 'arcFlash.html', output: 'studyResults.arcFlash', to: 'projectreport.html', input: 'studyResults' }
];

function assertContractHandoffs() {
  for (const handoff of CONTRACT_HANDOFFS) {
    const fromContract = PAGE_CONTRACTS_BY_HREF[handoff.from];
    const toContract = PAGE_CONTRACTS_BY_HREF[handoff.to];
    expect(fromContract, `${handoff.label}: missing source contract`).toBeTruthy();
    expect(toContract, `${handoff.label}: missing target contract`).toBeTruthy();
    expect(
      fromContract.outputs.some(output => output.key === handoff.output),
      `${handoff.label}: ${handoff.from} must declare ${handoff.output}`
    ).toBe(true);
    expect(
      toContract.projectInputs.some(input => input.key === handoff.input),
      `${handoff.label}: ${handoff.to} must consume ${handoff.input}`
    ).toBe(true);
  }
}

async function startStaticServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      const filePath = path.resolve(root, `.${requested}`);
      if (!(filePath === root || filePath.startsWith(root + path.sep))) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const body = await fsp.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const type = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.mjs': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp'
      }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    url: file => new URL(file, `http://127.0.0.1:${port}/`).toString(),
    close: () => new Promise(resolve => server.close(resolve))
  };
}

function monitorPage(page, origin) {
  const errors = [];
  const failedResponses = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (/Failed to load resource/i.test(message.text())) return;
    errors.push(message.text());
  });
  page.on('response', response => {
    const url = response.url();
    if (!url.startsWith(origin)) return;
    const pathname = new URL(url).pathname;
    if (pathname === '/api/errors' || pathname === '/auth/oidc/login') return;
    if (response.status() >= 400) failedResponses.push(`${response.status()} ${url}`);
  });
  return { errors, failedResponses };
}

async function readDownloadBytes(download) {
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function readDownloadText(download) {
  return (await readDownloadBytes(download)).toString('utf8');
}

async function gotoWorkflowPage(page, server, file) {
  const separator = file.includes('?') ? '&' : '?';
  await page.goto(server.url(`${file}${separator}e2e=1`), { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  await page.locator('body').waitFor({ state: 'visible' });
}

async function waitForDataStore(page) {
  await page.waitForFunction(() => (
    window.dataStore
    && typeof window.dataStore.getEquipment === 'function'
    && typeof window.dataStore.getItem === 'function'
  ));
}

async function readWorkflowSnapshot(page) {
  await waitForDataStore(page);
  return page.evaluate(() => {
    const ds = window.dataStore;
    const scenario = localStorage.getItem('ctr_current_scenario_v1') || ds.getCurrentScenario() || 'base';
    const readScenarioKey = (key, fallback) => {
      try {
        const raw = localStorage.getItem(`${scenario}:${key}`);
        if (raw !== null && raw !== undefined) return JSON.parse(raw);
      } catch { /* fall back to dataStore below */ }
      if (typeof ds.getItem === 'function') return ds.getItem(key, fallback);
      return fallback;
    };
    const equipment = readScenarioKey('equipment', ds.getEquipment());
    const loads = readScenarioKey('loadList', ds.getLoads());
    const oneLine = readScenarioKey('oneLineDiagram', ds.getOneLine());
    const cables = readScenarioKey('cableSchedule', ds.getCables());
    const trays = readScenarioKey('traySchedule', ds.getTrays());
    const conduits = readScenarioKey('conduitSchedule', ds.getConduits());
    const ductbanks = readScenarioKey('ductbankSchedule', ds.getDuctbanks());
    const nestedConduits = ductbanks.flatMap(ductbank => Array.isArray(ductbank.conduits) ? ductbank.conduits : []);
    const routeResults = readScenarioKey('latestRouteResults', null);
    const studies = readScenarioKey('studyResults', ds.getStudies());
    const components = (oneLine?.sheets || []).flatMap(sheet => Array.isArray(sheet.components) ? sheet.components : []);
    const connectionCableTags = components.flatMap(component => (
      Array.isArray(component.connections)
        ? component.connections.map(connection => connection?.cable?.tag).filter(Boolean)
        : []
    ));
    return {
      scenario,
      equipmentTags: equipment.map(row => row.tag || row.id || '').filter(Boolean),
      loadTags: loads.map(row => row.tag || row.id || '').filter(Boolean),
      loadSources: loads.map(row => row.source || '').filter(Boolean),
      oneLineRefs: components.map(component => component.ref || component.label || component.id || '').filter(Boolean),
      connectionCableTags,
      cableTags: cables.map(row => row.tag || row.name || '').filter(Boolean),
      cableRacewayIds: cables.flatMap(row => Array.isArray(row.raceway_ids) ? row.raceway_ids : [row.route_preference]).filter(Boolean),
      trayIds: trays.map(row => row.tray_id || row.id || '').filter(Boolean),
      conduitIds: [...new Set([...conduits, ...nestedConduits].map(row => row.conduit_id || row.id || '').filter(Boolean))],
      ductbankIds: ductbanks.map(row => row.ductbank_id || row.id || row.tag || '').filter(Boolean),
      routeResultCount: Array.isArray(routeResults?.batchResults) ? routeResults.batchResults.length : 0,
      routedCableTags: Array.isArray(routeResults?.batchResults) ? routeResults.batchResults.map(row => row.cable).filter(Boolean) : [],
      studyKeys: studies && typeof studies === 'object' ? Object.keys(studies) : []
    };
  });
}

async function readCanonicalProject(page) {
  await page.waitForFunction(() => window.projectStorage?.getProjectState);
  return page.evaluate(() => window.projectStorage.getProjectState());
}

test.describe.configure({ timeout: 120000 });

let server;
test.beforeAll(async () => {
  server = await startStaticServer();
});

test.afterAll(async () => {
  await server.close();
});

test('legacy specialist sample hydrates every supporting project surface', async ({ page }) => {
  await gotoWorkflowPage(page, server, 'samplegallery.html');
  await page.evaluate(() => {
    history.replaceState = () => {
      throw new DOMException('History updates are unavailable in this embedded context.', 'SecurityError');
    };
  });
  await page.locator('[data-sample-id="industrial-plant"] .primary-btn').click();
  await expect(page.locator('#checklist-panel')).toContainText('Guided Workflow: Industrial Plant');
  await expect(page.locator('#toast')).not.toContainText('Could not save sample to project storage');

  await waitForDataStore(page);
  const imported = await page.evaluate(() => ({
    equipmentTags: window.dataStore.getEquipment().map(row => row.tag || row.id).filter(Boolean),
    loadTags: window.dataStore.getLoads().map(row => row.tag || row.id).filter(Boolean),
    studyKeys: Object.keys(window.dataStore.getStudies() || {}),
    routeResultCount: window.dataStore.getItem('latestRouteResults', {})?.batchResults?.length || 0,
  }));
  expect(imported.equipmentTags).toEqual(expect.arrayContaining(['XFMR-1', 'MCC-A', 'MOTOR-101']));
  expect(imported.loadTags).toEqual(expect.arrayContaining(['MOTOR-101', 'MOTOR-102', 'MOTOR-103']));
  expect(imported.studyKeys).toEqual(expect.arrayContaining(['arcFlash', 'shortCircuit']));
  // One for each of the sample's cables.
  expect(imported.routeResultCount).toBe(12);

  await gotoWorkflowPage(page, server, 'equipmentlist.html');
  await expect(page.locator('#equipment-table tbody tr')).toHaveCount(imported.equipmentTags.length);
  await gotoWorkflowPage(page, server, 'loadlist.html');
  await expect(page.locator('#load-table tbody tr')).toHaveCount(imported.loadTags.length);
});

test('Underground Ductbank checklist loads the sample before opening its route tables', async ({ page }) => {
  const monitor = monitorPage(page, server.origin);
  await gotoWorkflowPage(page, server, 'samplegallery.html');
  const existingSample = page.locator('[data-sample-id="project-workflow-core"]');
  await existingSample.getByRole('button', { name: 'Start guided Project Workflow Core sample project' }).click();
  await expect(page.locator('#checklist-panel')).toContainText('Guided Workflow: Project Workflow Core');
  await page.evaluate(() => {
    window.projectStorage.setConduitCache({
      ductbanks: [{ start_x: 0, start_y: 0, start_z: -3.5, end_x: 220, end_y: 0, end_z: -3.5, conduits: [] }],
      conduits: []
    });
  });
  const card = page.locator('[data-sample-id="ductbank-network"]');
  await card.getByRole('button', { name: 'Start guided Underground Ductbank sample project' }).click();
  await expect(page.locator('#checklist-panel')).toContainText('Guided Workflow: Underground Ductbank');
  const importedConduitCache = await page.evaluate(() => JSON.parse(localStorage.getItem('CTR_CONDUITS') || '{}'));
  expect(importedConduitCache.ductbanks?.[0]?.tag).toBe('DUCTBANK-DB-01');
  expect(importedConduitCache.ductbanks?.[0]?.from).toBe('SUBSTATION-SW1');

  await gotoWorkflowPage(page, server, 'equipmentlist.html');
  await expect(page.locator('#equipment-table tbody tr')).toHaveCount(5);
  const firstEquipmentRow = page.locator('#equipment-table tbody tr').first();
  await expect(firstEquipmentRow.locator('input').nth(2)).toHaveValue('Substation SW-1 15 kV switchgear');
  await expect(firstEquipmentRow.locator('.cross-probe-link')).toHaveCount(0);
  await firstEquipmentRow.click({ button: 'right' });
  await expect(page.locator('.context-menu:visible')).toContainText('View on One-Line');
  await page.keyboard.press('Escape');

  await gotoWorkflowPage(page, server, 'loadlist.html');
  await expect(page.locator('#load-table tbody tr')).toHaveCount(3);
  await expect(page.locator('#load-table tbody tr').first()).toContainText('317.08');

  await gotoWorkflowPage(page, server, 'oneline.html');
  await expect(page.locator('#diagram g.component')).toHaveCount(5);
  await expect(page.locator('#diagram .connection')).toHaveCount(3);
  await expect(page.locator('.readiness-card')).toContainText('100%');
  await expect(page.locator('.sample-workflow-guide')).toContainText('3 of 8');
  await expect(page.locator('.sample-workflow-guide')).toHaveCSS('display', 'grid');
  const diagramOverview = page.locator('#right-rail-properties > .right-rail-empty');
  await expect(diagramOverview).toContainText('Diagram Overview');
  await expect(diagramOverview).not.toContainText('Start Drawing');
  const transformerLabelsOverlap = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('#diagram g.component')).filter(group => {
      const id = group.dataset.id;
      const oneLine = window.dataStore.getOneLine();
      const component = oneLine.sheets[oneLine.activeSheet || 0].components.find(item => item.id === id);
      return component?.type === 'transformer';
    }).some(group => {
      const id = group.dataset.id;
      const tag = document.querySelector(`#diagram .component-label[data-id="${id}"]`);
      const secondary = Array.from(document.querySelectorAll(`#diagram .transformer-port-label[data-component-id="${id}"]`))
        .find(label => label.textContent.startsWith('Secondary'));
      if (!tag || !secondary) return false;
      const a = tag.getBBox();
      const b = secondary.getBBox();
      return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    });
  });
  expect(transformerLabelsOverlap).toBe(false);
  const connectionGeometry = await page.evaluate(() => {
    const oneLine = window.dataStore.getOneLine();
    const components = oneLine.sheets[oneLine.activeSheet || 0].components;
    return Array.from(document.querySelectorAll('#diagram .connection')).map(polyline => {
      const source = components.find(component => component.id === polyline.dataset.comp);
      const connection = source?.connections?.[Number(polyline.dataset.index)];
      const sourceImage = document.querySelector(`#diagram g.component[data-id="${source?.id}"] image`);
      const targetImage = document.querySelector(`#diagram g.component[data-id="${connection?.target}"] image`);
      const points = polyline.getAttribute('points').trim().split(/\s+/).map(value => value.split(',').map(Number));
      const [startX, startY] = points[0];
      const [endX, endY] = points[points.length - 1];
      const box = image => ({
        x: Number(image?.getAttribute('x')),
        y: Number(image?.getAttribute('y')),
        width: Number(image?.getAttribute('width')),
        height: Number(image?.getAttribute('height')),
      });
      return { startX, startY, endX, endY, source: box(sourceImage), target: box(targetImage) };
    });
  });
  connectionGeometry.forEach(connection => {
    expect(Math.abs(connection.startY - (connection.source.y + connection.source.height))).toBeLessThan(0.1);
    expect(connection.startX).toBeGreaterThanOrEqual(connection.source.x);
    expect(connection.startX).toBeLessThanOrEqual(connection.source.x + connection.source.width);
    expect(Math.abs(connection.endY - connection.target.y)).toBeLessThan(0.1);
    expect(connection.endX).toBeGreaterThanOrEqual(connection.target.x);
    expect(connection.endX).toBeLessThanOrEqual(connection.target.x + connection.target.width);
  });

  await gotoWorkflowPage(page, server, 'cableschedule.html');
  const firstCable = page.locator('#cableScheduleTable tbody tr').first();
  await expect(firstCable.locator('[name="from_tag"]')).toHaveValue('SUBSTATION-SW1');
  await expect(firstCable.locator('[name="to_tag"]')).toHaveValue('PAD-XFMR-T2');

  await page.evaluate(() => {
    const ductbanks = window.dataStore.getDuctbanks();
    const first = ductbanks[0];
    first.tag = '';
    first.id = '';
    first.ductbank_id = '';
    first.from = '';
    first.to = '';
    first.concrete_encasement = false;
    first.conduits.forEach(conduit => { conduit.ductbankTag = ''; });
    window.dataStore.setDuctbanks(ductbanks);
  });

  await gotoWorkflowPage(page, server, 'racewayschedule.html');
  const firstDuctbank = page.locator('#ductbankTable > tbody > tr:not(.conduit-container)').first();
  await expect(firstDuctbank.locator('input').nth(0)).toHaveValue('DUCTBANK-DB-01');
  await expect(firstDuctbank.locator('input').nth(1)).toHaveValue('SUBSTATION-SW1');
  await expect(firstDuctbank.locator('input').nth(2)).toHaveValue('PAD-XFMR-T2 / PAD-XFMR-T3');
  await expect(firstDuctbank.locator('input[type="checkbox"]')).toBeChecked();
  const firstDuctbankGeometry = firstDuctbank.locator('input[type="number"]');
  await expect(firstDuctbankGeometry.nth(0)).toHaveValue('0');
  await expect(firstDuctbankGeometry.nth(1)).toHaveValue('0');
  await expect(firstDuctbankGeometry.nth(2)).toHaveValue('-3.5');
  await expect(firstDuctbankGeometry.nth(3)).toHaveValue('220');
  await expect(firstDuctbankGeometry.nth(4)).toHaveValue('0');
  await expect(firstDuctbankGeometry.nth(5)).toHaveValue('-3.5');

  await gotoWorkflowPage(page, server, 'ductbankroute.html?ductbank=DUCTBANK-DB-01');

  await expect(page.locator('#ductbankTag')).toHaveValue('DUCTBANK-DB-01');
  await expect(page.locator('#projectDuctbankSelect')).toHaveValue('DUCTBANK-DB-01');
  await expect(page.locator('#conduitTable tbody tr')).toHaveCount(4);
  await expect(page.locator('#cableTable tbody tr')).toHaveCount(2);
  await expect(page.locator('#cableTable tbody tr').first().locator('input[name="tag"]')).toHaveValue('UG-CBL-001');
  await expect(page.locator('#cableTable tbody tr').first().locator('input[name="conduit_id"]')).toHaveValue('DB01-COND-1');
  await page.locator('#projectDuctbankSelect').selectOption('DUCTBANK-DB-02');
  await expect(page.locator('#ductbankTag')).toHaveValue('DUCTBANK-DB-02');
  await expect(page.locator('#conduitTable tbody tr')).toHaveCount(2);
  await expect(page.locator('#cableTable tbody tr')).toHaveCount(1);
  await expect(page.locator('#cableTable tbody tr').first().locator('input[name="tag"]')).toHaveValue('UG-CBL-003');

  await gotoWorkflowPage(page, server, 'conduitfill.html?conduit=DB01-COND-1');
  await expect(page.locator('#conduit-fill-handoff')).toContainText('DB01-COND-1');
  await expect(page.locator('#conduitType')).toHaveValue('PVC Sch 40');
  await expect(page.locator('#tradeSize')).toHaveValue('5');
  await expect(page.locator('#cableTable tbody tr')).toHaveCount(1);
  await expect(page.locator('#cableTable tbody tr').first().locator('input').nth(0)).toHaveValue('UG-CBL-001');

  await gotoWorkflowPage(page, server, 'iec60287.html?scope=circuit%3AUG-CBL-001');
  // 500 kcmil is 253 mm2: the link uses the actual area instead of rounding up to 300 mm2
  await expect(page.locator('#size-mm2')).toHaveValue('253');
  await expect(page.locator('#voltage-class')).toHaveValue('8.7/15kV');
  await expect(page.locator('#install-method')).toHaveValue('conduit');
  await expect(page.locator('#burial-depth-mm')).toHaveValue('1050');
  await expect(page.locator('#soil-resistivity')).toHaveValue('0.9');
  await expect(page.locator('#ambient-temp-c')).toHaveValue('20');
  await expect(page.locator('#frequency-hz')).toHaveValue('60');
  await expect(page.locator('#u0-kv')).toHaveValue('7.967');
  await expect(page.locator('#n-cables')).toHaveValue('2');
  await page.getByRole('button', { name: 'Calculate Ampacity' }).click();
  expect(monitor.errors).toEqual([]);
  await expect(page.locator('#results')).toContainText(/can carry|large enough|too small/);
  await expect(page.locator('#results')).toContainText('In conduit (buried)');
  // R20 of the 253 mm2 conductor (it was 0.0600 mOhm/m when the size was rounded up to 300 mm2)
  await expect(page.locator('#results')).toContainText('0.0710 mΩ/m');
  await expect(page.locator('#results')).not.toContainText('NaN');
});

test('generated sample navigation preserves project identity and accessible table context', async ({ page }) => {
  await page.setViewportSize({ width: 1265, height: 850 });
  await gotoWorkflowPage(page, server, 'samplegallery.html');
  await page.locator('[data-sample-id="project-workflow-core"] .primary-btn').click();
  await expect(page.locator('#checklist-panel')).toContainText('Guided Workflow: Project Workflow Core');
  await expect.poll(() => page.evaluate(() => window.projectStorage.getProjectState().name)).toContain('Project Workflow Core');
  await expect(page.locator('[data-sample-id="project-workflow-core"] .primary-btn')).toHaveText('Open Saved Copy');
  await expect(page.locator('[data-sample-id="project-workflow-core"]').getByRole('button', { name: /Create a fresh copy/ })).toBeVisible();

  const projectName = await page.evaluate(() => window.projectStorage.getProjectState().name);
  expect(projectName).toContain('Project Workflow Core');
  const firstStep = page.locator('#checklist-steps .checklist-step__link').first();
  const firstStepHref = await firstStep.getAttribute('href');
  expect(decodeURIComponent(firstStepHref.split('#')[1] || '')).toBe(projectName);

  await firstStep.click();
  await expect(page).toHaveURL(new RegExp(`equipmentlist\\.html.*#${encodeURIComponent(projectName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  await expect(page.locator('#equipment-table tbody tr')).toHaveCount(13);
  await expect(page.locator('.sample-workflow-guide')).toBeVisible();
  await expect(page.locator('.workflow-step-nav > .sample-workflow-guide')).toHaveCount(1);
  await expect(page.locator('.equipment-step-nav')).toBeHidden();
  await expect(page.locator('#project-sync-status')).toBeVisible();

  const fieldLabels = await page.locator('#equipment-table tbody input, #equipment-table tbody select')
    .evaluateAll(elements => elements.filter(element => !element.hidden).map(element => element.getAttribute('aria-label')));
  expect(fieldLabels.length).toBeGreaterThan(0);
  expect(fieldLabels.every(label => label && /row \d+/i.test(label))).toBe(true);
  const filterLabels = await page.locator('#equipment-table .filter-btn')
    .evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
  expect(filterLabels.length).toBeGreaterThan(0);
  expect(filterLabels.every(label => label && label !== 'Filter column')).toBe(true);

  const projectHash = encodeURIComponent(projectName);
  await page.goto(server.url('optimalRoute.html?e2e=1'), { waitUntil: 'domcontentloaded' });
  const routingFingerprints = await page.evaluate(() => ({
    saved: window.dataStore.getItem('latestRouteResults', null)?.inputFingerprint,
    current: window.dataStore.getProjectInputFingerprint(),
  }));
  expect(routingFingerprints.saved).toBe(routingFingerprints.current);
  await expect(page.locator('#route-readiness-status')).toContainText('14 saved routes ready');
  await expect(page.locator('#route-viewer-route-list-count')).toHaveText('14');

  await page.goto(server.url(`workflowdashboard.html?e2e=1#${projectHash}`), { waitUntil: 'domcontentloaded' });
  await page.locator('#dashboard-focus-select').selectOption('routing');
  const routeKpi = page.locator('.dash-kpi-card').filter({ hasText: 'Route results' });
  await expect(routeKpi.locator('.dash-kpi-value')).toHaveText('14');
  await expect(routeKpi.locator('.dash-kpi-helper')).toContainText('match');

  // A note is no routing input, so the routes stay current. The end of a cable is one.
  const changeFirstCable = change => page.evaluate(fields => {
    const cables = window.dataStore.getCables();
    window.dataStore.setCables(cables.map((cable, index) => index === 0 ? { ...cable, ...fields } : cable));
  }, change);
  await changeFirstCable({ notes: 'Checked on site' });
  await page.goto(server.url('optimalRoute.html?e2e=1'), { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#route-readiness-status')).toContainText('14 saved routes ready');
  await changeFirstCable({ end_x: 999 });
  await page.goto(server.url('workflowdashboard.html?e2e=1'), { waitUntil: 'domcontentloaded' });
  await page.goto(server.url('optimalRoute.html?e2e=1'), { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#route-readiness-status')).toContainText('rerun required');
  await expect(page.locator('#results-section')).toBeHidden();
  const staleDiagnosticCount = await page.evaluate(async () => {
    const { buildWorkflowCoreDiagnostics } = await import('/analysis/projectWorkflowCore.mjs');
    const dataStore = window.dataStore;
    return buildWorkflowCoreDiagnostics({
      cables: dataStore.getCables(),
      trays: dataStore.getTrays(),
      conduits: dataStore.getConduits(),
      ductbanks: dataStore.getDuctbanks(),
      routeResults: dataStore.getItem('latestRouteResults', null),
      currentInputFingerprint: dataStore.getProjectInputFingerprint(),
    }).health.routeResults;
  });
  expect(staleDiagnosticCount).toBe(0);
});

test('focused palette and report gates reduce overload and expose blocked actions', async ({ page }) => {
  test.setTimeout(30000);
  await gotoWorkflowPage(page, server, 'oneline.html');
  await page.waitForSelector('#oneline-ready-beacon');
  await expect(page.locator('#palette')).toBeVisible();
  // A first visit shows the full palette; the Common filter narrows it to the everyday symbols
  await expect(page.locator('[data-palette-filter="all"]')).toHaveAttribute('aria-pressed', 'true');
  const allCount = await page.locator('#component-buttons [data-testid="palette-button"]:visible').count();
  await page.locator('[data-palette-filter="common"]').click();
  await expect(page.locator('[data-palette-filter="common"]')).toHaveAttribute('aria-pressed', 'true');
  const commonCount = await page.locator('#component-buttons [data-testid="palette-button"]:visible').count();
  expect(commonCount).toBeGreaterThan(0);
  expect(commonCount).toBeLessThan(allCount);

  await gotoWorkflowPage(page, server, 'projectreport.html');
  await expect(page.locator('#rpt-deliverable-readiness')).toContainText('Issue readiness: blocked');
  await expect(page.locator('#rpt-print-btn')).toBeDisabled();
  await expect(page.locator('#rpt-xlsx-btn')).toBeDisabled();
  await expect(page.locator('#rpt-snapshot-btn')).toBeDisabled();
  await expect(page.locator('#rpt-deliverable-readiness').getByRole('link', { name: 'Review blocker' })).toBeVisible();

  await gotoWorkflowPage(page, server, 'index.html');
  const darkContrast = await page.evaluate(() => {
    document.body.classList.remove('theme-light');
    document.body.classList.add('dark-mode');
    const foreground = getComputedStyle(document.getElementById('home-next-action-detail')).color;
    const background = getComputedStyle(document.querySelector('.home-next-action')).backgroundColor;
    const channels = value => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const luminance = value => {
      const [red, green, blue] = channels(value).map(channel => {
        const normalized = channel / 255;
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const light = Math.max(luminance(foreground), luminance(background));
    const dark = Math.min(luminance(foreground), luminance(background));
    return { foreground, background, ratio: (light + 0.05) / (dark + 0.05) };
  });
  expect(darkContrast.ratio).toBeGreaterThanOrEqual(4.5);
});

test('sample project satisfies contract handoffs from equipment through deliverables', async ({ page }) => {
  test.setTimeout(90000);
  assertContractHandoffs();
  const monitor = monitorPage(page, server.origin);

  await gotoWorkflowPage(page, server, 'samplegallery.html');
  await page.locator('[data-sample-id="project-workflow-core"] .primary-btn').click();
  await expect(page.locator('#checklist-panel')).toContainText('Guided Workflow: Project Workflow Core');
  await expect.poll(async () => (await readWorkflowSnapshot(page)).scenario).toBe('default');

  const imported = await readWorkflowSnapshot(page);
  const importedProject = await readCanonicalProject(page);
  expect(imported.equipmentTags).toEqual(expect.arrayContaining(['SWBD-101', 'MCC-101', 'PMP-101']));
  expect(imported.loadTags).toEqual(expect.arrayContaining(['PMP-101', 'LTG-101', 'REC-101']));
  expect(imported.cableTags).toEqual(expect.arrayContaining(['CBL-SWBD-MCC-101', 'CBL-MCC-PMP-101']));
  expect(imported.studyKeys).toEqual(expect.arrayContaining(['demandSchedule', 'shortCircuit']));
  const stripRouteDerivedCableFields = cable => {
    const input = { ...cable };
    delete input.route_segments;
    delete input.voltage_drop_pct;
    return input;
  };
  const canonicalCableInputs = importedProject.cables.map(stripRouteDerivedCableFields);

  await gotoWorkflowPage(page, server, 'equipmentlist.html');
  await expect(page.locator('.sample-workflow-guide')).toBeVisible();
  expect(await readCanonicalProject(page)).toEqual(importedProject);
  await expect(page.locator('#equipment-table tbody tr')).toHaveCount(imported.equipmentTags.length);
  const equipment = await readWorkflowSnapshot(page);
  expect(equipment.equipmentTags).toEqual(expect.arrayContaining(['SWBD-101', 'MCC-101', 'XFMR-101', 'LP-101', 'PMP-101']));

  await gotoWorkflowPage(page, server, 'loadlist.html');
  await expect(page.locator('.sample-workflow-guide')).toBeVisible();
  expect(await readCanonicalProject(page)).toEqual(importedProject);
  await expect(page.locator('#load-source-list option[value="MCC-101"]')).toHaveCount(1);
  await expect(page.locator('#load-next-action')).toContainText('Open One-Line');
  const loads = await readWorkflowSnapshot(page);
  expect(loads.loadSources).toEqual(expect.arrayContaining(['MCC-101', 'LP-101']));
  expect(loads.equipmentTags).toEqual(expect.arrayContaining([...new Set(loads.loadSources)]));

  await gotoWorkflowPage(page, server, 'oneline.html');
  await page.waitForSelector('#oneline-ready-beacon');
  await expect(page.locator('.sample-workflow-guide')).toBeVisible();
  expect(await readCanonicalProject(page)).toEqual(importedProject);
  const oneLine = await readWorkflowSnapshot(page);
  expect(oneLine.oneLineRefs).toEqual(expect.arrayContaining(['SWBD-101', 'MCC-101', 'PMP-101', 'XFMR-101', 'LP-101']));
  expect(oneLine.connectionCableTags).toEqual(expect.arrayContaining(['CBL-SWBD-MCC-101', 'CBL-MCC-PMP-101', 'CBL-SWBD-XFMR-101', 'CBL-XFMR-LP-101']));
  expect(oneLine.loadTags).toContain('PMP-101');
  const labelOverlaps = await page.locator('#diagram').evaluate(svg => {
    const componentLabels = Array.from(svg.querySelectorAll('.component-label'));
    return Array.from(svg.querySelectorAll('.conn-label')).flatMap(connectionLabel => {
      const a = connectionLabel.getBoundingClientRect();
      return componentLabels.filter(componentLabel => {
        const b = componentLabel.getBoundingClientRect();
        return a.width > 0 && b.width > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      }).map(componentLabel => `${connectionLabel.textContent} / ${componentLabel.textContent}`);
    });
  });
  expect(labelOverlaps).toEqual([]);

  await gotoWorkflowPage(page, server, 'cableschedule.html');
  await expect(page.locator('.sample-workflow-guide')).toBeVisible();
  expect(await readCanonicalProject(page)).toEqual(importedProject);
  await expect(page.locator('[data-metric="ready"]')).toContainText('4');
  await expect(page.locator('[data-metric="routing-ready"]')).toContainText('4');
  const cables = await readWorkflowSnapshot(page);
  expect(cables.cableTags).toEqual(expect.arrayContaining(oneLine.connectionCableTags));
  expect(cables.cableRacewayIds).toEqual(expect.arrayContaining(['TR-PWR-101', 'CND-PMP-101']));

  await gotoWorkflowPage(page, server, 'racewayschedule.html');
  await expect(page.locator('.sample-workflow-guide')).toBeVisible();
  expect(await readCanonicalProject(page)).toEqual(importedProject);
  const raceways = await readWorkflowSnapshot(page);
  const racewayIds = [...raceways.trayIds, ...raceways.conduitIds, ...raceways.ductbankIds];
  const assignedRacewayCount = racewayIds.filter(id => cables.cableRacewayIds.includes(id)).length;
  await expect(page.locator('#raceway-total-count')).toHaveText(String(racewayIds.length));
  await expect(page.locator('#raceway-assigned-count')).toHaveText(String(assignedRacewayCount));
  await expect(page.locator('#raceway-missing-geometry-count')).toHaveText('0');
  expect(raceways.trayIds).toContain('TR-PWR-101');
  expect(raceways.conduitIds).toContain('CND-PMP-101');
  expect(raceways.ductbankIds).toContain('DB-101');
  expect([...raceways.trayIds, ...raceways.conduitIds]).toEqual(expect.arrayContaining(cables.cableRacewayIds));

  await gotoWorkflowPage(page, server, 'cabletrayfill.html?tray=TR-PWR-101');
  await expect(page.locator('#tray-fill-handoff')).toContainText('TR-PWR-101');
  await expect(page.locator('#tray-fill-project-selector')).toHaveValue('TR-PWR-101');
  await expect(page.locator('#cableTable tbody tr')).not.toHaveCount(0);

  await gotoWorkflowPage(page, server, 'conduitfill.html?conduit=CND-PMP-101');
  await expect(page.locator('#conduit-fill-handoff')).toContainText('CND-PMP-101');
  await expect(page.locator('#cableTable tbody tr')).not.toHaveCount(0);

  await gotoWorkflowPage(page, server, 'optimalRoute.html');
  await expect(page.locator('.sample-workflow-guide')).toBeVisible();
  expect(await readCanonicalProject(page)).toEqual(importedProject);
  await expect(page.locator('#route-readiness-panel')).toContainText('Schedule-ready');
  await expect(page.locator('#route-readiness-panel')).toContainText('Routing-ready');
  const routing = await readWorkflowSnapshot(page);
  expect(routing.routeResultCount).toBe(cables.cableTags.length);
  expect(routing.routedCableTags).toEqual(expect.arrayContaining(cables.cableTags));
  await expect(page.locator('#results-section')).toBeVisible();
  await expect(page.locator('#route-breakdown-container .route-list-row')).toHaveCount(cables.cableTags.length);
  await expect(page.locator('#route-breakdown-container')).not.toContainText('NaN');
  await expect(page.locator('#route-summary-panel')).toContainText(String(cables.cableTags.length));
  await expect(page.locator('#route-breakdown-details')).toHaveAttribute('open', '');
  await expect(page.locator('body')).toHaveClass(/route-review-mode/);
  await page.locator('#route-mode-toggle').click();
  await expect(page.locator('.optimal-route-sidebar')).toBeVisible();
  await expect(page.locator('#calculate-route-btn')).toBeEnabled();
  await page.locator('#calculate-route-btn').click();
  await expect(page.locator('#progress-label')).toContainText('Complete', { timeout: 30000 });
  await expect(page.locator('#route-summary-panel')).toContainText(`All ${cables.cableTags.length} cables have a route`);
  await expect(page.locator('#route-summary-panel')).toContainText('All routed');
  await expect(page.locator('body')).toHaveClass(/route-review-mode/);
  await expect(page.locator('.optimal-route-sidebar')).toBeHidden();
  await expect(page.locator('#route-mode-toggle')).toHaveText('Edit routing setup');

  await page.locator('#route-mode-toggle').click();
  await expect(page.locator('.optimal-route-sidebar')).toBeVisible();
  await page.locator('#calculate-route-btn').click();
  await expect(page.locator('#progress-label')).toContainText('cached');
  await expect(page.locator('#route-summary-panel')).toContainText(`All ${cables.cableTags.length} cables have a route`);

  const generatedRoutes = await page.evaluate(() => {
    const saved = window.dataStore.getItem('latestRouteResults', null);
    const currentFingerprint = window.dataStore.getProjectInputFingerprint?.() || null;
    return {
      saved,
      currentFingerprint,
      cables: window.dataStore.getCables().map(cable => ({
        tag: cable.tag || cable.name || cable.id || '',
        routeSegments: Array.isArray(cable.route_segments) ? cable.route_segments.length : 0,
      })),
    };
  });
  const generatedRows = generatedRoutes.saved?.batchResults || [];
  expect(generatedRows).toHaveLength(cables.cableTags.length);
  expect(generatedRoutes.saved?.inputFingerprint).toBeTruthy();
  expect(generatedRoutes.saved.inputFingerprint).toBe(generatedRoutes.currentFingerprint);
  expect(generatedRows.map(row => row.cable)).toEqual(expect.arrayContaining(cables.cableTags));
  expect(generatedRows.every(row => row.status === 'Routed')).toBe(true);
  expect(generatedRows.every(row => Number.isFinite(Number(row.total_length)) && Number(row.total_length) > 0)).toBe(true);
  expect(generatedRows.every(row => Number.isFinite(Number(row.field_length)) && Number(row.field_length) >= 0)).toBe(true);
  expect(generatedRows.every(row => Array.isArray(row.route_segments) && row.route_segments.length > 0)).toBe(true);
  expect(generatedRows.every(row => row.route_segments.every(segment => (
    Number.isFinite(Number(segment.length))
    && Number(segment.length) > 0
    && Array.isArray(segment.start)
    && Array.isArray(segment.end)
    && segment.start.concat(segment.end).every(Number.isFinite)
  )))).toBe(true);
  expect(generatedRows.every(row => row.voltage_drop_pct === null || (
    row.voltage_drop_pct !== '' && Number.isFinite(Number(row.voltage_drop_pct))
  ))).toBe(true);
  const validVoltageDropFixture = await page.evaluate(async () => {
    const { calculateVoltageDrop } = await import('./src/voltageDrop.js');
    return calculateVoltageDrop({
      est_load: 300,
      operating_voltage: 480,
      conductor_size: '500 kcmil',
      conductor_material: 'Copper',
      raceway_material: 'Aluminum',
      power_factor: 0.9,
    }, 145, 3);
  });
  expect(Number.isFinite(validVoltageDropFixture)).toBe(true);
  expect(validVoltageDropFixture).toBeGreaterThan(0);
  expect(generatedRoutes.cables.filter(cable => cables.cableTags.includes(cable.tag))
    .every(cable => cable.routeSegments > 0)).toBe(true);

  const routeCsvDownloadPromises = [
    page.waitForEvent('download', download => download.suggestedFilename() === 'route_data.csv'),
    page.waitForEvent('download', download => download.suggestedFilename() === 'route_data.xlsx'),
  ];
  await page.locator('#export-csv-btn').click();
  const routeCsvDownloads = await Promise.all(routeCsvDownloadPromises);
  const [routeCsvDownload, routeXlsxDownload] = routeCsvDownloads;
  expect(routeCsvDownload.suggestedFilename()).toBe('route_data.csv');
  const routeCsv = await readDownloadText(routeCsvDownload);
  const routeCsvLines = routeCsv.trim().split(/\r?\n/);
  expect(routeCsvLines[0]).toContain('cable_tag');
  expect(routeCsvLines[0]).toContain('Length (ft)');
  const routeCsvHeaders = routeCsvLines[0].split(',');
  const routeCsvRows = routeCsvLines.slice(1).map(line => line.split(','));
  const routeCsvRecords = routeCsvRows.map(row => Object.fromEntries(routeCsvHeaders.map((header, index) => [header, row[index] ?? ''])));
  expect(routeCsvRecords.length).toBe(generatedRows.reduce((count, row) => count + row.route_segments.length, 0));
  for (const tag of cables.cableTags) {
    expect(routeCsvRecords.some(row => row.cable_tag === tag), `CSV should contain ${tag}`).toBe(true);
  }
  expect(routeCsvRecords.every(row => Number.isFinite(Number(row['Length (ft)'])) && Number(row['Length (ft)']) > 0)).toBe(true);
  const expectedElement = segment => {
    if (segment.type === 'field') return { type: 'field', id: 'Field Route' };
    if (segment.conduit_id) return { type: 'conduit', id: `${segment.ductbankTag ? `${segment.ductbankTag}:` : ''}${segment.conduit_id}` };
    if (segment.ductbankTag) return { type: 'ductbank', id: segment.ductbankTag };
    return { type: 'tray', id: segment.tray_id || '' };
  };
  for (const route of generatedRows) {
    for (const [index, segment] of route.route_segments.entries()) {
      const csvRow = routeCsvRecords.find(row => row.cable_tag === route.cable && Number(row.segment_order) === index + 1);
      expect(csvRow, `CSV should contain ${route.cable} segment ${index + 1}`).toBeTruthy();
      expect(Number(csvRow['Length (ft)'])).toBeCloseTo(Number(segment.length), 2);
      expect(Number(csvRow['Cumulative Length (ft)'])).toBeCloseTo(
        route.route_segments.slice(0, index + 1).reduce((sum, item) => sum + Number(item.length), 0),
        2
      );
      const element = expectedElement(segment);
      expect(csvRow.element_type).toBe(element.type);
      expect(csvRow.element_id).toBe(element.id);
      const start = Array.isArray(segment.start) ? segment.start : [];
      const end = Array.isArray(segment.end) ? segment.end : [];
      ['start_x', 'start_y', 'start_z'].forEach((field, coordinate) => expect(Number(csvRow[field])).toBeCloseTo(Number(start[coordinate]), 6));
      ['end_x', 'end_y', 'end_z'].forEach((field, coordinate) => expect(Number(csvRow[field])).toBeCloseTo(Number(end[coordinate]), 6));
    }
  }
  const routeWorkbook = XLSX.read(await readDownloadBytes(routeXlsxDownload));
  expect(routeWorkbook.SheetNames).toEqual(expect.arrayContaining(['Segments', 'Summary']));
  const workbookSegmentRows = XLSX.utils.sheet_to_json(routeWorkbook.Sheets.Segments);
  expect(workbookSegmentRows).toHaveLength(routeCsvRecords.length);
  for (const csvRow of routeCsvRecords) {
    const workbookRow = workbookSegmentRows.find(row => row.cable_tag === csvRow.cable_tag && Number(row.segment_order) === Number(csvRow.segment_order));
    expect(workbookRow, `workbook should contain ${csvRow.cable_tag} segment ${csvRow.segment_order}`).toBeTruthy();
    expect(Number(workbookRow['Length (ft)'])).toBeCloseTo(Number(csvRow['Length (ft)']), 2);
    expect(workbookRow.element_id).toBe(csvRow.element_id);
  }
  const summaryRows = XLSX.utils.sheet_to_json(routeWorkbook.Sheets.Summary);
  expect(summaryRows).toHaveLength(cables.cableTags.length);
  for (const row of summaryRows) {
    const saved = generatedRows.find(candidate => candidate.cable === row.cable_tag);
    expect(saved, `workbook should contain ${row.cable_tag}`).toBeTruthy();
    expect(Number(row['Total Length (ft)'])).toBeCloseTo(Number(saved.total_length), 2);
    expect(Number(row.segments_count)).toBe(Number(saved.segments_count));
  }

  const routeJsonDownloadPromises = [
    page.waitForEvent('download', download => download.suggestedFilename() === 'routes.json'),
    page.waitForEvent('download', download => download.suggestedFilename() === 'routes.dxf'),
  ];
  await page.locator('#export-routes-btn').click();
  const routeJsonDownloads = await Promise.all(routeJsonDownloadPromises);
  const [routeJsonDownload, routeDxfDownload] = routeJsonDownloads;
  expect(routeJsonDownload.suggestedFilename()).toBe('routes.json');
  const exportedRoutes = JSON.parse(await readDownloadText(routeJsonDownload));
  const dxfText = await readDownloadText(routeDxfDownload);
  expect(dxfText).toContain('SECTION');
  expect(dxfText).toContain('EOF');
  expect(exportedRoutes).toHaveLength(cables.cableTags.length);
  expect(exportedRoutes.map(route => route.cable)).toEqual(expect.arrayContaining(cables.cableTags));
  expect(exportedRoutes.every(route => Array.isArray(route.segments) && route.segments.length > 0)).toBe(true);
  expect(exportedRoutes.every(route => route.segments.every(segment => (
    Array.isArray(segment.start)
    && Array.isArray(segment.end)
    && segment.start.concat(segment.end).every(Number.isFinite)
  )))).toBe(true);
  let dxfLineEntityCount = 0;
  const dxfLines = dxfText.split(/\r?\n/);
  dxfLines.forEach((line, index) => {
    if (line === 'LINE' && dxfLines[index - 1] === '0') dxfLineEntityCount += 1;
  });
  const exportedSegmentCount = exportedRoutes.reduce((count, route) => count + route.segments.length, 0);
  expect(dxfLineEntityCount).toBe(exportedSegmentCount);
  for (const exportedRoute of exportedRoutes) {
    const savedRoute = generatedRows.find(row => row.cable === exportedRoute.cable);
    expect(savedRoute, `saved route should contain ${exportedRoute.cable}`).toBeTruthy();
    expect(exportedRoute.segments).toHaveLength(savedRoute.route_segments.length);
    let endpointLength = 0;
    exportedRoute.segments.forEach((segment, index) => {
      const savedSegment = savedRoute.route_segments[index];
      expect(segment.start).toEqual(savedSegment.start);
      expect(segment.end).toEqual(savedSegment.end);
      endpointLength += Math.hypot(
        Number(segment.end[0]) - Number(segment.start[0]),
        Number(segment.end[1]) - Number(segment.start[1]),
        Number(segment.end[2]) - Number(segment.start[2])
      );
    });
    expect(Math.abs(endpointLength - Number(savedRoute.total_length))).toBeLessThanOrEqual(0.01);
  }

  const bomDownload = page.waitForEvent('download', download => download.suggestedFilename() === 'bom.xlsx');
  await page.locator('#download-bom-btn').click();
  const bomWorkbook = XLSX.read(await readDownloadBytes(await bomDownload));
  expect(bomWorkbook.SheetNames).toEqual(expect.arrayContaining(['Raceways', 'Cables']));
  const bomRaceways = XLSX.utils.sheet_to_json(bomWorkbook.Sheets.Raceways);
  const bomCables = XLSX.utils.sheet_to_json(bomWorkbook.Sheets.Cables);
  expect(bomRaceways.length).toBeGreaterThan(0);
  expect(bomCables.length).toBeGreaterThan(0);
  expect(bomCables.reduce((sum, row) => sum + Number(row.count || 0), 0)).toBe(cables.cableTags.length);
  const expectedBomCableLength = generatedRows.reduce((sum, row) => sum + Number(row.total_length), 0);
  const actualBomCableLength = bomCables.reduce((sum, row) => sum + Number(row.total_length || 0), 0);
  expect(actualBomCableLength).toBeCloseTo(expectedBomCableLength, 2);

  await page.reload();
  await page.waitForFunction(expectedCount => (
    window.dataStore?.getItem?.('latestRouteResults', null)?.batchResults?.length === expectedCount
  ), cables.cableTags.length);
  await expect(page.locator('#route-breakdown-container .route-list-row')).toHaveCount(cables.cableTags.length);
  const reloadedRoutes = await page.evaluate(() => {
    const saved = window.dataStore.getItem('latestRouteResults', null);
    return {
      saved,
      cables: window.dataStore.getCables().map(cable => ({
        tag: cable.tag || cable.name || cable.id || '',
        routeSegments: Array.isArray(cable.route_segments) ? cable.route_segments.length : 0,
      })),
      project: window.projectStorage.getProjectState(),
    };
  });
  expect(reloadedRoutes.saved?.batchResults).toHaveLength(cables.cableTags.length);
  expect(reloadedRoutes.saved.inputFingerprint).toBe(generatedRoutes.saved.inputFingerprint);
  expect(reloadedRoutes.saved.batchResults.map(row => row.cable)).toEqual(expect.arrayContaining(cables.cableTags));
  expect(reloadedRoutes.saved.batchResults.every(row => Number.isFinite(Number(row.total_length)) && Number(row.total_length) > 0)).toBe(true);
  expect(reloadedRoutes.saved.batchResults.every(row => row.voltage_drop_pct === null || Number.isFinite(Number(row.voltage_drop_pct)))).toBe(true);
  expect(reloadedRoutes.cables.filter(cable => cables.cableTags.includes(cable.tag))
    .every(cable => cable.routeSegments > 0)).toBe(true);
  expect(reloadedRoutes.project.cables.map(stripRouteDerivedCableFields)).toEqual(canonicalCableInputs);
  await fsp.mkdir(path.join(process.cwd(), 'output', 'routing-workflow-2026-09-17'), { recursive: true });
  await page.screenshot({
    path: path.join(process.cwd(), 'output', 'routing-workflow-2026-09-17', 'luna-core-route-reload.png'),
    fullPage: true,
  });

  await gotoWorkflowPage(page, server, 'loadFlow.html');
  await expect(page.locator('#loadflow-form')).toBeVisible();
  await page.locator('#loadflow-form button[type="submit"]').click();
  await expect(page.locator('#loadflow-output')).toContainText('System: Load');
  await expect(page.locator('#loadflow-output')).toContainText('Bus Voltages');
  expect((await readWorkflowSnapshot(page)).studyKeys).toContain('loadFlow');

  await gotoWorkflowPage(page, server, 'shortCircuit.html');
  await expect(page.locator('#shortcircuit-form')).toBeVisible();
  await expect(page.locator('.sample-workflow-guide')).toBeVisible();
  await expect(page.locator('#shortcircuit-summary')).toBeVisible();
  const savedShortCircuitCount = await page.evaluate(() => Object.values(window.dataStore.getStudies().shortCircuit || {})
    .filter(row => row && typeof row === 'object' && Number.isFinite(Number(row.threePhaseKA))).length);
  await expect(page.locator('#shortcircuit-summary')).toContainText(`${savedShortCircuitCount} location(s) calculated`);
  // The sample's saved result has no record of its inputs, so the page cannot call it current or stale.
  await expect(page.locator('.study-global-freshness')).toContainText('Not confirmed');
  await expect(page.locator('#shortcircuit-freshness')).toBeHidden();
  await expect(page.locator('#shortcircuit-results-table')).toBeVisible();
  await expect(page.locator('#shortcircuit-results-table tbody tr')).toHaveCount(savedShortCircuitCount);
  await expect(page.locator('#shortcircuit-details')).toContainText('Calculation details and provenance');
  // The sample carries a previous run that does not record its inputs.
  // Preserve the calculated rows for comparison, but withhold export until
  // the explicit rerun below records a current v2 lifecycle context.
  await expect(page.locator('#shortcircuit-export-btn')).toBeDisabled();
  await expect(page.locator('#shortcircuit-status')).toContainText('Saved study result loaded');
  await page.getByRole('button', { name: 'Run Study' }).click();
  await expect(page.locator('.study-global-freshness')).toContainText(/up to date|Not complete/i);
  await expect(page.locator('#shortcircuit-results-table')).toBeVisible();
  await expect(page.locator('#shortcircuit-results-table tbody tr')).not.toHaveCount(0);
  await expect(page.locator('#shortcircuit-export-btn')).toBeEnabled();
  const studies = await readWorkflowSnapshot(page);
  expect(studies.studyKeys).toEqual(expect.arrayContaining(['shortCircuit']));

  await gotoWorkflowPage(page, server, 'tcc.html');
  await expect(page.locator('#plot-btn')).toBeVisible();
  await page.locator('#plot-btn').click();
  await expect(page.locator('#tcc-chart')).toBeAttached();
  await expect(page.locator('.tcc-device-layer path[tabindex="0"]')).not.toHaveCount(0);

  const expectedSwbdShortCircuit = await page.evaluate(() => {
    const studies = window.dataStore.getStudies().shortCircuit || {};
    const row = studies['SWBD-101'] || Object.values(studies).find(entry => (
      entry && typeof entry === 'object'
      && (entry.equipmentTag === 'SWBD-101' || entry.tag === 'SWBD-101'
        || entry.bus === 'SWBD-101' || entry.busTag === 'SWBD-101')
    ));
    return {
      value: Number(row?.threePhaseKA),
      status: String(row?.calculationStatus || row?.validity || '').trim(),
    };
  });
  expect(Number.isFinite(expectedSwbdShortCircuit.value)).toBe(true);
  expect(expectedSwbdShortCircuit.status).toBeTruthy();

  await gotoWorkflowPage(page, server, 'arcFlash.html');
  await expect(page.locator('#arcflash-form')).toBeVisible();
  await page.locator('#arcflash-form button[type="submit"]').click();
  await expect(page.locator('#arcflash-output')).not.toBeEmpty();
  expect((await readWorkflowSnapshot(page)).studyKeys).toContain('arcFlash');

  await gotoWorkflowPage(page, server, 'designrulechecker.html');
  await expect(page.getByRole('heading', { name: 'Design Rule Results' })).toBeVisible();
  await expect(page.locator('.method-panel')).not.toHaveAttribute('open', '');
  const drcErrorCount = await page.locator('#drc-results .drc-finding--error').count();
  const drcWarningCount = await page.locator('#drc-results .drc-finding--warning').count();
  await expect(page.locator('#drc-summary')).toContainText(`${drcErrorCount} error`);
  await expect(page.locator('#drc-summary')).toContainText(`${drcWarningCount} warning`);
  await expect(page.locator('#drc-results')).not.toContainText('has no assigned route');

  await gotoWorkflowPage(page, server, 'workflowdashboard.html');
  await page.locator('#dashboard-focus-select').selectOption('full');
  await expect(page.locator('#dashboard-kpi-strip')).toContainText('Design rule checks');
  await expect(page.locator('#dashboard-kpi-strip')).toContainText(`${drcErrorCount} error`);
  await expect(page.locator('#dashboard-next-action-strip')).toContainText('Resolve design-rule errors');
  await expect(page.locator('#dashboard-blockers')).not.toContainText('Resolve design-rule errors');
  await expect(page.locator('#dashboard-auto-build-btn')).toHaveCount(0);
  await expect(page.locator('#dashboard-sample-cta')).toBeHidden();
  const workflowProgress = (await page.locator('#workflow-progress-text').textContent()).match(/\d+ of 8/)?.[0];
  expect(workflowProgress).toBeTruthy();

  await gotoWorkflowPage(page, server, 'index.html');
  await expect(page.locator('#home-project-card-meta')).toContainText(workflowProgress);
  await page.locator('.home-explore > summary').click();
  await expect(page.locator('#home-readiness-list')).toContainText(`${drcErrorCount} error`);
  await expect(page.getByRole('heading', { name: 'Example One-Line Layout' })).toBeVisible();

  await gotoWorkflowPage(page, server, 'projectreport.html');
  await expect(page.locator('.sample-workflow-guide')).toBeVisible();
  await expect(page.locator('#rpt-deliverable-readiness')).toContainText(`${cables.cableTags.length} route result`);
  await page.locator('#rpt-generate-btn').click();
  await expect(page.locator('.rpt-builder-layout')).toHaveAttribute('data-active-panel', 'preview');
  await expect(page.locator('#rpt-config-panel')).toBeHidden();
  await expect(page.locator('#rpt-deliverable-readiness')).toContainText(/\d+ spool\(s\)/);
  await expect(page.locator('#rpt-deliverable-readiness')).toContainText('Issue readiness: blocked');
  await expect(page.locator('#rpt-deliverable-readiness')).toContainText(`Validation: ${drcErrorCount} error(s), ${drcWarningCount} warning(s)`);
  await page.locator('#rpt-generate-btn').click();
  await expect(page.locator('#report-preview #rpt-shortCircuit')).toContainText('Short Circuit Analysis');
  await expect(page.locator('#report-preview #rpt-shortCircuit')).toContainText('SWBD-101');
  const swbdReportRow = page.locator('#report-preview #rpt-shortCircuit tbody tr').filter({
    has: page.locator('td:first-child').filter({ hasText: /^SWBD-101$/ }),
  });
  await expect(swbdReportRow).toHaveCount(1);
  // Choosing curves on TCC doesn't put Short Circuit out of date. The report prints the value while the study
  // is current, and withholds it, keeping the saved one, when anything else in this journey made it old.
  if (await page.evaluate(() => window.dataStore.getStudyAssessment('shortCircuit').eligible)) {
    await expect(swbdReportRow.locator('td').nth(2)).toContainText(String(expectedSwbdShortCircuit.value));
  } else {
    await expect(page.locator('#report-preview #rpt-shortCircuit')).toContainText('Out of date.');
    await expect(swbdReportRow.locator('td').nth(2)).toHaveText('—');
  }
  await expect(swbdReportRow).toContainText(expectedSwbdShortCircuit.status);
  const persistedSwbdShortCircuitKA = await page.evaluate(() => {
    const studies = window.dataStore.getStudies().shortCircuit || {};
    const row = studies['SWBD-101'] || Object.values(studies).find(entry => (
      entry && typeof entry === 'object' && entry.equipmentTag === 'SWBD-101'
    ));
    return Number(row?.threePhaseKA);
  });
  expect(persistedSwbdShortCircuitKA).toBe(expectedSwbdShortCircuit.value);
  await expect(page.locator('#report-preview #rpt-loadFlow')).toContainText('Load Flow');
  await expect(page.locator('#report-preview #rpt-arcFlash')).toContainText('Arc Flash');
  await expect(page.locator('#report-preview')).toContainText('Cable Schedule');
  await expect(page.locator('#report-preview #rpt-cables')).toContainText('Issue-ready fields complete');
  await expect(page.locator('#report-preview #rpt-drc .report-finding--error, #report-preview #rpt-drc .report-finding--warning')).toHaveCount(drcErrorCount + drcWarningCount);
  await expect(page.locator('#report-preview #rpt-drc')).toContainText('CBL-SWBD-XFMR-101');
  await expect(page.locator('#report-preview #rpt-cables')).not.toContainText('—');
  const tocTargets = await page.locator('#report-preview .report-toc-list a').evaluateAll(links => links.map(link => link.getAttribute('href')));
  for (const target of tocTargets) {
    await expect(page.locator(`#report-preview ${target}`)).toHaveCount(1);
  }

  expect(monitor.failedResponses).toEqual([]);
  expect(monitor.errors).toEqual([]);
});

test('project routing edits preserve cable inputs and lock state while built-in samples stay isolated', async ({ page }) => {
  await gotoWorkflowPage(page, server, 'samplegallery.html');
  await page.locator('[data-sample-id="project-workflow-core"] .primary-btn').click();
  await expect(page.locator('#checklist-panel')).toContainText('Guided Workflow: Project Workflow Core');
  await gotoWorkflowPage(page, server, 'optimalRoute.html');
  await waitForDataStore(page);
  await expect(page.locator('#route-mode-toggle')).toHaveText('Edit routing setup');
  await page.locator('#route-mode-toggle').click();
  await expect(page.locator('.optimal-route-sidebar')).toBeVisible();

  const stripRouteDerivedCableFields = cable => Object.fromEntries(
    Object.entries(cable).filter(([key]) => !['route_segments', 'voltage_drop_pct'].includes(key))
  );
  const openCableEditor = async () => {
    const sourceDetails = page.locator('details.route-source-data-panel');
    if ((await sourceDetails.getAttribute('open')) === null) await sourceDetails.locator(':scope > summary').click();
    const cableDetails = page.locator('#cable-list-details');
    if ((await cableDetails.getAttribute('open')) === null) await cableDetails.locator(':scope > summary').click();
    await expect(page.locator('#cable-list-container tbody tr')).not.toHaveCount(0);
  };
  await openCableEditor();
  const beforeProject = await readCanonicalProject(page);
  const beforeCable = beforeProject.cables.find(cable => (cable.tag || cable.name) === 'CBL-SWBD-MCC-101');
  expect(beforeCable).toBeTruthy();
  const cableTagInputs = page.locator('#cable-list-container .cable-tag-input');
  const targetIndex = await cableTagInputs.evaluateAll((inputs, targetTag) => (
    inputs.findIndex(input => input.value === targetTag)
  ), 'CBL-SWBD-MCC-101');
  expect(targetIndex).toBeGreaterThanOrEqual(0);
  const targetRow = page.locator('#cable-list-container tbody tr').nth(targetIndex);
  const originalDiameter = Number(await targetRow.locator('.cable-diameter-input').inputValue());
  const originalStartX = Number(await targetRow.locator('.cable-start-input[data-coord="0"]').inputValue());
  const editedDiameter = (originalDiameter + 0.11).toFixed(2);
  const editedStartX = (originalStartX + 1.25).toFixed(2);
  await targetRow.locator('.cable-diameter-input').fill(editedDiameter);
  await targetRow.locator('.cable-start-input[data-coord="0"]').fill(editedStartX);
  if (await targetRow.locator('.unlock-cable').count()) {
    await targetRow.locator('.unlock-cable').click();
    await expect(targetRow.locator('.relock-cable')).toBeVisible();
  }
  if (await targetRow.locator('.relock-cable').count()) {
    await targetRow.locator('.relock-cable').click();
    await expect(targetRow.locator('.unlock-cable')).toBeVisible();
  } else {
    const routeRow = page.locator('#route-breakdown-container .route-list-row').filter({ hasText: 'CBL-SWBD-MCC-101' }).first();
    await routeRow.locator('.lock-route-btn').click();
  }
  await expect(page.locator('#calculate-route-btn')).toBeVisible();
  await page.locator('#calculate-route-btn').click();
  await expect(page.locator('#progress-label')).toContainText(/Complete|cached/i);
  await expect(page.locator('#route-summary-panel')).toContainText('routed');

  await page.reload();
  await waitForDataStore(page);
  await page.waitForFunction(() => window.dataStore?.getItem?.('latestRouteResults', null)?.batchResults?.length > 0);
  await expect(page.locator('#route-mode-toggle')).toHaveText('Edit routing setup');
  await page.locator('#route-mode-toggle').click();
  await expect(page.locator('.optimal-route-sidebar')).toBeVisible();
  await openCableEditor();
  const reloadedTagInputs = page.locator('#cable-list-container .cable-tag-input');
  const reloadedIndex = await reloadedTagInputs.evaluateAll((inputs, targetTag) => (
    inputs.findIndex(input => input.value === targetTag)
  ), 'CBL-SWBD-MCC-101');
  expect(reloadedIndex).toBeGreaterThanOrEqual(0);
  const reloadedRow = page.locator('#cable-list-container tbody tr').nth(reloadedIndex);
  await expect(reloadedRow.locator('.cable-diameter-input')).toHaveValue(editedDiameter);
  await expect(reloadedRow.locator('.cable-start-input[data-coord="0"]')).toHaveValue(editedStartX);
  await expect(reloadedRow.locator('.unlock-cable')).toBeVisible();
  const afterProject = await readCanonicalProject(page);
  const afterCable = afterProject.cables.find(cable => (cable.tag || cable.name) === 'CBL-SWBD-MCC-101');
  expect(afterCable).toBeTruthy();
  expect(afterCable.locked).toBe(true);
  expect(Number(afterCable.diameter)).toBeCloseTo(Number(editedDiameter), 2);
  expect(Number(afterCable.start?.[0] ?? afterCable.start_x)).toBeCloseTo(Number(editedStartX), 2);
  const expectedCable = {
    ...stripRouteDerivedCableFields(beforeCable),
    diameter: Number(editedDiameter),
    start_x: Number(editedStartX),
    locked: true,
  };
  expect(stripRouteDerivedCableFields(afterCable)).toEqual(expectedCable);

  const canonicalBeforeBuiltInSample = await readCanonicalProject(page);
  await openCableEditor();
  await page.locator('#load-sample-trays-btn').click();
  await page.locator('#load-sample-cables-btn').click();
  await openCableEditor();
  const builtInSampleRow = page.locator('#cable-list-container tbody tr').first();
  const sampleDiameter = Number(await builtInSampleRow.locator('.cable-diameter-input').inputValue());
  await builtInSampleRow.locator('.cable-diameter-input').fill((sampleDiameter + 0.17).toFixed(2));
  const canonicalAfterBuiltInSample = await readCanonicalProject(page);
  expect(canonicalAfterBuiltInSample.cables.map(stripRouteDerivedCableFields))
    .toEqual(canonicalBeforeBuiltInSample.cables.map(stripRouteDerivedCableFields));
});

test('mobile workflow shell keeps commands reachable without page-level horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoWorkflowPage(page, server, 'samplegallery.html');
  await page.locator('[data-sample-id="project-workflow-core"] .primary-btn').click();
  await expect(page.locator('#checklist-panel')).toBeVisible();
  await expect(page.locator('#checklist-title')).toContainText('Project Workflow Core');

  await gotoWorkflowPage(page, server, 'oneline.html');
  await page.waitForSelector('#oneline-ready-beacon');
  await expect(page.locator('.workflow-step-nav-select')).toBeVisible();
  await expect(page.locator('.workflow-step-nav-links')).toBeHidden();
  await expect(page.locator('#auto-build-oneline-btn')).toBeVisible();
  await expect(page.locator('#sources-buttons [data-testid="palette-button"]').filter({ hasText: /utility/i })).toHaveCount(1);
  await page.locator('#palette-toggle').click();
  await expect(page.locator('#palette')).toBeVisible();
  await expect(page.locator('#palette')).toHaveCSS('position', 'fixed');
  await expect(page.locator('#palette-toggle')).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await gotoWorkflowPage(page, server, 'projectreport.html');
  await expect(page.locator('#rpt-mobile-generate-btn')).toBeVisible();
  await expect(page.locator('#rpt-deliverable-readiness p').first()).toBeHidden();
  await page.locator('#rpt-mobile-generate-btn').click();
  await expect(page.locator('#report-preview #rpt-cables')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await gotoWorkflowPage(page, server, 'index.html');
  await expect(page.locator('[data-project-workspace]')).not.toContainText('future');
  await expect(page.locator('[data-project-workspace]')).not.toContainText('emergency');
});
