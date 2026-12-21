/**
 * Vendor relay-settings file export (Gap #97).
 *
 * Generates per-device settings files in vendor-native formats:
 *   SEL SET/RDB, GE EnerVista URS, ABB PCM600 CFG, Siemens DIGSI XRIO,
 *   and a vendor-neutral IEC 61850-compatible JSON fallback.
 *
 * All functions are pure (no DOM, no dataStore) so they can be tested in Node.
 */

export const MANIFEST_HEADERS = [
  'Device ID', 'Name', 'Vendor', 'Relay Model',
  'Catalog / Trip Unit', 'Device Readiness', 'Curve Source', 'Curve Reference',
  'Fault Current (A)', 'Fault Current Source', 'Input Fingerprint', 'Intended Use',
  'Settings Hash', 'File Name', 'Format', 'Warnings',
];

// ---------------------------------------------------------------------------
// Settings extraction
// ---------------------------------------------------------------------------

/**
 * Merge baseDevice.settings with entry.overrideSource to get effective settings.
 * @param {Object} entry - TCC device entry
 * @returns {Object}
 */
export function resolveSettings(entry = {}) {
  const base = entry.baseDevice?.settings || {};
  const overrides = entry.overrideSource || {};
  const merged = { ...base };
  for (const key of Object.keys(base)) {
    if (Object.prototype.hasOwnProperty.call(overrides, key)) {
      merged[key] = overrides[key];
    }
  }
  return merged;
}

function sanitizeInlineValue(value) {
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
}

/**
 * Return entries that have a base device with at least one setting defined.
 * Includes relays, breakers, fuses, and reclosers — anything with configurable settings.
 * @param {Array} entries - TCC device entry array
 * @returns {Array}
 */
export function filterExportableEntries(entries = [], { requireCalculationReady = true } = {}) {
  return entries.filter(e =>
    e.baseDevice
    && Object.keys(e.baseDevice.settings || {}).length > 0
    && (!requireCalculationReady || e.libraryAssessment?.status === 'calculation_ready')
  );
}

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

/**
 * Deterministic djb2-based hash of a settings object. Returns 8-char hex string.
 * Keys are sorted before serialisation so field order does not affect the hash.
 * @param {Object} settings
 * @returns {string}
 */
export function hashSettings(settings = {}) {
  const str = JSON.stringify(settings, Object.keys(settings).sort());
  let h = 5381;
  for (let i = 0; i < str.length; i++) {
    h = (((h << 5) + h) ^ str.charCodeAt(i)) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------
// SEL SET / RDB format
// ---------------------------------------------------------------------------

const SEL_CURVE_MAP = {
  IEC_Inverse:          'C1',
  IEC_VeryInverse:      'C2',
  NI:                   'C2',
  VI:                   'C2',
  IEC_ExtremelyInverse: 'C3',
  EI:                   'C3',
  IEC_LongTimeInverse:  'C4',
  LTI:                  'C4',
  IEC_DefiniteTime:     'U3',
  // SEL U.S. curves are native SEL curve codes with the same TD meaning.
  U1: 'U1', U2: 'U2', U3: 'U3', U4: 'U4', U5: 'U5',
};

// IEEE C37.112 constants differ from the SEL U-curve constants (U3 at TD 5 is
// close to IEEE VI at TD 1, not equal), so these families get no curve code
// rather than a silently different curve.
const NO_NATIVE_CURVE_CODE = new Set(['IEEE_MI', 'IEEE_VI', 'IEEE_EI']);

/**
 * Format a device entry as SEL SET/RDB (INI-style key=value).
 * Overcurrent relays use SEL SELOGIC function block mnemonics (50/51 elements).
 * Differential relays use slope/breakpoint mnemonics.
 * @param {Object} entry
 * @returns {string}
 */
export function formatSEL(entry = {}) {
  const dev = entry.baseDevice || {};
  const s = resolveSettings(entry);
  const ts = new Date().toISOString();
  const lines = [
    `; SEL Relay Settings File`,
    `; Device  : ${sanitizeInlineValue(dev.name || entry.name || 'Unknown')} (${sanitizeInlineValue(dev.id || '')})`,
    `; Vendor  : ${sanitizeInlineValue(dev.vendor || 'SEL')}`,
    `; Generated: ${ts}`,
    `;`,
  ];

  const subtype = (dev.subtype || entry.deviceType || '').toLowerCase();

  if (subtype === 'relay_87') {
    lines.push(`[DIFFERENTIAL]`);
    if (s.slope1 !== undefined)                    lines.push(`SLP1=${sanitizeInlineValue(s.slope1)}`);
    if (s.slope2 !== undefined)                    lines.push(`SLP2=${sanitizeInlineValue(s.slope2)}`);
    if (s.minPickupPu !== undefined)               lines.push(`O87P=${sanitizeInlineValue(s.minPickupPu)}`);
    if (s.breakpointPu !== undefined)              lines.push(`IRS1=${sanitizeInlineValue(s.breakpointPu)}`);
    if (s.tapSetting !== undefined)                lines.push(`TAP1=${sanitizeInlineValue(s.tapSetting)}`);
    if (s.secondHarmonicThresholdPct !== undefined) lines.push(`PCT2=${sanitizeInlineValue(s.secondHarmonicThresholdPct)}`);
    if (s.fifthHarmonicThresholdPct !== undefined)  lines.push(`PCT5=${sanitizeInlineValue(s.fifthHarmonicThresholdPct)}`);
  } else {
    const pickup   = s.longTimePickup  ?? s.pickup;
    const tms      = s.tms ?? s.td ?? s.longTimeDelay ?? s.time;
    const instPkup = s.instantaneousPickup ?? s.instantaneous;
    const stPickup = s.shortTimePickup;
    const stDelay  = s.shortTimeDelay;
    const family   = s.curveProfile ?? s.curveFamily;
    const curve    = SEL_CURVE_MAP[family] ?? 'U1';

    lines.push(`[OVERCURRENT]`);
    if (instPkup !== undefined) lines.push(`50P1P=${sanitizeInlineValue(instPkup)}`);
    if (pickup    !== undefined) lines.push(`51P1P=${sanitizeInlineValue(pickup)}`);
    if (tms       !== undefined) lines.push(`51P1TD=${sanitizeInlineValue(tms)}`);
    if (NO_NATIVE_CURVE_CODE.has(family)) {
      lines.push(`; ${sanitizeInlineValue(family)} has no SEL curve code with the same constants; set 51P1C and 51P1TD by hand`);
    } else {
      lines.push(`51P1C=${curve}`);
    }
    if (stPickup  !== undefined) lines.push(`51P1SP=${sanitizeInlineValue(stPickup)}`);
    if (stDelay   !== undefined) lines.push(`51P1SD=${sanitizeInlineValue(stDelay)}`);
  }

  lines.push('');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// GE EnerVista URS format
// ---------------------------------------------------------------------------

const GE_CURVE_MAP = {
  IEC_Inverse:          'INVS',
  IEC_VeryInverse:      'VINE',
  NI:                   'IAC_NI',
  VI:                   'VINE',
  IEC_ExtremelyInverse: 'EINN',
  EI:                   'EINN',
  IEC_LongTimeInverse:  'LTVE',
  LTI:                  'LTVE',
  IEC_DefiniteTime:     'DEFT',
};

/**
 * Format a device entry as GE EnerVista URS (key=value, # comments).
 * @param {Object} entry
 * @returns {string}
 */
export function formatGEURS(entry = {}) {
  const dev = entry.baseDevice || {};
  const s = resolveSettings(entry);
  const ts = new Date().toISOString();
  const lines = [
    `# GE EnerVista Settings File`,
    `# Device  : ${sanitizeInlineValue(dev.name || entry.name || 'Unknown')} (${sanitizeInlineValue(dev.id || '')})`,
    `# Vendor  : ${sanitizeInlineValue(dev.vendor || 'GE')}`,
    `# Generated: ${ts}`,
    `#`,
  ];

  const subtype = (dev.subtype || entry.deviceType || '').toLowerCase();

  if (subtype === 'relay_87') {
    lines.push(`# Differential protection`);
    if (s.slope1 !== undefined)                    lines.push(`DIFF_SLOPE1=${sanitizeInlineValue(s.slope1)}`);
    if (s.slope2 !== undefined)                    lines.push(`DIFF_SLOPE2=${sanitizeInlineValue(s.slope2)}`);
    if (s.minPickupPu !== undefined)               lines.push(`DIFF_PICKUP=${sanitizeInlineValue(s.minPickupPu)}`);
    if (s.breakpointPu !== undefined)              lines.push(`DIFF_BREAKPOINT=${sanitizeInlineValue(s.breakpointPu)}`);
    if (s.tapSetting !== undefined)                lines.push(`TAP_W1=${sanitizeInlineValue(s.tapSetting)}`);
    if (s.secondHarmonicThresholdPct !== undefined) lines.push(`PCT2H=${sanitizeInlineValue(s.secondHarmonicThresholdPct)}`);
    if (s.fifthHarmonicThresholdPct !== undefined)  lines.push(`PCT5H=${sanitizeInlineValue(s.fifthHarmonicThresholdPct)}`);
  } else {
    const pickup   = s.longTimePickup  ?? s.pickup;
    const tms      = s.tms ?? s.td ?? s.longTimeDelay ?? s.time;
    const instPkup = s.instantaneousPickup ?? s.instantaneous;
    const stPickup = s.shortTimePickup;
    const stDelay  = s.shortTimeDelay;
    const family   = s.curveProfile ?? s.curveFamily;
    const curve    = GE_CURVE_MAP[family] ?? 'INVS';
    const unmapped = NO_NATIVE_CURVE_CODE.has(family) || /^U[1-5]$/.test(String(family ?? ''));

    if (pickup    !== undefined) lines.push(`OC_PICKUP=${sanitizeInlineValue(pickup)}`);
    if (tms       !== undefined) lines.push(`OC_TIME_DIAL=${sanitizeInlineValue(tms)}`);
    if (unmapped) {
      lines.push(`# ${sanitizeInlineValue(family)} has no verified GE curve code in this export; set OC_CURVE and OC_TIME_DIAL by hand`);
    } else {
      lines.push(`OC_CURVE=${curve}`);
    }
    if (stPickup  !== undefined) lines.push(`OC_ST_PICKUP=${sanitizeInlineValue(stPickup)}`);
    if (stDelay   !== undefined) lines.push(`OC_ST_DELAY=${sanitizeInlineValue(stDelay)}`);
    if (instPkup  !== undefined) lines.push(`INST_PICKUP=${sanitizeInlineValue(instPkup)}`);
  }

  lines.push('');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// ABB PCM600 CFG format (XML)
// ---------------------------------------------------------------------------

function xmlEsc(v) {
  return String(v).replace(/[<>&"']/g, c =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c])
  );
}

/**
 * Format a device entry as ABB PCM600 CFG (simplified XML).
 * @param {Object} entry
 * @returns {string}
 */
export function formatABBCFG(entry = {}) {
  const dev = entry.baseDevice || {};
  const s = resolveSettings(entry);
  const ts = new Date().toISOString();

  const paramLines = Object.entries(s).map(
    ([k, v]) => `    <Parameter name="${xmlEsc(k)}" value="${xmlEsc(v)}" />`
  );

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!-- ABB PCM600 Configuration Export -->`,
    `<!-- Device: ${xmlEsc(dev.name || entry.name || 'Unknown')} | Generated: ${ts} -->`,
    `<Configuration device="${xmlEsc(dev.id || '')}" model="${xmlEsc(dev.name || '')}" vendor="${xmlEsc(dev.vendor || 'ABB')}">`,
    `  <Settings>`,
    ...paramLines,
    `  </Settings>`,
    `</Configuration>`,
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Siemens DIGSI XRIO format (XML)
// ---------------------------------------------------------------------------

/**
 * Format a device entry as Siemens DIGSI XRIO (XML).
 * @param {Object} entry
 * @returns {string}
 */
export function formatSiemensXRIO(entry = {}) {
  const dev = entry.baseDevice || {};
  const s = resolveSettings(entry);
  const ts = new Date().toISOString();

  const paramLines = Object.entries(s).map(
    ([k, v]) => `      <Parameter name="${xmlEsc(k)}" value="${xmlEsc(v)}" />`
  );

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!-- Siemens DIGSI XRIO Export -->`,
    `<!-- Device: ${xmlEsc(dev.name || entry.name || 'Unknown')} | Generated: ${ts} -->`,
    `<XRIO xmlns="urn:siemens:digsi:xrio" version="2.0">`,
    `  <Device id="${xmlEsc(dev.id || '')}" name="${xmlEsc(dev.name || '')}" vendor="${xmlEsc(dev.vendor || 'Siemens')}">`,
    `    <ParameterSet type="Protection">`,
    ...paramLines,
    `    </ParameterSet>`,
    `  </Device>`,
    `</XRIO>`,
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Neutral IEC 61850-compatible JSON format
// ---------------------------------------------------------------------------

/**
 * Format a device entry as vendor-neutral IEC 61850-compatible JSON.
 * Used as fallback for vendors without a native adapter.
 * @param {Object} entry
 * @returns {string}
 */
export function formatNeutral(entry = {}) {
  const dev = entry.baseDevice || {};
  const s = resolveSettings(entry);
  return JSON.stringify({
    version: '1.0',
    standard: 'IEC-61850-SCL-compatible',
    generated: new Date().toISOString(),
    device: {
      id:     dev.id     || '',
      name:   dev.name   || entry.name || '',
      vendor: dev.vendor || '',
      type:   dev.type   || entry.deviceType || '',
    },
    settings: s,
    hash: hashSettings(s),
  }, null, 2);
}

// ---------------------------------------------------------------------------
// Vendor dispatch
// ---------------------------------------------------------------------------

export const VENDOR_FORMATS = {
  SEL:     { format: formatSEL,          ext: 'set',  label: 'SEL SET' },
  GE:      { format: formatGEURS,        ext: 'urs',  label: 'GE URS' },
  ABB:     { format: formatABBCFG,       ext: 'cfg',  label: 'ABB CFG' },
  Siemens: { format: formatSiemensXRIO,  ext: 'xrio', label: 'Siemens XRIO' },
};

/**
 * Return the vendor format descriptor for an entry, or null for unknown vendors.
 * @param {Object} entry
 * @returns {{ format: Function, ext: string, label: string } | null}
 */
export function selectVendorFormat(entry = {}) {
  const vendor = (entry.baseDevice?.vendor || entry.componentVendor || '').trim();
  return VENDOR_FORMATS[vendor] ?? null;
}

// ---------------------------------------------------------------------------
// File list + manifest assembly
// ---------------------------------------------------------------------------

/**
 * Build the list of export files and manifest rows from TCC device entries.
 * Non-settable entries (cables, inrush, motor-start curves, etc.) are skipped.
 *
 * @param {Array} entries - All TCC device entries
 * @returns {{
 *   files: Array<{filename:string, content:string, contentType:string}>,
 *   manifestRows: Array<Object>,
 *   warnings: string[]
 * }}
 */
export function buildExportFiles(entries = [], { studyContext = {} } = {}) {
  const exportable = filterExportableEntries(entries);
  const files = [];
  const manifestRows = [];
  const blockedEntries = entries.filter(entry => (
    entry?.baseDevice
    && Object.keys(entry.baseDevice.settings || {}).length > 0
    && entry.libraryAssessment?.status !== 'calculation_ready'
  ));
  const warnings = blockedEntries.map(entry => `${entry.name || entry.baseDevice?.id}: draft settings export blocked because the device is not calculation-ready`);
  const provenance = studyContext.provenance || {};

  exportable.forEach(entry => {
    const dev = entry.baseDevice || {};
    const s   = resolveSettings(entry);
    const hash = hashSettings(s);
    const vendorFmt = selectVendorFormat(entry);
    const safeName = (entry.name || dev.id || 'device').replace(/[^a-zA-Z0-9_-]/g, '_');

    let content, ext, fmt, warn = '';

    if (vendorFmt) {
      content = vendorFmt.format(entry);
      ext     = vendorFmt.ext;
      fmt     = vendorFmt.label;
    } else {
      content = formatNeutral(entry);
      ext     = 'json';
      fmt     = 'Neutral JSON';
      warn    = `Unknown vendor "${dev.vendor || ''}" — exported as neutral JSON`;
      if (warn) warnings.push(`${entry.name || dev.id}: ${warn}`);
    }

    const filename = `${safeName}.${ext}`;
    files.push({
      filename,
      content,
      contentType: ext === 'json' ? 'application/json' : 'text/plain',
    });
    manifestRows.push({
      'Device ID':     dev.id     || entry.uid || '',
      'Name':          entry.name || dev.name  || '',
      'Vendor':        dev.vendor || '',
      'Relay Model':   dev.name   || '',
      'Catalog / Trip Unit': dev.catalogNumber || dev.tripUnitModel || '',
      'Device Readiness': entry.libraryAssessment?.label || 'Calculation-ready',
      'Curve Source': dev.curveEvidence?.document || dev.datasheetUrl || '',
      'Curve Reference': dev.curveEvidence?.curveNumber || dev.curveEvidence?.curveId || dev.curveEvidence?.page || '',
      'Fault Current (A)': Number.isFinite(studyContext.faultCurrentA) ? studyContext.faultCurrentA : '',
      'Fault Current Source': studyContext.faultCurrentSource || '',
      'Input Fingerprint': provenance.inputFingerprint || '',
      'Intended Use': provenance.intendedUse || 'Draft settings package — qualified human review and vendor validation required.',
      'Settings Hash': hash,
      'File Name':     filename,
      'Format':        fmt,
      'Warnings':      warn,
    });
  });

  return { files, manifestRows, warnings, blockedEntries };
}
