import { hbauthService } from '@smart-signer/lib/hbauth-service';
import type { AuthStatus, KeyAuthorityType, OfflineClient, OnlineClient } from '@hiveio/hb-auth';
import { SignChallenge, SignTransaction, Signer, SignerOptions } from '@smart-signer/lib/signer/signer';
import { THexString, TTransactionPackType } from '@hiveio/wax';
import { PasswordDialogModalPromise } from '@smart-signer/components/password-dialog';
import { savedLoginName } from '@smart-signer/lib/saved-login-name';
import { typedKeyPlaceholder, typedPrivateKey } from '@smart-signer/lib/master-password';
import { findMasterPasswordRefusal } from '@smart-signer/lib/validators/validate-key-authority';
import { PasswordFormMode, PasswordFormOptions, type RememberKey } from '@smart-signer/components/password-form';
import { getLogger } from '@ui/lib/logging';
import { getChain } from '@transaction/lib/chain';
import { AuthStorageMissingError, isIgnorableError, toAuthFailure } from '@smart-signer/lib/auth-error';
import { AuthFailureError } from '@smart-signer/lib/auth-failure';
import {
  classifyUnlockRefusal,
  SafeStorageKeyNotAuthorizedError,
  WrongSafeStoragePasswordError
} from '@smart-signer/lib/wrong-safe-storage-password';
import { notifySafeStorageKeysChanged } from '@smart-signer/lib/signer/safe-storage-keys';
import { registerAddedSafeStorageKeyWithin } from '@smart-signer/lib/signer/safe-storage-registration';
import { SHARED_KEY_LOOKUP } from '@smart-signer/lib/auth/shared-key-types';
import { unlockHint } from '@smart-signer/lib/signer/unlock-hint';
import {
  adoptReplacedPasskey,
  isPasskeyRelink,
  unlockWithPasskeyGivingPassword
} from '@smart-signer/lib/passkey-unlock/passkey-unlock';
import { askWhileSignedIn, askWhileSignedInIfSo, requireStillSignedInAs } from '@smart-signer/lib/signer/signed-in-check';
import { promptedKeyRegistration } from '@smart-signer/lib/signer/prompted-key-registration';
import { OperationSummary, summarizeOperations } from '@smart-signer/lib/signer/operation-summary';
import { SignedOutError } from '@transaction/lib/signed-out';
import { PendingPrompt } from '@smart-signer/lib/signer/pending-prompt';
import {
  signAsSettingAsks,
  signOrCheck,
  type ActiveCheckSigner,
  type CheckPrompt
} from '@smart-signer/lib/signer/active-check';

const logger = getLogger('app');

const VALID_KEY_TYPES = ['posting', 'active', 'owner'];

/**
 * Signs challenges (any strings) or Hive transactions with Hive private
 * keys, using [Hbauth](https://gitlab.syncad.com/hive/hb-auth).
 *
 * @export
 * @class SignerHbauth
 * @extends {Signer}
 */
export class SignerHbauth extends Signer {
  /**
   * The password dialog while it is open: requests for the password coming meanwhile get the same
   * user's answer, and none is kept once it is answered or closed.
   */
  private readonly passwordPrompt = new PendingPrompt<{ password: string }>();

  get hbAuthClient(): Promise<OfflineClient | OnlineClient> {
    return hbauthService.getOnlineClient();
  }

  constructor(signerOptions: SignerOptions, pack: TTransactionPackType = TTransactionPackType.HF_26) {
    super(signerOptions, pack);
  }

  async destroy() {
    await hbauthService.logout(this.username);
  }

  protected getPasswordPromise(passwordFormOptions: PasswordFormOptions): Promise<{ password: string }> {
    return PasswordDialogModalPromise({
      isOpen: true,
      passwordFormOptions
    });
  }

  /**
   * Displays dialog and asks user to enter password for unlocking
   * wallet, stating `operation`, the one the unlock signs, when given.
   *
   * @returns {Promise<string>}
   * @memberof SignerHbauth
   */
  /** The password the user enters for `operation`; `relink` says it also links this device to the account's passkey */
  async getPasswordFromUser(operation?: OperationSummary, relink = false): Promise<string> {
    const passwordFormOptions: PasswordFormOptions = {
      mode: PasswordFormMode.HBAUTH,
      savedAs: savedLoginName(this.username, 'safeStorage'),
      showSessionTime: true,
      i18nKeysForCaptions: {
        inputPasswordPlaceholder: 'login_form.password_hbauth_placeholder',
        ...(relink ? { description: 'login_form.passkey_prompt.relink_hint' } : {})
      },
      operation
    };

    try {
      // Unlocks safe storage only for a user still signed in: one who switched account in another
      // tab while asked would have the account signed in before unlocked
      const { password } = await this.passwordPrompt.ask(() =>
        askWhileSignedInIfSo(this.username, () => this.getPasswordPromise(passwordFormOptions))
      );
      return password;
    } catch (error) {
      if (error instanceof SignedOutError) throw error;
      logger.error('Error in getPasswordFromUser: %s', error instanceof Error ? error.message : String(error));
      throw new Error('No password from user');
    }
  }

  async signChallenge(
    { password = '', message }: SignChallenge,
    singleSignKeyType?: KeyAuthorityType,
    requiredKeyType?: KeyAuthorityType
  ): Promise<string> {
    // TODO: Temporary solution to remove legacy d hive crypto (using native solutions). But eventually we should remove this function
    const msgUint8 = typeof message === "string" ? new TextEncoder().encode(message) : new Uint8Array(message as ArrayBuffer); // encode as (utf-8) ArrayBuffer | ArrayBufferView<ArrayBuffer>
    const hashBuffer = await crypto.subtle.digest("SHA-256", msgUint8); // hash the message
    const hashHex = Array.from(new Uint8Array(hashBuffer))
      .map(b => b.toString(16).padStart(2, '0'))
      .join(''); // Convert ArrayBuffer to hex string.

    return this.signDigest(hashHex, password, singleSignKeyType, requiredKeyType);
  }

  async signTransaction({ digest, transaction, singleSignKeyType, requiredKeyType }: SignTransaction) {
    const wax = await getChain();

    // When transaction is string, e.g. got from transaction.toApi().
    // const txBuilder = wax.TransactionBuilder.fromApi(transaction);

    const txBuilder = wax.createTransactionFromProto(transaction);
    if (digest !== txBuilder.sigDigest) {
      throw new Error('Digests do not match');
    }

    return this.signDigest(digest, '', singleSignKeyType, requiredKeyType, summarizeOperations(transaction.operations));
  }

  async signDigest(
    digest: THexString,
    password: string,
    singleSignKeyType?: KeyAuthorityType,
    requiredKeyType?: KeyAuthorityType,
    operation?: OperationSummary
  ) {
    const { username, keyType } = this;
    logger.debug('signDigest args: %o', { digest, username, keyType });

    if (!VALID_KEY_TYPES.includes(keyType)) {
      throw new Error(`Unsupported keyType: ${keyType}`);
    }

    return hbauthService.withOnlineClient((authClient) =>
      this.signDigestWith(authClient, digest, password, singleSignKeyType, requiredKeyType, operation)
    );
  }

  private async signDigestWith(
    authClient: OnlineClient,
    digest: THexString,
    password: string,
    singleSignKeyType?: KeyAuthorityType,
    requiredKeyType?: KeyAuthorityType,
    operation?: OperationSummary
  ): Promise<string> {
    const { username, keyType } = this;
    const signKeyType = requiredKeyType ?? keyType;
    const unlock = async (): Promise<string | undefined> => {
      if (await this.checkAuth(authClient, username, keyType, requiredKeyType)) return undefined;
      return this.unlock(authClient, password, signKeyType, operation);
    };

    if (singleSignKeyType) {
      await unlock();
      return this.signSingle(authClient, digest, singleSignKeyType, operation);
    }
    return signAsSettingAsks(
      this.activeCheckSigner(authClient, operation),
      digest,
      signKeyType,
      async () => {
        const unlockedWith = await unlock();
        await this.useAuthorityOf(authClient, signKeyType);
        return unlockedWith;
      },
      (unlockedWith) => this.signUnlocked(authClient, digest, unlockedWith ?? password, requiredKeyType, operation)
    );
  }

  /**
   * Unlocks the signer's locked wallet: with its passkey first, unless the `signKeyType` key the
   * operation needs is still to be stored, which asks for the password anyway; else with `password`,
   * or the one the user enters for `operation`. Resolves with the password it unlocked with.
   */
  private async unlock(
    authClient: OnlineClient,
    password: string,
    signKeyType: KeyAuthorityType,
    operation?: OperationSummary
  ): Promise<string> {
    const { username, keyType } = this;
    let passkeyFailure: unknown;
    if (!password && (await this.storesKey(authClient, signKeyType))) {
      try {
        if (await authClient.hasPasskey(username)) {
          // Use minimal verification for posting (blog), full verification for active/owner (wallet)
          const uv: UserVerificationRequirement = keyType === 'posting' ? 'discouraged' : 'required';
          logger.info('Attempting biometric unlock for %s (uv=%s)', username, uv);
          const unlocked = await unlockWithPasskeyGivingPassword(authClient, username, keyType, uv);
          if (unlocked.status.ok) return unlocked.password;
        }
      } catch (error) {
        // Biometric failed (cancelled, passkey deleted, unsupported) — fall through to password
        passkeyFailure = error;
        logger.info('Biometric unlock failed, falling back to password: %s',
          error instanceof Error ? error.message : String(error));
      }
    }

    if (!password) {
      password = await this.getPasswordFromUser(operation, isPasskeyRelink(passkeyFailure, username));
    }
    if (!password) throw new Error('No password to unlock key');

    let authStatus: AuthStatus = { ok: false };
    try {
      authStatus = await authClient.authenticate(username, password, keyType);
    } catch (error) {
      logger.error('Error in signDigest, when trying to authenticate user: %s', error instanceof Error ? error.message : String(error));

      // Check if this is an ignorable error (e.g., "User is already logged in")
      if (isIgnorableError(error)) {
        logger.info('Ignoring expected error during authentication');
        authStatus.ok = true;
      } else {
        throw await this.unlockFailure(authClient, error);
      }
    }

    logger.debug('authStatus: %o', authStatus);
    if (!authStatus.ok) {
      throw new AuthFailureError('Unlocking key failed', 'auth_error.unlock_failed');
    }
    await adoptReplacedPasskey(passkeyFailure, username, password);
    return password;
  }

  /** Signs `digest` with the `singleSignKeyType` key the user enters for `operation`, keeping it nowhere */
  private async signSingle(
    authClient: OnlineClient,
    digest: THexString,
    singleSignKeyType: KeyAuthorityType,
    operation?: OperationSummary
  ): Promise<string> {
    const { username } = this;
    if (!VALID_KEY_TYPES.includes(singleSignKeyType)) {
      throw new Error(`Unsupported singleSignKeyType: ${singleSignKeyType}`);
    }

    // Get password for single sign
    const passwordFormOptions: PasswordFormOptions = {
      mode: PasswordFormMode.HBAUTH,
      savedAs: savedLoginName(username, singleSignKeyType),
      i18nKeysForCaptions: {
        title: `login_form.enter_key_title_${singleSignKeyType}`,
        description: `login_form.this_operation_requires_your_key_for_single_sign_${singleSignKeyType}`,
        inputPasswordPlaceholder: 'login_form.title_wif_dialog_password'
      },
      operation
    };

    try {
      const { password: singleSignPassword } = await askWhileSignedIn(username, () =>
        this.getKeyFromUser(passwordFormOptions)
      );

      if (!singleSignPassword) {
        throw new Error('No key provided for single sign');
      }
      const signature = await authClient.singleSign(
        username,
        digest,
        singleSignPassword,
        singleSignKeyType
      );
      return signature;
    } catch (error) {
      logger.error('Error in single sign: %s', error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  /** Signs `digest` in the unlocked wallet without asking for the check, unless hb-auth asks for it */
  private async signUnlocked(
    authClient: OnlineClient,
    digest: THexString,
    password: string,
    requiredKeyType?: KeyAuthorityType,
    operation?: OperationSummary
  ): Promise<string> {
    const { username, keyType } = this;
    if (requiredKeyType && requiredKeyType !== keyType) {
      const signature = await this.requireOtherKey(authClient, requiredKeyType, username, digest, password, operation);
      return signature;
    } else {
      const signature = await signOrCheck(this.activeCheckSigner(authClient, operation), digest, keyType, () =>
        authClient.sign(username, digest, keyType)
      );
      logger.debug('hbauth: %o', { digest, signature });
      return signature;
    }
  }

  /** Whether safe storage holds the `keyType` key of the signer's user */
  private async storesKey(authClient: OnlineClient, keyType: KeyAuthorityType): Promise<boolean> {
    const auth = await authClient.getRegisteredUserByUsername(this.username);
    return auth?.registeredKeyTypes.includes(keyType) ?? false;
  }

  /**
   * Signs as the account holding authority over the user's `keyType` key, when that key is one of its keys
   *
   * @throws {AuthStorageMissingError} when safe storage does not know the account
   */
  private async useAuthorityOf(authClient: OnlineClient, keyType: KeyAuthorityType): Promise<void> {
    if (!(await authClient.getRegisteredUserByUsername(this.username))) {
      throw new AuthStorageMissingError(this.username, keyType);
    }
    const settings = await authClient.getUserSettings(this.username);
    this.authorityUsername = settings?.authorizedAccounts?.[keyType];
  }

  /** The signer as the check before active-key operations asks with, stating `operation` in its prompts */
  private activeCheckSigner(authClient: OnlineClient, operation?: OperationSummary): ActiveCheckSigner {
    return {
      client: authClient,
      username: this.username,
      ask: (prompt) => askWhileSignedInIfSo(this.username, () => this.getCheckFromUser(prompt, operation)),
      storeKey: async (keyType, password) => {
        await this.registerKey(authClient, keyType, password, operation);
        await this.useAuthorityOf(authClient, keyType);
      }
    };
  }

  /**
   * Opens the check prompt: a password field the browser does not fill in, and the passkey button
   * when `prompt` offers it. A dismissed dialog rejects with 'No password from user'.
   */
  protected async getCheckFromUser(prompt: CheckPrompt, operation?: OperationSummary): Promise<void> {
    const passwordFormOptions: PasswordFormOptions = {
      mode: PasswordFormMode.HBAUTH,
      autoComplete: 'one-time-code',
      validatePassword: prompt.validatePassword,
      checkPasskey: prompt.checkPasskey,
      i18nKeysForCaptions: {
        title: 'password_form.active_check_title',
        description: 'password_form.active_check_description',
        inputPasswordPlaceholder: 'login_form.password_hbauth_placeholder',
        submitButtonName: 'password_form.active_check_submit'
      },
      operation
    };
    await this.getKeyFromUser(passwordFormOptions);
  }

  /** The error to fail signing with when hb-auth's `authenticate` of the session's key threw `error` */
  private async unlockFailure(authClient: OnlineClient, error: unknown): Promise<Error> {
    const { username, keyType } = this;
    const refusal = await classifyUnlockRefusal(
      error,
      async () => (await authClient.getRegisteredUserByUsername(username)) !== null
    );
    switch (refusal) {
      case 'wrong-password':
        return new WrongSafeStoragePasswordError(error);
      case 'key-not-authorized':
        logger.warn('The %s key of %s in safe storage no longer has its authority', keyType, username);
        return new SafeStorageKeyNotAuthorizedError(keyType, error);
      case 'key-not-stored':
        logger.error('Safe storage no longer holds %s while unlocking its %s key', username, keyType);
        return new AuthStorageMissingError(username, keyType);
      default:
        return toAuthFailure(error);
    }
  }

  async checkAuth(
    authClient: OnlineClient,
    username: string,
    keyType: string,
    requiredKeyType?: KeyAuthorityType
  ): Promise<boolean> {
    const auths = await authClient.getRegisteredUsers();
    logger.debug('auths in safe storage %o', auths);
    const auth = await authClient.getRegisteredUserByUsername(username);
    const settings = await authClient.getUserSettings(username);

    // set authorityUsername to the keyType that is authorized for this user
    this.authorityUsername = settings?.authorizedAccounts?.[keyType as KeyAuthorityType];

    if (auth) {
      logger.debug('Found auth for user %s: %o', username, auth);
      if (auth.unlocked) {
        if (auth.loggedInKeyType === keyType) {
          logger.info('User %s is authorized and we are ready to proceed', username);
          // Everything is OK.
          return true;
        } else {
          logger.info(
            'User %s is authorized, but with incorrect keyType: %s. It is OK anyway.',
            username,
            auth.loggedInKeyType
          );
          // This should not disturb. Wallet is unlocked.
          return true;
        }
      } else {
        logger.info(
          'User %s exists but is not authorized. Hint: %s',
          username,
          unlockHint(keyType, requiredKeyType)
        );
        // We should tell to unlock wallet.
        return false;
      }
    } else {
      logger.error('Auth for user %s not found — IndexedDB key storage may have been cleared', username);
      throw new AuthStorageMissingError(username, keyType);
    }
  }
  // This method is used to sign with a different key than the one that is currently unlocked
  async requireOtherKey(
    authClient: OnlineClient,
    keyType: KeyAuthorityType,
    username: string,
    digest: string,
    password: string,
    operation?: OperationSummary
  ): Promise<string> {
    const auths = await authClient.getRegisteredUserByUsername(username);
    if (!auths) throw new AuthStorageMissingError(username, keyType);

    // If key is not registered in safe storage, ask user to enter it
    if (!auths.registeredKeyTypes.includes(keyType)) {
      await this.registerKey(authClient, keyType, password, operation);
    }
    // The account holding authority over this one, when the required key is one of its keys
    const settings = await authClient.getUserSettings(username);
    this.authorityUsername = settings?.authorizedAccounts?.[keyType];
    // Sign with the required key
    return await signOrCheck(this.activeCheckSigner(authClient, operation), digest, keyType, () =>
      authClient.sign(username, digest, keyType)
    );
  }

  /**
   * Unlocks safe storage with the passkey or the password, as signing does, unless it is unlocked: it takes
   * another key for the account only then.
   *
   * @throws {AuthStorageMissingError} when safe storage does not know the account
   */
  async unlockStorage(): Promise<void> {
    await hbauthService.withOnlineClient(async (authClient) => {
      if (await this.checkAuth(authClient, this.username, this.keyType)) return;
      await this.unlock(authClient, '', this.keyType);
    });
  }

  /**
   * Asks for the `keyType` key and keeps it in safe storage next to the session's key, so later
   * operations needing it sign without asking. Does nothing when safe storage already holds it.
   *
   * @throws {AuthStorageMissingError} when safe storage does not know the account
   */
  async addKey(keyType: KeyAuthorityType): Promise<void> {
    await hbauthService.withOnlineClient(async (authClient) => {
      const auth = await authClient.getRegisteredUserByUsername(this.username);
      if (!auth) throw new AuthStorageMissingError(this.username, keyType);
      if (auth.registeredKeyTypes.includes(keyType)) return;
      await this.registerKey(authClient, keyType, '');
    });
  }

  /**
   * Asks for the `keyType` key and registers it in safe storage, in the Direct Authority Mode the
   * session's key was registered with, and for the session's key type too when it is that key as
   * well. `password` is the safe storage password when this flow already has it; otherwise it is
   * asked for, once per signer. Both prompts state `operation`, the one the key signs, when given.
   */
  private async registerKey(
    authClient: OnlineClient,
    keyType: KeyAuthorityType,
    password: string,
    operation?: OperationSummary
  ): Promise<void> {
    if (!password) password = await this.getPasswordFromUser(operation);
    // Registered from within the prompt: a key hb-auth refuses for its authority keeps it open with the role hint
    const registration = promptedKeyRegistration(keyType, async (typed) => {
      const wif = await typedPrivateKey(this.username, keyType, typed);
      const refusal = wif === typed ? null : await findMasterPasswordRefusal(this.username, keyType, wif);
      if (refusal) return refusal;
      requireStillSignedInAs(this.username);
      // A sign-out during the registration must not leave the key registered for the signed-out account
      await registerAddedSafeStorageKeyWithin(
        authClient,
        { username: this.username, password, wif, keyType },
        this.keyType,
        SHARED_KEY_LOOKUP,
        () => requireStillSignedInAs(this.username),
        (error, removedKeyType) =>
          logger.error(error, 'Cannot remove the %s key registered after a sign-out', removedKeyType)
      );
      return null;
    });
    const passwordFormOptions: PasswordFormOptions = {
      mode: PasswordFormMode.HBAUTH,
      savedAs: savedLoginName(this.username, keyType),
      validatePassword: registration.validateKey,
      i18nKeysForCaptions: {
        title: `login_form.this_operation_requires_your_${keyType}_key_enter_key_and_keep_it_in_safe_storage`,
        inputPasswordPlaceholder: typedKeyPlaceholder(keyType, 'login_form.title_wif_dialog_password')
      },
      operation
    };
    await askWhileSignedIn(this.username, () => this.getKeyFromUser(passwordFormOptions));
    try {
      registration.throwFailure();
    } catch (error) {
      if (error instanceof SignedOutError) throw error;
      logger.error('Error in registerKey: %s', error instanceof Error ? error.message : String(error));
      throw toAuthFailure(error);
    }
    notifySafeStorageKeysChanged();
  }

  /**
   * What the user entered in a dialog opened with `passwordFormOptions`: the key, and how long to
   * remember it. A dismissed dialog is the user's cancel: it rejects with 'No password from user'; one
   * closed by a sign-out rejects with `SignedOutError`.
   */
  protected async getKeyFromUser(
    passwordFormOptions: PasswordFormOptions
  ): Promise<{ password: string; rememberKey?: RememberKey }> {
    try {
      return await PasswordDialogModalPromise({ isOpen: true, passwordFormOptions });
    } catch (error) {
      if (error instanceof SignedOutError) throw error;
      logger.info('No key entered: %s', error instanceof Error ? error.message : String(error));
      throw new Error('No password from user', { cause: error });
    }
  }
}
