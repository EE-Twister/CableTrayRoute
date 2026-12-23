# Result panels: the answer strip, the input sketch and the charts

Every tool shows the same three things: what you enter, drawn as you type; the answer in words against its limit; and what to do next. The parts below are shared, so a page only supplies its content.

| Part | Module | What it is for |
| --- | --- | --- |
| Answer | `analysis/answerModel.mjs` | The verdict as data: headline, values and limits, worst item, coverage, meaning, next step |
| Study answers | `analysis/studyAnswers.mjs`, `analysis/answers/*.mjs` | Turns a saved study into its answer, for its own page, the Dashboard and the reports |
| Answer strip | `src/components/answerStrip.mjs` | Draws an answer |
| Input sketch | `src/components/inputSketch.mjs` | A drawing that follows the inputs |
| Shapes | `src/components/sketchParts.mjs` | Trays, cables, pipes, supports, ground, a worker, one-line symbols, dimensions and arrows |
| Charts | `src/components/chartKit.mjs` | Lines and steps with a movable marker, bars that add up, grouped bars with a capacity line |
| SVG as data | `src/components/svgKit.mjs`, `src/components/svgLayoutCheck.mjs` | Drawing in Node and the browser alike, and finding overlapping or cut-off words in a test |

Ranked bars with a limit on each bar stay in `src/components/resultViz.mjs`. A row with `missing: true` is drawn as an empty grey bar.

## Rules

- **The verdict follows from the values.** `buildAnswer()` takes the status of the worst value. Don't set `status` unless the study has a verdict of its own.
- **Missing isn't passing.** A pass with something left out reads "Partly checked", in the review color. A study without a result reads "Not checked".
- **An old result has no verdict.** `outdatedAnswer()` keeps its words and greys it.
- **Color is never the only sign.** Each status has a word and an icon, each line has its own dash, and each series of bars its own stripes.
- **Text keeps its size.** Sketches and charts are drawn at the width they are shown at. Draw functions get that `width` and lay themselves out for it.
- **Words:** plain English, short whole sentences, and the units of the page.

## Testing a drawing without a browser

`findLayoutProblems(node)` names words that overlap, leave the picture, are smaller than 11 px or have a line through them. Test each new sketch or chart at 280, 320, 500 and 900 px, with normal, missing and very large values:

```js
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
for (const width of [280, 320, 500, 900]) {
  assert.deepEqual(findLayoutProblems(chartNode(model, { width })), []);
}
```

`playwright-tests/resultPanels.spec.js` covers what only a browser can show: focus, dragging, widths and the dark theme.
