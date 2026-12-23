import assert from 'node:assert/strict';
import { openPage, text } from '../sizingOpen.mjs';

const inverter = (store, kva) => store.saveStudyResult('ibr', {
  faultInputs: { sRated_kVA: kva, vLL_kV: 0.48, limitFactor: 1.2 }, faultResult: { Ifault_A: 1 },
}, store.captureStudyRunContext('ibr', { inputs: { kva }, options: { activeTab: 'fault' } }));

export default {
  derSingleHarmonics: {
    title: 'DER Interconnection does not read a blank harmonic as 0%, and a single harmonic above its limit fails the check',
    async run() {
      const page = await openPage('derinterconnect');
      const orders = page.all('.harm-input');
      const set = (field, value) => { field.value = value; ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true }))); };
      const messages = () => page.all('.field-message').map(text).join(' ');
      await page.run('#der-study-form');
      assert.equal(page.verdict(), 'Near the limit');
      assert.match(page.headline(), /all 6 checks pass/);
      set(orders[1], '');
      await page.run('#der-study-form');
      assert.match(page.answer(), /4 of 5 harmonic orders were checked/);
      assert.match(page.answer(), /5th harmonic/);
      set(orders[1], '-1');
      await page.run('#der-study-form');
      assert.match(messages(), /Enter 0% or more, or leave it blank\./);
      // The total stays at 3%, below its 5%. The 5th alone is above its 4%.
      set(orders[1], '4.5');
      await page.run('#der-study-form');
      assert.equal(messages(), '');
      assert.equal(page.verdict(), 'Fails');
      assert.match(page.headline(), /1 of 6 checks fails\. Harmonic current: 4\.5% \(5th harmonic\), and the limit is 4%\./);
      assert.doesNotMatch(text(page.document.querySelector('main')), /interconnection approved|interconnection rejected/i);
      assert.match(page.answer(), /This is a screening\. The utility decides/);
      // A resistance needs its reactance. Once the resistance is gone, nothing asks for it any more.
      page.type('line-r', '-1');
      await page.run('#der-study-form');
      assert.match(messages(), /Enter the reactance too/);
      page.type('line-r', '');
      await page.run('#der-study-form');
      assert.equal(messages(), '');
      page.clean();
    },
  },
  derInverterReload: {
    title: 'DER Interconnection stays tied to the inverter study after a reload',
    async run() {
      const page = await openPage('derinterconnect', store => {
        inverter(store, 750);
        const inputs = {
          der_type: 'inverter', der_kw: 500, der_kva: 750, der_kvar: 0, category_1547: 'B', rt_category: 'I', pcc_kv: 0.48, v_pcc_pu: 1, sc_mva: 100, source_xr: 5, source_typed: false, line_r: 0.00196, line_x: 0.00981,
          device_int_ka: 16, existing_fault_ka: 5, k_limit: 1.2, freq_hz: 60, ai_trip_time: 1, ai_agreed_limit: 2, ai_method: 'active_voltage', v_rt_lo: 0.7, v_rt_hi: 1.1, f_rt_lo: 57, f_rt_hi: 61.8, thd_pct: 3,
          individual_harmonics: [{ order: 3, pct: 0.5 }, { order: 5, pct: null }], from_inverter_study: ['der-kva', 'pcc-kv', 'k-limit'],
        };
        store.saveStudyResult('derInterconnect', { inputs }, store.captureStudyRunContext('derInterconnect', { inputs, options: inputs }));
      });
      const fresh = () => page.store.getStudyAssessment('derInterconnect').freshness;
      assert.equal(page.all('.harm-input')[1].value, '', 'a blank order comes back blank');
      assert.match(page.tag('der-kva'), /From IBR/i);
      assert.match(page.tag('pcc-kv'), /From IBR/i);
      await page.run('#der-study-form');
      assert.equal(fresh(), 'current');
      inverter(page.store, 900);
      assert.equal(fresh(), 'stale');
      page.clean();
    },
  },
};
