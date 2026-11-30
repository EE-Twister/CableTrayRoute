// The shell reads page readiness from a generated subset of the page contracts.
// It must say exactly what the full contracts say, for every page.
import assert from 'node:assert/strict';
import {
  PAGE_CONTRACTS_BY_HREF,
  getPageContractReadiness as fullReadiness,
  getPageContractReadinessMessages as fullMessages
} from '../src/pageContracts.js';
import {
  getPageContractReadiness,
  getPageContractReadinessMessages,
  getPageStudyOutputKey
} from '../src/pageContractReadiness.js';
import { PAGE_CONTRACT_READINESS } from '../src/pageContractReadiness.generated.js';

assert.deepEqual(Object.keys(PAGE_CONTRACT_READINESS).sort(), Object.keys(PAGE_CONTRACTS_BY_HREF).sort());

for (const href of Object.keys(PAGE_CONTRACTS_BY_HREF)) {
  assert.deepEqual(getPageContractReadiness(href), fullReadiness(href), `${href} readiness`);
  assert.deepEqual(getPageContractReadinessMessages(href), fullMessages(href), `${href} messages`);
  const output = (PAGE_CONTRACTS_BY_HREF[href].outputs || []).find(item => /^studyResults\.[^.]+$/.test(item.key));
  assert.equal(getPageStudyOutputKey(href), output ? output.key.slice('studyResults.'.length) : null, `${href} study output`);
}

assert.equal(getPageContractReadiness('not-a-page.html'), null);
assert.equal(getPageContractReadinessMessages('not-a-page.html'), null);
assert.equal(getPageStudyOutputKey('not-a-page.html'), null);
assert.equal(getPageStudyOutputKey('/some/path/shortCircuit.html'), getPageStudyOutputKey('shortCircuit.html'));
assert.ok(Object.values(PAGE_CONTRACT_READINESS).some(entry => entry.studyOutput), 'some pages save a study result');

console.log('page contract readiness tests passed');
