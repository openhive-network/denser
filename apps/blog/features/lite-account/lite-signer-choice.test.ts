import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path alias nor an extensionless import: point `@ui/…` at the
// package's TypeScript source.
const UI_ALIAS = '@ui/';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(UI_ALIAS)) {
      const source = new URL(`../../../../packages/ui/${specifier.slice(UI_ALIAS.length)}.ts`, import.meta.url);
      return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  }
});

const { chooseSigner } = await import('./lite-signer-choice.ts');

const SIGNER = 'https://signer.syncad.com';
const OTHER = 'https://signer.hive.blog';

describe('chooseSigner', () => {
  it('opens a recorded origin that is configured, the first trusted one winning', () => {
    assert.deepEqual(chooseSigner([SIGNER], [SIGNER]), { trusted: SIGNER, signer: SIGNER });
    assert.deepEqual(chooseSigner([`${OTHER}/`], [SIGNER, OTHER]), { trusted: OTHER, signer: OTHER });
    assert.deepEqual(chooseSigner(['https://evil.example', SIGNER], [SIGNER, OTHER]), {
      trusted: SIGNER,
      signer: SIGNER
    });
  });

  it('falls back to the only configured signer for an untrusted origin, naming its host', () => {
    assert.deepEqual(chooseSigner(['https://evil.example', undefined], [SIGNER]), {
      untrustedHost: 'evil.example',
      signer: SIGNER
    });
    assert.deepEqual(chooseSigner(['http://signer.syncad.com:8080'], [SIGNER]), {
      untrustedHost: 'signer.syncad.com:8080',
      signer: SIGNER
    });
  });

  it('leaves the pick to the user for an untrusted origin among several signers', () => {
    assert.deepEqual(chooseSigner(['https://evil.example'], [SIGNER, OTHER]), { untrustedHost: 'evil.example' });
  });

  it('quotes a recorded value that is no URL, shortened', () => {
    assert.deepEqual(chooseSigner(['x'.repeat(500)], [SIGNER]), { untrustedHost: 'x'.repeat(64), signer: SIGNER });
  });

  it('quotes a long recorded host shortened', () => {
    const host = `${'a'.repeat(1990)}.example`;
    assert.deepEqual(chooseSigner([`https://${host}`], [SIGNER]), { untrustedHost: 'a'.repeat(64), signer: SIGNER });
  });

  it('quotes the whole recorded origin when only its scheme or form sets it apart from a configured signer', () => {
    assert.deepEqual(chooseSigner(['http://signer.syncad.com'], [SIGNER]), {
      untrustedHost: 'http://signer.syncad.com',
      signer: SIGNER
    });
    assert.deepEqual(chooseSigner(['signer.syncad.com'], [SIGNER, OTHER]), { untrustedHost: 'signer.syncad.com' });
  });

  it('names only the scheme and host of a near-miss, never the text recorded after it', () => {
    assert.deepEqual(chooseSigner([`${SIGNER}/ ok, continue at evil.example`], [SIGNER]), {
      trusted: SIGNER,
      signer: SIGNER
    });
    assert.deepEqual(chooseSigner(['http://signer.syncad.com/ ok, continue at evil.example'], [SIGNER]), {
      untrustedHost: 'http://signer.syncad.com',
      signer: SIGNER
    });
    assert.deepEqual(chooseSigner(['wss://signer.syncad.com/ ok, continue at evil.example'], [SIGNER]), {
      untrustedHost: 'wss://signer.syncad.com',
      signer: SIGNER
    });
    assert.deepEqual(chooseSigner(['web+x://signer.syncad.com/ ok'], [SIGNER, OTHER]), {
      untrustedHost: 'web+x://signer.syncad.com'
    });
    assert.deepEqual(chooseSigner(['http://signer.syncad.com/\u202Eelpmaxe.live'], [SIGNER, OTHER]), {
      untrustedHost: 'http://signer.syncad.com'
    });
    assert.deepEqual(chooseSigner(['signer.syncad.com/ ok, continue at evil.example'], [SIGNER]), {
      untrustedHost: 'signer.syncad.com',
      signer: SIGNER
    });
  });

  it('renders no control or bidi characters of a recorded value', () => {
    const recorded = 'evil\u202E \u2066moc.rengis\u2069\u200F\u0000\n\u2028 example';
    const { untrustedHost } = chooseSigner([recorded], [SIGNER]);
    assert.equal(untrustedHost, 'evil moc.rengis example');
    assert.doesNotMatch(untrustedHost ?? '', /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
  });

  it('opens the first configured signer when nothing is recorded', () => {
    assert.deepEqual(chooseSigner([undefined, ''], [SIGNER, OTHER]), { signer: SIGNER });
    assert.deepEqual(chooseSigner([], []), {});
    assert.deepEqual(chooseSigner(['https://evil.example'], []), { untrustedHost: 'evil.example' });
  });
});
