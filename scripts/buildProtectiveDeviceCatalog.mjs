import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assessProtectiveDeviceLibraryEntry } from '../analysis/protectiveDeviceLibrary.mjs';
import { deviceHasCurveData } from '../analysis/tcc/deviceCurveData.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'data', 'protectiveDevices.json');
const indexPath = path.join(root, 'data', 'protectiveDeviceIndex.json');
const calculationModulePath = path.join(root, 'data', 'protectiveDeviceCalculations.mjs');
const shardDirectory = path.join(root, 'data', 'protectiveDeviceCatalog');
const SHARD_COUNT = 64;
const LOCATOR_BUDGET_BYTES = 1_000_000;

const LOCATOR_FIELDS = [
  'id',
  'type',
  'subtype',
  'voltageClass',
  'vendor',
  'series',
  'name',
  'catalogNumber',
  'tripUnitModel',
  'groundFault',
  'catalogAssessmentStatus',
  'catalogShard',
];

/** Locator fields whose few texts repeat over many records. */
const REPEATED_FIELDS = ['type', 'subtype', 'voltageClass', 'vendor', 'series', 'tripUnitModel', 'catalogAssessmentStatus'];

const CALCULATION_FIELDS = [
  'id',
  'name',
  'type',
  'subtype',
  'vendor',
  'interruptRating',
  'ampRating',
  'settings',
  'settingOptions',
  'fixedCurve',
  'tripTimeOnly',
  'magneticTrip',
  'tripModel',
  'curve',
  'curveProfile',
  'curveProfiles',
  'curveFamily',
  'iec60255',
  'ieeeC37112',
  'tolerance',
  'instantaneousMax',
  'letThrough',
  'groundFault',
];

function shardForId(id) {
  let hash = 0x811c9dc5;
  for (const char of String(id || '')) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % SHARD_COUNT;
}

function shardName(index) {
  return index.toString(16).padStart(2, '0');
}

function locatorRecord(record) {
  const derived = {
    ...record,
    catalogAssessmentStatus: assessProtectiveDeviceLibraryEntry(record).status,
    catalogShard: shardName(shardForId(record.id)),
  };
  return LOCATOR_FIELDS.map(field => derived[field] ?? null);
}

function calculationRecord(record) {
  const calculation = {};
  CALCULATION_FIELDS.forEach(field => {
    if (record[field] !== undefined) calculation[field] = record[field];
  });
  return calculation;
}

const devices = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
if (!Array.isArray(devices)) {
  throw new Error('Protective-device source must contain an array.');
}

const ids = new Set();
const shards = Array.from({ length: SHARD_COUNT }, () => []);
devices.forEach(device => {
  if (!device?.id || ids.has(device.id)) {
    throw new Error(`Protective-device IDs must be present and unique: ${device?.id || '<missing>'}`);
  }
  ids.add(device.id);
  shards[shardForId(device.id)].push(device);
});

/** The records that `test` picks, as [first row, how many]. */
function rowRanges(records, test) {
  const ranges = [];
  records.forEach((record, row) => {
    if (!test(record)) return;
    const last = ranges.at(-1);
    if (last && last[0] + last[1] === row) last[1] += 1; else ranges.push([row, 1]);
  });
  return ranges;
}

const byId = new Map(devices.map(record => [record.id, record]));
const locatorRows = devices.map(locatorRecord);
/** The different texts of each field that repeats. A row has the place of its text in the list instead of the text. */
const values = Object.fromEntries(REPEATED_FIELDS.map(field => {
  const column = LOCATOR_FIELDS.indexOf(field);
  const texts = [...new Set(locatorRows.map(row => row[column]).filter(text => text !== null))];
  const place = new Map(texts.map((text, at) => [text, at]));
  locatorRows.forEach(row => { row[column] = place.get(row[column]) ?? null; });
  return [field, texts];
}));

const index = {
  schemaVersion: 3,
  fields: LOCATOR_FIELDS,
  values,
  // The rows that have a curve, so that a picker can mark the others without loading them.
  curveRows: rowRanges(devices, record => deviceHasCurveData(record) || deviceHasCurveData(byId.get(record.curveLink?.recordId))),
  // The rows of the breakers that also have a ground-fault trip, which the chart offers on its own.
  groundTripRows: rowRanges(devices, record => Boolean(record.groundTrip)),
  // The rows that pickers offer only to a project that already uses them.
  withdrawnRows: devices.flatMap((device, row) => (device.withdrawn ? [row] : [])),
  records: locatorRows,
};
fs.writeFileSync(indexPath, `${JSON.stringify(index)}\n`);
const calculationDevices = devices.map(calculationRecord);
fs.writeFileSync(calculationModulePath, `export default ${JSON.stringify(calculationDevices)};\n`);

fs.rmSync(shardDirectory, { recursive: true, force: true });
fs.mkdirSync(shardDirectory, { recursive: true });
shards.forEach((records, shardIndex) => {
  const filePath = path.join(shardDirectory, `${shardName(shardIndex)}.json`);
  fs.writeFileSync(filePath, `${JSON.stringify(records)}\n`);
});

const sourceBytes = fs.statSync(sourcePath).size;
const indexBytes = fs.statSync(indexPath).size;
const calculationBytes = fs.statSync(calculationModulePath).size;
if (indexBytes > LOCATOR_BUDGET_BYTES) {
  throw new Error(`Protective-device locator is ${indexBytes} bytes; budget is ${LOCATOR_BUDGET_BYTES} bytes.`);
}
console.log(
  `Built protective-device catalog: ${devices.length} records, ${SHARD_COUNT} shards, `
  + `${(indexBytes / 1024 / 1024).toFixed(2)} MB locator `
  + `and ${(calculationBytes / 1024 / 1024).toFixed(2)} MB calculation module `
  + `(${(((indexBytes + calculationBytes) / sourceBytes) * 100).toFixed(1)}% combined).`
);
