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

## Limits

- Positive sequence only. Negative-sequence impedance equals positive; zero-sequence impedance still
  defaults to the positive-sequence value unless entered, so line-to-ground results are not a solved
  zero-sequence network.
- Motor contribution, source angle differences and prefault load flow are not modelled.
- For a node solved as a network the IEC 60909 near-to-generator factor μ is taken as 1 (conservative),
  because no single machine supplies the whole current.
- Protection let-through and the other downstream checks use the resulting three-phase current as
  before.
- A transfer sequence (opening one device then closing another) is not simulated; study each
  configuration by setting the switch states.
