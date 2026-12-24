# Tray Hardware BOM — Fitting Detection

The Tray Hardware BOM derives fittings, supports and straight/cover sections from tray geometry.

## Fittings

Tray endpoints within 0.5 ft of each other form a junction:

| Trays meeting | Result |
|---------------|--------|
| 2, collinear (≤ 10° bend), same width | Splice plate |
| 2, collinear, different width | Reducer |
| 2, angled | Elbow (each angle is a line of its own) |
| 3 | Tee |
| 4 | Cross |

**Branches off a continuous run.** A tray whose end lands on the *interior* of another tray
(a side branch off a long run) has no matching endpoint on that run, so it is detected
separately: one branch end is a **tee**, and two branch ends meeting from opposite sides at the
same spot are a **cross**. These fittings carry `basis: "branch-on-run"`. Branches whose
ends are not within 0.5 ft of any other tray produce no fitting.

## Supports and sections

Supports are placed at each end plus intermediate supports at the support spacing, which starts from the **Tray Support
Spacing** of the Design Basis on the Dashboard (10 ft unless you change it), as in Spool Sheets and the Cost Estimate. No
span exceeds the rated span of the selected NEMA VE 1 load class: where that is shorter, the tray gets the closer supports
and a note. Before December 2026 the supports were at the rated span itself, so a list made then has fewer. A cable load above the class rating shortens the span and adds a
load note to that tray; a lighter load never lengthens it. The Optimal Route BOM export works out each
tray's load from its routed cables and also notes cables whose weight is missing. See
[Support Span and Cable Weights](support-span.md).
Straight sections are counted in standard lengths (12 ft by default). The length of the fittings is not taken off.

Each tray takes the weight of its own cables from the Cable Schedule. The typed cable weight is used only for a tray
without cables. With neither, the spacing is checked against the rated span alone and the answer names the tray.

## Covers

Covers follow the Cover column of the Raceway Schedule, on this page and in the BOM export of Optimal Route. A blank
cover gets none, and the page names those trays. Covers can also be put on every tray, or on none.

## Runs without a route

"Runs typed here" counts a run from its length, inside width and number of fittings, with no project. Nothing is saved.

## Parts from the catalog

Pressing a product puts its part number and list price on the lines that it fits: the same kind, width, material,
section length and elbow angle. Depth is not compared. The choice lasts until the page is left, and the Excel export
holds it.
