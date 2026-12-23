/**
 * Where each page draws its result, for resultFreshness.js. A page that is missing here either
 * calculates while you type, calls recalculateOnInput() itself, or marks its old result itself.
 *
 * regions: ids the result is drawn in. companions: ids hidden with it. noted: companions so far
 * from the result that they need a note of their own. inputs: selector of the
 * element that holds the inputs, the whole page if left out. run: ids of the controls that run
 * it, besides the submit button of a form. ignore: ids of inputs that only change the view.
 * changedBy: ids of buttons that change the result without changing an input.
 * exports: ids to block, on pages that studyLifecycle.js doesn't cover.
 */
const form = (id, more = {}) => [{ inputs: `#${id}`, regions: ['results'], ...more }];
const page = (run, more = {}) => [{ regions: ['results'], run, ...more }];

const RESULT_SCOPES = Object.freeze({
  // Studies with one form and one result.
  'battery.html': form('battery-form'),
  'capacitorbank.html': form('cap-bank-form'),
  'dcshortcircuit.html': form('dc-sc-form'),
  'derinterconnect.html': form('der-study-form', { regions: ['study-results'] }),
  'differentialprotection.html': form('diff-form'),
  'dissimilarmetals.html': form('dissimilar-metals-form'),
  'frequencyscan.html': form('freq-scan-form'),
  'generatorsizing.html': form('gen-sizing-form'),
  'iec60909.html': form('iec60909-form', { regions: ['results-section'], run: ['run-btn'] }),
  'insulationcoordination.html': form('inscoord-form'),
  'lightningprotection.html': form('lp-form'),
  'loadFlow.html': form('loadflow-form', { regions: ['loadflow-output'] }),
  'optimalpowerflow.html': form('opf-form'),
  'probabilisticloadflow.html': form('mc-form'),
  'quasidynamic.html': form('qd-form'),
  'sagtension.html': form('st-form'),
  'substationlayout.html': form('sl-form'),
  'voltageflicker.html': form('flicker-form'),
  'voltagestability.html': form('vs-form'),
  'arcFlash.html': form('arcflash-form', {
    regions: ['arcflash-summary'], companions: ['arcflash-chart', 'arcflash-place', 'arcflash-missing', 'arcflash-results-table'], ignore: ['arcflash-scope'],
  }),
  'shortCircuit.html': form('shortcircuit-form', {
    regions: ['shortcircuit-summary'], companions: ['shortcircuit-freshness', 'shortcircuit-chart', 'shortcircuit-place', 'shortcircuit-results-table'], ignore: ['shortcircuit-scope'],
  }),
  'contingency.html': form('contingency-form', { regions: ['contingency-summary'], companions: ['contingency-tbody'] }),
  'cablethermalenv.html': form('ctenv-form', {
    regions: ['ctenv-waterfalls'], companions: ['ctenv-kpi-grid', 'ctenv-compare-wrap', 'ctenv-timeline-section'], noted: ['ctenv-kpi-grid'], run: ['ctenv-run-btn'],
  }),

  // Studies whose inputs are spread over the page.
  'bessHazard.html': page(['calculate-btn'], { companions: ['warnings-panel'] }),
  'busdust.html': page(['calculate-btn'], { companions: ['warnings-panel'] }),
  'lighting.html': page(['calculate-btn'], { companions: ['warnings-panel'] }),
  'sustainability.html': page(['calculate-btn']),
  'reliability.html': page(['run-btn'], { companions: ['chart-container'], ignore: ['reliability-notes'] }),
  'transientstability.html': page(['calc-btn', 'cct-btn'], { companions: ['plot-container'] }),
  'motorStart.html': page(['run-motors-btn'], {
    regions: ['motorstart-results'], companions: ['motorstart-chart', 'motorstart-readiness'],
  }),
  'cybercompliance.html': page(['run-cyber-study-btn'], {
    inputs: '#cyber-assets', regions: ['cyber-results-body'], companions: ['cyber-summary'], noted: ['cyber-summary'],
  }),
  'hazareaclassification.html': page(['run-study-btn', 'check-equip-btn'], {
    regions: ['area-results', 'equipment-results'], companions: ['warnings-panel'],
  }),

  // Pages with several calculations.
  'ibr.html': [
    { inputs: '#pv-form', regions: ['pv-results'] },
    { inputs: '#bess-form', regions: ['bess-results'] },
    { inputs: '#fault-form', regions: ['fault-results'] },
    { inputs: '#voltvar-form', regions: ['voltvar-results'] },
  ],
  'harmonics.html': [
    { inputs: '#harmonic-max-demand', regions: ['harmonic-network-summary'], run: ['harmonic-network-rerun'] },
    { inputs: '#unbalanced-section', regions: ['unbalanced-results'], run: ['run-unbalanced-btn'], ignore: ['unbalanced-mode-toggle'] },
    { inputs: '#freq-scan-section', regions: ['fs-results'], companions: ['freq-scan-chart'], run: ['fs-run-btn'] },
  ],

  // Tools that are not studies.
  'conduitbend.html': page(['run-btn'], { companions: ['violation-summary', 'pullbox-results'], exports: ['export-btn'] }),
  'conduitfill.html': page(['drawBtn'], { companions: ['svgContainer', 'fill-gauge-container'], exports: ['expandBtn'] }),
  'cabletrayfill.html': page(['drawBtn'], { companions: ['svgContainer'], exports: ['expandBtn'] }),
  'costestimate.html': page(['estimate-btn'], { changedBy: ['reset-pricing-btn'] }),
});

export function getResultScopes(href) {
  const name = String(href || '').split('/').pop().toLowerCase();
  const key = Object.keys(RESULT_SCOPES).find(item => item.toLowerCase() === name);
  return key ? RESULT_SCOPES[key] : [];
}

export const RESULT_SCOPE_PAGES = Object.freeze(Object.keys(RESULT_SCOPES));
