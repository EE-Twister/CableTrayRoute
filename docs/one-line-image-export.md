# One-Line Image Export

The One-Line **Export** menu (Files group) writes the current sheet as a picture as well as a PDF, DXF or DWG.

| Menu item | File | Use |
| --- | --- | --- |
| Export SVG image | `<sheet-name>.svg` | Scalable vector for drawing packages, reports and web pages |
| Export PNG image | `<sheet-name>.png` | Bitmap at twice the diagram's size for slides and documents |

## What the image contains

- The whole drawn sheet, framed with a margin, regardless of how far the view is zoomed or panned.
- Symbols, labels, datablocks, cable tags and overlays exactly as shown, with fonts, colours and line styles copied in so the file looks the same outside the application.
- A white page background.
- A red review notice across the top when the project has unresolved generated motor protection, the same notice the PDF carries. After an engineer signs off the motors, the line names the engineer and date in black instead.

Editing aids are left out: selection handles, bus resize handles, port markers and the find highlight.

## Limits

- Only the active sheet is exported; switch sheets and export again for each.
- The PNG scale drops automatically for very large diagrams so the bitmap stays inside the browser's canvas limits (16,384 px per side, 100 million pixels). Use the SVG for those.
- Each symbol is embedded in the SVG, so a diagram with many components produces a file of about 6 KB per component.

The framing and sizing rules are in `src/one-line/imageExportModel.mjs`; the exporter is `exporters/image.js`.
