/** The answer and the plan on the Raceway Schedule. Reads the tables as they stand, so it works without a project too. */
import { buildAnswer, countOf } from '../analysis/answerModel.mjs';
import { buildRacewayPlan, describeRacewayPlan, feet, gapText } from '../analysis/racewayPlan.mjs';
import { renderAnswer } from './components/answerStrip.mjs';
import { racewayPlanNode } from './components/racewayPlan.mjs';
import { drawAtWidth, toMarkup } from './components/svgKit.mjs';

const MOST_LISTED = 8;
const el = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });

/** @param {{ readTables: () => { ductbanks: any[], trays: any[], conduits: any[] }, openRow: (table: string, row: number, field: string) => void }} page */
export function mountRacewayPlan({ readTables, openRow }) {
  const answerHost = document.getElementById('raceway-answer');
  const figure = document.getElementById('raceway-plan');
  const host = document.getElementById('raceway-plan-picture');
  const found = document.getElementById('raceway-plan-findings');
  if (!answerHost || !figure || !host || !found) return { refresh() {} };
  let plan = null;
  const picture = drawAtWidth(host, width => { host.innerHTML = plan?.runs.length ? toMarkup(racewayPlanNode(plan, { width })) : ''; });
  const go = target => {
    const mark = target.closest?.('[data-plan-row]');
    if (!mark) return false;
    const [table, row] = mark.dataset.planRow.split(':');
    openRow(table, Number(row), 'start_x');
    return true;
  };
  host.addEventListener('click', event => go(event.target));
  host.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && go(event.target)) event.preventDefault(); });

  const listed = () => [
    ...plan.gaps.map((gap, index) => ({ mark: String(index + 1), text: gapText(gap), row: gap.run, field: `${gap.end}_x` })),
    ...plan.zero.map(row => ({ mark: '', text: `${row.tag} starts and ends at the same point`, row, field: 'end_x' })),
    ...plan.missing.map(row => ({ mark: '', text: `${row.tag} has no ${row.missing.length === 6 ? 'start or end point' : row.missing.length === 1 ? 'value for one of its points' : 'complete points'}`, row, field: row.missing[0] })),
  ];
  const drawFindings = () => {
    const items = listed();
    found.replaceChildren(...items.slice(0, MOST_LISTED).map(({ mark, text, row, field }) => {
      const item = el('li');
      if (mark) item.append(el('span', mark, 'rw-finding__mark'));
      const button = el('button', `Go to ${row.tag}`, 'btn btn-sm');
      button.type = 'button';
      button.addEventListener('click', () => openRow(row.table, row.row, field));
      item.append(el('span', `${text}. `), button);
      return item;
    }));
    if (items.length > MOST_LISTED) found.append(el('li', `And ${items.length - MOST_LISTED} more. Use Missing Geometry above the tables to see them.`));
  };

  let last = '';
  return {
    refresh() {
      const tables = readTables();
      const next = buildRacewayPlan(tables);
      const key = JSON.stringify([next.runs, next.zero, next.missing]);
      if (key === last) return;
      last = key;
      plan = next;
      const says = describeRacewayPlan(plan);
      renderAnswer(answerHost, says ? buildAnswer(says) : null);
      figure.hidden = !plan.total;
      drawFindings();
      picture.redraw();
    }
  };
}

/** The length of the run that is being typed in the Add form. */
export function showTypedLength(form) {
  const names = ['start_x', 'start_y', 'start_z', 'end_x', 'end_y', 'end_z'];
  const fields = names.map(name => form?.elements?.[name]);
  if (fields.some(field => !field)) return;
  const note = el('p', '', 'field-hint raceway-typed-length');
  note.setAttribute('role', 'status');
  note.dataset.unitsText = 'ft';
  fields[5].closest('label').after(note);
  const show = () => {
    const values = fields.map(field => (field.value.trim() === '' ? NaN : Number(field.value)));
    const blank = values.filter(value => !Number.isFinite(value)).length;
    const length = Math.hypot(values[3] - values[0], values[4] - values[1], values[5] - values[2]);
    const text = blank ? (blank === 6 ? 'Enter where it starts and ends, as X, Y and Z from one origin.' : `${countOf(blank, 'values')} to go for the length.`)
      : length === 0 ? 'It starts and ends at the same point, so it has no length.'
        : `This run is ${feet(length)} long${Math.abs(values[5] - values[2]) > 0 ? ` and ${values[5] > values[2] ? 'rises' : 'falls'} ${feet(Math.abs(values[5] - values[2]))}` : ''}.`;
    if (note.textContent !== text) note.textContent = text;
  };
  fields.forEach(field => field.addEventListener('input', show));
  show();
}
