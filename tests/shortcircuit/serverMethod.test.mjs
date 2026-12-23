/** POST /api/v1/projects/:project/studies/short-circuit uses the method chosen on the One-Line. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runProjectStudy } from '../../src/server/projectStudies.mjs';

const bus = (id, voltage, connections = []) => ({ id, type: 'bus', subtype: 'Bus', voltage, connections });
const project = method => ({
  oneLine: { activeSheet: 0, sheets: [{ name: 'S1', components: [
    { id: 'U', type: 'utility_source', voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MV' }] },
    bus('MV', 13800, [{ target: 'T', targetPort: 0 }]),
    { id: 'T', type: 'transformer', subtype: 'two_winding', kva: 1500, percent_z: 5.75, xr_ratio: 6, volts_primary: 13800, volts_secondary: 480,
      primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', connections: [{ target: 'LV', sourcePort: 1 }] },
    bus('LV', 480)
  ] }] },
  settings: method ? { studySettings: { shortCircuit: { method } } } : {}
});
const run = async method => (await runProjectStudy('short-circuit', project(method), 'p')).shortCircuit;

describe('Short circuit on the server', () => {
  it('gives the declared fault level at the utility on an IEC project', async () => {
    // 500 MVA at 13.8 kV is 500 / (sqrt(3) x 13.8) = 20.92 kA. It read 23.01: the voltage factor c without the grid's own.
    const result = await run('IEC');
    assert.equal(result.MV.threePhaseKA, 20.92);
    assert.equal(result.MV.method, 'IEC');
    assert.equal(result.LV.method, 'IEC'); // was ANSI: the method was picked bus by bus
  });

  it('uses ANSI on an ANSI project and IEC where none was chosen, like the One-Line', async () => {
    const ansi = await run('ANSI');
    assert.equal(ansi.MV.threePhaseKA, 21.96); // 1.05 x 20.92
    assert.equal(ansi.LV.threePhaseKA, 31.32);
    assert.deepEqual(await run(undefined), await run('IEC'));
  });
});
