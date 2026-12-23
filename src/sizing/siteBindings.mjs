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
