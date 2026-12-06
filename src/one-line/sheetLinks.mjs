import { sheetLinkHalf, sheetLinkJoinIssues } from '../../analysis/sheetLinkJoin.mjs';

export function normalizeSheetLinkValue(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

export function resolveLinkedSheetIndex(component, sheets = []) {
  const name = normalizeSheetLinkValue(component?.props?.linked_sheet ?? component?.linked_sheet);
  if (!name) return -1;
  return sheets.findIndex(sheet => sheet?.name === name);
}

export function findPairedConnector(linkId, subtype, sheets = []) {
  const wanted = normalizeSheetLinkValue(linkId);
  if (!wanted) return null;
  // The editor stores the subtype as `sheet_link_link_source`; sheetLinkHalf reads either form.
  const partner = sheetLinkHalf({ type: 'sheet_link', subtype }) === 'out' ? 'in' : 'out';
  for (let sheetIndex = 0; sheetIndex < sheets.length; sheetIndex += 1) {
    const component = (sheets[sheetIndex]?.components || []).find(candidate => (
      sheetLinkHalf(candidate) === partner && normalizeSheetLinkValue(candidate.props?.link_id ?? candidate.link_id) === wanted
    ));
    if (component) return { sheetIndex, component };
  }
  return null;
}

export function validateSheetLinks(sheets = []) {
  const issues = [];
  sheets.forEach((sheet, sheetIndex) => {
    (sheet?.components || []).forEach(component => {
      if (component?.type !== 'sheet_link') return;
      const linkId = normalizeSheetLinkValue(component.props?.link_id ?? component.link_id);
      const linkedSheet = normalizeSheetLinkValue(component.props?.linked_sheet ?? component.linked_sheet);
      if (!linkId) {
        issues.push({ component: component.id, sheetIndex, message: 'Sheet link has no link_id' });
      }
      if (!linkedSheet) {
        issues.push({ component: component.id, sheetIndex, message: 'Sheet link has no target sheet set' });
      }
      if (linkId && !findPairedConnector(linkId, component.subtype, sheets)) {
        issues.push({ component: component.id, sheetIndex, message: `No matching paired connector for link_id "${linkId}"` });
      }
    });
  });
  issues.push(...sheetLinkJoinIssues(sheets)); // links the studies cannot connect through
  return issues;
}

export function getSheetLinkBadgeText(component) {
  const name = normalizeSheetLinkValue(component?.props?.linked_sheet ?? component?.linked_sheet);
  if (!name) return '';
  const arrow = sheetLinkHalf(component) === 'out' ? '→' : '←';
  return `${arrow} ${name}`;
}
