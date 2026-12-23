/** Parts of the Field View: the way of a cable as a strip, how far the job is, a list to choose from, and photos made small enough to keep. */
import { FIELD_EXECUTION_STATUSES, findFieldExecutionRecord } from '../../analysis/fieldExecution.mjs';
import { cableFacts, trayFacts } from '../../analysis/scheduleFacts.mjs';
import { escapeText, statusBadgeHtml } from '../components/resultViz.mjs';
import { stackedBarsHtml } from '../components/stackedBars.mjs';

const MOST_LISTED = 40;
const key = value => String(value ?? '').trim().toLowerCase();
/** @param {string} status */
export const statusWords = status => ({ 'not-started': 'Not started', staged: 'Staged', installed: 'Installed', terminated: 'Terminated', tested: 'Tested', accepted: 'Accepted', blocked: 'Blocked' }[status] || String(status));
const BADGE = { 'not-started': 'na', staged: 'info', installed: 'info', terminated: 'info', tested: 'pass', accepted: 'pass', blocked: 'fail' };
const cableTag = cable => String(cable?.tag || cable?.name || cable?.cable_tag || '').trim();
const trayTag = tray => String(tray?.tray_id || tray?.id || '').trim();

/** From equipment, through each raceway, to equipment. A tray leads to its own card. */
export function routeStripHtml(cable, trays) {
  const facts = cableFacts(cable);
  const raceways = Array.isArray(cable.tray_ids) && cable.tray_ids.length ? cable.tray_ids : facts.raceways;
  const known = new Map(trays.map(tray => [key(trayTag(tray)), tray]));
  const stops = [
    `<li class="fv-stop fv-stop--end">${escapeText(facts.from || 'Start not entered')}</li>`,
    ...raceways.map(id => {
      const tray = known.get(key(id));
      const name = escapeText(tray?.label ? `${id}, ${tray.label}` : id);
      return `<li class="fv-stop">${tray && !cable.preview ? `<a href="#tray=${encodeURIComponent(trayTag(tray))}">${name}</a>` : name}</li>`;
    }),
    ...(raceways.length ? [] : ['<li class="fv-stop fv-stop--none">No raceway yet</li>']),
    `<li class="fv-stop fv-stop--end">${escapeText(facts.to || 'End not entered')}</li>`,
  ];
  return `<div class="fv-route"><span class="fv-label">${facts.racewaySource === 'Optimal Route' ? 'Way, as routed' : 'Way'}</span><ol class="fv-route__stops">${stops.join('')}</ol></div>`;
}

/** @param {any[]} cables @param {any[]} trays @param {any[]} records */
export function fieldItems(cables, trays, records) {
  const status = (type, id) => findFieldExecutionRecord(records, type, id)?.status || 'not-started';
  return [
    ...cables.map(cable => ({ type: 'cable', id: cableTag(cable), about: [cableFacts(cable).from, cableFacts(cable).to].filter(Boolean).join(' to '), size: cableFacts(cable).size })),
    ...trays.map(tray => ({ type: 'tray', id: trayTag(tray), about: [trayFacts(tray).from, trayFacts(tray).to].filter(Boolean).join(' to ') || String(tray.label || ''), size: trayFacts(tray).widthIn ? `${trayFacts(tray).widthIn} in tray` : 'tray' })),
  ].filter(item => item.id).map(item => ({ ...item, status: status(item.type, item.id) }));
}

/** One bar for the cables and one for the trays, split by status. */
export function progressHtml(items) {
  const rows = [['cable', 'Cables'], ['tray', 'Trays']].flatMap(([type, label]) => {
    const own = items.filter(item => item.type === type);
    if (!own.length) return [];
    const count = status => own.filter(item => item.status === status).length;
    const done = count('accepted') + count('tested');
    return [{
      label,
      parts: FIELD_EXECUTION_STATUSES.map(status => ({ name: statusWords(status), value: count(status), text: String(count(status)), ...(status === 'not-started' ? { tone: 'rest' } : status === 'blocked' ? { tone: 'bad' } : {}) })).filter(part => part.value),
      valueText: `${done} of ${own.length} tested or accepted`,
      note: [count('blocked') ? `${count('blocked')} blocked` : '', count('not-started') ? `${count('not-started')} not started` : ''].filter(Boolean).join(', '),
    }];
  });
  return rows.length ? `<section class="fv-progress" aria-label="Progress"><h2>How far the job is</h2>${stackedBarsHtml(rows, { label: 'Cables and trays by field status', partText: true })}</section>` : '';
}

/** Tags that hold the words, the ones that start with them first. */
export function findItems(items, words) {
  const wanted = key(words);
  const hits = !wanted ? items : items.filter(item => key(`${item.id} ${item.about} ${statusWords(item.status)}`).includes(wanted));
  return [...hits].sort((a, b) => Number(key(b.id).startsWith(wanted)) - Number(key(a.id).startsWith(wanted)));
}

export function itemListHtml(items, words) {
  const hits = findItems(items, words);
  if (!hits.length) return `<li class="fv-pick__none">No tag, equipment or status has “${escapeText(words)}” in it.</li>`;
  return hits.slice(0, MOST_LISTED).map(item => `<li><a class="fv-pick__item" href="#${item.type}=${encodeURIComponent(item.id)}"><strong>${escapeText(item.id)}</strong>
    <span>${escapeText([item.about, item.size].filter(Boolean).join(', '))}</span>${statusBadgeHtml(BADGE[item.status] || 'na', statusWords(item.status))}</a></li>`).join('')
    + (hits.length > MOST_LISTED ? `<li class="fv-pick__none">And ${hits.length - MOST_LISTED} more. Type more of the tag.</li>` : '');
}

export const pickerHtml = items => `<section class="fv-pick" aria-label="Find a cable or tray">
    <label for="fv-search">Find a cable or tray<input type="search" id="fv-search" placeholder="Tag, equipment or status" autocomplete="off"></label>
    <ul class="fv-pick__list" id="fv-pick-list">${itemListHtml(items, '')}</ul>
  </section>`;

export function bindPicker(container, items) {
  const field = container.querySelector('#fv-search');
  const list = container.querySelector('#fv-pick-list');
  field?.addEventListener('input', () => { list.innerHTML = itemListHtml(items, field.value); });
}

const LONGEST_SIDE = 1600;

/** A width and height within the longest side, in the same shape. */
export function photoSize(width, height, longest = LONGEST_SIDE) {
  const share = Math.min(1, longest / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * share)), height: Math.max(1, Math.round(height * share)) };
}

/**
 * A photo that is too large is drawn smaller and stored as a JPEG. Gives the file back when this browser can't do that.
 * @param {File} file @param {number} most bytes
 */
export async function shrinkPhoto(file, most) {
  if (file.size <= most || typeof createImageBitmap !== 'function') return file;
  try {
    const image = await createImageBitmap(file);
    for (const [longest, quality] of [[LONGEST_SIDE, 0.82], [1200, 0.72], [900, 0.6]]) {
      const size = photoSize(image.width, image.height, longest);
      const canvas = Object.assign(document.createElement('canvas'), size);
      canvas.getContext('2d').drawImage(image, 0, 0, size.width, size.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= most) return new File([blob], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' });
    }
  } catch (error) {
    console.warn('The photo could not be made smaller', error);
  }
  return file;
}
