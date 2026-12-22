// @ts-check
// Two pages scan for resonance. Frequency Scan saves `frequencyScan`, and the panel on the Harmonics page
// saves `harmonicScan`. Older projects have one shared record, `frequencyScan`, in the shape of whichever
// page ran last.

const OLDEST_KEY = 'freqScan';

/** @param {any} record @returns {boolean} true for a scan in the Harmonics panel's shape */
const fromHarmonicsPanel = record => Array.isArray(record?.results?.sweep) && !Array.isArray(record?.points);

/**
 * The saved scan of each page.
 * @param {any} studies
 * @returns {{ frequencyScan: any, harmonicScan: any, sharedRecord: boolean }} sharedRecord is true when the
 *   Harmonics page's scan still sits where the Frequency Scan page saves
 */
export function savedFrequencyScans(studies) {
  const stored = studies?.frequencyScan ?? studies?.[OLDEST_KEY] ?? null;
  const shared = fromHarmonicsPanel(stored);
  return {
    frequencyScan: shared ? null : stored,
    harmonicScan: studies?.harmonicScan ?? (shared ? stored : null),
    sharedRecord: shared && !studies?.harmonicScan,
  };
}
