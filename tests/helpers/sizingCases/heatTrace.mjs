import assert from 'node:assert/strict';
import { runHeatTraceSizingAnalysis } from '../../../analysis/heatTraceSizing.mjs';
import { openPage, text } from '../sizingOpen.mjs';

const press = async (page, words) => { page.all('button').find(button => text(button) === words).click(); await page.wait(40); };

export default {
  heatTraceBlank: {
    title: 'Heat Trace says which cable to use, in watts and amps, and its captions follow the case',
    async run() {
      const page = await openPage('heattracesizing');
      // The page opens at 104 °F, where a self-regulating cable gives less than its rating, and nobody entered how much.
      assert.equal(page.verdict(), 'Incomplete');
      assert.match(page.headline(), /The cable is not checked\. It has to give at least 4\.6 W\/ft on the warm pipe/);
      assert.match(page.answer(), /Enter the maker’s rating of the cable at 50 °F \(10 °C\), and its output at the maintain temperature/);
      assert.match(text(page.byId('temperature-profile-caption')), /^Incomplete/);
      assert.equal(page.all('.heattrace-output-field').every(field => !field.hidden), true);
      page.type('cable-rating-wft', '8');
      page.type('cable-output-wft', '5');
      await page.wait(20);
      // 5 W/ft x 200 ft = 1000 W on the pipe; the load is 8 W/ft x 200 ft = 1600 W, 6.7 A at 240 V.
      assert.equal(page.headline(), 'Use an 8 W/ft self-regulating cable: 1,600 W, 6.7 A at 240 V.');
      assert.match(page.answer(), /1,000 W/);
      // Another temperature: the output doesn't belong to it.
      page.type('maintain-temp-c', '45');
      await page.wait(20);
      assert.equal(page.byId('cable-output-wft').value, '');
      assert.equal(page.verdict(), 'Incomplete');
      page.type('maintain-temp-c', '40');
      page.type('heat-trace-cable-type', 'constantWattage');
      await page.wait(20);
      assert.equal(page.all('.heattrace-output-field').every(field => field.hidden), true);
      // The review saw 3412 BTU/hr installed: 200 ft x 5 W/ft = 1000 W, and 1000 / 240 = 4.2 A. 3169 BTU/hr needed = 929 W.
      assert.equal(page.headline(), 'Use a 5 W/ft constant wattage cable: 1,000 W, 4.2 A at 240 V.');
      assert.match(page.answer(), /929 W/);
      assert.match(page.tag('ambient-temp-c'), /^Default/);
      assert.match(text(page.byId('heattrace-balance')), /Heat lost at the lowest temperature.*Heat installed/);
      assert.match(text(page.byId('temperature-profile-caption')), /With 14 °F outside, the cable gives at least as much heat as the pipe loses, so the controller can hold it at 104 °F/);
      // The words of the routing patterns are text on the page, not part of a drawing that shrinks.
      assert.match(text(page.byId('component-routing-guide')), /Pipe support.*Bridge around saddle/i);
      assert.doesNotMatch(page.byId('component-routing-guide').innerHTML, /<text/);
      assert.doesNotMatch(page.byId('heatloss-breakdown-chart').innerHTML, /Conduction/, 'the key of the ring is the list beside it, once');
      assert.match(text(page.byId('heatloss-breakdown-legend')), /Conduction/);
      assert.match(text(page.byId('sensitivity-insights-list')), /Insulation thickness/);
      page.type('ambient-temp-c', '-29');
      await page.wait(20);
      // -29 °C = -20.2 °F
      assert.match(text(page.byId('temperature-profile-caption')), /With -20 °F outside/);
      assert.match(text(page.byId('sensitivity-ambient-temp-c-value')), /-20 °F/, 'the sliders follow the form');
      assert.doesNotMatch(text(page.byId('sensitivity-insights-list')), /Ambient|Wind/, 'nobody can change the weather');
      page.type('line-length-ft', '700');
      await page.wait(20);
      assert.equal(page.verdict(), 'Fails');
      assert.match(page.headline(), /The circuit is too long\. Split it into 3 circuits\./);
      await page.run('#heat-trace-form');
      await page.wait(200);
      assert.match(text(page.byId('heattrace-saved-state')), /Not saved to a project/);
      assert.equal(text(page.byId('heattrace-project-name')), 'No project open');
      page.clean();
    },
  },
  heatTraceNotAboveZero: {
    title: 'Heat Trace is Incomplete for an output or a rating of 0 or below, and not the saved pass',
    async run() {
      const page = await openPage('heattracesizing', store => store.setStudies({ heatTraceSizing: { ...runHeatTraceSizingAnalysis({
        lineLengthFt: 100, pipeNps: '2', insulationThicknessIn: 1, insulationType: 'fiberglass', maintainTempC: 60, ambientTempC: -17.78, environment: 'outdoor-sheltered',
        heatTraceCableType: 'selfRegulating', voltageV: 240, safetyMarginPct: 10, pipeMaterial: 'carbonSteel', cableRatingWPerFt: 20, cableOutputWPerFt: 12,
      }), unitSystem: 'imperial' } }));
      assert.equal(page.verdict(), 'Warm enough');
      for (const [id, value, right, words] of [
        ['cable-output-wft', '0', '12', /Enter the output of the cable at the maintain temperature, from the maker’s curve\. The output has to be above 0\./],
        ['cable-output-wft', '-3', '12', /The output has to be above 0\./],
        ['cable-rating-wft', '0', '20', /Enter the maker’s rating of the cable at 50 °F \(10 °C\)\. The rating has to be above 0\./],
      ]) {
        page.type(id, value);
        assert.equal(page.verdict(), 'Incomplete', `${id} ${value}`);
        assert.match(page.answer(), words);
        assert.doesNotMatch(page.answer(), /as you entered it/);
        page.type(id, right);
        assert.equal(page.verdict(), 'Warm enough');
      }
      page.clean();
    },
  },
  heatTraceProject: {
    title: 'Heat Trace asks before it clears the branches, can undo it, and sends a branch to the Load List',
    async run() {
      const page = await openPage('heattracesizing', store => {
        store.updateSiteData({ ambientMinC: -25 });
        store.setLoads([{ tag: 'HT-2', kw: '3', voltage: '480', source: 'LP-1' }]);
      });
      assert.equal(page.byId('ambient-temp-c').value, '-25');
      await page.run('#add-circuit-case');
      assert.equal(page.all('[data-circuit-case-send]').length, 0, 'an Incomplete branch has no load to send');
      assert.match(text(page.byId('circuit-case-list')), /1 Incomplete and not in the load/);
      page.byId('clear-circuit-cases').click();
      await page.wait(40);
      await press(page, 'Clear the list');
      page.type('heat-trace-cable-type', 'constantWattage');
      page.type('circuit-case-name', 'HT-1');
      await page.run('#add-circuit-case');
      await page.run('#add-circuit-case');
      const branches = () => page.all('.heattrace-circuit-case-row').length;
      assert.equal(branches(), 2);
      page.byId('clear-circuit-cases').click();
      await page.wait(40);
      assert.equal(branches(), 2, 'nothing is gone before the answer');
      await press(page, 'Clear the list');
      assert.equal(branches(), 0);
      assert.equal(page.store.getStudies().heatTraceSizingCircuits.length, 0);
      await press(page, 'Undo');
      assert.equal(branches(), 2);
      assert.equal(page.store.getStudies().heatTraceSizingCircuits.length, 2);
      const send = () => page.all('[data-circuit-case-send]');
      send()[0].click();
      await page.wait(40);
      const load = tag => page.store.getLoads().find(row => row.tag === tag);
      assert.equal(load('HT-1').voltage, '240');
      assert.equal(Number(load('HT-1').kw) > 0.9, true);
      send()[1].click();
      await page.wait(40);
      assert.equal(load('HT-2').kw, '3', 'a load that is there is not changed without a yes');
      await press(page, 'Update');
      assert.notEqual(load('HT-2').kw, '3');
      assert.equal(load('HT-2').source, 'LP-1', 'the rest of the row stays');
      page.clean();
    },
  },
};
