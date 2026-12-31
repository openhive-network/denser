import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { User } from '@smart-signer/types/common';

interface Harness {
  allowNonStrictLogin: boolean;
  allowedUsers: string[];
  /** Whether the account still has the key its session signed in with */
  keyCurrent: boolean;
  /** The users whose sign-in key was asked for */
  asked: string[];
  warnings: unknown[][];
}
const harness: Harness = { allowNonStrictLogin: false, allowedUsers: [], keyCurrent: true, asked: [], warnings: [] };
Object.assign(globalThis, { chatAccessTestHarness: harness });

const stub = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.chatAccessTestHarness;\n${source}`)}`;
const MODULES: Record<string, string> = {
  '@smart-signer/lib/auth/chat-eligibility': new URL('./chat-eligibility.ts', import.meta.url).href,
  '@smart-signer/lib/auth/sign-in-key': stub(
    'export const isSignInKeyCurrent = async ({ username }) => { h.asked.push(username); return h.keyCurrent; };'
  ),
  '@hive/ui/lib/logging': stub('export const getLogger = () => ({ warn: (...args) => { h.warnings.push(args); } });'),
  '@hive/ui/config/site': stub(
    `export const siteConfig = {
      get openhiveChatAllowNonStrictLogin() { return h.allowNonStrictLogin; },
      get openhiveChatAllowedUsers() { return h.allowedUsers; }
    };`
  )
};

// Under node's type stripping the aliases do not resolve
registerHooks({
  resolve(specifier, context, nextResolve) {
    const url = MODULES[specifier];
    return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
  }
});

const { mayOpenChat } = await import('./chat-access.ts');

/** The session's user alice, signed in with her own posting key unless `overrides` says otherwise */
function alice(overrides: Partial<User> = {}): User {
  return {
    isLoggedIn: true,
    username: 'alice',
    avatarUrl: '',
    // Values of LoginType.keychain and KeyType.posting: the enums cannot load under type stripping
    loginType: 'keychain' as User['loginType'],
    keyType: 'posting' as User['keyType'],
    authenticateOnBackend: true,
    chatAuthToken: '',
    oauthConsent: {},
    strict: true,
    signInPublicKey: 'STM-posting',
    ...overrides
  };
}

beforeEach(() => {
  Object.assign(harness, { allowNonStrictLogin: false, allowedUsers: [], keyCurrent: true, asked: [], warnings: [] });
});

describe('mayOpenChat', () => {
  it('lets a user who may chat in while their account has the key they signed in with', async () => {
    assert.equal(await mayOpenChat(alice()), true);
    assert.deepEqual(harness.asked, ['alice']);
    assert.deepEqual(harness.warnings, []);
  });

  it('refuses them once it no longer has that key, and logs it', async () => {
    harness.keyCurrent = false;
    assert.equal(await mayOpenChat(alice()), false);
    assert.equal(harness.warnings.length, 1);
    assert.equal(harness.warnings[0].at(-1), 'alice');
  });

  it('refuses a user who may not chat without asking for the key', async () => {
    assert.equal(await mayOpenChat(alice({ isLoggedIn: false })), false);
    assert.equal(await mayOpenChat(alice({ strict: false })), false);
    harness.allowedUsers = ['bob'];
    assert.equal(await mayOpenChat(alice()), false);
    assert.deepEqual(harness.asked, []);
  });

  it('asks for the key of a strict sign-in that knows none, one from before sessions kept it', async () => {
    harness.keyCurrent = false;
    assert.equal(await mayOpenChat(alice({ signInPublicKey: undefined })), false);
    assert.deepEqual(harness.asked, ['alice']);
  });

  describe('where the non-strict setting is on', () => {
    beforeEach(() => {
      harness.allowNonStrictLogin = true;
      harness.keyCurrent = false;
    });

    it("asks for the user's own key of a sign-in that is not strict, as HiveAuth's", async () => {
      const user = alice({ loginType: 'hiveauth' as User['loginType'], strict: false });
      assert.equal(await mayOpenChat(user), false);
      harness.keyCurrent = true;
      assert.equal(await mayOpenChat(user), true);
      assert.deepEqual(harness.asked, ['alice', 'alice']);
    });

    it('lets a sign-in with the key of an account the user granted their authority to in', async () => {
      assert.equal(await mayOpenChat(alice({ strict: false, signInPublicKey: undefined, grantedSignIn: true })), true);
      assert.deepEqual(harness.asked, []);
    });

    it('asks for the key of any other sign-in that knows none', async () => {
      assert.equal(await mayOpenChat(alice({ strict: false, signInPublicKey: undefined })), false);
      assert.deepEqual(harness.asked, ['alice']);
    });
  });
});
