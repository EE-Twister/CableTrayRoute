# The shared look and how to use it

What every page gets from the shared code, and what a page author has to do. The tokens and layers behind it are in [css-architecture.md](css-architecture.md).

## Colors

Take every color from a token in `src/styles/tokens.css`. Then the light, dark and high contrast themes work without rules of your own.

| For | Token |
|---|---|
| Text, quiet text, links | `--color-text`, `--color-text-muted`, `--link-color` |
| Page, raised card, border | `--color-surface`, `--color-surface-strong`, `--color-border` |
| Edge of a control | `--color-control-border` |
| Filled button | `--button-bg` with `--button-text` |
| Pass, warning, fail, not checked: a label or a box | `--success-bg` with `--success-text`, `--warning-bg` with `--warning-text`, `--error-bg` with `--error-text`, `--status-na-bg` with `--status-na-text` |
| Chart series, in this order | `--chart-1` to `--chart-6` |
| Chart marks that mean a state | `--chart-pass`, `--chart-warn`, `--chart-fail`, `--chart-na` |
| Chart text, axis, grid, background, limit line | `--chart-text`, `--chart-text-muted`, `--chart-axis`, `--chart-grid`, `--chart-surface`, `--chart-limit` |

- Always use a background token with the text token beside it in the table. Set both or neither.
- Text in a chart is always `--chart-text` or `--chart-text-muted`, never a series color. Put a colored mark beside it.
- Color never carries a meaning alone. Add a word, an icon or a dash pattern.
- `body.dark-mode` is on `body`. Write `body.dark-mode.my-page`, not `body.dark-mode .my-page`, when both classes are on `body`.

**SVG** reads tokens directly: `fill="var(--chart-1)"`.

**Canvas and Plotly** need plain values:

```js
import { chartColors, onThemeChange } from '../components/chartColors.mjs';

let shown = null;
onThemeChange(() => { if (shown) draw(shown); });
function draw(result) {
  shown = result;
  const { text, grid, series, fail } = chartColors();
  context.fillStyle = text;
}
```

**A drawing on white paper** (a tray section, a report, a sheet to print) gets the class `paper-sheet` on its container. Everything inside keeps the light palette, on screen in every theme and in an export.

`npm run lint:css` fails when a page, a stylesheet or a script gains a fixed color. Use a token. If the color belongs to a sheet with its own background or to an export, raise the number for that file in `scripts/themeColorAllowances.json` and give the reason. After you remove colors, run `node scripts/checkThemeColors.mjs --update`.

`tests/themeOnPages.test.mjs` puts the stylesheets on every page and on the HTML that the scripts write, and works out the contrast of each text with what is really behind it, and of the edge of each field, in the three themes. `scripts/cssCascade.mjs` does the work and can be asked about one element.

## The new look of a page

Every page has the new colors, type (Geist, in `assets/fonts/`), corners and flat headings, because they are tokens and shared rules. `<body class="sleek">` brings the rest (`src/styles/sleek.css`):

- **The left rail**, from 1100 px: the usual header stood on its side, with the eight project steps and how far each is (`src/components/projectRail.js`). Below 1100 px it is the header, and a phone gets a bar with the four main pages. A page that needs its width adds `rail-folded`.
- **Quieter parts**: cards without an edge, "How to use this page" as a link, and the step band only for a guided sample.
- **A page with one result** is a `.sleek-columns`: the drawing or the table in `.sleek-columns__work`, and beside it a `.sleek-panel` with the number, what it means and what it rests on. `[data-study-notice-slot]` in the panel takes the notice of a result that is out of date or not confirmed.
- `.sleek-rows` for a `<dl>` with the name left and the value right, and `.chip` with `--pass`, `--fail`, `--old` or `--na` for one word about a result. An old or unconfirmed number stays grey with a dashed chip, never green.

- **The One-Line** gives its width to the drawing (`src/one-line/workspacePanels.mjs`): two rows of controls, a palette that is a slim strip of its sections until one is pressed, and an inspector that is closed once devices are drawn. While it is closed, "4 of 7 checks done" and the alerts stand over the drawing. A person's own choice of open or closed is kept. A drawing opens at a zoom whose tags can be read, even when the last part of its height then has to scroll.

To bring a page over: add the class, look at it in light, dark and high contrast at 1440, 1009 and 390 px, and put what only that page needs in a file of its own next to `sleek-arc.css`. Keep the ids: the scripts and the tests find things by them.

The marks in the rail come from `dist/projectSteps.js` (`src/projectSteps.js`). It holds the design rules once for all pages, and only calculates. Never import it, or `analysis/projectWorkflowCore.mjs`, in what every page loads.

## Buttons

- One main action on a page: `class="btn primary-btn"`. It is filled and as wide as its words.
- Every other button in `<main>`: `class="btn"`. It is quiet by itself.
- Put the main action and the ones beside it in `<div class="main-actions">`, under the inputs. Not more than one filled button in it.
- A button that cannot be used now: the `disabled` attribute, or `aria-disabled="true"` when it should still say why. It gets a dashed edge and quiet text. Do not style that yourself.
- A chosen option, tab or toggle: `aria-pressed="true"` or `aria-selected="true"`. The selected look follows from that.

## Tables

Nothing to do. `src/components/tableBox.js` puts every table in `<main>`, also one that is drawn later, in a box that scrolls sideways when the table is wider than its place. The first column stays, a shadow and a line of text say that there is more, and the box takes the keyboard focus. Leave a table out with `data-no-table-box`.

## Results for a screen reader

Do not put `aria-live` on a results box, a table or a section: all of it is read out each time it is drawn again. Put `data-say-result` on the box instead. `src/components/resultAnnouncer.js` then says one line after a run or a change: the verdict and the headline of the answer, or else the first status in the box. It says nothing while the page opens, and nothing for a result that is hidden or outdated. A short line of its own, such as "3 rows added", may keep `role="status"`.

## Charts at the width of their place

```js
import { drawToFit } from '../components/drawToFit.mjs';

// <div><svg id="chart" width="800" height="320" role="img" aria-label="..."></svg></div>
drawToFit(svg, ({ width, height }) => {
  // Draw the whole chart for this width, in pixels.
}, { min: 320, max: 900 });
```

Call it for each new result. `drawToFit` clears the chart, sets its size, and draws again when the place changes size. A place narrower than `min` scrolls sideways. `min` can be a function, such as `() => rows.length * 18`. Without `max`, the `width` attribute in the page is the widest.

## Messages beside a field

```js
import { clearFieldMessages, showFieldMessage, showInputError } from '../components/fieldMessage.js';

form.addEventListener('submit', event => {
  event.preventDefault();
  clearFieldMessages(form);
  if (!(lengthInput.valueAsNumber > 0)) {
    showFieldMessage(lengthInput, 'Enter a length above 0 ft.', { focus: true });
    return;
  }
  try {
    result = runStudy(readForm());
  } catch (error) {
    showInputError(error, { title: 'Study not run', form });
  }
});
```

- `showInputError` finds the field that a calculation names in code, such as `systemKva`, and uses the words on its label. It returns `true` when it found one. Otherwise it opens a window with the message in plain words.
- When the names differ too much, say which field it is: `{ field: 'avg-load-kw' }` for this message, or `{ fields: { averageLoadKw: 'avg-load-kw' } }` for all.
- Several messages at once: `showFieldMessages([[input, 'Text.'], [other, 'Text.']])`. The focus goes to the first.
- `explainInputError(error).text` gives the plain words only.
- The message goes away when the user changes the field.

## Help

- **Three lines for each page** are in `src/components/pageHelpContent.mjs`: what to enter, what comes out and what it means. Change them when a page's inputs or results change, then run `node scripts/generatePageShell.mjs`. It writes them under the page's heading, between the `page-help` marks, and into the Help page. Never edit the lines in the HTML.
- A new page needs an entry there, an entry in `navRoutes.js`, and these two lines under its header:

  ```html
  <!-- page-help -->
  <!-- /page-help -->
  ```

- Write for a practising electrical engineer. Say where a value is found, which limit the result is held against and what to do when it fails. Say what the page does not check.
- `open: false` starts the lines closed. Use it on a page that is mostly a table or a drawing.
- **Site Help** needs no code. It shows the three lines, the text of a `#help-modal` if the page has one, and links to the guides.
- **A "?" beside a label** is `<button type="button" class="helpBtn" aria-label="Help with wind speed">?</button>` inside the `<label>`. It shows the hint that the input names in `aria-describedby`, or its own `data-help`, and a link to `data-doc`. A "?" with nothing to show is taken away.
- **Guides in Markdown** open with `docs/guide.html?doc=name`, without `.md`.
