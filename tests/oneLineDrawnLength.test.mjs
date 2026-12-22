// Review 3, item 80: a one-line is a schematic, so the length of a line on the
// screen is not the length of the cable. Earlier versions wrote those pixels
// into the Cable Schedule as feet.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as store from '../dataStore.mjs';
import { drawnCableLengthFt, drawnLengthFt, isDiagramToScale, normalizeDiagramScale } from '../src/one-line/diagramScale.mjs';
import { clearPixelCableLengths, pixelLengthMessage, reviewStoredCableLengths } from '../src/one-line/pixelCableLengths.mjs';
import { buildCableSpecFromComponent } from '../src/one-line/scheduleDataModel.mjs';
import { hasImpedance } from '../utils/cableImpedance.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
const noScale = { unitPerPx: 1, unit: 'in' };

describe('Drawing scale', () => {
  it('counts only a real length unit as a scale', () => {
    assert.deepEqual(normalizeDiagramScale(null), noScale);
    assert.equal(isDiagramToScale(normalizeDiagramScale({ unitPerPx: 2 })), false, 'the unit the app fills in');
    assert.equal(isDiagramToScale({ unitPerPx: 0.5, unit: 'ft' }), true);
    assert.equal(isDiagramToScale({ unitPerPx: 0.5, unit: 'M ' }), true);
    assert.equal(isDiagramToScale({ unitPerPx: 0, unit: 'ft' }), false);
  });

  it('gives feet, whatever the scale unit', () => {
    assert.equal(drawnLengthFt(180, noScale), null);
    near(drawnLengthFt(180, { unitPerPx: 0.5, unit: 'ft' }), 90);
    near(drawnLengthFt(100, { unitPerPx: 0.3048, unit: 'm' }), 100); // 30.48 m = 100 ft
    // 100 px x 2 ft/px x 1.10 slack = 220 ft
    near(drawnCableLengthFt({ slack_pct: 10 }, { length: 100 }, { unitPerPx: 2, unit: 'ft' }), 220);
    assert.equal(drawnCableLengthFt({ length: '250', manual_length: true }, { length: 100 }, { unitPerPx: 2, unit: 'ft' }), 250);
    assert.equal(drawnCableLengthFt({ length: 75 }, { length: 100 }, noScale), 75, 'a length the cable came with');
  });
});

describe('A drawn cable without a scale or a typed length', () => {
  const comps = () => [
    { id: 's', type: 'bus', voltage: 480, connections: [{ target: 'c' }] },
    { id: 'c', type: 'cable', label: 'C-1', cable: { conductor_size: '#12 AWG', conductors: 3, voltage_drop_pct: '9.9' }, connections: [{ target: 'm', length: 180, phases: 'A,B,C' }] },
    { id: 'm', type: 'load', current: 100, voltage: 480, connections: [] }
  ];
  const helpers = { findSourceComponent: () => comps()[0], hasImpedance, getComponentTag: comp => comp?.id || '', parseCablePhases: value => (typeof value === 'string' ? value.split(',') : []) };

  it('has no length and no voltage drop, and is still checked for ampacity', () => {
    const all = comps();
    const spec = buildCableSpecFromComponent(all[1], all, { ...helpers, diagramScale: noScale });
    assert.equal(spec.length, undefined);
    assert.equal(all[1].cable.length, undefined);
    assert.equal(spec.voltage_drop_pct, '');
    // 100 A x 1.25 = 125 A: #1 AWG copper at 75 C (130 A)
    assert.equal(spec.sizing_warning, 'Requires #1 AWG');
  });
});

describe('Pixel lengths in a saved project', () => {
  const symbol = (cable, pixels = 180) => ({ id: 'c', type: 'cable', label: 'C-1', cable: { tag: 'C-1', ...cable }, connections: [{ target: 'm', length: pixels }] });
  const project = (components, cables) => ({ sheets: [{ name: 'S', components, connections: [] }], cables, scale: noScale });

  it('blanks the length on the drawing and in the schedule, and the impedance worked out from it', () => {
    // 180 ft = 0.054864 km; 0.164 ohm/km gives 0.008997696 ohm
    const impedance = { r: 0.164 * 0.054864 };
    const input = project([symbol({ length: '180.00', resistance_per_km: 0.164, impedance })], [{ tag: 'C-1', length: '180.00', resistance_per_km: 0.164, impedance, voltage_drop_pct: '1.2' }]);
    input.sheets[0].connections.push({ from: 'c', to: 'm', length: 180, cable: { tag: 'C-1', length: '180.00' } });
    const before = JSON.stringify(input);
    const { sheets, cables, cleared, check } = clearPixelCableLengths(input);
    assert.deepEqual([cleared, check], [[{ tag: 'C-1', length: '180.00' }], []]);
    assert.equal('length' in sheets[0].components[0].cable, false);
    assert.equal('length' in sheets[0].connections[0].cable, false);
    assert.equal(sheets[0].components[0].cable.impedance, undefined);
    assert.deepEqual([cables[0].length, cables[0].impedance, cables[0].voltage_drop_pct], ['', undefined, '']);
    assert.equal(JSON.stringify(input), before, 'the project passed in is not changed');
  });

  it('finds it after the Cable Schedule saved it as a number, after the line moved, and one save behind', () => {
    const lengthOf = result => [result.sheets[0].components[0].cable.length, result.cables[0].length];
    assert.deepEqual(lengthOf(clearPixelCableLengths(project([symbol({ length: '180.00' })], [{ tag: 'C-1', length: 180 }]))), [undefined, '']);
    // Redrawn since, or synced from a real 180 ft in the schedule: kept, and listed to check.
    const redrawn = clearPixelCableLengths(project([symbol({ length: '180.00' }, 240)], [{ tag: 'C-1', length: '180.00' }]));
    assert.deepEqual([lengthOf(redrawn), redrawn.check], [['180.00', '180.00'], [{ tag: 'C-1', length: '180.00' }]]);
    // The schedule already shows the 240 px line; read back, the drawing takes that as a typed length.
    assert.deepEqual(lengthOf(clearPixelCableLengths(project([symbol({ length: '240.00', manual_length: true }, 240)], [{ tag: 'C-1', length: '240.00' }]))), [undefined, '']);
  });

  it('never blanks a typed length, and lists one that equals the line', () => {
    const typed = clearPixelCableLengths(project([symbol({ length: 180, manual_length: true })], [{ tag: 'C-1', length: '180.00' }]));
    assert.deepEqual([typed.cleared, typed.check], [[], [{ tag: 'C-1', length: '180' }]]);
    assert.equal(typed.cables[0].length, '180.00');
    const other = clearPixelCableLengths(project([symbol({ length: 450, manual_length: true })], [{ tag: 'C-1', length: 450 }]));
    assert.deepEqual([other.cleared, other.check, other.cables[0].length], [[], [], 450]);
    // Typed in the schedule while the drawing still showed its pixels.
    const schedule = clearPixelCableLengths(project([symbol({ length: '180.00' })], [{ tag: 'C-1', length: 450 }]));
    assert.equal(schedule.cables[0].length, 450);
  });

  it('leaves a drawing to scale alone', () => {
    const input = { ...project([symbol({ length: '180.00' })], [{ tag: 'C-1', length: '180.00' }]), scale: { unitPerPx: 1, unit: 'ft' } };
    assert.deepEqual(clearPixelCableLengths(input).cleared, []);
  });

  it('asks about the stored project and changes nothing until told to', async () => {
    const saved = () => [store.getCables()[0].length, store.getOneLine().sheets[0].components[0].cable.length];
    const reset = () => {
      store.setItem('oneLineCableLengthsReviewed', []);
      store.setCables([{ tag: 'C-1', length: '180.00' }]);
      store.setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components: [symbol({ length: '180.00' })], connections: [] }] });
    };
    let asked = 0;
    let shown = 0;
    const answering = answer => ({
      ...store, scenario: store.getCurrentScenario(), scale: noScale, onCleared: () => { shown += 1; },
      tell: () => assert.fail('nothing else to say'), atNextSave: () => assert.fail('settled by the answer'),
      ask: async question => {
        asked += 1;
        assert.match(question, /C-1 \(180\.00 ft\)/);
        assert.deepEqual(saved(), ['180.00', '180.00'], 'nothing changed before the answer');
        return answer;
      }
    });

    reset();
    assert.equal(await reviewStoredCableLengths(answering(null)), 'later');
    assert.deepEqual(saved(), ['180.00', '180.00']);
    assert.equal(await reviewStoredCableLengths(answering('keep')), 'kept');
    assert.deepEqual(saved(), ['180.00', '180.00']);
    assert.equal(await reviewStoredCableLengths(answering('blank')), 'none', 'not asked again after an answer');
    assert.deepEqual([asked, shown], [2, 0]);

    reset();
    assert.equal(await reviewStoredCableLengths(answering('blank')), 'cleared');
    assert.deepEqual([saved(), shown], [['', undefined], 1]);
  });

  it('writes nothing when there is nothing to ask, until the diagram is saved', async () => {
    store.setItem('oneLineCableLengthsReviewed', []);
    store.setCables([{ tag: 'C-1', length: 450 }]);
    store.setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components: [symbol({ length: 450 })], connections: [] }] });
    let settle = null;
    const deps = {
      ...store, scenario: store.getCurrentScenario(), scale: noScale, onCleared: () => {},
      tell: () => assert.fail('nothing to say'), ask: () => assert.fail('nothing to ask'), atNextSave: run => { settle = run; }
    };
    assert.equal(await reviewStoredCableLengths(deps), 'none');
    assert.deepEqual(store.getItem('oneLineCableLengthsReviewed', []), [], 'opening the page changes no project');
    settle();
    assert.deepEqual(store.getItem('oneLineCableLengthsReviewed', []), [store.getCurrentScenario()]);
  });

  it('shortens a long list', () => {
    const cleared = Array.from({ length: 14 }, (_, index) => ({ tag: `C-${index}`, length: '1.00' }));
    assert.match(pixelLengthMessage({ cleared, check: [] }), /C-11 \(1\.00 ft\) and 2 more\./);
    assert.equal(pixelLengthMessage({ cleared: [], check: [] }), '');
  });
});
