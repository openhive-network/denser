import { LoginType, KeyType } from '@smart-signer/types/common';
import { getSigner } from '@smart-signer/lib/signer/get-signer';
import { SignerWif } from '@smart-signer/lib/signer/signer-wif';
import { getOperationForLogin } from '@smart-signer/lib/login-operation';
import { fetchLoginChallenge } from '@smart-signer/lib/auth/login-challenge';
import { getChain } from '@transaction/lib/chain';
import { hasCompatibleKeychain } from '@smart-signer/lib/signer/keychain-presence';
import { forgetTabCredentials, rememberTabWif } from '@smart-signer/lib/signer/tab-credentials';
import type { Signatures, PostLoginSchema } from '@smart-signer/lib/auth/utils';
import type { RememberKey } from '@smart-signer/components/password-form';
import { getLogger } from '@hive/ui/lib/logging';
import type { CondenserLoginData } from './condenser-migration';
import type { CondenserLoginType } from './condenser-login-type';

const logger = getLogger('app');

/**
 * Signs a user migrating from Condenser in, by Keychain or with the posting key Condenser stored,
 * which is kept afterwards as the user chose (`rememberKey`), as the key sign-in keeps an entered
 * key: not at all, in this tab's memory, or also in safe storage. Signs a login challenge with wax,
 * so it is loaded only once the user accepted.
 *
 * @throws Error when the login is by Keychain and Keychain is not here; the failure of the challenge
 *   request, the signature or the sign-in; nothing is kept then
 */
export async function loginCondenserUser(
  { username, postingWif }: CondenserLoginData,
  loginType: CondenserLoginType,
  rememberKey: RememberKey,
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

    const signature = await signer.signTransaction({
      digest: txBuilder.sigDigest,
      transaction: txBuilder.transaction
    });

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
    if (signer instanceof SignerWif) {
      if (rememberKey) await signer.rememberKey(KeyType.posting, postingWif, rememberKey);
      else forgetTabCredentials(username);
    }
  } catch (error) {
    if (loginType === LoginType.wif) forgetTabCredentials(username);
    throw error;
  }
}
