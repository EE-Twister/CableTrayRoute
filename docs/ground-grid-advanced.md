# Advanced Ground Grid — Methodology and Limitations

## Overview

This document describes the advanced ground grid features added in Gap #74: two-layer
soil model fitting from Wenner measurements, irregular polygon grid geometry, a
screening-level hazard map, and an inspection risk-point table.

The base IEEE 80 rectangular screening workflow is unchanged. The new tabs extend it
with higher-fidelity inputs and a richer result set, while clearly marking results as
"screening-level" so users know when to escalate to a specialist tool.

---

## The answer and the map

After **Analyze Ground Grid** the page says first whether a person can touch the equipment and take a step safely while
the fault lasts. Each voltage stands on a bar with its limit. A ground potential rise above the touch limit asks for a
review of what can carry that voltage off the site. The page keeps no result: a changed input takes the answer away.

The colors on the plan show one check at a time: the one closer to its limit, or touch or step if you pick it. They run
from green over yellow at half of the limit to red at the limit. The scale in the corner marks the calculated voltage and
the limit. Where in the grid the voltage is high is an estimate from the conductor spacing.

## Values from the project

Soil resistivity comes from Site data. With a named project, **Where is the earth fault?** lists the places on the
One-Line. The one you pick gives its line-to-ground fault current from Short Circuit and its clearing time from Arc Flash.
The current is the whole earth fault current. Multiply it by the share that returns through the grid and by the decrement
factor. If a study has no value there, the field is left blank and says so.

Soil resistivity, current, time, body weight, burial depth and conductor diameter on the Irregular Grid tab follow the
first tab until you type them there.

## Soil Model Tab

The list of measurements starts blank. **Load an example** shows what a survey looks like. A soil fitted to the example
can't be used in either grid.

### Wenner Four-Electrode Method

The Wenner array uses four equally spaced surface electrodes (spacing `a`). The two
outer electrodes inject current; the two inner electrodes measure voltage. The apparent
resistivity is:

```
ρa = 2π a (V/I)
```

By repeating the measurement at increasing spacing `a`, deeper soil layers contribute
more to the reading. A typical field survey covers spacings from 0.5 m to 30 m.

### Seasonal Soil Resistivity

Enter the highest seasonal value, normally dry or frozen soil. Grid resistance, GPR,
mesh voltage and step voltage all rise in proportion to soil resistivity, so a wet-season
reading understates them.

### Surface Layer Credit

A crushed-stone or asphalt surface raises the tolerable touch and step voltages. The
credit is applied only when both the surface resistivity and a thickness above zero are
entered. If either one is missing, the limits are those of bare soil and the results ask
for the missing value.

### Units and Ground Rods

Imperial and Metric here are the same choice as Units in Settings. Lengths already entered show in
the units you pick (100 ft shows as 30.5 m), and so does the result; nothing has to be run again.
Resistivity, current and time are the same in both.

With ground rods on, enter the length of each rod. The analysis won't run with a blank rod
length, because rods lower the calculated voltages.

### Two-Layer Soil Model (Sunde Image Method)

CableTrayRoute fits a two-layer model: a top layer of resistivity ρ₁ and thickness `h`,
overlying a half-space of resistivity ρ₂.

The forward model uses Sunde's image method (N = 8 terms):

```
ρa(a) = ρ₁ × [1 + 4 × Σ_{n=1}^{N} Kⁿ × ( 1/√(1+(2nh/a)²) − 1/√(4+(2nh/a)²) )]
```

where the reflection coefficient `K = (ρ₂ − ρ₁) / (ρ₂ + ρ₁)`.

**Limiting behaviour:**
- `a → 0`: ρa → ρ₁ (only top layer seen)
- `a → ∞`: ρa → ρ₂ (bottom half-space dominates)
- `ρ₁ = ρ₂`: ρa = ρ₁ for all `a` (homogeneous soil)

### Fitting Algorithm

The fit minimises the RMS relative error:

```
RMSE = sqrt( mean( ((ρa_fitted − ρa_measured) / ρa_measured)² ) ) × 100 %
```

**Step 1 — Coarse grid search**: 7 × 7 × 7 logarithmically spaced grid over:
- ρ₁ ∈ [10, 10 000] Ω·m (7 steps)
- ρ₂ ∈ [10, 10 000] Ω·m (7 steps)
- h  ∈ [0.5, 25] m (7 steps)

**Step 2 — Nelder-Mead simplex refinement** starting from the best grid-search point,
operating in log-space (log ρ₁, log ρ₂, log h) to enforce positivity and improve
scaling.

At least 3 measurements are required. 6–10 well-distributed spacings are recommended.

### Interpreting Results

| Fit Error | Interpretation |
|-----------|---------------|
| < 5 %     | Excellent — two-layer model is a good representation |
| 5–15 %    | Acceptable — minor lateral variation or measurement noise |
| 15–30 %   | Fair — consider three-layer or anisotropic model |
| > 30 %    | Poor — data may have lateral heterogeneity or outliers |

The **"Use in Analysis" button** populates the IEEE 80 tab with a conservative effective
resistivity for the entered grid size: the larger of ρ₁ and the Wenner apparent
resistivity at spacing a = √(grid area). Using ρ₁ alone would understate grid
resistance and GPR whenever the lower layer is more resistive than the top layer.
This is a screening simplification; a full two-layer IEEE 80 treatment may differ.

### Standards Reference

- ASTM G57 — Field Measurement of Soil Resistivity Using the Wenner Four-Electrode Method
- IEEE 81-2012 — Guide for Measuring Earth Resistivity, Ground Impedance, and Earth Surface Potentials
- Sunde, E.D. (1968) *Earth Conduction Effects in Transmission Systems*

---

## Irregular Grid Tab

### Polygon Geometry Editor

The polygon editor allows the user to define a non-rectangular grounding grid by
clicking vertices on the SVG canvas. Vertices can be dragged after placement. The
"Delete" button removes the last vertex.

**Polygon requirements:**
- At least 3 vertices
- Vertices should be specified in order (clockwise or counter-clockwise)
- Self-intersecting polygons are not supported

### Interior Conductor Mesh

Interior conductors are generated by scan-line fill at the specified mesh spacing.
Horizontal runs are clipped to the polygon boundary using ray-casting. Vertical runs
are similarly clipped.

The total conductor length reported in the KPI cards is the sum of all segment lengths
(perimeter + interior mesh).

### Running the Screening Analysis

The **"Run Screening"** button calls `analyzeIrregularGrid()`, which:

1. Computes the polygon area via the shoelace formula
2. Computes `n = na × nb × nc × nd`, the effective number of parallel conductors, with
   the two shape terms:
   - `nc = (Lx·Ly / A)^(0.7·A / (Lx·Ly))`, which is 1 for square and rectangular grids
   - `nd = Dm / √(Lx² + Ly²)`, which is 1 for square, rectangular and L-shaped grids
3. Applies the IEEE 80 mesh voltage, step voltage, and grid resistance formulas using
   the actual conductor length from the polygon geometry

`Lx` and `Ly` are the sides of the smallest box around the grid and `Dm` is the longest
distance between two corners. An L-shaped grid that fills three quarters of its box has
`nc = 1.163`, which raises its mesh voltage by about 11%. Published copies of the shape
terms: [which grids use 1](https://ijsea.com/archive/volume3/issue2/IJSEA03021002.pdf) and
[the formulas](https://www.mathworks.com/matlabcentral/answers/253518-changing-values-until-a-condition-comes-true).

**Soil resistivity used:** the study uses the value entered on this tab. After a fit on the
Soil Model tab you can choose the fitted soil instead. The results say which value was used,
and say so when the other one is higher.

**Limitation:** Markedly irregular shapes still carry uncertainty that these formulas do
not quantify.

### Standards Reference

- IEEE 80-2000, Equation (52), printed page 65 (PDF page 73):
  Sverak grid-resistance equation.
- IEEE 80-2000, printed pages 93–94 (PDF pages 101–102): grid geometry,
  effective conductor lengths, and mesh/step-voltage relationships.

These locations were checked in the
[available original text](https://www.armada.mil.co/sites/default/files/normograma_arc/mantenimiento1/IEEE%2080.pdf).
The previous 2013-edition Annex B clause mapping was not substantiated and is
not used as verification evidence.

The rectangular solver uses the rod-length relationships verified in the
accessible IEEE 80-2000 text (PDF pages 101–102, printed pages 93–94): the
horizontal conductor length is used for `n`, perimeter/corner rods contribute
to `Lm` using the individual rod length term, and `Ls = 0.75 Lc + 0.85 Lr`.
The current standards edition and any edition differences require qualified
engineering review; this software remains a screening model.

---

## Hazard Map Tab

### What the Hazard Map Shows

The hazard map divides the bounding box of the ground grid into a uniform grid of cells
at the chosen resolution (coarse 5 m / standard 2 m / fine 1 m). Each cell is
colour-coded by risk class:

| Colour | Risk Class |
|--------|-----------|
| Green  | Safe — both touch and step within tolerable limits |
| Yellow | Touch risk — touch voltage exceeds tolerable limit |
| Orange | Step risk — step voltage exceeds tolerable limit |
| Red    | Both risks — touch and step both exceed limits |

### Surface Potential Estimation

**This is a screening-level estimate, not a full finite-element or boundary-element
solution.**

Each conductor segment is treated as a line source leaking current uniformly along its
length in homogeneous soil. The potential of each segment (plus its image above grade)
is integrated exactly:

```
V(x,y) = Σ_segments  ρ·I_seg / (2π·L_seg) × [asinh((L−s)/d) + asinh(s/d)]
```

where `s` is the position of the point's projection along the segment and `d` its
distance from the segment line. The sum is then scaled so the mean conductor potential
equals GPR = Ig × Rg, which ties the map to the Sverak grid resistance.

Touch voltage at a point is approximated as `GPR − V(x,y)`. Step voltage is the
largest potential difference between (x,y) and a point 1 m away, checked in eight directions.

The step voltages are then multiplied by one factor, so that the highest one on the map equals
the step voltage Es of the analysis. Uniform leakage puts too little current at the edge of the
grid, where the step voltage is worst. Without the factor the highest step read 35 to 47% low on
four published square grids:

| Square grid, 100 Ω·m | Published, % of GPR | Map before | Map now (Es) |
|---|---|---|---|
| 40 m, 16 meshes, 1.0 m deep | 8.40 | 5.4 | 7.6 |
| 60 m, 36 meshes, 1.0 m deep | 7.50 | 4.4 | 7.0 |
| 70 m, 49 meshes, 0.5 m deep | 11.32 | 6.9 | 11.5 |
| 80 m, 64 meshes, 0.5 m deep | 10.87 | 5.8 | 11.2 |

Published values: Balakrishnan, thesis, Montana State University 1990, table 2 (RESIS program),
https://scholarworks.montana.edu/bitstreams/81e41043-1c23-4936-8918-f92b708b5e80/download.
A map that already reads higher than Es, as on a very small grid, is left as it is.
Close to a corner a single cell can still read low, by up to about 15% of Es in our own check
with uneven leakage. Where the analysis fails on step voltage, don't take a green cell near the
edge as cleared.

The touch voltages are not scaled. They usually read higher than the mesh voltage Em, so the
map can show a touch risk that the analysis does not.

This simplified superposition:
- Assumes uniform leakage along the conductors (real grids leak more near the perimeter)
- Assumes homogeneous soil
- Does not solve the boundary-value problem on the conductor surface
- Can over- or under-estimate the hazard zone width in some configurations, although the highest step voltage is never below Es

**Use SES CDEGS or XGSLab for final design verification.**

### Resolution Trade-offs

| Setting | Cell size | Grid cells (30×30 m) | Typical compute |
|---------|-----------|----------------------|-----------------|
| Coarse  | 5 m       | 36                   | < 0.1 s         |
| Standard| 2 m       | 225                  | < 0.5 s         |
| Fine    | 1 m       | 900                  | 1–3 s           |

### Exporting the Map

- **Export SVG**: Saves a vector SVG file with embedded colour cells and legend
- **Export PNG**: Renders to a 2× resolution canvas for high-DPI printing

### Disclaimer

> **Screening-level estimate (simplified superposition). Grid conductor influence is
> modelled as superimposed point sources normalised to GPR. This is NOT a finite-element
> or boundary-element solution. Hazard zone boundaries may shift by 1–3 m versus a full
> numerical solution. Use SES CDEGS, XGSLab, or ETAP Ground Grid Systems for final
> design verification and permitting.**

---

## Risk Points Tab

### Adding Inspection Points

Click **"Add Inspection Point"** and enter X/Y coordinates (in metres, same reference
frame as the polygon geometry). A label (e.g. "Fence gate" or "Transformer pad") helps
identify the point in the exported report.

### How Risk Metrics Are Computed

Each inspection point is matched to the nearest cell in the most recent hazard map
calculation. The displayed values are:

- **Touch V**: Touch voltage at that cell (V)
- **Step V**: Step voltage at that cell (V)
- **Risk Class**: `safe` / `touch-risk` / `step-risk` / `both-risk`, or `not-evaluated` for a
  point outside the map
- **Touch Margin %**: `(tolerable − actual) / tolerable × 100` (negative = overstress)
- **Step Margin %**: Same formula for step voltage

### CSV Export

The **"Export CSV"** button downloads a comma-separated file with all inspection points,
suitable for pasting into project risk registers or study reports.

---

## Known Limitations

| Limitation | Impact | When to escalate |
|------------|--------|-----------------|
| Simplified superposition hazard map | ±20 % on hazard zone extent | Always confirm with CDEGS/XGSLab before construction |
| Two-layer soil only | Multi-layer / anisotropic soils not fitted | Sites with deep clay or weathered rock profiles |
| Polygon irregularity factor from IEEE 80 rectangular basis | Mesh-voltage uncertainty is not quantified by these benchmarks | Elongated or concave grids |
| No transferred voltage check | Risk from remote earthing not assessed | Sites near pipelines, fences, or remote neutrals |
| No fault-current distribution modelling | Ig is user-supplied | Must ensure Ig includes all parallel earth-return paths |

---

## Standards and References

| Standard | Scope |
|----------|-------|
| IEEE 80-2000 | Inspected equation basis; differences from the project's adopted edition require review |
| IEEE 81-2012 | Guide for Measuring Earth Resistivity |
| ASTM G57 | Wenner four-electrode soil resistivity test method |
| EPRI TR-100622 | Substation grounding design guide |
| Sunde (1968) | Image-method two-layer soil formula |
| Sverak | Grid resistance equation reproduced in IEEE 80-2000, Equation (52) |

---

## When to Use a Specialist Tool

CableTrayRoute's ground grid module is a **screening tool**. Escalate to SES CDEGS,
XGSLab, or SKM GroundMat when any of the following apply:

- Fault current > 10 kA or grid area > 5 000 m²
- Non-rectangular / irregular site with significant clearance constraints
- Hazard map shows any red (both-risk) cells in occupied areas
- Soil has more than two distinct layers or strong lateral variation (fit error > 20 %)
- Permitting or utility interconnection requires a sealed grounding study
- Transferred voltage from adjacent grounded structures must be assessed
- Step/touch exceedance found in screening — escalate before adding mitigation

---

*Last updated: 2026-09-17. Implements Gap #74 of the CableTrayRoute competitor gap analysis.*
