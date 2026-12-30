# Protective Device Library Governance

The Time-Current Curve library labels each bundled device by its evidence and
calculation readiness. This lets a user explore a catalog without mistaking a
representative curve for a released engineering calculation.

The TCC selector's **Filters** group can isolate calculation-ready,
source-verified, standards-reference, or screening-only library records before
curves are selected.

The main TCC workspace repeats that evidence boundary in a persistent **Study
readiness** summary. Counts distinguish calculation-ready, review-pending, and
screening selections before the plot is generated. Screening or unassessed
curves remain available for preliminary comparison, but the page explicitly
excludes them from issued settings and arc-flash clearing-time use.

The same gate controls study actions. **Auto-Coordinate** requires at least two
calculation-ready protective-device records plus a positive three-phase fault
current from the active component's Short Circuit study; the TCC workflow does
not substitute an assumed fault current. **Export Settings Draft** includes only
selected calculation-ready, settings-bearing devices. Review-package HTML,
coordination CSV, and settings manifests preserve the readiness boundary,
fault-current source, exact device identity, curve provenance, intended-use
statement, and a deterministic fingerprint of the TCC input basis. These files
remain drafts for qualified human and vendor review, not approval or issued
settings.

  The Library Manager initially loads the compact governed inventory rather than
  every curve and source record. Selecting a device name loads that device's full
  record from its catalog shard and opens the detailed rating and curve summary.
  This keeps the complete inventory searchable without placing the full catalog
  on the startup path.

  The inventory is delivered as a versioned packed locator with a committed
  sub-1 MB budget. It contains search and readiness fields but deliberately omits
  ratings, settings, curves, and evidence documents. Those governed fields remain
  in the full device shards and are hydrated only after selection or when a
  project calculation references the device. The artifact boundaries, fallback
  behavior, and reasons for this split are recorded in
  [Protective-device delivery architecture](protective-device-delivery-architecture.md).

## Authoritative data contract

[`data/protectiveDevices.schema.json`](../data/protectiveDevices.schema.json) is
the machine-readable contract for both the production array and staged research
batches. It declares field names, units, nullability, enumerations, curve and
rating structures, source-document metadata, field-level provenance, review
metadata, and conditional calculation-ready requirements.

Internet research must start from
[`protective-device-research-template.json`](protective-device-research-template.json)
and produce `purpose: "protective_device_research_candidates"` records. Research
agents may only set `researchStatus: "candidate"` and
`libraryStatus: "screening"`; they must leave reviewer identity and review date
null. Validate a research batch before review with:

```text
npm run validate:protective-devices -- --research <candidate-file.json>
```

After the batch passes research validation, merge it into the production library
as screening-only inventory with:

```text
npm run promote:protective-devices -- --input <candidate-file.json> --apply
```

This merge preserves `libraryStatus: "screening"` and
`researchStatus: "candidate"`; it does not bypass the human review gate or
make records calculation-ready.

Before a reviewed record is proposed as calculation-ready, run the stricter
promotion contract after setting `researchStatus: "reviewed"`, recording the
human reviewer, and setting `libraryStatus: "calculation_ready"`:

```text
npm run validate:protective-devices -- --promotion <reviewed-file.json>
```

The checked-in production library is also validated automatically at the start
of `npm run build`. Legacy screening records remain readable, but they are not
templates for new research.

| Status | Intended use |
| --- | --- |
| Calculation-ready | Exact configuration, voltage-specific ratings, curve evidence, and independent review are present. Suitable for calculation workflows within the recorded applicability. |
| Source verified — peer review pending | Exact configuration, ratings, and manufacturer curve source are recorded, but the independent review has not been completed. Suitable for controlled checking and peer review, not issued calculations or settings. |
| Standards reference | Uses a published IEC 60255 inverse-time equation family. Verify settings and the associated breaker or recloser before issuing a study. |
| Screening only | Supports preliminary comparison only. The exact manufacturer curve/configuration must be checked before issued calculations, protection settings, or arc-flash clearing times. |

## Curve evaluation policy

Time-current points are evaluated in log-current/log-time space. The point
array may retain duplicate-current coordinates and near-vertical segments:

- at an exact duplicate current, the lower boundary selects the shortest time
  and the upper boundary selects the longest time;
- an interpolated segment enters the upper end of a vertical segment from the
  left and leaves its lower end to the right;
- arc-flash duration uses the upper/total-clearing boundary and does not
  extrapolate beyond the recorded current domain; and
- automatic coordination uses the upstream lower/minimum-melt boundary and
  downstream upper/total-clearing boundary. It reports the comparison as
  unevaluated, not coordinated, when a sampled operating current is above a
  required curve domain. Currents below the downstream pickup are not trip
  comparisons.

The bounded evaluator preserves source geometry but does not make a reduced or
unreviewed curve calculation-ready. Arc-flash results driven by a record below
`calculation_ready`, or by a 0.2 s fallback outside the curve domain, carry an
unresolved required input and are withheld from label eligibility.

Equipment-reference checks also reject out-of-domain currents. Ride-through uses
the lower protective boundary, while damage comparison uses the upper protective
boundary and checks the full reference interval, including interior limits.
Missing coverage remains unknown with no time or margin. An upper curve is not
thereby verified as total clearing. See the [bounded equipment comparison
review](tcc-equipment-protection.md) for corrected cases, source discovery and
remaining evidence requirements.

## Promotion gate

A device may declare `libraryStatus: "calculation_ready"` only when it includes:

- an exact `catalogNumber` or `tripUnitModel`;
- voltage-specific `interruptingRatings` for an interrupting device;
- at least two curve points (or curve-profile points);
- `curveEvidence` with the document, revision or date, curve number/page,
  extraction method, and reviewer; and
- an independent review of the transcription and applicability.

The runtime rechecks this gate. A record that claims calculation-ready status
but misses any required field is displayed as **Screening only** instead.

The runtime gate above is a compatibility minimum. The schema and promotion
validator additionally require the documented production applicability fields,
field-level source mapping, verification statuses, last-verified date, curve
spot checks, and independent review metadata. Passing the compatibility gate
alone is not authorization to issue engineering work.

## Source and field provenance

Every new researched record must use `sourceDocuments` for complete source
citations and `fieldSources` to map JSON Pointer field paths to source IDs.
`fieldStatus` must mark each governed field as `verified`, `derived`,
`not_found`, `not_applicable`, or `conflicting`. Technical values marked
verified or derived require a manufacturer, standards-body, regulator, or NRTL
source. A source supporting US market prevalence is also required; distributor
or industry sources may support prevalence but cannot be the sole authority for
ratings, settings, or curves.

Unknown values must remain null, empty arrays, or empty objects and must be
listed in `missingForProduction`. Research agents must not infer interrupting
ratings, withstand ratings, curve bands, settings, or reviewer approval.

Manufacturer tolerance statements that are not symmetric time multipliers must
use `tolerance.profileSemantics`. Each entry identifies the affected profile,
the plotted test-point boundary, variation axis and direction, any explicitly
published percentage, the operational boundary, and the source ID. A missing
percentage stays null. In particular, a statement such as "all variations are
minus" must not be converted into an assumed symmetric percentage or a
`timeLower`/`timeUpper` band. The legacy numeric time multipliers remain
available only for sources that actually publish or support that representation.

### Every supplied curve names its source

Every curve that the app supplies needs a link (`sourceUrls` or `datasheetUrl`)
or a reference (`curveEvidence`). Relays drawn from a standard formula take the
standard as their reference. The TCC page shows this as **Curve Source** and
**Source Link** in the device details, and the exported review report links it.
A curve with neither says "No published source" and carries a warning.
`tests/tcc/curveSourceModel.test.mjs` fails when a new curve has no source. Its
short list of older curves without one must only get shorter.

A record with a `withdrawn` reason is no longer offered for new work. The TCC,
Quick Network and One-Line pickers leave it out, except in a project that
already uses it. That project keeps the curve and its warning. The Library page
still lists it, marked "not offered for new work". The Siemens 3VA 125A is
withdrawn because no published curve was found for it. The 65E MV Power Fuse and the
Sample MV Breaker 1200A are withdrawn because they are not real products. The built-in
sample projects that use those two keep them.

### Generic breakers with published curves

The generic Eaton Series C 100 A, ABB Tmax T3 160 A, Schneider NSX100 and
Mitsubishi WS 225 A breakers use their makers' published bands.
They are matched by series and rating only. Eaton and Mitsubishi have nothing to
set (`fixedCurve`). ABB and Schneider have an overload dial from 0.7 to 1 times the
rating, given as a `pickup` range; it moves the overload part of the curve only,
because `magneticTrip` keeps the magnetic trip at its fixed current. A saved
pickup outside the dial is held to its end, and other saved trip settings are
ignored. The ABB and Schneider charts do not say that they include the time to
clear the arc, so they carry `tripTimeOnly` and arc flash uses at least the
breaker opening time. Rerun arc flash and coordination studies that use them.

### Breakers with adjustable trip units

The Siemens 3VA breakers (15 to 2,000 A) are read from Siemens' time-current
charts for North America: 46 charts of the 3VA5 with a thermal-magnetic trip unit
(TM210, TM230, TM240) and 20 of the 3VA6 with an electronic one (ETU350 and
ETU550 to ETU860). `data/siemens3vaTripCurves.json` holds the readings with the
link, drawing number and revision of each chart. There is one breaker for each
chart, and an order number of the library that belongs to a chart
gets the same curve with the dials of its own trip unit. After a change to the
readings, run:

```text
node scripts/importSiemens3vaTripCurves.mjs
```

The Eaton Power Defense breakers (15 to 2,500 A) are read from Eaton's time-current
curve books for frames 2, 3, 5 and 6. `data/eatonPowerDefenseTripCurves.json` holds the
readings with the link, effective date, figures and pages. There is one breaker for
each North American frame rating with a PXR 20 trip unit, whose dials have steps, and one with a
PXR 20D or PXR 25, whose dials are ranges. After a change to the readings, run:

```text
node scripts/importEatonPowerDefenseTripCurves.mjs
```

The Schneider PowerPacT breakers (60 to 600 A, H, J and L frames) are read from Schneider's
catalog 0611CT1001. `data/schneiderPowerPactTripCurves.json` holds the readings with the link,
revision and pages. There is one breaker for each rating with a MicroLogic 3.2 or 3.3 (LI), a
3.2S or 3.3S (LSI with fixed delays) and a MicroLogic 5 or 6. After a change to the readings, run:

```text
node scripts/importSchneiderPowerPactTripCurves.mjs
```

The ABB Tmax XT breakers (40 to 1,200 A, frames XT4 to XT7) are read from ABB's six UL
charts for the Ekip Dip and the I²t overload curve of the Ekip Touch and Hi-Touch.
`data/abbTmaxXtTripCurves.json` holds the readings with the link and number of each
chart. There is one breaker for each rating and trip unit. After a change to the
readings, run:

```text
node scripts/importAbbTmaxXtTripCurves.mjs
```

The thermal-magnetic breakers with an adjustable magnetic trip are the ABB Tmax XT4, XT5
and XT6 with a TMA trip unit (175 to 800 A) and the Schneider PowerPacT J-frame (150 to
250 A). `data/thermalMagneticTripCurves.json` holds the readings with the link and number
of each chart. After a change to the readings, run:

```text
node scripts/importThermalMagneticTripCurves.mjs
```

The Schneider PowerPacT M, P and R breakers (250 to 3,000 A) are read from Schneider's catalog
0612CT0101. `data/schneiderPowerPactMprTripCurves.json` holds the readings. There is one record for each
rating, trip unit and pair of interrupting classes, since the classes differ in the fixed trip of the
breaker. After a change to the readings, run:

```text
node scripts/importSchneiderPowerPactMprTripCurves.mjs
```

The ground-fault trips are read from the same two Schneider catalogs (MicroLogic 6, five charts) and from
ABB's ground-fault chart for the Tmax XT5 with Ekip Touch. `data/groundFaultTripCurves.json` holds the readings.
The importer adds a `groundTrip` to the breakers whose trip unit has that protection, so run it after the
importers of the phase curves:

```text
node scripts/importGroundFaultTripCurves.mjs
```

Such a record has a `tripModel`, from which `analysis/tripUnitCurve.mjs` works out
the band at any dial setting. The rules are the same for every maker:

- each edge of the band is the first to trip of the overload, short-time and
  instantaneous parts, with the tolerances that the chart prints, and the one
  that widens the band is used where the chart gives a tolerance both in time and in
  current;
- the overload line moves with its pickup, because the makers draw it against
  multiples of the setting. The other dials of the Siemens thermal-magnetic charts
  agree with that within 0.02%;
- a setting outside the dials is held to their range;
- above the end of the chart the last time is held to the highest 480 V
  interrupting rating of the frame, and no time is shorter than 0.01 s, the bottom of
  the chart; and
- arc flash uses the longest clearing time of the band. The ETU350 charts give
  tripping times without the clearing time, so those records are `tripTimeOnly`.

On the Eaton charts:

- the overload trip is never faster than the short-time delay, and the short-time
  tolerance depends on the delay, as the notes on the charts say;
- the short-time pickup is a multiple of the overload pickup;
- the fixed override trips the breaker above its highest instantaneous setting, and its
  longest time is that of the slowest voltage that is drawn;
- the frame 3 charts draw a longer time above the override for the PXR 20 than for the
  PXR 20D and 25 in the same frame. Each record follows its own chart; and
- Frame 5 at 1,600 A (IEC and GB only), the IEC ratings, the I⁴t overload delay, the PXR 10,
  the maintenance mode and the thermal-magnetic trip units are not in the library yet. A
  two-pole order number gets no curve, because the charts are for three and four poles.

On the Schneider charts:

- both edges are drawn for every step of the delay, so the band is read from the lines, not worked out
  from a tolerance. It is never narrower than the +/-10% and +/-15% of the pickups that the catalog prints;
- the overload band is the outermost of the charts of all the frames and delays. Its longest time is 3 to 5%
  above most of the charts, and up to 22% above them just over the pickup at the 0.5 s delay;
- the MicroLogic 3.2S and 3.3S have their own overload band, because their charts are slower; and
- the H-frame's thermal-magnetic trip units, the motor trip units (MicroLogic 1.3 M, 2.2 M and 2.3 M) and the
  add-on ground-fault module (GFM) are not in the library yet.

On the ABB charts:

- the tolerances are read from the lines, because ABB does not print them. The band at the
  settings that ABB draws is within 1.1% of its lines;
- the flat short-time delay trips between 0.8 x the setting - 0.02 s and 1.2 x the setting
  + 0.025 s, which fits every delay that is drawn;
- the longest overload time is never below that of the short-time delay, as drawn at the 3 s
  delay. The shortest one is not drawn there and keeps falling;
- the XT5 and XT6 Ekip Dip charts are drawn 2.15% to the right of their own grid, and the
  readings are moved back;
- the steps of the XT5 Ekip Dip chart above the override fit no rating. They are put at the
  printed 10,000 A and at twice that, which gives longer times than the drawn ones;
- an order number gets a curve only if `orderNumbers` in the readings lists it; and
- the OFF positions, the LS/I and LIG versions, the I²t short-time, I⁴t and IEC overload curves,
  the ground-fault trips of the other frames, the XT2 and the XT7 with Ekip Touch are not in
  the library yet.

On the Schneider PowerPacT M, P and R charts:

- each edge of the MicroLogic overload trip is the outermost of the charts at all the delays, so the
  longest time is up to 18% above the line of one delay between 2 and 5 × Ir;
- Schneider draws an I²t short-time delay only where it doesn't hide another one. Between the drawn parts,
  the lines are joined along the neighbouring delay, on the side that widens the band;
- the fixed trip is listed in kA peak. It is divided by 2.1 for the RMS current, as the catalog says
  for a test X/R of 4.9. At another X/R it starts at another RMS current;
- the fixed trip is listed up to 2,500 A. The 3,000 A breaker is taken to have the same;
- the 250 A P-frame has a different fixed trip in class J than in class L. The record for both covers both;
- the magnetic trip of the adjustable M-frame is 2 to 10 times the overload pickup, as page 48 says; and
- instantaneous OFF, the other overload curves of the MicroLogic P and H, other rating plugs than A,
  and the ET1.0M for motors are not in the library yet.

On the thermal-magnetic charts:

- the curve is for a cold start at 40 °C. The ambient temperature is not in the settings;
- ABB's overload lines are read at 100% of the rating. The lines that it draws at 70% agree with
  them within 1.5% in current. The exception is the XT4 chart for 225 and 250 A, which draws a different line
  for each rating without saying which. Both have the outermost lines, up to 7% apart in current;
- ABB's charts end at 1,000 s. Slower overload trips are not shown, and the shortest time is held
  at 1,000 s down to the overload setting;
- some ABB lines are drawn up to 4% beside their grid, and the readings are moved back;
- the magnetic trip is +/-20% on ABB's charts. On Schneider's it is -23% to +26%, which includes the rounded
  corner between the two trips; and
- the XT2, the XT4 below 175 A, breakers with a fixed magnetic trip and the DC curves are not in the library yet.

On the ground-fault charts:

- the trip has its own dials and its own curve, on the Ground Fault Plane. `src/protectiveDevices/groundTrips.mjs`
  makes a device of it with the id of its breaker and `::ground`. The phase trips don't change;
- Schneider's flat delays are the outermost of all its charts and of the printed table. The I²t delays fall with
  the square of the current down to the flat trip, and have no 0 s step;
- Schneider prints +/-10% for the pickup and draws a little more. The band has what is drawn;
- above 1,200 A Schneider gives the pickups in A, from 500 to 1,200 A;
- a Schneider record without an order number stands for the MicroLogic 5, which has no ground-fault trip, and the 6,
  which has it. An order number has one only if its trip unit is a MicroLogic 6;
- ABB switches the trip off above 2, 4, 6 or 8 × In, by the pickup, and the curve ends there. Those limits are from
  the manual 1SDH002039A1002, page 45;
- Siemens gives the I²t delay at 2 × Ig, and the trip is flat from there. A record without an order number stands
  for the ETU550 and 850, which have no ground-fault trip, and the ETU556, 560, 856 and 860, which have it. An order
  number has one only if its letters are JQ, JT, KQ or KT;
- Eaton gives the I²t delay at 1 × In, and the trip is flat from there. A pickup of 1 × In has no I²t part. On frame 6
  both are in multiples of 1,200 A at every rating. An order number has the trip only with style 3 or 5;
- Eaton prints tolerances for the PXR 20D and 25 and draws them for the PXR 20. Where its charts and notes differ, the
  wider one is used. The frame 3 chart draws 0.9 to 1 s and 0.07 to 0.1 s where its notes give -20% and -40%. The
  charts of frames 2 and 5 draw no longer time on the I²t line at 0.067 s where their notes give +20%. The frame 3 note says
  that the I²t line goes flat at 8 ×, and the chart draws it at 1 × In, which is used; and
- the ground-fault trips of the Siemens 3VA6 at 1,200 and 2,000 A and of the ABB XT4, XT6, XT7 and Ekip Dip are not in
  the library yet.

The interrupting rating of a chart's own breaker is that of its lowest class. Enter
the rating of the class you have. The records
stay screening-only until an engineer has reviewed them.

### Generic fuses with published curves

The Bussmann LPS-RK-SP 400 A uses Eaton's published curve (Technical Data 1002, page
3) and the Mersen TRS-R 200 A uses Mersen's (curve 27424, control no. 1261). Both
makers publish only a melting time for these fuses, so both edges of the band are
allowances. The clearing time is the melting time plus 10% and 0.004 s, which is what
IEEE 1584-2018 advises for an average melting curve; that advice was read from a
secondary source
([Engineers Edge](https://www.engineersedge.com/calculators/determination_of_the_arc_duration_15073.htm)).
Mersen does not say whether its curve is an average. The minimum melting time is the
published time less 10%, which is an assumption. The device details say this under
**Curve Note** (`curveNote` in the record).

The charts end at 0.01 s, at 6.1 kA (Bussmann) and 4.6 kA (Mersen). Above that the
clearing time is held at 0.015 s and no minimum is given. Each entry has one rating: a
different rating saved by an older project is ignored, because each rating has its own
curve. Rerun arc flash and coordination studies that use these fuses.

## Importing a manufacturer curve table

To bring in a family for which the manufacturer publishes a curve spreadsheet or table, use the importer
rather than typing points: `npm run import:protective-curves`. It keeps every published point, records
the source range, runs automated spot checks, and writes a screening candidate batch with no reviewer
that passes the research validator. It never sets a review state. See
[Importing manufacturer curve tables](protective-device-curve-import.md).

## Recording reviewed custom curves

The TCC **Custom Curve Builder** is also a controlled entry path for a local
library. Alongside the curve points, record the exact catalog or trip-unit
identifier, source document, revision/date, curve number or page, extraction
method, reviewer, and—where applicable—the AC voltage and interrupting rating.
Selecting **Promote as calculation-ready** is rejected until the same promotion
gate passes. This preserves incomplete entries as screening curves while still
letting a project team capture source context and complete its review later.

## Graphical engineering review workflow

Engineering reviewers do not need to edit JSON or use a command line to compare
curves in the application. In **TCC Analysis**, select **Select Devices**, filter
to **Screening Only**, select the device, and choose **Open Curve Review**.
The review workspace provides:

- a log-log overlay of the stored library curve and manufacturer source points;
- editable source and stored-point tables, including a paste helper for
  current/time pairs;
- live spot-check results calculated from the stored curve;
- direct access to the cited source document;
- fields for revision, curve/page reference, extraction method, reviewer, date,
  and review notes; and
- a live promotion gate that keeps **Mark calculation-ready** blocked until the
  production requirements pass.

Review progress is saved with the current project through the application's
project storage. The reviewer can save an incomplete review and return to it;
the production library remains unchanged until the reviewed record is
deliberately published through the governed library-promotion workflow.

`data/protectiveDevices.json` is intentionally conservative today: its physical
breaker, fuse, and manufacturer relay records are screening entries until their
source documents and exact configurations are pinned. The IEC 60255 equation
entries are standards references. The research inventory in
[`protective-device-library-research.md`](protective-device-library-research.md)
identifies source-backed candidates; it is not a substitute for promotion.

The S&C SMU-20 technical reconstruction in
[`protective-device-source-geometry-smu20-2026-08-12.json`](protective-device-source-geometry-smu20-2026-08-12.json)
is likewise non-canonical. It demonstrates lossless source-point capture and
boundary-aware evaluation only; it is not a governed promotion record or human
approval.

## Project manufacturer-catalog imports

The Library Manager can import `protective_device` product rows. TCC maps
these rows into the **Project Catalog Devices** selector group, retaining the
manufacturer, catalog number, curve points, voltage-specific ratings, and
curve-provenance fields. Use semicolon-separated `current:time` pairs for the
curve and `voltage:kA` pairs for interrupting ratings. Source-verified imports
must identify the curve document, revision, curve ID/page, and extraction
method. The library still downgrades any incomplete record to **Screening
only**, even when a user-supplied row declares a higher readiness status.
