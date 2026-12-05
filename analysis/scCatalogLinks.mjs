// Links S&C catalog-number records to the curve records imported from S&C's time-current workbooks.
// The ordering tables in S&C's specification bulletins give each catalog number's rating and TCC number
// (see scOrderingTables.mjs); a workbook's TCC number is that number plus a suffix for the voltage class
// it covers (153-2-2 is TCC 153-2 for 14.4 kV), so a link needs the TCC number, the rating, and a voltage
// class that the curve record's series covers.

const baseTcc = record => (String(record.name || '').match(/\(TCC ([\d-]+)\)/) || [])[1] || null;

/** Voltage classes a curve record's series names: "Type SMU-20 (14.4, 25, and 34.5 kV)" gives [14.4, 25, 34.5]. */
export function seriesVoltages(series) {
  // a series can name voltages for more than one product: "SM-4 (7.2-14.4 kV) and SM-5 (4.16, 7.2, and 14.4 kV)"
  const groups = [...String(series || '').matchAll(/\(([^)]*kV)\)/g)];
  if (!groups.length) return null;
  return [...new Set(groups.flatMap(group => (group[1].match(/\d+(?:\.\d+)?/g) || []).map(Number)))];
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
    const voltages = seriesVoltages(record.series);
    return !voltages || entry.nominalKv == null || voltages.includes(entry.nominalKv);
  });
  const named = candidates.length > 1 && product
    ? candidates.filter(record => String(record.series || '').includes(product))
    : candidates;
  if (named.length === 1) return { status: 'linked', record: named[0] };
  return candidates.length ? { status: 'ambiguous', candidates } : { status: 'none' };
}
