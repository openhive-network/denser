import { KeyType, LoginType } from '@smart-signer/types/common';
import { test } from '../support/fixture-proxy-test';
import { POST_DETAIL_AUTHOR, POST_DETAIL_COMMUNITY, POST_DETAIL_PERMLINK } from '../support/postDisplayContext';
import { expectNoSigningStackOnLoggedInLoad } from '../support/signingStack';

/**
 * A reader logged in with safe storage downloads neither wax's wasm nor the signing stack on a post
 * (safeStorageNoWasmFeed.spec.ts).
 */

test.use({
  fixtureTestName: 'loggedInPostDetail',
  authenticatedUser: { loginType: LoginType.hbauth, keyType: KeyType.posting }
});

test('SAFE-STORAGE-WASM-02: a safe-storage session on a post requests no .wasm and loads no signing stack', async ({ page }) => {
  await expectNoSigningStackOnLoggedInLoad(page, `/${POST_DETAIL_COMMUNITY}/@${POST_DETAIL_AUTHOR}/${POST_DETAIL_PERMLINK}/`);
});
