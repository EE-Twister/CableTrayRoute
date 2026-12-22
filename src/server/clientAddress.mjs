import net from 'node:net';

/**
 * The key a client address is counted under. One IPv6 customer controls a whole
 * /64 network (2^64 addresses), so IPv6 addresses are counted per /64; otherwise
 * anyone with IPv6 could step past every per-address limit. An IPv4 address
 * written as IPv6 (::ffff:192.0.2.1) counts as the IPv4 address.
 */
export function clientAddressKey(address) {
  const text = String(address || '').split('%')[0].toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (mapped) return mapped[1];
  if (!net.isIPv6(text)) return text || 'unknown';
  const [head, tail] = text.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail ? tail.split(':') : [];
  // An IPv4 tail ("::1.2.3.4") stands for two groups; it is never in the first four.
  const tailGroups = tailParts.length + (tailParts.at(-1)?.includes('.') ? 1 : 0);
  const zeros = text.includes('::') ? Array(Math.max(0, 8 - headParts.length - tailGroups)).fill('0') : [];
  const groups = [...headParts, ...zeros, ...tailParts].slice(0, 4)
    .map(group => (Number.parseInt(group, 16) || 0).toString(16));
  return `${groups.join(':')}::/64`;
}
