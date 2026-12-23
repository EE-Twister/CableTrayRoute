/** The study pages that work with no project open, for oneOffPages.test.mjs and oneOffChangedInputs.test.mjs. */
import fs from 'node:fs';

const rows = (page, selector, values) => {
  const fields = page.document.querySelectorAll(selector);
  values.forEach((value, index) => { fields[index].value = value; });
};

/** page: what to press, the study it runs, and anything a blank page needs typed first. */
export const PAGES = {
  battery: { press: '#battery-form', key: 'batterySizing', type: { 'runtime-hours': '3' } },
  bessHazard: { press: '#calculate-btn', key: 'bessHazard', type: { 'volume-m3': '65' } },
  busdust: { press: '#calculate-btn', key: 'busDuctSizing' },
  cablethermalenv: { press: '#ctenv-run-btn', key: 'cableThermalEnvironment' },
  capacitorbank: { press: '#cap-bank-form', key: 'capacitorBank' },
  cathodicprotection: { press: '#cp-form', key: 'cathodicProtection' },
  conduitbend: { press: '#run-btn', key: 'conduitBendSchedule', start: page => { const field = page.document.querySelector('.bend-dim'); field.value = '6'; ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true }))); } },
  cybercompliance: {
    press: '#run-cyber-study-btn', key: 'cyberCompliance',
    start: page => { page.byId('add-cyber-asset-btn').click(); rows(page, '#cyber-assets tbody input[type="text"],#cyber-assets tbody input:not([type])', ['RELAY-1']); }
  },
  dcshortcircuit: { press: '#dc-sc-form', key: 'dcShortCircuit', type: { 'cable-resistance': '7' } },
  derinterconnect: { press: '#der-study-form', key: 'derInterconnect' },
  differentialprotection: { press: '#diff-form', key: 'differentialProtection' },
  dissimilarmetals: { press: '#dissimilar-metals-form', key: 'dissimilarMetals' },
  frequencyscan: { press: '#freq-scan-form', key: 'frequencyScan' },
  generatorsizing: {
    press: '#gen-sizing-form', key: 'generatorSizing',
    start: page => { page.byId('add-load-btn').click(); rows(page, '.load-kw', ['250', '80']); }
  },
  harmonics: { press: '#fs-run-btn', key: 'harmonicScan' },
  hazareaclassification: { press: '#run-study-btn', key: 'hazAreaClassification', start: page => page.byId('haz-example-btn').click() },
  heattracesizing: { press: '#heat-trace-form', key: 'heatTraceSizing' },
  ibr: { press: '#bess-form', key: 'ibr', start: page => page.byId('btn-bess').click() },
  iec60287: { press: '#iec60287-form', key: 'iec60287' },
  insulationcoordination: { press: '#inscoord-form', key: 'insulationCoordination' },
  lighting: { press: '#calculate-btn', key: 'lighting' },
  lightningprotection: { press: '#lp-form', key: 'lightningProtection' },
  motorStart: {
    press: '#run-motors-btn', key: 'motorStart',
    start: page => { [['.motor-hp', '100'], ['.motor-volts', '480'], ['.motor-r', '0.01'], ['.motor-x', '0.05'], ['.motor-inertia', '3']].forEach(([field, value]) => rows(page, `#motor-inputs ${field}`, [value])); }
  },
  optimalpowerflow: { press: '#opf-form', key: 'optimalPowerFlow' },
  sagtension: { press: '#st-form', key: 'sagTension' },
  seismicBracing: { press: '#calcBtn', key: 'seismicBracing', type: { sds: '1.0', sd1: '0.6', wpPerFt: '30' } },
  structuralcombinations: { press: '#calc-btn', key: 'structuralCombinations', type: { 'tray-weight': '8', 'cable-weight': '22', 'wind-speed': '115', sds: '1.0', sd1: '0.6', 'span-length': '10' } },
  substationlayout: {
    press: '#sl-form', key: 'substationLayout',
    start: page => { page.byId('load-sample-btn').click(); const kv = page.document.querySelector('.e-kv'); kv.value = '115'; ['input', 'change'].forEach(type => kv.dispatchEvent(new Event(type, { bubbles: true }))); },
  },
  supportspan: { press: '#calcBtn', key: 'supportSpan', type: { cableWeightPerFt: '40', 'planned-span': '12' } },
  sustainability: { press: '#calculate-btn', key: 'sustainabilityFootprint' },
  transientstability: { press: '#calc-btn', key: 'transientStability' },
  voltageflicker: { press: '#flicker-form', key: 'voltageFlicker', type: { 'system-kva': '20000' } },
  voltagestability: { press: '#vs-form', key: 'voltageStability' },
  windload: { press: '#calc-btn', key: 'windLoad', type: { 'wind-speed': '115' } }
};

/** What openBlankPage needs to open one of them. */
export function pageEntry(name) {
  const [, script] = fs.readFileSync(new URL('../../rollup.config.cjs', import.meta.url), 'utf8').match(new RegExp(`\\b${name}: '([^']+)'`));
  // The few pages that keep track of unsaved typing load this before their own script.
  const tracked = /src="dirtyTracker\.js"/.test(fs.readFileSync(new URL(`../../${name}.html`, import.meta.url), 'utf8'));
  // Optimal Route's own code is a script of its page, beside the bundle.
  return { html: `${name}.html`, scripts: [...(tracked ? ['dirtyTracker.js'] : []), ...(name === 'optimalRoute' ? ['app.mjs'] : []), script] };
}
