// Links S&C catalog-number records to the curve records imported from S&C's time-current workbooks.
// The ordering tables in S&C's specification bulletins give each catalog number's rating and TCC number
// (see scOrderingTables.mjs); a workbook's TCC number is that number plus a suffix for the voltage class
// it covers (153-2-2 is TCC 153-2 for 14.4 kV), so a link needs the TCC number, the rating, and a voltage
// class that the curve record's series covers.

const baseTcc = record => (String(record.name || '').match(/\(TCC ([\d-]+)\)/) || [])[1] || null;

/**
 * Whether a curve record's series covers a nominal voltage. A series names voltages as a list
 * ("Type SMU-20 (14.4, 25, and 34.5 kV)") or a range ("Type SMU-40 (14.4-25 kV)", inclusive), and can name
 * them for more than one product ("SM-4 (7.2-14.4 kV) and SM-5 (4.16, 7.2, and 14.4 kV)"). A series that
 * names no voltage covers any.
 */
export function seriesCoversKv(series, kv) {
  const groups = [...String(series || '').matchAll(/\(([^)]*kV)\)/g)];
  if (!groups.length) return true;
  return groups.some(group => (group[1].match(/\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?/g) || []).some(part => {
    const [low, high = low] = part.split('-').map(Number);
    return kv >= Math.min(low, high) - 1e-9 && kv <= Math.max(low, high) + 1e-9;
  }));
}

const normalRating = label => String(label ?? '').trim().toUpperCase();

/** A workbook TCC number covers a bulletin TCC number when it is that number or extends it with "-n" parts. */
const coversTcc = (workbookTcc, bulletinTcc) => workbookTcc === bulletinTcc || String(workbookTcc).startsWith(`${bulletinTcc}-`);

/**
 * @param {{ tcc: string|null, rating: string|null, nominalKv: number|null }} entry one ordering-table cell
 * @param {any[]} curveRecords records imported from S&C's workbooks
 * @param {string} [product] the catalog record's series ("SMU-20"); S&C files a TCC number once per product
   *   group, so it picks the workbook when two cover the same TCC number, rating and voltage
 * @returns {{ status: 'linked', record: any } | { status: 'ambiguous', candidates: any[] } | { status: 'none' }}
 */
export function resolveCurveLink(entry, curveRecords, product = '') {
  if (!entry.tcc || !entry.rating) return { status: 'none' };
  const candidates = curveRecords.filter(record => {
    const tcc = baseTcc(record);
    if (!tcc || !coversTcc(tcc, entry.tcc)) return false;
    if (normalRating(record.settings?.ratingLabel) !== normalRating(entry.rating)) return false;
    return entry.nominalKv == null || seriesCoversKv(record.series, entry.nominalKv);
  });
  // a curve published for another product (an SMU-20 curve for an SMU-40 number) is not this number's curve,
  // even when it is the only one with the same TCC number, rating and voltage
  const named = product ? candidates.filter(record => String(record.series || '').includes(product)) : candidates;
  if (named.length === 1) return { status: 'linked', record: named[0] };
  return named.length ? { status: 'ambiguous', candidates: named } : { status: 'none' };
}
