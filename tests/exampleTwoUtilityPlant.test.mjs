import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { buildExampleProject, theveninMva, ASSUMED_SOURCE_XR } = await import('../scripts/exampleTwoUtilityPlant.mjs');

const example = await buildExampleProject();
const { project, canonical, shortCircuit, arcFlash } = example;
const sheet = project.oneLine.sheets[0];

describe('Example plant: 50 loads, two utility services', () => {
  it('has 50 loads, two services, one normally-open tie and eight panels', () => {
    assert.equal(canonical.loads.length, 50);
    assert.equal(canonical.panels.length, 8);
    const sources = sheet.components.filter(component => component.type === 'utility_source');
    assert.deepEqual(sources.map(source => source.id).sort(), ['SWGR-A', 'SWGR-B']);
    const tie = sheet.components.find(component => component.id === example.tieIds[0]);
    assert.equal(tie.props.normally_open, true);
  });

  it('gives every load exactly one feeder and every panel one feeder from its service', () => {
    for (const load of canonical.loads) {
      assert.equal(canonical.cables.filter(cable => cable.loadId === load.id).length, 1, load.id);
    }
    for (const panel of canonical.panels) {
      const feeders = canonical.cables.filter(cable => cable.to === panel.id);
      assert.equal(feeders.length, 1, panel.id);
      assert.equal(feeders[0].from, panel.fedFrom);
    }
    assert.equal(canonical.cables.length, 58);
  });

  it('keeps the one-line, the cable schedule and the equipment list consistent', () => {
    const ids = new Set(sheet.components.map(component => component.id));
    assert.equal(ids.size, sheet.components.length, 'component ids are unique');
    assert.equal(sheet.connections.length, canonical.cables.length * 3 + canonical.panels.length + 2 + 2 * example.proposals.length, 'breaker, cable and load links per feeder, a main per panel, the two tie connections, and a main and a bus link per service');
    for (const connection of sheet.connections) {
      assert.ok(ids.has(connection.from), `dangling source ${connection.from}`);
      assert.ok(ids.has(connection.to), `dangling target ${connection.to}`);
    }
    const loadIds = new Set(canonical.loads.map(load => load.id));
    for (const id of loadIds) assert.ok(ids.has(id), `load ${id} is on the one-line`);
    for (const collection of ['equipment', 'panels', 'loads', 'cables', 'trays', 'conduits']) {
      const keys = canonical[collection].map(record => record.id);
      assert.equal(new Set(keys).size, keys.length, `${collection} ids are unique across both areas`);
    }
  });

  it('draws each feeder as protective device, cable and load, and each panel as a bus with a main', () => {
    const components = new Map(project.oneLine.sheets[0].components.map(component => [component.id, component]));
    for (const cable of canonical.cables) {
      const breaker = components.get(`CB-${cable.tag}`);
      const segment = components.get(`CBL-${cable.tag}`);
      assert.ok(breaker && segment, `${cable.tag} has a breaker and a cable segment`);
      assert.equal(breaker.type, 'breaker');
      assert.equal(segment.type, 'cable');
      assert.equal(segment.tag, cable.tag);
      const start = /^SWGR-/.test(cable.from) ? `SWBD-${cable.from.split('-')[1]}` : cable.from;
      assert.ok(components.get(start).connections.some(connection => connection.target === breaker.id), `${cable.tag} starts at a breaker`);
      assert.ok(breaker.connections.some(connection => connection.target === segment.id));
    }
    for (const panel of canonical.panels) {
      assert.equal(components.get(panel.id).type, 'bus', `${panel.id} is a bus`);
      const main = components.get(`MCB-${panel.id}`);
      assert.equal(main.type, 'breaker');
      assert.ok(main.connections.some(connection => connection.target === panel.id), `${panel.id} is fed through its main`);
      assert.equal(components.get(panel.id).connections.length, panel.loadIds.length, `${panel.id} has one branch breaker per load`);
    }
  });

  it('feeds each service through a main breaker onto a switchgear bus, and ties the two buses', () => {
    const components = new Map(project.oneLine.sheets[0].components.map(component => [component.id, component]));
    for (const key of ['A', 'B']) {
      const source = components.get(`SWGR-${key}`);
      const main = components.get(`MAIN-${key}`);
      const bus = components.get(`SWBD-${key}`);
      assert.equal(source.type, 'utility_source');
      assert.equal(main.type, 'breaker');
      assert.equal(bus.type, 'bus');
      assert.deepEqual(source.connections.map(connection => connection.target), [main.id], 'the utility feeds only its main');
      assert.deepEqual(main.connections.map(connection => connection.target), [bus.id], 'the main feeds the service bus');
      const feeders = bus.connections.filter(connection => /^CB-F-/.test(connection.target));
      assert.equal(feeders.length, canonical.panels.filter(panel => panel.id.startsWith(`DP-${key}`)).length, 'one feeder breaker per panel hangs from the bus');
    }
    const tie = components.get('TIE-AB');
    assert.ok(components.get('SWBD-A').connections.some(connection => connection.target === tie.id));
    assert.deepEqual(tie.connections.map(connection => connection.target), ['SWBD-B']);
  });

  it('never routes a cable across the two areas', () => {
    const trayArea = id => String(id).split('-')[0];
    for (const cable of canonical.cables) {
      const areas = new Set((cable.raceway_ids || []).filter(id => /^[AB]-E/.test(id)).map(trayArea));
      assert.ok(areas.size <= 1, `${cable.tag} uses trays of both areas`);
    }
  });

  it('derives each service\'s Thevenin source from its fault current and reproduces it', () => {
    assert.equal(ASSUMED_SOURCE_XR, 10);
    for (const [id, faultKa] of [['SWGR-A', 25], ['SWGR-B', 22]]) {
      const source = sheet.components.find(component => component.id === id);
      assert.equal(source.thevenin_mva, theveninMva(480, faultKa));
      // The solver applies its 1.05 voltage factor to the supplied bound.
      assert.ok(Math.abs(shortCircuit[id].threePhaseKA - 1.05 * faultKa) < 0.02, `${id}: ${shortCircuit[id].threePhaseKA}`);
      assert.equal(shortCircuit[id].validity, 'evaluated');
    }
  });

  it('computes fault current at every bus that falls with distance from the service', () => {
    const buses = ['SWGR-A', ...canonical.panels.filter(panel => panel.id.startsWith('DP-A')).map(panel => panel.id)];
    for (const id of buses.slice(1)) assert.ok(shortCircuit[id].threePhaseKA < shortCircuit['SWGR-A'].threePhaseKA, id);
    assert.ok(shortCircuit['SWBD-A'].threePhaseKA <= shortCircuit['SWGR-A'].threePhaseKA, 'the service bus sees no more than the utility');
    for (const id of buses.slice(1)) assert.ok(shortCircuit[id].threePhaseKA < shortCircuit['SWBD-A'].threePhaseKA, `${id} is below the service bus`);
    for (const load of canonical.loads) {
      assert.ok(shortCircuit[load.id].threePhaseKA < shortCircuit[load.panelRef].threePhaseKA, load.id);
    }
  });

  it('reproduces a feeder voltage drop from its impedance, length and current', () => {
    const feeder = canonical.cables.find(cable => cable.id === 'F-DP-A01');
    const power = canonical.panels.find(panel => panel.id === 'DP-A01');
    const lengthKft = feeder.lengthFt / 1000;
    const powerFactor = power.loadIds
      .map(id => canonical.loads.find(load => load.id === id))
      .reduce((total, load) => total + load.kw, 0)
      / power.loadIds.map(id => canonical.loads.find(load => load.id === id)).reduce((total, load) => total + load.kva, 0);
    const sine = Math.sqrt(1 - powerFactor ** 2);
    const drop = Math.sqrt(3) * feeder.currentA * lengthKft * (feeder.r_ohm_per_kft * powerFactor + feeder.x_ohm_per_kft * sine);
    assert.ok(Math.abs(100 * drop / 480 - feeder.voltageDropPct) < 0.03, `${100 * drop / 480} vs ${feeder.voltageDropPct}`);
  });

  it('labels arc-flash results as assumption-based rather than device-based', () => {
    for (const id of ['SWGR-A', 'DP-A01', 'DP-B04']) {
      assert.equal(arcFlash[id].calculationInputs.clearingTimeSource, 'default-assumption', id);
      assert.equal(arcFlash[id].calculationStatus, 'incomplete', id);
    }
  });

  it('keeps the stored project small enough for browser storage', () => {
    assert.ok(JSON.stringify(project).length < 1_000_000);
    for (const cable of project.cables) assert.equal('protectiveDeviceCandidates' in cable, false);
  });
});
