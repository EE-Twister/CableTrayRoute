import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sizeConductor } from '../sizing.js';
import { applyCableSizingHighlight } from '../src/cable-schedule/sizingHighlight.js';

describe('sizeConductor parallel minimum (NEC 310.10(G)(1))', () => {
  it('does not recommend a conductor smaller than 1/0 AWG for parallel sets', () => {
    // 40 A over two sets is 25 A per set: #10 would carry it, but parallel
    // conductors must be 1/0 AWG or larger.
    const r = sizeConductor({ current: 40, voltage: 480, phases: 3 }, { parallel_count: 2 });
    assert.equal(r.size, '1/0 AWG');
    assert.equal(r.report.governingRule, 'NEC 310.10(G)(1)');
    assert.equal(r.violation, null);
  });

  it('leaves single-set sizing unchanged', () => {
    const r = sizeConductor({ current: 40, voltage: 480, phases: 3 }, {});
    assert.equal(r.size, '#6 AWG');
  });
});

describe('sizeConductor conductor protection (NEC 240.4)', () => {
  it('sizes the conductor for a stated OCPD larger than the load needs (240.4(B))', () => {
    // 40 A load on a 100 A device, 60 C terminals (100 A or less): #6 (55 A)
    // carries 50 A but may only take a 60 A device. #3 is 85 A -> 90 A device;
    // #2 is 95 A -> 100 A device.
    const r = sizeConductor({ current: 40, voltage: 480, phases: 3 }, { ocpd_rating: 100 });
    assert.equal(r.size, '#2 AWG');
    assert.equal(r.ampacity, 95);
    assert.equal(r.report.ocpdRating, 100);
    assert.equal(r.report.ocpdSource, 'stated');
    assert.equal(r.report.governingRule, 'NEC 240.4(B)');
  });

  it('accepts the next standard rating above a non-standard ampacity', () => {
    // 75 C terminals: #3 is 100 A, exactly the 100 A device.
    const r = sizeConductor({ current: 40, voltage: 480, phases: 3 }, { ocpd_rating: 100, terminal_rating: 75 });
    assert.equal(r.size, '#3 AWG');
    // #4 (85 A) may take a 90 A device, which protects it on a 90 A OCPD.
    const r90 = sizeConductor({ current: 40, voltage: 480, phases: 3 }, { ocpd_rating: 90, terminal_rating: 75 });
    assert.equal(r90.size, '#4 AWG');
  });

  it('applies the 240.4(D) small-conductor caps to a stated OCPD', () => {
    // 14 A load needs 17.5 A: #14 (20 A at 75 C) carries it, but #14 Cu is
    // limited to 15 A and #12 Cu to 20 A; a 30 A device needs #10.
    const r = sizeConductor({ current: 14, voltage: 120, phases: 1 }, { ocpd_rating: 30, terminal_rating: 75 });
    assert.equal(r.size, '#10 AWG');
    assert.equal(r.report.governingRule, 'NEC 240.4(D)');
    // #12 Cu is limited to 20 A, so a 25 A device needs #10 as well.
    const r25 = sizeConductor({ current: 19, voltage: 120, phases: 1 }, { ocpd_rating: 25, terminal_rating: 75 });
    assert.equal(r25.size, '#10 AWG');
  });

  it('applies the 240.4(D) caps to the implied OCPD when none is stated', () => {
    // 16 A load: 20 A needs at least a 20 A device, which #14 Cu (15 A max) may not take.
    const r = sizeConductor({ current: 16, voltage: 120, phases: 1 }, { terminal_rating: 75 });
    assert.equal(r.size, '#12 AWG');
    assert.equal(r.report.ocpdRating, 20);
    assert.equal(r.report.ocpdSource, 'implied');
    // #12 Al is limited to 15 A, so aluminum needs #10 (25 A max).
    const al = sizeConductor({ current: 16, voltage: 120, phases: 1 }, { terminal_rating: 75, material: 'al' });
    assert.equal(al.size, '#10 AWG');
  });

  it('reads an OCPD written with its unit', () => {
    const r = sizeConductor({ current: 40, voltage: 480, phases: 3 }, { ocpd_rating: '100 A' });
    assert.equal(r.size, '#2 AWG');
  });

  it('requires the ampacity to reach an OCPD above 800 A (240.4(C))', () => {
    // 700 A over two sets on a 1000 A device, 75 C: 750 kcmil is 2 x 475 = 950 A,
    // which 240.4(B) would allow on a 1000 A device but 240.4(C) does not.
    const r = sizeConductor({ current: 700, voltage: 480, phases: 3 }, { ocpd_rating: 1000, parallel_count: 2, terminal_rating: 75 });
    assert.equal(r.size, '1000 kcmil');
    assert.equal(r.report.governingRule, 'NEC 240.4(C)');
  });

  it('names the protection rule when no size can be protected', () => {
    const r = sizeConductor({ current: 40, voltage: 480, phases: 3 }, { ocpd_rating: 6000 });
    assert.equal(r.size, null);
    assert.match(r.violation, /NEC 240\.4\(C\).*6000 A OCPD/);
  });
});

describe('Cable Schedule sizing highlight', () => {
  function highlight(row) {
    const field = value => ({
      value,
      classList: { names: new Set(), toggle(name, on) { if (on) this.names.add(name); else this.names.delete(name); } }
    });
    const fields = {
      conductor_size: field(row.conductor_size),
      conductor_material: field('cu'),
      insulation_rating: field('90'),
      est_load: field(String(row.est_load)),
      operating_voltage: field('480'),
      length: field('100'),
      conductors: field('3'),
      ambient_temp: field('30'),
      calc_ampacity: field(''),
      voltage_drop_pct: field(''),
      sizing_warning: field(''),
      code_reference: field('')
    };
    const tr = { querySelector: selector => fields[selector.match(/name="(.*)"/)[1]] };
    const tbody = { querySelectorAll: () => [tr], rows: [tr] };
    applyCableSizingHighlight({ tbody, table: { getRowData: () => ({ tag: 'C-1' }) }, tableData: [{ tag: 'C-1', ...row }] });
    return { warning: fields.sizing_warning.value, flagged: fields.conductor_size.classList.names.has('sizing-violation') };
  }

  it('flags an installed conductor the OCPD does not protect', () => {
    assert.deepEqual(highlight({ conductor_size: '#6 AWG', est_load: 40, ocpd_rating: 100 }), { warning: 'Requires #2 AWG', flagged: true });
    assert.deepEqual(highlight({ conductor_size: '#2 AWG', est_load: 40, ocpd_rating: 100 }), { warning: '', flagged: false });
  });

  it('flags parallel sets smaller than 1/0 AWG', () => {
    assert.deepEqual(highlight({ conductor_size: '#10 AWG', est_load: 40, parallel_count: 2 }), { warning: 'Requires 1/0 AWG', flagged: true });
  });
});
