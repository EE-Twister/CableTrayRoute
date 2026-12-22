import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildConduitCableMap, cableOutsideDiameterIn, evaluateConduitFill } from '../analysis/conduitFill.mjs';
import { buildProjectConduitFillContext, listProjectConduits } from '../src/conduitFillProjectAdapter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'samples', 'ductbank-network.json'), 'utf8'));

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log('  OK', name); }
  catch (error) { console.error('  FAIL', name, error.message || error); process.exitCode = 1; }
}

describe('conduit fill project adapter', () => {
  it('deduplicates flattened and nested project conduits', () => {
    const nested = sample.raceways.ductbanks.flatMap(ductbank => ductbank.conduits);
    const conduits = listProjectConduits({ conduits: nested, ductbanks: sample.raceways.ductbanks });
    assert.equal(conduits.length, 6);
  });

  it('keeps every listed conduit type and reads decimal trade sizes', () => {
    const open = (type, size) => buildProjectConduitFillContext({ conduits: [{ conduit_id: 'C1', type, trade_size: size }] });
    assert.deepEqual([open('PVC Type EB', '1.25').type, open('LFMC', '1.25').tradeSize], ['PVC Type EB', '1-1/4']);
    assert.equal(open('steel', '2').type, 'RMC');
  });

  it('counts a cable once however many of its fields name the conduit', () => {
    // One 0.75 in cable in a 2 in EMT (3.356 in²): area 0.442 in², fill 13.2% against 53%.
    // Counted twice it was 26.3% against the 31% of two cables, counted three times 39.5% against 40%.
    const conduits = [{ conduit_id: 'C1', type: 'EMT', trade_size: '2', ductbankTag: 'DB-1' }];
    const cable = { tag: 'A', diameter: 0.75, cable_od: '', conduit_id: 'C1', conduit: 'C1', raceway_id: 'c1', route_preference: 'C1', raceway_ids: ['C1', 'DB-1-C1'] };
    const context = buildProjectConduitFillContext({ conduits, cables: [cable] });
    assert.deepEqual([context.cables.length, context.availableConduits[0].cableCount], [1, 1]);
    const result = evaluateConduitFill(conduits[0], context.cables);
    assert.equal(result.cableCount, 1);
    assert.equal(cableOutsideDiameterIn(cable), 0.75, 'a blank Cable O.D. does not hide the stored diameter');
    // Two cables with the same tag are still two cables.
    assert.equal(buildProjectConduitFillContext({ conduits, cables: [cable, { ...cable }] }).cables.length, 2);
  });

  it('finds the cables the Cable Schedule assigned to a conduit in a ductbank', () => {
    const context = buildProjectConduitFillContext({
      ductbanks: [{ id: 17.5, tag: 'DB-1', conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: '2' }] }],
      cables: [{ tag: 'A', raceway_ids: ['DB-1-C1'] }, { tag: 'B', raceway_ids: 'C1, T-9' }, { tag: 'C', raceway_ids: ['T-9'] }]
    });
    assert.deepEqual(context.cables.map(row => row.tag), ['A', 'B']);
  });

  it('agrees with the design rule check on every conduit of the samples', () => {
    ['project-workflow-core', 'commercial-office-fitout', 'ev-charging-depot', 'water-treatment-pump-station', 'heat-trace-pipe', 'substation-grounding'].forEach(name => {
      const project = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'samples', `${name}.json`), 'utf8'));
      const conduits = listProjectConduits(project);
      const expected = buildConduitCableMap(conduits, project.cables);
      const { availableConduits } = buildProjectConduitFillContext(project) || { availableConduits: [] };
      availableConduits.forEach(entry => {
        assert.ok(entry.cableCount <= project.cables.length);
        assert.equal(entry.cableCount, expected.get(entry.id).length, `${name} ${entry.id}`);
      });
    });
  });

  it('opens a requested conduit with its assigned cable', () => {
    const context = buildProjectConduitFillContext({
      conduits: sample.raceways.conduits,
      ductbanks: sample.raceways.ductbanks,
      cables: sample.cables,
      selectedConduitId: 'DB01-COND-1',
    });
    assert.equal(context.conduitId, 'DB01-COND-1');
    assert.equal(context.ductbankId, 'DUCTBANK-DB-01');
    assert.equal(context.type, 'PVC Sch 40');
    assert.equal(context.tradeSize, '5');
    assert.deepEqual(context.cables.map(cable => cable.tag), ['UG-CBL-001']);
    assert.equal(context.availableConduits.length, 6);
  });
});
