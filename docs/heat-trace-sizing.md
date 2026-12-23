# Heat Trace Sizing

This note summarizes a practical hand-calculation workflow for electric heat tracing of process and utility piping. Use it as a preliminary design aid before final vendor selection and detailed thermal modeling.

## Calculation model and limits

A steady-state line-loss approach is used to estimate required heat output per linear foot of pipe. The heat passes the insulation and then the air film outside it:

\[
q_{\text{req}} = \frac{\Delta T}{R_{\text{ins}} + R_{\text{film}}} \times F_{\text{mat}} \times M_{\text{design}}
\]

\[
R_{\text{ins}} = \frac{\ln(r_o / r_i)}{2\pi k}, \qquad R_{\text{film}} = \frac{1}{2\pi r_o h}
\]

Where:

- \(q_{\text{req}}\): required tracing power (W/m; × 0.3048 for W/ft)
- \(\Delta T\): maintain temperature minus minimum ambient design temperature (K)
- \(r_i, r_o\): outside radius of the pipe and of the insulation (m)
- \(k\): conductivity of the insulation (W/m·K)
- \(h\): heat transfer of the air film (W/m²·K), which holds the environment and the wind
- \(F_{\text{mat}}\): pipe material factor
- \(M_{\text{design}}\): design margin multiplier, 1.10 for a 10% margin

Typical scope limits for this simplified method:

- Intended for **steady-state maintain** duty, not rapid warm-up/startup transients.
- Assumes continuous insulation, nominally dry conditions, and no major thermal bridges except where explicitly added.
- Uses equivalent-length screening allowances for valves, supports, flanges, instrument taps, and custom heat sinks.
- Not a substitute for project-specific code compliance, hazardous area design, or manufacturer trace-circuit limits.

## Parallel trace runs and component allowances

The calculator distinguishes **required heat load** from **installed connected load**:

- Required heat load remains the calculated heat loss for the straight pipe run and is retained as `totalCircuitWatts` for compatibility.
- Installed connected load is based on the rating of the selected cable in W/ft, parallel trace run count, and effective trace length.
- Installed heat is the output of the cable on the pipe times the run count and the straight pipe length. It is compared with the required heat. The cable at valves and supports is not counted there, because it covers the extra loss of those parts.
- Effective trace length equals straight pipe length plus component equivalent-length allowances.

The installed-load screening formulas are:

\[
\text{installed W/ft} = \text{cable output on the pipe in W/ft} \times \text{trace run count}
\]

\[
\text{effective length} = \text{pipe length} + \sum(\text{component quantity} \times \text{equivalent ft each})
\]

\[
\text{installed W} = \text{cable rating in W/ft} \times \text{trace run count} \times \text{effective length}
\]

Built-in equivalent-length defaults are:

| Component | Default equivalent length |
| --- | ---: |
| Valve | 5 ft each |
| Flange pair | 2 ft each |
| Pipe support | 1 ft each |
| Instrument tap | 2 ft each |
| Custom | 0 ft each |

The circuit length check compares the traced length (pipe plus these allowances) with the maximum circuit length: 480 ft of pipe with 64 ft of allowances is 544 ft of cable, which is over a 500 ft limit. The material list counts one insulation kit for each valve and flange pair entered.

These allowances are screening assumptions. Replace them with project details, valve/flange geometry, insulation kits, manufacturer installation standards, and owner specifications before final design. Multiple runs over the same pipe are also screening inputs; final designs may split runs across circuits based on startup current, cable-family maximum length, controller limits, or installation spacing rules.

## Pipe material assumptions and correction factors

The heat lost in steady state hardly depends on the pipe wall. The calculator still adds an allowance for steel pipe:

| Pipe material | Factor \(F_{\text{mat}}\) |
| --- | ---: |
| Carbon steel | 1.10 |
| Stainless steel | 1.05 |
| Copper, aluminum | 1.00 |
| PVC, HDPE | 1.00 |

Plastic pipe gets no reduction, because heat passes from the trace into plastic less readily than into metal. Check its temperature limits and the spacing of its supports.

If heat trace is controlled by thermostats or line-sensing controllers, verify both **minimum output at design cold** and **maximum sheath/jacket temperature** at reduced load.

## Insulation type assumptions

Insulation thermal conductivity is a first-order driver of line losses. The calculator supports common insulation materials with representative conductivity values:

| Insulation type | Conductivity \(k\) (W/m·K) | Practical note |
| --- | ---: | --- |
| Closed cell foam | 0.028 | Lower heat dissipation; common for freeze protection and moisture resistance |
| Mineral wool | 0.040 | Common process piping baseline; good high-temperature performance |
| Fiberglass | 0.042 | Similar to mineral wool for many preliminary studies |
| Calcium silicate | 0.060 | Higher conductivity; often used where compressive strength is needed |
| Aerogel blanket | 0.021 | Premium low-loss insulation for constrained space/high performance |

These are screening-level values. Use project or manufacturer data sheets for final design and hot-service verification.

## Environment and wind

The environment changes the air film and not the insulation, so on an insulated pipe it moves the result by a few percent. The calculator takes \(h = (7 + w) \times M_{\text{env}}\) in W/m²·K, and never less than 2, with the wind speed \(v\) in mph:

| Environment | Wind term \(w\) | Multiplier \(M_{\text{env}}\) |
| --- | ---: | ---: |
| Indoor, still air | 0 | 0.85 |
| Outdoor, sheltered | 0.2 v | 1.00 |
| Outdoor, windy | 0.5 v | 1.25 |
| Hazardous area | 0.15 v | 1.10 |
| Freezer | 0 | 1.35 |

A buried pipe has no air film. The soil around it takes its place, from the burial depth and the conductivity of the soil.

These are screening values. For outdoor runs, enter the measured or design wind speed, also above 20 mph.

## Example hand-check calculation

Given:

- 2 in NPS carbon steel pipe (2.375 in outside) with 1 in of fiberglass, \(k = 0.042\) W/m·K
- Maintain temperature 100 °F, minimum ambient 0 °F, so \(\Delta T\) is 100 °F or 55.6 K
- Outdoor, windy, 20 mph
- Design margin 10%

Step 1: Insulation

\[
R_{\text{ins}} = \frac{\ln(0.05556 / 0.03016)}{2\pi \times 0.042} = 2.315\,\text{K·m/W}
\]

Step 2: Air film

\[
h = (7 + 0.5 \times 20) \times 1.25 = 21.25\,\text{W/m²·K}, \qquad R_{\text{film}} = \frac{1}{2\pi \times 0.05556 \times 21.25} = 0.135\,\text{K·m/W}
\]

Step 3: Base line loss

\[
q_{\text{base}} = \frac{55.6}{2.315 + 0.135} = 22.7\,\text{W/m} = 6.9\,\text{W/ft}
\]

Step 4: Material factor and design margin

\[
q_{\text{req}} = 6.9 \times 1.10 \times 1.10 = 8.4\,\text{W/ft}
\]

The next standard output at or above that is 10 W/ft for a constant-wattage cable. A self-regulating cable needs 8.4 W/ft or more at 100 °F on its maker's curve, so a cable rated 10 W/ft may be too weak. Then confirm circuit length, breaker sizing, controller strategy, and startup behavior.

Compare it with a maker's table: the [nVent RAYCHEM design guide H56882](https://origin-nvent.nvent.com/sites/default/files/acquiadam_assets/2023-01/Raychem-DG-H56882-SelfRegulating-EN.pdf), Table 1, gives 6.8 W/ft for this pipe, insulation, temperature difference and wind, with 10% safety in it. Without the factor for steel the calculator gives 7.6 W/ft.

The same guide works an example for a 6 in steel pipe with 2½ in of cellular glass, held at 40 °F at an ambient of -40 °F:

- \(\Delta T\) is 80 °F. Table 1 gives 3.6 W/ft at 50 °F and 7.4 W/ft at 100 °F, so 5.9 W/ft at 80 °F.
- Cellular glass has an insulation multiplier of 1.36: 5.9 × 1.36 = **8.02 W/ft**.

Earlier versions of this guide had an example of 70.5 W/ft for a 2 in pipe. Its overall U-value was about seven times too high. The calculator was not affected.

## Notes on standards references and design margins

- IEEE 515 is commonly used as a design framework for electrical resistance heat tracing systems, including system architecture, control philosophy, and installation considerations.
- Treat this document as context support only; always use the latest adopted edition in your jurisdiction or client specification.
- Typical design margins for early sizing are often 10-25%, depending on data quality, climatic uncertainty, and criticality.
- When freeze protection is safety- or production-critical, use a structured margin policy (environment + uncertainty + aging) rather than a single arbitrary adder.
- Final design should reconcile process maintain temperature, insulation specification, power availability, hazardous area constraints, and manufacturer-specific cable output curves.

## Heat trace cable type

The calculator includes a **Heat trace cable type** input so the branch schedule and report clearly state the selection basis:

| Cable type | Screening use | Final verification focus |
| --- | --- | --- |
| Self-regulating | Default for many freeze-protection and maintain-temperature applications. Above 50 °F (10 °C) on the output you enter | Startup current, max circuit length |
| Constant wattage | Fixed-output branch screening | Controller strategy, sheath temperature, over-temperature protection |
| Power-limiting / zone | Industrial branch screening where zone-style cable is expected. Above 50 °F (10 °C) on the output you enter | Zone length, startup current |
| Mineral insulated | Specialty or high-temperature branch screening | Resistance design, bend radius, terminations, sheath temperature |

### Output on a warm pipe

Makers rate self-regulating cable at a pipe temperature of 50 °F (10 °C): 3, 5, 8 and 10 W/ft ([Danfoss PX](https://assets.danfoss.com/documents/458652/AI000086449035en-US0104.pdf), [Tempco](https://www.tempco.com/Tempco/Resources/06-HTC-Resources/SlfLmtHtngCableCatalogPages.pdf)). On a warmer pipe the cable gives less. nVent therefore picks the cable by its output at the maintain temperature, and says the same fall holds for its power-limiting cable ([data sheet of VPL](https://www.nvent.com/sites/default/files/acquiadam_assets/2022-03/Raychem-DS-H56825-VPL-EN.pdf)).

The calculator does the same:

- **At or below 50 °F (10 °C)** the cable gives at least its rating, so the next standard rating is picked. In nVent's example 8.02 W/ft at 40 °F takes the cable rated 10 W/ft, which gives 10.2 W/ft there.
- **Above 50 °F (10 °C)** two fields appear for self-regulating and power-limiting cable: the rating, and the output at the maintain temperature from the maker's curve. The heat, the coverage and the temperature reached use the output. The connected load uses the rating, because a cold start takes more than the warm cable.
- **Without both values the result reads Incomplete.** It shows the W/ft that each run has to give, and no cable, load or temperature. The calculator holds no curves, because each maker prints its own for each cable.
- The output goes blank when you change the maintain temperature or the cable type, because it belongs to both.
- The product list proposes such a cable only when its rating is the one you entered. An Incomplete branch gets no product, isn't in the connected load, and can't be sent to the Load List.
- Results and branches saved by earlier versions, which picked these cables on the rating, read as Incomplete until the output is entered.

For example, a 2 in steel pipe with 1 in of fiberglass, held at 60 °C (140 °F) with 0 °F outside in a sheltered place, needs 10.5 W/ft with a 10% margin. Earlier versions picked a 12 W/ft self-regulating cable and said that it holds 60 °C. If that cable gives 7 W/ft at 140 °F, one run holds only about 45 °C and two runs are enough. The 7 W/ft is made up for the example: take yours from the curve.

The selected W/ft remains a screening-level value that must be reconciled with the cable family, voltage, exposure, startup behavior, and maximum circuit length during final design.

## Heat Trace dashboard sections and interpretation

The lowest ambient temperature comes from the project's site data when it is entered there.

The Heat Trace Sizing workspace is organized into five dashboard sections so reviewers can move from quick screening to traceable assumptions without leaving the page:

1. **Overview**
   - The answer first: which heat trace to use, its watts and amps, and whether it is warm enough and short enough.
   - A chart that builds up from the heat lost, over your margin, to the heat needed, with the heat installed beside it.
   - Captions under the temperature lines and the loss ring that follow the case at hand.
   - Current assumptions snapshot for ambient, maintain, insulation, and selected multipliers.
   - The system overview image includes numbered callouts for pipe wall, insulation, heat trace cable, and ambient exposure to match the legend below the image.
2. **Heat Loss**
   - Step-by-step thermal-resistance breakdown (insulation + external film) and resulting base W/ft (or W/m).
   - Displays which assumptions dominate the loss so users can quickly identify leverage points.
3. **Branch Circuit**
   - Defines the heat-trace branch/load circuit from the controller or heat-trace panel output to the traced run.
   - Shows cable type, selected cable density, parallel run count, installed connected watts, required heat load, branch voltage, estimated branch current, effective trace length, maximum allowable circuit length, utilization status, and warnings.
   - Excludes upstream feeder, transformer, panel bus, and breaker coordination sizing; use the branch load outputs as inputs to those separate studies.
4. **Temperature Profile**
   - Charted maintain-to-ambient gradient view used as a screening visualization for thermal headroom.
   - Intended to show relative behavior across the configured range; not a transient startup model.
5. **Report**
   - Generates a printable HTML calculation sheet and JSON report package for the active run and saved heat-trace branches.
   - Includes active inputs, thermal resistance terms, heat-loss components, cable selection basis, branch schedule, warnings, assumptions, and engineer review status.
6. **Sensitivity**
   - Baseline-delta explorer for insulation thickness, ambient temperature, wind speed, maintain temperature, and safety margin.
   - Ranks single-change recommendations and exposes quick-apply controls.

The sidebar also includes an **Assumptions** tab for the simplified sizing method and a **Pipe / Circuit List** for building a branch schedule. Use **Add Current Branch** to store the active form values, **Edit** to load and update a saved case, **Duplicate** to copy an existing case for a similar run, and **Remove** to delete a case from the schedule. **Clear List** asks first and says how many branches go. Both can be undone until you leave the page. With a project open, **Send to Load List** adds the branch as a single-phase load with its installed kW and a power factor of 1. When the Load List already has a load with that name, you see its old values and confirm the change. Its kVA, current and demand are then worked out again from the new kW. The page says whether the load is on a panel yet and links to the **Panel Schedule**, where you choose its panel and circuit. Saved branches are independent in this release; panel/source grouping is intentionally left out of scope.

Saved branch cases are normalized for reporting with:

- branch id and name,
- unit system and original inputs,
- sizing result, heat trace cable type, and selected W/ft,
- trace run count, component equivalent-length allowances, effective length, installed connected watts, required heat load, and estimated load amps,
- created/updated timestamps,
- branch status and warnings.

The unified Project Report also adds a **Heat Trace Branch Circuit Schedule** section whenever heat trace results or saved branches exist in the project studies.

## New analysis outputs

In addition to the required W/ft calculation, the dashboard now exposes screening outputs that support design review discussions:

- **Thermal resistance terms:** `insulationKmPerW`, `externalKmPerW`, `totalKmPerW`
- **Applied multipliers/factors:** `environmentMultiplier`, `materialFactor`, `safetyFactor`
- **Sizing diagnostics:** cable utilization %, available margin vs recommended cable, and circuit-length pass/fail indicators
- **Installed-load screening:** `traceRunCount`, `componentAllowanceLengthFt`, `effectiveTraceLengthFt`, `installedWPerFt`, `installedTotalWatts`, `installedLoadAmps`, and `coverageRatio`
- **Profile context:** plotted maintain/ambient relationship to highlight low-headroom scenarios

These outputs are intentionally transparent so engineering teams can replicate the arithmetic in hand checks and quickly identify whether a change is driven by environment, insulation, or design margin assumptions.

## Recommendation insight generation logic

Recommendation insights in the Sensitivity section are generated from one-step changes to the case in the form:

1. Hold all other inputs constant.
2. Apply a bounded change to one driver (insulation thickness, maintain temperature or design margin; the weather is not suggested, because nobody can change it).
3. Recompute required heat input.
4. Rank actions by absolute reduction in required output and by practical applicability.

**Quick Apply** actions copy the recommended single change back into the active form controls and trigger a full recalculation so users can continue iterative screening from the suggested case.

The sliders start from the values in the form and follow it. **Back to my values** puts them back there after you moved them.

## Scope and final verification

This dashboard is intended for **screening-level design** and option comparison. It does not replace final vendor engineering.

Before procurement or IFC issue, perform vendor/manufacturer verification for:

- cable output curves across expected operating and startup conditions,
- maximum circuit length and breaker/control compatibility,
- sheath/jacket temperature limits,
- hazardous area and installation code compliance,
- project-specific insulation and weather exposure details.
