/**
 * Tool search finds the page an engineer means (UI/UX review, "Finding a tool").
 * Before, 15 of the 91 menu pages were searchable: "voltage drop", "battery" and
 * "ground grid" found nothing, and "grounding" found only Optimal Route.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NAV_ROUTES } from '../src/components/navRoutes.js';
import { closestTools, searchTools } from '../src/components/toolSearch.js';
import { COMMANDS, buildPageEntries, resolveToolSearch } from '../src/components/commandPalette.js';
import { nextMenuIndex } from '../src/components/navMenu.js';

const pages = buildPageEntries();
const entries = [...pages, ...COMMANDS];
const search = query => searchTools(query, entries);
const first = query => search(query)[0]?.href || search(query)[0]?.label;
const found = query => search(query).map(entry => entry.href);

describe('tool search', () => {
  it('finds every page by its name, first', () => {
    for (const page of pages) assert.equal(first(page.label), page.href, page.label);
  });

  it('finds a renamed page by each of its old names', () => {
    for (const page of pages) {
      for (const name of page.formerly || []) assert.ok(found(name).slice(0, 3).includes(page.href), `${name} -> ${page.href}`);
    }
  });

  it('puts the right page first for the words an engineer types', () => {
    const expected = {
      'voltage drop': 'voltagedropstudy.html', vd: 'voltagedropstudy.html', 'voltage drop calculator': 'voltagedropstudy.html',
      battery: 'battery.html', ups: 'battery.html', 'ieee 485': 'battery.html',
      'ground grid': 'groundgrid.html', grounding: 'groundgrid.html', 'ieee 80': 'groundgrid.html', ieee80: 'groundgrid.html', gec: 'groundgrid.html', 'touch voltage': 'groundgrid.html',
      'wire size': 'autosize.html', 'cable size': 'autosize.html', 'conductor sizing': 'autosize.html',
      tcc: 'tcc.html', 'selective coordination': 'tcc.html', 'relay settings': 'tcc.html',
      'ieee 1584': 'arcFlash.html', 'incident energy': 'arcFlash.html', arcflash: 'arcFlash.html',
      'fault current': 'shortCircuit.html', affl: 'shortCircuit.html', 'short-circuit': 'shortCircuit.html',
      'nec 392': 'cabletrayfill.html', 'conduit size': 'conduitfill.html', 'duct bank': 'ductbankroute.html',
      ct: 'differentialprotection.html', emf: 'emf.html', ibr: 'ibr.html', solar: 'ibr.html', opf: 'optimalpowerflow.html', 'monte carlo': 'probabilisticloadflow.html',
      sld: 'oneline.html', oneline: 'oneline.html', 'single line diagram': 'oneline.html', 'power factor': 'capacitorbank.html',
      'motor control center': 'mcclineup.html', 'nec 220': 'demandschedule.html', 'pulling tension': 'pullcards.html',
      'design synthesis': 'designsynthesis.html', 'dijkstra': 'optimalRoute.html', 'nfpa 780': 'lightningprotection.html'
    };
    for (const [query, href] of Object.entries(expected)) assert.equal(first(query), href, query);
  });

  it('puts a page that lists the exact words above a page whose name only shares one', () => {
    const expected = {
      'size a cable': 'autosize.html', 'cable sizing': 'autosize.html', 'how do I size a conductor': 'autosize.html', fla: 'autosize.html',
      'power flow': 'loadFlow.html', coordination: 'tcc.html', 'coordination study': 'tcc.html', protection: 'tcc.html', overcurrent: 'tcc.html',
      'load calculation': 'demandschedule.html', 'load calc': 'demandschedule.html', fault: 'shortCircuit.html', 'fault level': 'shortCircuit.html',
      'sc study': 'shortCircuit.html', slg: 'shortCircuit.html', 'voltage loss': 'voltagedropstudy.html', earth: 'groundgrid.html',
      'conduit schedule': 'racewayschedule.html', bundling: 'cablethermalenv.html', awg: 'cableschedule.html', trapeze: 'supportspan.html',
      ats: 'oneline.html', 'ct sizing': 'differentialprotection.html', login: 'account.html', 'cable cost': 'costestimate.html'
    };
    for (const [query, href] of Object.entries(expected)) assert.equal(first(query), href, query);
    assert.equal(first('open project'), 'Load Project');
  });

  it('does not take the word for a kind of tool in an old name for what the page does', () => {
    const order = found('generator');
    assert.equal(order[0], 'generatorsizing.html');
    assert.ok(order.indexOf('submittal.html') !== 1, order.join(', '));
  });

  it('shows no pages as matches for text it cannot search', () => {
    assert.deepEqual(search('!!!'), []);
    assert.equal(search('  ').length, entries.length);
    assert.match(resolveToolSearch('!!!', { entries }).message, /No tool matches/);
  });

  it('lists every page that fits a shared word', () => {
    assert.ok(found('sccr').includes('shortCircuit.html') && found('sccr').includes('equipmentevaluation.html'));
    assert.ok(found('coordination').slice(0, 3).includes('tcc.html') && found('coordination').includes('insulationcoordination.html'));
    for (const href of ['cableschedule.html', 'autosize.html', 'intlCableSize.html', 'voltagedropstudy.html']) assert.ok(found('cable size').includes(href), href);
    assert.ok(found('nec 310').includes('cableschedule.html') && found('nec 310').includes('autosize.html'));
  });

  it('ranks names above keywords, and never guesses at a clear word', () => {
    const order = search('voltage').map(entry => entry.label);
    const lastName = Math.max(...order.map((label, index) => (/voltage/i.test(label) ? index : -1)));
    assert.equal(order.slice(0, lastName + 1).every(label => /voltage/i.test(label)), true, order.join(', '));
    assert.ok(!found('grounding').includes('optimalRoute.html'));
    assert.ok(!found('battery').includes('optimalRoute.html'));
  });

  it('forgives a typing slip and initials only when nothing fits clearly', () => {
    assert.equal(first('harmoncis'), 'harmonics.html');
    assert.equal(first('volatge drop'), 'voltagedropstudy.html');
    assert.equal(first('cabsch'), 'cableschedule.html');
    assert.equal(first('groudning'), 'groundgrid.html');
    assert.equal(first('arcflsh'), 'arcFlash.html');
    assert.deepEqual(search('zzzz'), []);
  });

  it('keeps the commands, below a page with that name', () => {
    assert.equal(search('run load flow')[0].label, 'Run Load Flow');
    assert.equal(search('load flow')[0].label, 'Load Flow');
    assert.equal(search('new project')[0].label, 'New Project');
    assert.equal(search('dark mode')[0].label, 'Toggle Dark Mode');
  });

  it('shows the admin page to an admin only', () => {
    assert.ok(!pages.some(page => page.adminOnly));
    assert.equal(pages.length, NAV_ROUTES.length - 1);
    assert.ok(buildPageEntries({ isAdmin: true }).some(page => page.href === 'admin.html'));
  });
});

describe('what the search window shows', () => {
  it('starts with recents and then every page under its menu group', () => {
    const { sections } = resolveToolSearch('', { entries, recentIds: ['workflow:cable', 'page:tcc.html', 'gone'] });
    assert.deepEqual(sections[0].entries.map(entry => entry.href), ['cableschedule.html', 'tcc.html']);
    const shown = sections.slice(1).flatMap(section => section.entries);
    assert.equal(shown.length, entries.length);
    assert.ok(sections.some(section => section.heading === 'Studies › Protection'));
  });

  it('gives the menu place of each result', () => {
    const result = resolveToolSearch('voltage drop', { entries }).sections[0].entries[0];
    assert.equal(result.place, 'Studies › Cable');
  });

  it('offers the closest pages and the full list when nothing matches', () => {
    const near = resolveToolSearch('battery bank widget', { entries });
    assert.match(near.message, /No tool matches “battery bank widget”/);
    assert.ok(near.sections[0].entries.some(entry => /battery|capacitor/i.test(entry.label)));
    const far = resolveToolSearch('zzzz', { entries });
    assert.deepEqual(far.sections.map(section => section.entries.map(entry => entry.label)), [['Show all pages']]);
    assert.deepEqual(closestTools('zzzz', pages), []);
  });
});

describe('arrow keys in a menu', () => {
  // Three groups with 3, 1 and 2 links: positions 0-2, 3 and 4-5.
  const sizes = [3, 1, 2];
  it('moves through the links and across the groups', () => {
    assert.equal(nextMenuIndex('ArrowDown', -1, sizes), 0);
    assert.equal(nextMenuIndex('ArrowDown', 5, sizes), 0);
    assert.equal(nextMenuIndex('ArrowUp', 0, sizes), 5);
    assert.equal(nextMenuIndex('ArrowRight', 2, sizes), 3, 'the last link of a shorter group');
    assert.equal(nextMenuIndex('ArrowRight', 3, sizes), 4);
    assert.equal(nextMenuIndex('ArrowLeft', 1, sizes), 5);
    assert.equal(nextMenuIndex('End', 1, sizes), 5);
    assert.equal(nextMenuIndex('Home', 4, sizes), 0);
    assert.equal(nextMenuIndex('a', 1, sizes), -1);
    assert.equal(nextMenuIndex('ArrowRight', 1, [4]), -1, 'a menu without groups');
  });
});
