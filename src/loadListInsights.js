/** What stands above the Load List: the answer, demand by source, and sources that name nothing in the project. */
import * as dataStore from '../dataStore.mjs';
import { buildAnswer, countOf, tidyNumber, withUnit } from '../analysis/answerModel.mjs';
import { demandBySource, describeLoadList, unknownSources } from '../analysis/loadSources.mjs';
import { KW_PER_HP } from '../analysis/loadPower.mjs';
import { renderAnswer } from './components/answerStrip.mjs';
import { stackedBarsHtml } from './components/stackedBars.mjs';

const el = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
const key = value => String(value ?? '').trim().toLowerCase();
const readProject = () => ({ equipment: dataStore.getEquipment(), panels: dataStore.getPanels(), components: (dataStore.getOneLine()?.sheets || []).flatMap(sheet => sheet?.components || []) });
let unknownNow = new Set();

/** Whether this load's source was named as unknown when the page was last drawn. */
export const isUnknownSource = load => unknownNow.has(key(load?.source));

/** 25 hp is 18.65 kW: 0.746 kW for each horsepower. */
export const kwFromHorsepower = hp => String(Math.round(Number(hp) * KW_PER_HP * 100) / 100);

/** In the form, kW follows the horsepower until somebody types a kW. */
export function linkHorsepower(hpInput, kwInput) {
  if (!hpInput || !kwInput) return;
  const note = el('small', '', 'field-hint');
  note.hidden = true;
  kwInput.after(note);
  let filled = '';
  hpInput.addEventListener('input', () => {
    if (kwInput.value.trim() && kwInput.value !== filled) return;
    filled = Number(hpInput.value) > 0 ? kwFromHorsepower(hpInput.value) : '';
    kwInput.value = filled;
    note.hidden = !filled;
    note.textContent = filled ? `From ${hpInput.value} hp. Type over it if the nameplate differs.` : '';
  });
  kwInput.addEventListener('input', () => { if (kwInput.value !== filled) note.hidden = true; });
}

/** Feed the loads of an unknown source from a tag that exists. */
function changeSource(from, to) {
  dataStore.setLoads(dataStore.getLoads().map(load => (key(load.source) === key(from) ? { ...load, source: to } : load)));
}

function renderSourceCheck(host, unknown) {
  host.replaceChildren();
  if (!unknown.length) return;
  const box = el('div', '', 'source-check');
  box.append(el('strong', `${countOf(unknown.length, 'sources')} ${unknown.length === 1 ? 'is' : 'are'} not in the Equipment List, the Panel Schedule or the One-Line:`));
  const list = el('ul');
  unknown.forEach(({ source, count, near }) => {
    const item = el('li', `${source}, for ${countOf(count, 'loads')}. `);
    near.forEach(tag => {
      const use = el('button', `Use ${tag}`, 'btn btn-sm');
      use.type = 'button';
      use.addEventListener('click', () => changeSource(source, tag));
      item.append(use);
    });
    const add = el('button', `Add ${source} to the Equipment List`, 'btn btn-sm');
    add.type = 'button';
    add.addEventListener('click', () => { dataStore.addEquipment({ id: source, tag: source, description: '' }); renderLoadInsights({ loads: dataStore.getLoads() }); });
    item.append(add);
    list.append(item);
  });
  box.append(list);
  host.append(box);
}

let latest = { loads: [], showUnknown: () => {} };

export function renderLoadInsights(next) {
  latest = { ...latest, ...next };
  const host = document.getElementById('load-answer');
  const figure = document.getElementById('load-demand-by-source');
  if (!host || !figure) return;
  const { loads, showUnknown } = latest;
  const project = readProject();
  const sources = demandBySource(loads, project);
  const unknown = unknownSources(loads, project);
  unknownNow = new Set(unknown.map(entry => key(entry.source)));
  renderAnswer(host, loads.length ? buildAnswer(describeLoadList(loads, sources, unknown)) : null, { onAction: action => { if (action === 'unknown') showUnknown(); } });
  figure.hidden = !sources.some(entry => entry.total > 0);
  const bars = document.getElementById('load-demand-bars');
  if (bars) {
    bars.innerHTML = figure.hidden ? '' : stackedBarsHtml(sources.map(entry => ({
      label: entry.source,
      parts: [...entry.types].map(([name, value]) => ({ name, value, text: withUnit(value, 'kVA', 1) })),
      limit: entry.capacity, limitText: entry.capacity ? `Carries ${withUnit(entry.capacity, 'kVA', 1)}` : '',
      valueText: `${tidyNumber(entry.total, 1)} kVA`,
      ...(entry.capacity ? { status: entry.total > entry.capacity ? 'fail' : entry.total > entry.capacity * 0.8 ? 'warn' : 'pass', statusText: `${Math.round((entry.total / entry.capacity) * 100)}% of ${withUnit(entry.capacity, 'kVA', 0)}` } : {}),
      note: `${countOf(entry.count, 'loads')}${entry.noPower ? `, ${entry.noPower} without a kW` : ''}`
    })), { label: 'Demand kVA by source, split by load type' });
  }
  const check = document.getElementById('load-source-check');
  if (check) renderSourceCheck(check, unknown);
}
