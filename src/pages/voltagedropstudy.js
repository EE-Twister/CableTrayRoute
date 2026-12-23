import { barChartHtml, stackedBarHtml, statusBadgeHtml, statusLegendHtml, voltageDropBarRows } from '../components/resultViz.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { runVoltageDropStudy } from '../../analysis/voltageDropStudy.mjs';
import { COLUMN_NAMES } from '../../analysis/cableRacewayMaterial.mjs';
import { voltageDropLimits } from '../../analysis/designLimits.mjs';
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import '../../analysis/answers/sizing.mjs';
import { nothingChecked, withUnit } from '../../analysis/answerModel.mjs';
import { cableGaps, cableScheduleLink } from '../../analysis/answers/voltageDropAnswer.mjs';
import { mountVoltagePath } from '../voltage-drop/pathPanel.mjs';
import { limitRecord, metalName } from '../voltage-drop/inputRecords.mjs';
import { valueSourceTagHtml } from '../components/valueSourceTag.js';
import {
  getCables,
  getConduits,
  getDesignBasis,
  getDuctbanks,
  getLoads,
  getOneLine,
  getStudies,
  getTrays,
  setCables,
  captureStudyRunContext,
  saveStudyResult,
  getStudyProvenance,
  getStudyAssessment,
  getStudyAssessments,
  getProjectInputFingerprint,
} from '../../dataStore.mjs';
import {
  createStudyRunMetadata,
  fingerprintStudySource,
  isStudyResultStale,
  staleResultWords,
} from '../../analysis/studyResultReadiness.mjs';
import { savedLoadFlow } from '../../analysis/savedStudyValues.mjs';
import { downloadCSV } from '../../reports/reporting.mjs';
import { applyConductorRecommendations } from '../../analysis/egcSizing.mjs';
import { studyExportMetadata } from '../../analysis/studyExportMetadata.mjs';
import { openModal, renderModalHtml, showAlertModal } from '../components/modal.js';
import { mountTypedCables } from '../voltage-drop/typedCables.js';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const runBtn = document.getElementById('run-btn');
  const exportBtn = document.getElementById('export-btn');
  const applyBtn = document.getElementById('apply-recommendations-btn');
  const resultsEl = document.getElementById('results');
  const summaryEl = document.getElementById('summary');
  const readinessEl = document.getElementById('voltage-drop-readiness');
  let lastStudy = null;
  let lastStudyStale = false;
  const pathPanel = mountVoltagePath(document.getElementById('voltage-path'));

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function currentSource() {
    const studies = getStudies();
    const provenance = getStudyProvenance()?.loadFlow || {};
    const { result: loadFlow, reason: loadFlowReason } = savedLoadFlow(studies, { loadFlow: getStudyAssessment('loadFlow') });
    const source = {
      cables: getCables(),
      loads: getLoads(),
      loadFlow,
      studyProvenance: provenance,
      inputHash: getProjectInputFingerprint(),
    };
    return {
      ...source,
      loadFlowReason,
      sourceFingerprint: fingerprintStudySource(source),
    };
  }

  function setReadiness(kind, title, message, details = '') {
    if (!readinessEl) return;
    readinessEl.innerHTML = `
      <div class="result-card result-${kind}">
        <strong>${esc(title)}</strong>
        <p>${esc(message)}</p>
        ${details ? `<p class="field-hint">${esc(details)}</p>` : ''}
      </div>`;
  }

  /** A result with cables left out can be exported too: it says how many, and marks each of them. */
  function resultUsable(study) {
    return study?.summary?.evaluated > 0 && !lastStudyStale;
  }

  function updateActions() {
    const usable = resultUsable(lastStudy);
    exportBtn.disabled = !usable;
    const selected = resultsEl.querySelectorAll('.vd-recommendation-check:checked').length;
    applyBtn.disabled = selected === 0;
  }

  const savedFreshness = () => getStudyAssessment('voltageDropStudy')?.freshness || 'unknown';

  function projectComponents() {
    return (getOneLine()?.sheets || []).flatMap(sheet => (Array.isArray(sheet?.components) ? sheet.components : []));
  }

  function goToSizes() {
    const first = resultsEl.querySelector('.vd-recommendation-check');
    first?.scrollIntoView({ block: 'center' });
    first?.focus();
  }

  function renderSummary(study) {
    const { summary, sourceCounts = {} } = study;
    // The run that was just made has nothing newer to be held against.
    const assessment = lastStudyStale ? { ...getStudyAssessment('voltageDropStudy'), freshness: savedFreshness() === 'unknown' ? 'unknown' : 'stale' } : null;
    summaryEl.hidden = false;
    summaryEl.innerHTML = `<div id="voltage-drop-answer"></div>
      ${stackedBarHtml([
        { label: 'Within the limit', count: summary.pass, status: lastStudyStale ? 'na' : 'pass' },
        { label: 'Near the limit', count: summary.warn, status: lastStudyStale ? 'na' : 'warn' },
        { label: 'Above the limit', count: summary.fail, status: lastStudyStale ? 'na' : 'fail' },
        { label: 'Not checked', count: summary.notEvaluated, status: 'na' },
      ], { ariaLabel: lastStudyStale ? 'Cables by result in the last run' : 'Cables by result' })}
      <p class="field-hint">Limit for one cable: ${esc(withUnit(limitRecord(study).value, '%'))} ${valueSourceTagHtml(limitRecord(study))}
        Currents: ${Object.entries(sourceCounts).map(([source, count]) => `${count} ${source === 'missing' ? 'missing' : `from ${esc(source)}`}`).join(', ') || 'none'}.</p>`;
    renderAnswer(document.getElementById('voltage-drop-answer'), describeStudyAnswer('voltageDropStudy', study, { assessment }), {
      onAction: action => { if (action === 'sizes') goToSizes(); },
    });
  }

  function statusClass(status) {
    if (lastStudyStale) return '';
    if (status === 'fail') return 'row-fail';
    if (status === 'warn') return 'row-warn';
    return '';
  }

  /** What stands in place of Pass or Fail on a result that no longer belongs to the project. */
  const staleWord = () => (!lastStudyStale ? '' : savedFreshness() === 'unknown' ? 'Not confirmed' : 'Out of date');
  const badge = status => staleWord() && status !== 'not-evaluated' ? statusBadgeHtml('na', staleWord()) : statusBadgeHtml(status === 'not-evaluated' ? 'na' : status, status === 'not-evaluated' ? 'Not checked' : undefined);

  function barRows(results) {
    return [
      ...voltageDropBarRows(results, { stale: staleWord() }),
      ...results.filter(result => !result.evaluated).map(result => ({ label: result.tag, value: null, missing: true, status: 'na', note: `Not checked: ${cableGaps(result).join(', ')}` })),
    ];
  }

  /** The Table 9 column behind the drop. A result saved before it was kept has none. */
  function conduitCell({ conduit }) {
    if (!conduit) return '—';
    const why = conduit.source === 'assumed' ? ' (assumed)' : conduit.raceway ? ` (${conduit.raceway})` : '';
    return `<span title="${esc(conduit.text)}">${esc(COLUMN_NAMES[conduit.column])}${esc(why)}</span>`;
  }

  function renderTable(results) {
    if (!results.length) {
      resultsEl.innerHTML = '<p>No cables to display.</p>';
      updateActions();
      return;
    }

    const rows = results
      .slice()
      .sort((a, b) => b.combinedDropPct - a.combinedDropPct || b.dropPct - a.dropPct)
      .map(result => {
        const recommendation = result.recommendation;
        const recommendationHtml = recommendation
          ? `<label class="vd-recommendation">
              <input type="checkbox" class="vd-recommendation-check" data-cable-tag="${esc(result.tag)}">
              ${esc(recommendation.conductorSize)} (${recommendation.expectedDropPct.toFixed(2)}%)
            </label>`
          : '—';
        return `
          <tr class="${statusClass(result.combinedStatus === 'fail' ? 'fail' : result.status)}">
            <th scope="row"><a class="vd-cable-link" href="${esc(cableScheduleLink([result.tag]))}">${esc(result.tag)}</a></th>
            <td class="status-cell status-${lastStudyStale ? 'not-evaluated' : result.status}">${badge(result.status)}</td>
            <td class="num">${result.evaluated ? result.dropPct.toFixed(2) : '—'}</td>
            <td class="num">${esc(withUnit(result.limitPct ?? result.limit))}</td>
            <td>${recommendationHtml}</td>
            <td class="status-cell status-${lastStudyStale ? 'not-evaluated' : result.combinedStatus}">${badge(result.combinedStatus)}</td>
            <td class="num">${result.pathEvaluated ? result.combinedDropPct.toFixed(2) : '—'}</td>
            <td class="num">${result.combinedLimitPct.toFixed(1)}</td>
            <td>${result.pathTags.map(esc).join(' → ') || '—'}</td>
            <td>${esc(result.from)}</td>
            <td>${esc(result.to)}</td>
            <td>${esc(result.conductorSize)} ${metalName(result.material)}</td>
            <td>${conduitCell(result)}</td>
            <td class="num">${result.lengthFt > 0 ? result.lengthFt.toFixed(0) : '—'}</td>
            <td class="num">${result.currentA > 0 ? result.currentA.toFixed(1) : '—'}</td>
            <td>${esc(result.inputSource?.current || 'missing')}</td>
            <td class="num">${result.voltageV > 0 ? result.voltageV.toFixed(0) : '—'}</td>
          </tr>`;
      }).join('');

    resultsEl.innerHTML = `
      <h2 class="study-chart__title">Every cable against its limit, worst first</h2>
      ${barChartHtml(barRows(results), { unit: '%', ariaLabel: 'Voltage drop per cable against its limit' })}
      ${lastStudyStale ? '' : statusLegendHtml(results.some(result => !result.evaluated) ? ['pass', 'warn', 'fail', 'na'] : undefined)}
      <p class="field-hint">The upright line on each bar marks the drop that cable is allowed. The table below has the details. Press a cable to open it in the Cable Schedule. The conduit a cable is assigned to decides its resistance and reactance (NEC Chapter 9 Table 9). Without one, PVC is assumed; steel conduit drops more.</p>
      <div class="table-scroll-x">
        <table class="results-table" aria-label="Voltage drop recommendation results">
          <thead><tr>
            <th scope="col">Cable</th>
            <th scope="col">Cable status</th>
            <th scope="col" class="num">Drop (%)</th>
            <th scope="col" class="num">Limit (%)</th>
            <th scope="col">Larger size</th>
            <th scope="col">Path status</th>
            <th scope="col" class="num">Path drop (%)</th>
            <th scope="col" class="num">Path limit (%)</th>
            <th scope="col">Path from the source</th>
            <th scope="col">From</th>
            <th scope="col">To</th>
            <th scope="col">Conductor</th>
            <th scope="col">Conduit used</th>
            <th scope="col" class="num" data-base-unit="ft">Length (ft)</th>
            <th scope="col" class="num">Current (A)</th>
            <th scope="col">Current from</th>
            <th scope="col" class="num">Voltage (V)</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
    resultsEl.querySelectorAll('.vd-recommendation-check').forEach(input => {
      input.addEventListener('change', updateActions);
    });
    updateActions();
  }

  function renderStudy(study, options = {}) {
    lastStudy = study;
    lastStudyStale = Boolean(options.stale);
    renderSummary(study);
    pathPanel.show(study, { components: projectComponents(), loads: getLoads(), stale: staleWord() });
    renderTable(study.results);
    [document.getElementById('voltage-path'), resultsEl].forEach(element => element.classList.toggle('is-outdated', lastStudyStale));
    const { evaluated, total } = study.summary;
    if (options.stale && savedFreshness() !== 'current') {
      // The notice at the top of the page says this already, with what changed.
      if (readinessEl) readinessEl.innerHTML = '';
    } else if (options.stale) {
      const { headline, why } = staleResultWords(getStudyAssessment('voltageDropStudy'));
      setReadiness('warn', headline, why, 'Run the study again before you export it or use it in a report.');
    } else if (!evaluated) {
      setReadiness('warn', 'Nothing to save yet', 'No cable has everything this study needs. The list below says what each one lacks.', study.loadFlowUse);
    } else if (study.runMetadata?.valid === true) {
      setReadiness('info', 'Complete', 'Every cable and every path was checked. Scenario Comparison and the Project Report can use the result.', study.loadFlowUse);
    } else {
      setReadiness('info', `Partial result: ${evaluated} of ${total} cables`, 'You can export it. The Project Report holds it back until every cable and path is checked.', `${(study.warnings || []).join(' ')} ${study.loadFlowUse || ''}`.trim());
    }
    updateActions();
  }

  function renderNoCables() {
    pathPanel.hide();
    resultsEl.innerHTML = '';
    summaryEl.hidden = false;
    renderAnswer(summaryEl, nothingChecked('There are no cables to check.', [{ label: 'Add cables in the Cable Schedule', href: 'cableschedule.html' }]));
    if (readinessEl) readinessEl.innerHTML = '';
  }

  function describeLoadFlowUse(source, counts = {}) {
    if (!source.loadFlow) {
      return `Load Flow currents were not used. ${source.loadFlowReason}${counts.missing ? ' Run Load Flow to get the current of feeders that have no load of their own.' : ''}`;
    }
    const used = counts['Load Flow'] || 0;
    return `The saved Load Flow study was used. It gave the current of ${used} cable${used === 1 ? '' : 's'}.`;
  }

  function runStudy() {
    const source = currentSource();
    if (!source.cables.length) {
      renderNoCables();
      return;
    }

    let study;
    try {
      study = runVoltageDropStudy(source.cables, {
        loads: source.loads,
        loadFlow: source.loadFlow,
        raceways: { trays: getTrays(), conduits: getConduits(), ductbanks: getDuctbanks() },
        limits: voltageDropLimits(getDesignBasis()),
      });
      study.loadFlowUse = describeLoadFlowUse(source, study.sourceCounts);
    } catch (error) {
      showAlertModal('Study Error', error.message);
      return;
    }

    const complete = study.summary.total > 0
      && study.summary.evaluated === study.summary.total
      && study.results.every(result => result.pathEvaluated);
    const coverage = {
      valid: complete,
      status: complete ? 'valid' : 'incomplete',
      convergedCount: study.summary.evaluated,
      totalCount: study.summary.total,
      coveragePct: study.summary.coveragePct,
      message: `${study.summary.evaluated} of ${study.summary.total} cables evaluated.`,
    };
    study = {
      ...study,
      generatedAt: new Date().toISOString(),
      runMetadata: createStudyRunMetadata(
        'voltageDropStudy',
        {
          ready: complete,
          sourceFingerprint: source.sourceFingerprint,
          counts: {
            cables: source.cables.length,
            loads: source.loads.length,
            loadFlowBuses: source.loadFlow?.buses?.length || 0,
          },
        },
        coverage,
        {
          source: source.loadFlow
            ? 'Cable Schedule + Load Flow + Load List'
            : 'Cable Schedule + Load List',
        },
      ),
    };
    // A project is incomplete for most of its life. What was checked is kept, and says itself that it is partial.
    if (study.summary.evaluated > 0) {
      saveStudyResult('voltageDropStudy', study, captureStudyRunContext('voltageDropStudy', { inputs: study.inputs || {}, options: {}, ...(source.loadFlow ? {} : { dependencies: [] }) }));
    }
    renderStudy(study);
  }

  function egcChangeText(change) {
    if (change.egcNote) return `; ${esc(change.egcNote)}`;
    return change.egcTo === change.egcFrom
      ? `; EGC stays ${esc(change.egcFrom)}`
      : `; EGC ${esc(change.egcFrom)} → ${esc(change.egcTo)}`;
  }

  async function applyRecommendations() {
    if (!lastStudy) return;
    const selectedTags = [...resultsEl.querySelectorAll('.vd-recommendation-check:checked')]
      .map(input => input.dataset.cableTag);
    const selected = lastStudy.results.filter(result => selectedTags.includes(result.tag) && result.recommendation);
    if (!selected.length) return;

    const recommendationByTag = new Map(selected.map(result => [result.tag, result.recommendation.conductorSize]));
    const { changes } = applyConductorRecommendations(getCables(), recommendationByTag);
    const accepted = await openModal({
      title: 'Apply Voltage Drop Recommendations',
      render: renderModalHtml(`<p>Update ${changes.length} Cable Schedule row(s), then rerun the study?</p>
        <ul>${changes.map(change => `<li>${esc(change.tag)}: ${esc(change.fromSize)} → ${esc(change.toSize)}${egcChangeText(change)}</li>`).join('')}</ul>
        <p class="field-hint">Equipment grounding conductors grow by the same circular-mil ratio as the phase conductors (NEC 250.122(B)).</p>`),
      primaryText: 'Apply & Rerun',
      secondaryText: 'Cancel',
      variant: 'wide',
    });
    if (!accepted) return;

    const { cables: updated } = applyConductorRecommendations(getCables(), recommendationByTag);
    setCables(updated);
    runStudy();
  }

  function exportCSV() {
    if (!resultUsable(lastStudy)) return;
    const headers = [
      'Cable', 'From', 'To', 'Conductor', 'Conduit Used', 'Length (ft)', 'Current (A)', 'Current Source',
      'Voltage (V)', 'Individual Drop (%)', 'Individual Limit (%)', 'Individual Status',
      'Connected Path', 'Combined Drop (%)', 'Combined Limit (%)', 'Combined Status',
      'Recommended Conductor', 'Recommended Drop (%)', 'Basis', 'Validity', 'Units',
      'Input Sources', 'Assumptions', 'Model Limits', 'Warnings', 'Input Fingerprint',
      'Freshness', 'Eligibility', 'Result Status', 'Calculation Version', 'Calculated At',
      'Limitations', 'Study Options', 'Provenance',
    ];
    const lifecycle = studyExportMetadata(lastStudy, { assessment: getStudyAssessments().voltageDropStudy });
    const rows = lastStudy.results.map(result => ({
      Cable: result.tag,
      From: result.from,
      To: result.to,
      Conductor: `${result.conductorSize} ${metalName(result.material)}`,
      'Conduit Used': result.conduit?.text || '',
      'Length (ft)': result.lengthFt || '',
      'Current (A)': result.currentA || '',
      'Current Source': result.inputSource?.current || '',
      'Voltage (V)': result.voltageV || '',
      'Individual Drop (%)': result.evaluated ? result.dropPct.toFixed(3) : '',
      'Individual Limit (%)': result.limit,
      'Individual Status': result.status,
      'Connected Path': result.pathTags.join(' -> '),
      'Combined Drop (%)': result.pathEvaluated ? result.combinedDropPct.toFixed(3) : '',
      'Combined Limit (%)': result.combinedLimitPct,
      'Combined Status': result.combinedStatus,
      'Recommended Conductor': result.recommendation?.conductorSize || '',
      'Recommended Drop (%)': result.recommendation?.expectedDropPct?.toFixed(3) || '',
      Basis: result.basis,
      Validity: result.resultContract?.validity || 'unevaluated',
      Units: result.resultContract?.units || '%',
      'Input Sources': JSON.stringify(result.resultContract?.inputSources || {}),
      Assumptions: JSON.stringify(result.resultContract?.assumptions || {}),
      'Model Limits': JSON.stringify(result.resultContract?.modelLimits || {}),
      Warnings: JSON.stringify(result.resultContract?.warnings || []),
      'Input Fingerprint': result.resultContract?.inputFingerprint || '',
      Freshness: lifecycle.freshness,
      Eligibility: lifecycle.resultEligibility,
      'Result Status': lifecycle.resultStatus,
      'Calculation Version': lifecycle.calculationVersion,
      'Calculated At': lifecycle.calculatedAt,
      Limitations: lifecycle.limitations,
      'Study Options': lifecycle.studyOptions,
      Provenance: lifecycle.provenance,
    }));
    const { evaluated, total } = lastStudy.summary;
    downloadCSV(headers, rows, evaluated < total ? `voltage-drop-study-${evaluated}-of-${total}-cables.csv` : 'voltage-drop-study.csv');
  }

  runBtn.addEventListener('click', runStudy);
  exportBtn.addEventListener('click', exportCSV);
  applyBtn.addEventListener('click', applyRecommendations);

  mountTypedCables({ host: document.getElementById('typed-cables'), startTyped: !getCables().length && !getStudies().voltageDropStudy });

  const saved = getStudies().voltageDropStudy;
  if (!saved?.results?.length && !getCables().length) {
    renderNoCables();
  } else if (saved?.results?.length) {
    const source = currentSource();
    renderStudy(saved, {
      stale: isStudyResultStale(saved, source.sourceFingerprint, getStudyAssessment('voltageDropStudy')) || savedFreshness() !== 'current',
    });
  } else {
    setReadiness('info', 'Ready to run', 'Each cable needs a length and a conductor size.', 'A missing current or voltage is taken from Load Flow or the Load List.');
  }
});
