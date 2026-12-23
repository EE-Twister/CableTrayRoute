// @ts-check
/**
 * Every row of a table asks for the same list of suggestions. Reading and sorting the whole project for each of
 * 2,000 rows took minutes, so what was read is kept while a table is drawn in one go, and read again after that.
 * @template T
 * @param {() => T} read
 * @returns {() => T}
 */
export function readOncePerDraw(read) {
  /** @type {{ value: T } | null} */
  let kept = null;
  return () => {
    if (!kept) {
      kept = { value: read() };
      queueMicrotask(() => { kept = null; });
    }
    return kept.value;
  };
}
