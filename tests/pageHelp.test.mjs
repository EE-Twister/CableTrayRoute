/**
 * Help on every page. Before: Site Help did nothing on 19 pages, five had no button for it, the "?" on
 * 26 pages did nothing or opened a guide at a heading that does not exist, and no page said in a few
 * words what to enter and what the result means.
 */
import fs from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MiniDocument, MiniEvent, MiniMutationObserver } from './helpers/miniDom.mjs';
import { NAV_ROUTES } from '../src/components/navRoutes.js';
import { PAGE_HELP, PAGE_HELP_LINES } from '../src/components/pageHelpContent.mjs';

const root = new URL('../', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), 'utf8');
globalThis.MutationObserver = MiniMutationObserver;
const { fieldHelpOf, saysTheSame } = await import('../src/components/siteHelp.js');

/** A fresh copy of the module on a page, as navigation.js mounts it. */
let copies = 0;
async function openHelp(html) {
  const document = new MiniDocument(html);
  Object.assign(globalThis, { document });
  const { mountSiteHelp } = await import(`../src/components/siteHelp.js?copy=${copies += 1}`);
  mountSiteHelp();
  return document;
}

describe('help texts', () => {
  it('has three lines for every page of the menu, and no others', () => {
    assert.deepEqual(Object.keys(PAGE_HELP).sort(), NAV_ROUTES.map(route => route.href).sort());
    for (const [page, help] of Object.entries(PAGE_HELP)) {
      for (const [key] of PAGE_HELP_LINES) {
        assert.match(help[key], /^[A-Z].{7,}\.$/s, `${page} ${key}`);
        assert.ok(help[key].length <= 260, `${page} ${key} has ${help[key].length} characters`);
        assert.doesNotMatch(help[key], /[\u2014<>]/, `${page} ${key}`);
      }
    }
  });

  it('says something different on every page', () => {
    for (const [key] of PAGE_HELP_LINES) {
      const lines = Object.values(PAGE_HELP).map(help => help[key]);
      const repeated = lines.filter((line, index) => lines.indexOf(line) !== index);
      assert.deepEqual(repeated, [], key);
    }
  });

  it('is written into every page once, and into the Help page for all', () => {
    for (const { href, label } of NAV_ROUTES) {
      const html = read(href);
      assert.equal(html.split('id="page-help"').length - 1, 1, href);
      assert.ok(read('help.html').includes(`>Open ${label.replace(/&/g, '&amp;')}</a>`), href);
    }
  });
});

describe('Site Help', () => {
  for (const page of ['loadFlow.html', 'supportspan.html', 'trustcenter.html', 'cabletrayfill.html', 'ductbankroute.html', 'oneline.html', 'admin.html', 'directburial.html', 'designsynthesis.html', 'switchingprocedures.html', 'library.html', 'account.html', 'fieldview.html']) {
    it(`opens on ${page} with the three lines and links, and Escape closes it`, async () => {
      const document = await openHelp(read(page));
      const button = document.getElementById('help-btn');
      button.click();
      const modal = document.getElementById('help-modal') || document.getElementById('helpOverlay');
      assert.equal(modal.style.display, 'flex');
      assert.equal(modal.hidden, false);
      assert.equal(modal.getAttribute('aria-hidden'), 'false');
      assert.equal(button.getAttribute('aria-expanded'), 'true');
      const text = modal.textContent;
      assert.ok(text.includes(PAGE_HELP[page].enter.slice(0, 40)), text.slice(0, 200));
      assert.ok(text.includes(PAGE_HELP[page].means.slice(0, 40)));
      assert.equal(modal.querySelectorAll('.site-help-links a').length, 3);
document.dispatchEvent(new MiniEvent('keydown', { key: 'Escape' }));
      assert.equal(modal.style.display, 'none');
      assert.equal(button.getAttribute('aria-expanded'), 'false');
    });
  }

  it('has a button on every page of the menu', async () => {
    const without = [];
    for (const { href } of NAV_ROUTES) {
      const document = await openHelp(read(href));
      if (!document.getElementById('help-btn')?.dataset.helpReady) without.push(href);
    }
    assert.deepEqual(without, []);
  });

  it('finds the page’s own window and does not make a second one', async () => {
    const document = await openHelp(read('supportspan.html'));
    assert.equal(document.querySelectorAll('#help-modal').length, 1);
    assert.match(document.getElementById('help-modal').textContent, /NEMA VE 1/);
  });
});

describe('"?" beside a label', () => {
  const buttons = NAV_ROUTES.map(route => route.href).filter(page => read(page).includes('helpBtn'));

  it('has something to say wherever it stands', () => {
    const silent = [];
    for (const page of buttons) {
      const document = new MiniDocument(read(page));
      globalThis.document = document;
      document.querySelectorAll('.helpBtn').forEach(button => {
        const { title, text, doc } = fieldHelpOf(button);
        if (!text && !doc) silent.push(`${page}: ${title}`);
        assert.doesNotMatch(title, /\?$/, `${page}: ${title}`);
      });
    }
    assert.deepEqual(silent, []);
  });

  it('links to a heading that exists', () => {
    const missing = new Set();
    for (const page of buttons) {
      for (const [, file, anchor] of read(page).matchAll(/data-doc="([^"#]+)(?:#([^"]+))?"/g)) {
        if (!fs.existsSync(new URL(file, root)) || (anchor && !read(file).includes(`id="${anchor}"`))) missing.add(`${file}#${anchor}`);
      }
    }
    assert.deepEqual([...missing], []);
  });

  it('shows the hint of its field under the button and does not send the form', async () => {
    const document = await openHelp(read('windload.html'));
    const button = document.querySelector('.helpBtn');
    let sent = false;
    document.querySelector('form')?.addEventListener('submit', () => { sent = true; });
    Object.assign(button, { getBoundingClientRect: () => ({ left: 10, bottom: 20 }) });

    button.click();
    const box = document.querySelector('.field-help');
    assert.match(box.textContent, /V .* Basic Wind Speed/);
    assert.match(box.textContent, /ASCE 7-22 Fig\. 26\.5-1A/);
    assert.equal(box.querySelector('a').getAttribute('target'), '_blank');
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(sent, false);
    button.click();
    assert.equal(document.querySelector('.field-help'), null);
  });
});

describe('the three lines under a heading', () => {
  it('are one press away on every page, and closed until then', () => {
    const open = fs.readdirSync(root).filter(file => file.endsWith('.html') && /<details id="page-help"[^>]*\sopen/.test(read(file)));
    assert.deepEqual(open, []);
    assert.match(read('supportspan.html'), /<details id="page-help" class="page-help">/);
  });

  it('stay the way the user left them on the next page', async () => {
    let document = await openHelp(read('supportspan.html'));
    document.querySelector('#page-help summary').click();
    document = await openHelp(read('battery.html'));
    assert.equal(document.getElementById('page-help').open, true);
    document.querySelector('#page-help summary').click();
    document = await openHelp(read('cableschedule.html'));
    assert.equal(document.getElementById('page-help').open, false);
  });
});

describe('a long hint beside a field', () => {
  const page = hint => `<body class="x sleek"><main><div class="field-row"><label for="a">Length (ft)</label>
    <input id="a" aria-describedby="a-hint"><span id="a-hint" class="field-hint">${hint}</span></div></main></body>`;
  const long = 'Measure along the tray, from the center of one support to the center of the next, not the clear gap.';

  it('waits behind the "?" of its label, and a short one stays', async () => {
    let document = await openHelp(page(long));
    assert.ok(document.getElementById('a-hint').classList.contains('hint-tucked'));
    assert.match(document.querySelector('label .helpBtn').getAttribute('aria-label'), /Length/);
    document = await openHelp(page('In feet.'));
    assert.ok(!document.getElementById('a-hint').classList.contains('hint-tucked'));
    assert.equal(document.querySelector('label .helpBtn'), null);
  });

  it('stays in view when it is a caution or a message', async () => {
    let document = await openHelp(page('Maximum continuous operating voltage, from the data sheet of the maker. When blank it is not checked.'));
    assert.ok(!document.getElementById('a-hint').classList.contains('hint-tucked'));
    document = await openHelp(page(long).replace('class="field-hint"', 'class="field-hint" role="alert"'));
    assert.ok(!document.getElementById('a-hint').classList.contains('hint-tucked'));
  });

  it('comes back as soon as the page writes something new into it', async () => {
    const document = await openHelp(page(long));
    document.getElementById('a-hint').textContent = 'Not checked: the support span is longer than the maker tested.';
    await new Promise(resolve => setTimeout(resolve));
    assert.ok(!document.getElementById('a-hint').classList.contains('hint-tucked'));
    assert.equal(saysTheSame(long, `${long} `), true);
    assert.equal(saysTheSame(long, 'Out of date. Run the study again.'), false);
  });
});
