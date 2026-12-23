import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const ORIGINAL_ENTRYPOINT_BASELINES = Object.freeze({
  'oneline.js': 20852,
  'analysis/tcc.js': 11308,
  'app.mjs': 6734,
  'src/pages/ductbankroute.js': 5377,
  'src/pages/cableschedule.js': 3644,
  'src/pages/cathodicprotection.js': 3401,
  'src/panelSchedule.js': 3234,
  'site.js': 2974
});

export const ENTRYPOINT_BUDGETS = Object.freeze({
  'oneline.js': 7680,
  'analysis/tcc.js': 4306,
  'app.mjs': 4453,
  'src/pages/ductbankroute.js': 3467,
  'src/pages/cableschedule.js': 3270,
  'src/pages/cathodicprotection.js': 2765,
  'src/panelSchedule.js': 2725,
  'site.js': 2821
});

export const REQUIRED_BOUNDARIES = Object.freeze({
  'oneline.js': [
    './src/one-line/protectionZones.mjs',
    './src/one-line/protectionZonePanel.mjs',
    './src/one-line/renderPerformance.js',
    './src/one-line/diagramModel.mjs',
    './src/one-line/componentPropertyModel.mjs',
    './src/one-line/connectionRouting.mjs',
    './src/one-line/propertyEditorController.mjs',
    './src/one-line/connectionRenderController.mjs',
    './src/one-line/componentNodeRenderController.mjs',
    './src/one-line/propertyDetailView.mjs',
    './src/one-line/studyExecutionController.mjs',
    './src/one-line/eventBindingController.mjs',
    './src/one-line/propertyClipboardModel.mjs',
    './src/one-line/voltageModel.mjs',
    './src/one-line/scheduleDataModel.mjs',
    './src/one-line/viewSettingsModel.mjs',
    './src/one-line/cableChooserModel.mjs',
    './src/one-line/cableChooserView.mjs',
    './src/one-line/shapeDefaults.mjs',
    './src/one-line/diagramSerialization.mjs',
    './src/one-line/validationIssueModel.mjs',
    './src/one-line/validationIssueView.mjs',
    './src/one-line/dataStateOverlayModel.mjs',
    './src/one-line/rightRailPropertiesModel.mjs',
    './src/one-line/rightRailPropertiesView.mjs',
    './src/one-line/historyTimelineModel.mjs',
    './src/one-line/editBurstCoalescer.mjs',
    './src/one-line/historyTimelineView.mjs',
    './src/one-line/commandSurfaceModel.mjs',
    './src/one-line/commandSurfaceView.mjs',
    './src/one-line/autoBuildModel.mjs',
    './src/one-line/autoBuildView.mjs',
    './src/one-line/autoLayoutModel.mjs',
    './src/one-line/shapeDialogView.mjs',
    './src/one-line/viewAttributesView.mjs',
    './src/one-line/liveTelemetrySettingsModel.mjs',
    './src/one-line/liveTelemetrySettingsView.mjs',
    './src/one-line/capacitorBankFields.mjs',
    './src/one-line/labelPrefixesModel.mjs',
    './src/one-line/labelPrefixesView.mjs',
    './src/one-line/shortcutSettingsView.mjs',
    './src/one-line/transformerTapReviewView.mjs',
    './src/one-line/arcFlashBadgeView.mjs',
    './src/one-line/attributeCatalogModel.mjs',
    './src/one-line/layerPanelView.mjs',
    './src/one-line/scheduleReconcileView.mjs',
    './src/one-line/componentDefinitionModel.mjs',
    './src/one-line/canvasRenderModel.mjs',
    './src/one-line/canvasRenderView.mjs',
    './src/one-line/virtualNodeModel.mjs',
    './src/one-line/onboardingTourView.mjs',
    './src/one-line/alignmentGuideModel.mjs',
    './src/one-line/canvasOverlayView.mjs',
    './src/one-line/connectionBuilderModel.mjs',
    './src/one-line/subsystemCommands.mjs',
    './src/one-line/ductbankSampleLayoutModel.mjs',
    './src/protectiveDevices/catalogLoader.mjs'
  ],
  'analysis/tcc.js': [
    './tcc/viewModel.mjs',
    './tcc/customCurveModel.mjs',
    './tcc/plotDomainModel.mjs',
    './tcc/catalogSelectionModel.mjs',
    './tcc/equipmentConstraintModel.mjs',
    './tcc/equipmentOverlayModel.mjs',
    './tcc/persistenceModel.mjs',
    './tcc/tripSettingsModel.mjs',
    './tcc/chartRenderer.mjs',
    './tcc/customCurveBuilderView.mjs',
    './tcc/deviceSelectionModal.mjs',
    './tcc/componentBrowserModal.mjs',
    './tcc/oneLinePreviewView.mjs',
    '../src/protectiveDevices/catalogLoader.mjs',
    '../src/protectiveDevices/tccCatalogHydrator.mjs'
  ],
  'app.mjs': [
    './src/routing/routingState.mjs',
    './src/routing/routeReviewModel.mjs',
    './src/routing/routeReviewView.mjs',
    './src/routing/routeDetailView.mjs',
    './src/routing/racewaySizingModel.mjs',
    './src/routing/routingReadinessModel.mjs',
    './src/routing/routingProjectAdapter.mjs',
    './src/routing/routingSamples.mjs',
    './src/routing/routeVisualizationModel.mjs',
    './src/routing/plotlyRouteScene.mjs',
    './src/routing/pullReviewView.mjs',
    './src/routing/manualEntryView.mjs',
    './src/components/incrementalDom.js',
    './src/htmlSafety.mjs'
  ],
  'src/pages/ductbankroute.js': [
    '../ductbankProjectAdapter.mjs',
    '../ductbank-route/thermalPrimitives.js',
    '../ductbank-route/ampacityModel.js',
    '../ductbank-route/issueModel.js',
    '../ductbank-route/thermalSolver.mjs',
    '../ductbank-route/calcReportModel.mjs',
    '../ductbank-route/calcReportView.mjs',
    '../ductbank-route/crossSectionModel.mjs',
    '../ductbank-route/crossSectionView.mjs',
    '../ductbank-route/heatMapView.mjs',
    '../ductbank-route/bomModel.mjs',
    '../ductbank-route/bomView.mjs',
    '../ductbank-route/cableDetailsModel.mjs',
    '../ductbank-route/cableDetailsView.mjs'
  ],
  'src/pages/cableschedule.js': [
    '../cable-schedule/io.js',
    '../cable-schedule/printReport.js',
    '../cable-schedule/optionModel.js',
    '../cable-schedule/templateModel.js',
    '../cable-schedule/tagModel.js',
    '../cable-schedule/scheduleConfig.js',
    '../cable-schedule/scheduleEditCommit.mjs'
  ],
  'src/pages/cathodicprotection.js': [
    '../studies/cp/distributionModel.js',
    '../studies/cp/criteriaChecks.js',
    '../studies/cp/interferenceAssessment.js',
    '../studies/cp/coatingModel.js',
    '../studies/cp/analysisEngine.js'
  ],
  'src/panelSchedule.js': [
    './panel-schedule/panelModel.js',
    './panel-schedule/phaseModel.js',
    './panel-schedule/breakerLayoutModel.js',
    './panel-schedule/phaseLoadModel.js'
  ],
  'site.js': [
    './src/projectFileCodec.js',
    './src/utils/domLifecycle.js',
    './src/homepageSummary.js',
    './src/autoSaveScheduler.js'
  ]
});

export const EXTRACTED_MODULE_BUDGETS = Object.freeze({
  'src/one-line/viewSettingsModel.mjs': 195,
  'src/one-line/shapeDefaults.mjs': 227,
  'src/one-line/shapeDialogView.mjs': 152,
  'src/one-line/viewAttributesView.mjs': 224,
  'src/one-line/liveTelemetrySettingsModel.mjs': 120,
  'src/one-line/liveTelemetrySettingsView.mjs': 180,
  'src/one-line/capacitorBankFields.mjs': 102,
  'src/one-line/labelPrefixesModel.mjs': 36,
  'src/one-line/labelPrefixesView.mjs': 140,
  'src/one-line/shortcutSettingsModel.mjs': 43,
  'src/one-line/shortcutSettingsView.mjs': 100,
  'src/one-line/transformerTapReviewModel.mjs': 95,
  'src/one-line/transformerTapReviewView.mjs': 141,
  'src/one-line/arcFlashBadgeModel.mjs': 50,
  'src/one-line/arcFlashBadgeView.mjs': 95,
  'src/one-line/attributeCatalogModel.mjs': 552,
  'src/one-line/layerPanelModel.mjs': 62,
  'src/one-line/layerPanelView.mjs': 160,
  'src/one-line/canvasRenderModel.mjs': 151,
  'src/one-line/canvasRenderView.mjs': 72,
  'src/one-line/componentDefinitionModel.mjs': 167,
  'src/one-line/scheduleReconcileModel.mjs': 147,
  'src/one-line/scheduleReconcileView.mjs': 137,
  'src/one-line/scheduleDataModel.mjs': 300,
  'analysis/dissimilarMetalsModel.mjs': 833,
  'src/one-line/protectionZones.mjs': 122,
  'src/one-line/protectionZonePanel.mjs': 110,
  'src/one-line/renderPerformance.js': 80,
  'src/one-line/scheduleCollectionCache.js': 8,
  'src/one-line/builtInComponentCatalog.mjs': 115,
  'src/one-line/componentAttributes.mjs': 144,
  'src/one-line/componentGeometry.mjs': 212,
  'src/one-line/componentNodeRenderController.mjs': 548,
  'src/one-line/componentPropertyModel.mjs': 96,
  'src/one-line/connectionRenderController.mjs': 234,
  'src/one-line/connectionRouting.mjs': 310,
  'src/one-line/datablockLayout.mjs': 119,
  'src/one-line/diagramFileController.mjs': 187,
  'src/one-line/diagramModel.mjs': 220,
  'src/one-line/eventBindingController.mjs': 2155,
  'src/one-line/harmonicProfiles.mjs': 190,
  'src/one-line/historyController.mjs': 79,
  'src/one-line/editBurstCoalescer.mjs': 144,
  'src/one-line/liveTelemetryViewController.mjs': 237,
  'src/one-line/paletteController.mjs': 329,
  'src/one-line/propertyClipboardModel.mjs': 155,
  'src/one-line/propertyDetailView.mjs': 2332,
  'src/one-line/propertyEditorController.mjs': 252,
  'src/one-line/propertyEditorModel.mjs': 259,
  'src/one-line/sheetLinks.mjs': 56,
  'src/one-line/sheetPersistenceController.mjs': 150,
  'src/one-line/studyExecutionController.mjs': 236,
  'src/one-line/studyInputModel.mjs': 123,
  'src/one-line/studyPanelController.mjs': 155,
  'src/one-line/voltageModel.mjs': 302,
  'src/one-line/validationIssueModel.mjs': 173,
  'src/one-line/validationIssueView.mjs': 180,
  'src/one-line/dataStateOverlayModel.mjs': 357,
  'src/one-line/rightRailPropertiesModel.mjs': 275,
  'src/one-line/rightRailPropertiesView.mjs': 277,
  'src/one-line/historyTimelineModel.mjs': 160,
  'src/one-line/historyTimelineView.mjs': 120,
  'src/one-line/commandSurfaceModel.mjs': 222,
  'src/one-line/commandSurfaceView.mjs': 259,
  'src/one-line/autoBuildModel.mjs': 299,
  'src/one-line/autoBuildView.mjs': 38,
  'src/one-line/autoLayoutModel.mjs': 292,
  'src/one-line/virtualNodeModel.mjs': 95,
  'src/one-line/onboardingTourView.mjs': 116,
  'src/one-line/onboardingTourModel.mjs': 52,
  'src/one-line/canvasOverlayView.mjs': 307,
  'src/one-line/alignmentGuideModel.mjs': 113,
  'src/one-line/canvasOverlayModel.mjs': 286,
  'src/one-line/connectionBuilderModel.mjs': 515,
  'src/one-line/subsystemModel.mjs': 347,
  'src/one-line/subsystemCommands.mjs': 112,
  'src/one-line/ductbankSampleLayoutModel.mjs': 91,
  'src/protectiveDevices/catalogLoader.mjs': 129,
  'src/protectiveDevices/tccCatalogHydrator.mjs': 48,
  'analysis/tcc/annotationModel.mjs': 93,
  'analysis/tcc/catalogPresentationModel.mjs': 220,
  'analysis/tcc/catalogSelectionModel.mjs': 43,
  'analysis/tcc/chartInteractionModel.mjs': 71,
  'analysis/tcc/chartRenderer.mjs': 1345,
  'analysis/tcc/componentBrowserModal.mjs': 578,
  'analysis/tcc/componentDetailModel.mjs': 208,
  'analysis/tcc/coordinationOrderView.mjs': 98,
  'analysis/tcc/customCurveBuilderView.mjs': 1629,
  'analysis/tcc/customCurveModel.mjs': 248,
  'analysis/tcc/deviceDetailView.mjs': 412,
  'analysis/tcc/deviceSelectionModal.mjs': 563,
  'analysis/tcc/equipmentConstraintModel.mjs': 167,
  'analysis/tcc/equipmentConstraintPresentationModel.mjs': 160,
  'analysis/tcc/equipmentCurveConstraintModel.mjs': 260,
  'analysis/tcc/equipmentOverlayModel.mjs': 582,
  'analysis/tcc/oneLinePreviewView.mjs': 936,
  'analysis/tcc/persistenceModel.mjs': 69,
  'analysis/tcc/plotDomainModel.mjs': 77,
  'analysis/tcc/reportMarkupModel.mjs': 106,
  'analysis/tcc/settingModel.mjs': 227,
  'analysis/tcc/settingsView.mjs': 73,
  'analysis/tcc/tripSettingsModel.mjs': 90,
  'analysis/tcc/viewModel.mjs': 155,
  'analysis/tcc/viewOptionsModal.mjs': 96,
  'src/routing/routingState.mjs': 37,
  'src/routing/routeReviewModel.mjs': 107,
  'src/routing/routeReviewView.mjs': 78,
  'src/routing/routeDetailView.mjs': 58,
  'src/routing/racewaySizingModel.mjs': 80,
  'src/routing/routingReadinessModel.mjs': 105,
  'src/routing/routingProjectAdapter.mjs': 332,
  'src/routing/routingSamples.mjs': 155,
  'src/routing/routeVisualizationModel.mjs': 134,
  'src/routing/plotlyRouteScene.mjs': 326,
  'src/routing/pullReviewView.mjs': 189,
  'src/routing/manualEntryView.mjs': 164,
  'src/components/incrementalDom.js': 26,
  'src/htmlSafety.mjs': 22,
  'src/projectFileCodec.js': 84,
  'src/homepageSummary.js': 145,
  'src/autoSaveScheduler.js': 45,
  'src/panel-schedule/panelModel.js': 93,
  'src/panel-schedule/phaseModel.js': 91,
  'src/panel-schedule/breakerLayoutModel.js': 360,
  'src/panel-schedule/phaseLoadModel.js': 186,
  'src/cable-schedule/optionModel.js': 36,
  'src/cable-schedule/templateModel.js': 158,
  'src/cable-schedule/tagModel.js': 60,
  'src/cable-schedule/scheduleConfig.js': 214,
  'src/cable-schedule/scheduleEditCommit.mjs': 174,
  'src/ductbank-route/thermalPrimitives.js': 74,
  'src/ductbank-route/ampacityModel.js': 280,
  'src/ductbank-route/issueModel.js': 154,
  'src/ductbank-route/thermalSolver.mjs': 297,
  'src/ductbank-route/calcReportModel.mjs': 145,
  'src/ductbank-route/calcReportView.mjs': 91,
  'src/ductbank-route/crossSectionModel.mjs': 177,
  'src/ductbank-route/crossSectionView.mjs': 428,
  'src/ductbank-route/heatMapView.mjs': 148,
  'src/ductbank-route/bomModel.mjs': 192,
  'src/ductbank-route/bomView.mjs': 101,
  'src/ductbank-route/cableDetailsModel.mjs': 116,
  'src/ductbank-route/cableDetailsView.mjs': 184,
  'src/studies/cp/analysisEngine.js': 654
});

export const DOM_FREE_MODULES = Object.freeze([
  'src/one-line/liveTelemetrySettingsModel.mjs',
  'src/one-line/capacitorBankFields.mjs',
  'src/one-line/labelPrefixesModel.mjs',
  'src/one-line/shortcutSettingsModel.mjs',
  'src/one-line/transformerTapReviewModel.mjs',
  'src/one-line/arcFlashBadgeModel.mjs',
  'src/one-line/attributeCatalogModel.mjs',
  'src/one-line/layerPanelModel.mjs',
  'src/one-line/scheduleReconcileModel.mjs',
  'src/one-line/componentDefinitionModel.mjs',
  'src/one-line/canvasRenderModel.mjs',
  'src/one-line/viewSettingsModel.mjs',
  'src/one-line/scheduleDataModel.mjs',
  'src/one-line/validationIssueModel.mjs',
  'src/one-line/dataStateOverlayModel.mjs',
  'src/one-line/rightRailPropertiesModel.mjs',
  'src/one-line/historyTimelineModel.mjs',
  'src/one-line/commandSurfaceModel.mjs',
  'src/one-line/autoBuildModel.mjs',
  'src/one-line/autoLayoutModel.mjs',
  'src/one-line/shapeDefaults.mjs',
  'src/one-line/virtualNodeModel.mjs',
  'src/one-line/onboardingTourModel.mjs',
  'src/one-line/alignmentGuideModel.mjs',
  'src/one-line/canvasOverlayModel.mjs',
  'src/one-line/connectionBuilderModel.mjs',
  'src/one-line/subsystemModel.mjs',
  'src/one-line/ductbankSampleLayoutModel.mjs',
  'analysis/dissimilarMetalsModel.mjs',
  'analysis/tcc/catalogSelectionModel.mjs',
  'analysis/tcc/annotationModel.mjs',
  'analysis/tcc/catalogPresentationModel.mjs',
  'analysis/tcc/chartInteractionModel.mjs',
  'analysis/tcc/componentDetailModel.mjs',
  'analysis/tcc/customCurveModel.mjs',
  'analysis/tcc/equipmentConstraintModel.mjs',
  'analysis/tcc/equipmentConstraintPresentationModel.mjs',
  'analysis/tcc/equipmentCurveConstraintModel.mjs',
  'analysis/tcc/equipmentOverlayModel.mjs',
  'analysis/tcc/persistenceModel.mjs',
  'analysis/tcc/plotDomainModel.mjs',
  'analysis/tcc/settingModel.mjs',
  'analysis/tcc/tripSettingsModel.mjs',
  'analysis/tcc/viewModel.mjs',
  'analysis/tcc/voltageReferralModel.mjs',
  'src/autoSaveScheduler.js',
  'src/studies/cp/analysisEngine.js',
  'src/studies/cp/coatingModel.js',
  'src/studies/cp/criteriaChecks.js',
  'src/studies/cp/distributionModel.js',
  'src/studies/cp/interferenceAssessment.js',
  'src/ductbank-route/ampacityModel.js',
  'src/ductbank-route/bomModel.mjs',
  'src/ductbank-route/cableDetailsModel.mjs',
  'src/ductbank-route/calcReportModel.mjs',
  'src/ductbank-route/crossSectionModel.mjs',
  'src/ductbank-route/issueModel.js',
  'src/ductbank-route/thermalPrimitives.js',
  'src/ductbank-route/thermalSolver.mjs',
  'src/homepageSummary.js',
  'src/cable-schedule/optionModel.js',
  'src/cable-schedule/scheduleConfig.js',
  'src/cable-schedule/scheduleEditCommit.mjs',
  'src/cable-schedule/tagModel.js',
  'src/cable-schedule/templateModel.js',
  'src/panel-schedule/breakerLayoutModel.js',
  'src/panel-schedule/panelModel.js',
  'src/panel-schedule/phaseLoadModel.js',
  'src/panel-schedule/phaseModel.js',
  'src/one-line/builtInComponentCatalog.mjs',
  'src/one-line/componentAttributes.mjs',
  'src/one-line/componentGeometry.mjs',
  'src/one-line/componentPropertyModel.mjs',
  'src/one-line/connectionRouting.mjs',
  'src/one-line/datablockLayout.mjs',
  'src/one-line/diagramFileModel.mjs',
  'src/one-line/diagramModel.mjs',
  'src/one-line/diagramScale.mjs',
  'src/one-line/dutyRatingFields.mjs',
  'src/one-line/orphanScheduleRows.mjs',
  'src/one-line/pixelCableLengths.mjs',
  'src/one-line/harmonicProfiles.mjs',
  'src/one-line/historyController.mjs',
  'src/one-line/editBurstCoalescer.mjs',
  'src/one-line/propertyClipboardModel.mjs',
  'src/one-line/propertyEditorModel.mjs',
  'src/one-line/protectionZones.mjs',
  'src/one-line/sheetLinks.mjs',
  'src/one-line/studyInputModel.mjs',
  'src/one-line/voltageModel.mjs',
  'src/routing/projectHash.mjs',
  'src/routing/racewaySizingModel.mjs',
  'src/routing/routeBreakdown.mjs',
  'src/routing/routeReviewModel.mjs',
  'src/routing/routeSceneModel.mjs',
  'src/routing/routeVisualizationModel.mjs',
  'src/routing/routingProjectAdapter.mjs',
  'src/routing/routingReadinessModel.mjs',
  'src/routing/routingSamples.mjs',
  'src/routing/routingState.mjs'
]);

const FORBIDDEN_MODEL_GLOBALS = Object.freeze([
  ['document', /\bdocument\s*(?:\.|\[)/],
  ['window', /\bwindow\s*(?:\.|\[)/],
  ['DOM creation', /\.\s*createElement(?:NS)?\s*\(/],
  ['ownerDocument', /\.\s*ownerDocument\b/],
  ['animation frame', /\b(?:requestAnimationFrame|cancelAnimationFrame)\b/],
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/]
]);

const FORBIDDEN_MODEL_IMPORTS = Object.freeze([
  'dataStore.mjs',
  'projectStorage.js',
  'site.js',
  'oneline.js',
  'analysis/tcc.js'
]);

export function countSourceLines(source) {
  const normalized = String(source || '').trimEnd();
  return normalized ? normalized.split(/\r?\n/).length : 0;
}

export async function inspectArchitectureBoundaries(baseDir = root) {
  const failures = [];
  const measurements = {};
  const allBudgets = { ...ENTRYPOINT_BUDGETS, ...EXTRACTED_MODULE_BUDGETS };

  Object.entries(ORIGINAL_ENTRYPOINT_BASELINES).forEach(([relativePath, baseline]) => {
    const budget = ENTRYPOINT_BUDGETS[relativePath];
    if (!Number.isFinite(budget)) failures.push(`${relativePath}: missing entrypoint budget`);
    else if (budget >= baseline) failures.push(`${relativePath}: ${budget}-line budget must remain below the immutable ${baseline}-line baseline`);
  });

  for (const [relativePath, budget] of Object.entries(allBudgets)) {
    const absolutePath = path.join(baseDir, relativePath);
    let source;
    try {
      source = await fs.readFile(absolutePath, 'utf8');
    } catch (error) {
      failures.push(`${relativePath}: unable to read (${error.code || error.message})`);
      continue;
    }
    const lines = countSourceLines(source);
    measurements[relativePath] = { lines, budget };
    if (lines > budget) failures.push(`${relativePath}: ${lines} lines exceeds the ${budget}-line budget`);

    const requiredImports = REQUIRED_BOUNDARIES[relativePath] || [];
    requiredImports.forEach(specifier => {
      const importPattern = new RegExp(`from\\s+['"]${specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`);
      if (!importPattern.test(source)) failures.push(`${relativePath}: missing boundary import ${specifier}`);
    });
  }

  for (const relativePath of DOM_FREE_MODULES) {
    const absolutePath = path.join(baseDir, relativePath);
    let source;
    try {
      source = await fs.readFile(absolutePath, 'utf8');
    } catch (error) {
      failures.push(`${relativePath}: unable to inspect DOM-free boundary (${error.code || error.message})`);
      continue;
    }
    FORBIDDEN_MODEL_GLOBALS.forEach(([label, pattern]) => {
      if (pattern.test(source)) failures.push(`${relativePath}: DOM-free model references ${label}`);
    });
    const importSpecifiers = [...source.matchAll(/(?:from\s+|import\s*)['"]([^'"]+)['"]/g)].map(match => match[1]);
    importSpecifiers.forEach(specifier => {
      const normalizedSpecifier = specifier.replace(/\\/g, '/');
      const forbiddenTarget = FORBIDDEN_MODEL_IMPORTS.find(target => normalizedSpecifier.endsWith(target));
      if (forbiddenTarget) failures.push(`${relativePath}: DOM-free model imports forbidden runtime module ${forbiddenTarget}`);
    });
  }

  return { failures, measurements };
}

async function main() {
  const result = await inspectArchitectureBoundaries();
  Object.entries(result.measurements).forEach(([relativePath, { lines, budget }]) => {
    console.log(`[architecture] ${relativePath}: ${lines}/${budget} lines`);
  });
  if (result.failures.length) {
    result.failures.forEach(failure => console.error(`[architecture] ${failure}`));
    process.exitCode = 1;
    return;
  }
  console.log('[architecture] Entrypoint budgets and required module boundaries pass.');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  await main();
}
