import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { sha256 } from '../utils/sha256.mjs';

const hex = bytes => Buffer.from(bytes).toString('hex');
const bytesOf = text => new TextEncoder().encode(text);

test('sha256 gives the published examples of FIPS 180-4', () => {
  assert.equal(hex(sha256(bytesOf(''))), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(hex(sha256(bytesOf('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(hex(sha256(bytesOf('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
});

test('sha256 agrees with Node for every length around the block limits, and for a long record', () => {
  const data = new Uint8Array(1_000_003);
  for (let i = 0; i < data.length; i++) data[i] = (i * 131 + (i >>> 7)) & 255;
  for (const length of [...Array(260).keys(), 65_535, 1_000_003]) {
    const part = data.subarray(0, length);
    assert.equal(hex(sha256(part)), createHash('sha256').update(part).digest('hex'), `${length} bytes`);
  }
});
