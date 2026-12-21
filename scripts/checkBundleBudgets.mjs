import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Storing projects larger than localStorage in IndexedDB (src/storage/, about 9.7 kB minified in
// every bundle that loads a project) raised by 11_000 each budget it pushed over or left within a
// few hundred bytes of. Subsystems (docs/one-line-subsystems.md) then added the subsystem join to
// analysis/sheetLinkJoin.mjs, about 4.7 kB minified in every bundle with a study that follows
// off-page links, and the subsystem editor to the one-line bundle. The comment on each raised entry
// gives the value before.
export const BUNDLE_BUDGETS = Object.freeze({
  'workflowdashboard.js': 672_000, // was 660_000; Dec 21 2026 deep-review fixes (#1951-#1974)
  'shortCircuit.js': 524_000, // was 511_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 495_000 (IndexedDB storage, subsystems)
  'iec60909.js': 517_000, // was 506_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 490_000 (IndexedDB storage, subsystems)
  'arcFlash.js': 516_000, // was 506_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 490_000 (IndexedDB storage, subsystems)
  // Raised from 835_000 for the off-page link join (analysis/sheetLinkJoin.mjs, about 5 kB minified),
  // which the short-circuit study and the TCC device context both use.
  'tcc.js': 876_000, // was 857_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 840_000 (IndexedDB storage, subsystems)
  // One bundle for oneline.html (oneline.js, dataStore, scenarios, project
  // manager); it replaced about 167 unbundled module requests.
  // Raised from 1_230_000 for the alert calculation and fix, review package, DXF and PDF import modules.
  'oneline.js': 1_365_000, // was 1_342_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 1_334_000 (two-phase helper, remote-edit sync, phase labels, shared escapeHtml, nudge coalescing; Dec 2026 review PRs); 1_310_000 before the split's dependency objects, IndexedDB storage, subsystems
  // The Library Manager page code moved here from a 1,456-line inline module
  // (library.html dropped from 74 KB to 12 KB), so the CSP needs no 'unsafe-inline'.
  'library.js': 171_000, // was 160_000 (IndexedDB storage)
  // Lossless storage and its preservation guards add roughly 10 kB to these
  // entries; keeping the codec inline preserves their single startup request.
  'harmonics.js': 233_000, // was 222_000 (IndexedDB storage)
  'loadFlow.js': 372_000, // was 365_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 345_000 (IndexedDB storage, subsystems, a reference bus per separately fed part)
  'motorStart.js': 244_000, // was 236_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 225_000 (IndexedDB storage)
  'contingency.js': 367_000, // was 360_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 340_000 (IndexedDB storage, subsystems, a reference bus per separately fed part)
  'transientstability.js': 405_000, // was 401_000; Dec 21 2026 deep-review fixes (#1951-#1974); earlier 390_000 (IndexedDB storage)
  'equipmentevaluation.js': 371_000, // was 360_000 (IndexedDB storage)
});

export function evaluateBundleSizes(sizes, budgets = BUNDLE_BUDGETS) {
  return Object.entries(budgets).flatMap(([file, budget]) => {
    const bytes = sizes[file];
    if (!Number.isFinite(bytes)) return [`${file} is missing`];
    if (bytes > budget) return [`${file} is ${bytes} bytes; budget is ${budget} bytes`];
    return [];
  });
}

export function inspectBundleBudgets(distDirectory = path.join(root, 'dist')) {
  const sizes = Object.fromEntries(Object.keys(BUNDLE_BUDGETS).map(file => {
    const filePath = path.join(distDirectory, file);
    return [file, fs.existsSync(filePath) ? fs.statSync(filePath).size : null];
  }));
  return { sizes, failures: evaluateBundleSizes(sizes) };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const result = inspectBundleBudgets();
  Object.entries(BUNDLE_BUDGETS).forEach(([file, budget]) => {
    const bytes = result.sizes[file];
    console.log(`[bundle-budget] ${file}: ${bytes ?? 'missing'}/${budget} bytes`);
  });
  if (result.failures.length) {
    result.failures.forEach(failure => console.error(`[bundle-budget] ${failure}`));
    process.exitCode = 1;
  } else {
    console.log('[bundle-budget] Protected entry bundles pass.');
  }
}
