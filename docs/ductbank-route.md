# Ductbank Plan/Profile

The Ductbank page supports a planning-level station model in addition to
its cross-section editor. The route model is stored with the selected ductbank
in the project when **Save to Project** is selected and is also retained in the
scenario's ductbank working session.

## Clear space around the conduits

**Top Clear**, **Bottom Clear**, **Left Clear** and **Right Clear** set the space between the edge of the bank and the
nearest conduit on that side. They set where the conduits are placed, the size of the drawn bank, and the concrete and
excavation quantities.

## Route stations

Each station records:

- station, easting, and northing in feet;
- finished-grade elevation in feet; and
- cover from finished grade to the top of the ductbank envelope in inches.

At least two stations are required. Plan length is calculated from the easting
and northing coordinates. If both coordinates are unchanged, the station
interval is used as the plan length. Developed length follows the top of the
ductbank and includes elevation change caused by grade and variable cover.

The page warns when coordinate length and station interval differ by more than
2%, when the calculated ductbank grade exceeds 10%, or when a structure is
beyond the final station.

## Structures and crossings

The first-phase model supports station references for manholes, handholes, pull
boxes, building entries, and crossings. These records provide locations and
counts; they do not size the structure or design its penetrations, drainage,
grounding, traffic rating, or accessories.

## Thermal analysis

**Thermal** solves the bank once for the entered loads and once more for each occupied conduit to find the ampacities. A
progress bar runs through all of it, and the button is off until the run ends. If the run fails, a message says so
and no new ratings are shown. A cable with a conductor size that can't be read is named and left without a rating. See
[Conductor Sizes](conductor-sizes.md).

## Bill of materials behavior

When the profile is valid, the material takeoff uses its developed length and
average cover instead of the single route-length and cover inputs. The BOM adds:

- counts for route structures and crossings;
- a per-conduit allowance for horizontal direction changes; and
- a per-conduit allowance for vertical grade changes.

These allowances are planning quantities only. Bend radius, sweep geometry,
pulling limits, utility clearances, casing, permits, restoration, dewatering,
and detailed structure assemblies require survey data and project-specific
engineering.

The **Export Route CSV** action writes stations and structures in one traceable
file. It does not represent a CAD, GIS, or construction-staking deliverable.

## Conduit and cable CSV files

**Import CSV** on the conduit and cable tables reads the files that **Conduits CSV**, **Cables CSV** and the template
buttons write, as well as a hand-made file with the same column names. The `# version` lines at the top of an export
are skipped, and values with commas or quotation marks are quoted.

An import replaces the rows of that table, and only after the whole file has been checked. When a column is missing, the
file has no rows, or a conduit type or trade size is not one the page offers, a message names the problem and the table
stays as it was. A conduit file needs `conduit_id`, `conduit_type` and `trade_size`; the page sets `x` and `y` itself. A
cable file needs every column of the template except `voltage_rating` and `shielding_jacket`. A cable value that is not
in its list, or is not a number where one is needed, is left blank and named after the import.
