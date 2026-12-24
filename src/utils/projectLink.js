/** A page's address with the open project in it, as site.js writes it. A page without site.js gets the plain address. */
export const projectScopedLink = href => globalThis.projectScopedHref?.(href) || href;
