/** What the lines under a page's heading say about where work goes (src/components/workspaceLine.js). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describePage, describeWorkspaceLines } from '../src/components/workspaceLine.js';

const lines = (page, now = {}) => describeWorkspaceLines({
  page: describePage(page), projectName: '', typed: null, kept: [], stores: true, quick: { on: false, waiting: false }, ...now
}).map(({ text, actions }) => [text, ...actions]);
const typed = { text: '1 cable' };
const kept = [{ id: 'a', text: '2 loads' }];

describe('the lines under a page heading', () => {
  it('offer to save only when something was typed', () => {
    assert.deepEqual(lines('loadlist.html'), [['Not in a project. What you enter is kept in this browser.']]);
    assert.deepEqual(lines('loadlist.html', { typed }), [['Not in a project. Kept in this browser.', 'save', 'clear']]);
    assert.deepEqual(lines('battery.html'), []);
    assert.deepEqual(lines('battery.html', { typed }), [['Not in a project. Kept in this browser.', 'save', 'clear']]);
  });

  it('never say "kept" when the browser stores nothing', () => {
    for (const now of [{}, { typed }]) assert.match(lines('loadlist.html', { stores: false, ...now })[0][0], /not storing it, so it is lost when you leave this page/);
  });

  it('offer work kept aside, and bring it back only where it replaces nothing', () => {
    const text = 'Typed with no project open and still kept in this browser: 2 loads.';
    assert.deepEqual(lines('loadlist.html', { projectName: 'P', kept }), [[text, 'saveKept', 'delete', 'hide']]);
    assert.deepEqual(lines('loadlist.html', { typed, kept })[1], [text, 'saveKept', 'delete', 'hide']);
    assert.deepEqual(lines('loadlist.html', { kept })[1], [text, 'bringBack', 'saveKept', 'delete', 'hide']);
  });

  it('offer a quick calculation on calculators in a project, not on the project\'s own records', () => {
    assert.deepEqual(lines('battery.html', { projectName: 'P' }), [['Results on this page go into "P".', 'quick']]);
    assert.deepEqual(lines('battery.html', { projectName: 'P', quick: { on: true, waiting: true } }), [['Nothing on this page is written to "P". It is lost when you leave this page.', 'quick', 'saveQuick']]);
    for (const page of ['cableschedule.html', 'ductbankroute.html', 'optimalRoute.html', 'costestimate.html']) assert.deepEqual(lines(page, { projectName: 'P' }), [], page);
  });
});
