import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Each signer module and its class
const SIGNERS: Record<string, string> = {
  hbauth: 'Hbauth',
  hiveauth: 'Hiveauth',
  keychain: 'Keychain',
  metamask: 'MetaMask',
  'google-drive': 'GoogleDrive',
  peakvault: 'Peakvault',
  wif: 'Wif',
  passkey: 'Passkey'
};

const STUBS: Record<string, string> = {
  // Read when a module instance loads: each test imports its own instance under a new query
  '@ui/config/public-vars':
    'export const configuredHiveAuth = { get enabled() { return globalThis.methods.hiveauth; } };' +
    ' export const configuredSignInMethods = new Proxy({}, { get: (_, key) => globalThis.methods[key] });',
  '@smart-signer/types/common':
    'export const LoginType = { hbauth: "hbauth", hiveauth: "hiveauth", keychain: "keychain", metamask: "metamask",' +
    ' google: "google", peakvault: "peakvault", wif: "wif", passkey: "passkey" }; export let User;',
  '@smart-signer/lib/signer/signer': 'export let SignerOptions;',
  ...Object.fromEntries(
    Object.entries(SIGNERS).map(([module, name]) => [
      `@smart-signer/lib/signer/signer-${module}`,
      `export class Signer${name} { constructor(options) { this.options = options; } }`
    ])
  )
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    // Under node's type stripping the `@smart-signer/` alias does not resolve; the query of the
    // importing test keeps its own instance
    if (specifier === '@smart-signer/lib/auth/known-login-type') {
      const query = context.parentURL ? new URL(context.parentURL).search : '';
      return { url: `${new URL('./known-login-type.ts', import.meta.url).href}${query}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
});

const ALL_ON = {
  safeStorage: true,
  keychain: true,
  peakVault: true,
  metaMask: true,
  wif: true,
  googleDrive: true,
  hiveauth: true
};
let instance = 0;

/** The helpers as a deployment with `methods` loads them */
async function loadWith(methods: Partial<typeof ALL_ON>) {
  Object.assign(globalThis, { methods: { ...ALL_ON, ...methods } });
  const query = `?deployment=${++instance}`;
  const known = await import(`./known-login-type.ts${query}`);
  const { getSigner } = await import(`../signer/get-signer.ts${query}`);
  return { ...known, getSigner };
}

const signerOptions = (loginType: string) => ({ username: 'alice', loginType, keyType: 'posting', storageType: 'localStorage' });

describe('isLoginTypeOffered', () => {
  it('has every login type on a deployment with every method on', async () => {
    const { isLoginTypeOffered } = await loadWith({});
    for (const loginType of ['hbauth', 'keychain', 'peakvault', 'metamask', 'google', 'hiveauth', 'wif', 'passkey']) {
      assert.equal(isLoginTypeOffered(loginType), true, loginType);
    }
  });

  it('refuses a login type the code does not have', async () => {
    const { isLoginTypeOffered } = await loadWith({});
    for (const loginType of ['hivesigner', 'toString', '', 'constructor']) {
      assert.equal(isLoginTypeOffered(loginType), false, loginType);
    }
  });

  const SWITCHED: [keyof typeof ALL_ON, string][] = [
    ['safeStorage', 'hbauth'],
    ['keychain', 'keychain'],
    ['peakVault', 'peakvault'],
    ['metaMask', 'metamask'],
    ['wif', 'wif'],
    ['googleDrive', 'google'],
    ['hiveauth', 'hiveauth']
  ];
  for (const [method, loginType] of SWITCHED) {
    it(`refuses ${loginType} with ${method} off, and only it`, async () => {
      const { isLoginTypeOffered, hasKnownLoginType, getSigner } = await loadWith({ [method]: false });

      assert.equal(isLoginTypeOffered(loginType), false);
      assert.equal(hasKnownLoginType({ loginType }), false);
      assert.throws(() => getSigner(signerOptions(loginType)), /Invalid loginType/);
      for (const [, other] of SWITCHED.filter(([key]) => key !== method)) {
        assert.equal(hasKnownLoginType({ loginType: other }), true, other);
        assert.equal(getSigner(signerOptions(other)).options.loginType, other);
      }
    });
  }

  it('keeps the passkey signer, which PASSKEY_SIGNERS offers in the dialog only, with every other method off', async () => {
    const { hasKnownLoginType, getSigner } = await loadWith(
      Object.fromEntries(Object.keys(ALL_ON).map((key) => [key, false]))
    );

    assert.equal(hasKnownLoginType({ loginType: 'passkey' }), true);
    assert.equal(getSigner(signerOptions('passkey')).options.loginType, 'passkey');
  });
});
