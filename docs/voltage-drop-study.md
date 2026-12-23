# Voltage Drop

The Voltage Drop page connects Cable Schedule geometry and conductor data to operating values from the Cable Schedule, a converged Load Flow result, or the Load List.

With an empty Cable Schedule the page opens on **Typed cables**: type or paste cables and the same study runs on them, with the limits of the design basis. Nothing is saved. See [Quick network and typed tables](quick-network.md).

## Input precedence

For each cable, the study resolves current and voltage in this order:

1. Explicit values already recorded on the cable
2. A valid converged Load Flow result matched to the cable endpoint: the bus's own load plus everything that leaves it for other buses and for loads on their own cables. Control, signal and data cables skip this step
3. Load List kW/kVA, power factor, phase, and voltage matched to the cable endpoint

The cable's insulation rating (for example 600 V or 5 kV) is not an operating voltage. It is used only as a last resort when no operating, Load Flow or Load List voltage exists; the result is then marked "Cable insulation rating (assumed)" and the study warns, because a 600 V rating on a 480 V circuit would understate the percent drop by 20%.

When current is derived from kW, a one- or two-phase circuit uses single-phase current (P / (V × PF), with V line to line for two phases); a three-phase circuit uses P / (√3 × V × PF).

The current is worked out from the electrical input of the load, which is its kW divided by its efficiency. The power factor of the load goes into the drop as well.

The limits for a feeder and for a branch circuit come from the Design Basis on the Dashboard, 3% each when none is saved. The limit for both together is 5%, or the project's limit where that is higher.

The result records the current source for every cable. A missing source leaves the cable not evaluated instead of substituting an unexplained default.

## Calculations

Individual circuit drop uses conductor resistance and reactance with the modeled load power factor. Connected cable endpoints are assembled into upstream-to-downstream paths so feeder and branch drops can also be checked together.

### Feeder or branch

The Cable Schedule has no feeder/branch column, so the study works it out from the connections. A cable is a feeder when the equipment at its far end feeds other circuits:

- a Load List row names that equipment as its source or panel, or
- two or more power cables leave it, or
- one power cable leaves it with a different current.

One outgoing cable with the same current is the same circuit carried on, for example through a local disconnect, and the whole run is held to the 3% branch limit. Control and signal cables are ignored for this. An imported `circuit_type` or `service_type` field that says feeder, main, distribution or branch wins over the connections.

A path that contains a feeder and a branch is checked against the 5% combined recommendation; each cable alone, and a path of one kind only, against 3%.

The page reports:

- Individual drop in volts and percent
- Individual recommendation status
- Feeder-plus-branch path and combined drop
- Current/voltage input source
- The next modeled conductor size that meets the remaining path allowance, when one is available

The installed cable's voltage drop is calculated from its selected size, phase
representation, power factor, parallel run count, and impedance override. A
different conductor size may be suggested by sizing; its modeled drop is shown
as a recommendation and does not replace the installed cable result. Table 9
and the DC fallback accept AWG/kcmil conductor tokens only. Metric or malformed
descriptions remain unevaluated until a sourced metric impedance is provided.
Each result records its impedance basis: NEC Chapter 9 Table 9 AC resistance
and reactance, a temperature-corrected DC resistance fallback, or an explicit
resistance override with reactance assumed zero. An override therefore remains
the governing value when the selected conductor size changes; clear it before
expecting a conductor change to alter the drop.

Table 9 resistance and reactance are taken from the column for PVC, aluminum or
steel conduit. The conduit the cable is assigned to decides which. The study looks
it up in the Raceway Schedule and the ductbanks (`analysis/cableRacewayMaterial.mjs`),
and the Cable Schedule, the One-Line and Optimal Route use the same rule:

- RMC (also RGS, GRC and galvanized), IMC, EMT, FMC and LFMC are steel, unless the
  conduit's material is aluminum. PVC, ENT, LFNC and fiberglass use the PVC column.
- A cable that runs through conduits of different materials takes the one with the
  highest drop (steel, then aluminum) for the whole run.
- Without an assigned conduit of a known type, a raceway material stored on the cable
  is used. Without that the PVC column is assumed, and the study says so.
- A cable in a tray takes the PVC column, because Table 9 has none for tray.

The results table and the CSV show which column each cable used. For example, 500 kcmil
copper is 0.027 Ω/1000 ft in PVC, 0.032 in aluminum conduit and 0.029 in steel conduit,
and its reactance is 0.039 in PVC or aluminum and 0.048 in steel. At 302 A over 200 ft
and power factor 0.9 that is 4.32 V in PVC and 4.92 V in steel (PDH Online course E426,
https://pdhonline.com/courses/e426/e426content.pdf). Sizes 700, 800, 900
and 1250–2000 kcmil are not in NEC Table 9; their values are extrapolated and
use the PVC resistance in aluminum conduit.

Load Flow and Short Circuit don't look up the assigned conduit. They use a raceway
material stored on the cable, or the PVC column, and say so in their assumptions.

Phase labels such as `A,B,C,N` count only the phase conductors: neutral and
ground labels (`N`, `G`, `GND`, `PE`, `PEN`, `EGC`, `NEUTRAL`, `GROUND`) are
ignored when the number of phases is determined. When neither the cable nor its
load gives the phases, a two-conductor cable and a 110 to 120, 277 or 347 V
circuit are single-phase; otherwise three phases are assumed and the study says
how many cables that applies to.

The 3% branch/feeder and 5% combined values are design recommendations used for screening; they are not presented as mandatory NEC pass/fail limits.

## Controlled writeback

Conductor recommendations are selected explicitly. **Apply Selected Recommendations** confirms the changes, writes only the selected conductor sizes and the matching EGC increase through the Cable Schedule data API, and reruns the study. The original project change remains available to the project undo/redo history.

The recorded EGC grows by the same circular-mil ratio as the phase conductors (NEC 250.122(B)), up to the size of the phase conductors. The confirmation lists each EGC change. A cable with no EGC size recorded is left without one and listed for review.

## Saved-result readiness

A result is saved and exportable only when every cable and every assembled path is evaluable. The result stores a source fingerprint and becomes stale when its Cable Schedule, conduits, Load List, or Load Flow source changes.

## Result visualizations

Results open with a bar chart of each evaluated cable's voltage drop. A vertical tick on every bar marks that cable's allowed limit. Pass, review and fail states use an icon, a color and a label, so they do not rely on color alone. The full table follows the chart.
