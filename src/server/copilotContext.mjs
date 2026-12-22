/**
 * Project data for the AI Copilot prompt.
 *
 * Cables, trays and violations go in as tables of the fields that questions are
 * asked about, not as whole records, so many more rows fit. When rows still
 * have to be left out, the prompt says how many, so the model does not present
 * a partial list as the whole project, and the reply reports it to the page.
 */
import { cableLengthFt } from '../../utils/cableLength.mjs';

/** Characters of project data in one prompt, about 15,000 tokens. */
export const COPILOT_CONTEXT_MAX_CHARS = 48_000;
const MAX_CELL_CHARS = 80;

const first = (row, ...keys) => {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return '';
};

const TABLES = [
  {
    key: 'cables',
    title: 'Cables',
    columns: {
      tag: row => first(row, 'tag', 'id', 'name'),
      from: row => first(row, 'from_tag', 'from'),
      to: row => first(row, 'to_tag', 'to'),
      type: row => first(row, 'cable_type', 'type'),
      conductors: row => first(row, 'conductors'),
      size: row => first(row, 'conductor_size', 'size'),
      material: row => first(row, 'conductor_material', 'material'),
      parallel: row => first(row, 'parallel_count'),
      insulation: row => first(row, 'insulation_type'),
      operating_V: row => first(row, 'operating_voltage', 'voltage'),
      cable_rating_V: row => first(row, 'cable_rating'),
      est_load_A: row => first(row, 'est_load'),
      load_flow_A: row => first(row, 'load_flow_current'),
      ocpd_A: row => first(row, 'ocpd_rating'),
      ampacity_A: row => first(row, 'calc_ampacity', 'ampacity'),
      length_ft: row => cableLengthFt(row) || '',
      voltage_drop_pct: row => first(row, 'voltage_drop_pct'),
      raceways: row => first(row, 'raceway_ids', 'trayId'),
      group: row => first(row, 'allowed_cable_group'),
      sizing_warning: row => first(row, 'sizing_warning'),
      service: row => first(row, 'service_description'),
    },
  },
  {
    key: 'trays',
    title: 'Trays',
    columns: {
      id: row => first(row, 'tray_id', 'id'),
      type: row => first(row, 'tray_type', 'type', 'shape'),
      width_in: row => first(row, 'inside_width', 'width'),
      depth_in: row => first(row, 'tray_depth', 'height', 'depth'),
      material: row => first(row, 'material'),
      group: row => first(row, 'allowed_cable_group'),
      fill: row => first(row, 'current_fill', 'fill'),
      capacity: row => first(row, 'capacity'),
      utilization: row => first(row, 'utilization'),
      start_xyz_ft: row => point(row, 'start'),
      end_xyz_ft: row => point(row, 'end'),
    },
  },
  {
    key: 'violations',
    title: 'Violations',
    columns: {
      rule: row => first(row, 'rule', 'code'),
      severity: row => first(row, 'severity'),
      message: row => first(row, 'message'),
      tray: row => first(row, 'trayId'),
      cable: row => first(row, 'cableId'),
    },
  },
];

function point(row, end) {
  const values = ['x', 'y', 'z'].map(axis => row[`${end}_${axis}`]);
  return values.some(value => value !== undefined && value !== null && value !== '') ? values.map(value => value ?? '').join(' ') : '';
}

/** One table cell: a short single line with no column separator in it. */
function cell(value) {
  let text = value;
  if (Array.isArray(value)) text = value.join(' ');
  else if (value && typeof value === 'object') text = JSON.stringify(value);
  text = String(text).replace(/[\s|]+/g, ' ').trim();
  return text.length > MAX_CELL_CHARS ? `${text.slice(0, MAX_CELL_CHARS - 1)}…` : text;
}

function buildTable(definition, rows) {
  const values = rows.map(row => Object.fromEntries(
    Object.entries(definition.columns).map(([name, read]) => [name, cell(read(row))]),
  ));
  // A column that is empty for every row says nothing and costs space.
  const columns = Object.keys(definition.columns).filter(name => values.some(row => row[name] !== ''));
  return { header: columns.join('|'), lines: values.map(row => columns.map(name => row[name]).join('|')) };
}

/**
 * @param {any} projectData `{ cables, trays, violations, totals }` from the page.
 *   `totals` holds the project's row counts when the page left rows out.
 * @param {number} [maxChars]
 * @returns {{ text: string, sent: Record<string, { sent: number, total: number }>, truncated: boolean }}
 */
export function buildCopilotContext(projectData, maxChars = COPILOT_CONTEXT_MAX_CHARS) {
  const source = projectData && typeof projectData === 'object' ? projectData : {};
  const tables = TABLES.map(definition => {
    const rows = (Array.isArray(source[definition.key]) ? source[definition.key] : [])
      .filter(row => row && typeof row === 'object' && !Array.isArray(row));
    const claimed = Number(source.totals?.[definition.key]);
    return {
      definition,
      total: Math.max(rows.length, Number.isSafeInteger(claimed) ? claimed : 0),
      given: Array.isArray(source[definition.key]),
      ...buildTable(definition, rows),
      sent: 0,
    };
  });

  // Room for the titles, notes and headers, then share the rest: each table may
  // use an equal part, and what a small table leaves over goes to the others.
  let room = maxChars - tables.reduce((sum, table) => sum + table.header.length + 200, 0);
  const open = tables.filter(table => table.lines.length)
    .sort((a, b) => totalChars(a) - totalChars(b));
  open.forEach((table, index) => {
    let share = Math.max(0, Math.floor(room / (open.length - index)));
    for (const line of table.lines) {
      if (line.length + 1 > share) break;
      share -= line.length + 1;
      room -= line.length + 1;
      table.sent += 1;
    }
  });

  const text = tables.filter(table => table.given || table.total).map(table => {
    const { title } = table.definition;
    if (!table.total) return `${title}: none in this project.`;
    const heading = table.sent < table.total
      ? `${title}: the first ${table.sent} of ${table.total} rows. The other ${table.total - table.sent} did not fit and are NOT shown.`
      : `${title}: all ${table.total} rows.`;
    return [heading, table.header, ...table.lines.slice(0, table.sent)].join('\n');
  }).join('\n\n');

  return {
    text: text || 'No project data was sent.',
    sent: Object.fromEntries(tables.map(table => [table.definition.key, { sent: table.sent, total: table.total }])),
    truncated: tables.some(table => table.sent < table.total),
  };
}

function totalChars(table) {
  return table.lines.reduce((sum, line) => sum + line.length + 1, 0);
}
