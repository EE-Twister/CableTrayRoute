// @ts-check
/**
 * What a release package freezes, read from the open project. The report made from the package shows all of it as it
 * stood on release, so whatever the report prints has to be here (analysis/lifecyclePackage.mjs).
 */
import {
  getCables, getConduits, getDeliverableArtifacts, getDesignBasis, getDesignGateApprovals, getDrcAcceptedFindings, getDuctbanks, getEquipment,
  getFieldExecutionRecords, getFieldObservationQueue, getFieldObservations, getItem, getLoads, getOneLine, getPanels, getProcurementRegister,
  getProjectInputFingerprint, getSiteData, getStudies, getStudyApprovals, getStudyAssessments, getStudyProvenance, getTrays, getEveryConduit
} from '../dataStore.mjs';
import { getLatestRouteResults } from './savedRoutes.js';
import { buildAnsweredCaseRows, symbolsOf } from '../analysis/answeredCases.mjs';
import { runProjectDesignRules } from '../analysis/projectDesignRules.mjs';
import { getStudiesForReport } from './studyCaseStore.mjs';

/** `projectData` of buildLifecyclePackage() for the project as it is now. */
export function readReleaseData() {
  const cables = getCables();
  const trays = getTrays();
  const ductbanks = getDuctbanks();
  const equipment = getEquipment();
  const loads = getLoads();
  const oneLine = getOneLine();
  const designBasis = getDesignBasis();
  const routeResults = getLatestRouteResults();
  const rules = runProjectDesignRules({ trays, conduits: getEveryConduit(), ductbanks, cables, loads, equipment, routeResults, designBasis, studies: getStudies(), studyAssessments: getStudyAssessments() }, { acceptedFindings: getDrcAcceptedFindings() });
  return {
    cables, trays, conduits: getConduits(), ductbanks, equipment, loads, panels: getPanels(), oneLine, designBasis, routeResults,
    studies: getStudies(),
    studyAssessments: getStudyAssessments(),
    studyProvenance: getStudyProvenance(),
    studyCaseRows: buildAnsweredCaseRows(getStudiesForReport(), { components: symbolsOf(oneLine), loads }),
    approvals: getStudyApprovals(),
    siteData: getSiteData(),
    drcRun: { findings: rules.findings, summary: rules.summary, coverage: rules.coverage },
    designGateApprovals: getDesignGateApprovals(),
    designSynthesisReviewDraft: getItem('designSynthesisReviewDraft', null),
    tccSettings: getItem('tccSettings', null),
    fieldObservations: getFieldObservations(),
    fieldObservationQueue: getFieldObservationQueue(),
    fieldExecutionRecords: getFieldExecutionRecords(),
    deliverableArtifacts: getDeliverableArtifacts(),
    pullPlanArtifact: getItem('pullPlanArtifact', null),
    procurementRegister: getProcurementRegister(),
    costEstimateArtifact: getItem('costEstimateArtifact', null),
    currentInputFingerprint: getProjectInputFingerprint()
  };
}
