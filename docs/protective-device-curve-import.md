# Importing manufacturer curve tables

The device library lists thousands of fuses and breakers, but only the few with a manufacturer curve can
be used for coordination or arc-flash clearing time. Adding a curve means getting the manufacturer's
published points into a governed record with their source, then an independent review. The importer
does the first part for any family you can supply a curve table for, so that part is the same every
time and a transcription mistake cannot hide.

```text
npm run import:protective-curves -- --manifest <manifest.json> --out <candidates.json>
```

Add `--check` (or leave out `--out`) to validate without writing a file.

## What it produces, and what it never does

- A batch of **research candidates** (`purpose: "protective_device_research_candidates"`), every record
  `researchStatus: "candidate"` and `libraryStatus: "screening"` with an empty reviewer. A manifest that
  tries to set `researchStatus`, `libraryStatus`, `review`, `lastVerified` or `missingForProduction` is
  rejected: only a qualified human review changes those.
- Every source point exactly as published, in source order, with duplicate-current points kept. No curve
  reduction. Units are converted to amperes and seconds, and the conversion is stated in the curve's
  `scalingBasis`.
- The source of every profile: the table file and the sheet range (`Sheet!P10:Q95`) or CSV rows
  (`file.csv rows 2-88 (rating=25E)`), plus the evidence you give for it.
- Automated spot checks: the first, middle and last point of each profile, run through the application's
  own bounded curve evaluator on the boundary the profile is used for (lower for minimum melt, upper for
  total clearing). Any mismatch is an error. These are extraction checks, not engineering review.
- A computed `missingForProduction` list. It always includes "independent engineering review", and it
  lists what the manifest did not supply (interrupting ratings, standards and editions, and so on).
  Nothing is filled in to make a record look complete.
- A check of the result against `data/protectiveDevices.schema.json` and the research-mode validator, the
  same gates as `npm run validate:protective-devices -- --research`.

It does **not** make a record calculation-ready, edit `data/protectiveDevices.json`, or choose which
curve belongs to a catalog number. The manifest says that, and the reviewer checks it.

## The manifest

Start from [`protective-device-curve-import-manifest-template.json`](protective-device-curve-import-manifest-template.json).

| Section | What it holds |
| --- | --- |
| `sourceDocuments` | The manufacturer publications the points and ratings come from, with URL, document number, revision or date, access date and page. Becomes each record's `sourceDocuments`. |
| `tables` | The curve files: `file` (relative to the manifest), `currentUnit` (`A`, `kA`, `mA`), `timeUnit` (`s`, `ms`, `min`, `h`), and for a CSV the `columns` holding current and time. |
| `common` | Record fields shared by every device in the batch (type, vendor, series, voltage, standards, `fieldSources`, `fieldStatus`). |
| `devices[]` | One record each: `id`, `name`, `catalogNumber`, ratings, `settings`, optional `tolerance`, and its `profiles`. |
| `profiles[]` | One curve each: `table`, where its points are (a worksheet `range` of `sheet`, `currentColumn`, `timeColumn`, `firstRow`, `lastRow`, or a CSV `where` filter), `operationalBoundary` (`lower` or `upper`), `role`, and `evidence`. |

A profile's `evidence` needs `document`, `date`, `curveNumber`, `page`, `representation`,
`extractionMethod` and a `sourceId` that is one of the manifest's source documents. Missing evidence is an
error, not a blank.

A field may be marked `verified` or `derived` in `fieldStatus` only if `fieldSources` gives it a source
document from the manifest; otherwise the import fails. The curve fields (`/curveProfiles`,
`/curveEvidence`, `/curveValidation`) are marked verified from the profiles' own evidence, and `/curve`
is `not_applicable` because the curve lives in the profiles.

Where a manufacturer states a tolerance that is not a symmetric time multiplier, put it in the device's
`tolerance.profileSemantics`, as `docs/protective-device-library-governance.md` describes. The importer
checks that each entry names a profile the device has, and does not invent a percentage.

## After the import

1. `npm run validate:protective-devices -- --research <candidates.json>`
2. A qualified reviewer checks the batch in the TCC **Open Curve Review** workspace (see the governance
   document): the catalog mapping, the curve and its boundary roles, a sample of raw points against the
   manufacturer's file, the tolerance, and the interrupting-rating applicability.
3. `npm run promote:protective-devices -- --input <candidates.json> --apply` adds the records to the
   library as screening inventory. Calculation-ready status is a separate, reviewed step.

## Worked example: S&C's published Excel curves

S&C Electric publishes its time-current curves as Excel workbooks on
<https://www.sandc.com/en/support/time-current-characteristic-curves/>. `scripts/buildScTccCandidates.mjs`
uses this importer to turn them into candidates:

```text
node scripts/buildScTccCandidates.mjs --source-dir <folder of tcc-number-*.xlsx> --accessed YYYY-MM-DD --out <candidates.json> --report <report.json>
```

The workbooks are S&C's, so they are not in the repository. The script reads each workbook's own title rows
(family, speed, curve kind, date, tolerance statement) and rating columns, pairs each total-clearing table with
the minimum-melting table of the same TCC number, and writes one candidate per rating. It skips, and lists with
the reason, any workbook it cannot read with confidence (control-module and recloser curves, multi-sheet files,
labels that are neither a plain rating nor a rating with a voltage range, or curves with a zero or negative value). A rating with a voltage range ("1 (4.8 kV)", "2 (14.4-25 kV)") becomes one record per range, matched to the melting column of the same ampere rating ("1" or "1A"), with the range in the series. The 2026-12-04 run produced 648 records from 74 workbooks (596 from the first pass and 44 standard-speed SM-4/SM-5 records, TCC 153-4-2 and 153-4-4, once the reader learned their layout: ratings on the row below the Current/Time heading, or over the Time column, and 8 ratings-with-voltage-range records for SMU-40 TCC 115-2-3-4 and SM-4/SM-5 TCC 115-4-4);
[`protective-device-sc-tcc-import-2026-12-04.json`](protective-device-sc-tcc-import-2026-12-04.json) lists the
workbooks with their SHA-256 hashes (so a reviewer can confirm they are checking the same files) and everything
skipped. The three SMU-20 ratings built independently in the earlier SMU-20 batch match this import point for
point.

What the records say, and do not say:

- Each is one curve family by rating (for example "S&C Type SMU-20 (14.4 kV) 25E Standard Speed (TCC 153-2-2)"),
  not a catalog number: the workbooks do not map curves to catalog numbers. The ordering tables in S&C's
  specification bulletins do, and the next section uses them to link the existing catalog-number records.
- The tolerance statements are S&C's own sentences, kept verbatim in each profile's `notes`. A percentage is set
  only where the sentence gives one for that rating; a rating it does not cover, or a compound label such as
  `2-250E`, stays null.
- Ratings, standards and lifecycle are not in the workbooks and are left unset.

## Linking catalog numbers to the curve records

The workbooks name a TCC number and a rating but no catalog number; S&C's specification bulletins 252-31 and
242-31 give each catalog number's rating, speed and TCC number in their ordering tables, in a grid whose columns
are lost when the PDF is read as plain text. Two scripts bridge them:

1. `node scripts/extractScOrderingTables.mjs --pdf <bulletin.pdf> --pages 10-16 --out <tables.json> --url <url> --title <title> --accessed <date>`
   reads word positions with pdf.js and pairs each catalog number with the rating in its row, the TCC number
   in its column header and the nominal voltage in its banner. The output (with the PDF's SHA-256) is kept in
   `docs/protective-device-sc-ordering-tables-*.json` so it can be checked against the bulletin page by page.
2. `node scripts/linkScCatalogCurves.mjs --tables <252-31.json> --tables <242-31.json>` adds a `curveLink` to
   each S&C catalog-number record that has no curve of its own: the id of the curve record with the same TCC
   number (the workbook's number may add a voltage suffix, 153-2-2 for TCC 153-2), the same rating and a
   series that covers the table's voltage, with the bulletin and page as the source. Where two product groups
   share a TCC number the record's own series (SMU-20 or SMU-40) picks the workbook. `--check` fails when the
   links are out of date.

A catalog number is left unlinked, and listed, when the bulletin rows for it disagree, when no curve record
covers its rating and voltage, or when more than one does. The TCC picker follows a link when the record is
selected: the catalog record keeps its own identity, ratings and review status and borrows the linked record's
curve, so a linked catalog number is as much "screening only" as the curve it borrows. Nothing is marked
reviewed.

A series names its voltages as a list or an inclusive range, and a link needs the curve published for the same
product: an SMU-20 curve is not borrowed for an SMU-40 number, or an SMU curve for an SM-5 refill, even when it is
the only match. Re-running the script removes a link that no longer resolves, with its source document.

In the December 2026 run 245 of 274 SMU-20, SMU-40, SM-4 and SM-5 catalog numbers were linked. Of the rest, 3 have
no imported curve (the 400E SM-5 refills), 17 SM-5 refill numbers cite TCC 153-2, which S&C publishes only for the
SMU-20 and SMU-40 units, four SM-5 numbers read differently on two table rows, and one SMU-20 record already has
curves of its own.

## Limits

- It reads curve points from a table. Reading a curve off a PDF plot is a different, error-prone
  extraction that is not automated here; use the manufacturer's spreadsheet where one is published.
- It takes the points the manufacturer published, for the manufacturer's stated test basis. It does not
  check that a curve suits your application.
- Check the manufacturer's terms before copying a curve table into a project: the importer does not
  decide what you are allowed to redistribute.
