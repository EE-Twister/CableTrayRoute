/** The fields of the calculator pages: a right number never turns red, and short fields stand in the shared grid. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

const root = new URL('../', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8');
const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.html', '*.js', '*.mjs'], { cwd: root, encoding: 'utf8' }).split('\n');
const sources = listed.filter(name => name && !/^(dist|tests|playwright-tests|vendor|docs|scripts|node_modules)\//.test(name));

/** What comes in whole numbers: things that are counted, whole years, and the sizes of a drawing in pixels. */
const WHOLE = [
  'bundled', 'cells-per-module', 'modules-per-rack', 'racks-per-row', 'stacked-runs', 'tag-next-input', 'tag-padding-input', 'ncables', 'n-cables',
  'duct-count', 'duct-rows', 'duct-cols', 'number-of-anodes', 'test-point', 'cell-count', 'parallel-strings', 'db-circuits', 'perRow', 'h-min', 'h-max', 'hmax',
  'id="nx"', 'id="ny"', 'trace-run-count', 'numGroups', 'num-fixtures', 'terminal-columns', 'terminal-rows', 'phases', 'wires', 'iterations', 'maxIterations',
  'maxRevisions', 'samples', 'seed', 'maxSegs', 'conductors', 'quantity', 'project-life', '-elbows', '-tees', '-crosses', 'row-qty', 'circuit-count',
  'filter-limit', 'component-width', 'component-height', 'port-', 'icon-text-size', 'grid-size', 'data-panel-override-field',
];
/** Set in code, not in the text of the tag. */
const SET_ELSEWHERE = [/step="\$\{/, /data-field="\$\{name\}" \$\{attributes\}/, /sensitivity-\$\{driver\.inputId\}-number/];

it('takes any number where a value is measured, so that 3.14 ft or 37.5 V never turns red', () => {
  const wrong = sources.flatMap(name => [...read(name).matchAll(/<input\b[^>]*type="number"[^>]*>/g)].map(([tag]) => tag)
    .filter(tag => !/ step="any"/.test(tag) && !WHOLE.some(word => tag.includes(word)) && !SET_ELSEWHERE.some(pattern => pattern.test(tag)))
    .map(tag => `${name}: ${tag.slice(0, 140)}`));
  assert.deepEqual(wrong, []);
  // Tray Fill gives the step beside the name of the field.
  assert.doesNotMatch(read('src/tray-fill/cableTable.mjs'), /'(od|weight|rating|voltage)', '[^']*step="[\d.]+"/);
});

it('puts several labels with their fields in the grid for them, never in the row for one', () => {
  const crowded = sources.flatMap(name => [...read(name).matchAll(/<div class="field-row"[^>]*>((?:(?!<div|<\/div>)[\s\S])*)<\/div>/g)]
    .filter(([, inside]) => [...inside.matchAll(/<label\b(?:(?!<\/label>)[\s\S])*<(?:input|select)\b(?![^>]*type="(?:checkbox|radio)")/g)].length > 1)
    .map(([row]) => `${name}: ${row.replace(/\s+/g, ' ').slice(0, 140)}`));
  assert.deepEqual(crowded, []);
  assert.match(read('style.css'), /form-rows\.css/);
});
