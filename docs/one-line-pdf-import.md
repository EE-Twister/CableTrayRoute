# One-Line PDF import

The One-Line's **Import Diagram** button reads a **vector PDF** (page 1) as well as `.json` and `.dxf`. The conversion is `src/one-line/pdfImportModel.mjs`, which reuses the DXF conversion (see [one-line-dxf-import.md](one-line-dxf-import.md)); PDF.js is loaded only when a PDF is imported (`src/one-line/loadPdfJs.mjs`).

## What it reads

- **Text** that names a device (breaker, CB, transformer, XFMR, bus, motor, utility, fuse, panel, MCC and the other words the DXF import recognises) becomes a component at that spot. The label is the nearest other text, otherwise the text itself.
- **Stroked straight lines** whose two ends land beside two components become a connection, with the component higher on the page as the source. How close an end must be grows with the spacing of the components, because a small drawing is scaled up to the canvas and its wires stop a few source units short of a symbol.

## What it cannot do

- It does **not recognise a drawn symbol**, only the text beside it. A breaker drawn as a shape with no label is not found.
- It **cannot read a scan or a photo**: an image-only PDF has no text or lines, and the import says so and imports nothing. Recognising symbols in an image needs a vision model, which this does not include.
- Curves, rectangles and filled shapes are ignored, so a bus drawn as a thick rectangle is found only through its label.
- Ratings, voltages and cable data are not in a drawing, so none are assumed.

Every import lists its notes (the toast says how many, and they are logged to the console), and the drawing needs a look and a clean-up afterwards. The import replaces the open diagram, as the JSON and DXF imports do.
