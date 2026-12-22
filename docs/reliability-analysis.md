# Reliability Analysis

The Reliability page provides a project-level screening analysis based on the One-Line topology, Load List service points, and governed component MTBF/MTTR inputs.

## Governed inputs

Each eligible component requires:

- MTBF greater than zero
- MTTR greater than or equal to zero
- A source reference
- A source date

Inputs may be stored on the One-Line component, entered as a component override, or populated from a shared source basis. Overrides, source references, source dates, and analyst notes persist in `settings.reliabilityInputs`.

Appropriate evidence may include owner maintenance history, manufacturer reliability data, or a documented industry reliability dataset. The page records the basis but does not assert that values from different populations or operating environments are interchangeable.

## Service metrics

Load List records are matched to One-Line components using stable IDs and tags. The analysis reports:

- Component availability and expected downtime
- Load-weighted service availability
- Expected interruptions per year and average interruption duration
- Expected energy not supplied (EENS)
- Critical-load EENS
- Per-service-point availability, outage hours, interruption frequency, and EENS

If no Load List service points can be matched, One-Line buses are used as a clearly labeled fallback.

## Minimal cut-set screening

The topology engine removes eligible components and checks which service points become disconnected from a source:

- Candidates are the supplies drawn on the One-Line (utility and generators), the in-plant equipment, and the bus or panel that serves each load. A utility on its own is an N-1 outage for every load it feeds; a utility backed by a generator appears as an N-2 pair.
- N-1 rows identify single component outages that interrupt service. The One-Line and the validation list mark only the in-plant equipment that cuts off something beyond itself, not the supply or a bus that drops only its own load.
- N-2 rows identify true two-component cut sets; a pair is excluded when either member already causes the same interruption by itself.

The load-weighted outage counts all of these. The outage from in-plant equipment alone is shown beside it, so the plant can be judged without the utility. A sentence under the results says what is counted. If no utility or generator is drawn, the bus that nothing feeds stands in for the supply, and a warning says that utility outages are not counted.

A breakdown of a load itself (a motor or a static load) is not an interruption of its supply and is not counted. An open breaker or switch, including one marked normally open, carries nothing, so two feeders joined only by an open tie are not counted as backing each other up. Closing a tie after a failure is not counted either. A load that no closed path joins to a supply is left out of the figures and named in a warning.

Example: a utility (MTBF 4,000 h, MTTR 4 h) feeding a switchgear, breaker, transformer and MCC in series gives 10.7 h of outage a year, of which 2.0 h comes from in-plant equipment.

N-2 screening is bounded to 50 outage candidates. Larger models receive a warning and require a specialized reliability tool or a scoped candidate set.

Cable, feeder, and link connector elements define the graph topology but are not assigned standalone failure probabilities in this screening model.

## Saved-result readiness

Incomplete MTBF/MTTR coverage is displayed as missing data. Incomplete source evidence is displayed as a governance warning. A result is saved and exportable only when both engineering-input coverage and source coverage are complete.

The saved result includes run metadata and a source fingerprint. A change to the One-Line, Load List, or reliability inputs marks the saved result stale.

## Limitations

This is a steady-state minimal-cut-set screening model. It does not model switching time distributions, common-cause failures, weather correlation, protection misoperation, crew logistics, maintenance states, or time-sequential restoration. Those effects require a more detailed probabilistic reliability study.
