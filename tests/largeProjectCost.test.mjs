/**
 * What a large project costs, in counts and not in seconds: how often the whole project is copied to text and back
 * while Home imports it, and how much more work twice as many cables are. The 50 MB import of
 * playwright-tests/large-project-storage.spec.js ran out of its ten minutes when these grew.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { runProjectDesignRules } from '../analysis/projectDesignRules.mjs';
import { resolveCableStudyInputs } from '../analysis/voltageDropStudy.mjs';
import { readOncePerDraw } from '../src/readOncePerDraw.mjs';
import { openOnSample, runPageCases, text } from './helpers/samplePages.mjs';

if (!process.send) {
  /** List items read one after another by a spread, a Set, a Map or a loop, while `work` runs. */
  const itemsRead = work => {
    const own = Array.prototype[Symbol.iterator];
    let read = 0;
    Array.prototype[Symbol.iterator] = function* () { for (let index = 0; index < this.length; index += 1) { read += 1; yield this[index]; } };
    try { work(); } finally { Array.prototype[Symbol.iterator] = own; }
    return read;
  };
  /** Cables that all run from the switchboard to the MCC, and on from there to one motor, in one tray that is not in the project. */
  const project = count => ({
    cables: Array.from({ length: count }, (_, index) => ({
      id: `C-${index}`, tag: `C-${index}`, cable_type: 'Power', conductor_size: '4/0 AWG', length: 100, operating_voltage: 480, raceway_ids: ['T-1'],
      ...(index % 2 ? { from_tag: 'SWBD', to_tag: 'MCC' } : { from_tag: 'MCC', to_tag: 'P-1' }),
    })),
    loads: [{ id: 'P-1', tag: 'P-1', source: 'MCC', kw: 20, voltage: 480, phases: 3 }],
    trays: [{ tray_id: 'T-1', inside_width: 24, tray_depth: 6 }],
  });

  it('twice as many cables are twice the work for the currents and the design rules, not four times', () => {
    const work = {
      currents: ({ cables, loads }) => resolveCableStudyInputs(cables, loads),
      'design rules': input => runProjectDesignRules(input),
      'design rules without trays': input => runProjectDesignRules({ ...input, trays: [] }),
    };
    for (const [name, run] of Object.entries(work)) {
      const [some, twice] = [300, 600].map(count => itemsRead(() => run(project(count))));
      assert.ok(twice < 2.3 * some, `${name}: ${some} items read for 300 cables and ${twice} for 600`);
    }
  });

  it('a feeder still gets the sum of its loads, and a cable that feeds others is still a feeder', () => {
    const { cables, loads } = project(6);
    const [toMotor, feeder, , second] = resolveCableStudyInputs(cables, loads);
    // 20 kW entered at 480 V, with the power factor and efficiency the Load List assumes, is the same current in both.
    assert.equal(feeder._voltageDropInputSource.current, 'Load List');
    assert.ok(Math.abs(feeder.est_load - toMotor.est_load) < 0.01, `${feeder.est_load} and ${toMotor.est_load} A`);
    assert.deepEqual([feeder._feedsDownstream, second._feedsDownstream, toMotor._feedsDownstream], [true, true, undefined]);
  });

  it('suggestions are read once while a table is drawn, and again after that', async () => {
    let reads = 0;
    const options = readOncePerDraw(() => { reads += 1; return [reads]; });
    assert.equal(options(), options());
    assert.equal(reads, 1);
    await null;
    assert.deepEqual(options(), [2]);
  });
}

await runPageCases(import.meta.url, {
  /** Home on the core sample, then an import of 1,500 cables, as the import button does it. */
  async homeImport() {
    const page = await openOnSample({ html: 'index.html', scripts: ['src/index.js'], change: store => { store.saveProject('Core sample'); } });
    const { importProjectFileData } = await import('../src/projectFileImport.js');
    const { getCables } = page.store;
    const [cable] = getCables();
    const file = { ...page.store.exportProject(), settings: {}, cables: Array.from({ length: 1500 }, (_, index) => ({ ...cable, id: `X-${index}`, tag: `X-${index}` })) };
    const large = JSON.stringify(file.cables).length * 0.9;
    const { parse, stringify } = JSON;
    const count = { read: 0, written: 0 };
    JSON.parse = (json, reviver) => { if (json?.length > large) count.read += 1; return parse(json, reviver); };
    JSON.stringify = (...parts) => { const json = stringify(...parts); if (json?.length > large) count.written += 1; return json; };
    const { ok, error } = importProjectFileData(file, { fileName: 'large.ctr.json' });
    // Long enough for the cards, the step strip, the save state and the project's name to be drawn again.
    await page.wait(1500);
    Object.assign(JSON, { parse, stringify });
    assert.equal(ok, true, `${error} ${page.problems[0]}`);
    assert.equal(getCables().length, 1500);
    assert.deepEqual(page.problems, []);
    // The cards and the step strip share one set of diagnostics: both have the new cables.
    const flow = text(page.byId('home-flow'));
    assert.match(flow, /1,?500/, flow);
    assert.ok(count.read <= 45 && count.written <= 45, `the whole project was read from text ${count.read} times and written ${count.written} times`);
  },

  /** The rows of the Cable Schedule share one list of suggestions for From Tag and one for To Tag. */
  async cableSchedule() {
    let made = [];
    await openOnSample({
      html: 'cableschedule.html', scripts: ['src/pages/cableschedule.js'],
      change: store => {
        store.setLoads([...store.getLoads(), { id: 'P-LAST', tag: 'P-LAST', source: 'MCC-102', kw: 5 }]);
        const create = document.createElement.bind(document);
        document.createElement = tag => { const element = create(tag); if (tag === 'option') made.push(element); return element; };
      }
    });
    made = made.filter(option => option.value === 'P-LAST').length;
    assert.ok(made > 0 && made <= 8, `the load was put into a list of suggestions ${made} times`);
  }
});
