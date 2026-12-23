# Site Data

Wind, snow, seismic, soil, climate and frequency values are the same for the whole site, so a project
keeps them once. The record is `settings.siteData`; `analysis/siteData.mjs` reads and writes it and
`analysis/siteDataFields.mjs` holds the labels, units and limits.

## What it holds

| Group | Values |
|---|---|
| Wind | Basic wind speed and the map it is from, exposure category, topographic factor Kzt |
| Snow and ice | Ground snow load and the map it is from, radial ice thickness |
| Seismic | SDS, SD1, site class, risk category, component importance factor Ip |
| Climate | Elevation, lowest and highest design ambient, ground flash density |
| Soil | Soil temperature, thermal resistivity, electrical resistivity |
| System | Frequency |

Every value may be blank. A blank value is never replaced with a typical one: the page then shows its
own starting value, with the tag **Default**.

## The strip on a page

Wind Load, Seismic Bracing, Load Combinations and Support Span show a **Site data** strip. It lists the
values the page uses and where each comes from:

- **From site data**: entered once for this project.
- **From the saved result**: this page's saved result used another value.
- **Typed here**: typed on this page only.
- **Default**: the starting value of the page. Nobody entered it.
- **Missing**: blank.

**Edit site data** changes the values for every page of the project. A value typed in the page itself
stays there until you press **Save to site data**. With no project open, the values are used on that
page only and nothing is stored.

## Older maps

ASCE 7-10 and later give strength level wind speeds. A speed from ASCE 7-05 or earlier is multiplied by
√1.6 = 1.26: 90 mph becomes 113.8 mph. ASCE 7-22 gives strength level ground snow. A load from ASCE 7-16
or earlier is multiplied by 1.6: 30 psf becomes 48 psf. Choose the map in the strip and enter the number
that is on it.

## Which page uses what

- **Highest ambient**: Auto-Size, International Cable Sizing, IEC 60287 in air or tray, Bus Duct Sizing,
  BESS Hazard and Generator Sizing.
- **Lowest ambient**: Heat Trace Sizing and Battery Sizing.
- **Elevation**: Generator Sizing and Insulation Coordination.
- **Soil temperature and thermal resistivity**: IEC 60287, Cable Thermal Environment and Direct Burial.
- **Soil electrical resistivity**: Ground Grid and Cathodic Protection.
- **Frequency**: Short Circuit, IEC 60909, Arc Flash, IEC 60287, Frequency Scan, Transient Stability,
  EMF, Cable Thermal Environment and Direct Burial. A frequency chosen on the study comes first, then the
  site data, then the One-Line, then the page's own default.

## Projects from before the site data

Opening an older project fills the record from the values it really holds: altitude, lowest and highest
ambient from the project details. Each says where it is from. These are not copied:

- A lowest and highest ambient of exactly 40 °C each. The Project Report used to store both by itself. The
  highest is kept with a note to check it, and the lowest is left blank.
- A single ambient temperature. It is taken as the highest only.
- An altitude of 0, which meant "not entered".

Values that disagree, such as two duct banks with different soil or two sources with different
frequencies, are listed in the editor. None is chosen for you.

## Report

The Project Report has a **Site Data** section, sections for the four structural pages, and a
**Structural Supports** preset that selects them all.
