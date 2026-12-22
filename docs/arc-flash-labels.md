# Arc Flash Warning Label Generation

## Overview

CableTrayRoute generates draft arc-flash warning labels from the one-line diagram after running an arc-flash study. The label format supports NFPA 70E field-marking review, but the software does not certify compliance. Labels are withheld whenever required study inputs remain unresolved.

- **Printed as a draft label sheet** — a print-optimized page with calculation-complete equipment labels arranged in a 2-column grid for controlled engineering review
- **Viewed as overlay badges** on the one-line diagram — compact signal-color badges showing incident energy and study status at a glance

The project engineer and employer remain responsible for the risk assessment, study validation, label content, field application, and applicable NFPA 70E edition.

---

## Regulatory Background

### NFPA 70E 2021 §130.5(H) — Equipment Labeling

> "Electrical equipment such as switchboards, panelboards, industrial control panels, meter socket enclosures, and motor control centers that are in other than dwelling units and are likely to require examination, adjustment, servicing, or maintenance while energized shall be field-marked with a label containing all of the following information..."

**Required label fields:**

| Field | Source in CableTrayRoute |
|---|---|
| Nominal system voltage | `nominalVoltage` on bus component |
| Arc flash boundary | Arc flash study `boundary` (mm) |
| Incident energy at working distance | Arc flash study `incidentEnergy` (cal/cm²) |
| PPE selection method | Incident-energy method; required arc rating is the calculated incident energy |
| Working distance | Arc flash study `workingDistance` (mm) |
| Upstream protective device | `upstreamDevice` from arc flash study |
| Date of study | `studyDate` from arc flash study |

### Signal Word Selection (ANSI Z535)

The generated draft defaults to **WARNING** with an orange banner. It does not
infer **DANGER** from a 40 cal/cm² threshold. If a project hazard assessment
specifically determines that the DANGER signal word is appropriate, callers can
provide `signalWord: 'DANGER'`; that determination is outside the incident-energy
calculation.

---

## Workflow

### Step 1 – Run the Arc Flash Study

1. Open the **One-Line Diagram** page (`oneline.html`)
2. Open the **Studies** panel (toolbar button or keyboard shortcut)
3. Click **Arc Flash** — this automatically runs Short Circuit first, then computes IEEE 1584-2018 incident energy for every bus component

### Step 2 – Export Draft Labels for Review

After the arc flash study completes, label export is available only for results with no unresolved `requiredInputs` and with complete voltage, working-distance, clearing-time, boundary, and upstream-device data. A protective-device curve below `calculation_ready`, or an arcing current outside the recorded total-clearing curve domain, leaves a required input unresolved and withholds that location from label export. A 0.2 s fallback remains a screening assumption, not an issue-ready clearing time. When the arcing current is below the lowest current on the device curve, the device may never clear the arc: the study uses the maximum arc duration, says the device may not clear the arc in the notes, and withholds the label. The same maximum limits a device that does trip but takes longer. It is 2 s (IEEE 1584-2018 practice where a person can move away) unless **Maximum arc duration** on the Arc Flash page says otherwise. For equipment with its main inside, set **Arc Flash Location** on the One-Line to "Line side of main" to take the main out of the clearing time. How the clearing time is built from relay, breaker, and fuse data is described in the [calculation accuracy review](calculation-accuracy-review.md#arc-flash-clearing-time).

Saved arc-flash results store `boundary` and `workingDistance` in millimetres. When a project, sample, or saved result records `boundaryUnit` as inches, feet, centimetres, or metres, or records `workingDistanceIn`, CableTrayRoute converts the values to millimetres when the project is migrated or imported. A result is marked **Invalid result** and withheld from label export when its incident energy exceeds 1.2 cal/cm² but its arc-flash boundary is more than 10% shorter than the working distance (455 mm when none is recorded), because the boundary is by definition farther away than any point that receives more than 1.2 cal/cm². The 10% allowance covers IEEE 1584-2018's separate interpolation of energy and boundary for 0.6–15 kV equipment, which can leave a correct boundary a few percent inside the working distance just above 1.2 cal/cm²; a boundary recorded in inches but read as millimetres is about 25 times too short. The same status applies to a boundary still tagged with a non-millimetre unit. The Arc Flash page shows these locations as invalid with the reason "check boundary units" instead of a boundary distance, one-line overlay badges show "AFB: invalid, check units", and the CSV report lists the reason in the location's notes.

1. Click **Export Draft Report & Eligible Labels**
2. The report includes every calculated location, including calculation status, unresolved inputs, clearing-time provenance, protective-device evidence status, source fingerprint, model assumptions, and model-range status
3. Only calculation-complete locations produce label drafts; incomplete locations are withheld and remain identified in the report
4. Every generated label carries a visible **DRAFT** watermark. Complete the authenticated engineering review and the employer's field-label controls outside this export before producing labels for field application

**Label size:** 6 in × 4 in per label (matches standard industrial arc flash label stock)

### Step 3 – Enable Diagram Overlay (Optional)

Check **Show Label Overlays** in the Studies panel to toggle compact signal-color badge overlays on the one-line diagram at each analyzed bus. Each badge shows:

- Signal color banner (orange = WARNING, red = DANGER)
- Signal word
- Incident-energy PPE selection method
- Incident energy in cal/cm²

Overlays are for visual reference only and are not printed when exporting the diagram.

---

## Label Format

Each label is a 6 in × 4 in SVG document. The default layout:

```
┌────────────────────────────────────────┐
│ ▲  WARNING / DANGER (signal banner)    │
│ !  ARC FLASH HAZARD                    │
├────────────────────────────────────────┤
│ Equipment Tag:        MCC-1            │
│ Nominal Voltage:      480 V            │
│ Incident Energy:      8.50 cal/cm² @ 18 in│
│ Working Distance:     18 in (455 mm)   │
│ Arc Flash Boundary:   5 ft (1524 mm)   │
│ Limited Approach:     Not Applicable   │
│ Restricted Approach:  11.8 in (300 mm) │
│ Upstream Device:      CB-1A            │
│ PPE Method: Incident Energy  2026-04-07│
└────────────────────────────────────────┘
```

---

## Individual SVG Downloads

When the user explicitly exports, CableTrayRoute downloads one individual, watermarked `.svg` label draft per eligible equipment item alongside the `arcflash.csv` and `arcflash.pdf` reports. These files are review artifacts and are not authorized for field application by the software.

File names are derived from the equipment tag (e.g., `MCC-1.svg`).

---

## Customising the Label Template

The label layout is driven by the SVG template at `reports/templates/arcflashLabel.svg`. If that file exists, it takes priority over the built-in default template in `reports/labels.mjs`.

To customise:
1. Copy the default template SVG from `reports/labels.mjs` (the `template` string) into `reports/templates/arcflashLabel.svg`
2. Edit dimensions, fonts, logo placement, or field layout as needed
3. Keep all `{{key}}` placeholder tokens — they are replaced at generation time with study result values

Available placeholder tokens:

| Token | Value |
|---|---|
| `{{signalWord}}` | `WARNING` or `DANGER` |
| `{{signalColor}}` | Hex color for the signal banner |
| `{{equipmentTag}}` | Equipment identifier |
| `{{voltage}}` | Formatted system voltage |
| `{{incidentEnergy}}` | Incident energy with unit and working distance |
| `{{workingDistance}}` | Verbose working distance (ft/in and mm) |
| `{{arcFlashBoundary}}` | Arc flash boundary (ft/in and mm) |
| `{{limitedApproach}}` | Limited approach boundary |
| `{{restrictedApproach}}` | Restricted approach boundary |
| `{{upstreamDevice}}` | Upstream protective device name |
| `{{ppeCategory}}` | PPE selection method (`Incident Energy`) |
| `{{studyDate}}` | Date of arc flash study (YYYY-MM-DD) |

---

## Approach Boundaries and Report Formatting

Limited and restricted approach boundaries come from NFPA 70E-2024 Table 130.4(E)(a) for AC systems. Values were transcribed from a published copy of the 2024 table; confirm them against the edition your site has adopted.

| Nominal voltage (phase to phase) | Limited approach (exposed fixed part) | Restricted approach |
| --- | --- | --- |
| 50–150 V | 3 ft 6 in (1067 mm) | Avoid contact |
| 151–750 V | 3 ft 6 in (1067 mm) | 1 ft 0 in (305 mm) |
| 751 V–5 kV | 3 ft 6 in (1067 mm) | 2 ft 1 in (635 mm) |
| 5.1–15 kV | 5 ft 0 in (1524 mm) | 2 ft 2 in (660 mm) |
| 15.1–36 kV | 6 ft 0 in (1829 mm) | 2 ft 7 in (787 mm) |
| 36.1–46 kV | 8 ft 0 in (2438 mm) | 2 ft 10 in (864 mm) |
| 46.1–72.5 kV | 8 ft 0 in (2438 mm) | 3 ft 4 in (1016 mm) |
| 72.6–121 kV | 8 ft 0 in (2438 mm) | 3 ft 9 in (1143 mm) |
| 121.1–145 kV | 10 ft 0 in (3048 mm) | 4 ft 4 in (1321 mm) |
| 145.1–169 kV | 11 ft 8 in (3556 mm) | 4 ft 10 in (1473 mm) |
| 169.1–242 kV | 13 ft 0 in (3962 mm) | 6 ft 8 in (2032 mm) |
| 242.1–362 kV | 15 ft 4 in (4674 mm) | 11 ft 2 in (3410 mm) |
| 362.1–420 kV | 19 ft 0 in (5791 mm) | 14 ft 0 in (4267 mm) |
| 420.1–550 kV | 19 ft 0 in (5791 mm) | 16 ft 8 in (5080 mm) |
| 550.1–800 kV | 23 ft 9 in (7239 mm) | 22 ft 7 in (6883 mm) |

The restricted approach boundary includes the inadvertent-movement adder and assumes an elevation not exceeding 900 m (3000 ft). Above 800 kV, no approach distance is assigned and the label says so.

Label and report formatting:

- **Voltages** print as exact kilovolts: 12,470 V is "12.47 kV", not a rounded "12.5 kV".
- **Distances** round the total to 0.1 in before splitting into feet and inches, so a value just under a whole foot prints "3 ft", never "2 ft 12 in".
- **Template values** that contain `$` (for example `PNL-$$1`) are inserted literally.
- **CSV and PDF reports** put units in the column headers (`incidentEnergy (cal/cm²)`, `boundary (mm)`, `clearingTime (s)`, and so on). The CSV is written with a UTF-8 byte-order mark so Excel shows "cal/cm²" correctly.
- **Scope:** when the page's scope selector names one location, the report and label drafts cover only that location.

## Implementation Notes

- **Module:** `reports/arcFlashReport.mjs` — `buildLabelSheetHtml()`, `openLabelPrintWindow()`
- **Label renderer:** `reports/labels.mjs` — `generateArcFlashLabel(data)`
- **Overlay renderer:** `oneline.js` — `renderArcFlashLabelOverlays(svg)`
- **Tests:** `tests/arcFlashLabels.test.mjs` (17 assertions)
- **Standard:** NFPA 70E 2021 §130.5(H), ANSI Z535 signal word hierarchy
