import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePasskeySigners, trustedSignerOrigin } from './passkey-signers.ts';

describe('parsePasskeySigners', () => {
  it('configures no signer when unset or empty', () => {
    assert.deepEqual(parsePasskeySigners(undefined), []);
    assert.deepEqual(parsePasskeySigners(''), []);
    assert.deepEqual(parsePasskeySigners('  '), []);
  });

  it('reads one signer from a JSON array or a bare URL, as its origin', () => {
    assert.deepEqual(parsePasskeySigners('["https://signer.syncad.com"]'), ['https://signer.syncad.com']);
    assert.deepEqual(parsePasskeySigners('https://signer.syncad.com/sign/'), ['https://signer.syncad.com']);
  });

  it('reads several signers in order from JSON or a comma- or space-separated list', () => {
    const expected = ['https://signer.syncad.com', 'https://signer.hive.blog'];
    assert.deepEqual(
      parsePasskeySigners('["https://signer.syncad.com", "https://signer.hive.blog"]'),
      expected
    );
    assert.deepEqual(parsePasskeySigners('https://signer.syncad.com, https://signer.hive.blog'), expected);
    assert.deepEqual(parsePasskeySigners('https://signer.syncad.com https://signer.hive.blog'), expected);
  });

  it('drops repeats, non-https entries and non-strings, keeping the valid ones', () => {
    assert.deepEqual(
      parsePasskeySigners(
        '["https://a.example", "https://a.example/x", "http://b.example", "nope", 42, "https://c.example"]'
      ),
      ['https://a.example', 'https://c.example']
    );
  });

  it('accepts http on a loopback host only', () => {
    assert.deepEqual(parsePasskeySigners('http://localhost:5173'), ['http://localhost:5173']);
    assert.deepEqual(parsePasskeySigners('http://127.0.0.1:8080'), ['http://127.0.0.1:8080']);
  });

  it('configures no signer when no entry is valid or the JSON is broken', () => {
    assert.deepEqual(parsePasskeySigners('["not a url"]'), []);
    assert.deepEqual(parsePasskeySigners('["ftp://x.example", "javascript:alert(1)"]'), []);
    assert.deepEqual(parsePasskeySigners('["https://a.example"'), []);
    assert.deepEqual(parsePasskeySigners('{"signer": "https://a.example"}'), []);
  });
});

describe('trustedSignerOrigin', () => {
  const signers = ['https://signer.syncad.com', 'http://localhost:5173'];

  it('names the configured signer of the same origin', () => {
    assert.equal(trustedSignerOrigin('https://signer.syncad.com', signers), 'https://signer.syncad.com');
    assert.equal(trustedSignerOrigin('https://signer.syncad.com/', signers), 'https://signer.syncad.com');
    assert.equal(trustedSignerOrigin('https://SIGNER.syncad.com:443', signers), 'https://signer.syncad.com');
    assert.equal(trustedSignerOrigin('http://localhost:5173', signers), 'http://localhost:5173');
  });

  it('refuses another scheme, port, host or a sibling host', () => {
    assert.equal(trustedSignerOrigin('http://signer.syncad.com', signers), undefined);
    assert.equal(trustedSignerOrigin('https://signer.syncad.com:8443', signers), undefined);
    assert.equal(trustedSignerOrigin('http://localhost:5174', signers), undefined);
    assert.equal(trustedSignerOrigin('https://evil.example', signers), undefined);
    assert.equal(trustedSignerOrigin('https://evil.signer.syncad.com', signers), undefined);
    assert.equal(trustedSignerOrigin('https://signer.syncad.com.evil.example', signers), undefined);
  });

  it('refuses nothing recorded, text that is not a URL, and any origin when none is configured', () => {
    assert.equal(trustedSignerOrigin(undefined, signers), undefined);
    assert.equal(trustedSignerOrigin('', signers), undefined);
    assert.equal(trustedSignerOrigin('signer.syncad.com', signers), undefined);
    assert.equal(trustedSignerOrigin('https://signer.syncad.com', []), undefined);
  });
});
