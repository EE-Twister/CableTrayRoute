// The IEC table that sizing.js uses for code 'IEC'. No page offers that code; International Cable Sizing
// (analysis/intlCableSize.mjs) is the page for IEC cables. These are its values for 70 °C PVC cable
// clipped to a wall (method C), three loaded conductors, 30 °C air: IEC 60364-5-52 Table B.52.4.
// https://www.ti-soft.com/en/support/help/electricaldesign/standards/iec-60364-5-52/current-carrying-capacity/table_b_52_4
export const ampacity = {
  cu: {
    '16': {70: 76},
    '25': {70: 96},
    '35': {70: 119},
    '50': {70: 144},
    '70': {70: 184}
  },
  al: {
    '25': {70: 73},
    '35': {70: 90},
    '50': {70: 110},
    '70': {70: 140}
  }
};

// IEC 60364-5-52 Table B.52.14, PVC, 30 °C reference. sizing.js takes the next band up.
export const temperatureCorrection = {
  30: {70: 1},
  35: {70: 0.94},
  40: {70: 0.87},
  45: {70: 0.79},
  50: {70: 0.71},
  55: {70: 0.61},
  60: {70: 0.50}
};

// IEC 60364-5-52 Table B.52.17 item 1, bunched. The table counts circuits and sizing.js counts conductors.
// Up to three are one circuit; above that two are taken as a circuit, which is right for single-phase
// circuits and low for three-phase ones.
export const adjustmentFactors = [
  { max: 3, factor: 1 },
  { max: 4, factor: 0.8 },
  { max: 6, factor: 0.7 },
  { max: 8, factor: 0.65 },
  { max: 10, factor: 0.6 },
  { max: 12, factor: 0.57 },
  { max: 14, factor: 0.54 },
  { max: 16, factor: 0.52 },
  { max: 18, factor: 0.5 },
  { max: 24, factor: 0.45 },
  { max: 32, factor: 0.41 },
  { max: 40, factor: 0.38 }
];

export default { ampacity, temperatureCorrection, adjustmentFactors };
