/**
 * Wide tables scroll in their own box. Before: 14 of 34 pages lost columns at
 * 500 px (Load Flow voltage drop, Voltage Drop status, Pull Cards View).
 */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MiniDocument, MiniMutationObserver } from './helpers/miniDom.mjs';

globalThis.MutationObserver = MiniMutationObserver;
globalThis.getComputedStyle = element => ({ overflowX: element.getAttribute('data-overflow') || 'visible' });
const { boxTable, canPinFirstColumn, measureTableBox, mountTableBoxes, tableBoxName } = await import('../src/components/tableBox.js');

const TABLE = '<table><thead><tr><th>Cable</th><th>Drop</th></tr></thead><tbody><tr><td>C-1</td><td>1.2</td></tr></tbody></table>';
const page = body => new MiniDocument(`<html><body><main>${body}</main></body></html>`);
/** Give an element the sizes a browser would. */
const size = (element, values) => Object.entries(values).forEach(([name, value]) => Object.defineProperty(element, name, { configurable: true, writable: true, value }));
const settle = () => new Promise(resolve => { setTimeout(resolve, 0); });

describe('table box', () => {
  let document;
  beforeEach(() => { document = page(`<section><h2>Line flows</h2>${TABLE}</section>`); });

  it('wraps a table that has no scrolling wrapper, once', () => {
    const table = document.querySelector('table');
    const box = boxTable(table);
    assert.equal(table.parentElement, box);
    assert.equal(boxTable(table), box);
    assert.equal(document.querySelectorAll('.table-box').length, 1);
  });

  it('keeps the wrapper a page already has, by class or by its own scrolling', () => {
    document = page(`<div class="table-scroll">${TABLE}</div><div data-overflow="auto">${TABLE}</div>`);
    const [first, second] = document.querySelectorAll('table');
    assert.equal(boxTable(first).className, 'table-scroll table-box');
    assert.equal(boxTable(second).getAttribute('data-overflow'), 'auto');
    assert.equal(document.querySelectorAll('.table-box--own').length, 0);
  });

  it('leaves opted-out tables and tables inside tables alone', () => {
    document = page(`<div data-no-table-box>${TABLE}</div><table><tbody><tr><td>${TABLE}</td></tr></tbody></table>`);
    const [out, outer, inner] = document.querySelectorAll('table');
    assert.equal(boxTable(out), null);
    assert.ok(boxTable(outer));
    assert.equal(boxTable(inner), null);
  });

  it('scrolls, takes the focus and names itself only while the table is too wide', () => {
    const table = document.querySelector('table');
    const box = boxTable(table);
    size(box, { clientWidth: 440, scrollWidth: 900 });
    size(table, { offsetWidth: 900 });
    measureTableBox(box);
    assert.ok(box.classList.contains('is-wide'));
    assert.equal(box.getAttribute('tabindex'), '0');
    assert.equal(box.getAttribute('role'), 'region');
    assert.equal(box.getAttribute('aria-label'), 'Line flows. Scroll sideways for more columns.');
    assert.ok(!box.classList.contains('is-at-end'));
    assert.ok(table.classList.contains('is-first-column-pinned'));
    size(box, { clientWidth: 1200, scrollWidth: 1200 });
    measureTableBox(box);
    assert.ok(!box.classList.contains('is-wide'));
    for (const name of ['tabindex', 'role', 'aria-label']) assert.equal(box.getAttribute(name), null, name);
  });

  it('says when the last column is in view', () => {
    const box = boxTable(document.querySelector('table'));
    size(box, { clientWidth: 440, scrollWidth: 900, scrollLeft: 460 });
    measureTableBox(box);
    assert.ok(box.classList.contains('is-at-end'));
  });

  it('keeps the focus in a field when it wraps the table around it', () => {
    document = page('<table><tbody><tr><td><input id="tag"></td></tr></tbody></table>');
    const field = document.getElementById('tag');
    field.focus();
    field.focus = () => { document.activeElement = 'back'; };
    boxTable(document.querySelector('table'));
    assert.equal(document.activeElement, 'back');
  });

  it('does not pin a wide first column, a row-spanning one or a table that pins its own', () => {
    const table = document.querySelector('table');
    size(table.querySelector('th'), { offsetWidth: 300 });
    assert.equal(canPinFirstColumn(table, 440), false); // 300 of 440 px leaves too little to scroll
    size(table.querySelector('th'), { offsetWidth: 90 });
    assert.equal(canPinFirstColumn(table, 440), true);
    table.querySelector('td').setAttribute('rowspan', '2');
    assert.equal(canPinFirstColumn(table, 440), false);
    table.querySelector('td').removeAttribute('rowspan');
    table.classList.add('sticky-table');
    assert.equal(canPinFirstColumn(table, 440), false);
  });

  it('takes the name from the table first, then from the heading above it', () => {
    const table = document.querySelector('table');
    assert.equal(tableBoxName(table), 'Line flows');
    table.setAttribute('aria-label', 'Branch flows');
    assert.equal(tableBoxName(table), 'Branch flows');
  });

  it('boxes the tables a page draws later', async () => {
    globalThis.document = document;
    mountTableBoxes(document);
    document.querySelector('section').innerHTML = `<h3>Bus voltages</h3>${TABLE}`;
    await settle();
    assert.equal(document.querySelectorAll('.table-box--own > table').length, 1);
    delete globalThis.document;
  });
});
