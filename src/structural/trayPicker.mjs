/**
 * "Take the values of a tray": fills a structural page from one tray of the open project and tags each field with
 * its source. With no project, or no trays in it, the list isn't shown and the fields read "Default" until somebody types.
 *
 *   const picker = mountTrayPicker({ host, fieldsFor: tray => ({ 'tray-width': tray.widthIn }), saved: stored?.inputs, onFill: preview });
 *   picker.trayId();   // to save with the inputs
 */
import { getCables, getStudies, getTrays, hasNamedProjectContext, on, STORAGE_KEYS } from '../../dataStore.mjs';
import { missingWeightMessage } from '../../analysis/supportSpan.mjs';
import { missingValue, projectValue } from '../../analysis/valueRecord.mjs';
import { cableOutsideDiameterIn, physicalCableCount } from '../../analysis/conduitFill.mjs';
import { projectTrayLoads, sideDetail, traySideForWind } from '../../analysis/projectTrayLoads.mjs';
import { cablesAssignedToTray, trayUsableDepthIn } from '../../analysis/trayFill.mjs';
import { scheduleHeightFt } from '../../analysis/trayElevation.mjs';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { formatMeasure, onUnitsChange } from '../units/unitLayer.mjs';

/** The cross-section of a tray's cables, and which of them have no diameter. @param {any} tray */
function cableAreaOf(tray) {
  const inside = cablesAssignedToTray(tray, getCables());
  const without = inside.filter(cable => !cableOutsideDiameterIn(cable)).map(cable => cable.tag || cable.name || 'a cable');
  return { count: inside.length, without, areaIn2: inside.reduce((sum, cable) => sum + Math.PI / 4 * (cableOutsideDiameterIn(cable) || 0) ** 2 * physicalCableCount(cable), 0) };
}

/**
 * One tray as value records. Only the two schedules are read, so that no other edit puts a saved result out of date.
 * @param {string} id
 */
function structuralTray(id) {
  const found = id ? projectTrayLoads(getTrays(), getCables()).find(row => row.tray_id === id) : null;
  const nothing = (unit, what, source = 'Raceway Schedule') => missingValue(unit, found ? `No ${what} is entered for ${id}.` : `Pick a tray, or type the ${what}.`, source);
  if (!found) return { found: false, row: null, widthIn: nothing('in', 'width'), cableLoadLbPerFt: nothing('lb/ft', 'weight of the cables', 'Cable Schedule'), weightLbPerFt: nothing('lb/ft', 'weight'), heightFt: nothing('ft', 'height'), sideHeightIn: nothing('in', 'height of its side'), depthIn: nothing('in', 'depth'), cableAreaIn2: nothing('in²', 'area of the cables', 'Cable Schedule') };
  const { load, trayWeight_lbs_ft: own, cableWeight_lbs_ft: cables } = found;
  const counted = `${load.cableCount} cable${load.cableCount === 1 ? '' : 's'} in ${id}.${load.missing.length ? ` ${missingWeightMessage(load)}` : ''}${load.estimated.length ? ` Estimated from its size: ${load.estimated.map(item => item.cable).join(', ')}.` : ''}`;
  const height = scheduleHeightFt(found.tray);
  const depth = trayUsableDepthIn(found.tray);
  const area = cableAreaOf(found.tray);
  const side = traySideForWind(found);
  return {
    found: true, row: found.tray,
    widthIn: found.trayWidth_in === null ? nothing('in', 'inside width') : projectValue(found.trayWidth_in, 'in', 'Raceway Schedule'),
    cableLoadLbPerFt: cables > 0 ? projectValue(Number(cables.toFixed(3)), 'lb/ft', 'Cable Schedule', counted)
      : missingValue('lb/ft', load.missing.length ? missingWeightMessage(load) : `No cable is assigned to ${id} in the Cable Schedule or by a saved route.`, 'Cable Schedule'),
    weightLbPerFt: projectValue(Number((own + cables).toFixed(2)), 'lb/ft', 'Raceway Schedule', `Tray about ${own.toFixed(1)} lb/ft, estimated as a ladder tray. Cables ${cables.toFixed(1)} lb/ft: ${counted}`),
    sideHeightIn: side.height ? projectValue(side.height, 'in', 'Raceway Schedule', sideDetail(side.from, id)) : nothing('in', 'depth'),
    depthIn: depth ? projectValue(depth, 'in', 'Raceway Schedule') : nothing('in', 'depth'),
    cableAreaIn2: area.count && !area.without.length ? projectValue(Number(area.areaIn2.toFixed(3)), 'in²', 'Cable Schedule', `${area.count} cable${area.count === 1 ? '' : 's'} in ${id}.`)
      : missingValue('in²', area.count ? `No outside diameter: ${area.without.slice(0, 5).join(', ')}${area.without.length > 5 ? ` and ${area.without.length - 5} more` : ''}.` : `No cable is assigned to ${id}.`, 'Cable Schedule'),
    heightFt: height === null ? nothing('ft', 'elevation')
      : projectValue(height, 'ft', 'Raceway Schedule', 'The highest end of the tray. It is the height above grade only when the project counts elevations from grade.'),
  };
}

const describeOption = row => [row.trayWidth_in && `${formatMeasure(row.trayWidth_in, 'in')} wide`, `${formatMeasure(row.cableWeight_lbs_ft, 'lb/ft', { digits: 1 })} of cable`, row.load.missing.length ? 'a weight is missing' : ''].filter(Boolean).join(', ');

/** Pages that keep the tray they were filled from. */
const TRAY_PAGES = [['windLoad', 'Wind Load'], ['supportSpan', 'Support Span'], ['seismicBracing', 'Seismic Bracing']];
/** The tray another page took last, so that it needs no second search. @param {any[]} rows */
function trayOfOtherPage(rows) {
  const studies = getStudies() || {};
  const [key, page] = TRAY_PAGES.find(([study]) => rows.some(row => row.tray_id === studies[study]?.inputs?.trayId)) || [];
  return key ? { id: studies[key].inputs.trayId, page } : null;
}

/**
 * @param {{ host: HTMLElement | null, fieldsFor: (tray: any) => Record<string, any>, saved?: any, onFill?: (() => void) | null }} options
 *   `saved` are the inputs of a saved result, which stay as they are until another tray is picked
 */
export function mountTrayPicker({ host, fieldsFor, saved = null, onFill = null }) {
  let chosen = `${saved?.trayId || ''}`;
  const link = linkFieldsToProject({ fields: fieldsFor(structuralTray(chosen)), keep: saved ? 'all' : [], onFill });

  function draw() {
    if (!host) return;
    const rows = hasNamedProjectContext() ? projectTrayLoads(getTrays(), getCables()) : [];
    host.hidden = !rows.length;
    if (!rows.length) { host.replaceChildren(); return; }
    host.innerHTML = `<label for="tray-picker">Take the values of a tray</label>
      <select id="tray-picker" data-study-lifecycle-ignore="true"><option value="">Type them myself</option>${rows.map(row =>
    `<option value="${escapeHtml(row.tray_id)}">${escapeHtml(row.tray_id)}: ${escapeHtml(describeOption(row))}</option>`).join('')}</select>`;
    const select = host.querySelector('select');
    select.value = rows.some(row => row.tray_id === chosen) ? chosen : '';
    const take = id => {
      chosen = id;
      link.update(fieldsFor(structuralTray(chosen)), { force: true });
    };
    select.addEventListener('change', () => { take(select.value); draw(); });
    const other = chosen ? null : trayOfOtherPage(rows);
    if (!other) return;
    const same = document.createElement('button');
    same.type = 'button';
    same.className = 'btn secondary-btn';
    same.textContent = `Take ${other.id}, as on ${other.page}`;
    same.addEventListener('click', () => { take(other.id); draw(); host.querySelector('select').focus(); });
    host.append(same);
  }
  draw();
  onUnitsChange(draw);
  // The schedule changed under the page: the list and what was not typed over follow.
  const refresh = () => { draw(); link.update(fieldsFor(structuralTray(chosen))); };
  [STORAGE_KEYS.trays, STORAGE_KEYS.cables].forEach(key => on(key, refresh));
  return { trayId: () => chosen, link };
}
