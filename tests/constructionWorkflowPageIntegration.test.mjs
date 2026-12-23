import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const procurementScript = fs.readFileSync(
  new URL('../src/pages/procurementschedule.js', import.meta.url),
  'utf8'
);
// Procurement and Spool Sheets read the routes through one reader.
const savedRoutesScript = fs.readFileSync(new URL('../src/savedRoutes.js', import.meta.url), 'utf8');
const pullCardsScript = fs.readFileSync(
  new URL('../src/pages/pullcards.js', import.meta.url),
  'utf8'
);
const ductbankBomScript = fs.readFileSync(
  new URL('../src/ductbank-route/bomView.mjs', import.meta.url),
  'utf8'
);

test('procurement schedule reads canonical latest route results before legacy caches', () => {
  assert.match(procurementScript, /readSavedRoutes\(\)/);
  const [latest, cache] = [/getItem\('latestRouteResults', null\)/, /normalizeRouteResults\(cached\)/].map(part => savedRoutesScript.search(part));
  assert.ok(latest > 0 && cache > latest);
});

test('pull cards imports the shared alert modal used by empty and error states', () => {
  assert.match(
    pullCardsScript,
    /import\s*\{\s*showAlertModal\s*\}\s*from\s*'\.\.\/components\/modal\.js';/
  );
});

test('ductbank BOM empty guidance reflects whether route geometry already exists', () => {
  assert.match(
    ductbankBomScript,
    /summary\.routeLengthFt > 0\s*\? 'Add at least one conduit to calculate the ductbank BOM\.'\s*: 'Enter a route length and add conduits to calculate the ductbank BOM\.'/
  );
});
