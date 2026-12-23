# Egress Lighting

**Gap #95 — Photometric / Egress Lighting**

## Overview

The Egress Lighting study calculates average maintained illuminance using the lumen method and checks NFPA 101 §7.9.2.1 egress compliance requirements for emergency lighting systems.

The answer comes first: average light and darkest point against their limits, and where the darkest point is. A map of the floor and a line along the path show where a luminaire has to move. Both limits are marked.

With an IES file of the luminaire the light at each point is worked out with the cosine-cube method. Without one the page estimates it, see below.

The drawing beside the inputs shows the room from above and from the side. Luminaires stand where they are entered, and evenly spaced otherwise. The page follows Settings > Units (feet and footcandles, or metres and lux). The CSV file stays in feet and footcandles.

## Standards

| Standard | Application |
|----------|-------------|
| NFPA 101-2021 §7.9.2.1 | Egress illuminance: avg ≥ 1.0 fc, min ≥ 0.1 fc |
| IES HB-10-11 §9 | Lumen method calculation procedure |
| ANSI/IES LM-63, 1986 to 2019 | IES photometric data file format, photometric type C |
| NEC 700/701 | Emergency / Legally Required Standby Systems |

## Lumen Method

Average maintained illuminance is calculated as:

```
E_avg = (N × F × CU × LLF) / A
```

| Symbol | Parameter | Notes |
|--------|-----------|-------|
| N | Number of luminaires | — |
| F | Initial lumens per luminaire | From IES file or manufacturer data. The light that leaves the luminaire, not the rating of its lamps |
| CU | Coefficient of Utilization | From CU table (function of RCR and reflectances) |
| LLF | Light Loss Factor | 0.80 typical for LED; accounts for depreciation and dirt |
| A | Room area (ft²) | L × W |

**Room Cavity Ratio:**
```
RCR = 5 × H_c × (L + W) / (L × W)
```
where H_c = fixture mounting height − workplane height.

## Point-by-Point Grid

With an IES LM-63 file the tool calculates the light at a grid of points using:

```
E = I(θ, φ) × cos(θ) / D²   [fc]
```

where:
- I(θ, φ) = candela value in the direction of the point, interpolated between the measured angles both ways, times the ballast factor of the file
- φ = angle around the luminaire from its 0° plane
- θ = angle from nadir (straight down)
- H = fixture mounting height **above the workplane** (mounting height AFF − workplane height); D = slant distance from fixture to point = √(H² + d²)
- cos(θ) = H / D

### Which way the luminaires are turned

Many egress luminaires throw more light to some sides than to others. The last horizontal angle of the file tells its symmetry: one plane is the same all round, 0 to 90° is one quadrant, 0 to 180° one half, 90 to 270° the half around the 90° plane, and 0 to 360° has no symmetry. See [Autodesk's description of the format](https://help.autodesk.com/cloudhelp/2023/ENU/AutoCAD-Core/files/GUID-45CAAF1C-7C9D-49A7-B18D-00CA5E2ED380.htm).

"Direction of the 0° plane" is counted counterclockwise from the length of the room, seen from above: 0 is along the length, 90 is across. All luminaires are turned the same way. A blank field counts as 0. A luminaire that isn't the same all round then stays **Incomplete** when its light is enough, because it may hang another way.

Programs differ in whether the angles of a file run clockwise or counterclockwise. The page takes counterclockwise, seen from above, and warns when that makes a difference.

Projects saved before every direction was read hold one side of the luminaire. They open with their old numbers, but a pass is shown as **Incomplete** until the IES file is loaded again.

## NFPA 101 Egress Requirements

Per NFPA 101-2021 §7.9.2.1, emergency egress lighting must provide:
- **Average** illuminance ≥ **1.0 fc** (10.8 lux) along the path of egress
- **Minimum** illuminance ≥ **0.1 fc** (1.1 lux) at any point on the path

- **Uniformity**: the maximum-to-minimum illuminance ratio must not exceed **40:1** (checked when a point-by-point grid is available).

The minimum and uniformity checks require a point-by-point grid (IES file + fixture positions). Without one the egress result is **Incomplete**, never Pass, because a room average hides the dark end of a corridor. Egress illuminance is measured at the floor, so set the workplane height to 0 ft for an egress check; the study warns when it is raised. The point-by-point grid applies the light loss factor to the candela values and counts direct light only. Its points are 2 ft apart or closer in rooms up to 100 ft long (50 points per side at most). A summary of the same limits from the IBC and NFPA 101 is in [Consulting-Specifying Engineer](https://www.csemag.com/articles/emergency-lighting-whats-required-and-how-its-designed/).

## Estimate without an IES file

Without the file the page uses an evenly diffuse luminaire (Lambert's cosine law): I(θ) = Φ / π × cos θ, with Φ the lumens per luminaire. It counts direct light only and applies the light loss factor. The result is marked as an estimate everywhere. It can say that a path is likely too dark, but it never makes a pass: the egress result stays **Incomplete** until an IES file is loaded.

## Lumens and factors in the IES file

The luminaire output is always found by integrating the candela data over the angles in the file (zonal method). Each horizontal plane counts for the part of the circle that it stands for. The rated lumens of the lamps are shown beside it. They are higher, because part of that light stays in the fixture. A newer file replaces the lumens of an earlier one. If another number was typed there, the page shows both and offers to use the one in the file.

The candelas are multiplied by the multiplier and by the ballast factor of the file. The next number on that line is a factor only in files of 1986 and 1991. Radiance reads files the same way, see [ies2rad.c](https://raw.githubusercontent.com/NREL/Radiance/master/src/cv/ies2rad.c). Files of photometric type A and B, and files with tilt data, are refused.

## Positions

Without entered positions the luminaires are spaced evenly from the shape of the room and their number. "Start from the even spacing" fills in those positions so that you can move them. A luminaire outside the room is pointed out while you type.

## CU Table

The built-in CU table represents a generic efficient direct-component LED troffer/panel (BF = 1.0). Three reflectance presets are available:

| Preset | Ceiling | Wall |
|--------|---------|------|
| High | 80% | 70% |
| Medium | 70% | 50% |
| Low | 50% | 30% |

For final design documents, use the CU table from the manufacturer's IES photometric file.

## Module

`analysis/lighting.mjs` — pure calculation, no DOM dependencies.

```js
import {
  parseIES,
  roomCavityRatio,
  coefficientOfUtilization,
  averageIlluminance,
  pointIlluminanceGrid,
  egressComplianceCheck,
  runLightingStudy,
} from './analysis/lighting.mjs';
```

## Tests

`tests/lighting.test.mjs` covers all calculation functions, IES parser, default layout generation, egress checks, and integration paths.

```sh
node tests/lighting.test.mjs
```
