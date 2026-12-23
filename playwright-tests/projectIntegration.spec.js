import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pageUrl = file => `file://${path.join(root, file)}?e2e=1`;

const equipment = [
  { tag: 'MCC-101', description: 'Motor control center', voltage: 480, category: 'Distribution' },
  { tag: 'PMP-101', description: 'Cooling water pump', voltage: 480, category: 'Mechanical Load', subCategory: 'Pump' },
];

const loads = [
  { tag: 'PMP-101', source: 'MCC-101', description: 'Cooling water pump motor', loadType: 'Motor', kw: 18.6, powerFactor: 85, efficiency: 92, demandFactor: 100 },
  { tag: 'LTG-101', source: 'LP-101', description: 'Process building lighting', loadType: 'Lighting', kw: 3.2, demandFactor: 100 },
];

const cables = [
  { tag: 'CBL-MCC-PMP-101', from: 'MCC-101', to: 'PMP-101', conductor_size: '#4 AWG', conductor_material: 'Copper', conductors: 3, length_ft: 95, voltage: 480, raceway_ids: ['TR-1'] },
];

const trays = [{ id: 'TR-1', tray_id: 'TR-1', width: 24, height: 6 }];

const projectMeta = {
  name: 'Project Alpha',
  number: 'P-2401',
  client: 'Example Owner',
  site: 'North Utility Yard',
  location: 'Tulsa, OK',
  engineer: 'D. Engineer, PE',
  license: 'PE-12345',
  revision: '2',
  altitudeFt: 1250,
  ambientTempC: 46,
  minAmbientTempC: -20,
  maxAmbientTempC: 46,
  batteryRuntimeHours: 1.5,
};

async function seedProject(page, firstPage = 'battery.html') {
  await page.goto(pageUrl(firstPage));
  await page.evaluate(({ equipment, loads, cables, trays, projectMeta }) => {
    localStorage.clear();
    localStorage.setItem('ctr_current_scenario_v1', 'base');
    localStorage.setItem('ctr_scenarios_v1', JSON.stringify(['base']));
    localStorage.setItem('base:equipment', JSON.stringify(equipment));
    localStorage.setItem('base:loadList', JSON.stringify(loads));
    localStorage.setItem('base:cableSchedule', JSON.stringify(cables));
    localStorage.setItem('base:traySchedule', JSON.stringify(trays));
    localStorage.setItem('base:projectMeta', JSON.stringify(projectMeta));
    localStorage.setItem('base:designBasis', JSON.stringify({ sizingDefaults: { defaultPowerFactor: 0.92, insulationType: 'THWN-2', installationType: 'conduit' } }));
    localStorage.setItem('base:studyResults', JSON.stringify({ shortCircuit: { availableFaultKa: 22.4, xrRatio: 12 } }));
    // Keep the legacy alias in sync for the standalone page bundle.  The
    // lifecycle sidecar below is then created from the same result object the
    // page will read after startup.
    localStorage.setItem('studyResults', JSON.stringify({ shortCircuit: { availableFaultKa: 22.4, xrRatio: 12 } }));
  }, { equipment, loads, cables, trays, projectMeta });
  await page.reload();
  // Seed the fixture through the lifecycle API so downstream studies can
  // consume the short-circuit value as a qualified current result.  A raw
  // studyResults payload intentionally remains unqualified and is withheld.
  await page.evaluate(async () => {
    const store = await import('./dataStore.mjs');
    const result = store.getStudies().shortCircuit;
    const context = store.captureStudyRunContext('shortCircuit', {
      inputs: { fixture: 'project-integration' },
      options: { method: 'fixture' },
      dependencies: [],
    });
    store.saveStudyResult('shortCircuit', result, context);
  });
  await page.reload();
}

test.describe('shared project data integration', () => {
  test('Motor Start merges project schedules and publishes downstream starting demand', async ({ page }) => {
    await seedProject(page, 'motorStart.html');
    await expect(page.getByRole('region', { name: 'Project data sources' })).toContainText('One-Line (0 motors)');
    await expect(page.getByRole('region', { name: 'Project data sources' })).toContainText('Equipment List');
    await expect(page.getByRole('region', { name: 'Project data sources' })).toContainText('Load List (1 motor)');
    await expect(page.locator('#motor-inputs tbody tr')).toHaveCount(1);
    await expect(page.locator('#motor-inputs tbody tr')).toContainText('PMP-101');
    await expect(page.locator('#motor-inputs tbody tr')).toContainText('Equipment List');
    await expect(page.locator('#motor-inputs tbody tr')).toContainText('Load List');
    // 18.6 kW delivered / 0.746 = 24.9 hp
    await expect(page.locator('.motor-hp')).toHaveValue('24.9');
    await expect(page.locator('.motor-volts')).toHaveValue('480');

    await page.locator('.motor-r').fill('0.01');
    await page.locator('.motor-x').fill('0.03');
    await page.locator('.motor-inertia').fill('1');
    await page.locator('#run-motors-btn').click();

    const summary = await page.evaluate(() => window.dataStore.getStudies().motorStart);
    expect(summary.startingKva).toBeGreaterThan(0);
    expect(summary.startingKw).toBeGreaterThan(0);
    expect(summary.controllingMotor.label).toContain('PMP-101');
    expect(summary.projectLink.overrides).toContain('pmp-101.motor-r');

    await page.goto(pageUrl('battery.html'));
    // The start of the pump plus the 3.2 kW of lighting that runs beside it.
    await expect(page.locator('#peak-load-kw')).toHaveValue(String(Number((summary.startingKw + 3.2).toFixed(3))));
    await expect(page.getByRole('region', { name: 'Project data sources' })).toContainText('Motor Starting');

    await page.goto(pageUrl('generatorsizing.html'));
    await expect(page.locator('#motor-hp')).toHaveValue('24.9');
    await expect(page.getByRole('region', { name: 'Project data sources' })).toContainText('Motor Starting');
  });

  test('Battery and Generator Sizing reuse project inputs without duplicate entry', async ({ page }) => {
    await seedProject(page);
    await expect(page.getByRole('region', { name: 'Project data sources' })).toContainText('Load List (2 loads)');
    await expect(page.locator('#system-label')).toHaveValue('North Utility Yard');
    // The pump draws 18.6 kW / 0.92 = 20.217 kW, and the lighting 3.2 kW.
    await expect(page.locator('#avg-load-kw')).toHaveValue('23.417');
    await expect(page.locator('#runtime-hours')).toHaveValue('1.5');
    // A battery room is not as cold as the site's coldest night, so the page keeps its own temperature.
    await expect(page.locator('#ambient-temp-c')).toHaveValue('25');
    await expect(page.locator('#ups-pf')).toHaveValue('0.92');

    await page.goto(pageUrl('generatorsizing.html'));
    await expect(page.getByRole('region', { name: 'Project data sources' })).toContainText('Load List (2 loads)');
    await expect(page.locator('#project-label')).toHaveValue('North Utility Yard');
    await expect(page.locator('#load-table-body tr')).toHaveCount(2);
    await expect(page.locator('#altitude-ft')).toHaveValue('1250');
    await expect(page.locator('#ambient-c')).toHaveValue('46');
    await expect(page.locator('#motor-hp')).toHaveValue('24.9');
  });

  test('manual overrides persist and linked study results become stale after upstream changes', async ({ page }) => {
    await seedProject(page);
    await page.locator('#avg-load-kw').fill('30');
    await page.locator('#peak-load-kw').fill('35');
    await page.locator('#battery-form button[type="submit"]').click();

    const link = await page.evaluate(() => window.dataStore.getStudies().batterySizing.projectLink);
    expect(link.overrides).toEqual(['averageLoadKw', 'peakLoadKw']);
    await page.reload();
    await expect(page.locator('#avg-load-kw')).toHaveValue('30');

    await page.getByRole('button', { name: 'Refresh from project' }).click();
    await page.locator('#battery-form button[type="submit"]').click();
    await page.evaluate(() => {
      const current = window.dataStore.getLoads();
      current[0].kw = 28.6;
      window.dataStore.setLoads(current);
    });
    await page.reload();
    // 28.6 kW / 0.92 = 31.087 kW, and the lighting 3.2 kW.
    await expect(page.locator('.study-global-freshness')).toContainText('Average load went from 23.417 kW to 34.287 kW.');
  });

  test('Report Builder edits and reuses canonical project metadata', async ({ page }) => {
    await seedProject(page, 'projectreport.html');
    await expect(page.locator('#rpt-project-name')).toHaveValue('Project Alpha');
    await expect(page.locator('#rpt-project-number')).toHaveValue('P-2401');
    await expect(page.locator('#rpt-client')).toHaveValue('Example Owner');
    await expect(page.locator('#rpt-site')).toHaveValue('North Utility Yard');
    await expect(page.locator('#rpt-altitude-ft')).toHaveValue('1250');

    await page.locator('#rpt-client').fill('Updated Owner');
    await page.locator('#rpt-client').blur();
    await expect.poll(() => page.evaluate(() => window.dataStore.getProjectMeta().client)).toBe('Updated Owner');
  });

  test('common study and deliverable fields use shared site conditions', async ({ page }) => {
    await seedProject(page, 'heattracesizing.html');
    // The Heat Trace page defaults to imperial units, so the linked -20 °C minimum ambient shows as -4 °F
    await expect(page.locator('#ambient-temp-c')).toHaveValue('-4');
    await expect(page.locator('#ambient-temp-c ~ .value-source, .unit-field:has(#ambient-temp-c) + .value-source').first()).toContainText('From site data');

    await page.goto(pageUrl('busdust.html'));
    await expect(page.locator('#ambient-c')).toHaveValue('46');
    await expect(page.locator('#ambient-c ~ .value-source, .unit-field:has(#ambient-c) + .value-source').first()).toContainText('From site data');

    await page.goto(pageUrl('submittal.html'));
    await expect(page.locator('#sub-project-name')).toHaveValue('Project Alpha');
    await expect(page.locator('#sub-project-name ~ .value-source').first()).toContainText('Project metadata');
  });

  test('specialized studies bind to selected loads, circuits, and upstream results', async ({ page }) => {
    await seedProject(page, 'busdust.html');
    await expect(page.getByRole('combobox', { name: 'Which load or cable is this busway for?' })).toContainText('Cooling water pump motor');
    await expect(page.locator('#system-voltage')).toHaveValue('480');
    await expect(page.locator('#length-ft')).toHaveValue('95');
    await expect(page.locator('#ambient-c')).toHaveValue('46');
    await expect(page.locator('#fault-ka')).toHaveValue('22.4');
    await expect(page.locator('#fault-ka-project-note')).toContainText('From the saved Short Circuit study');

    await page.goto(pageUrl('voltageflicker.html'));
    await expect(page.locator('#nominal-kv')).toHaveValue('0.48');
    await expect(page.locator('#xr-ratio')).toHaveValue('12');
    await expect(page.locator('#system-kva')).not.toHaveValue('50000');
    await expect(page.locator('#load-steps-list .dynamic-row')).toHaveCount(1);
    await expect(page.locator('#load-steps-list .load-label')).toHaveValue('Cooling water pump motor');

    await page.goto(pageUrl('iec60287.html'));
    await expect(page.getByRole('combobox', { name: 'Which cable is this for?' })).toContainText('CBL-MCC-PMP-101');
    // #4 AWG is 21.2 mm2: the link uses the actual area instead of rounding up to 25 mm2
    await expect(page.locator('#size-mm2')).toHaveValue('21.2');
    await expect(page.locator('#n-cables-project-note')).toContainText('assigned to');
    await expect(page.locator('#material')).toHaveValue('Cu');
    await expect(page.locator('#insulation')).toHaveValue('PVC');
    await expect(page.locator('#install-method')).toHaveValue('tray');
    await expect(page.locator('#ambient-temp-c')).toHaveValue('46');
    await expect(page.locator('#u0-kv')).toHaveValue('0.277');

    await page.evaluate(() => {
      const studies = window.dataStore.getStudies();
      const result = {
        selectedBankKwh: 250,
        chemistry: 'lead-acid-agm',
        rackLayoutInputs: { cellsPerModule: 12, modulesPerRack: 40 },
      };
      const context = window.dataStore.captureStudyRunContext('batterySizing', {
        inputs: { fixture: 'project-integration-battery' },
        options: { method: 'fixture' },
        dependencies: [],
      });
      window.dataStore.saveStudyResult('batterySizing', result, context);
    });
    await page.goto(pageUrl('bessHazard.html'));
    await expect(page.locator('#rated-kwh')).toHaveValue('250');
    await expect(page.locator('#chemistry')).toHaveValue('lead-acid');
    await expect(page.locator('#cells-per-module')).toHaveValue('12');
    await expect(page.locator('#modules-per-rack')).toHaveValue('40');
    // 46 °C, shown in the browser's US units.
    await expect(page.locator('#ambient-c')).toHaveValue('114.8');

    await page.goto(pageUrl('insulationcoordination.html'));
    const place = page.getByLabel('Bus or equipment to protect');
    await expect(place).toContainText('MCC-101');
    await place.selectOption({ label: await place.locator('option', { hasText: 'MCC-101' }).first().textContent() });
    await expect(page.locator('#nominal-kv')).toHaveValue('0.48');
    await expect(page.locator('#um-select')).toHaveValue('3.6');
    await expect(page.locator('#altitude-m')).toHaveValue('381');
  });
});
