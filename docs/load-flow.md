# Load Flow

The Load Flow study uses the active one-line diagram to build buses, branches, loads, and generation.

The standalone study page uses a default budget of 60 iterations and records
the effective budget with the saved study options. Explicit positive iteration
requests are normalized to whole iterations and remain caller-controlled.
The convergence tolerance is unchanged; a result that fails to converge is
not saved as a usable study or made exportable. The raw solver and One-Line
study controls retain their separate explicit settings.

Design Synthesis drawings retain electrical bus roles and one branch per cable,
including route impedance and cable ampacity metadata through project save and
reload. See [the handoff verification](design-synthesis-study-handoff.md) for
the supported model, independent arithmetic, and remaining limitations.

## Impedances taken from the one-line

A transformer's impedance comes from its nameplate %Z, kVA and X/R, referred to the winding on the branch's from bus. The ohms shown in its properties are on the low side and are not used. Each winding pair of a three-winding unit uses its own %Z on the smaller of the two kVA ratings; the pairs are solved as separate branches, so the drop one loaded secondary causes on the other is not included. A transformer with no %Z or kVA uses its entered ohms, with a warning.

A drawn cable, busway or feeder gets its ohms from the same resolver as short circuit (`analysis/drawnCableImpedance.mjs`; the full order is under "Drawn cables" in [the short-circuit guide](short-circuit-network-solver.md)). It reads the Cable Record picked for the cable, else the Cable Schedule row with the cable's tag or label, else what is entered on the drawing. From that it uses an R and X entered as totals, else ohms per 1000 ft (or per km) times length, else NEC Chapter 9 Table 9 for the conductor size, material and raceway times length. Per-length and Table 9 values are divided by the number of parallel sets. Table 9 is at 75 °C and 60 Hz, and its nonmagnetic-raceway column is used where no raceway material is given.

A new cable symbol carries 0.0216 + j0.015 ohm per 1000 ft from the library. While it still has those values, the size decides: a 500 kcmil copper cable is 0.027 + j0.039 ohm per 1000 ft. Ohms someone typed are used as typed, and the result says so when they are more than half away from what Table 9 gives for the size.

A cable set on a wire, with no cable symbol, counts the same way: between two buses, to a load or a source, and in series with a breaker, fuse, switch or transformer. A cable on a transformer's far side is referred across the voltage ratio. Of a three-winding transformer, the primary cable is counted in each winding pair.

A cable with no size, material or length, or with a size Table 9 does not list (a mm² size, or #18), is counted as having no impedance, and the result names it. Short circuit withholds its result past such a cable. If the linked Cable Record is missing, load flow uses what is entered on the drawing and says so.

## Load power

A load drawn on the One-Line takes its Load List kW as the power it delivers. The network carries the electrical input, which is that kW divided by the efficiency. In the Project Workflow Core sample 145.4 kW of drawn motors draw 155.8 kW. A load that is in the Load List but not on the One-Line is not in the result.

## Loads behind a cable, and devices in series

A bus isn't needed between every two devices. `analysis/loadFlowSeriesPaths.mjs` gives each point between two devices that have an impedance a node of its own, and the results list it with the buses:

- **"MTR-1 terminals"** is the end of the cable (or transformer) that feeds MTR-1. Its voltage is the voltage at the load, the cable's loss is in the total losses, and the One-Line shows the per-unit value on the load. A source behind a cable or transformer gets such a row too, and is held at 1.0 pu there.
- **"T1 to C-101 connection"** is a point between two devices with no bus drawn.

Closed breakers, switches, starters and meters have no impedance, so they join the point they are on and add no row. A load wired to a bus with no cable stays on the bus. A cable or transformer that ends at nothing is left out, because no current flows in it. Example: 75 kW and 36.3 kvar at the end of 500 ft of #2 copper from a 480 V bus is 462.8 V at the load, with 3.08 kW lost in the cable.

The voltage level of an added node comes from the nearest bus, across the ratio of any transformer on the way, not from the nameplate voltage of the load.

Contingency, probabilistic, quasi-dynamic, voltage stability, network harmonics and the transformer tap review use the same cable ohms and the same nodes. Network harmonics and the frequency scan start at the first drawn bus after the source, because the source impedance they ask for is at that bus. Results saved before load flow read the size are marked out of date; import the One-Line again on the Voltage Stability page.

## Open devices and de-energized buses

A breaker, fuse, recloser, switch, contactor or disconnect that is open in the one-line's normal operating state is left out of the network, by the same rule the short-circuit study uses: an explicit state wins, and a device marked normally open with no state counts as open. The result names the open devices. Contingency, probabilistic, quasi-dynamic, voltage stability, optimal power flow demand, network harmonics and the transformer tap review use the same network.

Each connected part needs a source. A bus that no closed path reaches is listed as **De-energized** with no voltage, its load is counted as not served, and it is left out of the voltage profile and of the statistics of the studies that run many load flows. On the one-line, the load-flow colors show it in grey.

A bus marked **Not solved** does have a closed path to a source that the model has no branch for. Breakers, transformers and cables in a row are solved without a bus between them, so this is now rare. A part fed only by its own generator is held at 1.0 pu by it. A part fed only by an inverter is solved the same way with a warning, because a grid-following inverter shuts down without the grid. A drawing with no source at all takes its first bus as the source.

In a drawing with no bus, the sources, panels, loads and other equipment stand in for buses, and the cables, transformers and switching devices between them stay branches, with the transformer's %Z.

## Solver selection for large systems

Before solving, explicitly finite zero-ohm cable connections are contracted only when their buses form same-voltage-base forests. A tie group may contain one slack bus, but multiple slack buses or merged PV/IBR controls are unsupported. Original buses and cable identities remain in results; each ideal-cable current is recovered from KCL over its unique tree cut. Cyclic ties, conflicting bases, or unsupported merged controls are reported as non-converged. Tiny but finite cable impedances remain physical.

After supported cable-tie contraction, the study automatically uses a backward/forward-sweep solver when a balanced network has at least 250 buses, or at least 25 points where loads behind cables have nodes of their own, and is a supported radial tree: one slack bus, PQ buses, non-zero series impedances, and no taps, shunts, PV buses, or active IBR Volt-VAR controls. This path scales linearly with the radial branches and is intended for large utility-fed distribution systems.

Newton-Raphson remains the default for smaller cases, takes over where the sweep does not converge on a network under 250 points, and is retained for meshed networks, PV buses, transformer taps, shunts, and active IBR controls. Results expose the selected method as `solver`; reports and downstream consumers otherwise receive the same bus, branch-flow, loss, source, warning, and convergence fields.

The enforced large-project contract converts and solves one common utility bus, 1,000 downstream buses, and 2,000 attached devices in less than 2 seconds. A numerical regression runs the same supported network through both solvers and compares every bus voltage magnitude and angle plus real and reactive losses.

## System loss display

The results summary and the **Total Losses** line print a negative real-power loss as `0.00 kW` when it is within numerical tolerance of zero. The tolerance is the larger of 0.05 kW and the number of buses × the solver's reported maximum mismatch (kW). Ideal (zero-impedance) ties are solved as a very large admittance, and the round-off can appear as a slightly negative loss. The bundled Project Workflow Core sample, with two ideal-tie fuses, computes -0.007 kW. A more negative loss is printed as computed, with a warning that passive branches cannot generate real power. Negative reactive loss can be legitimate (line charging or shunt capacitance) and is shown unchanged. Saved study values are not modified.

## Branch loading and N-1 overloads

Each branch result carries `loadingPct` when its rating is known in a unit the study can use: a cable is loaded as its larger terminal current over its ampacity (amps), and a transformer as its larger terminal apparent power over its nameplate kVA (the first winding rating found). A branch with no rating, or only a rating whose unit is unknown, has no `loadingPct` and is not checked. The N-1 Contingency study uses this value: an outage that leaves a surviving branch above 100 % loading (or more than 5 percentage points heavier than it already was) is reported as an overload, so losing one of two parallel cables or transformers is now flagged when the survivor cannot carry the load. Protection-device and switchgear ratings are not yet part of this check.

An outage that leaves a loaded bus with no closed path to a source is critical. It is listed as **interrupted load** with the bus and the kW lost, so a radial transformer or feeder is a critical contingency. An outage that only de-energizes buses with no load is not critical, and the buses are named. Load that is already de-energized in the base case is reported with the base case, not against each outage. A device that is open in the one-line is not an outage case. Nor is the cable that ends at a single load, because losing it takes that load off and says nothing about the network. The cable of a utility or a generator is one. Devices in series with no bus between them are one outage, listed under the one that has the impedance.

## Balanced three-phase study

**Balanced three-phase** is selected by default. The solver uses the total kW and kvar on each connected bus as a single three-phase load.

## A/B/C phase study

Clear **Balanced three-phase** to solve each phase independently. For every load or generation component, use **Phase Assignment** in One-Line Properties when its total kW/kvar belongs on a specific phase or phase pair.

- Leave **Phase Assignment** blank when the component is a balanced three-phase total; its total demand is divided equally across A, B, and C.
- Assign `A`, `B`, or `C` for a single-phase total.
- Assign `A + B`, `A + C`, or `B + C` for a two-phase total; the total is divided equally across the selected phases.
- Imported or programmatic load payloads may also use explicit per-phase records, such as `load.phases.A = { kw, kvar }`. Missing phase records are treated as zero, not as a duplicated balanced load.

This keeps a 90 kW / 30 kvar unassigned load at 30 kW / 10 kvar on each phase in an A/B/C study, rather than incorrectly applying 90 kW / 30 kvar to every phase.

Each phase is solved on one third of the base MVA with line-to-neutral voltage, so a phase's current is its kVA over its line-to-neutral voltage, and a balanced load gives the same volts, amps and losses as the balanced study. A transformer's `loadingPct` on one phase is measured against a third of its nameplate kVA. The voltage shown for a phase is the line-to-line voltage that corresponds to its per-unit value. Coupling between phases and neutral current are not modeled. The Voltage Drop study reads an A/B/C result by its heaviest phase for a three-phase cable, and by the bus total for a one- or two-phase cable.

## Transformer tap review

Transformer flow results now distinguish primary/from and secondary/to currents,
and compare voltage drop on rated terminal bases. Explicit excitation losses and
phase shifts are supported in component data. See the
[transformer foundation review](design-synthesis-transformers.md) for equations,
input conventions, verification status, and remaining design integration.

The One-Line **Studies → Review Transformer Taps** action provides a constrained what-if review for transformers with LTC metadata. It reuses the Load Flow solver on cloned One-Line snapshots and evaluates only the configured permitted range and discrete step. The review reports the controlled secondary-bus voltage, voltage change from the current case, system voltage range, convergence, and voltage-limit violations.

The current transformer setting is never changed by running the review. A reviewer must choose **Approve & Apply** for a feasible recommendation. Approval rechecks that the One-Line revision is unchanged, writes the selected ratio through the existing One-Line setter, and therefore creates the normal One-Line revision-history entry. The saved review remains in `studyResults.transformerTapOptimization` with its source and applied revisions.

Apply also requires current calculation evidence matching the displayed review.
Recommendations saved with an earlier solver revision or changed study inputs
must be rerun. The check runs before the confirmation dialog and again before
changing the setting, so a change made while the dialog is open cannot apply an
obsolete recommendation.

For the shipped two-winding transformer metadata, the relevant fields are `ltc.enabled`, `ltc.min_tap_volts`, `ltc.max_tap_volts`, `ltc.step_percent`, and `ltc.setpoint_pu`. Optional `ltc.min_voltage_pu` and `ltc.max_voltage_pu` values constrain that transformer's feasible cases; otherwise the workflow uses 0.95–1.05 pu. An explicit disabled state is always honored. A transformer without a complete enabled range and positive step, valid voltage limits, or a resolvable controlled bus is shown as review-ineligible; no tap range or controlled-bus voltage is inferred from unrelated system buses.

The tap volts belong to one winding, and the review reads them against the winding whose rated voltage is nearest. On a 13,800/480 V unit, 460 to 500 V are secondary taps and 13,110 to 14,490 V are primary taps. A higher secondary tap raises the secondary voltage. A higher primary tap lowers it. Load Flow keeps one tap ratio per transformer, on the winding at the branch's "from" end (the high-voltage one unless the drawing's ports say otherwise), so a secondary tap of 501 V on 480 V is saved as ratio 480/501 = 0.958. The review shows the winding, the percent and the volts to set on the transformer. When both windings have about the same voltage, set `ltc.tap_winding` to `primary` or `secondary`. A range entered in percent or as a ratio names no winding and is read as Load Flow's own ratio.

This slice follows the common base-package workflow evidenced by ETAP's Load Flow tutorial and product documentation: evaluate LTC/tap settings against a regulated bus and inspect the resulting voltage. It also follows SKM Power*Tools guidance that transformer tap settings affect the bus voltage profile and that transformer taps are represented in load-flow and unbalanced-study models. See [ETAP Load Flow Analysis](https://etap.com/docs/default-source/faqs-tutorials/load-flow-analysis.pdf?sfvrsn=7c0fb67f_10), [ETAP Load Flow software](https://etap.com/load-flow/load-flow-software-reporting), [SKM DAPPER load-flow features](https://www.skm.com/DAPPER.html), and [SKM unbalanced/single-phase study features](https://skm.com/phaseStudies.html).
