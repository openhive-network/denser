import { KeyType, LoginType } from '@smart-signer/types/common';
import { test } from '../support/fixture-proxy-test';
import { OBSERVER } from '../support/postDisplayContext';
import { expectNoSigningStackOnLoggedInLoad } from '../support/signingStack';

/**
 * A reader logged in with safe storage downloads neither wax's wasm nor the signing stack on its own
 * profile (safeStorageNoWasmFeed.spec.ts).
 */

test.use({
  fixtureTestName: 'loggedInUserProfile',
  authenticatedUser: { loginType: LoginType.hbauth, keyType: KeyType.posting }
});

test('SAFE-STORAGE-WASM-03: a safe-storage session on its own profile requests no .wasm and loads no signing stack', async ({ page }) => {
  await expectNoSigningStackOnLoggedInLoad(page, `/@${OBSERVER}`);
});
