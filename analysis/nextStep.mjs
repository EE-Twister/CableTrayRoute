// @ts-check
/**
 * One rule for the next step, for Home, the Dashboard and the guided list: the first blocker that stops the work, then
 * the first one that has to be settled before issue, each in the order of the workflow. With none left it is the report.
 */

/** @typedef {{ step: string, severity: string, label: string, detail: string, href: string }} Blocker */

/** The guided list's name for each step a blocker can belong to. @type {Record<string, string>} */
const STEP_IDS = {
  'Design Basis': 'designBasis', 'Equipment List': 'equipmentList', 'Load List': 'loadList', 'One-Line': 'oneLineDiagram', 'Cable Schedule': 'cableSchedule',
  'Raceway Schedule': 'racewaySchedule', 'Fill / Routing': 'fillRouting', Studies: 'studies', 'Design Rule Check': 'designRules', Deliverables: 'deliverables',
};

/** Steps whose missing records Auto-Build can make from the equipment and the loads. */
const AUTO_BUILT = new Set(['oneLineDiagram', 'cableSchedule', 'racewaySchedule', 'fillRouting']);

/** @param {Blocker[]} blockers in the order of the workflow */
export function findNextStep(blockers) {
  const found = blockers.find(item => item.severity === 'critical') || blockers.find(item => item.severity === 'warning');
  const { step, severity, label, detail, href } = found || {
    step: 'Deliverables', severity: 'success', label: 'Generate deliverables', href: 'projectreport.html',
    detail: 'Core workflow data is ready for report and release-package review.',
  };
  const id = STEP_IDS[step] || 'deliverables';
  return { id, step, label, detail, href, severity, autoBuild: AUTO_BUILT.has(id) };
}
