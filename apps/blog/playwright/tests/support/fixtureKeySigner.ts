import type { Page } from '@playwright/test';
import type { IWaxBaseInterface } from '@hiveio/wax';
import { FIXTURE_POSTING_WIF } from './fixture-auth/constants';

/** The page function `exposeFixtureKeySigner` adds */
export const SIGN_WITH_FIXTURE_KEY = '__signWithFixtureKey';

let wax: Promise<IWaxBaseInterface> | undefined;

/** FIXTURE_POSTING_WIF's signature of `legacyTransaction`, the legacy API JSON a wallet extension is handed */
async function signWithFixtureKey(legacyTransaction: object): Promise<string> {
  // ES modules only, which Playwright's CommonJS spec loading cannot require
  wax ??= import('@hiveio/wax').then(({ createWaxFoundation }) => createWaxFoundation());
  const { signDigestWithWif } = await import('@smart-signer/lib/ephemeral-beekeeper');
  const { legacy_sigDigest: digest } = (await wax).createTransactionFromLegacyJson(legacyTransaction);
  return signDigestWithWif(digest, FIXTURE_POSTING_WIF);
}

/**
 * Lets a wallet extension stub sign the transaction it is handed with FIXTURE_POSTING_WIF, in the test
 * process, as `window[SIGN_WITH_FIXTURE_KEY](tx)`: a signature the signers' key check takes for an
 * account holding that key (see `withFixturePostingKey`).
 */
export async function exposeFixtureKeySigner(page: Page): Promise<void> {
  await page.exposeFunction(SIGN_WITH_FIXTURE_KEY, signWithFixtureKey);
}
