import { preliminaryMotorNotice } from '../design-synthesis/preliminaryProjectNotice.mjs';
import { applyDxfImport } from './dxfImportModel.mjs';
import { applyPdfImport } from './pdfImportModel.mjs';
import { loadPdfJs } from './loadPdfJs.mjs';
import { buildDiagramExportData, importedSheets, migrateOneLineDiagram, sanitizeDiagramExport } from './diagramFileModel.mjs';
import { clearPixelCableLengths, pixelLengthMessage } from './pixelCableLengths.mjs';
export { buildDiagramExportData, migrateOneLineDiagram, sanitizeDiagramExport };

export function createDiagramFileController({
  documentRef,
  windowRef,
  URLRef,
  BlobCtor,
  setTimeoutFn,
  getSheets,
  getScenario,
  getOneLine,
  getStudies,
  diagramVersion,
  switchScenario,
  getDiagramScale = () => null,
  normalizeDiagramScale,
  applyDiagramScale,
  applyTemplates,
  normalizeComponent,
  applySheets,
  loadSheet,
  renderSheetTabs,
  save,
  showToast,
  showNotice = () => {}
}) {
  const downloadJson = (payload, filename, { deferRevoke = false } = {}) => {
    const blob = new BlobCtor([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const link = documentRef.createElement('a');
    const url = URLRef.createObjectURL(blob);
    link.href = url;
    link.download = filename;
    const parent = documentRef.body || documentRef.documentElement;
    if (parent) parent.appendChild(link);
    link.click();
    if (link.parentNode) link.parentNode.removeChild(link);
    else link.remove?.();
    if (deferRevoke) setTimeoutFn(() => URLRef.revokeObjectURL(url), 0);
    else URLRef.revokeObjectURL(url);
  };

  const exportDiagram = () => {
    const sheets = getSheets();
    const notice = preliminaryMotorNotice({ oneLine: { sheets } });
    downloadJson(buildDiagramExportData(sheets, notice, { version: diagramVersion, scale: getDiagramScale() }), 'oneline.json');
  };

  const exportDiagnostics = () => {
    try {
      const scenario = getScenario() || 'default';
      const safeScenario = scenario.replace(/[^a-z0-9-_]+/gi, '_') || 'default';
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const payload = sanitizeDiagramExport({
        exportedAt: new Date().toISOString(),
        scenario,
        oneLine: getOneLine(),
        studies: getStudies()
      }, new WeakSet(), windowRef);
      downloadJson(payload, `oneline-diagnostics-${safeScenario}-${timestamp}.json`, { deferRevoke: true });
      showToast('One-line diagnostics exported');
    } catch (error) {
      console.error('Failed to export one-line diagnostics', error);
      showToast('Failed to export one-line diagnostics');
    }
  };

  const importDiagram = async data => {
    if (data.meta?.scenario) switchScenario(data.meta.scenario);
    const migrated = migrateOneLineDiagram(data, diagramVersion);
    const scale = normalizeDiagramScale(migrated.scale);
    applyDiagramScale(scale);
    // A file without templates leaves the reader's own alone.
    if (Array.isArray(data.templates)) applyTemplates(data.templates);
    const lengths = clearPixelCableLengths({ sheets: importedSheets(migrated.sheets, normalizeComponent), scale });
    const { sheets } = lengths;
    applySheets(sheets);
    if (sheets.length) {
      loadSheet(0, { skipCurrentSave: true });
      renderSheetTabs();
      save();
    }
    const lengthNotice = pixelLengthMessage(lengths);
    if (lengthNotice) showNotice('Cable lengths to check', lengthNotice);
  };

  const handleImport = async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (/\.pdf$/i.test(file.name)) await applyPdfImport(await file.arrayBuffer(), file.name, { loadPdfJs, importDiagram, showToast, log: console.info });
      else if (/\.dxf$/i.test(file.name)) await applyDxfImport(await file.text(), file.name, { importDiagram, showToast, log: console.info });
      else await importDiagram(JSON.parse(await file.text()));
    } catch (error) {
      console.error('Failed to import diagram', error);
    }
    event.target.value = '';
  };

  return { exportDiagnostics, exportDiagram, handleImport, importDiagram };
}
