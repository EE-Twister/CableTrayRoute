# CableTrayRoute
Designed to find the optimal cable route for your cable.

## Quick Start

For a step-by-step overview of the workflow, see the [Project Workflow](docs/project-workflow.md) guide. Each tool can run on its own, but following the eight-step project path provides a smoother integrated experience.

The [Design Synthesis workspace](docs/design-synthesis.md) starts from equipment ratings and locations, a known supply, permitted corridors, and design criteria. It generates a preliminary radial distribution proposal with panels, cables, manufacturer protective-device candidates, routes, tray capacity checks, and reports. The included industrial case has 30 loads. Its current scope and verification requirements are recorded in the [equipment-to-design acceptance contract](docs/design-synthesis-acceptance.md); it does not perform final protection coordination or approve a construction design.

The [shared tray routing example](docs/design-synthesis-capacity-routing.md) shows 25 loads using a permitted bypass when the short tray fills, while retaining electrical sizing and voltage-drop limits.

The optional [explicit fault-network screen](docs/design-synthesis-fault-network.md) models initial three-phase RMS current from referenced utility and motor equivalents on the final generated routes. Its synthetic sample, separate source contributions, reports and saved summaries retain the limits of the model; complete motor protection remains blocked.

The [proposed-device current screen](docs/design-synthesis-device-fault-screen.md) places source-end device assumptions on that network and distinguishes line-terminal available current from current through each device, including faults on either side. Standalone ratings and conditional assembly ratings remain separate; complete protection adequacy remains unevaluated.

The [contract audit](docs/design-synthesis-contract-audit.md) maps that workflow to its acceptance evidence and remaining gaps, including stricter input checks, panel identity history during regeneration, and readable design criteria in reports.

[Automatic operating-study revision](docs/design-synthesis-study-revision.md) connects generation to balanced load-flow checks and bounded conductor/protection revisions. It records independent numerical checks, failure handling, and the current verification status; broader industrial design remains incomplete.

[Mixed-voltage synthesis](docs/design-synthesis-mixed-voltage-review.md) now extends the verified workflow to 25–50 direct 480 V and balanced 208 V loads, with sourced 30/75/150 kVA transformer profiles, separate primary/secondary protection checks, operating-study revisions, and durable project regeneration. The [transformer foundation](docs/design-synthesis-transformers.md) records its shared-model prerequisites. This remains preliminary screening; arbitrary voltage arrangements, complete motor protection and acceleration, and construction-ready design are not established.

For the calculation and feature review, see [Calculation Feature Review (2026-09-16)](docs/calculation-feature-review-2026-09-16.md), with subsequent fixes and verification in [Calculation Correction Verification (2026-09-17)](docs/calculation-correction-verification-2026-09-17.md).

[Motor integration](docs/design-synthesis-motors.md) adds explicit motor current bases, conductor requirements, and initial DOL starting-voltage screening with bounded design revisions. Motor proposals retain unresolved protection requirements and remain blocked from Apply; this is progress toward complete industrial design, not completed motor engineering.

[Motor branch-breaker research](docs/design-synthesis-motor-branch-breakers.md) connects an explicit inverse-time method to exact Siemens breaker/contactor/overload candidates and conservative branch conductor sizing. It retains separate motor and feeder current bases; complete fault duty, coordination, installation and motor protection remain unresolved.

[Motor starter research candidates](docs/design-synthesis-motor-starters.md) add one sourced Siemens contactor/overload/controller combination with explicit horsepower, frequency, grounding, control-power and enclosure checks. The workspace includes a synthetic sample and retains failed conditions, source evidence and rejected candidates in its review and reports. This does not complete motor protection or enable motor Apply.

The routing integration follow-up is recorded in [Routing and Core Workflow Verification (2026-09-17)](docs/routing-workflow-verification-2026-09-17.md), including cable-data preservation and downloaded route-data checks.

Browser acceptance, accessibility, export-content checks, and visual-baseline verification are recorded in [Browser Acceptance Verification (2026-09-17)](docs/browser-acceptance-verification-2026-09-17.md).

The next calculation-evidence tranche and its transformer/grounding corrections are recorded in [Independent Calculation Evidence (2026-09-17)](docs/calculation-evidence-verification-2026-09-17.md).

The Sample Gallery includes workflow and specialist projects with populated equipment, loads, one-lines, raceways, routed cable results, and study seeds. Opening a guided checklist first activates its sample project, and specialist pages such as Ductbank Route initialize directly from the shared schedules instead of requiring duplicate page-specific entry. The Underground Ductbank sample uses the same equipment tags, feeder terminations, demand currents, and parent ductbank records across Equipment List, Load List, One-Line, Cable List, Raceway Schedule, and thermal analysis. Automated adequacy checks tie every sample to the pages in its guided checklist so a listed demonstration cannot ship with an empty supporting view.

The Project Workflow Core sample also drives a reproducible 20-sheet engineering demonstration package with expanded equipment and load lists, cable and raceway schedules, multiple ductbank and tray cross-sections, a multi-branch one-line, short-circuit and arc-flash results, arc-flash labels, and a TCC chart. Run `npm run sample:engineering-report` to create the single PDF described in [Engineering Sample Report Package](docs/engineering-sample-report.md).

## Secure Authentication & API Hardening

The app supports two authentication modes:

- **Express server mode** for local/self-hosted deployments.
- **Supabase mode** for low-cost static hosting on Cloudflare Pages.

The profile control remains visible at the far right of the shared navigation, immediately after Settings. Signed-out users can use it to reach Login, while authenticated users receive account and logout actions.

For the Cloudflare Pages + Supabase path, see [docs/supabase-cloudflare.md](docs/supabase-cloudflare.md).

The bundled Express server persists credentials and sessions securely:

- Passwords supplied during `/signup` are salted and hashed with Node's `crypto.scrypt` algorithm before being written to `server_data/users.json`.
- `/login` verifies hashes, rotates any existing sessions for the account, and stores each session with its CSRF secret and expiry timestamps in `server_data/sessions.json`, keyed by the SHA-256 digest of the bearer token rather than the token itself, so a copy of the file cannot be used to sign in. Files written by older versions are converted on startup.
- The server also serves the repository folder as static files, and the default data folder (`<repo>/server_data`) sits inside it. Requests that reach the data folder are refused under any spelling, including symlinks, other letter case on case-insensitive filesystems (macOS, Windows), trailing dots or spaces and Windows short names, and the server logs a warning at startup. Set `SERVER_DATA_DIR` to a folder outside the repository for any shared deployment.
- Browser clients use the HttpOnly `ctr_auth` cookie plus the matching `X-CSRF-Token` header for state-changing calls. The legacy `Authorization: Bearer <token>` header remains available for API clients during the deprecation window. `/login`, `/session/refresh` and `/account/change-password` return the bearer `token` in their JSON only when the request does not come from a browser (it has no `Origin` or `Sec-Fetch-Site` header), so script injected into a page cannot read it. A session ends after `AUTH_TOKEN_TTL_MS` unless it is refreshed, and never lasts longer than `AUTH_SESSION_MAX_LIFETIME_MS`.
- `/projects` endpoints are guarded by a lightweight rate limiter and will return HTTP `429` if the per-IP ceiling defined by `PROJECT_RATE_LIMIT_MAX` within `PROJECT_RATE_LIMIT_WINDOW_MS` is exceeded.
- `POST /projects/:project` supports full saves (`{ data }`) and incremental merge-patch updates (`{ patch, baseVersion }`). Matching payloads are de-duplicated server-side to avoid unnecessary version writes.
- Persistence routes emit `Server-Timing` metrics (`project.read`, `project.parse`, `project.merge`, `project.write`, and `project.total`) for backend observability.
- When `NODE_ENV=production`, the server assumes it is behind a TLS terminator and redirects HTTP requests to HTTPS. For self-hosted deployments, terminate TLS at a reverse proxy or run the app behind an HTTPS-capable load balancer. The proxy's `X-Forwarded-Proto` header is believed only when `TRUST_PROXY` covers that proxy (one hop by default in production). A server behind a TLS proxy without `NODE_ENV=production` needs `TRUST_PROXY=1` too, or its cookies lack `Secure` and the share links it makes start with `http://`.
- Rate limits are keyed on the client address Express derives through its `trust proxy` setting. With HTTPS enforced and `TRUST_PROXY` unset, the server trusts exactly **one** proxy hop, so the address that proxy appends to `X-Forwarded-For` is used and anything a client adds in front of it is ignored. Set `TRUST_PROXY` to match your deployment: a hop count (`2` for a CDN in front of a load balancer), or a comma-separated list of proxy addresses or subnets (`loopback`, `10.0.0.0/8`). Do not set `true` unless every request reaches the app through proxies you control, since that lets any client choose its own rate-limit key. Without HTTPS enforcement no proxy is trusted unless `TRUST_PROXY` is set.
- `/login` also limits failed attempts per account and address: after `LOGIN_FAILURE_MAX` failures within `LOGIN_FAILURE_WINDOW_MS`, sign-ins to that account from that address return HTTP `429` until the window ends, while the owner can still sign in from elsewhere. Ten times that many failures from all addresses together stop new addresses too, but not one that signed in to the account in the last 30 days (remembered until the server restarts). Unknown usernames are counted the same way, so the response does not reveal whether an account exists. IPv6 addresses are counted per /64 network. `POST /account/change-password` stops after `LOGIN_FAILURE_MAX` wrong current passwords.
- Usernames are unique ignoring case, and names that match server folders (`libraries`, `team-library-releases`), JavaScript object members (`__proto__`, `constructor`, …) or Windows devices (`con`, `nul`, `com1`, …) are rejected at signup and skipped during SSO provisioning.
- Project names follow the browser's rule: up to 200 characters, without `:` or control characters. Names of letters, digits, `-` and `_` (up to 100) are used as the folder name, as before; any other name gets a folder such as `Plant-5~3f0c…`, which ends in part of the name's SHA-256 digest.
- Accounts with the `read-only` or `reviewer` role can open projects and their library but not save them or create share links; the reply says which role is needed.
- Each project save and cloud-library save writes a new `<version>.json` file. After a successful write the server keeps the newest `MAX_SAVED_VERSIONS` files for that project or library and deletes older ones; only the latest readable version is read back. If the newest file cannot be parsed (for example after a crash or a full disk), the server logs a warning and uses the version before it.
- Projects and libraries are stored as compact JSON. A save is refused with a clear message when the project or library would be larger than `MAX_PROJECT_BYTES` (`413`), is nested deeper than `MAX_PROJECT_DEPTH` (`400`), or would take the account's saved versions, projects and cloud library together, past `MAX_ACCOUNT_BYTES` (`507`). Saves through an edit link count against the project owner. Reading is never limited, an item already above the size limit can still be saved if it does not grow, and a full account can keep saving once its history is at `MAX_SAVED_VERSIONS`, because each save then replaces an old version. A save request may be as large as `MAX_PROJECT_BYTES` (plus 64 KB; 100 MB when that is `0`), any other request body 1 MB (`413`).
- Every file in `server_data` is written to a temporary file, flushed and renamed into place, so a crash never leaves one half written; rewrites of the same file are queued so they never overlap. New files are readable by the server's user only (`0600`, folders `0700`). At startup, store files and folders that older versions left readable by every account on the machine are restricted the same way; one with no access for others (such as `0640` for a backup group) is left as it is, so run backups as the server's user or through a group. At startup an unreadable `sessions.json`, `snapshots.json` or `library-shares.json` is moved aside as `<name>.corrupt-<time>` and the server starts without those sessions or links, logging a warning. An unreadable `users.json` stops the server with an error instead, because starting with no accounts would lock every user out and let their names be signed up again: restore it from a backup.
- A snapshot or library share link's last-opened time is written to disk at most once a minute per link; the account pages always show the current time. Links are removed from the files a week after they expire or are revoked.
- Local `/signup` is open unless SSO (OIDC) is configured. With `OIDC_ISSUER` and `OIDC_CLIENT_ID` set it returns `403` by default, so the identity provider decides who gets an account; set `ALLOW_LOCAL_SIGNUP=true` to keep it open. Accounts created by local sign-up while SSO is configured get the same `reviewer` role as SSO's just-in-time accounts (an admin raises it); without SSO they get `engineer`, as before.
- `POST /forgot-password` records a reset request, but the server has no email or other delivery channel and does not log the token, so no token reaches the user. The reply says so, and the server logs a warning. An administrator has to help a user who has forgotten their password.
- Studies requested through `/api/v1` run in worker threads, so a long one does not hold up other requests. At most `STUDY_MAX_CONCURRENT` run at once, each for at most `STUDY_TIMEOUT_MS`; the rest wait in a queue.
- The AI Copilot (`POST /api/copilot`, needs `ANTHROPIC_API_KEY`) is limited per address (10 a minute), per account (`COPILOT_USER_LIMIT_PER_HOUR`) and across all accounts (`COPILOT_DAILY_LIMIT` per 24 hours), and returns `429` past any of them. Without `ANTHROPIC_API_KEY` it returns `503`.
- Personal cloud libraries are stored in `server_data/cloud-libraries.d/<username>`. On startup, libraries in the old `server_data/libraries/<username>` layout are moved there when the folder belongs to an existing account and holds only library versions. If an account named `libraries` exists, nothing is moved and a warning is logged: review that folder by hand, because such an account could write into it.

Environment variables let you tune behaviour without code changes:

| Variable | Purpose | Default |
| --- | --- | --- |
| `SERVER_DATA_DIR` | Location for `users.json`/`sessions.json` | `<repo>/server_data` |
| `AUTH_TOKEN_TTL_MS` | Lifetime of issued bearer tokens and of project share links | `3600000` (1 hour) |
| `AUTH_SESSION_MAX_LIFETIME_MS` | Longest a sign-in can last, refreshes included. A longer `AUTH_TOKEN_TTL_MS` is cut to this, so raise both | `28800000` (8 hours) |
| `PROJECT_RATE_LIMIT_WINDOW_MS` | Rate limit window size | `900000` (15 minutes) |
| `PROJECT_RATE_LIMIT_MAX` | Maximum requests per window | `100` |
| `TRUST_PROXY` | Express `trust proxy` value: hop count, `true`/`false`, or comma-separated addresses/subnets | `1` when HTTPS is enforced, otherwise `false` |
| `STUDY_TIMEOUT_MS` | Longest one `/api/v1` study may run | `120000` (2 minutes) |
| `STUDY_MAX_CONCURRENT` | Studies running at the same time | `2` |
| `LOGIN_FAILURE_MAX` | Failed sign-ins per account and address before `/login` returns `429` | `10` |
| `LOGIN_FAILURE_WINDOW_MS` | Window for counting failed sign-ins | `900000` (15 minutes) |
| `MAX_SAVED_VERSIONS` | Saved versions kept per project and per cloud library; `0` keeps all | `50` |
| `MAX_PROJECT_BYTES` | Largest stored size of one project or cloud library, also the largest save request and live-collaboration message; `0` for no limit | `10485760` (10 MB) |
| `MAX_PROJECT_DEPTH` | Deepest nesting of objects and arrays in a save; `0` for no limit | `100` |
| `MAX_ACCOUNT_BYTES` | Storage for all saved versions of one account's projects and cloud library; `0` for no limit | `1073741824` (1 GB) |
| `ALLOW_LOCAL_SIGNUP` | `true`/`false`: allow local `/signup` | `true` without SSO, `false` when `OIDC_ISSUER` and `OIDC_CLIENT_ID` are set |
| `COPILOT_USER_LIMIT_PER_HOUR` | AI Copilot requests per account per hour | `20` |
| `COPILOT_DAILY_LIMIT` | AI Copilot requests across all accounts per 24-hour window; `0` for no cap | `500` |

Existing installs that contain plaintext passwords will be migrated automatically: the first successful login rehashes the credential using the secure format.

For static hosting, set Cloudflare Pages to run `npm run build:cloudflare` and provide `SUPABASE_URL` plus `SUPABASE_ANON_KEY`. When `supabase-config.json` contains those values, the login page switches to Supabase email/password auth and project saves sync to the Supabase `projects` table.

Cloudflare Pages serves the security headers in the root `_headers` file (CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS). They mirror the Express server's headers, with Supabase (`https://*.supabase.co`) added to `connect-src`; `tests/staticHeaders.test.mjs` keeps the two in step. GitHub Pages ignores `_headers` and cannot set response headers, so that copy of the site runs without them.

GitHub Pages deployments use `.github/workflows/deploy-pages.yml`. It starts when the CI workflow has passed on `main` and publishes the commit CI tested, so the site changes about 20 minutes after a merge and not at all when CI fails. If `main` has moved on by then, the newer commit deploys after its own CI run. **Run workflow** in the Actions tab publishes `main` at once, without waiting for CI. The workflow runs the production build and publishes the generated `dist/` bundles with the tracked static files; serving the repository root directly is unsupported because `dist/` is intentionally excluded from source control.


## Static Asset Caching & Compression

The deployment server applies cache and compression defaults optimized for fingerprinted static assets:

- Fingerprinted assets matching `<name>.<hash>.<ext>` are served with `Cache-Control: public, max-age=31536000, immutable`.
- HTML entry points are served with `Cache-Control: public, max-age=60, must-revalidate`.
- Other static files use `Cache-Control: public, max-age=600, must-revalidate`.
- Text-like responses larger than 1 KB (HTML/CSS/JS/JSON/XML/SVG) are gzip-compressed by default.

The build copy pipeline (`scripts/copyAssets.cjs`) now emits fingerprinted copies and an `asset-manifest.json` map in `dist/` so deployments can adopt immutable URLs while keeping HTML short-lived.

For rollout safety, keep older fingerprinted files available until all clients have refreshed to the new HTML references.

Feature PRs should not commit generated build output. CI builds and uploads `dist/` as an artifact, while `dist/`, generated asset manifests, and generated module wrappers are committed only in release/static-hosting updates. See [Dist Review Policy](docs/dist-review-policy.md).

## Landing Page and Workflow

The landing page (`index.html`) links to every tool in the suite and outlines
the recommended end-to-end workflow:

1. **Equipment List** - define major equipment tags, ratings, and locations.
2. **Load List** - capture load records and source relationships.
3. **One-Line** - model electrical relationships and explicitly reconcile schedules when ready.
4. **Cable Schedule** - complete schedule-ready cable rows with tag, from/to, conductor size, and length.
5. **Raceway Schedule** - set up trays, conduits, and ductbanks.
6. **Fill / Routing** - run tray/conduit fill, ductbank checks, and route assignments.
7. **Studies** - run demand, load flow, short-circuit, arc flash, TCC, harmonics, motor start, and related studies.
8. **Deliverables** - generate project reports, pull cards, spool sheets, procurement, estimate, and submittal outputs.

Each tool can be used independently. Following the shared workflow lets project
data move between modules through explicit reconcile actions instead of hidden
cross-module overwrites. See [`docs/project-workflow.md`](docs/project-workflow.md). For persistence and reload behavior, see [`docs/project-recovery.md`](docs/project-recovery.md); for structured calculation outputs and screening limits, see [`docs/calculation-result-contract.md`](docs/calculation-result-contract.md).

## New Feature: Cross-Sheet Off-Page Connectors

The one-line diagram editor now supports **off-page connectors** (cross-sheet reference symbols), closing the gap with ETAP, EasyPower, and SKM PTW.

- Drag **Sheet Link Out** or **Sheet Link In** from the **Links** palette category onto the canvas.
- Set `link_id` (e.g. `FEEDER-MCC1`) to the same value on both connectors, and set `linked_sheet` on each to the partner sheet's name.
- A blue arrow badge (`→ Sheet 2` / `← Sheet 1`) renders below each connector icon.
- **Double-click** any connector to navigate instantly to the partner sheet; the paired connector is highlighted with an orange pulse for 3 seconds.
- The **Validate** button reports connectors with missing `link_id`, missing `linked_sheet`, or no matching partner on any sheet.

See [`docs/off-page-connectors.md`](docs/off-page-connectors.md) for full details.

## New Feature: Cloud-Synchronized Component Library

The **Library Manager** (`library.html`) now persists your one-line diagram component library to the server, keeping it synchronized across all your devices and sessions — closing the gap with Bentley Raceway's Components Center.

**Key capabilities:**

- **Auto-sync on save** — clicking **Save** while logged in automatically pushes the library to your cloud account via `PUT /api/v1/library`.
- **Load from Cloud** — on page load the editor fetches your cloud library automatically; use **Load from Cloud** to refresh manually at any time.
- **Save to Cloud** — explicit one-click upload for when you want to push without saving locally.
- **Share Library** — generates a 30-day read-only share link. Team members can load it with **Load Shared Library** or by opening the URL directly, with no account required.
- **Fallback** — if you are not logged in or the server is offline, the editor falls back to `localStorage` and the static `componentLibrary.json` so no data is lost.

REST API: `GET/PUT /api/v1/library`, share management via `POST/DELETE /api/v1/library/shares`, and public access via `GET /api/v1/library/shared/:token`. See [docs/api-reference.md](docs/api-reference.md) for full documentation.

## New Feature: Rebalance Tray Fill

After running the standard routing process, click **Rebalance Tray Fill** to
automatically reroute cables in trays that exceed the allowed fill percentage.
It starts from the fill the routing run left in each tray (schedule fill plus
routed cables), checks every compartment against its own limit, and tries
alternative paths for the cables on overfilled trays using the same routing
engine as **Run Routing**. Locked cables and cables with a manual path or
raceway assignment keep their routes. A cable that finds no other path stays
where it was. A progress bar displays the rerouting progress, and a message
names any tray that is still overfilled, or that has no movable cables.

## New Feature: Cable Tag Input

You can now specify a **Cable Tag** when routing cables. Use the text field in the
"Cable Specifications" section to assign a tag for a single cable. In batch mode
the tag can be edited for each cable in the table.

## New Feature: Allowed Cable Group

Cable trays and cables now include an **Allowed Cable Group** property. During routing, a cable will only use trays whose allowed group matches the cable's group. This helps ensure voltage-rated cables are routed appropriately.

## New Feature: Custom Equipment Columns

The Equipment List now lets you define extra columns. Click **Add Column** to specify a key, label, and data type. Custom columns are saved to browser storage and are included when importing or exporting the table.

## Manual Raceway vs Automatic Routing

Supplying specific **Raceway IDs** on a cable requests those tray segments in order. IDs that do not match the loaded raceway schedule are ignored; when no usable requested segment remains, the router falls back to standard pathfinding. Leaving the field empty always triggers automatic routing. This is a routing-selection rule, not a guarantee that the resulting path satisfies every project design constraint.

## New Feature: Conduit Exclusion Diagnostics

When routing, any raceway that cannot be used—because it is over capacity or belongs to a different cable group—is recorded with a reason. When no raceway is within the start/end proximity threshold, the nearest one is recorded once with its distance. The Route Breakdown now lists these exclusions so you can see why particular conduits were skipped.

## New Feature: Conduit Import Count

After raceway data is loaded, the app logs and displays how many ductbank conduits were successfully added. If a conduit schedule is supplied but no conduits load, a warning suggests possible geometry problems or mismatched identifiers.

## New Feature: Manual Batch Cable Entry

When batch mode is selected, you can now use the **Add Cable to List** button to
add a cable using the current values from the Cable Specifications and Route
Points fields. After filling in the details, click **Add Cable to List** and the
cable will appear in the table for batch routing. Each row in the table allows
you to edit not only the cable tag, but also the cable OD and the start/end
coordinates for that cable.

## New Feature: In-App Help Modal

Click **Site Help** in the settings menu to open a help dialog without leaving
the page. The modal highlights key functions like cable tagging and allowed
cable groups, explains how to import or export CSV files, and references the
commonly used 40% tray-fill screening guideline; the percentage is a configurable screening limit and is not universal NEC compliance for every installation.

## Updates

 - Default *Tray Proximity Threshold* is now **72 in**. Increase this value to let the router connect endpoints to trays or ductbank conduits that are slightly farther away.
- Each cable row in batch mode includes **Duplicate** and **Delete** controls.
- Tray utilization tables show **Available Space** to two decimal places.
- CSV export flattens the breakdown so each segment is a separate row.
- CSV export no longer includes the **Status** column.
- Route data download now generates an **XLSX** file with an additional
  worksheet mapping trays to the cables routed through them.
- The **Tray Cable Map** worksheet now also lists the tray's **Allowed Cable Group**.
- The XLSX export includes a **Shared Field Routes** worksheet showing
  potential field runs shared between cables.
- Start and end tags are displayed in the 3D view (duplicates shown once).
- Cable specification fields are now located in the **Cable Routing Options** panel.
- Manual tray entry now has a single **Import Trays CSV** button. Clicking it opens a file dialog and loads trays immediately after you choose a file.
- Cable Routing Options now has **Import Cables CSV** and **Export Cables CSV** buttons for managing the cable list.
- New **Shared Field Route Cost Multiplier** input lets successive cables reuse existing field runs at a reduced cost.
- The **Cables to Route** table now includes a **Cable Type** drop-down (Power, Control, Signal) and a **Weight (lbs/ft)** column.
- A new **Conductors** column lets you specify the number of conductors for each cable.
- A new **Conductor Size** column lets you choose an AWG or kcmil size for each cable.

## Tray Fill Visualization

The repository now includes `cabletrayfill.html`, a standalone page that draws
a cross-sectional view of a cable tray. After calculating routes, click
**Download Route Data (XLSX)** and then **Open Tray Fill Tool** to launch the
viewer. Import the exported `route_data.xlsx` file to display the tray fill
diagram with the cables placed according to their properties.

## Import and Export Guide

### Tray CSV Format
A tray CSV used for import must include the following headers:

```
tray_id,start_x,start_y,start_z,end_x,end_y,end_z,inside_width,tray_depth,tray_type,cover_condition,current_fill,allowed_cable_group,shape
```

All coordinates are in **feet**. Inside width and tray depth are in **inches**. `cover_condition` may be `No Cover`, `Ventilated Cover`, or `Solid Cover` and is used by the Wind Load page. `current_fill` is the occupied area in square inches. A sample file is available at `examples/trays_template.csv`.

### Cable CSV Format
Cables can be imported with these column headers:

```
tag,from_tag,to_tag,cable_type,conductors,conductor_size,cable_od,weight,allowed_cable_group,start_x,start_y,start_z,end_x,end_y,end_z
```

Start and end coordinates use **feet**. Cable OD is in **inches**. See `examples/cables_template.csv` for a template.

Exported routing results are written to `route_data.xlsx`. Load this file in `cabletrayfill.html` to view tray utilization.

## Raceway Schedule

`racewayschedule.html` centralizes raceway data in three editable tables.

- **Ductbank Schedule** – list each ductbank by `Tag`, `From`, and `To`. Expand a row to add its conduits (`Conduit ID`, `Type`, `Trade Size`, `From`, `To`).
 - **Tray Schedule** – record tray segments with start and end coordinates plus `Inside Width`, `Tray Depth`, `Tray Type`, and `Cover`.
- **Conduit Schedule** – catalog stand-alone conduits with start/end coordinates, `Type`, `Trade Size`, and `Capacity`.

Use the buttons above each table to **Save** to browser storage, **Load** saved data, and **Import/Export XLSX** files. Templates are available in the `examples` folder (`ductbank_schedule_ductbanks.csv`, `ductbank_schedule_conduits.csv`, `tray_schedule.csv`, and `conduit_schedule.csv`). Save these CSV files as `.xlsx` with matching sheet names before importing.

Use **Batch Edit** from each schedule table's **More** menu to apply a shared field value to visible filtered rows or all rows.

## Ductbank Analysis

`ductbankroute.html` analyzes underground ductbanks. You can add conduits and cables through guided entry dialogs, import them from CSV files, download CSV templates, or load a complete example from the compact action toolbar. The page applies practical default thermal assumptions, summarizes conduit count, cable count, assignments, warnings, and thermal alerts, and provides quick filters for assigned, unassigned, missing-data, fill-warning, and thermal-alert rows. Actionable warnings jump to the field that needs correction, filtered tables show row counts and empty states, and the **Auto Assign** helper can distribute unassigned cables across available conduits. The workflow strip keeps users moving from **Validate** to **Calculate Fill**, **Thermal**, and **Export**. Example formats are available at `examples/ductbank_template.csv` and `examples/cables_ductbank.csv`. The **Thermal** tool overlays a heat map showing estimated earth temperatures, and selecting an individual cable in the drawing opens quick properties with a table-row shortcut. Use the **Export** menu for the XLSX workbook, conduit and cable CSVs, image export, thermal data, canvas data, and the calculation report. Ductbank data is saved between sessions; select **Delete Saved Data** from the settings menu to clear it.

## Detailed Cable Thermal Screen

`iec60287.html` includes a separate direct-burial thermal screen with explicit cable layers, supplied electrical losses, and isolated, flat-spaced, trefoil-spaced, or touching-trefoil geometry. Two public Cableizer reference profiles can be run without private cable data; incomplete Eland manufacturer records are retained as source-only references. Saved studies and CSV exports preserve inputs, source provenance, temperatures, losses, model revision, and freshness. This remains **Screening only**, with fixed electrical-loss inputs and bounded installation scope. See the [thermal model guide](docs/cable-thermal-model.md) and [verification record](docs/cable-thermal-verification-2026-09-18.md).

## Ductbank Geometry Integration

Underground ductbanks can be displayed alongside tray routes in the 3D viewer. Export geometry from `ductbankroute.html` using a JSON file placed in `data/` (e.g. `data/ductbank_geometry.json`) with the structure:

```json
{
  "ductbanks": [
    {
      "id": "DB1",
      "outline": [[x, y, z], ...],
      "conduits": [
        { "id": "C1", "path": [[x1, y1, z1], [x2, y2, z2]], "diameter": 4 }
      ]
    }
  ]
}
```

`app.mjs` loads this data when rendering the 3D route and adds Plotly traces for the ductbank outline and each conduit. In `optimalRoute.html` a **Show Ductbanks** checkbox below the 3D plot toggles their visibility.

## Clearing Saved Sessions
The application stores your trays, cables and theme preference in browser storage. Open the settings menu (⚙) and click **Delete Saved Data** to clear this information.

## Missing Pages

A custom [`404.html`](404.html) page displays a short message and navigation when a route isn't found. GitHub Pages will automatically serve this file for unknown paths so visitors can return to the [home page](index.html).
