/**
 * Multi-Standard Cable Sizing
 *
 * Supported standards:
 *   IEC_60364  — IEC 60364-5-52:2009 (international baseline, reference ambient 30 °C)
 *   BS_7671    — BS 7671:2018 + AMD 1:2020 (UK, reference ambient 30 °C)
 *               IEC_60364 and BS_7671 share identical base ampacity tables per
 *               IEC 60364-5-52 Annex B / BS 7671 Appendix 4. They differ only in labelling.
 *   AS_NZS_3008 — AS/NZS 3008.1.1:2017 (Australia/New Zealand, reference ambient 40 °C)
 *
 * Installation methods (IEC / BS labels; AS/NZS equivalent shown in parentheses):
 *   B2 — Multicore cable in conduit on wall or surface trunking (≈ wiring method C2/C3)
 *   C  — Single layer clipped direct to non-metallic surface    (≈ wiring method C1)
 *   E  — Multicore cable in free air                            (≈ wiring method C6)
 *   F  — Single-core cables touching in free air (trefoil)      (≈ wiring method C7)
 *
 * Insulation types:
 *   PVC  — 70 °C thermoplastic (IEC/BS designation: 70PVC; AS/NZS: thermoplastic 75 °C)
 *   XLPE — 90 °C thermosetting XLPE or EPR
 *
 * Conductor materials:  Cu (copper), Al (aluminium, min 16 mm²)
 *
 * References:
 *   IEC 60364-5-52:2009 Annex B tables B.52.2 – B.52.17
 *   BS 7671:2018 Appendix 4 tables 4D2A, 4E1A, 4E2A, 4B1, 4C1
 *   AS/NZS 3008.1.1:2017 (values derived, not read from the standard)
 */

// ---------------------------------------------------------------------------
// Standard and method metadata
// ---------------------------------------------------------------------------

/** @type {Object.<string,{name:string,refAmbient:number,note:string}>} */
export const STANDARDS = {
  IEC_60364: {
    name: 'IEC 60364-5-52:2009',
    refAmbient: 30,
    note: 'International standard, reference ambient 30 °C.',
  },
  BS_7671: {
    name: 'BS 7671:2018 (18th Edition)',
    refAmbient: 30,
    note: 'UK wiring regulations. Base ampacity tables identical to IEC 60364-5-52.',
  },
  AS_NZS_3008: {
    name: 'AS/NZS 3008.1.1:2017',
    refAmbient: 40,
    note: 'Australia/New Zealand. Reference ambient 40 °C. The ampacities are derived values, not the tables of the standard.',
  },
};

/** @type {Object.<string,{label:string,description:string}>} */
export const INSTALLATION_METHODS = {
  B2: { label: 'B2', description: 'Multicore cable in conduit on wall / in surface trunking' },
  C:  { label: 'C',  description: 'Multicore cable clipped direct to non-metallic surface' },
  E:  { label: 'E',  description: 'Multicore cable in free air or on a perforated tray' },
  F:  { label: 'F',  description: 'Single-core cables touching (trefoil) in free air' },
};

/** Standard metric conductor sizes in mm² */
export const CABLE_SIZES_MM2 = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300];

// ---------------------------------------------------------------------------
// Base ampacity tables
// IEC 60364-5-52:2009 Annex B / BS 7671:2018 Appendix 4
// Values in amperes, reference ambient 30 °C, single circuit, no grouping.
// ---------------------------------------------------------------------------

/**
 * Ampacity table structure:
 *   AMPACITY_IEC[method][phases][material][insulation]
 * where:
 *   method    — 'B2' | 'C' | 'E' | 'F'
 *   phases    — 2 (single-phase, 2 loaded conductors) | 3 (three-phase)
 *   material  — 'Cu' | 'Al'
 *   insulation— 'PVC' | 'XLPE'
 * Array index corresponds to CABLE_SIZES_MM2 index (0 = 1.5 mm²).
 * Al values start at index 5 (16 mm²); entries for smaller sizes are null.
 *
 * Source: IEC 60364-5-52 Tables B.52.2 to B.52.5 (methods B2 and C) and B.52.10 to B.52.13
 * (methods E and F), as published by
 *   Prysmian, Electrical Information for Low Voltage Cables, tables 3.4, 3.5, 3.9 and 3.10
 *     https://asean.prysmian.com/sites/asean.prysmian.com/files/media/documents/241218%20-%20Prysmian%20Electrical%20Information%20for%20Low%20Voltage%20Cables.pdf
 *   TiSoft, one page for each table; the only one of the two with aluminum at 16 mm²
 *     https://www.ti-soft.com/en/support/help/electricaldesign/standards/iec-60364-5-52/current-carrying-capacity
 * All 192 copper cells of B2, C and E also equal BS 7671 Tables 4D2A and 4E2A as published by Eland:
 *     https://elandcables.com/media/ek1mri4h/table-4d2a-and-4d2b.pdf
 *     https://www.elandcables.com/media/ksllepjp/table-4e2a-and-4e2b.pdf
 */
const AMPACITY_IEC = {
  B2: {
    2: {
      Cu: {
        PVC:  [16.5, 23,   30,   38,   52,   69,   90,   111,  133,  168,  201,  232,  258,  294,  344,   394],
        XLPE: [22,   30,   40,   51,   69,   91,   119,  146,  175,  221,  265,  305,  334,  384,  459,   532],
      },
      Al: {
        PVC:  [null, null, null, null, null, 54,   71,   86,   104,  131,  157,  181,  201,  230,  269,   308],
        XLPE: [null, null, null, null, null, 72,   94,   115,  138,  175,  210,  242,  261,  300,  358,   415],
      },
    },
    3: {
      Cu: {
        PVC:  [15,   20,   27,   34,   46,   62,   80,   99,   118,  149,  179,  206,  225,  255,  297,   339],
        XLPE: [19.5, 26,   35,   44,   60,   80,   105,  128,  154,  194,  233,  268,  300,  340,  398,   455],
      },
      Al: {
        PVC:  [null, null, null, null, null, 48,   62,   77,   92,   116,  139,  160,  176,  199,  232,   265],
        XLPE: [null, null, null, null, null, 64,   84,   103,  124,  156,  188,  216,  240,  272,  318,   364],
      },
    },
  },
  C: {
    2: {
      Cu: {
        PVC:  [19.5, 27,   36,   46,   63,   85,   112,  138,  168,  213,  258,  299,  344,  392,  461,   530],
        XLPE: [24,   33,   45,   58,   80,   107,  138,  171,  209,  269,  328,  382,  441,  506,  599,   693],
      },
      Al: {
        PVC:  [null, null, null, null, null, 66,   83,   103,  125,  160,  195,  226,  261,  298,  352,   406],
        XLPE: [null, null, null, null, null, 84,   101,  126,  154,  198,  241,  280,  324,  371,  439,   508],
      },
    },
    3: {
      Cu: {
        PVC:  [17.5, 24,   32,   41,   57,   76,   96,   119,  144,  184,  223,  259,  299,  341,  403,   464],
        XLPE: [22,   30,   40,   52,   71,   96,   119,  147,  179,  229,  278,  322,  371,  424,  500,   576],
      },
      Al: {
        PVC:  [null, null, null, null, null, 59,   73,   90,   110,  140,  170,  197,  227,  259,  305,   351],
        XLPE: [null, null, null, null, null, 76,   90,   112,  136,  174,  211,  245,  283,  323,  382,   440],
      },
    },
  },
  E: {
    2: {
      Cu: {
        PVC:  [22,   30,   40,   51,   70,   94,   119,  148,  180,  232,  282,  328,  379,  434,  514,   593],
        XLPE: [26,   36,   49,   63,   86,   115,  149,  185,  225,  289,  352,  410,  473,  542,  641,   741],
      },
      Al: {
        PVC:  [null, null, null, null, null, 73,   89,   111,  135,  173,  210,  244,  282,  322,  380,   439],
        XLPE: [null, null, null, null, null, 91,   108,  135,  164,  211,  257,  300,  346,  397,  470,   543],
      },
    },
    3: {
      Cu: {
        PVC:  [18.5, 25,   34,   43,   60,   80,   101,  126,  153,  196,  238,  276,  319,  364,  430,   497],
        XLPE: [23,   32,   42,   54,   75,   100,  127,  158,  192,  246,  298,  346,  399,  456,  538,   621],
      },
      Al: {
        PVC:  [null, null, null, null, null, 61,   78,   96,   117,  150,  183,  212,  245,  280,  330,   381],
        XLPE: [null, null, null, null, null, 77,   97,   120,  146,  187,  227,  263,  304,  347,  409,   471],
      },
    },
  },
  // Single-core cables touching: two side by side, or three in trefoil. The tables start at 25 mm².
  F: {
    2: {
      Cu: {
        PVC:  [null, null, null, null, null, null, 131,  162,  196,  251,  304,  352,  406,  463,  546,   629],
        XLPE: [null, null, null, null, null, null, 161,  200,  242,  310,  377,  437,  504,  575,  679,   783],
      },
      Al: {
        PVC:  [null, null, null, null, null, null, 98,   122,  149,  192,  235,  273,  316,  363,  430,   497],
        XLPE: [null, null, null, null, null, null, 121,  150,  184,  237,  289,  337,  389,  447,  530,   613],
      },
    },
    3: {
      Cu: {
        PVC:  [null, null, null, null, null, null, 110,  137,  167,  216,  264,  308,  356,  409,  485,   561],
        XLPE: [null, null, null, null, null, null, 135,  169,  207,  268,  328,  383,  444,  510,  607,   703],
      },
      Al: {
        PVC:  [null, null, null, null, null, null, 84,   105,  128,  166,  203,  237,  274,  315,  375,   434],
        XLPE: [null, null, null, null, null, null, 103,  129,  159,  206,  253,  296,  343,  395,  471,   547],
      },
    },
  },
};

/**
 * AS/NZS 3008.1.1:2017 base ampacity tables, reference ambient 40 °C.
 * These are derived values, not cells of the standard, which is not public. For three-core X-90
 * copper cable they are 3 to 23 % below the ratings that makers publish from it, for example
 *   MEC XV: https://media.goelectrical.com.au/Datasheets/MEC/MEC_XV.pdf
 *   Tricab: https://cdn.shopify.com/s/files/1/0342/1247/9111/files/Tricab_Industrial_Part_B.pdf
 * PVC and aluminum have not been compared.
 *
 * Al values not available below 16 mm².
 */
const AMPACITY_ASNZS = {
  B2: {
    2: {
      Cu: {
        PVC:  [13,   17,   23,   29,   40,   53,   70,   84,  103,  131,  158,  183,  209,  238,  279,  320],
        XLPE: [17,   23,   31,   40,   55,   74,   96,  117,  142,  181,  218,  252,  290,  330,  385,  442],
      },
      Al: {
        PVC:  [null, null, null, null, null,  41,   54,   65,   80,  101,  122,  141,  162,  184,  216,  248],
        XLPE: [null, null, null, null, null,  57,   75,   91,  111,  141,  170,  195,  225,  256,  300,  343],
      },
    },
    3: {
      Cu: {
        PVC:  [11,   15,   21,   27,   37,   49,   63,   77,   94,  118,  143,  164,  188,  213,  249,  286],
        XLPE: [15,   21,   28,   36,   50,   66,   86,  106,  128,  163,  198,  229,  263,  300,  348,  400],
      },
      Al: {
        PVC:  [null, null, null, null, null,  38,   50,   61,   73,   93,  112,  130,  148,  169,  198,  227],
        XLPE: [null, null, null, null, null,  51,   67,   82,   99,  127,  154,  178,  205,  233,  271,  311],
      },
    },
  },
  C: {
    2: {
      Cu: {
        PVC:  [15,   20,   28,   36,   50,   66,   84,  104,  126,  160,  194,  226,  261,  298,  351,  404],
        XLPE: [19,   26,   35,   45,   61,   82,  104,  129,  157,  202,  246,  286,  331,  379,  449,  517],
      },
      Al: {
        PVC:  [null, null, null, null, null,  52,   65,   81,   98,  124,  150,  174,  201,  229,  270,  310],
        XLPE: [null, null, null, null, null,  64,   81,  101,  124,  160,  194,  225,  259,  296,  351,  405],
      },
    },
    3: {
      Cu: {
        PVC:  [13,   18,   24,   31,   44,   58,   73,   91,  109,  140,  169,  196,  227,  259,  305,  350],
        XLPE: [17,   23,   31,   39,   55,   73,   88,  110,  134,  172,  208,  241,  278,  317,  371,  425],
      },
      Al: {
        PVC:  [null, null, null, null, null,  45,   57,   71,   86,  109,  132,  153,  176,  201,  237,  272],
        XLPE: [null, null, null, null, null,  54,   68,   86,  103,  133,  162,  187,  216,  246,  288,  333],
      },
    },
  },
  E: {
    2: {
      Cu: {
        PVC:  [17,   23,   30,   39,   53,   71,   92,  114,  138,  175,  210,  243,  278,  317,  371,  424],
        XLPE: [21,   29,   39,   51,   70,   93,  120,  149,  182,  235,  286,  333,  385,  442,  523,  605],
      },
      Al: {
        PVC:  [null, null, null, null, null,  54,   72,   88,  107,  135,  163,  189,  217,  247,  289,  332],
        XLPE: [null, null, null, null, null,  73,   93,  116,  142,  184,  224,  262,  302,  347,  410,  474],
      },
    },
    3: {
      Cu: {
        PVC:  [15,   20,   27,   35,   47,   63,   83,  102,  123,  156,  188,  217,  249,  283,  332,  381],
        XLPE: [19,   26,   35,   45,   61,   82,  104,  129,  157,  202,  246,  286,  331,  379,  449,  517],
      },
      Al: {
        PVC:  [null, null, null, null, null,  50,   64,   80,   96,  122,  148,  172,  198,  225,  262,  301],
        XLPE: [null, null, null, null, null,  64,   81,  101,  124,  160,  194,  225,  259,  296,  351,  405],
      },
    },
  },
  F: {
    2: {
      Cu: {
        PVC:  [17,   23,   30,   39,   53,   71,   92,  114,  138,  175,  210,  243,  278,  317,  371,  424],
        XLPE: [21,   29,   39,   51,   70,   93,  120,  149,  182,  235,  286,  333,  385,  442,  523,  605],
      },
      Al: {
        PVC:  [null, null, null, null, null,  54,   72,   88,  107,  135,  163,  189,  217,  247,  289,  332],
        XLPE: [null, null, null, null, null,  73,   93,  116,  142,  184,  224,  262,  302,  347,  410,  474],
      },
    },
    3: {
      Cu: {
        PVC:  [15,   20,   27,   35,   47,   63,   83,  102,  123,  156,  188,  217,  249,  283,  332,  381],
        XLPE: [19,   26,   35,   45,   61,   82,  104,  129,  157,  202,  246,  286,  331,  379,  449,  517],
      },
      Al: {
        PVC:  [null, null, null, null, null,  50,   64,   80,   96,  122,  148,  172,  198,  225,  262,  301],
        XLPE: [null, null, null, null, null,  64,   81,  101,  124,  160,  194,  225,  259,  296,  351,  405],
      },
    },
  },
};

// ---------------------------------------------------------------------------
// Temperature correction factors
// ---------------------------------------------------------------------------

/**
 * Ambient temperature correction factors for IEC 60364 / BS 7671.
 * Reference ambient = 30 °C.
 * Source: IEC 60364-5-52:2009 Table B.52.14 / BS 7671:2018 Table 4B1.
 * @type {Object.<string, Object.<number,number>>}
 */
export const TEMP_CORRECTION_IEC = {
  PVC: {
    10: 1.22, 15: 1.17, 20: 1.12, 25: 1.06, 30: 1.00,
    35: 0.94, 40: 0.87, 45: 0.79, 50: 0.71, 55: 0.61, 60: 0.50,
  },
  XLPE: {
    10: 1.15, 15: 1.12, 20: 1.08, 25: 1.04, 30: 1.00,
    35: 0.96, 40: 0.91, 45: 0.87, 50: 0.82, 55: 0.76, 60: 0.71,
    65: 0.65, 70: 0.58, 75: 0.50, 80: 0.41,
  },
};

/**
 * Ambient temperature correction factors for AS/NZS 3008.1.1.
 * Reference ambient = 40 °C, conductor limits 90 °C (XLPE) and 75 °C (PVC).
 *
 * The standard itself (Table 27) is not public, so the values above 40 °C come from published
 * reproductions for the same base, taking the lower one where they differ:
 *   XLPE: Siemens cable catalogue Australia, 90 °C flexible cables, 40 °C base
 *     https://assets.new.siemens.com/siemens/assets/api/uuid:bf4e4b8c-268b-4ee5-bb0e-d3c9021e4641/siemens-cable-catalogue-australia-v2.pdf
 *   Table 27(1) extract, 75 °C and 90 °C columns (0.88 at 50 °C and 0.47 at 75 °C for XLPE agree)
 *     https://cable.amplexmining.com.au/cable-derating-factors-for-ambient-temperatures-exceeding-45c-or-50c-in-the-australian-outback/
 *   75 °C column to 70 °C ambient
 *     https://ecalpro.com/standards/as-nzs-3008/table-22-temperature-derating
 * Each is at or below the physical limit √((Tc − Ta) / (Tc − 40)), apart from rounding.
 * The values below 40 °C are lower than those sources give, so they err on the safe side.
 * @type {Object.<string, Object.<number,number>>}
 */
export const TEMP_CORRECTION_ASNZS = {
  PVC: {
    // AS/NZS uses 75 °C PVC as reference (slightly higher than IEC 70 °C)
    20: 1.23, 25: 1.17, 30: 1.11, 35: 1.06, 40: 1.00,
    45: 0.93, 50: 0.84, 55: 0.76, 60: 0.65, 65: 0.50, 70: 0.38,
  },
  XLPE: {
    25: 1.07, 30: 1.04, 35: 1.02, 40: 1.00, 45: 0.94,
    50: 0.88, 55: 0.81, 60: 0.73, 65: 0.65, 70: 0.57,
    75: 0.47, 80: 0.34,
  },
};

// ---------------------------------------------------------------------------
// Grouping (bunching) derating factors
// ---------------------------------------------------------------------------

/**
 * Grouping factors, IEC 60364-5-52 Table B.52.17 (BS 7671 Table 4C1), by number of circuits or cables.
 * All rows read from Prysmian, Electrical Information for Low Voltage Cables, section 2.5
 *   https://asean.prysmian.com/sites/asean.prysmian.com/files/media/documents/241218%20-%20Prysmian%20Electrical%20Information%20for%20Low%20Voltage%20Cables.pdf
 * They are for cables that touch, all alike and equally loaded.
 */

/** Item 1: bunched in air, on a surface, embedded or enclosed. @type {Object.<number,number>} */
export const GROUPING_BUNCHED = {
  1: 1.00, 2: 0.80, 3: 0.70, 4: 0.65, 5: 0.60,
  6: 0.57, 7: 0.54, 8: 0.52, 9: 0.50, 12: 0.45, 16: 0.41, 20: 0.38,
};

/** Item 2: one layer on a wall, a floor or an unperforated tray. It falls no further after nine. @type {Object.<number,number>} */
export const GROUPING_SURFACE_LAYER = {
  1: 1.00, 2: 0.85, 3: 0.79, 4: 0.75, 5: 0.73, 6: 0.72, 7: 0.72, 8: 0.71, 9: 0.70,
};

/** Item 4: one layer on a perforated tray. It falls no further after nine. @type {Object.<number,number>} */
export const GROUPING_TRAY_LAYER = {
  1: 1.00, 2: 0.88, 3: 0.82, 4: 0.77, 5: 0.75, 6: 0.73, 7: 0.73, 8: 0.72, 9: 0.72,
};

/** How the cables of a group lie. Bunched is the lowest, so it is what applies when nobody says. */
export const GROUP_ARRANGEMENTS = {
  bunched: { label: 'Bunched or in more than one layer', factors: GROUPING_BUNCHED },
  surface: { label: 'One layer on a wall, floor or solid tray', factors: GROUPING_SURFACE_LAYER },
  tray: { label: 'One layer on a perforated tray', factors: GROUPING_TRAY_LAYER },
};

/** The arrangements each method can have. Cables in one conduit are always a bunch, and method C lies on a surface. */
export const METHOD_ARRANGEMENTS = {
  B2: ['bunched'], C: ['bunched', 'surface'], E: ['bunched', 'surface', 'tray'], F: ['bunched', 'surface', 'tray'],
};

// ---------------------------------------------------------------------------
// Core lookup functions
// ---------------------------------------------------------------------------

/**
 * Look up base (un-derated) ampacity for a single circuit.
 *
 * @param {string} standard    — 'IEC_60364' | 'BS_7671' | 'AS_NZS_3008'
 * @param {string} method      — 'B2' | 'C' | 'E' | 'F'
 * @param {number} phases      — 2 (single-phase) | 3 (three-phase)
 * @param {string} material    — 'Cu' | 'Al'
 * @param {string} insulation  — 'PVC' | 'XLPE'
 * @param {number} sizeMm2     — nominal size in mm² (must be in CABLE_SIZES_MM2)
 * @returns {number} ampacity in amperes
 * @throws {Error} if any parameter is invalid or combination is not available
 */
export function lookupAmpacity(standard, method, phases, material, insulation, sizeMm2) {
  if (!STANDARDS[standard]) throw new Error(`Unknown standard: ${standard}`);
  if (!INSTALLATION_METHODS[method]) throw new Error(`Unknown installation method: ${method}`);
  if (phases !== 2 && phases !== 3) throw new Error('phases must be 2 (single-phase) or 3 (three-phase)');
  if (material !== 'Cu' && material !== 'Al') throw new Error('material must be Cu or Al');
  if (insulation !== 'PVC' && insulation !== 'XLPE') throw new Error('insulation must be PVC or XLPE');

  const idx = CABLE_SIZES_MM2.indexOf(sizeMm2);
  if (idx === -1) {
    throw new Error(
      `${sizeMm2} mm² is not a standard size. Valid sizes: ${CABLE_SIZES_MM2.join(', ')}`
    );
  }

  const table = standard === 'AS_NZS_3008' ? AMPACITY_ASNZS : AMPACITY_IEC;
  const amps = table[method]?.[phases]?.[material]?.[insulation]?.[idx];

  if (amps == null) {
    if (sizeMm2 < smallestSize(standard, method, material) && method === 'F' && standard !== 'AS_NZS_3008') {
      throw new Error(`Single-core cables in free air (method F) are not rated below 25 mm² (requested ${sizeMm2} mm²)`);
    }
    if (material === 'Al' && sizeMm2 < 16) {
      throw new Error(
        `Aluminium conductors are not rated below 16 mm² (requested ${sizeMm2} mm²)`
      );
    }
    throw new Error(
      `No ampacity data for ${standard} method ${method}, ` +
      `${phases}-phase, ${material}, ${insulation}, ${sizeMm2} mm²`
    );
  }
  return amps;
}

/** The smallest size the tables of a standard hold for a method and a material, mm². */
function smallestSize(standard, method, material) {
  if (method === 'F' && standard !== 'AS_NZS_3008') return 25;
  return material === 'Al' ? 16 : 1.5;
}

// ---------------------------------------------------------------------------
// Derating factor functions
// ---------------------------------------------------------------------------

/**
 * Return the ambient temperature correction factor for the given conditions.
 * Interpolates linearly between the two nearest tabulated temperatures.
 *
 * @param {string} standard   — 'IEC_60364' | 'BS_7671' | 'AS_NZS_3008'
 * @param {string} insulation — 'PVC' | 'XLPE'
 * @param {number} ambientTemp — °C
 * @returns {number} correction factor (1.0 at reference temperature)
 */
export function getTempCorrectionFactor(standard, insulation, ambientTemp) {
  if (!Number.isFinite(ambientTemp)) {
    throw new Error('ambientTemp must be a finite number in °C');
  }
  if (insulation !== 'PVC' && insulation !== 'XLPE') {
    throw new Error('insulation must be PVC or XLPE');
  }

  const table = standard === 'AS_NZS_3008'
    ? TEMP_CORRECTION_ASNZS[insulation]
    : TEMP_CORRECTION_IEC[insulation];

  const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
  const min = keys[0];
  const max = keys[keys.length - 1];

  if (ambientTemp < min || ambientTemp > max) {
    throw new Error(
      `Ambient temperature ${ambientTemp} °C is outside the tabulated range ` +
      `(${min}–${max} °C) for ${insulation} insulation under ${standard}`
    );
  }

  // Exact match
  if (table[ambientTemp] !== undefined) return table[ambientTemp];

  // Linear interpolation between adjacent tabulated values
  const lower = keys.filter(k => k <= ambientTemp).at(-1);
  const upper = keys.find(k => k > ambientTemp);
  const f = (ambientTemp - lower) / (upper - lower);
  return Math.round((table[lower] + f * (table[upper] - table[lower])) * 10000) / 10000;
}

/**
 * Return the grouping (bunching) derating factor.
 * An arrangement the method can't have (a perforated tray for cables on a wall, a layer inside
 * a conduit) is taken as bunched, the lowest. Between two counts of the table the factor is
 * interpolated, which is below the step the table itself takes. Beyond the last count it stays.
 *
 * @param {string} method    — installation method
 * @param {number} numGroups — number of circuits / cables grouped together (≥ 1)
 * @param {string} [arrangement] — 'bunched' (default) | 'surface' | 'tray'
 * @returns {number} grouping factor
 */
export function getGroupingFactor(method, numGroups, arrangement = 'bunched') {
  if (!Number.isFinite(numGroups) || numGroups < 1) {
    throw new Error('numGroups must be a positive integer');
  }
  const n = Math.floor(numGroups);
  if (!GROUP_ARRANGEMENTS[arrangement]) throw new Error(`Unknown cable arrangement: ${arrangement}`);
  const table = GROUP_ARRANGEMENTS[METHOD_ARRANGEMENTS[method]?.includes(arrangement) ? arrangement : 'bunched'].factors;
  const keys = Object.keys(table).map(Number).sort((a, b) => a - b);

  // Exact match
  if (table[n] !== undefined) return table[n];

  // For values between tabulated points, interpolate
  const lower = keys.filter(k => k <= n).at(-1);
  const upper = keys.find(k => k > n);
  if (upper === undefined) return table[keys.at(-1)]; // beyond table maximum

  const f = (n - lower) / (upper - lower);
  return Math.round((table[lower] + f * (table[upper] - table[lower])) * 10000) / 10000;
}

// ---------------------------------------------------------------------------
// Main sizing functions
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} SizingParams
 * @property {string} standard    — 'IEC_60364' | 'BS_7671' | 'AS_NZS_3008'
 * @property {string} method      — 'B2' | 'C' | 'E' | 'F'
 * @property {number} phases      — 2 | 3
 * @property {string} material    — 'Cu' | 'Al'
 * @property {string} insulation  — 'PVC' | 'XLPE'
 * @property {number} loadAmps    — design current in amperes (Ib)
 * @property {number} [ambientTemp] — ambient temperature in °C (defaults to standard reference)
 * @property {number} [numGroups]   — number of grouped circuits (default 1)
 * @property {string} [arrangement] — how the group lies: 'bunched' (default) | 'surface' | 'tray'
 */

/**
 * @typedef {Object} SizingResult
 * @property {number|null} size           — recommended size in mm² (null if load cannot be met)
 * @property {number|null} baseAmpacity   — table ampacity at reference conditions (A)
 * @property {number|null} correctedAmpacity — derated ampacity (A)
 * @property {number}      tempFactor     — ambient temperature correction factor
 * @property {number}      groupFactor    — grouping derating factor
 * @property {number}      totalFactor    — tempFactor × groupFactor
 * @property {string}      status         — 'PASS' | 'UNDERSIZED' | 'NO_SIZE_AVAILABLE'
 * @property {string}      recommendation — human-readable guidance
 * @property {Array<{sizeMm2:number,reason:string}>} skippedSizes — sizes omitted due to missing data
 */

/**
 * Select the minimum standard cable size that satisfies the design current
 * after applying ambient temperature and grouping derating factors.
 *
 * @param {SizingParams} params
 * @returns {SizingResult}
 */
export function sizeCable(params) {
  const {
    standard,
    method,
    phases,
    material,
    insulation,
    loadAmps,
  } = params;

  const ambientTemp = params.ambientTemp ?? STANDARDS[standard].refAmbient;
  const numGroups   = params.numGroups   ?? 1;

  if (!Number.isFinite(loadAmps) || loadAmps <= 0) {
    throw new Error('loadAmps must be a positive finite number');
  }

  const tempFactor  = getTempCorrectionFactor(standard, insulation, ambientTemp);
  const groupFactor = getGroupingFactor(method, numGroups, params.arrangement);
  const totalFactor = Math.round(tempFactor * groupFactor * 10000) / 10000;

  const minSize = smallestSize(standard, method, material);
  const candidateSizes = CABLE_SIZES_MM2.filter(s => s >= minSize);

  const skippedSizes = [];

  for (const sizeMm2 of candidateSizes) {
    let baseAmpacity;
    try {
      baseAmpacity = lookupAmpacity(standard, method, phases, material, insulation, sizeMm2);
    } catch (err) {
      skippedSizes.push({ sizeMm2, reason: err.message });
      continue; // skip sizes with no data for this combination
    }

    const correctedAmpacity = Math.round(baseAmpacity * totalFactor * 100) / 100;

    if (correctedAmpacity >= loadAmps) {
      const utilizationPct = Math.round((loadAmps / correctedAmpacity) * 1000) / 10;
      return {
        size:              sizeMm2,
        baseAmpacity,
        correctedAmpacity,
        tempFactor,
        groupFactor,
        totalFactor,
        status:           'PASS',
        recommendation:
          `Use ${sizeMm2} mm² ${material} ${insulation} cable. ` +
          `Derated ampacity ${correctedAmpacity} A ≥ design current ${loadAmps} A ` +
          `(${utilizationPct}% utilisation). ` +
          `Derating: temperature factor ${tempFactor} × grouping factor ${groupFactor} = ${totalFactor}.`,
        skippedSizes,
      };
    }
  }

  // No standard size is sufficient
  const largest = candidateSizes.at(-1);
  let largestBase, largestCorrected;
  try {
    largestBase = lookupAmpacity(standard, method, phases, material, insulation, largest);
    largestCorrected = Math.round(largestBase * totalFactor * 100) / 100;
  } catch {
    largestBase = null;
    largestCorrected = null;
  }

  return {
    size:              null,
    baseAmpacity:      largestBase,
    correctedAmpacity: largestCorrected,
    tempFactor,
    groupFactor,
    totalFactor,
    status:           'NO_SIZE_AVAILABLE',
    recommendation:
      `Design current ${loadAmps} A exceeds the derated ampacity of the ` +
      `largest standard ${material} ${insulation} cable ` +
      `(${largest} mm², ${largestCorrected} A derated). ` +
      `Consider parallel conductors, a different installation method, ` +
      `or a lower ambient temperature.`,
    skippedSizes,
  };
}

/**
 * Verify that a specific cable size is adequate for the given design current.
 *
 * @param {SizingParams & {size: number}} params — same as sizeCable but with explicit size
 * @returns {SizingResult}
 */
export function checkCableAdequacy(params) {
  const {
    standard,
    method,
    phases,
    material,
    insulation,
    loadAmps,
    size,
  } = params;

  if (!Number.isFinite(size) || !CABLE_SIZES_MM2.includes(size)) {
    throw new Error(
      `${size} mm² is not a standard size. Valid sizes: ${CABLE_SIZES_MM2.join(', ')}`
    );
  }
  if (!Number.isFinite(loadAmps) || loadAmps <= 0) {
    throw new Error('loadAmps must be a positive finite number');
  }

  const ambientTemp = params.ambientTemp ?? STANDARDS[standard].refAmbient;
  const numGroups   = params.numGroups   ?? 1;

  const tempFactor  = getTempCorrectionFactor(standard, insulation, ambientTemp);
  const groupFactor = getGroupingFactor(method, numGroups, params.arrangement);
  const totalFactor = Math.round(tempFactor * groupFactor * 10000) / 10000;

  const baseAmpacity      = lookupAmpacity(standard, method, phases, material, insulation, size);
  const correctedAmpacity = Math.round(baseAmpacity * totalFactor * 100) / 100;
  const passes            = correctedAmpacity >= loadAmps;
  const utilizationPct    = Math.round((loadAmps / correctedAmpacity) * 1000) / 10;

  let recommendation;
  if (passes) {
    recommendation =
      `${size} mm² ${material} ${insulation} cable is ADEQUATE. ` +
      `Derated ampacity ${correctedAmpacity} A ≥ design current ${loadAmps} A ` +
      `(${utilizationPct}% utilisation). ` +
      `Derating: temperature factor ${tempFactor} × grouping factor ${groupFactor} = ${totalFactor}.`;
  } else {
    recommendation =
      `${size} mm² ${material} ${insulation} cable is UNDERSIZED. ` +
      `Derated ampacity ${correctedAmpacity} A < design current ${loadAmps} A. ` +
      `Upsize the cable or improve installation conditions. ` +
      `Derating: temperature factor ${tempFactor} × grouping factor ${groupFactor} = ${totalFactor}.`;
  }

  return {
    size,
    baseAmpacity,
    correctedAmpacity,
    tempFactor,
    groupFactor,
    totalFactor,
    status:        passes ? 'PASS' : 'UNDERSIZED',
    recommendation,
  };
}

/**
 * What every listed size carries under the same conditions, smallest first. Sizes with no table value are left out.
 *
 * @param {SizingParams} params
 * @returns {Array<{ size: number, ampacity: number, passes: boolean }>}
 */
export function cableSizeLadder(params) {
  const { standard, method, phases, material, insulation, loadAmps } = params;
  const factor = Math.round(getTempCorrectionFactor(standard, insulation, params.ambientTemp ?? STANDARDS[standard].refAmbient)
    * getGroupingFactor(method, params.numGroups ?? 1, params.arrangement) * 10000) / 10000;
  return CABLE_SIZES_MM2.filter(size => size >= smallestSize(standard, method, material)).flatMap(size => {
    try {
      const ampacity = Math.round(lookupAmpacity(standard, method, phases, material, insulation, size) * factor * 100) / 100;
      return [{ size, ampacity, passes: ampacity >= loadAmps }];
    } catch {
      return [];
    }
  });
}
