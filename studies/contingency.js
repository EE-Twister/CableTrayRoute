import { runContingency } from '../analysis/contingency.mjs';
import { buildLoadFlowModel } from '../analysis/loadFlowModel.js';
import {
  createStudyRunMetadata,
  evaluateConvergenceCoverage,
  validatePowerFlowStudyModel
} from '../analysis/studyResultReadiness.mjs';
import { getCables, getOneLine, getSiteData, getStudyProvenance, getStudyAssessments, captureStudyRunContext, saveStudyResult } from '../dataStore.mjs';
import { siteValue } from '../analysis/siteData.mjs';
import { resolveSystemFrequencyHz } from '../analysis/systemFrequency.mjs';
import { studyLifecycleMetadataLines } from '../analysis/studyExportMetadata.mjs';
import { renderAnswer } from '../src/components/answerStrip.mjs';
import { showFieldMessage } from '../src/components/fieldMessage.js';
import { outageGrid, outageTableHtml } from '../src/network-studies/contingencyView.mjs';
import { mountNetworkStudy, networkAnswer } from '../src/network-studies/networkStudyForm.mjs';
import { readNumberField } from '../src/network-studies/numberField.mjs';
import { drawnComponents } from '../src/network-studies/shownProject.mjs';

/** The frequency the generators are checked at: the site data's, then the drawing's, then 60 Hz. */
const projectFrequencyHz = () => resolveSystemFrequencyHz(drawnComponents(), { siteFrequencyHz: siteValue(getSiteData(), 'frequencyHz') });

/** The study of one network, with its limits and how it was checked. It saves nothing. */
export function studyContingency(model, readiness, opts = {}) {
  const results = runContingency(model, opts);
  const baseCoverage = evaluateConvergenceCoverage(results.baseCase?.converged ? 1 : 0, 1, { minimumRatio: 1 });
  const valid = baseCoverage.valid && results.contingencies.length > 0;
  results.criteria = { voltageMinPu: opts.voltageMinPu ?? 0.95, voltageMaxPu: opts.voltageMaxPu ?? 1.05, overloadThresholdPct: opts.overloadThresholdPct ?? 100 };
  results.runMetadata = createStudyRunMetadata('contingency', readiness, baseCoverage, {
    source: 'One-Line Diagram',
    contingencyCount: results.contingencies.length,
    valid
  });
  results.persisted = valid;
  return results;
}

/**
 * Run N-1 contingency analysis and store results.
 * @param {object} [options]
 * @param {number} [options.voltageMinPu=0.95]
 * @param {number} [options.voltageMaxPu=1.05]
 * @param {number} [options.overloadThresholdPct=100]
 * @param {number} [options.baseMVA=100]
 * @param {number} [options.systemFrequency] the project's frequency if left out
 * @returns {object} contingency results
 */
export function runContingencyStudy(options = {}, inputModel = null, inputReadiness = null) {
  const opts = { systemFrequency: projectFrequencyHz(), ...options };
  const model = inputModel || buildLoadFlowModel(getOneLine(), { cables: getCables() });
  const readiness = inputReadiness || validatePowerFlowStudyModel(model);
  if (!readiness.ready) {
    return {
      persisted: false,
      valid: false,
      errors: readiness.errors,
      baseCase: { converged: false },
      contingencies: [],
      summary: { totalBranches: 0, criticalContingencies: 0, totalViolations: 0, transientlyUnstable: 0 },
      runMetadata: createStudyRunMetadata(
        'contingency',
        readiness,
        evaluateConvergenceCoverage(0, 1, { minimumRatio: 1 })
      )
    };
  }

  const runContext = captureStudyRunContext('contingency', {
    inputs: opts,
    options: opts,
    assumptions: ['N-1 branch outage screening uses the validated base-case load-flow model.'],
    warnings: readiness.warnings,
  });
  const results = studyContingency(model, readiness, opts);
  if (!results.persisted) return results;
  saveStudyResult('contingency', results, runContext);
  return results;
}

// The page
if (typeof document !== 'undefined') {
  const form = document.getElementById('contingency-form');
  const output = document.getElementById('contingency-output');
  const exportBtn = document.getElementById('export-contingency-btn');
  const field = name => form.elements.namedItem(name);

  const readOptions = () => {
    const stability = field('checkTransientStability').checked;
    const options = {
      baseMVA: readNumberField(field('baseMVA'), { above: 0, unit: 'MVA' }),
      voltageMinPu: readNumberField(field('voltageMin'), { min: 0.5, max: 1, unit: 'pu' }),
      voltageMaxPu: readNumberField(field('voltageMax'), { min: 1, max: 1.5, unit: 'pu' }),
      overloadThresholdPct: readNumberField(field('overloadPct'), { above: 0, unit: '%' }),
      checkTransientStability: stability,
      systemFrequency: projectFrequencyHz(),
      // Without the stability check these two are not used, so a slip there doesn't stop the run.
      generatorInertiaH: stability ? readNumberField(field('generatorInertiaH'), { min: 1, max: 20, unit: 's' }) : Number(field('generatorInertiaH').value) || 5,
      faultClearingTime_s: stability ? readNumberField(field('faultClearingTime_s'), { min: 0.02, max: 1, unit: 's' }) : Number(field('faultClearingTime_s').value) || 0.1,
    };
    return Object.values(options).includes(null) ? null : options;
  };

  const problem = result => (result?.persisted === true && result.contingencies?.length ? ''
    : !result?.baseCase?.converged ? 'The load flow with nothing out has no solution, so no outage could be checked.'
      : 'There is no branch to take out. A cable that ends at one load isn’t taken out, because that only takes its own load off.');

  const show = (result, how) => {
    const grid = outageTableHtml(outageGrid(result));
    output.innerHTML = `<div id="contingency-answer"></div><h3>Which outage takes which load</h3><p class="field-hint">${grid.note} The outage that takes off most load is on top.</p>
      <div class="table-scroll"><table class="contingency-table"><thead>${grid.head}</thead><tbody id="contingency-tbody">${grid.body}</tbody></table></div>`;
    renderAnswer(document.getElementById('contingency-answer'), networkAnswer('contingency', result, how));
  };

  if (form && output) {
    const savedOptions = getStudyProvenance()?.contingency?.optionsSnapshot;
    if (savedOptions && typeof savedOptions === 'object') {
      const names = { baseMVA: 'baseMVA', voltageMin: 'voltageMinPu', voltageMax: 'voltageMaxPu', overloadPct: 'overloadThresholdPct', generatorInertiaH: 'generatorInertiaH', faultClearingTime_s: 'faultClearingTime_s' };
      Object.entries(names).forEach(([name, key]) => { if (savedOptions[key] !== null && savedOptions[key] !== undefined) field(name).value = savedOptions[key]; });
      field('checkTransientStability').checked = savedOptions.checkTransientStability === true;
    }
    const inertia = document.getElementById('contingency-stability');
    const showStability = () => {
      inertia.hidden = !field('checkTransientStability').checked;
      const hz = projectFrequencyHz();
      document.getElementById('fct-hint').textContent = `The project runs at ${hz} Hz, so 0.1 s is ${hz / 10} cycles. Change the frequency in the site data.`;
    };
    field('checkTransientStability').addEventListener('change', showStability);
    showStability();

    const study = mountNetworkStudy({
      studyKey: 'contingency', form, host: document.getElementById('network-source'), output, exportButton: exportBtn, live: true,
      readOptions, problem, show,
      run({ model, readiness, options }) {
        if (options.voltageMinPu >= options.voltageMaxPu) { showFieldMessage(field('voltageMin'), 'Enter a lowest voltage below the highest one.'); throw new Error('The lowest voltage has to be below the highest one.'); }
        return studyContingency(model, readiness, options);
      },
    });

    exportBtn.addEventListener('click', () => {
      const result = study.current()?.result;
      if (!result) return;
      const rows = ['branch,type,converged,critical,violations'];
      result.contingencies.forEach(item => {
        const violations = item.violations.map(entry => `${entry.type}: ${entry.element} ${entry.value}`).join('; ');
        const values = [item.branchName, item.branchType, item.converged, item.critical, violations]
          .map(value => `"${String(value ?? '').replace(/"/g, '""')}"`);
        rows.push(values.join(','));
      });
      rows.push(...studyLifecycleMetadataLines(result, { assessment: getStudyAssessments().contingency }));
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
      anchor.download = 'contingency-results.csv';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 0);
    });
  }
}
