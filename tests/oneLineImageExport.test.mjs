import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { IMAGE_EXPORT, INLINED_STYLE_PROPERTIES, exportFileName, exportFrame, pngScaleFor } from '../src/one-line/imageExportModel.mjs';

describe('One-line image export', () => {
  it('frames the drawn content with a margin', () => {
    const frame = exportFrame({ x: 100, y: 50, width: 800, height: 600 });
    assert.deepEqual([frame.x, frame.y, frame.width, frame.height], [60, 10, 880, 680]);
  });

  it('adds room above the content for a review notice', () => {
    const plain = exportFrame({ x: 0, y: 0, width: 100, height: 100 });
    const noticed = exportFrame({ x: 0, y: 0, width: 100, height: 100 }, { hasNotice: true });
    assert.equal(noticed.height, plain.height + IMAGE_EXPORT.noticeHeight);
    assert.equal(noticed.y, plain.y - IMAGE_EXPORT.noticeHeight);
    assert.ok(noticed.noticeY > noticed.y && noticed.noticeY < noticed.y + IMAGE_EXPORT.noticeHeight);
  });

  it('never returns an empty frame', () => {
    const frame = exportFrame({ x: 0, y: 0, width: -500, height: 0 }, { margin: 0 });
    assert.ok(frame.width >= 1 && frame.height >= 1);
  });

  it('keeps the bitmap inside the canvas limits', () => {
    assert.equal(pngScaleFor(1000, 800), IMAGE_EXPORT.pngScale);
    const wide = pngScaleFor(60000, 2000);
    assert.ok(60000 * wide <= IMAGE_EXPORT.maxCanvasSide + 1e-6);
    const large = pngScaleFor(12000, 12000);
    assert.ok(12000 * 12000 * large * large <= IMAGE_EXPORT.maxCanvasPixels * 1.0001);
    assert.equal(pngScaleFor(0, 0), 1);
  });

  it('names the file after the sheet, safely', () => {
    assert.equal(exportFileName('Plant One-Line', 'svg'), 'plant-one-line.svg');
    assert.equal(exportFileName('  A/B: "C"?  ', 'png'), 'a-b-c.png');
    assert.equal(exportFileName('', 'png'), 'oneline.png');
    assert.equal(exportFileName(null, 'svg'), 'oneline.svg');
  });

  it('keeps label outlines beneath the letters', () => {
    assert.ok(INLINED_STYLE_PROPERTIES.includes('paint-order'));
  });
});
