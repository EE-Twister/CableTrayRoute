# One-Line review package

**Export, Export review package (HTML)** writes one self-contained HTML file for a reviewer: the sheet's diagram, the study alerts with the calculation behind each and any proposed fix, a summary of the studies behind them, and a content hash. It needs no network, no server and no account, so it can be emailed or attached to a submittal. The model is `src/one-line-review-package` (`src/one-line/reviewPackageModel.mjs`); the export is `exportReview` in `exporters/image.js`.

## What the reviewer sees

- A status line: **Package intact** when the contents match the recorded hash, **Package has been modified** when they do not. The page recomputes the hash itself from the data embedded in the file.
- The diagram as an SVG, then each alert (critical first) with a **Calculation** disclosure, then the studies stored with the diagram and how many results each holds: buses for a load flow (each bus once, even when an unbalanced study stores a row per phase), rows for a page that saves a results list, and components for a result keyed by component. Run metadata is not counted.
- A review form: reviewer name, decision (approved, approved with comments, changes requested) and comments. **Download review record** saves a small JSON file with those, the time, and the package hash, to send back.

## What the hash does and does not prove

The hash is an **integrity check**. It shows the file is unchanged since it was produced and that a review record refers to exactly that content. It is **not a signature**: anyone who edits the file can also recompute the hash, and the reviewer name is whatever the reviewer types. Proving who produced or reviewed a package needs a signature from an authenticated account, which this does not provide. The page says so.

## Limits

- One sheet per package, as drawn when exported.
- Alerts are recomputed from the diagram and the stored study results at export time; the package records those, it does not re-run any study.
- A hosted, commentable review (a link a colleague opens, with threaded comments and approvals tied to accounts) is not built.
