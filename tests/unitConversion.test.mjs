/** The unit table and the text converter, against conversions worked out by hand from the exact definitions. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { UNITS, convert, kindOf, shownUnit } from '../src/units/unitTable.mjs';
import { convertLabel, convertText, headerUnit, importedMeasure } from '../src/units/unitText.mjs';

const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-6 + 1e-12, `${what}: ${actual}, expected ${expected}`);

describe('unit table', () => {
  it('converts by the exact definitions', () => {
    // 1 in = 25.4 mm, 1 ft = 12 in, 1 lb = 0.45359237 kg, 1 lbf = 0.45359237 x 9.80665 N.
    const cases = [
      [100, 'ft', 'm', 30.48], [12, 'in', 'mm', 304.8], [12, 'in', 'cm', 30.48], [1, 'mi', 'km', 1.609344],
      [10, 'ft2', 'm2', 0.9290304], // 10 x 0.3048^2
      [4, 'in2', 'mm2', 2580.64], // 4 x 25.4^2
      [35.3146667, 'ft3', 'm3', 1], // 1 / 0.3048^3 = 35.3146667
      [1, 'yd3', 'm3', 0.764554858], // 0.9144^3
      [100, 'gal', 'L', 378.5411784],
      [100, 'lb', 'kg', 45.359237], [100, 'lbf', 'N', 444.82216], [2, 'kip', 'kN', 8.8964432],
      [50, 'lb/ft', 'kg/m', 74.408197], // 50 x 0.45359237 / 0.3048
      [50, 'lbf/ft', 'N/m', 729.695147], // 74.408197 x 9.80665
      [20, 'psf', 'Pa', 957.60518], // 20 x 4.4482216 / 0.09290304
      [36, 'psi', 'kPa', 248.211261], // 36 x 6.89475729
      [57, 'lb/ft3', 'kg/m3', 913.053], // 57 x 16.0184634, the density of ice in the NESC
      [10, 'lbf-ft', 'N-m', 13.5581795],
      [115, 'mph', 'm/s', 51.4096], // 115 x 0.44704
      [115, 'mph', 'km/h', 185.07456],
      [1000, 'cfm', 'm3/h', 1699.01080],
      [104, 'degF', 'degC', 40], [-40, 'degF', 'degC', -40], [32, 'degF', 'degC', 0], [-10, 'degC', 'degF', 14],
      [18, 'degF-diff', 'degC-diff', 10],
      [10, 'W/ft', 'W/m', 32.8083990], [1, 'W/ft2', 'W/m2', 10.7639104], [3412.14163, 'BTU/h', 'W', 1000],
      [1.2, 'cal/cm2', 'J/cm2', 5.0208], // IEEE 1584 writes 1.2 cal/cm² as 5.0 J/cm²
      [30, 'fc', 'lx', 322.917313], [10000, 'ohm-cm', 'ohm-m', 100], [90, 'C-cm/W', 'K-m/W', 0.9],
      [0.1, 'ohm/kft', 'ohm/km', 0.3280840], [2, 'mA/ft2', 'mA/m2', 21.5278208], [10, 'mG', 'uT', 1],
      [3, '$/ft', '$/m', 9.84251969], [2.589988, '/mi2', '/km2', 1]
    ];
    cases.forEach(([value, from, to, expected]) => {
      near(convert(value, from, to), expected, `${value} ${from} in ${to}`);
      near(convert(expected, to, from), value, `${expected} ${to} in ${from}`);
    });
  });

  it('gives a typed metric value a clean base value', () => {
    assert.equal(convert(3.6576, 'm', 'ft'), 12);
    assert.equal(convert(304.8, 'mm', 'in'), 12);
  });

  it('pairs every unit with one of the same kind in the other system', () => {
    for (const [key, unit] of Object.entries(UNITS)) {
      if (unit.other === key) continue;
      assert.equal(kindOf(unit.other), kindOf(key), key);
      assert.notEqual(UNITS[unit.other].system, unit.system, key);
      near(convert(convert(7.3, key, unit.other), unit.other, key), 7.3, key);
    }
  });

  it('refuses to convert different kinds of thing', () => {
    assert.throws(() => convert(1, 'ft', 'kg'), /can't be converted/);
    assert.throws(() => convert(1, 'degF', 'degC-diff'), /can't be converted/);
    assert.throws(() => shownUnit('ft', 'metric', 'kg'), /can't stand for/);
    assert.throws(() => convert(1, 'AWG', 'mm'), /Unknown unit/);
  });

  it('shows the base unit in its own system and its partner in the other', () => {
    assert.equal(shownUnit('ft', 'imperial'), 'ft');
    assert.equal(shownUnit('ft', 'metric'), 'm');
    assert.equal(shownUnit('mph', 'metric', 'km/h'), 'km/h');
    assert.equal(shownUnit('mm', 'imperial'), 'in');
    assert.equal(shownUnit('mm', 'metric'), 'mm');
  });
});

describe('shown text', () => {
  const metric = (text, units, options) => convertText(text, units, 'metric', options);
  it('converts numbers that are followed by the unit, and leaves the rest', () => {
    assert.equal(metric('12.5 lbs/ft', 'lb/ft'), '18.6 kg/m');
    assert.equal(metric('Zone 3: 12 ft', 'ft'), 'Zone 3: 3.66 m');
    assert.equal(metric('lateral ≤ 40 ft, longitudinal ≤ 80 ft.', 'ft'), 'lateral ≤ 12.2 m, longitudinal ≤ 24.4 m.');
    assert.equal(metric('120 lb/ft² and 3 lb/ft and 7 lb', 'psf lb/ft lb'), '5746 Pa and 4.46 kg/m and 3.18 kg');
    assert.equal(metric('80 ft-lb', 'ft'), '80 ft-lb');
    assert.equal(metric('Height must be ≥ 0 ft.', 'ft'), 'Height must be ≥ 0 m.');
    assert.equal(metric('1 1/2"', 'in'), '38.1 mm');
    assert.equal(metric('-10 °F to 40 °F', 'degF'), '-23.3 °C to 4.4 °C');
  });
  it('shares the unit at the end of a range', () => {
    assert.equal(metric('Between 4 and 40 ft', 'ft'), 'Between 1.22 and 12.2 m');
    assert.equal(metric('18–36 in cover', 'in'), '457–914 mm cover');
    assert.equal(metric('Widths: 4, 6, 9, 12 inches.', 'in'), 'Widths: 102, 152, 229, 305 mm.');
    assert.equal(metric('A/B/C are 50/75/100 lbs/ft', 'lb/ft'), 'A/B/C are 74.4/112/149 kg/m');
    assert.equal(metric('Zone 3, 12 ft', 'ft'), 'Zone 3, 12 ft', 'it may not be a list, so it keeps its unit');
  });
  it('leaves a unit with no number alone in running text', () => {
    assert.equal(metric('Load (lb/ft)', 'lb/ft', { labels: false }), 'Load (lb/ft)');
    assert.equal(metric('Must be positive (ft).', 'ft'), 'Must be positive (m).');
  });
  it('knows "in" the word from "in" the unit', () => {
    assert.equal(metric('5 in the tray, 5 in wide, 6 in', 'in'), '5 in the tray, 127 mm wide, 152 mm');
    // 48 x 25.4 = 1219 mm, 60 x 25.4 = 1524 mm, 120 x 25.4 = 3048 mm = 10 ft
    assert.equal(metric('48 in W × 60 in D, 6 in depth', 'in'), '1219 mm W × 1524 mm D, 152 mm depth');
    assert.equal(metric('capped at 120 in (10 ft)', 'in ft'), 'capped at 3048 mm (3.05 m)');
    assert.equal(metric('4 in trade size; revision 3 in (draft)', 'in'), '4 in trade size; revision 3 in (draft)');
    assert.equal(metric('mark 6" from the end for 1" conduit', 'in'), 'mark 152 mm from the end for 1" conduit');
  });
  it('does not convert a value twice when units are nested', () => {
    assert.equal(metric('10 ft at 10 lb/ft', 'ft lb/ft'), '3.05 m at 14.9 kg/m');
  });
  it('leaves text in base units alone', () => {
    assert.equal(convertText('12 ft', 'ft', 'imperial'), '12 ft');
    assert.equal(convertText('300 mm', 'mm', 'metric'), '300 mm');
    // The quote after a tag is not an inch mark.
    assert.equal(convertText('Cable "CBL-101" is 12 in long', 'in', 'metric'), 'Cable "CBL-101" is 305 mm long');
    assert.equal(convertText('300 mm', 'mm', 'imperial'), '11.8 in');
  });
  it('converts a bare number only when asked', () => {
    assert.equal(metric('0.50', 'in'), '0.50');
    assert.equal(metric('0.50', 'in', { bare: true }), '12.7');
    assert.equal(metric('over 5.3', 'lb/ft', { bare: true }), 'over 7.89');
    assert.equal(metric('—', 'in', { bare: true }), '—');
  });
  it('reads a spreadsheet column in the unit its heading names', () => {
    assert.equal(headerUnit('Length (m)', 'ft'), 'm');
    assert.equal(headerUnit('Inside Width (mm)', 'in'), 'mm');
    assert.equal(headerUnit('Length', 'ft'), '');
    assert.equal(importedMeasure('Length (m)', '30.48', 'ft'), 100);
    assert.equal(importedMeasure('Length (ft)', '30.48', 'ft'), '30.48');
    assert.equal(importedMeasure('Length', 95, 'ft'), 95);
    assert.equal(importedMeasure('Length (m)', '', 'ft'), '');
    assert.equal(importedMeasure('Notes (m)', '12', undefined), '12');
  });
  it('changes the unit in a label, and says when it is not there', () => {
    assert.equal(convertLabel('Span (ft)', 'ft', 'm'), 'Span (m)');
    assert.equal(convertLabel('Depth (in, 0 = none)', 'in', 'mm'), 'Depth (mm, 0 = none)');
    assert.equal(convertLabel(' V (mph) ', 'mph', 'm/s'), ' V (m/s) ');
    assert.equal(convertLabel('Left in place', 'in', 'mm'), null);
    assert.equal(convertLabel('Load (lb/ft)', 'ft', 'm'), null);
    assert.equal(convertLabel('Span', 'ft', 'm'), null);
  });
});
