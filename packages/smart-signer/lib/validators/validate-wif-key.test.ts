import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Under node's type stripping the aliases do not resolve: a chain whose one private key is WIF
const WIF = '5Jg6Um6AvJZ886UWQnNBfqScNo9f8PtGWecXo7gZS29FoVgektM';
const MODULES: Record<string, string> = {
  '@hive/common-hiveio-packages': `data:text/javascript,${encodeURIComponent(
    `export const getChain = async () => ({ calculatePublicKey: (wif) => { if (wif !== '${WIF}') throw new Error('not a private key'); return 'STM'; } });`
  )}`,
  '@smart-signer/lib/master-password-policy': new URL('../master-password-policy.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { takeMasterPassword } = await import('../master-password-policy.ts');
const { validateTypedKey } = await import('./validate-wif-key.ts');

const EMPTY = 'chainvalidation_js.wif_should_not_be_empty';
const INVALID = 'login_form.zod_error.invalid_wif';

// In this order: an app that takes the master password takes it from then on
describe('validateTypedKey', () => {
  it('takes private keys alone where the app takes no master password', async () => {
    for (const keyType of ['posting', 'active']) {
      assert.equal(await validateTypedKey(keyType, WIF), null);
      assert.equal(await validateTypedKey(keyType, ''), EMPTY);
      assert.equal(await validateTypedKey(keyType, 'P5MasterPassword'), INVALID);
    }
  });

  it('where the app takes it, takes any text for the active key, which may be it, and none for the posting key', async () => {
    takeMasterPassword();
    assert.equal(await validateTypedKey('active', WIF), null);
    assert.equal(await validateTypedKey('active', 'P5MasterPassword'), null);
    assert.equal(await validateTypedKey('active', ''), EMPTY);
    assert.equal(await validateTypedKey('posting', 'P5MasterPassword'), INVALID);
  });
});
