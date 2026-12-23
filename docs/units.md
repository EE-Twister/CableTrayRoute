# Units on every page

**Settings > Units** chooses US units or metric. A page that follows it shows its labels, inputs,
limits, results, drawings and messages in the units you choose. The value you typed is what is kept,
so switching back and forth never rounds it, and results, saved studies and pass or fail don't change.

- The Units setting shows only on pages where it does something, and says what it changes there.
- 3 m is kept as 9.84251968504 ft. In US units its field shows 9.84252 and still holds every digit, so it
  comes back as 3 m. A number you change is kept as you typed it.
- Conductor and trade sizes are names. A #4 AWG conductor stays #4 AWG, with its area in mm² beside it.
- Spreadsheets and CSV files keep their US column headings and values, so they can be read back. When you
  import a file, a heading that names another unit is believed: 30.48 under "Length (m)" is 100 ft.
- Pages written for IEC methods stay in the units of that method.

## For developers

`src/units/unitLayer.mjs` does all the work. A page says what a number is; it never converts.
Calculations, saved data, share links and the study lifecycle read and write `field.value`, which is
always in the base unit (the unit in the HTML).

```html
<label for="span">Span (ft)</label>
<input type="number" id="span" data-base-unit="ft" min="1" max="30">
<th data-base-unit="lb/ft">Load (lb/ft)</th>
<p data-units-text="ft psf">Use 1 to 30 ft and up to 40 psf.</p>
```

```js
import { formatMeasure, inUnits, measureHtml, onUnitsChange } from '../units/unitLayer.mjs';

results.innerHTML = `<td>Span</td><td>${measureHtml(result.spanFt, 'ft', { digits: 2 })}</td>`; // follows the setting by itself
error.textContent = inUnits('Enter a span from 1 to 30 ft.', 'ft');
onUnitsChange(() => drawChart(result)); // only for a canvas, a chart or a text built with formatMeasure
```

| Attribute | Use |
| --- | --- |
| `data-base-unit="ft"` | An input, a table heading (the whole column follows) or a text with one unit. `in>cm` picks the metric unit when the usual one doesn't fit. |
| `data-base-list` | With `data-base-unit`, a text input that holds several numbers. |
| `data-units-text="ft psf"` | A sentence or a whole block: numbers followed by one of these units. |
| `data-unit-label="id"` | The unit is written in another element. |
| `data-units-skip` | Leave as written, such as a worked formula. |
| `data-units-only="metric"` | Show in one system only. |
| `data-size-name="conductor"` | A size that is a name. Import `src/units/sizeNames.mjs` on that page. |
| `data-units-used="route distances"` | The page converts something itself; names it in the note under Units. |

### It fails safe

A field is converted only when its unit is written in its label, its column heading or a `.field-unit`
beside it, because only then can the unit change with the number. A field with no declaration, no
written unit or an unknown unit stays exactly as it was, and the console says "Units: ...".

### Rules

1. Declare the unit the page's code already uses. Don't change the calculation.
2. Never read `field.getAttribute('value')` or multiply by 0.3048 in a page. Read `field.value`.
3. A temperature and a temperature difference are different units: `degF` and `degF-diff`.
4. Temperature ratings of conductors and insulation stay in °C in both systems.
5. Add the page to `tests/helpers/unitPageList.mjs`. `tests/unitsBothWays.test.mjs` then types the same
   case in US units and in metric, and fails unless the script reads the same inputs, reaches the same
   result, saves the same study and leaves no declared field without its unit.

Conversion factors are the exact definitions in NIST SP 811 and are in `src/units/unitTable.mjs`.
