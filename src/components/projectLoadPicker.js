/**
 * Chooses which loads of the Load List a study serves: a battery, a generator, a panel. It starts with all of them,
 * says so with the sum, and gives the page the ids that are ticked.
 *
 *   const picker = mountLoadPicker({ host, name: 'battery', what: 'this UPS', loads, chosen: saved?.servedLoads?.ids, onChange });
 *   picker.chosen();        // ids, or null for every load, also ones added later
 *   picker.update(loads);   // the Load List changed
 *
 * `loads` are rows of projectLoadRows() with `group`, the panel or source that feeds them.
 */
import { countOf, withUnit } from '../../analysis/answerModel.mjs';
import { escapeHtml } from '../htmlUtils.mjs';

/** @typedef {{ id: string, label: string, kw: number, demandFactor: number, group?: string }} PickableLoad */

export const demandOf = loads => loads.reduce((sum, load) => sum + load.kw * load.demandFactor, 0);

/** "3 of 12 loads in the Load List, 42.5 kW" @param {PickableLoad[]} loads @param {string[] | null} chosen */
export function loadChoiceText(loads, chosen) {
  const picked = chosen ? loads.filter(load => chosen.includes(load.id)) : loads;
  const kw = withUnit(Number(demandOf(picked).toFixed(1)), 'kW');
  if (!picked.length) return 'No load is ticked';
  if (picked.length === loads.length) return `${loads.length === 1 ? 'The only load' : `All ${loads.length} loads`} in the Load List, ${kw}`;
  return `${picked.length} of ${countOf(loads.length, 'loads')} in the Load List, ${kw}`;
}

/**
 * @param {{ host: HTMLElement | null, name: string, what: string, loads: PickableLoad[], chosen?: string[] | null, onChange?: (chosen: string[] | null) => void }} options
 *   `what` is served by the loads: "this UPS". `name` keeps the ids of two pickers apart.
 */
export function mountLoadPicker({ host, name, what, loads, chosen = null, onChange = () => {} }) {
  let rows = loads;
  let picked = chosen ? new Set(chosen) : null;
  const ids = () => (picked ? rows.filter(load => picked?.has(load.id)).map(load => load.id) : null);
  const isPicked = load => !picked || picked.has(load.id);
  if (!host) return { chosen: ids, set() {}, update() {} };
  // The study keeps the choice; as fields the boxes would be put back by their number, on other loads.
  host.setAttribute('data-project-records', '');

  function summarize() {
    const line = host.querySelector('.load-picker__sum');
    if (line) line.textContent = loadChoiceText(rows, ids());
    host.querySelectorAll('.load-picker__group > input').forEach(box => {
      const members = [...box.closest('fieldset').querySelectorAll('.load-picker__load input')];
      const on = members.filter(member => member.checked).length;
      box.checked = on > 0 && on === members.length;
      box.indeterminate = on > 0 && on < members.length;
    });
  }

  function changed() {
    const on = [...host.querySelectorAll('.load-picker__load input')].filter(box => box.checked).map(box => box.value);
    picked = on.length === rows.length ? null : new Set(on);
    summarize();
    onChange(ids());
  }

  function draw() {
    host.hidden = rows.length < 2;
    if (host.hidden) { host.innerHTML = ''; return; }
    const groups = new Map();
    rows.forEach(load => groups.set(load.group || '', [...(groups.get(load.group || '') || []), load]));
    const open = host.querySelector('details')?.open;
    let count = 0;
    host.innerHTML = `<details class="load-picker"${open ? ' open' : ''}>
      <summary>Loads on ${escapeHtml(what)}: <span class="load-picker__sum" role="status"></span></summary>
      <p class="field-hint">Tick only the loads that ${escapeHtml(what)} feeds. The choice is kept with the study.</p>
      <div class="load-picker__groups">${[...groups].map(([group, members], index) => `<fieldset>
        <legend><label class="load-picker__group"><input type="checkbox" id="${name}-loads-group-${index}" data-study-lifecycle-ignore="true"> ${escapeHtml(group ? `Fed from ${group}` : 'No source entered')}</label></legend>
        ${members.map(load => `<label class="load-picker__load"><input type="checkbox" id="${name}-load-${(count += 1)}" value="${escapeHtml(load.id)}"${isPicked(load) ? ' checked' : ''}> ${escapeHtml(load.label)} <span class="load-picker__kw">${escapeHtml(withUnit(Number((load.kw * load.demandFactor).toFixed(1)), 'kW'))}</span></label>`).join('')}
      </fieldset>`).join('')}</div>
    </details>`;
    host.querySelectorAll('.load-picker__group > input').forEach(box => box.addEventListener('change', () => {
      box.closest('fieldset').querySelectorAll('.load-picker__load input').forEach(member => { member.checked = box.checked; });
      changed();
    }));
    host.querySelectorAll('.load-picker__load input').forEach(box => box.addEventListener('change', changed));
    summarize();
  }

  draw();
  return {
    chosen: ids,
    /** @param {string[] | null} next */
    set(next) { picked = next ? new Set(next) : null; draw(); },
    /** @param {PickableLoad[]} next */
    update(next) {
      if (JSON.stringify(next) === JSON.stringify(rows)) return;
      rows = next;
      draw();
    },
  };
}
