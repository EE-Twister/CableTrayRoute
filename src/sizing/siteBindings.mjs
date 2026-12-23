import { siteField } from '../../analysis/siteDataFields.mjs';

/**
 * Site values on a page that also stores where each input came from. The site data strip fills and tags the fields;
 * this keeps the page's own bindings and list of typed-over values in step with what the strip shows.
 *
 * @param {{ read: (key: string) => { state: string } }} site from mountSiteDataStrip()
 * @param {Record<string, string>} fields the site key of each input of the page: { ambientTempC: 'ambientMinC' }
 * @param {Record<string, any>} bindings @param {Set<string>} overrides
 */
export function followSiteStrip(site, fields, bindings, overrides) {
  Object.entries(fields).forEach(([name, key]) => {
    const { state } = site.read(key);
    if (state === 'typed' || state === 'study') { overrides.add(name); return; }
    overrides.delete(name);
    bindings[name] = state === 'project'
      ? { ...bindings[name], state }
      : { ...bindings[name], sourcePath: `manual.${name}`, sourceLabel: 'Manual input', state };
  });
}

/**
 * The site values nobody entered, in words, for the answer: a size can rest on a height of 0 ft that was only the page's start.
 * @param {{ read: (key: string) => any }} site @param {string[]} keys @returns {string[]} ['Highest ambient 40 °C']
 */
export function siteStartingValues(site, keys) {
  return keys.map(key => ({ key, ...site.read(key) })).filter(item => item.state === 'default' && item.value !== null)
    .map(item => `${siteField(item.key).label} ${item.value}${item.unit ? ` ${item.unit}` : ''}`);
}
