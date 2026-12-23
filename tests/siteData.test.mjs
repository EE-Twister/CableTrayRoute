/** Site data: one record, nothing invented, older projects read from their project details. */
import assert from 'node:assert/strict';
import {
  cleanSiteValue, deriveSiteData, editSiteData, normalizeSiteData, pickStudySiteValues, projectMetaWithSite, resolveSiteData,
  SITE_KEYS_BY_STUDY, SITE_VALUE_LIMITS, siteDataForFingerprint, siteValue, strengthGroundSnow, strengthWindSpeed, withMigratedSiteData,
} from '../analysis/siteData.mjs';
import { readSiteValue, SITE_FIELDS, siteDataSuggestions, siteValueProblem } from '../analysis/siteDataFields.mjs';
import { migrateProject } from '../projectStorage.js';
import { buildBatteryProjectInputs, buildGeneratorProjectInputs, normalizeProjectMeta } from '../analysis/projectIntegration.mjs';

const now = '2026-12-22T00:00:00.000Z';
let checks = 0;
const check = (name, run) => { run(); checks += 1; console.log(`  ✓ ${name}`); };

check('every value has a name and limits, and every study key is a site value', () => {
  assert.deepEqual(SITE_FIELDS.map(field => field.key).sort(), Object.keys(SITE_VALUE_LIMITS).sort());
  Object.values(SITE_KEYS_BY_STUDY).flat().forEach(key => assert.ok(SITE_VALUE_LIMITS[key], key));
  for (const field of SITE_FIELDS.filter(item => item.type === 'choice')) {
    field.options.forEach(option => assert.notEqual(cleanSiteValue(field.key, option.value), null, `${field.key} ${option.value}`));
    assert.equal(field.options.length, SITE_VALUE_LIMITS[field.key].choices.length);
  }
});

check('an empty project holds no site value: nothing is invented', () => {
  assert.deepEqual(deriveSiteData({}).values, {});
  assert.deepEqual(resolveSiteData(null, null).values, {});
  assert.equal(readSiteValue(resolveSiteData(null, {}), 'ambientMaxC').state, 'missing');
  const started = readSiteValue(null, 'ambientMaxC', { fallback: 30 });
  assert.deepEqual([started.value, started.state], [30, 'default']);
  assert.equal(withMigratedSiteData({ projectMeta: { name: 'Plant' } }).siteData, undefined);
});

check('older ambient and elevation are taken over, and say where from', () => {
  const record = deriveSiteData({ minAmbientTempC: -20, maxAmbientTempC: 45, altitudeFt: 1250 });
  assert.equal(siteValue(record, 'ambientMinC'), -20);
  assert.equal(siteValue(record, 'ambientMaxC'), 45);
  assert.equal(siteValue(record, 'elevationFt'), 1250);
  assert.equal(readSiteValue(record, 'ambientMinC').detail, 'From Project details.');
  // The oldest projects hold one ambient. It was the hot one, so it never becomes the lowest.
  const single = deriveSiteData({ ambientTempC: 45 });
  assert.equal(siteValue(single, 'ambientMaxC'), 45);
  assert.equal(siteValue(single, 'ambientMinC'), null);
  assert.equal(siteValue(deriveSiteData({ minAmbientTempC: 0 }), 'ambientMinC'), 0, '0 °C is a value');
});

check('40 °C stored by the Report page: hot is kept with a note, cold is not used', () => {
  const meta = { altitudeFt: 0, ambientTempC: 40, minAmbientTempC: 40, maxAmbientTempC: 40 };
  const record = deriveSiteData(meta);
  assert.equal(siteValue(record, 'ambientMinC'), null);
  assert.equal(siteValue(record, 'ambientMaxC'), 40);
  assert.match(readSiteValue(record, 'ambientMaxC').detail, /Check that it is yours/);
  assert.equal(siteValue(record, 'elevationFt'), null);
  const [doubt] = siteDataSuggestions(record, { projectMeta: meta });
  assert.deepEqual([doubt.key, doubt.value, doubt.action], ['ambientMinC', 40, 'check']);
  // Once the user has said, neither the note nor the question comes back.
  const settled = editSiteData(record, { ambientMinC: -5, ambientMaxC: 40 }, { now });
  assert.equal(readSiteValue(settled, 'ambientMaxC').detail, '');
  assert.deepEqual(siteDataSuggestions(settled, { projectMeta: meta }), []);
});

check('migrateProject adds the record and leaves the older values where they are', () => {
  const project = { schemaVersion: 1, name: 'Old', ductbanks: [], conduits: [], trays: [], cables: [], cableTypicals: [], settings: { projectMeta: { minAmbientTempC: -10, maxAmbientTempC: 38 } } };
  const migrated = migrateProject(project);
  assert.equal(siteValue(migrated.settings.siteData, 'ambientMinC'), -10);
  assert.deepEqual(migrated.settings.projectMeta, project.settings.projectMeta);
  const edited = editSiteData(resolveSiteData(migrated.settings.siteData, migrated.settings.projectMeta), { ambientMinC: '' }, { now });
  const again = migrateProject({ ...migrated, settings: { ...migrated.settings, siteData: edited } });
  assert.equal(siteValue(resolveSiteData(again.settings.siteData, again.settings.projectMeta), 'ambientMinC'), null, 'a cleared value stays cleared');
});

check('an edit changes only what it names, and refuses a value out of range', () => {
  const first = editSiteData(deriveSiteData({ maxAmbientTempC: 45 }), { windSpeedMph: '115', windExposure: 'C', frequencyHz: '50' }, { now });
  assert.deepEqual([siteValue(first, 'windSpeedMph'), siteValue(first, 'windExposure'), siteValue(first, 'frequencyHz'), siteValue(first, 'ambientMaxC')], [115, 'C', 50, 45]);
  assert.throws(() => editSiteData(first, { windSpeedMph: 900 }), RangeError);
  assert.match(siteValueProblem('windSpeedMph', 900), /Basic wind speed V must be from 0 to 300 mph\./);
  assert.equal(siteValueProblem('windSpeedMph', ''), '');
  assert.equal(siteValue(normalizeSiteData({ values: { riskCategory: { value: 'V' } } }), 'riskCategory'), null);
});

check('speeds and snow loads from the older maps are raised to strength level', () => {
  // 90 mph on an ASCE 7-05 map: 90 x sqrt(1.6) = 90 x 1.264911 = 113.8 mph.
  const wind = strengthWindSpeed(editSiteData(normalizeSiteData(null), { windSpeedMph: 90, windSpeedBasis: 'asce7-05' }, { now }));
  assert.equal(wind.value, 113.8);
  assert.match(wind.note, /90 mph on the older map/);
  assert.deepEqual(strengthWindSpeed(editSiteData(normalizeSiteData(null), { windSpeedMph: 115 }, { now })), { value: 115, note: '' });
  // 30 psf x 1.6 = 48 psf.
  assert.equal(strengthGroundSnow(editSiteData(normalizeSiteData(null), { groundSnowPsf: 30, groundSnowBasis: 'asce7-16' }, { now })).value, 48);
});

check('the frequency on the drawing is used until the site data has one', () => {
  const components = [{ type: 'utility', label: 'UTIL', frequency_hz: 50 }];
  assert.deepEqual([readSiteValue(null, 'frequencyHz', { components, fallback: 60 }).value, readSiteValue(null, 'frequencyHz', { components }).source], [50, 'One-Line']);
  const record = editSiteData(normalizeSiteData(null), { frequencyHz: 60 }, { now });
  assert.equal(readSiteValue(record, 'frequencyHz', { components }).value, 60);
});

check('different values in the project are listed, none is chosen', () => {
  const list = siteDataSuggestions(normalizeSiteData(null), {
    components: [{ id: 'a', label: 'UTIL', frequency_hz: 60 }, { id: 'b', label: 'GEN-1', frequency_hz: 50 }],
    ductbanks: [{ tag: 'DB-1', soilThermalResistivity: 90 }, { tag: 'DB-2', soilThermalResistivity: 90 }, { tag: 'DB-3', soilThermalResistivity: 120 }],
  });
  assert.deepEqual(list.map(item => [item.key, item.value, item.from]), [
    ['soilThermalKmW', 0.9, 'DB-1, DB-2'], ['soilThermalKmW', 1.2, 'DB-3'], ['frequencyHz', 60, 'UTIL'], ['frequencyHz', 50, 'GEN-1'],
  ]);
});

check('adapters get only entered site values', () => {
  const record = editSiteData(normalizeSiteData(null), { ambientMinC: 0, elevationFt: 5000 }, { now });
  const meta = projectMetaWithSite({ name: 'P', minAmbientTempC: 40, maxAmbientTempC: 40, ambientTempC: 40 }, record);
  assert.deepEqual(meta, { name: 'P', minAmbientTempC: 0, altitudeFt: 5000 });
  const normalized = normalizeProjectMeta(meta);
  assert.deepEqual([normalized.minAmbientTempC, normalized.maxAmbientTempC, normalized.altitudeFt], [0, null, 5000]);
  // The site's lowest temperature is outdoor air. A battery room has its own.
  assert.equal(buildBatteryProjectInputs({ projectMeta: meta }).inputs.ambientTempC, null);
  assert.equal(buildBatteryProjectInputs({ projectMeta: { ...meta, batteryAmbientTempC: 18 } }).inputs.ambientTempC, 18);
  assert.equal(buildGeneratorProjectInputs({ projectMeta: meta }).inputs.ambientC, null);
});

check('only an edited record is part of a study fingerprint', () => {
  assert.equal(siteDataForFingerprint(deriveSiteData({ maxAmbientTempC: 45 })), undefined);
  const record = editSiteData(normalizeSiteData(null), { windSpeedMph: 115 }, { now });
  assert.deepEqual(siteDataForFingerprint(record), { windSpeedMph: 115 });
  assert.deepEqual(pickStudySiteValues('windLoad', record), { windSpeedMph: 115, windSpeedBasis: null, windExposure: null, windKzt: null });
});

console.log(`${checks} site data checks passed`);
