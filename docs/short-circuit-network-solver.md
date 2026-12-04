# Short-circuit network solver

The short-circuit study used to add up impedance along one upstream chain per bus. That is right for a
radial tree and wrong for anything else: a closed tie, a loop, or a second source was ignored, and
which path the study took depended on the order the components were drawn in.

`analysis/shortCircuitNetwork.mjs` now solves the whole network where the drawing needs it.

## What it does

- Every component is a node, every connection a branch, and every source (utility, generator, UPS,
  PV inverter) is a Thevenin shunt to ground built from its short-circuit MVA, X/R and, for a
  generator, its subtransient reactance.
- Open switching devices are removed. A breaker, fuse, recloser, switch, contactor or disconnect is
  open when its state says so (`open`, `off`, `de-energized`, `out of service`), checked in this order:
  the operating-state override, `props.state`, `state`, `service_status`. With no state recorded, a
  device marked `normally_open` is open; any explicit state wins. This is the same rule the One-Line
  uses to draw energization (`analysis/switchState.mjs`).
- The positive-sequence admittance matrix is built in per unit on a 100 MVA base, with a base voltage
  per node taken from the sources and carried across transformer windings, and inverted. The diagonal
  entry for a bus is the impedance the study uses there.
- A source's share of the fault current at a bus is Z(source, bus) divided by that source's own
  impedance. The shares are shown in the calculation provenance (`impedanceProvenance.network`).

## When it is used

The network is solved only for a part of the drawing that has a loop or more than one source,
counting open devices as present, so a plain radial tree keeps the radial walk (the network reproduces
the radial result exactly on a tree; the tests check this). Set `solver: 'radial'` to force the old
walk, or `solver: 'network'` to solve every part as a network.

Where the network cannot be built, the bus is solved radially and a warning says why: a source with no
voltage or impedance, winding voltages that disagree around a loop, a three-winding transformer, more
than 700 nodes, or a singular network.

## Zero sequence

Line-to-ground and double-line-to-ground currents used to reuse the positive-sequence impedance as the
zero-sequence value. `analysis/zeroSequenceNetwork.mjs` now solves a zero-sequence network wherever a
drawing has a transformer or an ungrounded source (a drawing with neither has no winding to change
anything, so z0 stays equal to z1).

Zero-sequence current needs a return path through ground, and the transformer windings decide where
one exists:

| Windings (in the drawing) | Zero-sequence model |
| --- | --- |
| Grounded wye on both sides | Series Z_T + 3 Z_n on each grounded side |
| Grounded wye on one side, delta on the other | Shunt Z_T + 3 Z_n to ground on the wye side; the delta side is isolated |
| Delta on both sides, or any ungrounded wye side with no ground behind it | No path |
| Zig-zag winding | Treated as a grounded wye (stated in the result) |

- The study works out which parts of the drawing are still joined once the windings have blocked what
  they block. A part with no ground reference has no zero-sequence path, and the result says so with
  a line-to-ground current of zero. Three-phase and line-to-line currents are not affected.
- A solidly grounded Dyn transformer gives a secondary fault that sees only the transformer, so its
  line-to-ground current is larger than its three-phase current. That is correct, not an error.
- Neutral grounding comes from `neutral_grounding.primary` / `.secondary` (`solid` or `ungrounded`),
  or an ohm value in `neutral_grounding.primary_ohms` / `.secondary_ohms`. A grounding entry with no
  ohm value, an unspecified winding connection, a generator whose neutral is not stated, or a
  three-winding, auto or grounding transformer is "unknown": the bus keeps z0 = z1 and the reason is
  recorded in `impedanceProvenance.zeroSequence.reason` (shown in the calculation, not as a warning,
  because it applies to every drawing whose transformer data is incomplete). The study never reports zero for missing data.
- An explicit `z0` on a component still wins.
- Defaults that are assumptions, not data, are listed in
  `impedanceProvenance.zeroSequence.assumptions` and in the Show calculation text (not as warnings,
  which would replace the over-duty verdict in the alerts): transformer Z0 equals Z1, source Z0 equals Z1, a
  utility neutral that is not stated is solidly grounded, and cable and busway Z0 equals Z1 unless the
  connection carries `z0` or `cableZeroSequenceRatio` is passed (typical 3-conductor cable is nearer
  3). Pass `zeroSequence: 'off'` to get the previous behaviour.

## Limits

- Negative sequence still equals positive sequence. Machine and motor zero-sequence data (generator
  `x0`) and mutual coupling between parallel lines are not modelled.
- The equipment-duty overlay, the Alerts tab, the one-click rating fix and Show calculation compare the
  interrupting rating with the larger of the three-phase and line-to-ground currents
  (`analysis/governingFault.mjs`) and say when line-to-ground governs. Double-line-to-ground current,
  protective-device let-through and arc flash still use the three-phase current, and the closed-tie
  estimate adds three-phase currents only.
- Motor contribution, source angle differences and prefault load flow are not modelled.
- For a node solved as a network the IEC 60909 near-to-generator factor μ is taken as 1 (conservative),
  because no single machine supplies the whole current.
- Protection let-through and the other downstream checks use the resulting three-phase current as
  before.
- A transfer sequence (opening one device then closing another) is not simulated; study each
  configuration by setting the switch states.
