import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSignInMethods, type SignInMethodsConfig } from './sign-in-methods.ts';

const readFrom =
  (values: Record<string, string>) =>
  (key: string): string | undefined =>
    values[key];

const SETTINGS: [keyof SignInMethodsConfig, string][] = [
  ['safeStorage', 'SAFE_STORAGE_ENABLED'],
  ['keychain', 'KEYCHAIN_ENABLED'],
  ['metaMask', 'METAMASK_ENABLED'],
  ['wif', 'WIF_ENABLED'],
  ['googleDrive', 'GOOGLE_DRIVE_ENABLED']
];

describe('resolveSignInMethods', () => {
  it('has every method but Peak Vault on when nothing is set', () => {
    assert.deepEqual(resolveSignInMethods(readFrom({})), {
      safeStorage: true,
      keychain: true,
      peakVault: false,
      metaMask: true,
      wif: true,
      googleDrive: true
    });
  });

  for (const [method, setting] of SETTINGS) {
    it(`turns ${method} off only when ${setting} says so, leaving the others`, () => {
      for (const value of ['no', 'NO', 'False', 'off', '0', ' no ']) {
        const methods = resolveSignInMethods(readFrom({ [setting]: value }));
        assert.equal(methods[method], false, value);
        for (const [other] of SETTINGS.filter(([key]) => key !== method)) {
          assert.equal(methods[other], true, `${other} with ${setting}=${value}`);
        }
      }
      for (const value of ['yes', 'true', '', 'on', 'nope', '1']) {
        assert.equal(resolveSignInMethods(readFrom({ [setting]: value }))[method], true, value);
      }
    });
  }

  it('turns Peak Vault on only when PEAKVAULT_ENABLED says so', () => {
    for (const value of ['yes', 'YES', 'True', 'on', '1', ' yes ']) {
      assert.equal(resolveSignInMethods(readFrom({ PEAKVAULT_ENABLED: value })).peakVault, true, value);
    }
    for (const value of ['no', 'off', '0', '', 'enabled', 'y']) {
      assert.equal(resolveSignInMethods(readFrom({ PEAKVAULT_ENABLED: value })).peakVault, false, value);
    }
  });
});
