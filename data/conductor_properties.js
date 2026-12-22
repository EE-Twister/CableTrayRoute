// Conductor properties by size. area_cm is circular mils; rdc_cu and rdc_al are DC resistance in ohms
// per metre at 20 °C; insulation_thickness is a typical 600 V value in inches for rows that enter none.
//
// Resistance is NEC Chapter 9, Table 8 (stranded, uncoated copper and aluminum, ohms per 1000 ft at 75 °C)
// brought back to 20 °C with the coefficients the ampacity models use (0.00393 copper, 0.00403 aluminum), so
// those models return the table's own 75 °C value: 1000 kcmil copper 0.0129, aluminum 0.0212.
// Table 8 starts at 18 AWG; 22 and 20 AWG are resistivity over area.
// Values checked against https://www.lorisweb.com/CMGT235/DIS26/Chapter%209%20NEC%202017.pdf and
// https://wire-size-calc.pages.dev/nec-tables (14 AWG to 500 kcmil).
// The insulation of 300, 400 and 600 kcmil is interpolated between the neighboring rows.
// data/conductor_properties.json holds the same rows; tests/conductorSizes.test.mjs keeps the two in step.
export default {
  "#1 AWG": {"area_cm": 83690, "rdc_cu": 0.0004154, "rdc_al": 0.0006795, "insulation_thickness": 0.055},
  "#2 AWG": {"area_cm": 66360, "rdc_cu": 0.0005234, "rdc_al": 0.0008567, "insulation_thickness": 0.05},
  "#3 AWG": {"area_cm": 52620, "rdc_cu": 0.0006609, "rdc_al": 0.001082, "insulation_thickness": 0.05},
  "#4 AWG": {"area_cm": 41740, "rdc_cu": 0.0008309, "rdc_al": 0.001364, "insulation_thickness": 0.045},
  "#6 AWG": {"area_cm": 26240, "rdc_cu": 0.001325, "rdc_al": 0.00217, "insulation_thickness": 0.04},
  "#8 AWG": {"area_cm": 16510, "rdc_cu": 0.002099, "rdc_al": 0.003438, "insulation_thickness": 0.035},
  "#10 AWG": {"area_cm": 10380, "rdc_cu": 0.003345, "rdc_al": 0.005479, "insulation_thickness": 0.03},
  "#12 AWG": {"area_cm": 6530, "rdc_cu": 0.005341, "rdc_al": 0.008728, "insulation_thickness": 0.025},
  "#14 AWG": {"area_cm": 4107, "rdc_cu": 0.008471, "rdc_al": 0.01388, "insulation_thickness": 0.025},
  "#16 AWG": {"area_cm": 2583, "rdc_cu": 0.01346, "rdc_al": 0.02205, "insulation_thickness": 0.02},
  "#18 AWG": {"area_cm": 1624, "rdc_cu": 0.02145, "rdc_al": 0.03518, "insulation_thickness": 0.02},
  "#20 AWG": {"area_cm": 1020, "rdc_cu": 0.03336, "rdc_al": 0.05469, "insulation_thickness": 0.015},
  "#22 AWG": {"area_cm": 642, "rdc_cu": 0.053, "rdc_al": 0.08689, "insulation_thickness": 0.015},
  "250 kcmil": {"area_cm": 250000, "rdc_cu": 0.0001389, "rdc_al": 0.0002275, "insulation_thickness": 0.08},
  "300 kcmil": {"area_cm": 300000, "rdc_cu": 0.0001157, "rdc_al": 0.0001899, "insulation_thickness": 0.085},
  "350 kcmil": {"area_cm": 350000, "rdc_cu": 0.00009901, "rdc_al": 0.0001625, "insulation_thickness": 0.09},
  "400 kcmil": {"area_cm": 400000, "rdc_cu": 0.0000866, "rdc_al": 0.0001421, "insulation_thickness": 0.092},
  "500 kcmil": {"area_cm": 500000, "rdc_cu": 0.0000696, "rdc_al": 0.0001139, "insulation_thickness": 0.095},
  "600 kcmil": {"area_cm": 600000, "rdc_cu": 0.00005773, "rdc_al": 0.0000948, "insulation_thickness": 0.099},
  "750 kcmil": {"area_cm": 750000, "rdc_cu": 0.00004613, "rdc_al": 0.00007573, "insulation_thickness": 0.105},
  "1000 kcmil": {"area_cm": 1000000, "rdc_cu": 0.0000348, "rdc_al": 0.00005693, "insulation_thickness": 0.11},
  "1/0 AWG": {"area_cm": 105600, "rdc_cu": 0.0003291, "rdc_al": 0.0005398, "insulation_thickness": 0.055},
  "2/0 AWG": {"area_cm": 133100, "rdc_cu": 0.0002609, "rdc_al": 0.000427, "insulation_thickness": 0.06},
  "3/0 AWG": {"area_cm": 167800, "rdc_cu": 0.0002066, "rdc_al": 0.0003384, "insulation_thickness": 0.07},
  "4/0 AWG": {"area_cm": 211600, "rdc_cu": 0.000164, "rdc_al": 0.0002686, "insulation_thickness": 0.075}
};
