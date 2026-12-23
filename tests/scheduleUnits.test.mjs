/**
 * The Cable and Raceway Schedules, edited once in US units and once in metric. The project must hold
 * the same feet and inches both times, and the metric table must show metres and millimetres.
 * By hand: 120 ft = 36.576 m; 1.5 in = 38.1 mm; 80 ft = 24.384 m; 10 ft = 3.048 m; 0.5 ohm/kft = 1.6404 ohm/km;
 * 24 in = 610 mm.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PAGES = {
  cableschedule: {
    table: 'cableScheduleTable',
    type: { length: ['120', '36.576'], cable_od: ['1.5', '38.1'], end_x: ['80', '24.384'], impedance: ['0.5', '1.64041994751'] },
    read: store => store.getCables(),
    stored: { length: 120, cable_od: 1.5, end_x: 80, impedance: 0.5, start_x: 10 },
    headings: ['Length (m)', 'Cable O.D. (mm)', 'End X (m)', 'Resistance Override (Ω/km)']
  },
  racewayschedule: {
    table: 'trayTable',
    type: { end_x: ['80', '24.384'], start_z: ['10', '3.048'] },
    read: store => store.getTrays(),
    stored: { end_x: 80, start_z: 10, inside_width: 24, start_x: 10 },
    headings: ['End X (m)', 'Start Z (m)', 'Inside Width (mm)']
  },
  equipmentlist: {
    table: 'equipment-table',
    // 5 ft = 1.524 m; 40 ft = 12.192 m
    type: { width: ['5', '1.524'], x: ['40', '12.192'] },
    read: store => store.getEquipment(),
    stored: { width: 5, x: 40, height: 7.5 },
    shown: { metric: { x: '12.192', height: '2.286' }, us: { x: '40' } },
    headings: ['Width (m)', 'Height (m)', 'Plan X (m)']
  }
};

const [, self, name, system] = process.argv;
if (name) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const { pageEntry } = await import('./helpers/oneOffPageList.mjs');
  const { MiniElement, MiniEvent } = await import('./helpers/miniDom.mjs');
  const { shownValueOf } = await import('../src/units/unitLayer.mjs');
  const spec = PAGES[name];
  const ends = { start_x: '10', start_y: '0', start_z: '0', end_x: '50', end_y: '0', end_z: '0' };
  let store;
  const page = await openBlankPage({
    ...pageEntry(name),
    project: 'Plant',
    before: async module => {
      store = module;
      const { default: units } = await import('../units.js');
      units.setUnitSystem(system);
      store.setEquipment([{ id: 'e-1', tag: 'E-1', voltage: '480', width: '3', depth: '2', height: '7.5', x: '10', y: '0', z: '0' }]);
      store.setTrays([{ tray_id: 'T-1', inside_width: '24', tray_depth: '4', ...ends }]);
      store.setCables([{ id: 'c-1', tag: 'C-1', from_tag: 'A', to_tag: 'B', length: '100', conductor_size: '#4 AWG', ...ends }]);
    }
  });
  await page.wait(300);
  const row = page.byId(spec.table).querySelector('tbody tr');
  const field = key => row.querySelector(`[name="${key}"]`);
  const native = Object.getOwnPropertyDescriptor(MiniElement.prototype, 'value');
  for (const [key, values] of Object.entries(spec.type)) {
    field(key).focus();
    native.set.call(field(key), values[system === 'metric' ? 1 : 0]);
    ['input', 'change', 'blur', 'focusout'].forEach(type => field(key).dispatchEvent(new MiniEvent(type, { bubbles: true })));
    await page.wait(50);
  }
  await page.wait(900);
  const [saved] = spec.read(store);
  process.stdout.write(`\n${JSON.stringify({
    stored: Object.fromEntries(Object.keys(spec.stored).map(key => [key, Number(Number(saved[key]).toPrecision(9))])),
    shown: Object.fromEntries(Object.keys(spec.stored).map(key => [key, shownValueOf(field(key))])),
    headings: page.byId(spec.table).querySelectorAll('thead th').map(th => th.textContent.trim()),
    problems: page.problems
  })}\n`);
  process.exit(0);
}

assert.ok(self);
for (const [page, spec] of Object.entries(PAGES)) {
  const [us, metric] = ['imperial', 'metric'].map(units => JSON.parse(
    execFileSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), page, units], { encoding: 'utf8', maxBuffer: 64e6 }).trim().split('\n').at(-1)
  ));
  assert.deepEqual([us.problems, metric.problems], [[], []], page);
  assert.deepEqual(us.stored, spec.stored, `${page} in US units`);
  assert.deepEqual(metric.stored, spec.stored, `${page} in metric`);
  spec.headings.forEach(heading => assert.ok(metric.headings.includes(heading), `${page} shows ${heading}`));
  const shown = spec.shown || { metric: { end_x: '24.384', start_x: '3.048' }, us: { end_x: '80' } };
  Object.entries(shown.metric).forEach(([key, value]) => assert.equal(metric.shown[key], value));
  Object.entries(shown.us).forEach(([key, value]) => assert.equal(us.shown[key], value));
  console.log(`✓ ${page} saves the same values from metric as from US units`);
}
