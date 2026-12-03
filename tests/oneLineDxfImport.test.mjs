import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifySymbol, dxfToDiagram, importDxf, parseDxfEntities } from '../src/one-line/dxfImportModel.mjs';

const pair = (code, value) => `${code}\n${value}`;
const dxf = (...entities) => ['0', 'SECTION', '2', 'ENTITIES', ...entities.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\n');
const insert = (name, x, y, layer = '0') => [pair(0, 'INSERT'), pair(8, layer), pair(2, name), pair(10, x), pair(20, y)];
const line = (x1, y1, x2, y2, layer = 'WIRE') => [pair(0, 'LINE'), pair(8, layer), pair(10, x1), pair(20, y1), pair(11, x2), pair(21, y2)];
const text = (value, x, y) => [pair(0, 'TEXT'), pair(8, 'TEXT'), pair(1, value), pair(10, x), pair(20, y)];

// A utility feeding a breaker, a bus and a motor, drawn top (y high) to bottom (y low).
const drawing = () => dxf(
  insert('UTILITY', 500, 900), text('UTIL-1', 520, 940),
  insert('CB_MAIN', 500, 700), text('MAIN', 530, 730),
  insert('SWBD_BUS', 500, 500), text('SWBD-1', 560, 520),
  insert('MOTOR', 500, 200), text('P-101', 540, 230),
  line(500, 880, 500, 720), line(500, 680, 500, 520), line(500, 480, 500, 220)
);

describe('DXF import', () => {
  it('reads inserts, lines and text from the ENTITIES section only', () => {
    const entities = parseDxfEntities(['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1015', '0', 'ENDSEC', drawing()].join('\n'));
    assert.deepEqual(entities.map(entity => entity.type), ['INSERT', 'TEXT', 'INSERT', 'TEXT', 'INSERT', 'TEXT', 'INSERT', 'TEXT', 'LINE', 'LINE', 'LINE']);
    assert.deepEqual(entities[0].points, [{ x: 500, y: 900 }]);
    assert.equal(entities[0].name, 'UTILITY');
  });

  it('classifies a block by name and falls back to its layer', () => {
    assert.deepEqual(classifySymbol('CB_MAIN', '0'), { type: 'breaker', subtype: 'lv_cb' });
    assert.deepEqual(classifySymbol('XFMR-1', '0'), { type: 'transformer', subtype: 'two_winding' });
    assert.equal(classifySymbol('A1', 'MOTORS')?.type, 'motor_load');
    assert.equal(classifySymbol('A1', '0'), null);
  });

  it('builds components, labels and a top-down chain of connections', () => {
    const result = importDxf(drawing());
    assert.deepEqual(result.components.map(c => [c.label, c.type]), [['UTIL-1', 'utility_source'], ['MAIN', 'breaker'], ['SWBD-1', 'bus'], ['P-101', 'motor_load']]);
    assert.equal(result.connectionCount, 3);
    const byLabel = Object.fromEntries(result.components.map(c => [c.label, c]));
    assert.ok(byLabel['UTIL-1'].y < byLabel.MAIN.y && byLabel.MAIN.y < byLabel['P-101'].y, 'DXF y-up is flipped to the one-line y-down');
    assert.deepEqual(byLabel['UTIL-1'].connections.map(c => c.target), [byLabel.MAIN.id]);
    assert.deepEqual(byLabel['SWBD-1'].connections.map(c => c.target), [byLabel['P-101'].id]);
  });

  it('scales a drawing in small units up to a usable size and says so', () => {
    const small = dxf(insert('UTILITY', 0, 10), insert('MOTOR', 0, 0), line(0, 10, 0, 0));
    const result = importDxf(small);
    assert.ok(result.scale > 1);
    assert.ok(result.warnings.some(warning => /scaled/.test(warning)));
    assert.equal(result.connectionCount, 1);
  });

  it('warns about unrecognised blocks, stray lines and unlabelled text', () => {
    const result = importDxf(dxf(insert('WIDGET', 100, 100), insert('MOTOR', 100, 700), line(100, 600, 900, 600), text('FAR AWAY', 3000, 3000)));
    assert.ok(result.warnings.some(warning => /WIDGET/.test(warning)));
    assert.ok(result.warnings.some(warning => /did not end on two components/.test(warning)));
    assert.ok(result.warnings.some(warning => /not close to a component/.test(warning)));
  });

  it('turns a line on a BUS layer into a bus and connects wires to it', () => {
    const result = importDxf(dxf(line(200, 500, 800, 500, 'BUS'), insert('UTILITY', 500, 900), line(500, 880, 500, 505)));
    const bus = result.components.find(c => c.type === 'bus');
    assert.ok(bus && bus.width >= 200);
    assert.equal(result.connectionCount, 1);
  });

  it('reports a drawing with no usable geometry instead of throwing', () => {
    const result = importDxf(dxf(text('NOTES', 0, 0)));
    assert.deepEqual(result.components, []);
    assert.match(result.warnings[0], /nothing could be imported/);
    assert.equal(importDxf('not a dxf').components.length, 0);
  });

  it('wraps the result as a one-sheet diagram the JSON import accepts', () => {
    const { diagram, result } = dxfToDiagram(drawing(), { name: 'Plant' });
    assert.equal(diagram.sheets[0].name, 'Plant');
    assert.equal(diagram.sheets[0].components.length, result.components.length);
  });
});
