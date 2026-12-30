import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isIP } from 'node:net';
import { loggedIp, loggedSessionId } from './log-fields.ts';

const ADDRESSES = [
  '0.0.0.0',
  '203.0.113.7',
  '255.255.255.255',
  '::',
  '::1',
  '1::',
  '2001:db8::7',
  '2001:DB8::a:7',
  '2001:0db8:0000:0000:0000:0000:0000:0007',
  '1:2:3:4:5:6:7:8',
  '1:2:3:4:5:6:7::',
  '::2:3:4:5:6:7:8',
  '::ffff:10.0.0.1',
  '::ffff:0a00:0001',
  '1:2:3:4:5:6:10.0.0.1',
  '64:ff9b::192.0.2.1',
  '0000:0000:0000:0000:0000:ffff:255.255.255.255',
  'fe80::1%eth0',
  'fe80::1%enp0s31f6.100',
  '0000:0000:0000:0000:0000:ffff:255.255.255.255%abcdefghijklmno'
];

const NO_ADDRESSES = [
  ' ',
  'unknown',
  'localhost',
  '1.2.3',
  '1.2.3.4.5',
  '1.2.3.256',
  '1.2.3.999',
  '01.2.3.4',
  '1.2.3.',
  '1..3.4',
  '+1.2.3.4',
  '1e1.2.3.4',
  '0x1.2.3.4',
  '1.2.3.4 ',
  ' 1.2.3.4',
  '1.2.3.4\n',
  '1.2.3.4:80',
  '1.2.3.4%eth0',
  '１.2.3.4',
  ':',
  ':::',
  ':1',
  '1:',
  '1::2::3',
  '1:2:3:4:5:6:7',
  '1:2:3:4:5:6:7:8:9',
  '1::2:3:4:5:6:7:8',
  '1:2:3:4:5:6:7:8::',
  '1:2:3:4:5:6:7:',
  '12345::',
  'g::1',
  '[::1]',
  '::1\n',
  '::ffff:1.2.3',
  '::ffff:01.2.3.4',
  '::ffff:1.2.3.256',
  '1.2.3.4::',
  '::1.2.3.4:1',
  '1:2:3:4:5:6::1.2.3.4',
  '1:2:3:4:5:6:7:1.2.3.4',
  'fe80::1%',
  'fe80::1%a b',
  'fe80::1%a%b',
  'fe80::1%eth0\nip=10.0.0.1 LOGIN',
  '10.0.0.1 account=bob'
];

describe('loggedIp', () => {
  it('prints what isIP of node:net accepts as it is, and unknown for the rest', () => {
    for (const ip of ADDRESSES) {
      assert.notEqual(isIP(ip), 0, ip);
      assert.equal(loggedIp(ip), ip);
    }
    for (const ip of NO_ADDRESSES) {
      assert.equal(isIP(ip), 0, ip);
      assert.equal(loggedIp(ip), 'unknown', JSON.stringify(ip));
    }
  });

  it('agrees with isIP on every short text of address characters', () => {
    const alphabet = ['1', 'f', ':', '::', '.', '1.2.3.4', '0:0:0', '%'];
    let texts = [''];
    for (let length = 1; length <= 5; length++) {
      texts = texts.flatMap((text) => alphabet.map((piece) => text + piece));
      for (const text of texts) {
        assert.equal(loggedIp(text), isIP(text) ? text : 'unknown', text);
      }
    }
  });

  it('prints unknown for a missing or an over-long address', () => {
    assert.equal(loggedIp(undefined), 'unknown');
    assert.equal(loggedIp(''), 'unknown');
    assert.equal(loggedIp(`fe80::1%${'a'.repeat(100)}`), 'unknown');
  });
});

describe('loggedSessionId', () => {
  const uid = '0b6f2c1e-6a53-4c8e-9d2f-3f1f6f0e7a11';

  it('prints a UUID as it is', () => {
    assert.equal(loggedSessionId(uid), uid);
    assert.equal(loggedSessionId(uid.toUpperCase()), uid.toUpperCase());
  });

  it('prints n/a for anything else', () => {
    for (const value of [undefined, '', 'abc', `${uid}\n`, `${uid} account=bob`, `x\n${uid}`, uid.replaceAll('-', '')]) {
      assert.equal(loggedSessionId(value), 'n/a', JSON.stringify(value));
    }
  });
});
