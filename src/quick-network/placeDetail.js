/** A closer look at one place of a study: a list to choose it from, and whatever the page draws for it. */
import { escapeHtml } from '../htmlSafety.mjs';

/**
 * @param {{ host: any, title: string, label: string, draw: (entry: any, body: any) => void }} options
 * @returns {{ show: (places: Array<{ value: string, label: string, entry: any }>) => void }} the first place is chosen, unless another one was
 */
export function mountPlaceDetail({ host, title, label, draw }) {
  const id = `${host.id}-choice`;
  host.innerHTML = `<div class="quick-place__head"><h3 class="study-chart__title">${escapeHtml(title)}</h3><label for="${id}">${escapeHtml(label)}<select id="${id}"></select></label></div><div class="quick-place__body"></div>`;
  const select = host.querySelector('select');
  const body = host.querySelector('.quick-place__body');
  let shown = [];
  const drawChosen = () => { const place = shown.find(item => item.value === select.value); if (place) draw(place.entry, body); };
  select.addEventListener('change', event => { event.stopPropagation(); drawChosen(); });
  return {
    show(places) {
      const before = select.value;
      shown = places;
      host.hidden = !places.length;
      select.innerHTML = places.map(place => `<option value="${escapeHtml(place.value)}">${escapeHtml(place.label)}</option>`).join('');
      if (places.some(place => place.value === before)) select.value = before;
      else if (places.length) select.value = places[0].value;
      drawChosen();
    },
  };
}
