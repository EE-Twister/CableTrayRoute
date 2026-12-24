import {
  getCables, getConduits, getDesignBasis, getDesignGateApprovals, getDuctbanks, getEquipment, getFieldObservationQueue,
  getFieldObservations, getItem, getLifecyclePackages, getLoads, getOneLine, getPanels, getProjectInputFingerprint, getReportSnapshots,
  getStudies, getStudyApprovals, getStudyAssessments, getTrays
} from '../dataStore.mjs';
import { getLatestRouteResults } from './savedRoutes.js';

/**
 * The open project as buildWorkflowCoreDiagnostics() reads it. Home and the Project Dashboard both read it here,
 * so that they count the same workflow steps as done.
 */
export function readWorkflowProject() {
  const latestRouteResults = getLatestRouteResults();
  return {
    equipment: getEquipment(),
    loads: getLoads(),
    panels: getPanels(),
    oneLine: getOneLine(),
    cables: getCables(),
    trays: getTrays(),
    conduits: getConduits(),
    ductbanks: getDuctbanks(),
    studies: getStudies(),
    studyAssessments: getStudyAssessments(),
    studyApprovals: getStudyApprovals(),
    reportSnapshots: getReportSnapshots(),
    fieldObservations: getFieldObservations(),
    fieldObservationQueue: getFieldObservationQueue(),
    deliverables: getLifecyclePackages(),
    routeResults: latestRouteResults,
    latestRouteResults,
    designBasis: getDesignBasis(),
    designGateApprovals: getDesignGateApprovals(),
    designSynthesisReviewDraft: getItem('designSynthesisReviewDraft', null),
    tccSettings: getItem('tccSettings', null),
    currentInputFingerprint: getProjectInputFingerprint(),
    costEstimateArtifact: getItem('costEstimateArtifact', null),
    reconcilePending: Boolean(getItem('oneLineScheduleReconcilePending', false))
  };
}
