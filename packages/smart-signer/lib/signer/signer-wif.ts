import { SignerOptions, SignTransaction } from '@smart-signer/lib/signer/signer';
import { savedLoginName } from '@smart-signer/lib/saved-login-name';
import { typedKeyPlaceholder } from '@smart-signer/lib/master-password';
import { SignerHbauth } from '@smart-signer/lib/signer/signer-hbauth';
import { TTransactionPackType, THexString, transaction } from '@hiveio/wax';
import { PasswordFormMode, PasswordFormOptions, type RememberKey } from '@smart-signer/components/password-form';

import { getLogger } from '@hive/ui/lib/logging';
import { isUserCancelled } from '@hive/ui/lib/user-cancelled';
import { KeyAuthorityType } from '@hiveio/hb-auth';
import { getChain } from '@hive/common-hiveio-packages';
import { RefusedKeyError, verifyAuthorityOrThrow } from '@smart-signer/lib/signer/verify-authority';
import { parseStoredWif, wifCredentialKey } from '@smart-signer/lib/signer/credential-storage';
import { credentialEpoch, getTabWif, rememberTabWif } from '@smart-signer/lib/signer/tab-credentials';
import { forgetReplacedKey } from '@smart-signer/lib/signer/replaced-keys';
import { notifyPlaintextKeyUsed, requestSafeStorageSession } from '@smart-signer/lib/signer/key-protection-signals';
import { signDigestWithWif, warmEphemeralBeekeeper } from '@smart-signer/lib/ephemeral-beekeeper';
import { MissingAuthorityError } from '@transaction/lib/missing-authority';
import { SignedOutError } from '@transaction/lib/signed-out';
import { KeyType } from '@smart-signer/types/common';
import { findSharedKeyTypes } from '@smart-signer/lib/auth/shared-key-types';
import { notifySafeStorageKeysChanged } from '@smart-signer/lib/signer/safe-storage-keys';
import {
  askWhileSignedInIfSo,
  requireStillSignedInAs,
  signedInCheckIfSo
} from '@smart-signer/lib/signer/signed-in-check';
import { OperationSummary, summarizeOperations } from '@smart-signer/lib/signer/operation-summary';
import { PendingPrompt } from '@smart-signer/lib/signer/pending-prompt';

const logger = getLogger('app');

/** Why the user is asked for a key though one is remembered: the account has replaced that one */
const REPLACED_KEY_REASONS: Record<KeyType, string> = {
  posting: 'broadcast_error.remembered_posting_key_not_authorized',
  active: 'broadcast_error.remembered_active_key_not_authorized'
};

/**
 * Whether `error` refuses a key remembered as `username`'s `keyType` key for being that key no longer. Not so for
 * an operation that needs another authority, nor for a key the authority lists at too little a weight.
 */
function isReplacedKey(error: unknown, username: string, keyType: string): error is RefusedKeyError {
  return (
    error instanceof RefusedKeyError &&
    error.account === username &&
    error.role === keyType &&
    !error.keyRoles.includes(error.role)
  );
}

/**
 * Signs challenges (any strings or byte arrays) or Hive transactions
 * with Hive private keys.
 *
 * Signs in a Beekeeper wallet of its own that lives for one signature (see
 * `ephemeral-beekeeper`), not in hb-auth's instance: that one locks after the
 * safe-storage lock time, which a WIF session that keeps no key there must not.
 *
 * @export
 * @class SignerWif
 * @extends {SignerHbauth}
 */
export class SignerWif extends SignerHbauth {
  /** The key dialog while it is open: requests coming meanwhile get its one key, kept only as the user chose there */
  private readonly keyPrompt = new PendingPrompt<string>();

  constructor(signerOptions: SignerOptions, pack: TTransactionPackType = TTransactionPackType.HF_26) {
    super(signerOptions, pack);
    // Created to sign: the load overlaps the rest of the action, or the user entering the key
    warmEphemeralBeekeeper();
  }

  /**
   * Signs with the key remembered as the one the operation needs, else with the one the user enters for it. A
   * remembered key the account has replaced meanwhile counts as none: the user is asked, once, and the key goes
   * only when the one entered passed the check.
   *
   * @throws {MissingAuthorityError} when the operation needs a key that is neither the session's nor the active
   *   one, and none that still signs is remembered: the node would reject it
   * @throws {SignedOutError} when the user signed out, or switched account, meanwhile
   */
  override async signTransaction({ digest, transaction, singleSignKeyType, requiredKeyType }: SignTransaction): Promise<string> {
    const { username } = this;
    const signingKeyType = !singleSignKeyType && requiredKeyType ? requiredKeyType : this.keyType;
    const isSessionKey = signingKeyType === this.keyType;
    // A sign-in, before the user is stored, signs with the session's key
    const requireSession = isSessionKey ? signedInCheckIfSo(username) : () => requireStillSignedInAs(username);
    const wax = await getChain();
    if (digest !== wax.createTransactionFromProto(transaction).sigDigest) {
      throw new Error('Digests do not match');
    }

    /** `signature`, once its key is found to have the authority the operation needs */
    const checked = async (signature: string) => {
      // A builder of its own: the check weighs all the signatures of one together
      const txBuilder = wax.createTransactionFromProto(transaction);
      txBuilder.addSignature(signature);
      await verifyAuthorityOrThrow(txBuilder, this.pack, 'WIF');
      return signature;
    };

    const operation = summarizeOperations(transaction.operations);
    const rememberedWif = this.getStoredWif(signingKeyType);
    let refusal: RefusedKeyError | undefined;
    if (rememberedWif) {
      try {
        return await checked(await signDigestWithWif(digest, rememberedWif));
      } catch (error) {
        if (!isReplacedKey(error, username, signingKeyType)) throw error;
        refusal = error;
      }
      // The check awaited the node's account read, during which the user may have signed out
      requireSession();
    } else if (isSessionKey) {
      return await checked(await this.signDigest(digest, '', singleSignKeyType, requiredKeyType, operation));
    }

    const { wif, rememberKey } = await this.askForKey(signingKeyType, operation, refusal !== undefined);
    requireSession();
    const signature = await checked(await signDigestWithWif(digest, wif));
    // One still a key of another role of the account stays: it may be the user's only copy
    if (refusal?.keyRoles.length === 0 && wif !== rememberedWif) {
      forgetReplacedKey(username, signingKeyType, rememberedWif);
      notifySafeStorageKeysChanged();
    }
    // Kept only once the check took it, and for a user still signed in, as above
    if (rememberKey) {
      requireSession();
      await this.rememberKey(signingKeyType, wif, rememberKey, operation);
    }
    return signature;
  }

  /**
   * The `keyType` key the user enters for `operation`, stated in the prompt, with how long to remember it: the
   * session's, or the active one. `isReplaced` says that one is remembered which the account has replaced.
   *
   * @throws {MissingAuthorityError} for a key of another type, which an operation can only use once remembered
   */
  private async askForKey(
    keyType: KeyAuthorityType,
    operation?: OperationSummary,
    isReplaced = false
  ): Promise<{ wif: string; rememberKey: RememberKey }> {
    if (keyType !== this.keyType && keyType !== 'active') throw new MissingAuthorityError(keyType);
    const askedKeyType = keyType === this.keyType ? this.keyType : KeyType.active;
    const { password: wif, rememberKey = '' } = await this.getKeyFromUser(
      this.keyPromptOptions(askedKeyType, operation, isReplaced ? REPLACED_KEY_REASONS[askedKeyType] : undefined)
    );
    return { wif, rememberKey };
  }

  /** The prompt for the `keyType` key, the session's or the active one; see `askForKey` */
  private keyPromptOptions(keyType: KeyType, operation?: OperationSummary, reason?: string): PasswordFormOptions {
    const { username } = this;
    return {
      mode: PasswordFormMode.WIF,
      showRememberKey: true,
      keyAuthority: { username, keyType },
      // The key the account signs in with: its bare name, as Condenser's login form has it saved
      savedAs: keyType === this.keyType ? username : savedLoginName(username, keyType),
      i18nKeysForCaptions: {
        inputPasswordPlaceholder: typedKeyPlaceholder(keyType, 'login_form.private_key_placeholder'),
        title: `login_form.enter_key_title_${keyType}`,
        description: `login_form.this_operation_requires_your_key_for_single_sign_${keyType}`,
        reason
      },
      i18nValues: { keyType },
      operation
    };
  }

  /**
   * Keeps `wif`, the `keyType` key, as the user chose in a prompt: in this tab's memory, also as
   * the key of every other key type it is the key of, so operations needing those sign without
   * asking until a reload. On this device, it is then imported into safe storage too, in the
   * background, and the session asked to sign in through it. Keeps nothing when the user signs out
   * or switches account meanwhile.
   */
  async rememberKey(
    keyType: KeyAuthorityType,
    wif: string,
    rememberKey: Exclude<RememberKey, ''>,
    operation?: OperationSummary
  ): Promise<void> {
    const epoch = credentialEpoch(this.username);
    const keyTypes = [keyType, ...(await findSharedKeyTypes(this.username, keyType, wif))];
    if (credentialEpoch(this.username) !== epoch) {
      logger.info('The %s key of %s is not remembered: signed out meanwhile', keyType, this.username);
      return;
    }
    rememberTabWif(this.username, keyTypes, wif);
    notifySafeStorageKeysChanged();
    if (rememberKey === 'device') void this.importIntoSafeStorage(keyTypes, wif, operation);
  }

  /**
   * Asks for the safe storage password and imports `wif`, the key of `keyTypes`, into safe storage,
   * with the session's own key when this tab remembers it, then asks for the session to sign in
   * through it. A closed prompt or a failed import leaves the keys remembered for this tab only; a
   * failure is reported to the user.
   */
  private async importIntoSafeStorage(keyTypes: KeyAuthorityType[], wif: string, operation?: OperationSummary) {
    const { username, keyType: sessionKeyType } = this;
    try {
      const { importWithSafeStoragePassword } = await import('@smart-signer/lib/signer/safe-storage-import-prompt');
      const keys = keyTypes.map((keyType) => ({ keyType, wif }));
      const sessionWif = getTabWif(username, sessionKeyType);
      if (sessionWif && !keyTypes.includes(sessionKeyType)) keys.push({ keyType: sessionKeyType, wif: sessionWif });
      if (await importWithSafeStoragePassword(username, keys, operation)) requestSafeStorageSession(username);
    } catch (error) {
      if (error instanceof SignedOutError) return;
      logger.error(error, 'The key of %s was not imported into safe storage; it is remembered for this tab', username);
      const { handleError } = await import('@ui/lib/handle-error');
      handleError(error, { method: 'importIntoSafeStorage', params: { username } });
    }
  }

  override async signDigest(
    digest: THexString,
    explicitPassword: string = '',
    _singleSignKeyType?: KeyAuthorityType,
    _requiredKeyType?: KeyAuthorityType,
    operation?: OperationSummary
  ) {
    const { username, keyType } = this;
    logger.debug('signDigest #wif args: %o', { digest, username, keyType });

    const validKeyTypes = ['posting', 'active', 'owner'];
    if (!validKeyTypes.includes(keyType)) {
      throw new Error(`Unsupported keyType: ${keyType}`);
    }

    try {
      let wif = explicitPassword;

      const keyFromStorage = this.getStoredWif(keyType);
      if (keyFromStorage)
        wif = keyFromStorage;

      if (!wif)
        wif = await this.getPasswordFromUser(operation);

      if (!wif)
        throw new Error("Failed to parse private key from storage");

      return await signDigestWithWif(digest, wif);
    } catch (error) {
      logger.error('Error in single sign: %s', error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  /**
   * Displays dialog and asks user to enter password (WIF key), and
   * remembers it as the user chose there. Asked of a signed-in user,
   * rejects with `SignedOutError`, remembering nothing, when the user
   * signed out or switched account while asked.
   *
   * @returns {Promise<string>}
   * @memberof SignerWif
   */
  async getPasswordFromUser(operation?: OperationSummary): Promise<string> {
    const { username, keyType } = this;
    const passwordFormOptions = this.keyPromptOptions(keyType, operation);

    try {
      return await this.keyPrompt.ask(async () => {
        // Kept only for a user still signed in: one signing out in another tab while asked would
        // have the key remembered for the signed-out account
        const { password: wif, rememberKey } = await askWhileSignedInIfSo(username, () =>
          this.getKeyFromUser(passwordFormOptions)
        );
        if (rememberKey) await this.rememberKey(keyType, wif, rememberKey, operation);
        return wif;
      });
    } catch (error) {
      if (error instanceof SignedOutError || isUserCancelled(error)) throw error;
      logger.error('Error in getPasswordFromUser: %s', error instanceof Error ? error.message : String(error));
      throw new Error('No WIF key from user');
    }
  }

  /**
   * The WIF key of `keyType` remembered for this account: in this tab, else stored in plaintext by
   * an earlier version, which still signs until the user moves it into safe storage, as they are
   * asked to. '' when there is none.
   */
  private getStoredWif(keyType: string): string {
    const tabWif = getTabWif(this.username, keyType);
    if (tabWif) return tabWif;
    const plaintextWif = parseStoredWif(window.localStorage.getItem(wifCredentialKey(this.username, keyType)));
    if (!plaintextWif) return '';
    notifyPlaintextKeyUsed(this.username);
    return plaintextWif;
  }
}
