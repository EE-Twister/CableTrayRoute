# Support Span

The Support Span page (`supportspan.html`) compares the cable load in a tray with a NEMA VE 1
load class. Tray Hardware BOM uses the same span. It lives in `analysis/supportSpan.mjs`.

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
| 0.41 lb/ft | 16 ft | OK |
| 50 lb/ft | 16 ft | OK |
| 100 lb/ft | 11.31 ft | OVERLOADED |

## Tray self-weight

The rated load is cable load only. VE 1 §5.2.8 counts the loading material placed on the tray and
§4.8 defines the load as the static weight of cables. The tray's own weight is therefore not added
to the load that is compared with the class. It does load the supports, so add it when you size
hangers and braces.

## Sources

- [B-Line series 24A/34A load table](https://susacdn.azureedge.net/specsheets/B-Line/24A_H24A_34A-Series.pdf)
- NEMA VE 1-2017, Metal Cable Tray Systems
