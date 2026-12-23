# Conduit Bend Schedule

## Purpose

The Conduit Bend Schedule tool calculates the geometry of conduit bends
(90°, offset, kick, 3-bend saddle) and validates NEC 358.26 cumulative bend limits
between pull points. It also sizes pull boxes and junction boxes per NEC 314.28(A).

This tool is the standard construction deliverable required before conduit is
fabricated or field-bent. It eliminates manual lookup from bending charts and
provides a printable/exportable CSV schedule.

## How to use it

1. Enter the trade size and the bends of a run. The box for the height is named after the bend: stub height, offset height, kick height or height of the obstacle.
2. The drawing shows the bend you are editing: the straight conduit with its marks on top, the bent conduit with its height below.
3. Click **Calculate**. The answer comes first: how far apart the marks go, and how many of the 360° between pull points the run uses. After that the result follows what you type.

In a project, **Take a conduit of the project** fills the name, the trade size and the end coordinates of a run from the Raceway Schedule. The run keeps the bends you type, since the project holds none. If the conduit changes in the schedule afterwards, the saved result reads out of date.

The page starts empty. **Show an example** adds a run and a pull box to try. The example is worked out and not saved until you change it. The page works without a project, and then nothing is stored. Lengths follow **Settings > Units**. The CSV stays in inches.

## Calculation Basis

### Bend Geometry

All geometry follows standard electrician practice documented in:
- **Tom Henry's Conduit Bending Manual** — multiplier and shrink tables
- **Mike Holt's Illustrated Guide to the NEC**
- IBEW / NECA standard bending practice

#### 90° Stub-Up

The mark for the bender arrow goes at the **stub height minus the take-up**, measured from
the end of the conduit. A 12" stub in ½" EMT is marked at 12 − 5 = 7". A stub no taller than
the take-up cannot be bent directly; bend it longer and cut it back. Take-up varies by conduit
trade size ([bending guide](https://elliottelectric.com/StaticPages/ElectricalReferences/Guides/EMT_coduit_bending_guide.html)):

| Trade Size | Take-Up |
|---|---|
| ½" | 5" |
| ¾" | 6" |
| 1" | 8" |
| 1¼" | 11" |
| 1½" | 13" |
| 2" | 16" |

Those are for EMT. Rigid conduit and IMC need a larger shoe, so choose **Rigid or IMC** for the run ([Gardner Bender](https://images.toolsid.com/gardner-bender/items/pdf/b-0040-guide.pdf), [Klein](https://www.itm.com/pdfs/cache/www.itm.com/51609/manual/51609-manual.pdf) for the first two):

| Trade Size | Take-Up, rigid or IMC |
|---|---|
| ½" | 6" |
| ¾" | 8" |
| 1" | 12" |

There is no value for larger rigid conduit. Its stub-up then reads Incomplete, and the degrees still count. A conduit taken from the project brings its own type.

#### Two-Bend Offset

Two bends at the same angle, separated by the **mark spacing**:

| Angle | Multiplier (mark spacing = height × M) | Shrink per inch |
|---|---|---|
| 10° | 5.76 | 0.094" |
| 22.5° | 2.60 | 0.1875" (3/16") |
| 30° | 2.00 | 0.250" |
| 45° | 1.414 | 0.375" |

#### Kick

A single bend at the specified angle. No shrink; mark spacing = height × multiplier.

#### 3-Bend Saddle

Centre 45° bend with two outer 22.5° bends. Outer-to-centre spacing = **2.5 × height**.
Total span = **5 × height**. Shrink = 3/16" per inch of height, as in the [Klein](https://www.itm.com/pdfs/cache/www.itm.com/51609/manual/51609-manual.pdf) and [Bamford](https://www.mikeholt.com/documents/freestuff/Hand_bending_conduit_and_tubing_by_Bill_Bamford.pdf) charts.

### NEC 358.26 — Cumulative Bend Limit

NEC 358.26 (EMT) — and the equivalent sections for IMC (342.26), RMC (344.26),
and LFMC (350.26) — prohibit more than **360° of bends** between pull points. Each
run is checked against this limit, and the answer reads Fails if one is over it.

**Remediation:** Add a pull box or junction box between the bend-dense section and
the next pull point to reset the degree count.

### NEC 314.28 — Pull-Box Sizing

#### Straight Pulls — NEC 314.28(A)(1)

Minimum box length = **8 × trade size of the largest conduit** entering the box.

Example: Largest conduit = 2" → minimum length = 16".

#### Angle and U Pulls — NEC 314.28(A)(2)

For each wall with conduits:
minimum dimension = **6 × largest trade size + sum of other trade sizes on the same wall**

Example: Wall A has 2", 1½", 1½" conduits → 6 × 2 + 1.5 + 1.5 = 15".

Enter wall sizes as decimals, fractions or mixed numbers separated by commas (for example `2, 1-1/2, 3/4`). An unrecognised size or an empty entry is reported as an error rather than ignored, because a dropped conduit would undersize the box. The standard-box selection accepts a box turned on its side, so a required 24" × 30" is met by a 30" × 24" box.

NEC 314.28(A)(2) also asks for a distance of at least **6 × the larger trade size** between two entries that hold the same conductors, measured between the nearest edges of the openings. The page shows it for every angle and U pull.

In a U pull the conduits enter and leave through one wall, so this distance sets the box along that wall:
size along the wall = **6 × largest trade size + the width of a locknut or bushing for each conduit**, with all conduits in one row.

Example: two 2" conduits on one wall, with 3" for each locknut. Depth: 6 × 2 + 2 = 14". Along the wall: 12 + 3 + 3 = 18" ([Electrical Contractor, part V](https://www.ecmag.com/magazine/articles/article-detail/codes-standards-pull-and-junction-box-calculations-part-v)). Without the width of the locknuts the page counts only the conduits, shows "more than 16"" and marks the box Incomplete. An older angle pull with every conduit on one wall opens as a U pull.

## Input Fields

### Conduit Run

| Field | Description |
|---|---|
| Run label | Identifier for the conduit run |
| Trade size | Conduit trade size in inches (½" to 4") |
| Conduit | EMT, or rigid or IMC. It sets the take-up of 90° stub-ups. EMT when nothing is chosen |
| Bend type | 90°, Offset, Kick, or 3-Bend Saddle |
| Height | Stub height, offset height, kick height or height of the obstacle, by bend type |
| Angle | Bend angle in degrees - used for Offset and Kick types only |
| Start / End X, Y, Z | Optional physical run endpoints in feet for the 3D layout view |
| Heading | Initial run heading in degrees, measured in plan from the positive X direction |
| End tolerance | Allowed distance between the modeled path and entered endpoint before a warning is shown |
| Bend station | Distance in feet from the run start to the bend marker |
| Bend plane | Horizontal or vertical bend plane |
| Bend direction | Left/right for horizontal bends or rise/drop for vertical bends |

### Pull Box

| Field | Description |
|---|---|
| Label | Identifier for the pull point |
| Pull type | Straight, Angle, or U pull |
| Box X, Y, Z | Optional physical pull-box coordinates in feet for the 3D layout view |
| Wall A / Wall B label | Optional physical wall orientation labels used in the 3D callouts |
| Largest trade size | For straight pulls: the largest conduit entering |
| Wall A / Wall B | For angle pulls: comma-separated list of all conduit trade sizes on each wall. A U pull has one wall |
| Width of each locknut or bushing | For U pulls, optional: the room each conduit takes on the wall |

## Output

- **Answer** — the marks of a single bend, the run with the most degrees and the largest pull box
- **Bend schedule table** — per-bend: type, height, degrees, mark spacing, shrink, notes
- **Degrees of bends in each run** against the 360° of NEC 358.26
- **Pull-box sizing card** — minimum required dimensions and nearest standard box size
- **3D run layout** - code-native SVG isometric view showing run endpoints, bend stations, bend direction, pull-box positions, and endpoint mismatch warnings

## Export

Click **Export CSV** to download a bend schedule CSV suitable for submittals, coordination
packages, or field installation documents.

## 3D Layout Notes

The manual layout fields are optional and backward compatible. Existing studies without
layout data render with generated defaults so older calculations can still be reviewed,
but those generated defaults are not written back into the study until the user recalculates
and saves the page.

The isometric view uses the entered coordinates as physical feet. If the bend stations,
planes, and directions do not produce a path that lands within the entered endpoint
tolerance, the panel shows an endpoint mismatch warning instead of silently adjusting
the run.

## References

- **NEC 358.26** — Bends — number in one run (EMT)
- **NEC 342.26 / 344.26 / 350.26** — Equivalent limits for IMC / RMC / LFMC
- **NEC 314.28(A)** — Pull-box and junction-box sizing
- Tom Henry's Conduit Bending Manual
- Mike Holt's Illustrated Guide to the National Electrical Code
