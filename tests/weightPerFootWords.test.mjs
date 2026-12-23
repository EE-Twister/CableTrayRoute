/** One page writes a weight or force per foot in one way: "lb/ft". "lbs/ft" stood beside it on these four. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FILES = ['windload', 'seismicBracing', 'supportspan', 'structuralcombinations'].flatMap(name => [`${name}.html`, `src/pages/${name}.js`])
  .concat(['analysis/windLoad.mjs', 'analysis/seismicBracing.mjs', 'analysis/supportSpan.mjs', 'analysis/structuralLoadCombinations.mjs', 'analysis/structuralAnswers.mjs', 'analysis/reportStructuralSections.mjs']);
for (const file of FILES) assert.doesNotMatch(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /lbs\/ft/, file);
