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
//
// The review close-out (Dec 22 2026) added about 4 to 5 kB to every bundle that loads a project: the
// unsaved-changes question, share links that open as a separate project, the session warning and
// the project name rule. The fault, sizing and voltage-propagation fixes make up the rest (12 to 31 kB in all). The
// second half added 6 to 50 kB: series devices and load cables in load flow, one size reader and conductor
// data source, transformer and cable damage curves, and the One-Line row, link and share questions. Budgets
// are the measured size plus about 3 kB.
//
// The first four UI and UX changes (Dec 22 2026) added 33 to 59 kB: tool search over every page with its
// search words and the wide menu, results kept without a project, hiding results whose inputs changed, one
// cable length and fault current reader, and the "Not checked" states.
// Steps 5 to 14 of the UI and UX plan (Dec 23 2026) added 170 to 300 kB, and about 20 kB to pages with no study:
// showing metric, source tags, the answer line and input drawings, what changed since a run, named cases, site data,
// and the readers that take a value from the project. The short pages grew most, since they share all of it.
//
// The new look (Dec 24 2026) added 10 to 15 kB to every page: the left rail with the project steps, the phone's bar and
// what they read. The design rules behind the steps are in dist/projectSteps.js, which the pages share.
export const BUNDLE_BUDGETS = Object.freeze({
  'workflowdashboard.js': 1_238_000, // was 1_224_000 before the new look; earlier 1_210_000 before the engineer sign-off for motors (analysis/designSynthesisMotorSignoff.mjs and SHA-256, about 11 kB); earlier 1_174_000 before the studies were checked against published examples; earlier 835_000 before steps 5 to 14 of the UI and UX plan; earlier 831_000 before the peak, momentary and high-voltage fuse checks (analysis/peakDuty.mjs, about 6 kB); earlier 769_000 before the UI and UX changes; earlier 754_000 before the cable damage check found schedule rows on the drawing (analysis/cableFaultEnds.mjs, about 15 kB); earlier 743_000 before the cable damage check joined off-page links (analysis/sheetLinkJoin.mjs, about 10 kB); earlier 695_000 before the review close-out; earlier 672_000 before the Dec 22 2026 third-review fixes; earlier 660_000; Dec 21 2026 deep-review fixes (#1951-#1974)
  'shortCircuit.js': 927_000, // was 925_000 before the ground-fault trips of breakers; earlier 923_000 before the Eaton trip dials (analysis/tripUnitCurve.mjs); earlier 909_000 before the new look; earlier 895_000 before the studies were checked against published examples; earlier 643_000 before steps 5 to 14 of the UI and UX plan; earlier 589_000 before the UI and UX changes; earlier 556_000 before the review close-out; earlier 524_000 before the Dec 22 2026 third-review fixes; earlier 511_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 495_000 (IndexedDB storage, subsystems)
  'iec60909.js': 924_000, // was 922_000 before the ground-fault trips of breakers; earlier 920_000 before the Eaton trip dials (analysis/tripUnitCurve.mjs); earlier 906_000 before the new look; earlier 892_000 before the studies were checked against published examples; earlier 633_000 before steps 5 to 14 of the UI and UX plan; earlier 582_000 before the UI and UX changes; earlier 549_000 before the review close-out; earlier 517_000 before the Dec 22 2026 third-review fixes; earlier 506_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 490_000 (IndexedDB storage, subsystems)
  'arcFlash.js': 999_000, // was 997_000 before the ground-fault trips of breakers; earlier 992_000 before breakers with trip dials (analysis/tripUnitCurve.mjs, about 4 kB); earlier 974_000 before the new look; earlier 960_000 before the studies were checked against published examples; earlier 633_000 before steps 5 to 14 of the UI and UX plan; earlier 587_000 before the UI and UX changes; earlier 553_000 before the review close-out; earlier 516_000 before the Dec 22 2026 third-review fixes; earlier 506_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 490_000 (IndexedDB storage, subsystems)
  // Raised from 835_000 for the off-page link join (analysis/sheetLinkJoin.mjs, about 5 kB minified),
  // which the short-circuit study and the TCC device context both use.
  'tcc.js': 1_245_000, // was 1_242_000 before the ground-fault trips of breakers; earlier 1_237_000 before breakers with trip dials (analysis/tripUnitCurve.mjs, about 4 kB); earlier 1_223_000 before the new look; earlier 1_208_000 before the studies were checked against published examples; earlier 1_002_000 before steps 5 to 14 of the UI and UX plan; earlier 949_000 before the UI and UX changes; earlier 910_000 before the review close-out; earlier 876_000 before the Dec 22 2026 third-review fixes; earlier 857_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 840_000 (IndexedDB storage, subsystems)
  // One bundle for oneline.html (oneline.js, dataStore, scenarios, project
  // manager); it replaced about 167 unbundled module requests.
  // Raised from 1_230_000 for the alert calculation and fix, review package, DXF and PDF import modules.
  'oneline.js': 1_883_000, // was 1_881_000 before the ground-fault trips of breakers; earlier 1_864_000 before the new look; earlier 1_850_000 before the engineer sign-off for motors (analysis/designSynthesisMotorSignoff.mjs and SHA-256, about 11 kB); earlier 1_803_000 before the studies were checked against published examples; earlier 1_555_000 before steps 5 to 14 of the UI and UX plan; earlier 1_552_000 before the peak, momentary and high-voltage fuse checks (analysis/peakDuty.mjs, about 6 kB); earlier 1_502_000 before the UI and UX changes; earlier 1_422_000 before the review close-out; earlier 1_365_000 before the Dec 22 2026 third-review fixes; earlier 1_342_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 1_334_000 (two-phase helper, remote-edit sync, phase labels, shared escapeHtml, nudge coalescing; Dec 2026 review PRs); 1_310_000 before the split's dependency objects, IndexedDB storage, subsystems
  // The Library Manager page code moved here from a 1,456-line inline module
  // (library.html dropped from 74 KB to 12 KB), so the CSP needs no 'unsafe-inline'.
  'library.js': 667_000, // was 653_000 before the new look; earlier 648_000 before the tray limit of Optimal Route followed the NEC; earlier 229_000 before this page loaded the shared header (site.js, Dec 23 2026); earlier 207_000 before steps 5 to 14 of the UI and UX plan; earlier 174_000 before the UI and UX changes; earlier 171_000 before the review close-out; earlier 160_000 (IndexedDB storage)
  // Lossless storage and its preservation guards add roughly 10 kB to these
  // entries; keeping the codec inline preserves their single startup request.
  'harmonics.js': 821_000, // was 807_000 before the new look; earlier 795_000 before the studies were checked against published examples; earlier 465_000 before steps 5 to 14 of the UI and UX plan; earlier 421_000 before the UI and UX changes; earlier 262_000 before this page loaded the shared header (site.js, Dec 22 2026); earlier 246_000 before the review close-out; earlier 233_000 before the Dec 22 2026 third-review fixes; earlier 222_000 (IndexedDB storage)
  'loadFlow.js': 944_000, // was 930_000 before the new look; earlier 916_000 before the studies were checked against published examples; earlier 676_000 before steps 5 to 14 of the UI and UX plan; earlier 629_000 before the UI and UX changes; earlier 446_000 before this page loaded the shared header (site.js, Dec 22 2026); earlier 411_000 before the review close-out; earlier 399_000 before load flow read cable sizes (analysis/drawnCableImpedance.mjs, about 10 kB); earlier 372_000 before the Dec 22 2026 third-review fixes; earlier 365_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 345_000 (IndexedDB storage, subsystems, a reference bus per separately fed part)
  'motorStart.js': 784_000, // was 770_000 before the new look; earlier 756_000 before the studies were checked against published examples; earlier 508_000 before steps 5 to 14 of the UI and UX plan; earlier 461_000 before the UI and UX changes; earlier 281_000 before this page loaded the shared header (site.js, Dec 22 2026); earlier 260_000 before the review close-out; earlier 244_000 before the Dec 22 2026 third-review fixes; earlier 236_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 225_000 (IndexedDB storage)
  'contingency.js': 938_000, // was 924_000 before the new look; earlier 906_000 before the studies were checked against published examples; earlier 672_000 before steps 5 to 14 of the UI and UX plan; earlier 625_000 before the UI and UX changes; earlier 441_000 before this page loaded the shared header (site.js, Dec 22 2026); earlier 406_000 before the review close-out; earlier 394_000 before load flow read cable sizes; earlier 367_000 before the Dec 22 2026 third-review fixes; earlier 360_000 before the Dec 21 2026 deep-review fixes (#1951-#1974); earlier 340_000 (IndexedDB storage, subsystems, a reference bus per separately fed part)
  'transientstability.js': 750_000, // was 736_000 before the new look; earlier 730_000 before the studies were checked against published examples; earlier 495_000 before steps 5 to 14 of the UI and UX plan; earlier 446_000 before the UI and UX changes; earlier 422_000 before the review close-out; earlier 405_000 before the Dec 22 2026 third-review fixes; earlier 401_000; Dec 21 2026 deep-review fixes (#1951-#1974); earlier 390_000 (IndexedDB storage)
  'equipmentevaluation.js': 800_000, // was 786_000 before the new look; earlier 779_000 before the studies were checked against published examples; earlier 505_000 before steps 5 to 14 of the UI and UX plan; earlier 500_000 before the peak, momentary and high-voltage fuse checks (analysis/peakDuty.mjs, about 6 kB); earlier 455_000 before the UI and UX changes; earlier 434_000 before the cable damage check found schedule rows on the drawing (analysis/cableFaultEnds.mjs and drawnCableImpedance.mjs, about 20 kB); earlier 421_000 before the cable damage check joined off-page links (analysis/sheetLinkJoin.mjs, about 10 kB); earlier 391_000 before the review close-out; earlier 371_000 before the Dec 22 2026 third-review fixes; earlier 360_000 (IndexedDB storage)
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
