# Design Rule Checker

The Design Rule Checker reviews the current project for supported routing, fill, segregation, grounding, ampacity, conduit-fill, and related data-quality conditions. Findings remain engineering screening results and do not replace a complete code or AHJ review.

## Running a review

The **Run Options** panel opens by default so the primary **Run Design Rule Check** action, tray-fill limit, and optional rule exclusions are immediately available. Run the checker after routing or schedule changes, then review active errors and warnings in the results section above the options.

The export action remains disabled until a review has produced results. Accepted-risk findings require an engineering note and remain stored with the project until they are cleared.

The tray-fill limit starts from the Design Basis on the Dashboard. It applies to a tray with only a typed fill area. A tray with cables is checked against NEC 392.22(A).

### Which cables are in which tray

A cable that Optimal Route has routed is checked in the trays of its route. Any other cable is checked in the trays selected in its Cable Schedule **Raceway(s)** field, so trays are checked before routing too.

### Result

- **FAILED:** at least one error that has not been accepted.
- **NOT CHECKED:** no rule had anything to work with. An empty project is NOT CHECKED, never PASSED.
- **NOT FULLY CHECKED:** no errors in what could be checked, but data is missing for some items or a check is switched off.
- **PASSED:** no errors, and every rule could check everything it applies to. Warnings can remain.

The table under the result lists every rule with the number of items it checked, the number it could not check, and what is missing, for example "No breaker or fuse rating is entered: CBL-101". A rule with nothing of its kind in the project (no conduits, no parallel conductors) shows "Nothing to check", which is not counted as passed. The exported report has the same list. A tray with compartments counts as one tray, with the number of compartments beside it: "3 (5 compartments)".

What each rule needs:

| Rule | Needs |
| --- | --- |
| Tray fill (DRC-01) | A cable in the tray with its outside diameter and size, and the tray's width and type. A typed fill area alone is only a capacity screen. |
| Conduit fill (DRC-10) | A cable in the conduit with its outside diameter, and a listed conduit type and trade size. Conduits inside a ductbank are checked in the same way. Where two ductbanks have a conduit with the same ID, such as C1, the cable must name the ductbank too, as in DB-1-C1. The conduits that Optimal Route put a cable in count as well. |
| Ampacity in trays (DRC-03) | A conductor size or ampacity, the load current, a tray, and an ambient of 30 °C or less. A power cable in a conduit, with no raceway, or in a hotter place reads as not checked. |
| Overcurrent protection (DRC-09) | A conductor size and the OCPD rating. A motor cable also needs its load current. A blank ambient temperature, conductor count or insulation is assumed, and the table names what was assumed for which cables. |
| Grounding (DRC-04) | The EGC size and the OCPD rating. |
| Separation of cable groups (DRC-02) | A cable group on the cables that share a tray. |

A cable with no tag is counted as not checked. A cable with no route is left out of the tray and conduit checks, and the table says so. Equipment in hazardous areas is checked on the Hazardous Area Classification page.

One empty tray beside filled ones is listed for information and does not change the result.

### Fill of each raceway

One bar for each tray and conduit shows its fill against its limit. The fullest comes first, and each one links to its row in the Raceway Schedule.

A cable without a load current can take it from the Load List or the last Load Flow. The page shows the values it found, and a button fills only the cells that are blank.

## DRC-03 — Ampacity of cables in cable tray

DRC-03 checks multiconductor power cables routed through cable tray under NEC 392.80(A)(1)(a) and Table 310.15(C)(1):

- The ampacity adjustment applies only to cables with **more than three** current-carrying conductors, and the factor is based on the conductors **in that cable**, not on the total number of conductors in the tray. A 3/C feeder gets no adjustment no matter how many other cables share the tray, and produces no DRC-03 finding unless its load exceeds its ampacity.
- Factors by current-carrying conductors in the cable: 4–6 → 0.80, 7–9 → 0.70, 10–20 → 0.50, 21–30 → 0.45, 31–40 → 0.40, 41 or more → 0.35.
- The Cable Schedule **Conductors** value is counted as current-carrying conductors. Equipment grounding conductors are entered separately as the EGC size. A neutral that carries only unbalanced current (NEC 310.15(E)) does not need to be counted, so the result is conservative for a 4/C cable whose fourth conductor is such a neutral.
- **Parallel Runs** multiplies the cable's ampacity but not its conductor count, because each parallel cable is a separate cable.
- With no Ampacity entered, the cable's ampacity is the NEC Table 310.16 75 °C value for its conductor size and **Conductor Material** (aluminum when the material, or a trailing "AL" in the size, says so; copper otherwise), from the same table the Auto-Size page uses. Sizes may be written as described in [Conductor sizes](conductor-sizes.md), for example "#4 AWG", "4/0", "300 MCM" or "3-#1/0 CU". A power cable whose size cannot be read, or that has no table value for its material (#14 AWG aluminum), is reported as an informational "not evaluated" finding instead of being skipped.
- The adjusted ampacity is compared with the first load current found in the design current, load amps, or Cable Schedule **Est Load (A)** fields. A cable without one uses the project's own figure: the saved Load Flow study, then the Load List, then the sum of the loads the cable feeds. The page says how many cables did and names them. A sum above the ampacity is a warning and the cable reads as not checked, because demand factors and phase balance are not known. A load above the adjusted ampacity is an error. When an adjustment is applied and the load is within limits, the checker reports an informational note with the factor used.

DRC-03 does not apply the single-conductor cable rules of NEC 392.80(A)(2); single-conductor cables in tray are compared against their unadjusted ampacity. It also does not apply covered-tray reductions or ambient-temperature correction. The [Auto-Size Equipment](auto-size.md) page can apply ambient-temperature and single-conductor tray factors when sizing conductors.

## DRC-04 — Equipment grounding conductor

- A power cable with no EGC recorded gets a warning.
- With an EGC Size and OCPD Rating, an EGC smaller than the NEC Table 250.122 size is an error. The table covers devices to 6000 A in copper and aluminum; the EGC material decides the column, and a blank one means copper. The EGC is never asked to be larger than the phase conductors (NEC 250.122(A)). An aluminum EGC that passes only for that reason beside copper phase conductors gets a warning, because aluminum of the same size carries less.
- When the phase conductors are larger than the circuit needs, the EGC must grow by the same circular-mil ratio (NEC 250.122(B)). The checker takes the smallest conductor whose ampacity reaches the OCPD rating (or 125% of the load for a motor cable, see DRC-09), using the row's ambient temperature and conductor count, and warns when the EGC did not grow with the conductors. For example, a 40 A circuit raised from #8 to #6 needs a #8 EGC instead of #10.

## DRC-09 — Conductor overcurrent protection

- The breaker is compared with the ampacity as installed, worked out as the Cable Schedule's Calc Ampacity is: the Table 310.16 value of the insulation, corrected for the row's ambient temperature (NEC 310.15(B)(1)) and the number of current-carrying conductors in the cable or its conduit (310.15(C)(1)), and not above the terminal column (110.14(C)). For example, #3 THHN copper at 40 °C with 6 conductors has 83.7 A, so a 90 A breaker is the largest it may have.
- Blank fields are assumed: 30 °C ambient, the conductors that the phases need, and insulation rated as the terminals. The table under the result names them. An ambient outside the correction table reads as not checked.
- Up to 800 A, the next standard breaker rating above the ampacity protects the conductor (NEC 240.4(B)). Such a cable is listed for information, for example #4 copper (85 A at 75 °C) on 90 A. A larger breaker gets a warning that names the largest one allowed. An ampacity that is itself a standard rating gets no step up (240.4(B)(2)): #3 copper, 100 A at 75 °C, may not have 110 A. The rule doesn't apply to conductors that start at a transformer in the Equipment List (240.21(C)), so those get the warning.
- A load above the corrected ampacity is an error.
- With no Terminal Temp entered, a circuit with an OCPD above 100 A uses the 75 °C column (NEC 110.14(C)(1)).
- Parallel sets are added up: four sets of 600 kcmil copper are compared as 1680 A. Above 800 A the ampacity must reach the OCPD rating (NEC 240.4(C)).
- A size the NEC tables don't list, such as a metric one, gets a warning that it was not checked.
- A motor cable is not compared with its breaker (NEC 240.4(G)). A cable is a motor cable when its Load Type is Motor, or when Load Type is blank and **To Tag** is a motor in the Load List or Equipment List. This is the same rule as in the Cable Schedule. A heater, lighting or similar load on a starter is not a motor.
- A motor cable's conductor must carry 125% of the load (NEC 430.22). Too small at 75 °C terminals is an error; too small only at the 60 °C terminals assumed up to 100 A is a warning. With no Est Load entered the cable is reported as not checked, unless its ampacity reaches the breaker rating anyway.
- A motor cable gets a warning when the breaker is above 250% of the load, the inverse-time breaker value in NEC Table 430.52.
