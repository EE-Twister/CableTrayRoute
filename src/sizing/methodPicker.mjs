// @ts-check
/** The four installation methods of International Cable Sizing as small pictures. A press picks the method in the list. */
import { cableSection, traySection, trefoil } from '../components/sketchParts.mjs';
import { circle, drawing, line, path, rect, toMarkup } from '../components/svgKit.mjs';

const [WIDTH, HEIGHT] = [132, 84];
const wall = () => [rect(6, 4, 18, HEIGHT - 8, 'sk-soil'), line(24, 4, 24, HEIGHT - 4, 'sk-line')];

/** @type {Record<string, { name: string, parts: () => any[] }>} */
const METHODS = {
  B2: { name: 'In conduit on a wall', parts: () => [wall(), circle(54, 42, 29, 'sk-metal'), circle(54, 42, 25, 'sk-hollow'), cableSection({ cx: 54, cy: 49, r: 17 })] },
  C: { name: 'Clipped to a wall', parts: () => [wall(), cableSection({ cx: 44, cy: 42, r: 19 }), path('M24 20 H44 A22 22 0 0 1 44 64 H24', 'sk-line')] },
  E: { name: 'Multicore cable on a tray', parts: () => [traySection({ x: 18, y: 30, width: 96, depth: 40 }), cableSection({ cx: 66, cy: 52, r: 17 })] },
  F: { name: 'Single cores on a tray', parts: () => [traySection({ x: 18, y: 30, width: 96, depth: 40 }), trefoil({ cx: 66, cy: 53, r: 10 })] },
};

/** @param {string} key a method */
export const methodDrawing = key => drawing({ width: WIDTH, height: HEIGHT, title: METHODS[key].name }, ...METHODS[key].parts());

/** @param {HTMLElement} host @param {HTMLSelectElement} select */
export function mountMethodPicker(host, select) {
  host.className = 'method-picker';
  host.setAttribute('role', 'group');
  host.setAttribute('aria-label', 'Installation method, as pictures');
  host.innerHTML = Object.entries(METHODS).map(([key, { name }]) => `<button type="button" class="method-picker__item" data-method="${key}">
    <span aria-hidden="true">${toMarkup(methodDrawing(key))}</span><span><strong>${key}</strong> ${name}</span></button>`).join('');
  const buttons = [...host.querySelectorAll('button')];
  const mark = () => buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.method === select.value)));
  buttons.forEach(button => button.addEventListener('click', () => {
    if (select.value === button.dataset.method) return;
    select.value = button.dataset.method || '';
    ['input', 'change'].forEach(type => select.dispatchEvent(new Event(type, { bubbles: true })));
  }));
  select.addEventListener('change', mark);
  mark();
}

/**
 * The chosen size beside its neighbors, against the design current.
 * @param {any} result @param {any} params @param {Array<{ size: number, ampacity: number, passes: boolean }>} ladder
 * @returns {import('../components/chartKit.mjs').BarsModel | null}
 */
export function sizeLadderChart(result, params, ladder) {
  if (ladder.length < 2) return null;
  const smallest = ladder.findIndex(item => item.passes);
  const own = ladder.findIndex(item => item.size === result.size);
  const center = own >= 0 ? own : ladder.length - 1;
  // Two sizes on each side, and the smallest one that works, wherever it is.
  const shown = ladder.filter((item, index) => Math.abs(index - center) <= 2 || index === smallest);
  return {
    type: 'bars', title: 'What each size carries here', unit: 'A', digits: 0, series: ['Carries'],
    description: `The design current is ${params.loadAmps} A.`,
    groups: shown.map(item => {
      const words = item.size === result.size && params.checked ? (item.passes ? ', checked, large enough' : ', checked, too small')
        : item === ladder[smallest] ? ', the smallest that works' : '';
      return { label: `${item.size} mm²${words}`, values: [item.ampacity], governs: item.size === result.size };
    }),
    limits: [{ value: params.loadAmps, label: `Design current ${params.loadAmps} A` }],
  };
}
