import {
  applyLoadFlowResultsToDiagram,
  applyShortCircuitResultsToDiagram,
} from './studyResultProjection.mjs';
import { isUsableLoadFlowResult } from '../../analysis/loadFlowBusStatus.mjs';
import { isFailedRunOverSavedResult } from '../../analysis/studyLifecycle.mjs';

export function createStudyExecutionController({
  buttons, getOneLine, setOneLine, getStudies, setStudies, captureStudyRunContext,
  saveStudyResult, getStudyAssessment, getStudySourceSnapshot, fingerprintStudyValue,
  normalizeStudySourceSnapshot, getStudyProjectIdentity, getCurrentScenario, buildStudyProvenance,
  getStudySettings, getActiveSheet, getProtectiveDeviceCatalog, loadReferencedProtectiveDevices,
  getCables, getTccSettings, getSiteFrequencyHz, runLoadFlow, runShortCircuitOffMain, runShortCircuit, runArcFlash, runHarmonics,
  runNetworkHarmonics, runMotorStart, runReliability, assertSheetsUnchanged,
  getSheetsRevision, recordProvenance, updateCableOperatingVoltages,
  markScheduleReconcilePending, renderStudyResults, renderLoadFlowResults, render,
  generateArcFlashReport, openLabelPrintWindow, highlightSPF, showAlertModal, windowRef
}) {
  const cloneSolverInput = value => {
    try { return JSON.parse(JSON.stringify(value)); } catch { return value; }
  };
  const beginStudy = (studyKey, inputs, options, overrides = {}) => captureStudyRunContext?.(studyKey, { inputs, options, ...overrides });
  /** A run that gave no usable result changes neither the drawing nor the saved study. */
  const keepsSavedStudy = (studyKey, name, result) => {
    if (!isFailedRunOverSavedResult(getStudies()?.[studyKey], result)) return false;
    showAlertModal?.(`${name} not saved`, `This run gave no usable result, so the last saved ${name} result and the values on the drawing were kept.`);
    renderStudyResults(); render();
    return true;
  };
  const commitStudy = (studyKey, result, context, studies = getStudies()) => {
    if (saveStudyResult && context) return saveStudyResult(studyKey, result, context);
    studies[studyKey] = result;
    recordProvenance?.(studies, studyKey);
    setStudies(studies);
    return null;
  };
  const assertRunContextUnchanged = (studyKey, context) => {
    if (!context || !getStudySourceSnapshot || !fingerprintStudyValue) return;
    const currentIdentity = getStudyProjectIdentity?.();
    if (context.projectIdentity && currentIdentity
        && ((context.projectIdentity.projectId && context.projectIdentity.projectId !== currentIdentity.projectId)
          || (!context.projectIdentity.projectId && context.projectIdentity.projectName !== currentIdentity.projectName))) {
      throw new Error(`${studyKey} completed for a different project.`);
    }
    if (context.scenario && getCurrentScenario && context.scenario !== getCurrentScenario()) {
      throw new Error(`${studyKey} scenario changed while the study was running.`);
    }
    const source = getStudySourceSnapshot(studyKey);
    const normalizedSource = normalizeStudySourceSnapshot ? normalizeStudySourceSnapshot(source) : source;
    if (context.projectSnapshotHash !== fingerprintStudyValue(normalizedSource)) {
      throw new Error(`${studyKey} inputs changed while the study was running.`);
    }
  };
  const contextAfterOverlay = (studyKey, context) => context && getStudySourceSnapshot && fingerprintStudyValue
    ? { ...context, projectSnapshotHash: fingerprintStudyValue(normalizeStudySourceSnapshot ? normalizeStudySourceSnapshot(getStudySourceSnapshot(studyKey)) : getStudySourceSnapshot(studyKey)) } : context;

  const runLoadFlowStudy = async () => {
    const oneLine = getOneLine();
    const solverInput = cloneSolverInput(oneLine);
    const revision = getSheetsRevision(oneLine);
    const settings = getStudySettings();
    const runContext = beginStudy('loadFlow', { oneLine: solverInput, settings: settings.loadFlow }, settings.loadFlow);
    const result = await runLoadFlow(solverInput, {
      baseMVA: settings.loadFlow.baseMVA, balanced: settings.loadFlow.balanced,
      maxIterations: settings.loadFlow.maxIterations,
      ...(typeof getCables === 'function' ? { cables: getCables() } : {})
    });
    const current = assertSheetsUnchanged(revision, 'Load flow');
    assertRunContextUnchanged('loadFlow', runContext);
    if (result?.converged === false || (result?.buses?.length && !isUsableLoadFlowResult(result))) {
      renderStudyResults(); renderLoadFlowResults(result); render();
      return result;
    }
    const applied = applyLoadFlowResultsToDiagram(oneLine, result);
    updateCableOperatingVoltages(applied.diagram);
    setOneLine({ activeSheet: current.activeSheet, sheets: applied.sheets });
    commitStudy('loadFlow', result, contextAfterOverlay('loadFlow', runContext));
    markScheduleReconcilePending();
    renderStudyResults(); renderLoadFlowResults(result); render();
    return result;
  };

  // Every short-circuit run — the standalone study (in a worker, which has no
  // storage) and the arc-flash basis (main thread) — must evaluate the same
  // inputs, so the Cable Schedule and saved TCC settings travel explicitly.
  const buildShortCircuitOptions = async (solverInput, settings) => ({
    method: settings.shortCircuit.method,
    deviceCatalog: await loadReferencedProtectiveDevices(solverInput, { catalog: getProtectiveDeviceCatalog() }),
    ...(typeof getCables === 'function' ? { cables: getCables() } : {}),
    ...(typeof getTccSettings === 'function' ? { tccSettings: getTccSettings() } : {}),
    ...(getSiteFrequencyHz?.() ? { siteFrequencyHz: getSiteFrequencyHz() } : {})
  });

  const runShortCircuitStudy = async () => {
    const oneLine = getOneLine();
    const solverInput = cloneSolverInput(oneLine);
    const revision = getSheetsRevision(oneLine);
    const settings = getStudySettings();
    const runContext = beginStudy('shortCircuit', { oneLine: solverInput, settings: settings.shortCircuit }, settings.shortCircuit);
    const result = await runShortCircuitOffMain(solverInput, await buildShortCircuitOptions(solverInput, settings));
    const current = assertSheetsUnchanged(revision, 'Short circuit');
    assertRunContextUnchanged('shortCircuit', runContext);
    if (keepsSavedStudy('shortCircuit', 'Short Circuit', result)) return result;
    const applied = applyShortCircuitResultsToDiagram(oneLine, result);
    setOneLine({ activeSheet: current.activeSheet, sheets: applied.sheets });
    commitStudy('shortCircuit', result, contextAfterOverlay('shortCircuit', runContext));
    renderStudyResults(); render();
    return result;
  };

  const runArcFlashStudy = async () => {
    const oneLine = getOneLine();
    const solverInput = cloneSolverInput(oneLine);
    const revision = getSheetsRevision(oneLine);
    const settings = getStudySettings();
    const shortCircuitContext = beginStudy('shortCircuit', { oneLine: solverInput, settings: settings.shortCircuit }, settings.shortCircuit);
    const options = await buildShortCircuitOptions(solverInput, settings);
    const { deviceCatalog } = options;
    const shortCircuit = runShortCircuit(options);
    const shortCircuitContextForSave = contextAfterOverlay('shortCircuit', shortCircuitContext);
    const shortCircuitProvenance = buildStudyProvenance?.('shortCircuit', shortCircuit, shortCircuitContextForSave);
    // The run context records the study options; the cable schedule and TCC
    // settings are already covered by the project input fingerprint.
    const { cables: _cables, tccSettings: _tccSettings, ...contextOptions } = options;
    const arcFlashContext = beginStudy('arcFlash', { oneLine: solverInput, settings: settings.shortCircuit }, contextOptions, {
      dependencies: shortCircuitProvenance ? {
        shortCircuit: {
          resultHash: fingerprintStudyValue(shortCircuit),
          provenanceHash: fingerprintStudyValue(shortCircuitProvenance),
        }
      } : undefined
    });
    const arcFlash = await runArcFlash({ shortCircuit: { ...options }, deviceCatalog });
    const current = assertSheetsUnchanged(revision, 'Arc flash');
    assertRunContextUnchanged('shortCircuit', shortCircuitContext);
    assertRunContextUnchanged('arcFlash', arcFlashContext);
    if (keepsSavedStudy('shortCircuit', 'Short Circuit', shortCircuit) || keepsSavedStudy('arcFlash', 'Arc Flash', arcFlash)) return { shortCircuit, arcFlash };
    applyShortCircuitResultsToDiagram(current, shortCircuit);
    current.sheets.flatMap(sheet => sheet.components).forEach(component => { component.arcFlash = arcFlash[component.id]; });
    setOneLine({ activeSheet: getActiveSheet(), sheets: current.sheets });
    // The synchronous short-circuit projection is part of this run's saved
    // source. Recompute its provenance after projection, then bind Arc
    // Flash to that actual same-run dependency rather than the pre-overlay
    // prediction. Async edit/project guards above still reject intervening
    // changes before this controlled commit.
    const shortCircuitSaveContext = contextAfterOverlay('shortCircuit', shortCircuitContext);
    const actualShortCircuitProvenance = buildStudyProvenance?.(
      'shortCircuit', shortCircuit, shortCircuitSaveContext,
    );
    const arcFlashDependencies = actualShortCircuitProvenance ? [{
      studyKey: 'shortCircuit',
      resultHash: fingerprintStudyValue(shortCircuit),
      provenanceHash: fingerprintStudyValue(actualShortCircuitProvenance),
      status: null,
    }] : arcFlashContext?.dependencies;
    const arcFlashSaveContext = {
      ...contextAfterOverlay('arcFlash', arcFlashContext),
      dependencies: arcFlashDependencies,
      ...(fingerprintStudyValue ? { dependencyFingerprint: fingerprintStudyValue(arcFlashDependencies) } : {}),
    };
    commitStudy('shortCircuit', shortCircuit, shortCircuitSaveContext);
    commitStudy('arcFlash', arcFlash, arcFlashSaveContext);
    generateArcFlashReport(arcFlash, { assessment: getStudyAssessment?.('arcFlash') });
    if (buttons.printArcFlashLabels) buttons.printArcFlashLabels.disabled = Boolean(getStudyAssessment && !getStudyAssessment('arcFlash').eligible);
    renderStudyResults(); render();
    return { shortCircuit, arcFlash };
  };

  const runReliabilityStudy = async () => {
    const oneLine = getOneLine();
    const solverInput = cloneSolverInput(oneLine);
    const revision = getSheetsRevision(oneLine);
    const diagram = solverInput.sheets.flatMap(sheet => sheet.components);
    const runContext = beginStudy('reliability', { oneLine: solverInput, diagram }, getStudySettings().reliability);
    const result = await runReliability(diagram);
    assertSheetsUnchanged(revision, 'Reliability');
    assertRunContextUnchanged('reliability', runContext);
    commitStudy('reliability', result, runContext);
    highlightSPF(result.n1Failures); renderStudyResults();
    return result;
  };

  const bind = () => {
    buttons.loadFlow?.addEventListener('click', () => runLoadFlowStudy().catch(error => {
      console.error('[oneline] load flow failed', error); showAlertModal('Load Flow Error', error?.message || String(error));
    }));
    buttons.shortCircuit?.addEventListener('click', () => runShortCircuitStudy().catch(error => {
      console.error('[oneline] short circuit failed', error); showAlertModal('Short Circuit Error', error?.message || String(error));
    }));
    buttons.arcFlash?.addEventListener('click', () => runArcFlashStudy().catch(error => {
      console.error('[oneline] arc flash failed', error); showAlertModal('Arc Flash Error', error?.message || String(error));
    }));
    buttons.printArcFlashLabels?.addEventListener('click', () => {
      if (getStudyAssessment && !getStudyAssessment('arcFlash').eligible) return;
      openLabelPrintWindow(getStudies()?.arcFlash || {});
    });
    buttons.harmonics?.addEventListener('click', () => {
      const oneLine = getOneLine();
      const settings = getStudySettings().harmonics;
      const harmonicsContext = beginStudy('harmonics', { oneLine }, settings);
      const harmonics = runHarmonics();
      const networkContext = beginStudy('harmonicNetwork', { oneLine }, settings);
      const harmonicNetwork = runNetworkHarmonics();
      commitStudy('harmonics', harmonics, harmonicsContext);
      commitStudy('harmonicNetwork', harmonicNetwork, networkContext);
      renderStudyResults(); windowRef.open('harmonics.html', '_blank');
    });
    buttons.motorStart?.addEventListener('click', () => {
      const context = beginStudy('motorStart', { oneLine: getOneLine() }, getStudySettings().motorStart);
      commitStudy('motorStart', runMotorStart(), context);
      renderStudyResults(); windowRef.open('motorStart.html', '_blank');
    });
    buttons.reliability?.addEventListener('click', () => runReliabilityStudy().catch(error => {
      console.error('[oneline] reliability failed', error); showAlertModal('Reliability Error', error?.message || String(error));
    }));
  };

  return { bind, runArcFlashStudy, runLoadFlowStudy, runReliabilityStudy, runShortCircuitStudy };
}
