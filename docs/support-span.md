# Support Span and Cable Weights

The Support Span page (`supportspan.html`) compares the cable load in a tray with a NEMA VE 1
load class. Tray Hardware BOM uses the same span. The Wind Load, Seismic Bracing and Load
Combinations pages use the same cable weights. All of it lives in `analysis/supportSpan.mjs`.

## Maximum span

A NEMA class is a working load on **one** support span: the load that breaks the tray on that
span, divided by 1.5 (NEMA VE 1-2017 §5.2.8). It doesn't cover a longer span.

```text
max_span = L_rated × min(1, √(w_rated / w_actual))
```

- At or below the rated load, the result is the rated span. A light load never lengthens it. A
  longer span needs the manufacturer's own load table.
- Above the rated load the status is **OVERLOADED**. The shorter span shown keeps the same bending
  moment (wL²/8). Published tables follow this rule: B-Line series 24A lists 71 lb/ft at 16 ft and
  126 lb/ft at 12 ft, and 71 × (16/12)² = 126.

| Class 16A, cable load | Max span | Status |
|---|---|---|
| 0.61 lb/ft | 16 ft | OK |
| 50 lb/ft | 16 ft | OK |
| 100 lb/ft | 11.31 ft | OVERLOADED |

## Planned span

Enter the span you plan and the page says whether it is short enough: planned span against the
longest one allowed. Leave it blank to see only the longest span. The Load Combinations page offers
the planned span as its own span.

With a planned span, the result for every tray of the Raceway Schedule is also stated in the Submittal
Package, as long as it is up to date.

## Snow, ice and other loads

The B-Line guide adds ice, snow and other loads on the tray to the cable load before the load class
is chosen. **Snow, ice or other load** is counted with the cables, on every tray in schedule mode.
It is 0 until you enter it. When the site data has ground snow or ice, the page shows the load it
gives on a 24 in tray:

- Ice: width × thickness / 144 × 57 lb/ft³. Half an inch on 24 in is 4.75 lb/ft, the guide's example.
- Snow: 0.7 × pg × width, with Ce and Ct 1.0. Drift and sheltering by other trays are not in it.

Example: class 16A, 40 lb/ft of cable and 40 lb/ft of snow. 16 × √(50 / 80) = 12.65 ft.

## Tray self-weight

The rated load is cable load only. VE 1 §5.2.8 counts the loading material placed on the tray and
§4.8 defines the load as the static weight of cables. The tray's own weight is therefore not added
to the load that is compared with the class. It does load the supports, so add it when you size
hangers and braces.

The Seismic Bracing and Load Combinations pages add an estimate in schedule mode, from the Chalfant ladder
tray catalog CH-117O (24 in wide, 9 in rung spacing, trays that carry NEMA 20C): 3.34 lb/ft for
aluminum and 5.93 lb/ft for steel and other materials. Trays up to 24 in wide use that figure, which
errs heavy for narrow trays, and wider trays are scaled by width. Solid bottoms, covers and dividers
are not included.

## Cable weights

For each cable, in this order:

1. The weight on the cable record: `weight_lb_ft`, `weight`, `weight_lbs_ft`, `weightLbsPerFt` or
   `cable_weight_lb_ft`, in lb/ft.
2. A published weight for 600 V copper cable with that conductor count and size, from Southwire
   specification sheets 10000, 45002, 45240, 45252, 45258, 45051 and 85005.
3. An estimate from that table, marked as an estimate: between the nearest listed sizes or conductor
   counts, or scaled up from the largest listed one. An aluminum cable uses the copper weight, which
   is heavier. A blank conductor count is taken as 3.

If none of these fits, the weight is **missing**, never 0. This covers cables rated over 2000 V,
metric sizes and unknown sizes. A tray with a missing weight shows WEIGHT MISSING and gets no span,
unless the weights that are known already exceed the class. The other pages show their weights and
forces as "over" the known part and list the cables to complete.

A cable counts toward every tray named in **Raceway(s)** or `route_preference`, once for each
parallel cable, as on the Tray Fill page.

Published weights vary by maker, insulation, ground size and armor. Enter the data sheet weight for
final design.

## Sources

- [Southwire SPEC 45252](https://cabletechsupport.southwire.com/tile/1/spec/45252/?country=US), 3/C Type TC with ground
- [Southwire SPEC 45240](https://cabletechsupport.southwire.com/tile/1/spec/45240/?country=US), 2/C Type TC with ground
- [Southwire SPEC 45258](https://www.southwire.com/wire-cable/power-control/spec-45258-cu-600-1000v-xlpe-insulation-pvc-jacket-xhhw-2-ct-rated-sunlight-resistant-for-direct-burial-silicone-free/p/SPEC45258), 4/C Type TC with ground
- [Southwire SPEC 45051](https://cabletechsupport.southwire.com/tile/1/spec/45051/?country=US), 18 to 10 AWG multiconductor
- [Southwire SPEC 85005](https://cabletechsupport.southwire.com/tile/1/spec/85005/?country=US), 7/C 14 AWG
- [Southwire SPEC 45002](https://cabletechsupport.southwire.com/tile/1/spec/45002/?country=US) and [SPEC 10000](https://cabletechsupport.southwire.com/tile/3/spec/10000/?country=US), single conductor
- [Chalfant ladder tray catalog](https://chalfant-obo.com/content/assets/chalfant-manufacturing-ladder-tray-catalog.pdf)
- [B-Line series 24A/34A load table](https://susacdn.azureedge.net/specsheets/B-Line/24A_H24A_34A-Series.pdf)
- [B-Line cable tray design considerations](https://www.standardelectricsupply.com/userfiles/b-line-cable-tray-design-considerations.pdf), ice and snow loads
- NEMA VE 1-2017, Metal Cable Tray Systems
