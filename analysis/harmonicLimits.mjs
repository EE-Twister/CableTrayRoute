// @ts-check
/**
 * IEEE 519-2022 Table 1, voltage distortion limits at the point of common coupling, in percent: total and for one order.
 * As printed in https://powerquality.blog/2023/06/01/power-quality-ieee-519-2022/ (table 1, p. 17 of the standard).
 * They get tighter as the voltage rises, because distortion on a transmission system reaches more users.
 * @param {number} kv nominal line to line voltage
 */
export function voltageDistortionLimits(kv) {
  if (kv <= 1) return { thd: 8, individual: 5 };
  if (kv <= 69) return { thd: 5, individual: 3 };
  if (kv <= 161) return { thd: 2.5, individual: 1.5 };
  return { thd: 1.5, individual: 1 };
}
