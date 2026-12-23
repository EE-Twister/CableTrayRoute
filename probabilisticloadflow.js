import { runMonteCarloLoadFlow, MAX_SAMPLES } from './analysis/probabilisticLoadFlow.mjs';
import { createStudyRunMetadata, evaluateConvergenceCoverage } from './analysis/studyResultReadiness.mjs';
import { getStudyAssessments } from './dataStore.mjs';
import { initStudyApprovalPanel } from './src/components/studyApproval.js';
import { initStudyBasisPanel } from './src/components/studyBasis.js';
import { escapeHtml } from './src/htmlUtils.mjs';
import { studyLifecycleMetadataLines } from './analysis/studyExportMetadata.mjs';
import { renderAnswer } from './src/components/answerStrip.mjs';
import { mountChart } from './src/components/chartKit.mjs';
import { showFieldMessage } from './src/components/fieldMessage.js';
import { mountNetworkStudy, networkAnswer } from './src/network-studies/networkStudyForm.mjs';
import { readNumberField } from './src/network-studies/numberField.mjs';
import { DISTRIBUTIONS, distributionChart, distributionProblems, distributionWords, lossChart, lowestVoltageChart, runWords } from './src/network-studies/chanceViews.mjs';

/** What each choice under "Start from" fills in. Shapes to start from, not data of a site. */
const PRESETS = {
  spread10: { type: 'uniform', min: 0.9, max: 1.1 },
  spread20: { type: 'uniform', min: 0.8, max: 1.2 },
  bell: { type: 'normal', mean: 1, sd: 0.1 },
  measured: { type: 'empirical', values: [0.8, 0.9, 1, 1.1, 1.2] },
};

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyBasisPanel('probabilisticLoadFlow', {
    standard: 'IEEE Std 399-1997 §14 (Load Flow); Borkowska (1974) Probabilistic Load Flow',
    clause: 'Monte Carlo sampling of stochastic load / generation multipliers over the AC load-flow solver',
    formulas: [
      'loadScale ~ loadDist, genScale ~ genDist  — per-scenario multipliers',
      'Pd = Pd_base × loadScale, Pg = Pg_base × genScale',
      'P(violation) = scenarios with any bus outside 0.95–1.05 pu ÷ converged scenarios',
      'Percentiles via linear interpolation on the sorted scenario results',
    ],
    assumptions: [
      'Each scenario solved independently as a single deterministic load flow',
      'Uniform scaling: all loads share loadScale, all generators share genScale',
      'Seeded RNG (mulberry32) — identical seed reproduces identical results',
      'ANSI C84.1 Range A voltage limits: 0.95–1.05 pu',
    ],
    limitations: [
      'No per-bus input distributions (system-wide multipliers only)',
      'No correlation between load and generation distributions',
      'Convergence assumed per scenario; diverged scenarios are excluded from statistics',
    ],
  });

  initStudyApprovalPanel('probabilisticLoadFlow');

  const form = document.getElementById('mc-form');
  const output = document.getElementById('results');
  const exportBtn = document.getElementById('export-csv-btn');
  const field = id => document.getElementById(id);
  const pictures = { load: null, gen: null };

  const numberIn = id => { const text = String(field(id).value).trim(); return text ? Number(text) : NaN; };
  function readDist(prefix) {
    const type = field(`${prefix}-type`).value;
    const dist = { type };
    DISTRIBUTIONS[type].fields.forEach(name => {
      if (name === 'values') dist.values = field(`${prefix}-values`).value.split(/[,;\s]+/).filter(Boolean).map(Number).filter(Number.isFinite);
      else dist[type === 'constant' ? 'value' : name] = numberIn(`${prefix}-${name}`);
    });
    const [low, high] = [numberIn(`${prefix}-clampmin`), numberIn(`${prefix}-clampmax`)];
    if (Number.isFinite(low)) dist.clampMin = low;
    if (Number.isFinite(high)) dist.clampMax = high;
    return dist;
  }

  function writeDist(prefix, dist) {
    if (!dist || !DISTRIBUTIONS[dist.type]) return;
    field(`${prefix}-type`).value = dist.type;
    DISTRIBUTIONS[dist.type].fields.forEach(name => {
      const value = name === 'values' ? dist.values?.join(', ') : dist.type === 'constant' ? dist.value ?? dist.mean : dist[name];
      if (value !== undefined && value !== null) field(`${prefix}-${name}`).value = value;
    });
  }
  const writeCuts = (prefix, dist) => { field(`${prefix}-clampmin`).value = dist?.clampMin ?? ''; field(`${prefix}-clampmax`).value = dist?.clampMax ?? ''; };

  /** The fields of the chosen distribution, its picture and its range in words. */
  function drawDist(prefix) {
    const what = prefix === 'load' ? 'load' : 'generation';
    const type = field(`${prefix}-type`).value;
    document.querySelectorAll(`[data-dist="${prefix}"]`).forEach(group => { group.hidden = !group.dataset.for.split(' ').includes(type); });
    const dist = readDist(prefix);
    field(`${prefix}-words`).textContent = distributionWords(dist, what) || distributionProblems(dist).map(([, text]) => text).join(' ');
    const model = distributionChart(dist, what);
    if (!model) { pictures[prefix]?.destroy(); pictures[prefix] = null; } else if (pictures[prefix]) pictures[prefix].update(model); else pictures[prefix] = mountChart(field(`${prefix}-chart`), model, { table: false });
  }

  ['load', 'gen'].forEach(prefix => {
    field(`${prefix}-type`).innerHTML = Object.entries(DISTRIBUTIONS).map(([type, { name }]) => `<option value="${type}">${escapeHtml(name)}</option>`).join('');
    field(`${prefix}-type`).value = prefix === 'load' ? 'normal' : 'constant';
    field(`${prefix}-fields`).addEventListener('input', event => { if (event.target.id === 'load-preset') return; if (prefix === 'load') field('load-preset').value = 'own'; drawDist(prefix); });
    field(`${prefix}-fields`).addEventListener('change', event => { if (event.target.id !== 'load-preset') drawDist(prefix); });
  });
  field('load-preset').addEventListener('change', () => { writeDist('load', PRESETS[field('load-preset').value]); drawDist('load'); });

  const readOptions = () => {
    const options = {
      baseMVA: readNumberField(field('base-mva'), { above: 0, unit: 'MVA' }),
      samples: readNumberField(field('samples'), { min: 1, max: MAX_SAMPLES, whole: true }),
      seed: readNumberField(field('seed'), { whole: true }),
      loadDist: readDist('load'), genDist: readDist('gen'),
    };
    const wrong = [['load', options.loadDist], ['gen', options.genDist]].flatMap(([prefix, dist]) => distributionProblems(dist).map(([name, text]) => [`${prefix}-${name}`, text]));
    wrong.forEach(([id, text]) => showFieldMessage(field(id), text));
    return wrong.length || Object.values(options).includes(null) ? null : options;
  };

  function show(result, how) {
    const lowest = lowestVoltageChart(result);
    const loss = lossChart(result);
    const words = runWords(result.inputs);
    output.innerHTML = `<h2 id="results-heading">Results</h2><div id="mc-answer"></div>${words ? `<p id="mc-run-words">${escapeHtml(words)}</p>` : ''}
      ${lowest ? `<div id="mc-voltage-chart"></div><p>${escapeHtml(lowest.words)}</p>` : ''}${loss ? '<div id="mc-loss-chart"></div>' : ''}
      <h3>Each bus over all runs</h3>${busTable(result.busStats || [])}
      ${result.warnings?.length ? `<details class="study-more"><summary>Notes from the run</summary><ul>${result.warnings.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul></details>` : ''}`;
    renderAnswer(field('mc-answer'), networkAnswer('probabilisticLoadFlow', result, how));
    if (lowest) mountChart(field('mc-voltage-chart'), lowest.chart, { table: false });
    if (loss) mountChart(field('mc-loss-chart'), loss, { table: false });
  }

  function busTable(buses) {
    const share = value => (value > 0 ? `${(value * 100).toFixed(1)}%` : 'Never');
    const volts = value => (Number.isFinite(value) ? value.toFixed(4) : '–');
    const status = bus => (Math.max(bus.pUnder, bus.pOver) > 0.5 ? 'fail' : Math.max(bus.pUnder, bus.pOver) > 0 ? 'warn' : 'pass');
    const word = { fail: 'Mostly out', warn: 'Sometimes out', pass: 'Always inside' };
    return `<div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Bus</th><th scope="col">Verdict</th><th scope="col">Below 0.95 pu</th><th scope="col">Above 1.05 pu</th><th scope="col">Average (pu)</th>
      <th scope="col">1 run in 20 is below (pu)</th><th scope="col">Lowest (pu)</th><th scope="col">Highest (pu)</th></tr></thead><tbody>${[...buses].sort((a, b) => Math.max(b.pUnder, b.pOver) - Math.max(a.pUnder, a.pOver) || a.min - b.min).map(bus => `<tr><th scope="row">${escapeHtml(bus.label)}</th>
        <td><span class="outage-word" data-status="${status(bus)}">${word[status(bus)]}</span></td><td>${share(bus.pUnder)}</td><td>${share(bus.pOver)}</td><td>${volts(bus.mean)}</td><td>${volts(bus.p05)}</td><td>${volts(bus.min)}</td><td>${volts(bus.max)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  const study = mountNetworkStudy({
    studyKey: 'probabilisticLoadFlow', form, host: field('network-source'), output, exportButton: exportBtn, readOptions, show,
    recordOf: options => ({ inputs: options, options: {} }),
    problem: result => (result?.inputs && result.runMetadata?.valid !== false && Number.isFinite(result.probabilityOfViolation) ? ''
      : 'Too few runs have a solution, so there is no result. Check the network, or narrow the range of the load.'),
    restore({ inputs = {} }) {
      writeDist('load', inputs.loadDist);
      writeDist('gen', inputs.genDist);
      writeCuts('load', inputs.loadDist);
      writeCuts('gen', inputs.genDist);
      if (inputs.samples) field('samples').value = inputs.samples;
      if (Number.isFinite(inputs.seed)) field('seed').value = inputs.seed;
      if (inputs.opts?.baseMVA) field('base-mva').value = inputs.opts.baseMVA;
      const same = Object.entries(PRESETS).find(([, preset]) => Object.entries(preset).every(([key, value]) => String(inputs.loadDist?.[key]) === String(value)));
      field('load-preset').value = same ? same[0] : 'own';
    },
    run({ model, readiness, options: { baseMVA, ...config } }) {
      const result = runMonteCarloLoadFlow(model, config, { baseMVA, balanced: true });
      const coverage = evaluateConvergenceCoverage(result.convergedCount, result.sampleCount, { minimumRatio: 0.95, minimumConverged: Math.min(30, result.sampleCount) });
      result.runMetadata = createStudyRunMetadata('probabilisticLoadFlow', readiness, coverage, { source: 'One-Line Diagram', randomSeed: config.seed });
      if (!coverage.valid) throw new Error(coverage.message);
      result.persisted = true;
      return result;
    },
  });
  drawDist('load');
  drawDist('gen');

  exportBtn.addEventListener('click', () => {
    const result = study.current()?.result;
    if (result) download('probabilistic-load-flow.csv', resultToCsv(result), 'text/csv');
  });

  function resultToCsv(r) {
    const lines = [];
    lines.push('# Probabilistic Load Flow Results');
    lines.push(`# Scenarios,${r.sampleCount},Converged,${r.convergedCount},Seed,${r.inputs.seed}`);
    lines.push(`# P(violation),${(r.probabilityOfViolation * 100).toFixed(2)}%`);
    lines.push(`# Loss kW (mean/p05/p50/p95),${r.lossStats.mean.toFixed(2)},${r.lossStats.p05.toFixed(2)},${r.lossStats.p50.toFixed(2)},${r.lossStats.p95.toFixed(2)}`);
    lines.push(...studyLifecycleMetadataLines(r, { assessment: getStudyAssessments().probabilisticLoadFlow }));
    lines.push('Bus,MeanVm,StdVm,MinVm,P5Vm,MaxVm,P_under_0.95,P_over_1.05');
    r.busStats.forEach(b => {
      lines.push([
        b.label, b.mean.toFixed(5), b.std.toFixed(5), b.min.toFixed(5),
        b.p05.toFixed(5), b.max.toFixed(5),
        (b.pUnder * 100).toFixed(2) + '%', (b.pOver * 100).toFixed(2) + '%',
      ].join(','));
    });
    return lines.join('\n');
  }

  function download(filename, text, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
});
