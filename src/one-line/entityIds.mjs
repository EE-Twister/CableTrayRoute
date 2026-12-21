/**
 * Ids for new diagram components. Each id joins the time and a counter, so ids
 * made in the same millisecond (a multi-component paste) still differ, and it
 * skips any id the diagram already holds.
 *
 * @param {{ hasId?: (id: string) => boolean, now?: () => number }} [options]
 * @returns {(prefix?: string) => string}
 */
export function createEntityIdFactory({ hasId = () => false, now = Date.now } = {}) {
  let counter = 0;
  return (prefix = 'n') => {
    const safePrefix = String(prefix || 'n').replace(/[^a-zA-Z0-9_-]/g, '') || 'n';
    let id = '';
    do {
      counter += 1;
      id = `${safePrefix}${now().toString(36)}${counter.toString(36)}`;
    } while (hasId(id));
    return id;
  };
}
