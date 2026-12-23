# CableTrayRoute REST API Reference

The CableTrayRoute server exposes a public REST API under `/api/v1` for scripting and automation.

## Authentication

Authenticated `/api/v1` endpoints accept the preferred HttpOnly `ctr_auth` cookie or the legacy Bearer token obtained from `/login`. When the cookie authenticates a request (the cookie wins if both are sent), every state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) must send the matching `X-CSRF-Token` header, or it gets `403`. Requests authenticated by the Bearer header alone may omit it on the project and study endpoints, since a cross-site page cannot set that header; the library, team-library and admin endpoints require `X-CSRF-Token` with either form. `GET /api/v1/library/shared/:token` is intentionally public.

```bash
# 1. Log in to get a token
curl -s -X POST http://localhost:3000/login \
  -H "Content-Type: application/json" \
  -d '{"username":"alice","password":"MySecret123!"}' \
  | jq '{token, csrfToken}'   # a browser page gets no token here, only the cookie
# → {"token":"e3f4a1b2c9d0...","csrfToken":"..."}

# 2. Use the token in subsequent requests
export TOKEN="e3f4a1b2c9d0..."
export CSRF="returned-csrf-token..."
```

Tokens expire after the configured TTL (default: 1 hour). Refresh via `POST /session/refresh`, up to 8 hours after sign-in (`AUTH_SESSION_MAX_LIFETIME_MS`). `GET /session` returns the signed-in `user`, `role`, `csrfToken` and `expiresAt`.

Errors are JSON: `{ "error": "<message for people>", "code": "<CODE>" }`. A `403` has the code `CSRF_INVALID` (sign in again) or `ROLE_NOT_ALLOWED` (the account's role cannot do this; `role` and `requiredRole` say which). No response of the API may be cached.

---

## Rate Limiting

All authenticated `/api/v1` routes use the API rate limiter. Authenticated `/api/v1/library` routes also use the project limiter. The public shared-library route uses the project limiter before the authentication middleware. Each limiter defaults to **100 requests per 15 minutes per IP**, configured through `PROJECT_RATE_LIMIT_MAX` and `PROJECT_RATE_LIMIT_WINDOW_MS`.

The client IP is taken from Express's `trust proxy` setting (`TRUST_PROXY`), which defaults to one trusted proxy hop when HTTPS is enforced and to none otherwise, so a client cannot change its rate-limit key by sending its own `X-Forwarded-For` header. `/login` additionally returns `429` after `LOGIN_FAILURE_MAX` (default 10) failed attempts for one username from one address within `LOGIN_FAILURE_WINDOW_MS` (default 15 minutes), and after ten times as many from all addresses together, except for an address that recently signed in to that account.

`POST /api/copilot` (outside `/api/v1`) is limited to 10 requests a minute per IP, `COPILOT_USER_LIMIT_PER_HOUR` (default 20) per account per hour, and `COPILOT_DAILY_LIMIT` (default 500, `0` for none) across all accounts per 24-hour window; each returns `429` with `Retry-After`. The body is `{ query, projectData: { cables, trays, violations, totals } }`; the reply is `{ answer, context }`, where `context.cables` is `{ sent, total }`. The server puts up to 48,000 characters of the schedules' main fields into the prompt; when rows are left out, the assistant is told so.

## Stored versions

Every project and cloud-library save that changes the data writes a new version file. The server keeps the newest `MAX_SAVED_VERSIONS` (default 50, `0` keeps all) per project or library and deletes older files after each successful write. The API only ever reads the latest version.

## Storage limits

A save (including one through an edit link, `POST /shared/:token`) is refused, and nothing is written, when it goes past a limit:

| Status | `code` | Limit | Default |
|--------|--------|-------|---------|
| 413 | `REQUEST_TOO_LARGE` | Size of one save request | `MAX_PROJECT_BYTES` + 64 KB (100 MB when that is `0`) |
| 413 | `SAVE_TOO_LARGE` | Stored size of one project or library, `MAX_PROJECT_BYTES` | 10 MB |
| 400 | `SAVE_TOO_DEEP` | Nesting of objects and arrays, `MAX_PROJECT_DEPTH` | 100 levels |
| 507 | `ACCOUNT_STORAGE_FULL` | All saved versions of one account, `MAX_ACCOUNT_BYTES` | 1 GB |

Any other request body may be 1 MB. Set a variable to `0` to turn that limit off. Projects already stored above a limit can still be read.

---

## Endpoints

### GET /api/v1/projects/:project/cables

Returns the cable schedule for a project.

**Parameters:**
- `:project` — project name, URL-encoded (up to 200 characters, without `:` or control characters)

**Response:**
```json
{
  "cables": [
    { "name": "C1", "cable_type": "Power", "conductors": 3, "conductor_size": "#12 AWG" }
  ],
  "count": 1
}
```

**Example:**
```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/v1/projects/myproject/cables
```

---

### GET /api/v1/projects/:project/trays

Returns the raceway (tray) schedule for a project.

**Response:**
```json
{
  "trays": [
    { "tray_id": "T1", "inside_width": 12, "start_x": 0, "start_y": 0, "start_z": 10,
      "end_x": 20, "end_y": 0, "end_z": 10 }
  ],
  "count": 1
}
```

**Example:**
```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/v1/projects/myproject/trays
```

---

### Studies

The three study endpoints below run in worker threads, at most
`STUDY_MAX_CONCURRENT` (default 2) at a time; further requests wait, and an
account's long queue does not hold up another account.

| Status | `code` | Meaning |
|--------|--------|---------|
| 422 | `STUDY_TIME_LIMIT` | Stopped after `STUDY_TIMEOUT_MS` (default 2 minutes) |
| 422 | `STUDY_MEMORY_LIMIT` | Needed more than 1 GB of memory |
| 422 | `MOTOR_START_WORK_LIMIT`, `MOTOR_START_CURVE_INVALID` | See [motor start limits](motor-start-work-limits.md) |
| 429 | `STUDY_QUEUE_FULL` | Too many studies waiting (30 per account, 100 in all) |

### POST /api/v1/projects/:project/studies/short-circuit

Runs a short-circuit study on the project's saved one-line diagram, joined to
its Equipment, Panel, Load, and Cable Schedule records exactly as the browser
study does. Feeder impedance between buses comes from the linked Cable Schedule
rows, and protective-device data comes from the saved `settings.tccSettings`.
The endpoint evaluates the supplied project data directly and does not depend
on process-global browser storage.

The study uses the method chosen on the One-Line (`settings.studySettings.shortCircuit.method`,
`IEC` or `ANSI`). A project with no saved choice is run with IEC, as on the One-Line. Each bus
result names its `method`.

Computes three-phase (3LG), single-line-to-ground (SLG), line-to-line (L-L), and
double-line-to-ground (DLG) fault currents for each bus. Each bus result's
`impedanceProvenance.segments` lists the source of every impedance segment
(for example `"One-Line source data"` or `"Cable Schedule"`). A transformer's result
is for the side named in `reportedSide`, and its `windings` array gives the fault
currents and voltage at every side.

**Request body:** `{}` (no parameters required; uses stored project data)

**Response:**
```json
{
  "shortCircuit": {
    "BUS-001": {
      "method": "IEC",
      "threePhaseKA": 12.4,
      "lineToGroundKA": 10.1,
      "lineToLineKA": 10.8,
      "doubleLineGroundKA": 11.2
    }
  }
}
```

**Example:**
```bash
curl -s -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-CSRF-Token: $CSRF" \
  -H "Content-Type: application/json" \
  http://localhost:3000/api/v1/projects/myproject/studies/short-circuit
```

---

### POST /api/v1/projects/:project/studies/motor-start

Runs a motor starting study on the project's saved one-line diagram data,
joined to its schedules the same way as the browser study. The endpoint
evaluates the supplied project data directly and does not depend on
process-global browser storage.

Returns inrush current, voltage sag, acceleration time, and starter type for each motor.
Supports all starter types: `dol`, `vfd`, `soft_starter`, `wye_delta`, `autotransformer`.

**Request body:** `{}` (no parameters required)

**Response:**
```json
{
  "motorStart": {
    "M-101": {
      "inrushKA": 0.66,
      "voltageSagPct": 3.2,
      "accelTime": 2.45,
      "starterType": "soft_starter"
    }
  }
}
```

**Example:**
```bash
curl -s -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-CSRF-Token: $CSRF" \
  -H "Content-Type: application/json" \
  http://localhost:3000/api/v1/projects/myproject/studies/motor-start
```

---

### POST /api/v1/projects/:project/studies/voltage-drop

Runs a voltage drop study on the project's saved Cable Schedule, Load List, and
Load Flow data. Canonical exports store saved Load Flow results under
`settings.studyResults.loadFlow`; older `studies.loadFlow` and
`studyResults.loadFlow` shapes remain accepted for migration compatibility.
The endpoint evaluates the supplied project data directly and does not depend
on process-global browser storage.

**Request body:** `{}` (no parameters required)

**Response:**
```json
{
  "voltageDrop": {
    "summary": { "passing": 12, "failing": 2, "total": 14 },
    "violations": [
      { "cableId": "C-045", "dropPct": 5.8, "limitPct": 5.0, "severity": "error" }
    ]
  }
}
```

**Example:**
```bash
curl -s -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-CSRF-Token: $CSRF" \
  -H "Content-Type: application/json" \
  http://localhost:3000/api/v1/projects/myproject/studies/voltage-drop
```

---

## Library Endpoints

These endpoints manage a per-user **cloud-synchronized component library** for the one-line diagram editor. The library is shared across all projects owned by the authenticated user, and can be shared read-only with other users via time-limited tokens.

---

### GET /api/v1/library

Returns the authenticated user's saved component library.

**Response:**
```json
{
  "version": "1712345678901",
  "data": {
    "categories": ["bus", "protection"],
    "components": [{ "type": "bus", "label": "Bus" }],
    "icons": {}
  }
}
```

Returns `404` if no library has been saved yet.

**Example:**
```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/v1/library
```

---

### PUT /api/v1/library

Saves or updates the authenticated user's cloud library. Supports full replace or merge-patch modes.

**Request body (full replace):**
```json
{ "data": { "categories": ["bus"], "components": [], "icons": {} } }
```

**Request body (merge patch):**
```json
{ "patch": { "newField": "value" }, "baseVersion": "1712345678901" }
```

Omit `baseVersion` to skip conflict detection. Include it to get a `409` response if the library was updated by another session since you last read it.

**Response:**
```json
{ "version": "1712345679000", "unchanged": false }
```

**Example:**
```bash
curl -s -X PUT \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Csrf-Token: $CSRF" \
  -H "Content-Type: application/json" \
  -d '{"data":{"categories":["bus"],"components":[],"icons":{}}}' \
  http://localhost:3000/api/v1/library
```

---

### GET /api/v1/library/shares

Lists all active share tokens for the authenticated user's library.

**Response:**
```json
{
  "shares": [
    {
      "id": "uuid",
      "createdAt": 1712345678901,
      "expiresAt": 1714937678901,
      "revokedAt": null,
      "lastAccessAt": null,
      "expired": false
    }
  ]
}
```

**Example:**
```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/v1/library/shares
```

---

### POST /api/v1/library/shares

Creates a new 30-day read-only share token for the authenticated user's library. The plain token is returned once and never stored — save it immediately.

**Response:**
```json
{
  "id": "uuid",
  "token": "64-hex-chars",
  "expiresAt": 1714937678901
}
```

**Example:**
```bash
curl -s -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Csrf-Token: $CSRF" \
  -H "Content-Type: application/json" \
  -d '{}' \
  http://localhost:3000/api/v1/library/shares
```

---

### DELETE /api/v1/library/shares/:shareId

Revokes an active share token by its ID. The token immediately becomes invalid.

**Parameters:**
- `:shareId` — share UUID from the list or create response

**Response:**
```json
{ "revoked": true }
```

Returns `404` if the share ID is not found or belongs to a different user.

**Example:**
```bash
curl -s -X DELETE \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Csrf-Token: $CSRF" \
  http://localhost:3000/api/v1/library/shares/uuid-here
```

---

### GET /api/v1/library/shared/:token

Loads a library by share token. **No authentication required** — this endpoint is public so recipients do not need an account. Returns `404` if the token is expired, revoked, or invalid.

**Parameters:**
- `:token` — 64-char hex token from `POST /api/v1/library/shares`

**Response:**
```json
{
  "version": "1712345679000",
  "data": { "categories": ["bus"], "components": [], "icons": {} }
}
```

**Example:**
```bash
curl http://localhost:3000/api/v1/library/shared/abc123...
```

---

## Approved Team Library Endpoints

An approved team library is a deployment-wide, immutable release stream. All authenticated users can read the latest release; only users with the `admin` role can publish. Releases retain the publisher, time, and optional change note for auditing.

### GET /api/v1/team-library

Returns the latest approved team-library release. Returns `404` if no release has been published.

```json
{
  "version": "1712345678901-a1b2c3d4",
  "data": { "categories": ["bus"], "components": [], "icons": {} },
  "publishedAt": "2026-07-31T18:30:00.000Z",
  "publishedBy": "standards_admin",
  "releaseNotes": "Approved breaker and MCC catalog updates"
}
```

### GET /api/v1/team-library/releases

Lists release metadata, newest first. The list intentionally omits the component payload; load the latest endpoint when the actual library data is required.

### PUT /api/v1/team-library

Requires: `admin` role and CSRF token. Publishes the supplied valid library payload as a new immutable release. Include `baseVersion` to protect against replacing a release published after the editor was loaded. `releaseNotes` is optional and limited to 500 characters.

```json
{
  "data": { "categories": ["bus"], "components": [], "icons": {} },
  "baseVersion": "1712345000000-1234abcd",
  "releaseNotes": "Standards committee approval 2026-07"
}
```

Returns `409` with `currentVersion` when the supplied `baseVersion` is stale. Repeating an unchanged release returns the existing release with `unchanged: true` rather than creating duplicate history.

---

## TCC Device Library — IEC 60255-151 Relay Types

The protective device library (`data/protectiveDevices.json`) includes four IEC 60255-151 formula-based relay types. These relay curves are computed mathematically from the formula **t = TMS × k / [(I/Is)^α − 1]** rather than using sampled point arrays, so they accept `tms` and `pickup` as their primary settings.

| Device ID | Curve Family | k | α |
|---|---|---|---|
| `iec_ni_relay` | Normal Inverse (NI) | 0.14 | 0.02 |
| `iec_vi_relay` | Very Inverse (VI) | 13.5 | 1.0 |
| `iec_ei_relay` | Extremely Inverse (EI) | 80.0 | 2.0 |
| `iec_lti_relay` | Long-Time Inverse (LTI) | 120.0 | 1.0 |

**Settings fields:**

| Field | Description | Default | Range |
|---|---|---|---|
| `tms` | Time Multiplier Setting | 0.5 | 0.05 – 1.5 |
| `pickup` | Pickup current Is (A) | 100 | 50 – 1600 |

**Tolerance:** ±5% on operating time per IEC 60255-151 Class E1 (minCurve = 95%, maxCurve = 105% of nominal time).

These relay types are fully supported by the Auto-Coordinate algorithm (`greedyCoordinate`), which picks the lowest TMS setting that achieves selective coordination with the downstream device.

**Example — use NI relay in a TCC study via the REST API:**

```bash
# Save project settings that include an IEC NI relay device override
curl -X PUT http://localhost:3000/api/v1/projects/myproject/cables \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"deviceOverrides": {"iec_ni_relay": {"tms": 0.3, "pickup": 200}}}'
```

**Internal implementation:** `analysis/iecRelayCurves.mjs` — `computeIecCurvePoints(familyKey, tms, pickupAmps)`. Integrated into the main curve engine via `analysis/tccUtils.js` (`scaleCurve`).

---

## Auto-Coordinate

`greedyCoordinate(entries, faultA, { margin })` works from the load to the source and gives each upstream device the lowest time setting that keeps the margin above the device below it.

- Only a time setting that the device has is changed: TMS for an IEC relay, TD for an IEEE or SEL relay, otherwise the long-time delay, time or delay that the device lists. A fuse and a breaker with a fixed curve have none. They are checked as they stand: `timeDial` is `null`, `found` says whether the margin is met, and the page suggests a slower device where it is not.
- A device with a list of settings gets the lowest one on the list that passes the check, never the nearest one below it. If even the highest falls short, the result is `found: false` with that setting and its gaps. Without a list the dial is searched for between 0.05 and 10 and rounded up to 0.001.

---

## TCC Voltage Referral

A device curve is in amps at the device's own system voltage. When the plotted devices are at more than one voltage (a 13.8 kV fuse upstream of a 480 V breaker), `tcc.html` refers every curve to one plot reference voltage before drawing or comparing it, as ETAP and SKM do:

`I_ref = I_device × V_device / V_ref`

so the 13.8 kV fuse's currents are multiplied by 13800 / 480 = 28.75, and 160 A at 480 V is 5.6 A at 13.8 kV.

- **Reference voltage:** the system voltage of the plotted one-line component (the voltage of the fault current on the chart), otherwise the lowest device voltage. The current axis then reads `Current (A at 480 V)`.
- **Device voltage:** the Short Circuit study's prefault bus voltage for the device's one-line component, otherwise a voltage field on the component. Library devices have no system voltage.
- **Unknown voltages:** when a device voltage is unknown and the devices span more than one voltage (two known voltages, or library voltage classes LV and MV), the curves are drawn unreferred with a warning, and Auto-Coordinate refuses with a message instead of comparing them. Plots of one voltage are unchanged.
- **Transformer overlays:** inrush points and damage curves are referred from the winding they were computed on; the equipment metrics keep the winding current and add a "Plotted At" row. Motor and cable overlays are not referred.
- Settings (pickups, instantaneous) stay in the device's own amps. Delta-wye phase-shift factors (0.58 / 0.87 for unbalanced faults) are not applied.

`analysis/tcc/voltageReferralModel.mjs` holds the referral. `checkCoordination(up, down, currents, margin, { referenceVoltageV })` and `greedyCoordinate(entries, faultA, { referenceVoltageV })` refer curves whose scaled device or entry carries `voltageV`; test and fault currents are in amps at the reference voltage. An ambiguous pair returns `voltageWarning` (not coordinated, nothing compared); an ambiguous chain returns `error` and no results. The CTI report reads the referred `scaledResult` curves, so its test currents are in amps at the reference voltage.

---

## CTI Report Export

After running Auto-Coordinate on `tcc.html`, the "Export CTI Report" button downloads a CSV file (`coordination-cti-report.csv`) containing the standard Coordination Time Interval (CTI) table required for submission to utilities, AHJs, and clients.

### `buildCTIRows(deviceEntries, coordResult, faultCurrentA, margin?)`

**Module:** `reports/coordinationReport.mjs`

Produces one row per adjacent device pair × test-current level from a `greedyCoordinate()` result.

**Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `deviceEntries` | `Array<{id, device, overrides}>` | Ordered load→source — same array passed to `greedyCoordinate()` |
| `coordResult` | `object` | Return value of `greedyCoordinate()` |
| `faultCurrentA` | `number` | Maximum bolted fault current [A] |
| `margin` | `number` (optional) | Required CTI [s]. Default: `0.3` |

**Returns:** `Array<Object>` — one row per (device pair × test-current level). Returns `[]` for fewer than 2 devices or invalid inputs.

**Standard test-current levels:** 100%, 60%, 25%, 10%, 5% of `faultCurrentA` — covering the full operating range from bolted fault to near-FLA.

**Column headers** (exported as `CTI_HEADERS`):

| Column | Description |
|--------|-------------|
| `Upstream Device` | Name of the upstream (source-side) protective device |
| `Downstream Device` | Name of the downstream (load-side) protective device |
| `Test Current (A)` | Fault current level for this row |
| `Upstream Time (s)` | Upstream device operating time at this current (minimum curve, fastest time at a vertical segment), or `No trip`, `Above curve range`, or `No curve data` |
| `Downstream Time (s)` | Downstream device operating time at this current (maximum/clearing curve, slowest time at a vertical segment), or `No trip`, `Above curve range`, or `No curve data` |
| `Margin (s)` | Upstream time − Downstream time when both devices operate; otherwise `N/A` |
| `Required CTI (s)` | Minimum required margin (from `margin` argument) |
| `Pass/Fail` | `PASS` if Margin ≥ Required CTI, else `FAIL`. `PASS (upstream does not operate)` when only the upstream device is below its pickup. `NOT EVALUATED (downstream does not operate)` when the downstream device is below its pickup. `NOT EVALUATED (outside curve data)` when the current is above a curve's range (other than an instantaneous plateau) or a curve has no usable points |

A device does not operate below its curve's minimum current (pickup), so the report prints `No trip` instead of the first curve point's time. Above a curve's maximum current:

- A device whose curve ends on its instantaneous plateau keeps operating at its instantaneous time. `scaleCurve()` cuts that plateau at the instantaneous-max setting, the interrupting rating, or a 10× pickup plotting fallback, but the instantaneous element operates at any current above its pickup. Interrupting-rating duty is checked separately.
- Any other curve, such as a fuse or IEC inverse-time relay curve that ends while still sloping, prints `Above curve range`. Its last time is not held and its slope is not extrapolated.

Times come from `evaluateOperatingTime(curve, current, { boundary, instantaneousCeilingA })` in `analysis/tccAutoCoord.mjs`.

**Usage with `downloadCSV`:**

```js
import { buildCTIRows, CTI_HEADERS } from './reports/coordinationReport.mjs';
import { downloadCSV } from './reports/reporting.mjs';

const rows = buildCTIRows(deviceEntries, coordResult, maxFaultA, 0.3);
downloadCSV(CTI_HEADERS, rows, 'coordination-cti-report.csv');
```

This is called automatically by the "Export CTI Report" button in `tcc.html` after Auto-Coordinate completes.

---

## One-Line Diagram Schema

### `OneLineSheet`

Each sheet in the `oneLine` storage object conforms to:

```json
{
  "name": "Sheet 1",
  "components": [ /* OneLineComponent[] */ ],
  "connections": [ /* connection descriptors */ ],
  "layers": [
    { "id": "layer_1712345678901", "name": "Protection Devices", "visible": true, "locked": false }
  ]
}
```

The `layers` array (Gap #51) is optional for backward compatibility. When absent, the sheet is treated as having an empty layer list and all components are rendered as usual.

### `OneLineLayer`

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Unique identifier (format: `layer_{timestamp}`) |
| `name` | string | Display name — not required to be unique |
| `visible` | boolean | When `false`, member components are excluded from rendering |
| `locked` | boolean | When `true`, member components are non-interactive (pointer-events disabled) |

### `OneLineComponent` (partial)

Relevant fields for layer management:

| Field | Type | Description |
|-------|------|-------------|
| `layer` | string (optional) | Id of the layer this component belongs to |
| `locked` | boolean (optional) | Component-level lock (Gap #41) — independent of layer lock |

See [layer-management.md](layer-management.md) for full workflow documentation.

---

## Error Responses

| Status | Meaning |
|--------|---------|
| 400 | Invalid project name |
| 401 | Missing or invalid session or Bearer token |
| 403 | Missing or invalid CSRF token, or insufficient role |
| 404 | Project or library not found |
| 409 | Version conflict (include `currentVersion` in response) |
| 413 | Request or project too large (see Storage limits) |
| 429 | Rate limit exceeded |
| 500 | Internal server error |
| 507 | The account's storage is full |

All errors return JSON: `{ "error": "description" }`

---

## Python Automation Example

```python
import requests

BASE = "http://localhost:3000"

# Authenticate
session = requests.post(f"{BASE}/login", json={
    "username": "alice", "password": "MySecret123!"
}).json()
headers = {"Authorization": f"Bearer {session['token']}",
           "X-CSRF-Token": session['csrfToken']}

# Fetch cables
cables = requests.get(f"{BASE}/api/v1/projects/myproject/cables", headers=headers).json()
print(f"Project has {cables['count']} cables")

# Run short-circuit study
sc = requests.post(f"{BASE}/api/v1/projects/myproject/studies/short-circuit",
                   headers=headers, json={}).json()
for bus, r in sc["shortCircuit"].items():
    print(f"{bus}: 3Φ={r['threePhaseKA']} kA")
```
