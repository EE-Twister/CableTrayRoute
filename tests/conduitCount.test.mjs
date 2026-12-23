import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildRoutingRacewayData,
  formatConduitCountText
} from '../src/routing/routingProjectAdapter.mjs';

describe('routing conduit count', () => {
  it('reflects the actual number of conduit raceways', () => {
    const result = buildRoutingRacewayData({
      manualTrays: [
        { raceway_type: 'conduit' },
        { raceway_type: 'ductbank' },
        { raceway_type: 'conduit' }
      ]
    });

    assert.equal(result.conduitCount, 2);
    assert.equal(formatConduitCountText(result.conduitCount, false), '2 conduits of the project can be used for routes, besides the trays.');
  });

  it('works for a project with trays and no ductbank', () => {
    // Optimal Route keeps null until a ductbank is loaded; the page stopped loading on it.
    const result = buildRoutingRacewayData({ manualTrays: [{ tray_id: 'T1', raceway_type: 'tray' }], ductbankData: null });

    assert.deepEqual(result.trayData.map(tray => tray.tray_id), ['T1']);
    assert.equal(result.hasSchedule, false);
  });

  it('counts conduits nested under stored ductbank data', () => {
    const result = buildRoutingRacewayData({
      ductbankData: {
        ductbanks: [{
          tag: 'DB1',
          outline: [[0, 0, 0], [1, 1, 1]],
          conduits: [
            { conduit_id: 'C1', path: [[0, 0, 0], [1, 0, 0]], diameter: 1 },
            { conduit_id: 'C2', path: [[0, 0, 0], [0, 1, 0]], diameter: 1 }
          ]
        }]
      }
    });

    assert.equal(result.conduitCount, 2);
    assert.equal(result.hasSchedule, true);
    assert.equal(formatConduitCountText(result.conduitCount, result.hasSchedule), '2 conduits of the project can be used for routes, besides the trays.');
  });

  it('explains when scheduled conduits have no valid geometry', () => {
    assert.equal(
      formatConduitCountText(0, true),
      'No conduit of the Raceway Schedule can be used. Check their coordinates and tags.'
    );
  });
});
