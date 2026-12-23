# Component Library

The one-line editor loads component definitions from `componentLibrary.json`. Each object in this array describes a subtype available in the palette.

```json
[
  {
    "subtype": "MLO",
    "label": "MLO",
    "icon": "icons/MLO.svg",
    "category": "panel",
    "ports": [{ "x": 0, "y": 20 }, { "x": 80, "y": 20 }],
    "schema": [
      { "name": "voltage", "label": "Voltage", "type": "number" }
    ]
  }
]
```

- `subtype` – unique identifier used in saved diagrams.
- `label` – text shown in the palette.
- `icon` – path to an SVG displayed on the palette button.
- `category` – optional explicit palette group. When omitted, the one-line loader derives it from `type` using the canonical category map.
- `ports` – either a numeric count used by Library Manager or an array of finite `{x, y}` coordinates used by the one-line renderer.
- `schema` – optional property descriptors with `name`, `label`, and `type`.

`subtype`, `label`, and `icon` are required and `subtype` must be unique. The
bundled library is validated against this same contract in automated tests. Use
`iconIEC` when an IEC 60617 rendering differs from the default ANSI/IEEE symbol.

## Guided Editing Workflow (No JSON Required)

Library Manager (`library.html`) includes a structured editor so non-technical users can maintain the component catalog without touching raw JSON:

1. Open **Library Manager**.
2. In **Components Manager**, use **Add Component** to create rows and fill subtype, label, category, icon, ports, and schema fields.
3. In **Categories Manager**, add/remove categories used by components.
4. In **Icons Mapping**, define icon key/path pairs.
5. Use inline validation hints to correct required fields before save.
6. Click **Save** to persist locally (and auto-sync to cloud when logged in), or **Save to Cloud** for explicit cloud save.

Advanced users can still use **Advanced JSON Editor (Power Users)**. Both editors stay synchronized.

### Production delivery

Library Manager loads its application dependencies through `dist/library.js` and keeps the large XLSX runtime as a separately cached vendor asset. This reduced a measured cold-start module graph from 18 script requests to 2 (3 since the page carries the shared header, which loads the undo patch library) without removing spreadsheet import/export or changing the page-local editing workflow. The build caps the application entry (`scripts/checkBundleBudgets.mjs`), while the browser performance contract rejects any startup increase beyond these scripts. Text in the advanced editor that can't be read leaves the lists as they were and names the line; nothing is saved until it can be read. See [Production module delivery architecture](study-module-delivery-architecture.md) for the dependency boundary and maintenance rules.

## Component Instance Properties

At runtime each placed component also carries these standard properties on its saved JSON object:

| Property | Type | Description |
|----------|------|-------------|
| `id` | string | Unique identifier (e.g. `n1712345678901`) |
| `type` | string | Resolved component type (`bus`, `breaker`, `load`, …) |
| `subtype` | string | Library subtype key |
| `x`, `y` | number | Canvas position in diagram units |
| `label` | string | Display tag shown on the diagram |
| `ref` | string | Linked schedule row id |
| `rotation` | number | 0, 90, 180, or 270 degrees |
| `flipped` | boolean | Mirror along primary axis |
| `locked` | boolean | When `true`, prevents selection/drag (Gap #41) |
| `layer` | string (optional) | Named layer id this component belongs to (Gap #51) — see [layer-management.md](layer-management.md) |
| `connections` | array | Outbound connection descriptors |
| `props` | object | Subtype-specific properties |

Add new objects to the JSON array and provide matching icons to extend the palette without modifying JavaScript code.

## Palette Favorites and Recent Symbols

The One-Line palette opens with the full component library available. Placing a symbol by click or drag/drop records it in **Favorites & Recent** (up to eight recent symbols), so commonly used equipment stays at the top of the palette. Right-click a palette item and choose **Add to Favorites** to keep it there permanently (up to twelve favorites); choose **Remove from Favorites** to unpin it. The palette context menu follows viewport coordinates while the page is scrolled, so its actions remain reachable beside the item that opened it. **Clear Recent** removes only recent history, never explicit favorites. These preferences are stored with the user's application settings, not in the shared project diagram.

For quick drafting, right-click a blank canvas area to add a Utility Source, Bus, Breaker, Transformer, or Panel at the snapped pointer location. **Repeat Last** in the Insert menu, **Repeat Last Symbol** in that canvas menu, or `Alt+R` places the most recently used palette symbol at the guided viewport location. These actions use the same library, grid snapping, undo, and recent-symbol tracking as ordinary palette placement.

Double-click a placed symbol label to edit it directly on the drawing. Press `Enter` or click away to save; press `Escape` to cancel. Label edits use normal project persistence and undo/redo. Text-box annotations use the same direct editor for their displayed text. Locked components, locked layers, and Live operator mode protect labels from editing.

Select a non-bus connection to reveal its blue waypoint handle. Drag the handle along its permitted axis to clean up a bend; grid snapping applies when the grid is enabled. Right-click a connection and choose **Place Waypoint Here** to create a controlled bend at the cursor, or **Reset Auto Route** to return it to automatic routing. Waypoint edits are saved and undoable; bus taps continue to use their automatic geometry.

Component context menus now distinguish **Lock Position** from **Lock Properties**. Position locking retains compatibility with existing locked drawings and prevents moving, nudging, deleting, or label repositioning. Property locking keeps the device available for review but makes its Properties editor read-only and blocks direct rename and property-paste actions. A locked layer protects both modes.

## Governed Manufacturer Catalog Fields

Product-bearing components also receive a shared catalog metadata baseline in the one-line editor:

| Field | Purpose |
|-------|---------|
| `manufacturer` / `model` | Human-readable manufacturer and model identity. |
| `catalog_number` | Approved manufacturer catalog number used by BOM, submittal, cost, and BIM export flows. |
| `approved_part` | Marks a selected part as approved for project use. |
| `catalog_source` | Source for the approval, such as an owner approved list, vendor quote, or datasheet reference. |
| `catalog_last_verified` | Last verification date in `YYYY-MM-DD` format. |
| `datasheet_url` | Link to the manufacturer datasheet or product page. |
| `bim_ref` | BIM family/type/shared-parameter reference. |
| `co2eKgPerUnit` | Item-level embodied carbon factor used by sustainability reports. |
| `epdSource` / `epdValidUntil` | EPD reference and validity date for sustainability traceability. |

Library validation rejects approved parts that do not include `catalog_source` and `catalog_last_verified`. This keeps manufacturer selections traceable before they feed equipment evaluation, estimates, BIM export, reports, and submittals.

Catalog confidence is calculated from the same metadata. Complete records include manufacturer/catalog identity, approved status, source/date, datasheet URL, BIM reference, standards/listing metadata, and EPD/CO2e evidence. Submittal exports include a traceability worksheet that lists each row's confidence status and missing evidence.

## Protective Device Inventory

The **Library Manager** also shows the bundled protective-device / TCC inventory.
Use its evidence-status filter and search field to find calculation-ready,
source-verified, standards-reference, or screening-only records before opening
the TCC study. To keep startup and filtering responsive as the catalog grows,
the table renders at most the first 200 matches and prompts users to refine the
filters when more results exist; search and evidence counts still cover the full
packed locator. The inventory is read-only: changes to custom component or
manufacturer defaults cannot silently alter an approved protective curve.
See [Protective Device Library Governance](protective-device-library-governance.md)
for the promotion requirements and review limitations.

## Default Motor Control and Disconnect Symbols

The shipped one-line palette includes dedicated motor-control entries for VFD, soft starter, FVNR starter, FVR starter, and combination starter. These components carry starter type, current limit/ramp, SCCR, voltage, phase, enclosure, and commissioning fields so they can be reviewed separately from the driven motor.

The protection palette also includes fused disconnect, non-fused disconnect, load-break switch, visible-blade disconnect, and contactor entries. These include load-break, fuse, withstand, SCCR, visible-open, and lockable fields where applicable.

## Study Input Coverage

The one-line property editor augments placed components with a **Studies** tab so study prerequisites are visible where users edit the equipment:

| Study | Prompted fields |
|-------|-----------------|
| Load Flow / Short Circuit | Rated voltage, source strength, impedance, transformer kVA/%Z/X/R, transformer LTC enabled/range/step/setpoint, cable length and R/X per length |
| Arc Flash | Clearing time, enclosure/open-air basis, electrode gap, working distance, enclosure height/width/depth, electrode configuration |
| TCC | Protective curve assignment, transformer inrush multiple/duration, motor locked-rotor/start/stall data, cable conductor size/material/temperature rating |
| Motor Start | HP, FLA, PF, efficiency, locked-rotor multiple, starter limits and ramp settings. Thevenin R/X, inertia and the load torque curve are blank until entered |
| Harmonics | Harmonic source flag, harmonic profile library selection, current/estimated-voltage order chart modal, editable spectrum, saved custom profiles, per-phase spectra, and short-circuit strength at the study bus |
| Reliability | MTBF and MTTR |

Study engines read both top-level component fields and nested `props` fields. This keeps imported/custom libraries usable even when the same engineering data is stored under `props`.

## Icons

Place custom SVG files under `icons/components/` and reference them in `componentLibrary.json`. Missing icons fall back to `icons/placeholder.svg`.

## Cloud Synchronization

The **Library Manager** (`library.html`) supports saving your component library to the server so it persists across devices and browser sessions.

### Saving to the Cloud

1. Open **Library Manager** from the navigation menu.
2. Edit via structured tables, upload a file, or update advanced JSON.
3. Click **Save to Cloud** — the library is sent to `PUT /api/v1/library` and a "☁ Synced" badge confirms success.

When you click the regular **Save** button while logged in, the library is also auto-synced to the cloud.

If the server returns **409 Version conflict**, Library Manager fetches the latest cloud copy and opens a conflict modal with three deterministic options:

- **Overwrite cloud with local edits**
  - Retries save against latest `baseVersion` and keeps the local payload.
- **Reload cloud version**
  - Replaces the editor with latest cloud data (no save attempt).
- **Merge non-conflicting changes**
  - Merges by `component.subtype`, unions categories/icons, flags subtype collisions for manual review, then retries save with updated `baseVersion`.

### Loading from the Cloud

On page load, the Library Manager automatically fetches your cloud library (if you are logged in) and populates the editor. To reload manually at any time, click **Load from Cloud**.

### Import Formats and Template Workbook

Library Manager imports `.json`, `.csv`, `.xlsx`, and `.xls` files. The page includes the bundled spreadsheet runtime, so its **Download Template** and Excel import flows work without relying on an external CDN.

- Use **Import mode → Replace library** to overwrite the current editor state.
- Use **Import mode → Merge into existing** to merge categories/icons and upsert components by `subtype`.
- Spreadsheet imports use workbook sheets documented in [componentLibraryTemplateSpec.md](componentLibraryTemplateSpec.md).
- Import safeguards reject oversized files before parsing (10 MB max file size, 10-sheet max workbook, 20,000-row max per sheet/CSV, 2,000-character max per cell, and 10,000 imported components max).

Use **Download Template** in Library Manager to export a starter workbook containing all supported sheets and sample rows.

If XLSX runtime is unavailable in the browser, spreadsheet import/export is disabled gracefully and the UI prompts you to use JSON/CSV instead.

### Sharing a Library

On the self-hosted server, saving to the cloud and sharing need the engineer or admin role. Click **Share Library** to generate a 30-day read-only share link. Send the URL to teammates; they can paste it into **Load Shared Library** (or open it directly in their browser) without needing an account.

Share tokens can be revoked at any time via `DELETE /api/v1/library/shares/:shareId`. See [api-reference.md](api-reference.md) for the full REST API.

### Approved Team Releases

Personal cloud libraries and link sharing are useful for individual standards. For a controlled organization baseline, use **Load Team Library**. It loads the latest approved component-library release for the signed-in deployment, including its publisher and release note.

An `admin` can use **Publish Team Release** to publish the library currently in the editor. Publication validates the same component contract used for local and personal-cloud saves, records an immutable versioned release, and adds an audit-log entry. Engineers, reviewers, and read-only users can load the latest team release but cannot change it. Publishing uses the current release version to prevent a stale browser session from silently replacing a newer approved release.

Team releases are deployment-scoped. Configure an initial administrator as described in [enterprise-auth.md](enterprise-auth.md) before using this workflow. A team release is a deliberate approved baseline; it does not automatically overwrite components already placed in existing projects.

### Fallback Behaviour

If you are not logged in, or the server is unreachable, the Library Manager falls back to browser `localStorage` and the static `componentLibrary.json` file — no data is lost.

## Acceptance Criteria Mapping

Workbook schema fields and component subtype names are treated as data, including names such as `__proto__` and `constructor`. Importing these names cannot change browser object prototypes before validation runs.

- Non-technical users can add/edit/delete library entries using structured tables only.
- Workbook import validates payloads and blocks save until issues are fixed.
- Cloud sync + conflict handling produce deterministic, user-readable outcomes.
- Admin-approved team releases provide a versioned, deployment-wide baseline without granting write access to ordinary users.
- Advanced JSON mode remains available and backward-compatible.
