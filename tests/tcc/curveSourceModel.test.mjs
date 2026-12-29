/** Every curve that the app supplies names where it comes from, or is shown as having no published source. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';
import { renderDeviceDetailsView } from '../../analysis/tcc/deviceDetailView.mjs';
import { computeIecTime, IEC_CURVE_FAMILIES } from '../../analysis/iecRelayCurves.mjs';
import { buildReviewExportMarkup } from '../../analysis/tcc/reportMarkupModel.mjs';

const devices = JSON.parse(fs.readFileSync(new URL('../../data/protectiveDevices.json', import.meta.url), 'utf8'));
const byId = id => devices.find(device => device.id === id);

// Do not add to this list. A new curve needs a link or a reference; give one of these a source and take it off.
const WITHOUT_SOURCE = ['abb_tmax_160', 'siemens_3va_125', 'schneider_nsx100', 'eaton_seriesC_100', 'mitsubishi_ws_225',
  'bussmann_lpsrksp_400', 'mersen_trs200r', 'sample_mv_breaker_1200', 'mv_fuse_65e'];
const unsourced = devices.filter(device => describeCurveSource(device)?.published === false).map(device => device.id);
assert.deepEqual(unsourced.filter(id => !WITHOUT_SOURCE.includes(id)), [], 'a supplied curve needs a link or a reference');

const fuse = describeCurveSource(byId('sc_smu20_65e_standard_14kv'));
assert.match(fuse.reference, /S&C TCC Nos\. 153-2/);
assert.ok(fuse.links.length && fuse.links.every(link => /^https?:/.test(link.url) && link.label));
assert.match(describeCurveSource(byId('iec_vi_relay')).reference, /IEC 60255-151/);
assert.match(describeCurveSource(byId('ieee_vi_relay')).reference, /IEEE C37\.112/);
assert.match(describeCurveSource(byId('sel_us_curve_relay')).reference, /^SEL /);
assert.equal(describeCurveSource(byId('sel_387')), null, 'a device without a curve has no curve source');
const unsafe = describeCurveSource({ curve: [{ current: 1, time: 1 }], sourceUrls: ['javascript:alert(1)', 'not a link'] });
assert.deepEqual(unsafe, { published: false, reference: '', links: [] });

// The device index has no sources: the details load the full record before they say that there is none.
const light = { id: 'x', name: 'X', catalogShard: 's1', hasCurve: true };
assert.equal(describeCurveSource(light).pending, true);
const node = tagName => ({ tagName, textContent: '', children: [], append(...n) { this.children.push(...n); }, appendChild(n) { this.children.push(n); }, get childElementCount() { return this.children.length; } });
const textOf = n => n.hidden ? '' : [n.textContent, ...n.children.map(textOf)].filter(Boolean).join('|');
const show = async loadFullDevice => {
  const container = node('div');
  renderDeviceDetailsView({ kind: 'library', name: 'X', baseDevice: light }, container, { createElement: node }, { loadFullDevice });
  const before = textOf(container);
  await new Promise(resolve => setTimeout(resolve));
  return [before, textOf(container)];
};
const [before, loaded] = await show(async () => byId('sc_smu20_65e_standard_14kv'));
assert.match(before, /Curve Source\|Loading/);
assert.doesNotMatch(before + loaded, /no published source/i);
assert.match(loaded, /Curve Source\|S&C TCC Nos/);
assert.match((await show(async () => byId('abb_tmax_160')))[1], /No published source.*no published source/);
const [, failed] = await show(async () => { throw new Error('offline'); });
assert.match(failed, /Could not be loaded/);
assert.doesNotMatch(failed, /no published source/i);

// The GE 750 points are the IEC formulas that its reference names.
const relay = byId('ge_multilin_750');
for (const [id, family] of [['IEC_VeryInverse', 'VI'], ['IEC_ExtremelyInverse', 'EI']]) {
  const { curve, settings } = relay.curveProfiles.find(profile => profile.id === id);
  const { k, alpha } = IEC_CURVE_FAMILIES[family];
  curve.forEach(point => {
    const expected = computeIecTime(k, alpha, settings.longTimeDelay, point.current / settings.longTimePickup);
    assert.ok(Math.abs(point.time / expected - 1) < 0.002, `${id} at ${point.current} A`);
  });
}

const row = { name: 'Fuse', curveSource: 'TCC <1>', curveSourceUrl: 'https://example.com/a?b=1&c="2"' };
const html = buildReviewExportMarkup({ chartMarkup: '', provenance: { devices: [row] } });
assert.ok(html.includes('<a href="https://example.com/a?b=1&amp;c=&quot;2&quot;">TCC &lt;1&gt;</a>'));
assert.ok(!buildReviewExportMarkup({ chartMarkup: '', provenance: { devices: [{ ...row, curveSourceUrl: 'javascript:x' }] } }).includes('<a href'));
console.log('Curve source tests passed');
