/** The form for trip settings of TCC: only what the device's own data offers, and a typed value outside it is refused. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { MiniDocument, MiniEvent } from '../helpers/miniDom.mjs';
import { describeSettingFields, refuseTypedSetting, settingMovesCurve, settingsNote } from '../../analysis/tcc/settingFieldModel.mjs';
import { renderTccSettings } from '../../analysis/tcc/settingsView.mjs';
import { scaleCurve } from '../../analysis/tccUtils.js';

const library = JSON.parse(fs.readFileSync(new URL('../../data/protectiveDevices.json', import.meta.url), 'utf8'));
const deviceOf = id => library.find(device => device.id === id);
const documentRef = new MiniDocument('<html><body><section id="host">stale</section></body></html>');
globalThis.document = documentRef;
const host = documentRef.getElementById('host');
const text = element => element.textContent.replace(/\s+/g, ' ').trim();
const show = (...entries) => {
  renderTccSettings({ container: host, documentRef, selectedIds: entries.map(entry => entry.uid), deviceMap: new Map(entries.map(entry => [entry.uid, entry])) });
  return [...host.querySelectorAll('.device-settings')];
};
const ofLibrary = (baseDevice, overrideSource = {}) => ({ uid: baseDevice.id, kind: 'library', baseDeviceId: baseDevice.id, name: baseDevice.name || baseDevice.id, baseDevice, overrideSource });
const send = (control, type) => control.dispatchEvent(new MiniEvent(type, { bubbles: true, cancelable: true }));

describe('the form for trip settings', () => {
  it('lists the steps of the device, and shows a saved value as the nearest of them', () => {
    const [form, ...others] = show(
      { uid: 'component:CB-1', kind: 'component', componentId: 'CB-1', baseDeviceId: 'b', name: 'Main Breaker', baseDevice: { curve: [{ current: 100, time: 10 }], settings: { pickup: 100, time: 0.3 }, settingOptions: { pickup: [100, 200, 400] } }, overrideSource: { pickup: 190 } },
      { uid: 'overlay', kind: 'inrush' },
    );
    assert.equal(others.length, 0, 'an overlay has no settings');
    assert.equal(form.dataset.componentId, 'CB-1');
    assert.equal(text(form.querySelector('h3')), 'Main Breaker');
    const pickup = form.querySelector('[data-field="pickup"]');
    assert.equal(pickup.localName, 'select');
    assert.equal(pickup.value, '200');
    assert.deepEqual([...pickup.querySelectorAll('option')].map(option => option.value), ['100', '200', '400']);
    // Its data gives neither steps nor a range for the delay.
    assert.equal(form.querySelector('[data-field="time"]'), null);
    assert.match(text(form), /Delay ?0\.3/);
  });

  it('does not let the published curve of a fuse be moved to another rating', () => {
    const fuse = deviceOf('sc_tcc_115_1_5_1_1');
    const [form] = show(ofLibrary(fuse));
    assert.equal(form.querySelectorAll('[data-field]').length, 0);
    assert.match(text(form), /Amp Rating ?1 ?The curve of this device is fixed\. There is nothing to set\./);
    assert.doesNotMatch(text(form), /Rating Label/, 'the same number twice');
    // What an older file holds counts in the studies, so it is shown, with a way back.
    const [old] = show(ofLibrary(fuse, { ampRating: 100 }));
    const rating = old.querySelector('[data-field="ampRating"]');
    assert.equal(rating.value, '100');
    assert.deepEqual([...rating.querySelectorAll('option')].map(text), ['1 (the device’s own)', '100 (set in this project)']);
  });

  it('offers a relay its pickup, time dial and curve family, and each of them moves the curve', () => {
    const relay = deviceOf('iec_parametric_relay');
    const [form] = show(ofLibrary(relay));
    assert.deepEqual([...form.querySelectorAll('[data-field]')].map(control => control.dataset.field).sort(), ['curveFamily', 'pickup', 'tms']);
    assert.doesNotMatch(text(form), /Doesn’t move the curve|nothing to set/);
  });

  it('knows which settings move the curve of every device in the library', () => {
    const seen = new Set();
    library.forEach(device => {
      describeSettingFields(device).filter(field => field.kind === 'choice').forEach(field => {
        const kind = `${field.field} ${device.iec60255 || ''} ${device.ieeeC37112 || ''} ${device.type}`;
        if (seen.has(kind)) return;
        seen.add(kind);
        const drawn = option => JSON.stringify(scaleCurve(device, { [field.field]: Number.isFinite(Number(option.valueStr)) ? Number(option.valueStr) : option.valueStr }).curve);
        const moved = field.options.some(option => drawn(option) !== drawn(field.options[0]));
        assert.equal(settingMovesCurve(device, field.field), moved, `${device.id} ${field.field}`);
      });
    });
    assert.ok(seen.size > 8, [...seen].join(', '));
  });

  it('says that a device without a curve is not on the chart', () => {
    const settings = { longTimePickupA: { min: 63, max: 80 }, instantaneousPickupMultiplier: { min: 5, max: 10 } };
    const settingOptions = { longTimePickupA: { min: 63, max: 80, unit: 'A' }, instantaneousPickupMultiplier: { min: 5, max: 10, unit: 'xIn' } };
    const breaker = { ...deviceOf('siemens_3va6_800_etu320_m'), settings, settingOptions };
    const [form] = show(ofLibrary(breaker));
    assert.match(text(form), /63 to 80 A.*5 to 10 × In.*This device has no curve data, so it is not on the chart\./);
    assert.doesNotMatch(form.innerHTML, /\[object/);
    assert.equal(settingsNote({ hasCurve: true }, []), '', 'a record that is still to be loaded says nothing');
  });

  it('refuses a typed value outside the range in words, and keeps the last good one', () => {
    const device = { id: 'b', curve: [{ current: 100, time: 10 }], settings: { longTimePickup: 70 }, settingOptions: { longTimePickup: { min: 63, max: 80, unit: 'A' } } };
    const [form, other] = show(ofLibrary(device), { ...ofLibrary(device), uid: 'second' });
    let redrawn = 0;
    host.addEventListener('input', () => { redrawn += 1; });
    host.addEventListener('change', () => { redrawn += 1; });
    const box = form.querySelector('[data-field="longTimePickup"]');
    assert.deepEqual([box.type, box.min, box.max, box.value, box.placeholder], ['number', '63', '80', '', '70']);
    box.value = '75';
    send(box, 'input');
    assert.equal(redrawn, 1);
    box.value = '800';
    send(box, 'input');
    assert.equal(form.querySelector('.field-message'), null, 'no words while typing');
    send(box, 'change');
    assert.equal(redrawn, 1, 'the chart is not drawn with it');
    assert.equal(box.dataset.heldValue, '75');
    assert.equal(text(form.querySelector('.field-message')), 'Long Time Pickup goes from 63 to 80 A on this device. 800 is not used.');
    box.value = '80';
    send(box, 'input');
    assert.equal(box.dataset.heldValue, undefined);
    assert.equal(form.querySelector('.field-message'), null);
    assert.equal(other.querySelector('[data-field="longTimePickup"]').value, '', 'the other device keeps its own');
    // A saved value outside the range is what the studies use, so it stays and is named.
    const [saved] = show(ofLibrary(device, { longTimePickup: 500 }));
    assert.equal(saved.querySelector('[data-field]').value, '500');
    assert.match(text(saved), /63 to 80 A\. The saved 500 is outside this range/);
  });

  it('names the steps of a range', () => {
    const [setting] = describeSettingFields({ settings: { tms: 0.5 }, settingOptions: { tms: { min: 0.05, max: 1, step: 0.05 } } });
    assert.equal(refuseTypedSetting(setting, '0.35'), '');
    assert.match(refuseTypedSetting(setting, '0.33'), /^TMS goes in steps of 0\.05 from 0\.05 on this device\. 0\.33 is not used\.$/);
    assert.match(refuseTypedSetting(setting, 'x'), /has to be a number/);
    assert.equal(refuseTypedSetting(setting, ' '), '', 'blank is the device’s own');
  });

  it('tolerates a page without the form', () => {
    assert.doesNotThrow(() => renderTccSettings({ container: null, documentRef, selectedIds: [], deviceMap: new Map() }));
  });
});
