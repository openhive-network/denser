import { KeyType, LoginType } from '@smart-signer/types/common';
import { test } from '../support/fixture-proxy-test';
import { expectNoSigningStackOnLoggedInLoad } from '../support/signingStack';

/**
 * A reader logged in with safe storage downloads neither wax's wasm nor the signing stack either:
 * the header leaves the key types safe storage holds unread, as reading them starts hb-auth's online
 * client and wax, until the account menu opens or the page signs (loginKeyIndicator.spec.ts).
 */

test.use({
  fixtureTestName: 'loggedInHomeFeeds',
  authenticatedUser: { loginType: LoginType.hbauth, keyType: KeyType.posting }
});

test('SAFE-STORAGE-WASM-01: a safe-storage session on /trending requests no .wasm and loads no signing stack', async ({ page }) => {
  await expectNoSigningStackOnLoggedInLoad(page, '/trending');
});
