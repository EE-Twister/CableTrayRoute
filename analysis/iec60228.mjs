// @ts-check
// Maximum DC resistance at 20 °C of IEC 60228 class 2 stranded conductors, in ohms per km (mΩ/m), by
// nominal cross-section in mm². A metric conductor's nominal area is defined by this resistance.

/** Copper conductor DC resistance at 20 °C in mΩ/m (IEC 60228 Table 1). @type {Record<string, number>} */
export const R20_CU = {
  1.5: 12.1, 2.5: 7.41, 4: 4.61, 6: 3.08, 10: 1.83, 16: 1.15, 25: 0.727,
  35: 0.524, 50: 0.387, 70: 0.268, 95: 0.193, 120: 0.153, 150: 0.124,
  185: 0.0991, 240: 0.0754, 300: 0.0601, 400: 0.0470, 500: 0.0366,
  630: 0.0283, 800: 0.0221, 1000: 0.0176,
};

/** Aluminium conductor DC resistance at 20 °C in mΩ/m (IEC 60228 Table 1). @type {Record<string, number>} */
export const R20_AL = {
  16: 1.91, 25: 1.20, 35: 0.868, 50: 0.641, 70: 0.443, 95: 0.320, 120: 0.253,
  150: 0.206, 185: 0.164, 240: 0.125, 300: 0.100, 400: 0.0778, 500: 0.0605,
  630: 0.0469, 800: 0.0367, 1000: 0.0291,
};
