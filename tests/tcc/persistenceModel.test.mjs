import assert from 'node:assert/strict';
import {
  buildTccSettingsSnapshot,
  reconcileComponentOverrides,
  settingsEqual
} from '../../analysis/tcc/persistenceModel.mjs';
import { componentTripSettings, libraryChartSettings } from '../../analysis/tcc/tripSettingsModel.mjs';

console.log('TCC persistence model');

{
  const saved = { customCurves: [{ id: 'curve-1' }], calloutScope: 'all' };
  const componentEntry = { kind: 'component', componentId: 'CB-1' };
  const libraryEntry = { kind: 'library', baseDeviceId: 'device-1' };
  const annotation = { id: 'note-1', current: 1000, time: 0.2, text: 'Review' };
  const result = buildTccSettingsSnapshot({
    saved,
    selectedIds: ['component:CB-1', 'library:device-1'],
    entryOverrides: [
      { entry: componentEntry, overrides: { pickup: 200 } },
      { entry: libraryEntry, overrides: { time: 0.3 } }
    ],
    annotations: [annotation],
    viewOptions: ['equipment'],
    rangePreset: 'coordination'
  });
  assert.deepEqual(result.componentSettings, { 'CB-1': { pickup: 200 } });
  assert.deepEqual(result.snapshot.chartSettings, { 'device-1': { time: 0.3 } });
  assert.deepEqual(result.snapshot.settings, {}, 'the settings the studies read are not touched');
  assert.deepEqual(result.snapshot.devices, ['component:CB-1', 'library:device-1']);
  assert.deepEqual(result.snapshot.customCurves, saved.customCurves);
  assert.equal(result.snapshot.calloutScope, 'all');
  assert.notEqual(result.snapshot.annotations[0], annotation);
  console.log('  ✓ builds the canonical settings snapshot while retaining unrelated saved state');
}

{
  assert.equal(settingsEqual({ pickup: 100 }, { pickup: 100 }), true);
  assert.equal(settingsEqual({ pickup: 100 }, { pickup: '100' }), false);
  assert.equal(settingsEqual(null, {}), true);
  console.log('  ✓ preserves strict shallow override equality semantics');
}

{
  const oneLine = {
    sheets: [{
      components: [
        { id: 'CB-1', type: 'breaker', tccId: 'device-1', tccOverrides: { pickup: 100 } },
        { id: 'CB-2', subtype: 'fuse', tccId: 'device-2', tccOverrides: { time: 0.2 } },
        { id: 'LOAD', type: 'load', tccOverrides: { pickup: 1 } }
      ]
    }]
  };
  const result = reconcileComponentOverrides(
    oneLine,
    { 'CB-1': { pickup: 200 } },
    [{ id: 'device-1' }, { id: 'device-2' }],
    {
      isProtectiveType: type => ['breaker', 'fuse'].includes(type),
      snapOverrides: (_device, overrides) => ({ ...overrides })
    }
  );
  assert.equal(result.changed, true);
  assert.deepEqual(oneLine.sheets[0].components[0].tccOverrides, { pickup: 200 });
  assert.deepEqual(oneLine.sheets[0].components[1].tccOverrides, { time: 0.2 }, 'a device that is not on the plot keeps its settings');
  assert.deepEqual(oneLine.sheets[0].components[2].tccOverrides, { pickup: 1 });
  reconcileComponentOverrides(oneLine, { 'CB-2': {} }, [{ id: 'device-2' }], {
    isProtectiveType: type => ['breaker', 'fuse'].includes(type),
    snapOverrides: (_device, overrides) => ({ ...overrides })
  });
  assert.equal('tccOverrides' in oneLine.sheets[0].components[1], false, 'set back to the default');
  const unchanged = reconcileComponentOverrides(
    oneLine,
    { 'CB-1': { pickup: 200 } },
    [{ id: 'device-1' }],
    {
      isProtectiveType: type => ['breaker', 'fuse'].includes(type),
      snapOverrides: (_device, overrides) => ({ ...overrides })
    }
  );
  assert.equal(unchanged.changed, false);
  console.log('  ✓ reconciles only protective-component overrides and reports actual mutations');
}

{
  // Update Plot used to replace the saved trip settings with those of the plotted devices. The others were lost,
  // and Short Circuit and Arc Flash, which read them all, went out of date although nothing had been changed.
  const device = { id: 'brk', settings: { pickup: 160, time: 0.2 } };
  const component = { id: 'CB-1', tccId: 'brk', tccOverrides: { pickup: 200, legacy: 1 } };
  const saved = {
    settings: { 'FDR-1': { ratingA: 400 }, brk: { time: 0.4 } },
    componentOverrides: { 'CB-9': { pickup: 90 } }
  };
  const plot = (state, entries) => buildTccSettingsSnapshot({ saved: state, entryOverrides: entries });
  const entry = { uid: 'component:CB-1', kind: 'component', componentId: 'CB-1', baseDeviceId: 'brk', baseDevice: device, component };
  const library = { uid: 'brk', kind: 'library', baseDeviceId: 'brk', baseDevice: device };
  assert.deepEqual(componentTripSettings(component, saved), { time: 0.4, pickup: 200, legacy: 1 }, 'as the studies merge them');

  // The form shows 200 A and 0.4 s and reads them back unchanged.
  const same = plot(saved, [{ entry, overrides: { pickup: 200, time: 0.4 } }, { entry: library, overrides: { time: 0.4 } }]);
  assert.deepEqual([same.snapshot.settings, same.snapshot.componentOverrides], [saved.settings, saved.componentOverrides]);
  assert.deepEqual([same.changedComponents, same.changedDevices], [{}, []]);

  const imported = { settings: { brk: { pickup: '125' } }, componentOverrides: {} };
  assert.deepEqual(plot(imported, [{ entry: library, overrides: { pickup: 125 } }]).changedDevices, [], 'text and number are the same setting');

  // The device offers 0.1 s and 0.5 s, so 0.4 s is plotted as 0.5 s. The studies used 0.4 s: that is a change.
  const offered = { ...device, settingOptions: { time: [0.1, 0.5] } };
  const offValue = plot(saved, [{ entry: { ...library, baseDevice: offered }, overrides: { time: 0.5 } }]);
  assert.deepEqual([offValue.changedDevices, offValue.snapshot.chartSettings.brk], [['brk'], { time: 0.5 }]);

  // 250 A is a change. What the form does not show is kept.
  const changed = plot(saved, [{ entry, overrides: { pickup: 250, time: 0.4 } }]);
  assert.deepEqual(changed.snapshot.componentOverrides, { 'CB-9': { pickup: 90 }, 'CB-1': { pickup: 250, time: 0.4, legacy: 1 } });
  assert.deepEqual(changed.snapshot.settings, saved.settings);

  // Back to the default of 0.2 s: the form leaves a default out, but the library device was saved with 0.4 s.
  const reset = plot(saved, [{ entry, overrides: { pickup: 200 } }]);
  assert.equal(reset.changedComponents['CB-1'].time, 0.2);

  // A library device on the chart has settings of its own. They used to reach every One-Line device that shares it,
  // and through them Short Circuit and Arc Flash.
  const deviceChange = plot(saved, [{ entry: library, overrides: { time: 0.6 } }]);
  assert.deepEqual(deviceChange.changedDevices, ['brk']);
  assert.deepEqual(deviceChange.snapshot.settings, saved.settings);
  assert.deepEqual(componentTripSettings(component, deviceChange.snapshot), { time: 0.4, pickup: 200, legacy: 1 }, 'CB-1 keeps its 0.4 s');
  assert.deepEqual(libraryChartSettings(deviceChange.snapshot, 'brk'), { time: 0.6 });
  assert.deepEqual(libraryChartSettings(saved, 'brk'), { time: 0.4 }, 'an older project opens with what it had');
  // Back at the defaults the chart does not fall back to the 0.4 s of the older project.
  const atDefaults = plot(saved, [{ entry: library, overrides: {} }]).snapshot;
  assert.deepEqual([atDefaults.settings, libraryChartSettings(atDefaults, 'brk')], [saved.settings, {}]);
  assert.equal(saved.settings.brk.time, 0.4, 'the saved object is not edited in place');
  console.log('  ✓ keeps every trip setting that the plot did not change');
}
