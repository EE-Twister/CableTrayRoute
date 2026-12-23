/** The typed runs of Tray Hardware BOM: a line of fields for each, and what they hold. */
const MOST_RUNS = 12;

const rowHtml = number => `<div class="bend-fields" role="group" aria-label="Run ${number}" data-run="${number}">
    <label>Name<input type="text" id="run-${number}-name" value="Run ${number}" maxlength="24"></label>
    <label>Length (ft)<input type="number" id="run-${number}-length" data-base-unit="ft" min="0" step="any" value=""></label>
    <label>Inside width (in)<input type="number" id="run-${number}-width" data-base-unit="in" min="0" step="any" value=""></label>
    <label>Elbows, 90°<input type="number" id="run-${number}-elbows" min="0" step="1" value="0"></label>
    <label>Tees<input type="number" id="run-${number}-tees" min="0" step="1" value="0"></label>
    <label>Crosses<input type="number" id="run-${number}-crosses" min="0" step="1" value="0"></label>
    <label>Cable weight (lb/ft)<input type="number" id="run-${number}-load" data-base-unit="lb/ft" min="0" step="any" value="" placeholder="optional"></label>
    <label>Cover<select id="run-${number}-cover"><option value="No Cover">No cover</option><option>Ventilated Cover</option><option>Solid Cover</option></select></label>
    <label>Material<select id="run-${number}-material"><option>Steel</option><option>Aluminum</option><option>Stainless Steel</option><option>Fiberglass</option></select></label>
    ${number > 1 ? `<button type="button" class="btn" data-remove-run="${number}" aria-label="Remove run ${number}">Remove</button>` : ''}
  </div>`;

/** @param {{ host: HTMLElement, addButton: HTMLElement, onChange: () => void }} options */
export function mountRunRows({ host, addButton, onChange }) {
  let last = 0;
  const rows = () => [...host.querySelectorAll('[data-run]')];
  function add() {
    last += 1;
    host.insertAdjacentHTML('beforeend', rowHtml(last));
    addButton.disabled = rows().length >= MOST_RUNS;
  }
  add();
  addButton.addEventListener('click', () => { add(); document.getElementById(`run-${last}-length`).focus(); onChange(); });
  host.addEventListener('click', event => {
    const button = event.target.closest('[data-remove-run]');
    if (!button) return;
    button.closest('[data-run]').remove();
    addButton.disabled = false;
    addButton.focus();
    onChange();
  });
  const number = id => { const value = parseFloat(document.getElementById(id).value); return Number.isFinite(value) ? value : null; };
  return {
    /** @returns {any[]} what is typed, a blank as null */
    read: () => rows().map(row => {
      const id = `run-${row.dataset.run}`;
      const text = key => document.getElementById(`${id}-${key}`).value;
      return { id, name: text('name').trim() || `Run ${row.dataset.run}`, length_ft: number(`${id}-length`), width_in: number(`${id}-width`), elbows: number(`${id}-elbows`) ?? 0, tees: number(`${id}-tees`) ?? 0, crosses: number(`${id}-crosses`) ?? 0, load_lb_ft: number(`${id}-load`), cover: text('cover'), material: text('material') };
    }),
  };
}
