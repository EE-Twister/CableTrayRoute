/** Opens a sizing page for sizingPages.test.mjs, blank or on a project, with a few short ways to read it. */
import assert from 'node:assert/strict';
import { openBlankPage } from './blankPage.mjs';
import { pageEntry } from './oneOffPageList.mjs';

export const text = element => (element?.textContent || '').replace(/\s+/g, ' ').trim();

/** @param {string} name page name without .html @param {(store: any) => void} [fill] fills a project before the page opens */
export async function openPage(name, fill = null, more = {}) {
  let store;
  const page = await openBlankPage({
    ...pageEntry(name), ...(fill ? { project: 'Plant' } : {}), ...more,
    before: async dataStore => { store = dataStore; await fill?.(dataStore); },
  });
  const { document } = page;
  const all = selector => [...document.querySelectorAll(selector)];
  return Object.assign(page, {
    store, all,
    headline: (host = document) => text(host.querySelector('.answer__headline')),
    verdict: (host = document) => text(host.querySelector('.answer .viz-badge')).replace(/^[^A-Z]+/, ''),
    answer: (host = document) => text(host.querySelector('.answer')),
    /** The tag beside a field: "From Load List", "Default" */
    tag(id) {
      const field = page.byId(id);
      const own = document.getElementById(`${id}-site-tag`);
      const ids = (field.getAttribute('aria-describedby') || '').split(/\s+/);
      return text(own || ids.map(item => document.getElementById(item)).find(item => item?.classList.contains('value-source')));
    },
    async run(selector) {
      const control = document.querySelector(selector);
      if (control.localName === 'form') control.requestSubmit(); else control.click();
      await page.wait(60);
    },
    clean() { assert.deepEqual(page.problems, []); },
  });
}
