import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildConduitCableMap, cableOutsideDiameterIn, evaluateConduitFill } from '../analysis/conduitFill.mjs';
import { buildProjectConduitFillContext, listProjectConduits } from '../src/conduitFillProjectAdapter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'samples', 'ductbank-network.json'), 'utf8'));

function describe(name, fn) { console.log(name); fn(); }
async function it(name, fn) {
  try { await fn(); console.log('  OK', name); }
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

  it('keeps C1 of two ductbanks apart, with its own size and cables', () => {
    const bank = (tag, size) => ({ id: size * 10.5, tag, conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: String(size) }] });
    const project = {
      ductbanks: [bank('DB-1', 4), bank('DB-2', 2)],
      cables: [{ tag: 'A', diameter: 1.5, raceway_ids: ['DB-1-C1'] }, { tag: 'B', diameter: 1, raceway_ids: ['DB-2-C1'] }, { tag: 'X', diameter: 1, raceway_ids: ['C1'] },
        // Optimal Route put this one in, and the Cable Schedule names nothing.
        { tag: 'R', diameter: 1, route_segments: [{ type: 'ductbank', tray_id: 'DB-2-C1', conduit_id: 'C1', ductbankTag: 'DB-2' }] }],
    };
    assert.equal(listProjectConduits(project).length, 2);
    const first = buildProjectConduitFillContext(project);
    assert.deepEqual(first.availableConduits.map(row => [row.id, row.ductbankId, row.tradeSize, row.cableCount]), [['DB-1-C1', 'DB-1', '4', 1], ['DB-2-C1', 'DB-2', '2', 2]]);
    assert.deepEqual([first.tradeSize, first.cables.map(cable => cable.tag), first.unclear], ['4', ['A'], { name: 'C1', cables: ['X'] }]);
    const second = buildProjectConduitFillContext({ ...project, selectedConduitId: 'db-2-c1' });
    assert.deepEqual([second.conduitId, second.tradeSize, second.cables.map(cable => cable.tag)], ['DB-2-C1', '2', ['B', 'R']]);
    // One ductbank alone: its short ID and its full name open the same conduit.
    const alone = { ...project, ductbanks: [bank('DB-2', 2)] };
    assert.deepEqual(['C1', 'DB-2-C1'].map(selectedConduitId => buildProjectConduitFillContext({ ...alone, selectedConduitId }).conduitId), ['C1', 'C1']);
  });

  it('is found by the ductbank that the cable names beside it, for the fill and for the rule check', async () => {
    const { runDRC } = await import('../analysis/designRuleChecker.mjs');
    const bank = (tag, ids) => ({ tag, conduits: ids.map(id => ({ conduit_id: id, type: 'EMT', trade_size: '4' })) });
    const ductbanks = [bank('DB-1', ['C1', 'C2']), bank('DB-2', ['C1', 'C2'])];
    const read = place => {
      const cables = [{ tag: 'A', diameter: 1, conductor_size: '#4 AWG', conductors: 3, ...place }];
      const rule = runDRC({ ductbanks, cables }).coverage.find(entry => entry.ruleId === 'DRC-10');
      const context = buildProjectConduitFillContext({ ductbanks, cables });
      return [context.availableConduits.filter(row => row.cableCount).map(row => row.id), rule.checkedItems, rule.missed.map(entry => entry.item)];
    };
    const inOne = [['DB-1-C1'], ['DB-1-C1'], []];
    // Before: this conduit was checked, and the rule still said that no conduit of DB-1 is named.
    assert.deepEqual(read({ raceway_ids: ['DB-1'], conduit_id: 'C1' }), inOne);
    // Before: IEC 60287 rated this cable in DB-1-C1, and the fill said that nobody knows which C1 it is.
    assert.deepEqual(read({ raceway_ids: ['DB-1', 'C1'] }), inOne);
    // A route through C1 of one and C2 of the other is in no third conduit.
    const segment = (tag, id) => ({ type: 'conduit', ductbankTag: tag, conduit_id: id, tray_id: `${tag}-${id}` });
    assert.deepEqual(read({ route_segments: [segment('DB-1', 'C1'), segment('DB-2', 'C2')] })[0], ['DB-1-C1', 'DB-2-C2']);
  });

  it('draws both in the Design Rule Checker, with the ductbank to open', async () => {
    const { fixLinks, racewayFillRows, readKnownRows } = await import('../src/design-rule-checker/insights.js');
    const bank = (tag, size) => ({ tag, conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: size }] });
    const project = { trays: [], conduits: [], ductbanks: [bank('DB-1', '4'), bank('DB-2', '2')], cables: [{ tag: 'A', diameter: 1.5, raceway_ids: ['DB-1-C1'] }, { tag: 'B', diameter: 1, raceway_ids: ['DB-2-C1'] }] };
    // 1.767 / 14.753 in² = 12.0% and 0.785 / 3.356 in² = 23.4%, each of the 53% for one cable: 23% and 44%.
    assert.deepEqual(racewayFillRows({ ...project, routeSource: null }).map(row => [row.label, row.valueLabel]), [['DB-1-C1', '23% of its limit'], ['DB-2-C1', '44% of its limit']]);
    readKnownRows(project);
    assert.match(fixLinks({ location: 'DB-2-C1' }).links[0].label, /Open DB-2 in the Raceway Schedule/);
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
