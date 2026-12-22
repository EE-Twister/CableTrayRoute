/**
 * AI Copilot used to get the first 8,000 characters of the project's JSON:
 * about 10 of 14 cables, no trays, and no word that anything was missing (94).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { COPILOT_CONTEXT_MAX_CHARS, buildCopilotContext } from '../src/server/copilotContext.mjs';

const cable = i => ({
  tag: `CBL-${String(i).padStart(4, '0')}`, service_description: `Feeder ${i}`, from_tag: 'MCC-1', to_tag: `P-${i}`,
  start_x: 0, start_y: 0, start_z: 0, end_x: 100, end_y: 0, end_z: 0, raceway_ids: ['T-1', 'T-2'], cable_type: 'Power',
  conductors: 3, conductor_size: '#2 AWG', conductor_material: 'Copper', ground_size: '#8 AWG', ocpd_rating: 60,
  insulation_type: 'THHN', cable_od: 1, cable_rating: 600, est_load: 50, length: 100, operating_voltage: 480,
  catalog_evidence: { source: 'x'.repeat(300) },
});
const tray = i => ({ tray_id: `T-${i}`, inside_width: 24, tray_depth: 4, tray_type: 'Ladder', start_x: 0, start_y: 0, start_z: 10, end_x: 40, end_y: 0, end_z: 10 });
const list = (count, make) => Array.from({ length: count }, (_, i) => make(i + 1));

describe('copilot project data', () => {
  it('sends every cable and tray of an ordinary project', () => {
    const data = { cables: list(200, cable), trays: list(100, tray) };
    assert.ok(JSON.stringify(data, null, 2).slice(0, 8000).split('"tag"').length < 14, 'the old cut kept about 10 cables');
    const { text, sent, truncated } = buildCopilotContext(data);
    assert.deepEqual(sent, { cables: { sent: 200, total: 200 }, trays: { sent: 100, total: 100 }, violations: { sent: 0, total: 0 } });
    assert.equal(truncated, false);
    assert.match(text, /^Cables: all 200 rows\.\ntag\|from\|to\|type\|conductors\|size\|/);
    assert.match(text, /\nCBL-0200\|MCC-1\|P-200\|Power\|3\|#2 AWG\|Copper\|THHN\|480\|600\|50\|60\|100\|T-1 T-2\|Feeder 200\n/);
    assert.match(text, /\nTrays: all 100 rows\.\n/);
    assert.match(text, /\nT-100\|Ladder\|24\|4\|0 0 10\|40 0 10$/);
    assert.doesNotMatch(text, /xxxx/);
  });

  it('says how many rows were left out, whether by the page or here, and stays in its limit', () => {
    const { text, sent, truncated } = buildCopilotContext({
      cables: list(500, cable), trays: list(300, tray), totals: { cables: 2000, trays: 300 },
    });
    assert.ok(text.length <= COPILOT_CONTEXT_MAX_CHARS, `${text.length} characters`);
    assert.equal(sent.trays.sent, 300, 'a long cable list does not push the trays out');
    assert.equal(sent.cables.total, 2000);
    assert.ok(sent.cables.sent > 300 && sent.cables.sent <= 500, String(sent.cables.sent));
    assert.equal(truncated, true);
    assert.ok(text.startsWith(`Cables: the first ${sent.cables.sent} of 2000 rows. The other ${2000 - sent.cables.sent} did not fit and are NOT shown.`));
    const small = buildCopilotContext({ cables: list(50, cable), trays: list(50, tray) }, 4000);
    assert.ok(small.text.length <= 4000);
    assert.ok(small.sent.cables.sent > 5 && small.sent.trays.sent > 5, JSON.stringify(small.sent));
  });

  it('copes with missing, empty and unexpected data', () => {
    assert.equal(buildCopilotContext(undefined).text, 'No project data was sent.');
    assert.equal(buildCopilotContext({ cables: [], trays: [] }).text, 'Cables: none in this project.\n\nTrays: none in this project.');
    const { text, sent } = buildCopilotContext({ cables: [null, 'x', { tag: 'A|B\nC' }], trays: 'no', totals: { cables: 'many' } });
    assert.equal(text, 'Cables: all 1 rows.\ntag\nA B C');
    assert.equal(sent.cables.total, 1);
  });
});
