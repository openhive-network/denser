import { LoginType, KeyType } from '@smart-signer/types/common';
import { getSigner } from '@smart-signer/lib/signer/get-signer';
import { getOperationForLogin } from '@smart-signer/lib/login-operation';
import { fetchLoginChallenge } from '@smart-signer/lib/auth/login-challenge';
import { awaitWalletExtensionAnswer } from '@smart-signer/lib/auth/wallet-extension-answer';
import { getChain } from '@transaction/lib/chain';
import { hasCompatibleKeychain } from '@smart-signer/lib/signer/keychain-presence';
import { adoptCondenserLogin, type CondenserLoginData } from '@smart-signer/lib/signer/credential-storage';
import { forgetTabWif, getTabWif, rememberTabWif } from '@smart-signer/lib/signer/tab-credentials';
import type { Signatures, PostLoginSchema } from '@smart-signer/lib/auth/utils';
import { getLogger } from '@hive/ui/lib/logging';
import type { CondenserLoginType } from './condenser-login-type';

const logger = getLogger('app');

/**
 * Signs the user of `login`, kept from Condenser, in by Keychain or with the posting key Condenser had
 * saved. That key then stays saved for the session, in plaintext as Condenser had it, until the user
 * moves it into safe storage or forgets it, which key protection (`useKeyProtection`) asks right away: a
 * closed password prompt or a page left meanwhile must not cost them what may be their only copy. For one
 * the account has replaced since, the signer asks for the new key, which goes on signing as the user chose
 * in that prompt. Signs a login challenge with wax, so it is loaded only once the user accepted.
 *
 * @throws Error when the login is by Keychain and Keychain is not here; the failure of the challenge
 *   request, the signature or the sign-in, a closed key prompt among them. The login then stays kept for
 *   another try, a refused key too: forgetting it is left to the user
 */
export async function loginCondenserUser(
  { username, postingWif }: CondenserLoginData,
  loginType: CondenserLoginType,
  signIn: (data: PostLoginSchema) => Promise<unknown>
): Promise<void> {
  if (loginType === LoginType.keychain && !hasCompatibleKeychain()) throw new Error('Hive Keychain is not available');
  // SignerWif signs with the key remembered for the tab
  if (loginType === LoginType.wif) rememberTabWif(username, [KeyType.posting], postingWif);
  try {
    const loginChallenge = await fetchLoginChallenge();
    const hiveChain = await getChain();
    const operation = await getOperationForLogin(username, KeyType.posting, loginChallenge, loginType);

    const expr = new Date();
    expr.setHours(expr.getHours() + 1);
    const txBuilder = await hiveChain.createTransaction(expr);
    txBuilder.pushOperation(operation);
    txBuilder.validate();

    const signer = getSigner({
      username,
      loginType,
      keyType: KeyType.posting,
      storageType: 'localStorage'
    });

    const signing = signer.signTransaction({
      digest: txBuilder.sigDigest,
      transaction: txBuilder.transaction
    });
    const signature = await (loginType === LoginType.keychain ? awaitWalletExtensionAnswer(signing) : signing);

    txBuilder.addSignature(signature);
    const signatures: Signatures = { posting: signature, active: '' };

    // Complete login: sets iron-session cookie, updates React Query
    await signIn({
      username,
      loginType,
      keyType: KeyType.posting,
      txJSON: txBuilder.toApi(),
      pack: signer.pack,
      signatures,
      authenticateOnBackend: true
    });

    logger.info('Condenser login: user %s signed in via %s', username, loginType);
    adoptCondenserLogin(window.localStorage, username);
  } finally {
    // The saved key signs from here on, so that none does once it is moved or forgotten, in any tab; not so a
    // key entered in its place, which the user chose to remember
    if (loginType === LoginType.wif && getTabWif(username, KeyType.posting) === postingWif) {
      forgetTabWif(username, KeyType.posting);
    }
  }
}
