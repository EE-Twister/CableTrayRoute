/**
 * Library Manager: typing in the raw text or in an icon name loses nothing, and the page has the shared header.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { iconKeyProblem, iconRows, iconsFromRows, readComponentText, readIconText } from '../src/library/libraryText.mjs';
import { openAlone, runPageCases, text } from './helpers/samplePages.mjs';

if (!(process.send && process.argv[2])) {
  it('names the line where the text stops', () => {
    // The comma after line 2 is missing, which a browser finds on line 3.
    const read = readComponentText('{\n  "categories": ["equipment"]\n  "components": []\n}');
    assert.equal(read.data, null);
    assert.match(read.problem, /near line 3\. Look for a missing comma/);
    assert.match(readComponentText('{"categories":').problem, /near line 1/);
    assert.match(readComponentText('{"categories": []}').problem, /list called "components"/);
    assert.match(readIconText('[]').problem, /names and paths/);
    assert.deepEqual(readComponentText('{"categories": [], "components": []}'), { data: { categories: [], components: [] }, problem: '' });
  });

  it('keeps an icon row in its place while its name is typed', () => {
    const rows = iconRows({ breaker: 'a.svg', motor: 'b.svg', cable: 'c.svg' });
    for (const name of ['motor', 'motor2']) {
      rows[0].key = name;
      assert.equal(iconKeyProblem(rows, 0), name === 'motor' ? 'Another icon has this name.' : '');
    }
    assert.deepEqual(iconsFromRows(rows), { motor2: 'a.svg', motor: 'b.svg', cable: 'c.svg' });
    rows[1].key = '';
    assert.equal(iconKeyProblem(rows, 1), 'Required.');
  });
}

const library = {
  categories: ['equipment'],
  components: [
    { subtype: 'MCC2', label: 'Two', category: 'equipment', icon: 'a.svg', schema: { kv: { type: 'number' } } },
    { subtype: 'BUS2', label: 'Bus', category: 'equipment', icon: 'b.svg', schema: {}, ports: [{ x: 32, y: 0 }, { x: 0, y: 4 }] },
  ],
};
const icons = { breaker: 'a.svg', motor: 'b.svg', cable: 'c.svg' };

await runPageCases(import.meta.url, {
  async library() {
    const page = await openAlone({ html: 'library.html', scripts: ['src/library.js'] });
    const { byId, document } = page;
    const typed = (field, value) => { field.value = value; field.dispatchEvent(new Event('input', { bubbles: true })); };
    const labels = () => document.querySelectorAll('[data-kind="component-label"]').map(field => field.value);
    typed(byId('icon-text'), JSON.stringify(icons));
    typed(byId('component-text'), JSON.stringify(library));
    assert.deepEqual(labels(), ['Two', 'Bus']);
    // A list of places for the connection points is no error.
    const [, busRow] = document.querySelectorAll('#components-grid-body tr');
    assert.deepEqual(busRow.querySelectorAll('.field-hint').map(text), ['', '', '', '', '', '']);
    const ports = busRow.querySelector('[data-kind="component-ports"]');
    assert.equal(ports.getAttribute('placeholder'), '2 placed');
    typed(ports, '3');
    typed(ports, '');
    assert.deepEqual(JSON.parse(byId('component-text').value).components[1].ports, library.components[1].ports);

    // Before: one missing comma emptied both lists and replaced the text.
    const broken = JSON.stringify(library).replace(',"components"', '"components"');
    typed(byId('component-text'), broken);
    assert.deepEqual(labels(), ['Two', 'Bus'], 'the last good lists stay');
    assert.equal(byId('component-text').value, broken, 'and so does the text');
    assert.match(text(byId('library-text-problem')), /can't be read/);
    byId('component-save').click();
    await page.wait(20);
    assert.match(text(document.body), /Not Ready/);
    assert.equal(page.stored().includes('componentLibrary_'), false, 'nothing is stored');
    document.querySelectorAll('button').find(button => text(button) === 'Close').click();
    await page.wait(20);
    typed(byId('component-text'), JSON.stringify(library));
    assert.equal(byId('library-text-problem').hidden, true);

    // Before: "breaker123" typed in the first icon became breaker1, breaker12 and breaker123, and motor and cable were gone.
    for (const name of ['breaker1', 'breaker12', 'breaker123']) typed(document.querySelector('[data-kind="icon-key"]'), name);
    assert.deepEqual(JSON.parse(byId('icon-text').value), { breaker123: 'a.svg', motor: 'b.svg', cable: 'c.svg' });

    // Before: a schema that couldn't be read for a moment was stored as {}.
    const schema = document.querySelector('[data-kind="component-schema"]');
    typed(schema, '{"kv": {');
    assert.deepEqual(JSON.parse(byId('component-text').value).components[0].schema, library.components[0].schema);
    byId('component-save').click();
    await page.wait(20);
    assert.match(text(document.body), /A schema in the Components Grid can't be read/);
    typed(document.querySelector('[data-kind="component-schema"]'), '{"kv": {"type": "text"}}');
    document.querySelectorAll('button').find(button => text(button) === 'Close').click();
    await page.wait(20);
    byId('component-save').click();
    await page.wait(20);
    const saved = (await import('../src/libraryStorage.mjs')).getItem('componentLibrary_user');
    assert.deepEqual(saved.icons, { breaker123: 'a.svg', motor: 'b.svg', cable: 'c.svg' });
    assert.deepEqual(saved.components[0].schema, { kv: { type: 'text' } });
    assert.deepEqual(saved.components[1].ports, library.components[1].ports);

    // The shared header: a theme choice and whether the project is saved.
    // The save state shows a quarter of a second after the last save, which a fast run reaches before.
    for (let tries = 0; byId('project-sync-status').hidden && tries < 100; tries += 1) await page.wait(20);
    assert.ok(byId('theme-select'));
    assert.equal(byId('project-sync-status').hidden, false);
    assert.match(text(byId('project-sync-status')), /No project/);
  },

  async account() {
    const page = await openAlone({ html: 'account.html', scripts: ['src/account.js'] });
    await page.wait(400);
    assert.ok(page.byId('theme-select'));
    assert.equal(page.byId('project-sync-status').hidden, false);
  },
});
