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
- A place that no supply reaches while a device is open still gets a fault current: the one it would have
  with the path closed, because its equipment has to withstand that once somebody closes it. Short
  Circuit, IEC 60909, Arc Flash, their exports and the Project Report name such places and the open
  device (`analysis/openDevicePlaces.mjs`).
- The positive-sequence admittance matrix is built in per unit on a 100 MVA base, with a base voltage
  per voltage level taken from the first source and carried across each transformer by its rated ratio,
  and inverted. The diagonal entry for a bus is the impedance the study uses there.
- A transformer may be rated off the system voltage (13.2 kV on a 13.8 kV bus, 120 kV on 110 kV). Its rated
  ratio is used, as on a radial feed. Where transformers in a loop or in parallel have different ratios, the
  one that closes the loop is a branch with an ideal off-nominal ratio in the matrix. The current that would
  circulate before the fault is not part of the method. Neither is the 30 degree shift of a delta-wye unit:
  transformers in parallel or in a loop are taken to have matching vector groups.
- A source's share of the fault current at a bus is Z(source, bus) divided by that source's own
  impedance. With different ratios round a loop those shares do not add to exactly one, so what reaches the
  bus across a transformer is scaled to make up the whole. The shares are shown in the calculation provenance (`impedanceProvenance.network`).

## When it is used

The network is solved only for a part of the drawing that has a loop or more than one source,
counting open devices as present, so a plain radial tree keeps the radial walk (the network reproduces
the radial result exactly on a tree; the tests check this). Set `solver: 'radial'` to force the old
walk, or `solver: 'network'` to solve every part as a network.

A wire may be drawn from either end. Before a drawing is studied, `analysis/feedDirection.mjs` finds the wires
with no source beyond them, where current has only one way to go, and reads the ones drawn from the load up to the
supply the other way round. A board wired up to its transformer then gets the same result as one wired down from
it, on a drawing of any size. Until this step was added such a board had no result, or the result of another path.
The chain a result lists, the feeding voltage and the nearest protective device are read the same way. A Cable
Schedule row that names the two ends in the drawn order is found too. Wires inside a loop or between two sources
have no one direction; the network solver does not need one. The drawing itself is not changed.

Some networks cannot be built: a source with no voltage or impedance, a transformer with no winding voltage,
a winding or source more than 1.2 times above or below the voltage it is wired to (read as a wrong entry; the
limit is the app's own), a three-winding transformer with missing data, more than 700 nodes, or a singular
network. Where that part of the drawing has a loop, more than one source or converter, or running motors, one
path cannot stand for it, so every result in it is incomplete and says what to correct. Only a plain radial
feed is then solved radially, with a warning that says why. A plain radial plant with motors that is only too
large is also solved radially, without the motors, and the warning says so.

## What each component adds in series

A component's own `impedance` is a series element between its two sides, with these exceptions, because
the One-Line uses the same field to store a value it worked out:

- **Transformer.** The winding impedance comes from %Z, kVA, X/R and the winding voltage. The One-Line also
  writes that result into `impedance`, in ohms at the secondary voltage; the study does not add it again.
  Only when %Z or kVA is missing is the stored value used, once, referred to the winding in question.
- **Motor, starter, soft starter, drive.** The property dialog fills `impedance` with the full-load running
  impedance. That is what the motor draws, not something between it and the bus, so it is never in the
  path. The motor feeds a fault through its subtransient impedance (below).

- **Cable, busway, feeder.** See the next section; one resolver works out their impedance.

## Drawn cables

`createCableScheduleResolver` in `analysis/drawnCableImpedance.mjs` gives a drawn cable one impedance, in this
order. Load flow uses the same resolver.

1. The Cable Schedule row picked under **Cable Record**. If that row is missing, or has no size, material or
   length, every current past the cable is withheld and the result names what to enter.
2. The row that has the cable's own tag or label (the One-Line keeps one for each drawn cable). Gaps in the
   row are filled from the drawing. The length of the line on the drawing is not taken as a cable length
   where the symbol has `length_ft`.
3. What is entered on the drawn cable itself.

From that record the study uses an R and X entered as totals, else ohms per km or per 1000 ft times length,
else NEC Table 9 by conductor size (see [Conductor sizes](conductor-sizes.md) for the spellings that can be read), material and raceway times length. Per-length and Table 9 values are for
one set, so parallel sets divide them; an entered total is taken as the total for all sets, and the result
says so. The library puts 0.0216 + j0.015 ohm per 1000 ft on a new cable symbol and does not change it with
the size, so while the symbol still has those values the size decides. A stored total that is only the
per-length values times some length (the cable chooser saves one) is worked out again from the current
length. A size that is not in Table 9, such as a mm² size, needs its ohms entered.

The cable chooser also writes a drawn cable's data onto its outgoing connection; that copy is not added again.

## Transformer sides

A transformer has a fault level at each winding. Every transformer result carries `windings`: one entry per
side with `side` (primary, secondary, tertiary), `port`, that winding's `prefaultKV` and the currents there,
taken at the terminals ahead of any cable. They are solved by putting a bus at each winding terminal
(`analysis/transformerFaultSides.mjs`), so they equal the result of a bus wired straight to that winding. The
result's own fields are the side away from the source, named in `reportedSide`, so its voltage and current
always belong together. The Short Circuit table and PDF, the IEC 60909 page, CSV and PDF, and the project
report list one row per side. A winding whose voltage was not entered is listed as not evaluated and says so.

The maximum current takes cables at 20 °C by either method, which is the resistance of NEC Table 9 over 1.22. A cool cable
lets more current through. An ANSI run that asks for the minimum keeps the 75 °C of the table; an IEC one takes the
temperature at the end of the fault. An ANSI run takes 1.05 times the normal voltage before the fault. The Short Circuit
page has a field for another value, from 0.8 to 1.2, and the One-Line, the curves page and the API use the same one.

Each result also saves the supply for a voltage dip (`impedanceProvenance.supply`): the sources and the way from them, without
running motors and with cables at 75 °C, by any method and for a maximum or a minimum run. Motor Starting, Voltage Flicker,
network harmonics, the capacitor bank and DER pages read that one, because a cool cable hides part of a dip. A result saved without it asks for a new
Short Circuit run. An impedance typed for a cable is used as typed in both.

Arc flash takes its bolted current at the normal voltage and with cables at 75 °C, so it reads 5% below the current shown
here at low voltage and up to 10% below it above 1 kV, and a little more behind a long cable. The factors 1.05 and c give the highest current for
equipment ratings. In arc flash a higher current can make a device look faster and the energy lower.

Arc flash works out the incident energy at each winding, with its own fault current and voltage, and reports
the higher one. `transformerSide` names it and the notes give every side's figure. If a side could not be
evaluated, the result is incomplete.

## Bus X/R and bus voltage

A bus uses the X/R solved from the drawing for its peak current. A value typed on the bus replaces it. Older
versions stored X/R 10 on every new bus, which read as typed; a stored 10 with no `xr_ratio_basis: 'entered'`
beside it is taken as that old default and not used, and the explanation of the result says so
(`utils/busXR.mjs`). Typing a value in the property dialog sets the mark.

`prefault_voltage` and `baseKV` are in kV. A number that is a thousand times the voltage the drawing gives for
the same point is read as volts, with a warning. A bus set to more than twice or less than half the voltage
of the transformer winding or source that feeds it gets no result; the study names both voltages and asks
for a correction. A breaker, fuse, switch, recloser or contactor that far off is studied at the voltage of its circuit, and the result says so.

## Generator rating

A generator's impedance is kV² / rating × X″d, worked out on every run. An IEC run uses its rated voltage for kV, an ANSI run the system voltage. The rating is read from `rated_mva`,
`rated_kva`, `kva` or `mva` and the reactance from `xdpp_pu`, `xd_double_prime_pu` or `reactance_pu`
(`utils/generatorRating.mjs`). The library fills all of them, so in a project where only one was edited, a
field still at its library value is ignored beside one that is not. If two edited values disagree, the one
that gives more fault current is used and the result carries a warning. With no X″d the current is withheld
and the result asks for it, at every bus the generator reaches through closed devices, also where a utility
feeds the same bus. A utility with no short-circuit capacity is treated the same way. The utility's Source Impedance box (`source_impedance`) is a second way to type the source: in
the property dialog, R + jX in ohms at the source voltage fills in the short-circuit capacity and the X/R ratio. The
study itself reads those two. Where a saved box differs from them by more than 5%, the result carries a warning. `thevenin_mva` on a generator is a calculated display value (rating / X″d); it is
read only when no rating was entered. In the property dialog, editing one name of the rating or of X″d updates
the others.

## Motor contribution

Running motors feed a fault. Each `motor_load` is a Thevenin shunt in the positive-sequence network
behind its subtransient impedance, so the study adds it in parallel with the source at the bus, behind
its feeder cable, and through any transformer between the motor and the fault.

- Z_M = U_rM² / S_rM × X″ (IEC 60909-0 §3.8), in ohms at the motor's own rated voltage, so a 460 V
  motor on a 480 V bus needs no special handling. X″ is 1 / locked-rotor current (`lr_current_pu`,
  6 pu if not entered) for an induction motor, and `xdpp_pu` (0.20 pu if not entered) for a motor with
  subtype or `motor_type` synchronous. R/X is the IEC typical value: 0.42 low voltage, 0.15 medium
  voltage below 1 MW, 0.1 at 1 MW and above.
- S_rM comes from `rated_kva`, or from `kw` or `hp` with `efficiency` (0.90 if not entered) and
  `pf` (0.85 if not entered).
- A motor is left out if it is on a drive (`vfd: true` or a VFD starting method), marked off or out of
  service, or on the far side of an open device. A motor in a part of the drawing with no live source
  never energises it.
- The initial current `threePhaseKA` includes the undecayed motor current. For the IEC method, a motor
  with `poles` (or `pole_pairs`) entered also has its breaking current decayed: I_bM = μ q I"kM
  (IEC 60909-0 §9.1.2), with μ from I"kM / I_rM and q = c + 0.12 ln m, where m is the rated power per pole
  pair in MW and c is 1.03, 0.79, 0.57 or 0.26 for t_min of 0.02, 0.05, 0.10 or 0.25 s (interpolated, q
  limited to 1). The reduction lowers `Ib` only. The pole count is never assumed (the decay lowers the
  duty, so a guessed value would be non-conservative); `poles` is 0 (not entered) on a new motor, and a
  motor with no pole count stays undecayed, which is conservative. The decay uses each motor's own
  current magnitude and adds breaking currents as magnitudes, as the standard does for independent
  sources.
- **ANSI/IEEE interrupting duty** (`interruptingKA`) is computed only on an explicit ANSI run
  (`method: 'ANSI'`) and only above 1 kV, because ANSI/IEEE C37.010-1979 is the application guide for AC
  high-voltage circuit breakers; the default method above 1 kV is IEC, and a low-voltage bus gets no
  `interruptingKA`. It is E/X with the guide's rotating-machine reactance multipliers: a synchronous motor
  1.5 X″d; an induction motor above 1000 hp at 1800 r/min or less, or above 250 hp at 3600 r/min, 1.5 X″;
  50 to 1000 hp at 1800 r/min or less, or 50 to 250 hp at 3600 r/min, 3.0 X″; every induction motor below
  50 hp neglected. Two poles is read as 3600 r/min; where the size or speed class that decides between
  1.5 and 3.0 is not entered, 1.5 is used (the larger current) and the result says so. The first-cycle
  `threePhaseKA` is unchanged (every motor at its undecayed X″, a conservative 1.0). **It is not the
  complete interrupting duty:** the remote and local AC-decay E/X multipliers of the guide's Figs 8 and 9
  are not applied, so it is reported in its own field with its basis stated, is not used by the duty
  checks or alerts, and is not a substitute for the full C37.010 calculation. Generator multipliers are
  not applied either (a generator keeps X″d).
- **ANSI asymmetrical current** (`asymKA`) is the half-cycle peak (crest), I3 × √2 × (1 + e^(−π / (X/R))),
  not an rms asymmetrical current; one-line data blocks label it **Peak Asymmetrical Fault (crest)**. The
  X/R is the bus's own `xr_ratio` when one is entered, otherwise the X/R of the solved positive-sequence
  impedance at the fault, the same choice the IEC path makes for kappa. The result carries the value used
  (`asymXR`) and where it came from (`asymXRBasis`: `entered` or `network`). Before this, a bus with no
  `xr_ratio` got no DC offset at all (I3 × √2), which understated the peak.
- Each result lists how many motors contribute and their share of the current, with the source path
  shown on its own and the total with motors in parallel, in Show calculation
  (`impedanceProvenance.network.motors`). The assumptions above are listed there, not as warnings.
- Pass `motorContribution: 'off'` to leave motors out. If the network cannot be built for a part of the
  drawing with running motors, its results are incomplete (see above).
- Motors add no zero-sequence path and no ground-fault current of their own; negative sequence is taken
  equal to positive, so a line-to-ground current moves with the positive-sequence impedance only.

## Inverter-based sources

A PV inverter, battery or other converter (`pv_inverter`, `bess_inverter`, `solar`, `pv`, `bess`, `ibr`) is a
current-limited source, not a voltage source behind an impedance. In a network that also has a real
source it is a fixed current injection of `fault_limit_factor`, else the property dialog's
`fault_current_multiple`, else 1.1, times its rated current (IEEE 1547 §6.4, IEEE 2800 §6.7.1).
A minimum IEC 60909 fault leaves converters out where another source feeds the bus. A converter with `ride_through: false` trips and adds nothing.

- A current J injected at node s divides into a bolted fault at bus k as J × Z_sk / Z_kk, so a converter
  behind a cable contributes less to a fault past it. The converter's phase is not known, so its current
  is added to the Thevenin-driven current as a magnitude, which is conservative.
- The injection acts on the three-phase current only. It is not added to the line-to-ground or
  line-to-line current. Where a converter feeds a bus that has a ground-return path, the result carries
  `impedanceProvenance.network.converterGroundFaultBound`: the line-to-ground current plus the
  converter's limit current, as an upper bound (a converter limits the current in each phase it drives,
  so it can add at most that). It is a labelled bound, not a standard-method result, no standard is cited
  for it, and it stays out of `lineToGroundKA` and the duty checks. Where there is no ground-return path
  the line-to-ground current is exactly zero and there is no bound.
- Before this model a `pv_inverter` was a Thevenin source whose impedance was its own rating
  (about 1 pu of rated current), which ignored `ride_through` and the limit factor, and `solar`, `pv`,
  `bess` and `ibr` components were not sources at all. `inverterModel: 'thevenin'` restores the old model.
- A part of the drawing fed only by converters (no utility or generator) is solved directly: a bolted
  fault anywhere in it receives the sum of the converters' limit currents, a tripped converter gives
  exactly nothing, and a node with no converter or source path still reports no current. The result has
  no Thevenin impedance, so its line-to-ground current is zero, and for the IEC method only the initial
  and breaking currents are reported (peak, thermal and asymmetrical values are left empty).
- A UPS has no fault-current rating in the library, so it stays a Thevenin source. Enter
  `fault_limit_factor` or `fault_current_multiple` on it (and `rated_kva`, a voltage, and optionally `ride_through: false`) and it is
  treated as a current-limited converter like the others. With no factor entered nothing changes.

## Protective-device let-through with motors and converters

The let-through of the nearest current-limiting device upstream is reported for information only, in
`letThroughKA` and `protectionLimit` (device, basis, `limitKA`, `letThroughKA`, `availableKA`). It never
replaces the available fault current: `threePhaseKA`, the line-to-ground, line-to-line,
double-line-to-ground and asymmetrical currents stay the bolted available values, because equipment
interrupting ratings and SCCR (NEC 110.9 and 110.10) and the IEEE 1584-2018 bolted fault current Ibf are
judged against the available current. Equipment may lean on an upstream device's current limitation only
as a tested series-rated combination, which the study does not model.

A current-limiting device limits only the current that passes through it. The study finds which
sources, motors and converters the nearest protective device separates from the fault bus on the closed
drawing, caps that current at the device's let-through, and adds the rest back to give `letThroughKA`. A
motor on the fault side of a fuse therefore adds to the limited source current, while a motor on the
source side is capped with it. Show calculation says so. Where a loop gives a contributor a second path to
the fault that avoids the device, the split is approximate (it counts the contributor as passing the
device only if the device cuts it off).

## Source angles

`angle_deg` (or `emf_angle_deg`) on a source sets its EMF angle, in degrees from the common reference.
With sources at different angles the driving voltage at the fault is the vector sum of each source's
share, so two equal sources 60° apart supply cos 30° of the in-phase current. The default is in phase,
which is the standard method; an angle is an input you enter, not something the study derives from a
load flow, and a result that uses one says so in `impedanceProvenance.network.emfFactor`.

## Negative sequence

Negative-sequence impedance equals positive, as in the standard method, except for a generator with
`x2_pu`, which is used in place of X″d in a separate negative-sequence network solve (motors keep
Z2 = Z1 and converters add no negative-sequence current). With no `x2_pu` anywhere the results are
unchanged.

## Three-winding, auto and grounding transformers

- **Three-winding** (`subtype: three_winding`): a star equivalent with one branch from each winding
  terminal to a centre node. Each pairwise impedance (`z_hv_lv_percent`, `z_hv_tv_percent`,
  `z_lv_tv_percent`) is read as a percentage on the smaller kVA of its two windings (the nameplate
  convention), moved to the HV base, and combined as Z_H = (Z_HL + Z_HT − Z_LT) / 2 and so on; a leg can
  be negative, as it often is for the LV leg of a large unit. A region with a three-winding transformer is
  always solved as a network, because the radial walk cannot carry one. Edges leave a winding by their
  `sourcePort` (0 HV, 1 LV, 2 TV) and enter by their `targetPort`, so a unit can be fed at any winding,
  or at two (the lowest port an incoming edge lands on sets the unit's reference voltage, and each
  connection is scaled by the voltage of the winding it is wired to).
- **Autotransformer** (`subtype: auto_transformer`) is a two-winding unit for zero sequence, with the
  winding connections as entered (grounded wye on both sides passes zero sequence through). A delta
  tertiary, if there is one, is not modelled, and the result says so.
- **Grounding (zig-zag) transformer** (`subtype: grounding_transformer`) is a zero-sequence shunt to
  ground on the bus it hangs on, with no positive-sequence effect. Its `percent_z` is read as its
  zero-sequence impedance on its own `kva`.
- Neutral grounding for a three-winding unit is read per winding from `neutral_grounding.primary`,
  `.secondary` and `.tertiary`, as for a two-winding one.
- On an IEC run K_T is applied to a three-winding transformer: K_T = 0.95 c_max / (1 + 0.6 x_T) is worked out
  for each winding pair (HV-LV, HV-TV, LV-TV) from that pair's nameplate reactance on its own rated power (the
  smaller winding kVA), with c_max for the lower-voltage winding of the pair; each pairwise impedance is
  multiplied by its K_T and the star is formed from the corrected pairs, for positive and zero sequence alike.
  This is not the same as scaling the star legs, and the two differ wherever more than one winding is fed. The
  method is taken from the pandapower documentation (K_T applied to the pairwise impedances before the
  star-delta conversion), IEC TR 60909-4's worked examples (K_TAB, K_TAC and K_TBC, one per pair) and
  Geschwinder, "Impedance correction factor of three-winding transformers" (EEICT 2010: x_T on the pair's
  rated power, c_max for the network on the low-voltage side); the text of IEC 60909-0 clause 6.3.3 itself was
  not available, so check the c_max choice for a pair against it. ANSI runs are unchanged. The applied
  factors are listed with the zero-sequence assumptions.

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
| Grounded wye on one side, ungrounded wye on the other | No path on either side. The ungrounded winding can carry no zero-sequence current, so the grounded one has nothing to balance it. The small current that a three-legged core lets through is not modelled |
| Delta on both sides, delta with an ungrounded wye, or ungrounded wye on both sides | No path |
| Zig-zag winding | Treated as a grounded wye (stated in the result) |
| Three windings | Star equivalent: a grounded wye joins its terminal to the centre through Z + 3 Z_n; a delta ties the centre to ground through Z; an ungrounded wye does neither |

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
- **The utility's Z0** comes from its Sequence Impedances box (`sequence_impedances`): `Z1=0.1+j1, Z0=0.3+j3`, or
  three values in the order Z1, Z2, Z0. Only how large Z0 is against Z1 is read, so ohms and per unit both work as
  long as both values use the same one, and Z1 stays the one of the short-circuit capacity. With Z0 three times Z1
  a ground fault at the utility's own bus is 3/5 of the three-phase current. Sizes without a reactance
  (`Z1=1, Z0=3`) take the source's X/R. Z2 is taken equal to Z1. Older versions did not read this box.
- **Where the source's Z0 was not given**, it is taken equal to Z1, and the result says so in `lineToGroundNote`
  wherever that source feeds the ground fault. The Short Circuit page marks the current with a star and prints the
  note under the table, the IEC 60909 page shows it under Explain, and the exports and the project report list it
  with the warnings. It is not a warning on the result, because a warning would replace the duty verdict. The real
  current can be lower (a remote station) or higher (a station with delta-wye units close by).
- An explicit `z0` on a component still wins.
- Defaults that are assumptions, not data, are listed in
  `impedanceProvenance.zeroSequence.assumptions` and in the Show calculation text (not as warnings,
  which would replace the over-duty verdict in the alerts): transformer Z0 equals Z1, source Z0 equals Z1
  where none was typed, a utility neutral that is not stated is solidly grounded, and cable and busway Z0 equals Z1 unless the
  connection carries `z0` or `cableZeroSequenceRatio` is passed (typical 3-conductor cable is nearer
  3). Pass `zeroSequence: 'off'` to get the previous behaviour.

## Limits

- Negative sequence still equals positive sequence except for a generator's `x2_pu`. Machine
  zero-sequence data (generator `x0`) and mutual coupling between parallel lines are not modelled.
- The equipment-duty overlay, the Alerts tab, the one-click rating fix and Show calculation compare the
  interrupting rating with the larger of the three-phase, line-to-ground and double-line-to-ground currents
  (`analysis/governingFault.mjs`) and say which governs, including double-line-to-ground. Arc flash still
  uses the three-phase current, and the closed-tie estimate adds three-phase currents only.
- Arc flash also asks for the current through each protective device (`splitCurrentAt`, solved in
  `analysis/faultCurrentSplit.mjs`), so a device is timed on its own share. The short-circuit results do
  not change. See "Several sources feeding one arc" in `docs/calculation-accuracy-review.md`.
- Prefault load flow is not modelled. Motor decay is IEC-only and needs a pole count; the ANSI result
  is the undecayed first-cycle value, which is conservative for interrupting duty. A UPS contributes
  as a Thevenin source because it has no fault-current rating.
- For a node solved as a network the IEC 60909 near-to-generator factor μ is taken as 1 (conservative),
  because no single machine supplies the whole current.
- Equipment duty, SCCR, arc flash and the other downstream checks use the available three-phase current;
  the protective-device let-through is reported beside it and is not used by them.
- A transfer sequence (opening one device then closing another) is not simulated; study each
  configuration by setting the switch states.
