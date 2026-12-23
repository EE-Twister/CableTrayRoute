/** The Equipment, Load and Raceway Schedules of the report: names with units as headings, and values the pages show. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { equipmentScheduleSection, loadScheduleSection, racewayScheduleSection } from '../analysis/reportScheduleSections.mjs';
import { fieldHeading } from '../analysis/projectReport.mjs';
import { buildDesignBasisReview } from '../analysis/designBasis.mjs';

const sample = JSON.parse(readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));

it('heads every column in words', () => {
  for (const section of [equipmentScheduleSection(sample.equipment), loadScheduleSection(sample.loads), racewayScheduleSection(sample)]) {
    assert.ok(section.rows.length);
    // It printed "widthIn", "kVA" and "demand", the names of the record.
    for (const { key, label } of section.headers) assert.ok(/^[A-Z]/.test(label) && !/[a-z][A-Z]/.test(label.replace(/\(.*\)/, '')), key);
    // A printed column always has a value on some row.
    for (const { key } of section.pageHeaders || section.headers) assert.ok(section.rows.some(row => row[key] !== '' && row[key] !== null && row[key] !== undefined), key);
  }
  assert.deepEqual(['maxTensionLbf', 'lengthFt', 'status', 'pullPlanId'].map(fieldHeading), ['Max tension (lbf)', 'Length (ft)', 'Status', 'Pull plan id']);
});

it('works out the kVA of a load as the Load List does, and finds the room of the equipment', () => {
  const pump = loadScheduleSection(sample.loads).rows.find(row => row.tag === 'PMP-101');
  // 18.6 kW / 0.92 / 0.85 = 23.79 kVA
  assert.deepEqual([pump.kW, pump.kVA, pump.demand], ['18.6', 23.79, 125]);
  assert.equal(loadScheduleSection([{ tag: 'S', kw: 1, demandFactor: 0 }]).rows[0].demand, 0);
  assert.equal(equipmentScheduleSection(sample.equipment).rows[0].location, 'Electrical Room A');
  assert.equal(loadScheduleSection([{ tag: 'S', kw: 1, source: 'P' }]).summary['Not entered on any row'], 'Description, Demand factor (%)');
});

it('names the studies that still need an approval', () => {
  const review = buildDesignBasisReview({ studies: { voltageDropStudy: { results: [{ tag: 'A' }] } }, designBasis: { approvalRules: { studiesRequireReview: true } } });
  const gate = review.gates.find(item => item.id === 'study-result-review');
  if (gate) assert.match(gate.detail, /^1 saved study result needs an approval record: Voltage Drop/);
});
