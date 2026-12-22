/** The Submittal Package's compliance section as an HTML string. */
import { COMPLIANCE_STATUS_TEXT } from '../../analysis/complianceStatements.mjs';
import { escapeText } from './resultViz.mjs';

const CLASS = {
  complies: 'result-ok', 'does-not-comply': 'result-fail', 'not-confirmed': 'result-warn', 'not-checked': 'result-na',
};

export function complianceSectionHtml(compliance, necEdition) {
  const rows = compliance.statements.map(row => `<tr>
        <th scope="row">${escapeText(row.subject)}</th>
        <td>${escapeText(row.reference)}</td>
        <td class="status-badge ${CLASS[row.status]}">${COMPLIANCE_STATUS_TEXT[row.status]}</td>
        <td>${escapeText(row.text)}</td>
      </tr>`).join('');
  const errors = compliance.openErrors.map(finding => `<li><strong>${escapeText(finding.ruleId)}, ${escapeText(finding.location)}:</strong> ${escapeText(finding.message)}</li>`).join('');
  return `
    <section class="submittal-section submittal-compliance" aria-label="Code compliance statement">
      <h2>Code Compliance Statement</h2>
      <p>Each result below comes from a check of this project's schedules and saved routes. "Complies" means that every
      item of that kind was checked and none failed.</p>
      <table class="result-table submittal-table" aria-label="Code compliance results">
        <thead><tr><th scope="col">Subject</th><th scope="col">Reference</th><th scope="col">Result</th><th scope="col">Basis</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${compliance.editionNote ? `<p>${escapeText(compliance.editionNote)}</p>` : ''}
      <h3>Open design rule errors</h3>
      ${errors ? `<ul>${errors}</ul>` : `<p>${compliance.drcStatus === 'not-checked' ? 'Nothing was checked, so no errors are listed.' : 'No open errors in what was checked.'}</p>`}
      <p>Codes and standards named for this project. This list is not a statement of compliance.</p>
      <ul>
        <li><strong>NFPA 70 NEC ${escapeText(necEdition)}</strong>, National Electrical Code</li>
        <li><strong>NEMA VE 1-2017</strong>, Cable Tray Systems (load class, fill, support span)</li>
        <li><strong>IEEE Std 835</strong>, Standard Power Cable Ampacity Tables</li>
        <li><strong>NFPA 70E</strong>, Standard for Electrical Safety in the Workplace</li>
      </ul>
    </section>`;
}
