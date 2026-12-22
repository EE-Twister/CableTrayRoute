import assert from 'assert';
import { parseRevit } from '../src/importers/revit.mjs';
import { exportToIFC4 } from '../src/exporters/ifc4.mjs';
import { exportRevit } from '../exporters/revit.mjs';
import { buildIFC } from '../bimExport.mjs';

function describe(name, fn) {
  console.log(name);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log('  \u2713', name);
  } catch (err) {
    console.error('  \u2717', name, err.message || err);
    process.exitCode = 1;
  }
}

describe('parseRevit - JSON object input', () => {
  it('parses trays with standard field names', () => {
    const result = parseRevit({
      trays: [{ id: 'T1', start_x: 0, start_y: 0, start_z: 0, end_x: 10, end_y: 0, end_z: 0, width: 300, height: 100, material: 'Aluminum' }],
      conduits: []
    });
    assert.strictEqual(result.trays.length, 1);
    assert.strictEqual(result.trays[0].id, 'T1');
    assert.strictEqual(result.trays[0].start_x, 0);
    assert.strictEqual(result.trays[0].end_x, 10);
    assert.strictEqual(result.trays[0].width, 300);
    assert.strictEqual(result.trays[0].height, 100);
    assert.strictEqual(result.trays[0].material, 'Aluminum');
  });

  it('retains a source BIM GUID for coordination reconciliation', () => {
    const result = parseRevit({ trays: [{ id: 'T-GUID', GlobalId: 'IFC-GUID-01' }] });
    assert.strictEqual(result.trays[0].bim_guid, 'IFC-GUID-01');
  });

  it('falls back to Trays field name', () => {
    const result = parseRevit({ Trays: [{ id: 'T2' }] });
    assert.strictEqual(result.trays.length, 1);
    assert.strictEqual(result.trays[0].id, 'T2');
  });

  it('falls back to cableTrays field name', () => {
    const result = parseRevit({ cableTrays: [{ id: 'T3' }] });
    assert.strictEqual(result.trays.length, 1);
  });

  it('falls back to CableTrays field name', () => {
    const result = parseRevit({ CableTrays: [{ TrayID: 'T4' }] });
    assert.strictEqual(result.trays.length, 1);
    assert.strictEqual(result.trays[0].id, 'T4');
  });

  it('parses conduits with standard field names', () => {
    const result = parseRevit({
      trays: [],
      conduits: [{ conduit_id: 'C1', type: 'EMT', material: 'Steel', trade_size: '1"', start_x: 0, end_x: 5 }]
    });
    assert.strictEqual(result.conduits.length, 1);
    assert.strictEqual(result.conduits[0].conduit_id, 'C1');
    assert.strictEqual(result.conduits[0].type, 'EMT');
    assert.strictEqual(result.conduits[0].trade_size, '1"');
    assert.strictEqual(result.conduits[0].material, 'Steel');
    assert.strictEqual(result.conduits[0].start_x, 0);
    assert.strictEqual(result.conduits[0].end_x, 5);
  });

  it('falls back to Conduits field name', () => {
    const result = parseRevit({ Conduits: [{ id: 'C2' }] });
    assert.strictEqual(result.conduits.length, 1);
  });

  it('falls back to cableConduits field name', () => {
    const result = parseRevit({ cableConduits: [{ id: 'C3' }] });
    assert.strictEqual(result.conduits.length, 1);
  });

  it('falls back to ConduitSegments field name', () => {
    const result = parseRevit({ ConduitSegments: [{ id: 'C4' }] });
    assert.strictEqual(result.conduits.length, 1);
  });

  it('returns empty arrays when no recognized field names present', () => {
    const result = parseRevit({ someRandomField: [{ id: 'X' }] });
    assert.deepStrictEqual(result.trays, []);
    assert.deepStrictEqual(result.conduits, []);
  });

  it('returns empty arrays for null input', () => {
    const result = parseRevit(null);
    assert.deepStrictEqual(result.trays, []);
    assert.deepStrictEqual(result.conduits, []);
  });

  it('returns empty arrays for non-object input', () => {
    const result = parseRevit(42);
    assert.deepStrictEqual(result.trays, []);
    assert.deepStrictEqual(result.conduits, []);
  });
});

describe('exportRevit - raceway material', () => {
  it('exports tray and conduit material fields', () => {
    const result = exportRevit({
      trays: [{ tray_id: 'T-AL', material: 'Aluminum' }],
      conduits: [{ conduit_id: 'C-PVC', material: 'PVC' }],
    });
    assert.strictEqual(result.trays[0].Material, 'Aluminum');
    assert.strictEqual(result.trays[0]._ctr.material, 'Aluminum');
    assert.strictEqual(result.conduits[0].Material, 'PVC');
    assert.strictEqual(result.conduits[0]._ctr.material, 'PVC');
  });

  it('exports governed catalog metadata for BIM shared parameters', () => {
    const result = exportRevit({
      trays: [{
        tray_id: 'T-CAT',
        manufacturer: 'Eaton B-Line',
        catalogNumber: 'BL-VCT-12-4',
        approved_part: true,
        catalog_source: 'Approved list',
        catalog_last_verified: '2026-05-22',
        datasheet_url: 'https://example.com/bl-vct-12-4'
      }],
      conduits: [],
      cables: [{
        tag: 'CBL-1',
        manufacturer: 'Prysmian',
        catalog_number: 'XHHW-500',
        approved_part: false
      }]
    });
    assert.strictEqual(result.trays[0].Manufacturer, 'Eaton B-Line');
    assert.strictEqual(result.trays[0].CatalogNumber, 'BL-VCT-12-4');
    assert.strictEqual(result.trays[0].ApprovedPart, true);
    assert.strictEqual(result.trays[0].CatalogLastVerified, '2026-05-22');
    assert.strictEqual(result.trays[0]._ctr.catalog.source, 'Approved list');
    assert.strictEqual(result.cables[0].Manufacturer, 'Prysmian');
    assert.strictEqual(result.cables[0].CatalogNumber, 'XHHW-500');
    assert.strictEqual(result.cables[0].ApprovalStatus, 'unreviewed');
  });

  it('exports string false catalog approvals as unapproved BIM fields', () => {
    const result = exportRevit({
      trays: [{
        tray_id: 'T-REJECTED',
        manufacturer: 'Eaton B-Line',
        catalogNumber: 'BL-VCT-12-4-R',
        approved_part: 'false',
        approval_status: 'rejected'
      }],
      conduits: [],
      cables: []
    });
    assert.strictEqual(result.trays[0].ApprovedPart, false);
    assert.strictEqual(result.trays[0].ApprovalStatus, 'rejected');
  });
});

describe('parseRevit - JSON string input', () => {
  it('parses a valid JSON string', () => {
    const input = JSON.stringify({ trays: [{ id: 'T5', start_x: 1, end_x: 2 }], conduits: [] });
    const result = parseRevit(input);
    assert.strictEqual(result.trays.length, 1);
    assert.strictEqual(result.trays[0].id, 'T5');
    assert.strictEqual(result.trays[0].start_x, 1);
  });

  it('falls back to IFC parsing for non-JSON strings', () => {
    // A string that fails JSON.parse but is valid IFC-like text
    const result = parseRevit('not json at all');
    assert.ok(Array.isArray(result.trays));
    assert.ok(Array.isArray(result.conduits));
  });
});

describe('parseRevit - tray coordinate normalization', () => {
  it('uses sx/sy/sz fallback field names', () => {
    const result = parseRevit({ trays: [{ sx: 1, sy: 2, sz: 3, ex: 4, ey: 5, ez: 6 }] });
    assert.strictEqual(result.trays[0].start_x, 1);
    assert.strictEqual(result.trays[0].start_y, 2);
    assert.strictEqual(result.trays[0].start_z, 3);
    assert.strictEqual(result.trays[0].end_x, 4);
    assert.strictEqual(result.trays[0].end_y, 5);
    assert.strictEqual(result.trays[0].end_z, 6);
  });

  it('uses x1/y1/z1 fallback field names', () => {
    const result = parseRevit({ trays: [{ x1: 10, y1: 20, z1: 30, x2: 40, y2: 50, z2: 60 }] });
    assert.strictEqual(result.trays[0].start_x, 10);
    assert.strictEqual(result.trays[0].start_y, 20);
    assert.strictEqual(result.trays[0].end_x, 40);
  });

  it('uses StartX/EndX uppercase fallback field names', () => {
    const result = parseRevit({ trays: [{ StartX: 7, StartY: 8, StartZ: 9, EndX: 17, EndY: 18, EndZ: 19 }] });
    assert.strictEqual(result.trays[0].start_x, 7);
    assert.strictEqual(result.trays[0].end_x, 17);
  });

  it('uses nested start/end object as fallback', () => {
    const result = parseRevit({ trays: [{ start: { x: 5, y: 6, z: 7 }, end: { x: 15, y: 16, z: 17 } }] });
    assert.strictEqual(result.trays[0].start_x, 5);
    assert.strictEqual(result.trays[0].start_y, 6);
    assert.strictEqual(result.trays[0].end_x, 15);
  });

  it('returns undefined (not 0) for missing numeric coordinate fields', () => {
    const result = parseRevit({ trays: [{ id: 'T-empty' }] });
    assert.strictEqual(result.trays[0].start_x, undefined);
    assert.strictEqual(result.trays[0].end_x, undefined);
    assert.strictEqual(result.trays[0].width, undefined);
  });

  it('returns undefined for non-finite coordinate values', () => {
    const result = parseRevit({ trays: [{ start_x: 'not-a-number', end_x: null }] });
    assert.strictEqual(result.trays[0].start_x, undefined);
    assert.strictEqual(result.trays[0].end_x, undefined);
  });

  it('resolves tray ID from tag field', () => {
    assert.strictEqual(parseRevit({ trays: [{ tag: 'TAG1' }] }).trays[0].id, 'TAG1');
  });

  it('resolves tray ID from tray_id field', () => {
    assert.strictEqual(parseRevit({ trays: [{ tray_id: 'TID1' }] }).trays[0].id, 'TID1');
  });

  it('resolves tray ID from name field', () => {
    assert.strictEqual(parseRevit({ trays: [{ name: 'NAME1' }] }).trays[0].id, 'NAME1');
  });

  it('resolves tray ID from Tag field', () => {
    assert.strictEqual(parseRevit({ trays: [{ Tag: 'TAG2' }] }).trays[0].id, 'TAG2');
  });

  it('returns empty string when no ID field is present', () => {
    assert.strictEqual(parseRevit({ trays: [{}] }).trays[0].id, '');
  });
});

describe('parseRevit - conduit normalization', () => {
  it('uses sx/sy fallback coordinates', () => {
    const result = parseRevit({ conduits: [{ sx: 2, sy: 3, ex: 12, ey: 13 }] });
    assert.strictEqual(result.conduits[0].start_x, 2);
    assert.strictEqual(result.conduits[0].end_x, 12);
  });

  it('uses nested start/end object for conduit coordinates', () => {
    const result = parseRevit({ conduits: [{ start: { x: 1, y: 2, z: 3 }, end: { x: 4, y: 5, z: 6 } }] });
    assert.strictEqual(result.conduits[0].start_x, 1);
    assert.strictEqual(result.conduits[0].end_z, 6);
  });

  it('resolves conduit_id from id fallback', () => {
    assert.strictEqual(parseRevit({ conduits: [{ id: 'CID1' }] }).conduits[0].conduit_id, 'CID1');
  });

  it('resolves conduit_id from ConduitID fallback', () => {
    assert.strictEqual(parseRevit({ conduits: [{ ConduitID: 'COND1' }] }).conduits[0].conduit_id, 'COND1');
  });

  it('resolves trade_size from tradeSize/size/TradeSize fallbacks', () => {
    assert.strictEqual(parseRevit({ conduits: [{ tradeSize: '2"' }] }).conduits[0].trade_size, '2"');
    assert.strictEqual(parseRevit({ conduits: [{ size: '3"' }] }).conduits[0].trade_size, '3"');
    assert.strictEqual(parseRevit({ conduits: [{ TradeSize: '4"' }] }).conduits[0].trade_size, '4"');
  });

  it('reads capacity from fill fallback', () => {
    const result = parseRevit({ conduits: [{ fill: 0.4 }] });
    assert.strictEqual(result.conduits[0].capacity, 0.4);
  });
});

describe('parseRevit - non-raceway coordination objects', () => {
  it('normalizes equipment and support metadata from a Revit JSON export', () => {
    const result = parseRevit({
      ElectricalEquipment: [{ id: 'MCC-1', GlobalId: 'EQ-GUID-1', Family: 'MCC', Manufacturer: 'Contoso', Model: 'M-400', location: { x: 10, y: 20, z: 0 } }],
      Hangers: [{ id: 'HGR-1', GlobalId: 'SUP-GUID-1', Type: 'Trapeze', HostId: 'TR-1', X: 12, Y: 2, Z: 8 }]
    });
    assert.strictEqual(result.equipment[0].bim_guid, 'EQ-GUID-1');
    assert.strictEqual(result.equipment[0].family, 'MCC');
    assert.strictEqual(result.equipment[0].x, 10);
    assert.strictEqual(result.supports[0].supportType, 'Trapeze');
    assert.strictEqual(result.supports[0].hostId, 'TR-1');
    assert.strictEqual(result.supports[0].z, 8);
  });
});

describe('parseRevit - IFC STEP input', () => {
  // The regex: /#\d+=IFC([^;]*?)SEGMENT[^;]*?IFCPOLYLINE\(\(([^)]+)\),\(([^)]+)\)\)/gi
  // A minimal matching string: #N=IFCCABLECARRIERSEGMENTIFCPOLYLINE((x,y,z),(x,y,z))

  it('parses CABLECARRIER entity as a tray', () => {
    const ifc = '#1=IFCCABLECARRIERSEGMENTIFCPOLYLINE((0.0,1.0,2.0),(10.0,1.0,2.0))';
    const result = parseRevit(ifc);
    assert.strictEqual(result.trays.length, 1);
    assert.strictEqual(result.conduits.length, 0);
    assert.strictEqual(result.trays[0].start_x, 0.0);
    assert.strictEqual(result.trays[0].start_y, 1.0);
    assert.strictEqual(result.trays[0].start_z, 2.0);
    assert.strictEqual(result.trays[0].end_x, 10.0);
  });

  it('parses non-CABLECARRIER entity as a conduit', () => {
    const ifc = '#2=IFCCONDUITSEGMENTIFCPOLYLINE((5.0,3.0,1.0),(15.0,3.0,1.0))';
    const result = parseRevit(ifc);
    assert.strictEqual(result.trays.length, 0);
    assert.strictEqual(result.conduits.length, 1);
    assert.strictEqual(result.conduits[0].start_x, 5.0);
    assert.strictEqual(result.conduits[0].end_x, 15.0);
  });

  it('assigns sequential SEG-N IDs to parsed entities', () => {
    const ifc = [
      '#1=IFCCABLECARRIERSEGMENTIFCPOLYLINE((0,0,0),(1,0,0))',
      '#2=IFCCONDUITSEGMENTIFCPOLYLINE((2,0,0),(3,0,0))',
      '#3=IFCCABLECARRIERSEGMENTIFCPOLYLINE((4,0,0),(5,0,0))'
    ].join('\n');
    const result = parseRevit(ifc);
    assert.strictEqual(result.trays[0].id, 'SEG-0');
    assert.strictEqual(result.conduits[0].id, 'SEG-1');
    assert.strictEqual(result.trays[1].id, 'SEG-2');
  });

  it('returns empty arrays for IFC text with no matching segment entities', () => {
    const result = parseRevit('ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(...);\nENDSEC;');
    assert.deepStrictEqual(result.trays, []);
    assert.deepStrictEqual(result.conduits, []);
  });

  it('handles mixed tray and conduit segments', () => {
    const ifc = [
      '#10=IFCCABLECARRIERSEGMENTIFCPOLYLINE((0,0,0),(10,0,0))',
      '#11=IFCCONDUITSEGMENTIFCPOLYLINE((0,5,0),(0,15,0))',
      '#12=IFCCABLECARRIERSEGMENTIFCPOLYLINE((0,10,0),(10,10,0))'
    ].join('\n');
    const result = parseRevit(ifc);
    assert.strictEqual(result.trays.length, 2);
    assert.strictEqual(result.conduits.length, 1);
  });
});

// ---------------------------------------------------------------------------
describe('parseRevit - IFC length units and types', () => {
  const file = (unit, type = 'CABLETRAYSEGMENT') => `ISO-10303-21;
#1=${unit}
#2=IFCCARTESIANPOINT((0.,0.,3048.));
#3=IFCCARTESIANPOINT((6096.,0.,3048.));
#4=IFCPOLYLINE((#2,#3));
#5=IFCCABLECARRIERSEGMENT('0GUID',$,'TR-9',$,$,#6,#7,$,.${type}.);`;
  it('reads millimetres and metres into feet', () => {
    // 6096 mm / 304.8 = 20 ft and 3048 mm = 10 ft. In a file in metres, 3048 m / 0.3048 = 10000 ft.
    const [mm] = parseRevit(file('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);')).trays;
    assert.deepStrictEqual([mm.start_z, mm.end_x], [10, 20]);
    const [m] = parseRevit(file('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);')).trays;
    assert.deepStrictEqual([m.start_z, m.end_x], [10000, 20000]);
  });
  it('keeps feet, reads inches, and takes a file without a unit as feet', () => {
    const endX = unit => parseRevit(file(unit)).trays[0].end_x;
    const metre = 'IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);';
    assert.strictEqual(endX(`IFCCONVERSIONBASEDUNIT(#9,.LENGTHUNIT.,'FOOT',#8);\n#8=${metre}`), 6096);
    assert.strictEqual(endX(`IFCCONVERSIONBASEDUNIT(#9,.LENGTHUNIT.,'INCH',#8);\n#8=${metre}`), 508); // 6096 / 12
    assert.strictEqual(endX('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);'), 6096);
  });
  it('reads the IFC4 segment types: a cable tray and a ladder are trays, a conduit is not', () => {
    const kinds = ['CABLETRAYSEGMENT', 'CABLELADDERSEGMENT', 'CONDUITSEGMENT']
      .map(type => { const { trays, conduits } = parseRevit(file('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);', type)); return [trays.length, conduits.length]; });
    assert.deepStrictEqual(kinds, [[1, 0], [1, 0], [0, 1]]);
  });
});

describe('exportToIFC4 — output content', () => {
  it('produces a valid ISO-10303-21 header', () => {
    const step = exportToIFC4({ trays: [], conduits: [] });
    assert.ok(step.startsWith('ISO-10303-21;'));
    assert.ok(step.includes('FILE_SCHEMA((\'IFC4\'));'));
    assert.ok(step.includes('END-ISO-10303-21;'));
  });

  it('includes IFCCABLECARRIERSEGMENT for each tray', () => {
    const step = exportToIFC4({
      trays: [{ id: 'TR-1', start_x: 0, start_y: 0, start_z: 0, end_x: 5, end_y: 0, end_z: 0 }],
      conduits: []
    });
    assert.ok(step.includes('IFCCABLECARRIERSEGMENT'), 'must contain IFCCABLECARRIERSEGMENT');
    assert.ok(step.includes("'TR-1'"), 'must embed tray id');
    assert.ok(step.includes('.CABLETRAYSEGMENT.'), 'must mark tray type');
  });

  it('includes IFCCABLECARRIERSEGMENT for each conduit with .CONDUITSEGMENT. type', () => {
    const step = exportToIFC4({
      trays: [],
      conduits: [{ conduit_id: 'CD-1', start_x: 0, start_y: 0, start_z: 0, end_x: 3, end_y: 0, end_z: 0 }]
    });
    assert.ok(step.includes('IFCCABLECARRIERSEGMENT'));
    assert.ok(step.includes("'CD-1'"));
    assert.ok(step.includes('.CONDUITSEGMENT.'));
  });

  it('embeds IFCCARTESIANPOINT coordinates in output', () => {
    const step = exportToIFC4({
      trays: [{ id: 'T1', start_x: 1.5, start_y: 2.5, start_z: 3.5, end_x: 10, end_y: 0, end_z: 0 }],
      conduits: []
    });
    assert.ok(step.includes('IFCCARTESIANPOINT'));
    // The file declares millimetres: 1.5 ft x 304.8 = 457.2, 2.5 ft = 762, 3.5 ft = 1066.8.
    assert.ok(step.includes('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)'));
    assert.ok(step.includes('IFCCARTESIANPOINT((457.2,762.,1066.8))'), 'start point in millimetres');
    assert.ok(step.includes('IFCCARTESIANPOINT((3048.,0.,0.))'), '10 ft in millimetres');
  });

  it('refers only to entities that are in the file', () => {
    const step = exportToIFC4({ trays: [{ id: 'T1', end_x: 10 }], conduits: [{ conduit_id: 'C1', end_x: 10 }] });
    const defined = new Set([...step.matchAll(/^#(\d+)=/gm)].map(match => match[1]));
    const missing = [...step.matchAll(/#(\d+)/g)].map(match => match[1]).filter(id => !defined.has(id));
    assert.deepStrictEqual(missing, []);
  });

  it('produces empty data section for no trays and no conduits', () => {
    const step = exportToIFC4({});
    assert.ok(step.includes('IFCPROJECT'));
    assert.ok(!step.includes('IFCCABLECARRIERSEGMENT'));
  });

  it('uses projectName in FILE_NAME header', () => {
    const step = exportToIFC4({ projectName: 'Substation A', trays: [], conduits: [] });
    assert.ok(step.includes('Substation A'));
  });
});

// ---------------------------------------------------------------------------
describe('IFC4 round-trip: export → parseRevit', () => {
  it('round-trips a single tray with coordinates', () => {
    const original = {
      trays: [{ id: 'RT-1', start_x: 0, start_y: 0, start_z: 0, end_x: 20, end_y: 5, end_z: 3 }],
      conduits: []
    };
    const step = exportToIFC4(original);
    const parsed = parseRevit(step);

    assert.strictEqual(parsed.trays.length, 1, 'must parse one tray');
    assert.strictEqual(parsed.trays[0].id, 'RT-1');
    assert.ok(Math.abs(parsed.trays[0].start_x - 0) < 1e-9, 'start_x must match');
    assert.ok(Math.abs(parsed.trays[0].start_y - 0) < 1e-9, 'start_y must match');
    assert.ok(Math.abs(parsed.trays[0].start_z - 0) < 1e-9, 'start_z must match');
    assert.ok(Math.abs(parsed.trays[0].end_x - 20) < 1e-9, 'end_x must match');
    assert.ok(Math.abs(parsed.trays[0].end_y - 5) < 1e-9, 'end_y must match');
    assert.ok(Math.abs(parsed.trays[0].end_z - 3) < 1e-9, 'end_z must match');
  });

  it('round-trips a single conduit with coordinates', () => {
    const original = {
      trays: [],
      conduits: [{ conduit_id: 'RC-1', start_x: 1, start_y: 2, start_z: 3, end_x: 11, end_y: 12, end_z: 13 }]
    };
    const step = exportToIFC4(original);
    const parsed = parseRevit(step);

    assert.strictEqual(parsed.conduits.length, 1, 'must parse one conduit');
    assert.strictEqual(parsed.conduits[0].id, 'RC-1');
    assert.ok(Math.abs(parsed.conduits[0].start_x - 1) < 1e-9);
    assert.ok(Math.abs(parsed.conduits[0].end_x - 11) < 1e-9);
  });

  it('round-trips multiple mixed segments', () => {
    const original = {
      trays: [
        { id: 'T-A', start_x: 0, start_y: 0, start_z: 0, end_x: 10, end_y: 0, end_z: 0 },
        { id: 'T-B', start_x: 10, start_y: 0, start_z: 0, end_x: 20, end_y: 0, end_z: 0 },
      ],
      conduits: [
        { conduit_id: 'C-A', start_x: 0, start_y: 5, start_z: 0, end_x: 10, end_y: 5, end_z: 0 },
      ]
    };
    const step = exportToIFC4(original);
    const parsed = parseRevit(step);

    assert.strictEqual(parsed.trays.length, 2);
    assert.strictEqual(parsed.conduits.length, 1);
  });

  it('round-trips zero-coordinate segments without errors', () => {
    const step = exportToIFC4({
      trays: [{ id: 'ZERO', start_x: 0, start_y: 0, start_z: 0, end_x: 0, end_y: 0, end_z: 0 }],
      conduits: []
    });
    assert.doesNotThrow(() => parseRevit(step));
  });
});

describe('IFC files made elsewhere in the app, now and earlier', () => {
  const ends = tray => [tray.start_x, tray.start_y, tray.start_z, tray.end_x, tray.end_y, tray.end_z].map(value => +value.toFixed(3));

  it('reads an IFC4 file from before the export converted to millimetres in feet, as it was written', () => {
    // Those files named the unit .MILLI..METRE. and held feet: a 100 ft tray came back 0.33 ft long.
    const step = [
      '#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);',
      '#2=IFCCARTESIANPOINT((0,10,12.5));',
      '#3=IFCCARTESIANPOINT((100,10,12.5));',
      '#4=IFCPOLYLINE((#2,#3));',
      '#5=IFCSHAPEREPRESENTATION(#9,\'Body\',\'Curve3D\',(#4));',
      '#6=IFCPRODUCTDEFINITIONSHAPE($,$,(#5));',
      '#7=IFCLOCALPLACEMENT($,#99);',
      "#8=IFCCABLECARRIERSEGMENT('GUID',#9,'T-1',$,$,#7,#6,$,.CABLETRAY.);"
    ].join('\n');
    assert.deepStrictEqual(ends(parseRevit(step).trays[0]), [0, 10, 12.5, 100, 10, 12.5]);
  });

  it('puts a tray where its placement says, not at the origin', () => {
    const step = buildIFC([], [], [
      { tray_id: 'T-1', start_x: 10, start_y: 20, start_z: 12, end_x: 110, end_y: 20, end_z: 12, inside_width: 24, tray_depth: 4 },
      { tray_id: 'T-2', start_x: 0, start_y: 0, start_z: 1, end_x: 0, end_y: 30, end_z: 1, inside_width: 12, tray_depth: 4 }
    ]);
    const trays = parseRevit(step).trays;
    assert.deepStrictEqual(trays.map(tray => [tray.id, ...ends(tray)]), [['T-1', 10, 20, 12, 110, 20, 12], ['T-2', 0, 0, 1, 0, 30, 1]]);
  });

  it('follows a placement that is turned and stands on another', () => {
    // Storey at (100, 0, 10). The tray stands at (5, 0, 0) on it, its X axis along the storey's Y:
    // the shape from (0,0,0) to (20,0,0) runs from (105, 0, 10) to (105, 20, 10).
    const step = [
      "#1=IFCCONVERSIONBASEDUNIT(#90,.LENGTHUNIT.,'FOOT',#91);",
      '#10=IFCCARTESIANPOINT((100.,0.,10.));', '#11=IFCAXIS2PLACEMENT3D(#10,$,$);', '#12=IFCLOCALPLACEMENT($,#11);',
      '#20=IFCCARTESIANPOINT((5.,0.,0.));', '#21=IFCDIRECTION((0.,0.,1.));', '#22=IFCDIRECTION((0.,1.,0.));',
      '#23=IFCAXIS2PLACEMENT3D(#20,#21,#22);', '#24=IFCLOCALPLACEMENT(#12,#23);',
      '#30=IFCCARTESIANPOINT((0.,0.,0.));', '#31=IFCCARTESIANPOINT((20.,0.,0.));', '#32=IFCPOLYLINE((#30,#31));',
      "#40=IFCCABLECARRIERSEGMENT('G',#9,'T-9',$,$,#24,#33,$,.CABLETRAYSEGMENT.);"
    ].join('\n');
    assert.deepStrictEqual(ends(parseRevit(step).trays[0]), [105, 0, 10, 105, 20, 10]);
  });
});
