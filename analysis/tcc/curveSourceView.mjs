// @ts-check
import { NO_CURVE_SOURCE_NOTE, describeCurveSource } from './curveSourceModel.mjs';

/** @typedef {NonNullable<ReturnType<typeof describeCurveSource>>} CurveSource */

/**
 * Adds the curve source rows to the device details and returns the warning for a curve without a source. A pending
 * source says "Loading" until the full record is read, because only that record can say that there is none.
 * @param {HTMLElement} meta @param {Document} docRef @param {CurveSource} source @param {() => any} loadDevice
 */
export function appendCurveSource(meta, docRef, source, loadDevice) {
  /** @param {string} term */
  const row = term => {
    const dt = docRef.createElement('dt');
    dt.textContent = term;
    const dd = docRef.createElement('dd');
    meta.append(dt, dd);
    return { dt, dd };
  };
  const reference = row('Curve Source');
  const link = row('Source Link');
  const note = row('Curve Note');
  const warning = docRef.createElement('p');
  warning.className = 'device-detail-warning';
  warning.textContent = NO_CURVE_SOURCE_NOTE;

  /** @param {string} text @param {CurveSource['links']} links @param {boolean} warn @param {string} [noteText] */
  const show = (text, links, warn, noteText = '') => {
    note.dd.textContent = noteText;
    [note.dt, note.dd].forEach(node => { node.hidden = !noteText; });
    reference.dd.textContent = text;
    link.dt.textContent = links.length === 1 ? 'Source Link' : 'Source Links';
    [link.dt, link.dd].forEach(node => { node.hidden = !links.length; });
    links.forEach(({ url, label }) => {
      const anchor = docRef.createElement('a');
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = label;
      const line = docRef.createElement('div');
      line.appendChild(anchor);
      link.dd.appendChild(line);
    });
    warning.hidden = !warn;
  };
  /** @param {CurveSource} known */
  const showSource = known => show(
    known.reference || (known.published ? 'See the source link' : 'No published source'), known.links, !known.published, known.note);

  if (!source.pending) {
    showSource(source);
    return warning;
  }
  show('Loading…', [], false);
  Promise.resolve().then(loadDevice).catch(() => null).then(device => {
    const loaded = device ? describeCurveSource(device) : null;
    if (loaded && !loaded.pending) showSource(loaded);
    else show('Could not be loaded', [], false);
  });
  return warning;
}
