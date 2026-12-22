/**
 * Every field, button, dialog and progress bar in the app's pages has a name a
 * screen reader can say (WCAG 2.1, 4.1.2 and 1.3.1). 22 of them on 9 pages had none,
 * among them the Cable Schedule's batch edit fields, whose labels belong to the
 * "change this" checkboxes. Fields in the tables that pages build are covered by the
 * second half.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { nameBatchFields, nameTableControls } from '../src/components/tableControlNames.mjs';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8').replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>/g, '');
const pages = readdirSync(root).filter(file => file.endsWith('.html'));

const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]?.trim() || '';

/** Whether the element that starts at `index` is inside a <label>. */
function insideLabel(html, index) {
  const before = html.slice(0, index);
  return before.lastIndexOf('<label') > before.lastIndexOf('</label>');
}

function named(html, tag, index) {
  if (attribute(tag, 'aria-label') || attribute(tag, 'title')) return true;
  const references = attribute(tag, 'aria-labelledby').split(/\s+/).filter(Boolean);
  if (references.length) return references.every(id => html.includes(`id="${id}"`));
  const id = attribute(tag, 'id');
  return Boolean(id && html.includes(`for="${id}"`)) || insideLabel(html, index);
}

/** Text of a button, or the alt text of its picture. */
function spoken(html, index) {
  const content = html.slice(index, html.indexOf('</button>', index)).replace(/^<[^>]*>/, '');
  return (content.replace(/<img\b[^>]*alt="([^"]*)"[^>]*>/g, '$1').replace(/<[^>]+>/g, '')).trim();
}

/** @returns {string[]} start tags without a name */
function unnamed(html) {
  const found = [];
  for (const match of html.matchAll(/<(input|select|textarea|progress|button|[a-z]+(?=[^>]*\srole="(?:dialog|alertdialog|progressbar)"))\b[^>]*>/g)) {
    const [tag, element] = match;
    if (element === 'input' && /^(hidden|submit|reset|button|image)$/.test(attribute(tag, 'type'))) continue;
    if (named(html, tag, match.index)) continue;
    if (element === 'button' && spoken(html, match.index)) continue;
    found.push(tag);
  }
  return found;
}

describe('the scan itself', () => {
  it('tells a named field from one without a name', () => {
    assert.deepEqual(unnamed('<label for="a">A</label><input id="a"><label>B <select></select></label><textarea aria-label="C"></textarea>'), []);
    assert.deepEqual(unnamed('<label><input type="checkbox"> Voltage</label><input id="v" type="number">'), ['<input id="v" type="number">']);
    assert.deepEqual(unnamed('<button><img src="x.svg" alt=""></button><div role="dialog"></div>'), ['<button>', '<div role="dialog">']);
  });
});

describe('the pages', () => {
  it('names every field, button, dialog and progress bar', () => {
    assert.ok(pages.length >= 99, `scanned ${pages.length} pages`);
    assert.deepEqual(pages.flatMap(page => unnamed(read(page)).map(tag => `${page}: ${tag}`)), []);
  });

  it('gives every page a language', () => {
    assert.deepEqual(pages.filter(page => !/<html\b[^>]*\slang="[a-z]/.test(read(page))), []);
  });
});

/** Just enough of an element for the two functions under test. */
function element(tagName, attributes = {}, children = [], text = '') {
  const node = {
    tagName, attributes: { ...attributes }, children, parentElement: null,
    get dataset() { return { label: this.attributes['data-label'] }; },
    get textContent() { return text + children.map(child => child.textContent).join(''); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    hasAttribute(name) { return name in this.attributes; },
    setAttribute(name, value) { this.attributes[name] = value; },
    all() { return children.flatMap(child => [child, ...child.all()]); },
    closest(selector) {
      const names = selector.split(', ');
      for (let at = this; at; at = at.parentElement) if (names.includes(at.tagName)) return at;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === 'thead tr:last-child > th') return this.all().filter(child => child.tagName === 'th');
      if (selector === 'tbody tr') return this.all().filter(child => child.tagName === 'tbody').flatMap(body => body.children);
      if (selector.startsWith('[')) return this.all().filter(child => child.hasAttribute(selector.slice(1, -1)));
      return this.all().filter(child => selector.split(', ').includes(child.tagName));
    },
    querySelector(selector) {
      const [, name, value] = selector.match(/^\[([\w-]+)="([^"]*)"\]$/);
      return this.all().find(child => child.getAttribute(name) === value) || null;
    }
  };
  children.forEach(child => { child.parentElement = node; });
  return node;
}
const row = (...fields) => element('tr', {}, fields.map(field => element('td', {}, [field])));

describe('fields in tables that a page builds', () => {
  it('says the column and the row, and keeps a name a field already has', () => {
    const own = element('input', { 'aria-label': 'Select MTR-1' });
    const body = element('tbody', {}, [
      row(element('input'), element('select'), own),
      row(element('input'), element('select'), element('input'))
    ]);
    const heads = [element('th', {}, [], ' Tag '), element('th', { 'data-label': 'Starter Size' }, [], 'Starter Size, NEMA size chart 00 0 1 2'), element('th', {}, [], 'Notes')];
    const table = element('table', {}, [element('thead', {}, [element('tr', {}, heads)]), body]);
    nameTableControls(table);
    const names = () => body.querySelectorAll('input, select').map(field => field.getAttribute('aria-label'));
    assert.deepEqual(names(), ['Tag, row 1', 'Starter Size, row 1', 'Select MTR-1', 'Tag, row 2', 'Starter Size, row 2', 'Notes, row 2']);

    // After a sort or a deletion the row numbers follow.
    body.children.reverse();
    nameTableControls(body);
    assert.deepEqual(names(), ['Tag, row 1', 'Starter Size, row 1', 'Notes, row 1', 'Tag, row 2', 'Starter Size, row 2', 'Select MTR-1']);
  });

  it('names a batch field after its checkbox', () => {
    const field = element('input', { 'data-batch-field': 'voltage' });
    const form = element('form', {}, [element('label', {}, [element('input', { 'data-batch-toggle': 'voltage' })], ' Voltage'), field]);
    nameBatchFields(form, 'the selected loads');
    assert.equal(field.getAttribute('aria-label'), 'Voltage for the selected loads');
  });

  it('is used by the pages that build such tables', () => {
    ['src/pages/loadlist.mjs', 'src/library/libraryPage.js', 'src/mccLineupPage.js'].forEach(file => assert.match(read(file), /nameTableControls\(/, file));
  });
});
