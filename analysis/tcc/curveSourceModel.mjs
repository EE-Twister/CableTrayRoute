// @ts-check
import { deviceHasCurveData } from './deviceCurveData.mjs';

const IEC_REFERENCE = 'IEC 60255-151:2009, inverse-time formula';
const IEEE_REFERENCE = 'IEEE C37.112-2018, inverse-time formula';
const SEL_REFERENCE = 'SEL PowerSystemProtection Library for ACSELERATOR RTAC (20180920), Table 2';

export const NO_CURVE_SOURCE_NOTE = 'This curve has no published source. Its trip times may be far from the real device, so check them against the manufacturer\'s curve before you use them.';

/** The standard whose formula draws the curve, for relays that need no points. @param {any} device */
function standardReference(device) {
  if (device.iec60255 === true) return IEC_REFERENCE;
  if (device.ieeeC37112 !== true) return '';
  return /^U[1-5]$/.test(String(device.curveFamily || '')) ? SEL_REFERENCE : IEEE_REFERENCE;
}

/** @param {any} device @returns {{ url: string, label: string }[]} */
function sourceLinks(device) {
  const seen = new Set();
  const links = [];
  for (const raw of [...(Array.isArray(device.sourceUrls) ? device.sourceUrls : []), device.datasheetUrl]) {
    let parsed;
    try { parsed = new URL(String(raw || '')); } catch { continue; }
    if (!/^https?:$/.test(parsed.protocol) || seen.has(parsed.href)) continue;
    seen.add(parsed.href);
    const file = parsed.pathname.split('/').filter(Boolean).at(-1) || '';
    const host = parsed.hostname.replace(/^www\./, '');
    links.push({ url: parsed.href, label: /\.(pdf|xlsx?|csv)$/i.test(file) ? `${file} (${host})` : host });
  }
  return links;
}

/**
 * Where the trip curve of a device comes from, or null when it has no curve to plot. A record of the device index does
 * not carry its source, so it is `pending` until the full record is loaded.
 * @param {any} device
 * @returns {{ published: boolean, reference: string, links: { url: string, label: string }[], note?: string, pending?: boolean } | null}
 */
export function describeCurveSource(device) {
  if (!deviceHasCurveData(device)) return null;
  if (device.catalogShard) return { published: false, reference: '', links: [], pending: true };
  const profiles = Array.isArray(device.curveProfiles) ? device.curveProfiles : Object.values(device.curveProfiles || {});
  const evidence = device.curveEvidence?.document ? device.curveEvidence : profiles.find(profile => profile?.curveEvidence?.document)?.curveEvidence;
  const page = evidence?.page && /^\d/.test(String(evidence.page)) ? `page ${evidence.page}` : evidence?.page;
  const reference = evidence?.document
    ? [evidence.document, evidence.revision || evidence.date, evidence.curveNumber || page].filter(Boolean).join(' · ')
    : standardReference(device);
  const links = sourceLinks(device);
  return { published: Boolean(reference || links.length), reference, links, ...(device.curveNote && { note: String(device.curveNote) }) };
}
