/**
 * The browser hides an element with the `hidden` attribute through its own weakest rule, so any class that sets
 * `display` shows it again. Optimal Route told every user that its results were in metres, and the import dialogs
 * went on asking about merging in Replace mode. One rule in the utilities layer now hides them all.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';


describe('the hidden attribute', () => {
  it('is honoured in a layer that comes after every class that sets a display', () => {
    const page = readFileSync(new URL('../style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const layers = page.match(/@layer ([\w, ]+);/)[1].split(',').map(name => name.trim());
    const [, layer] = page.match(/@layer (\w+) \{\s*\[hidden\] \{ display: none; \}\s*\}/) || [];
    assert.equal(layer, 'utilities');
    // The only layer after it holds the print rules.
    assert.deepEqual(layers.slice(layers.indexOf(layer) + 1), ['overrides']);
    assert.deepEqual([...page.matchAll(/@import "([^"]+)" layer\(overrides\)/g)].map(match => match[1]), ['./src/styles/print.css']);
  });
});
