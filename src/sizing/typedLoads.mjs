/** A short table of loads typed on Demand Schedule, for a sum without a project. It is not stored. */
import { NEC_CATEGORIES } from '../../analysis/demandSchedule.mjs';
import { escapeHtml } from '../htmlUtils.mjs';

export const categoryOptions = chosen => Object.entries(NEC_CATEGORIES)
  .map(([key, { label }]) => `<option value="${key}"${key === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');

const rowHtml = (number, type) => `<tr>
  <td><input type="text" class="typed-name" aria-label="Load ${number}, name" placeholder="Load ${number}"></td>
  <td><select class="typed-type" aria-label="Load ${number}, type">${categoryOptions(type)}</select></td>
  <td><input type="number" class="typed-kva" min="0" step="any" aria-label="Load ${number}, kVA"></td>
  <td><input type="number" class="typed-pf" min="0.1" max="1" step="0.01" value="1" aria-label="Load ${number}, power factor"></td>
  <td><button type="button" class="btn typed-remove" aria-label="Remove load ${number}">Remove</button></td></tr>`;

/** @param {HTMLElement} host @param {() => void} onChange */
export function mountTypedLoads(host, onChange) {
  host.innerHTML = `<table class="results-table typed-loads" aria-label="Loads typed here">
    <thead><tr><th scope="col">Load</th><th scope="col">Type</th><th scope="col">Load (kVA)</th><th scope="col">Power factor</th><th scope="col"><span class="visually-hidden">Remove</span></th></tr></thead><tbody></tbody></table>
    <p><button type="button" class="btn typed-add">Add a load</button></p>`;
  const body = host.querySelector('tbody');
  let count = 0;
  const add = type => { count += 1; body.insertAdjacentHTML('beforeend', rowHtml(count, type)); };
  add('lighting');
  add('receptacle');
  add('motor');
  host.addEventListener('input', onChange);
  host.addEventListener('click', event => {
    const remove = event.target.closest('.typed-remove');
    if (remove) {
      const next = remove.closest('tr').nextElementSibling || remove.closest('tr').previousElementSibling;
      remove.closest('tr').remove();
      (next?.querySelector('.typed-remove') || host.querySelector('.typed-add')).focus();
      onChange();
    } else if (event.target.closest('.typed-add')) {
      add('general');
      body.lastElementChild.querySelector('.typed-name').focus();
    }
  });
  return {
    /** The rows with a load, as Load List rows. What is typed is what the supply delivers, so nothing is added for efficiency. */
    loads: () => [...body.querySelectorAll('tr')].map((row, index) => {
      const read = name => row.querySelector(`.typed-${name}`).value.trim();
      const pf = Number(read('pf')) > 0 && Number(read('pf')) <= 1 ? Number(read('pf')) : 1;
      return { tag: read('name') || `Load ${index + 1}`, loadType: '', necCategory: read('type'), kw: String(Number((Number(read('kva')) * pf).toFixed(4))), powerFactor: String(pf), efficiency: '100', loadFactor: '100', kva: Number(read('kva')) };
    }).filter(load => load.kva > 0).map(({ kva, ...load }) => load),
    /** The first number that can't be right, as [field, message], or null. A row with one would be left out of the sum, or counted at power factor 1. */
    wrong() {
      for (const field of body.querySelectorAll('.typed-kva')) if (field.value.trim() !== '' && !(Number(field.value) >= 0)) return [field, 'The load must be 0 kVA or more. Leave it blank to leave the row out.'];
      for (const field of body.querySelectorAll('.typed-pf')) if (field.value.trim() !== '' && !(Number(field.value) > 0 && Number(field.value) <= 1)) return [field, 'The power factor must be more than 0 and at most 1, such as 0.85.'];
      return null;
    },
    firstField: () => body.querySelector('.typed-kva') || host.querySelector('.typed-add'),
  };
}
