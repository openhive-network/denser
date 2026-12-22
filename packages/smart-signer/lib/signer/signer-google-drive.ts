import '@smart-signer/lib/signer/zod-jitless';
import { SignChallenge, Signer, SignerOptions, SignTransaction } from '@smart-signer/lib/signer/signer';
import { THiveRoles, TTransactionPackType } from '@hiveio/wax';
import { siteConfig } from "@hive/ui/config/site";
import { hasOAuthPopupIssues } from '@hive/ui/lib/browser-detect';

import { getLogger } from '@hive/ui/lib/logging';
import { getChain } from '@transaction/lib/chain';
import { verifyAuthorityOrThrow } from '@smart-signer/lib/signer/verify-authority';
import { createExternalWallet, IExternalWallet, IExternalWalletContent } from '@hiveio/wax-signers-external';
import { PasswordFormMode, PasswordFormOptions } from '@smart-signer/components/password-form';
import { PasswordDialogModalPromise } from '@smart-signer/components/password-dialog';
import { OperationSummary, summarizeOperations } from '@smart-signer/lib/signer/operation-summary';
import type { GoogleDriveErrorDialogProps } from '@smart-signer/components/google-drive-error-dialog';
import { missingKeyDialogProps } from '@smart-signer/lib/signer/google-drive-missing-key';
import { GoogleDriveSignInCancelledError } from '@smart-signer/lib/signer/google-drive-sign-in-cancelled';
import { GoogleDriveSessionEndedError } from '@smart-signer/lib/signer/google-drive-session-ended';
import {
  exchangeGoogleDriveCode,
  refreshGoogleDriveAccessToken,
  signInAgainWithGoogleDrive
} from '@smart-signer/lib/signer/google-drive-session';
import {
  isWalletDecryptionFailure,
  needsGoogleSignInAgain,
  retryAfterGoogleSignIn,
  trackAccessToken,
  WRONG_WALLET_PASSWORD_KEY
} from '@smart-signer/lib/signer/google-drive-wallet-errors';
import {
  GOOGLE_OAUTH_CODE_KEY,
  GOOGLE_OAUTH_ERROR_KEY,
  GOOGLE_OAUTH_USERNAME_KEY,
  GOOGLE_OAUTH_KEYTYPE_KEY,
  GOOGLE_OAUTH_NONCE_KEY,
  encodeUrlSafeBase64,
  generateOAuthNonce,
  setOAuthDataWithTimestamp,
  clearOAuthData
} from '@smart-signer/lib/google-oauth-constants';
import { googleRefreshTokenCredentialKey, readCredential } from '@smart-signer/lib/signer/credential-storage';
import {
  forgetDriveEncryptionKey,
  getDriveEncryptionKey,
  rememberDriveEncryptionKey
} from '@smart-signer/lib/signer/tab-credentials';
import * as userLocalStorage from '@smart-signer/lib/auth/user-localstore';
import { googleDriveCallbackUri } from '@smart-signer/lib/google-drive-urls';
import { KeyType, LoginType } from '@smart-signer/types/common';
import { loadGoogleIdentityServices } from '@smart-signer/lib/google-identity-script';
import { isUserCancelled } from '@ui/lib/user-cancelled';

const logger = getLogger('app');

export const hasCompatibleGoogleDriveProvider = () => !!siteConfig.googleDrive.clientId;

/**
 * Whether the Google Drive credentials stored before they were kept per account are `username`'s:
 * they belonged to whoever was signed in with Google Drive then, i.e. the stored current user.
 */
function ownsLegacyCredentials(username: string): boolean {
  const currentUser = userLocalStorage.getUser();
  return currentUser.isLoggedIn && currentUser.loginType === LoginType.google && currentUser.username === username;
}

/**
 * The key the browser is signed in to `username` with Google Drive, whose server session the signer
 * may then create again (`signInAgainWithGoogleDrive`); undefined when it is not, nor kept in one.
 */
function googleDriveSignInKeyType(username: string): KeyType | undefined {
  const user = userLocalStorage.getUser();
  const isSignedIn =
    user.isLoggedIn && user.loginType === LoginType.google && user.username === username && user.authenticateOnBackend;
  return isSignedIn ? user.keyType : undefined;
}

/**
 * Shows the dialog pointing the user to Hive Bridge and resolves, once it is closed (by Cancel, ✕
 * or going to Hive Bridge), with the error that ends the sign-in.
 */
async function waitForGoogleDriveErrorDialog(props: GoogleDriveErrorDialogProps): Promise<GoogleDriveSignInCancelledError> {
  const { GoogleDriveErrorDialogPromise } = await import('@smart-signer/components/google-drive-error-dialog');
  const closedBy = await GoogleDriveErrorDialogPromise({ isOpen: true, ...props }).then(
    () => 'dialog',
    (reason: unknown) => String(reason)
  );
  return new GoogleDriveSignInCancelledError(`${props.errorType} (${closedBy})`);
}

declare global {
  interface Window {
    google: {
      accounts: {
        oauth2: {
          initCodeClient(config: {
            client_id: string;
            scope: string;
            ux_mode: 'popup' | 'redirect';
            redirect_uri?: string;
            state?: string;
            include_granted_scopes?: boolean;
            callback: (response: { code?: string; error?: string }) => void;
          }): {
            requestCode: (options: { prompt: 'consent' | 'none' }) => void;
          }
        }
      }
    }
  }
}

/**
 * Signs challenges (any strings) or Hive transactions with Hive private
 * keys, using [Google Drive](https://gitlab.syncad.com/hive/wax/-/blob/develop/examples/ts/signers-external/README.md).
 *
 * @export
 * @class SignerGoogleDrive
 * @extends {Signer}
 */
export class SignerGoogleDrive extends Signer {
  constructor(signerOptions: SignerOptions) {
    super(signerOptions, TTransactionPackType.HF_26);
  }

  private walletInstance?: Promise<IExternalWalletContent>;
  private rawWallet?: IExternalWallet;
  private _accessToken?: Promise<string>;
  private passwordPromise?: Promise<{ password: string }>;
  private currentKeyType?: keyof THiveRoles;
  /** The login challenge a code exchange fetched for want of a server session, until a signed login uses it */
  private loginChallenge?: string;

  private getAccessTokenForRefreshToken = async (refreshToken: string): Promise<string> => {
    const data = await refreshGoogleDriveAccessToken(refreshToken);

    localStorage.setItem(googleRefreshTokenCredentialKey(this.username).key, refreshToken);

    return data.accessToken;
  }

  private getAccessToken(): Promise<string> {
    if (this._accessToken)
      return this._accessToken;

    if (!hasCompatibleGoogleDriveProvider()) {
      throw new Error('Google Drive Signer is not properly configured.');
    }

    // Check for saved refresh token first. The refresh route refuses a request without a signed-in
    // session, so a sign-in, which has none yet, asks Google for a code within the user's click instead
    const savedRefresh = userLocalStorage.getUser().isLoggedIn
      ? readCredential(localStorage, googleRefreshTokenCredentialKey(this.username), () =>
          ownsLegacyCredentials(this.username)
        )
      : null;
    if (savedRefresh) {
      this._accessToken = this.getAccessTokenForRefreshToken(savedRefresh).catch((err) => {
        logger.error('Error refreshing Google Drive access token: %s', err instanceof Error ? err.message : String(err));

        localStorage.removeItem(googleRefreshTokenCredentialKey(this.username).key);

        this.destroy().catch(() => {});

        throw err;
      });

      return this._accessToken!;
    }

    // Check if we have a pending OAuth code from redirect flow (Safari)
    const pendingCode = sessionStorage.getItem(GOOGLE_OAUTH_CODE_KEY);
    const pendingError = sessionStorage.getItem(GOOGLE_OAUTH_ERROR_KEY);

    if (pendingError) {
      clearOAuthData();
      return Promise.reject(new Error(`Google OAuth error: ${pendingError}`));
    }

    if (pendingCode) {
      // We have a code from redirect - exchange it
      clearOAuthData();

      this._accessToken = this.exchangeCodeForTokens(pendingCode, true);
      return this._accessToken;
    }

    // Determine which OAuth flow to use based on browser
    const useRedirectMode = hasOAuthPopupIssues();

    if (useRedirectMode) {
      return this.initiateRedirectFlow();
    } else {
      return this.initiatePopupFlow();
    }
  }

  /**
   * Initiates OAuth via redirect (for Safari).
   * Stores login context and redirects to Google OAuth.
   *
   * Security measures:
   * - CSRF protection via nonce in state parameter
   * - URL-safe base64 encoding for state
   * - Timestamp for TTL-based cleanup of stale data
   */
  private async initiateRedirectFlow(): Promise<string> {
    await loadGoogleIdentityServices();

    // Generate CSRF nonce and store it for validation on callback
    const nonce = generateOAuthNonce();
    sessionStorage.setItem(GOOGLE_OAUTH_NONCE_KEY, nonce);

    // Store login context for resumption after redirect
    sessionStorage.setItem(GOOGLE_OAUTH_USERNAME_KEY, this.username);
    sessionStorage.setItem(GOOGLE_OAUTH_KEYTYPE_KEY, this.keyType);

    // Set timestamp for TTL-based cleanup
    setOAuthDataWithTimestamp();

    const returnUrl = window.location.href;
    // Use URL-safe base64 encoding and include nonce for CSRF protection
    const state = encodeUrlSafeBase64(JSON.stringify({ returnUrl, nonce }));
    const redirectUri = googleDriveCallbackUri(window.location.origin);

    const tokenClient = window.google.accounts.oauth2.initCodeClient({
      client_id: siteConfig.googleDrive.clientId,
      scope: siteConfig.googleDrive.scopes,
      ux_mode: 'redirect',
      redirect_uri: redirectUri,
      state,
      include_granted_scopes: false,
      callback: () => {
        // This won't be called in redirect mode
      }
    });

    tokenClient.requestCode({ prompt: 'consent' });

    // Return a promise that never resolves (page will redirect)
    return new Promise(() => {});
  }

  /**
   * Initiates OAuth via popup (for Chrome, Firefox, etc.).
   */
  private initiatePopupFlow(): Promise<string> {
    // Already loaded when the form offered Google: the popup has to open within the user's click
    this._accessToken = loadGoogleIdentityServices().then(() => this.requestCodeInPopup());
    return this._accessToken;
  }

  private requestCodeInPopup(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const tokenClient = window.google.accounts.oauth2.initCodeClient({
        client_id: siteConfig.googleDrive.clientId,
        scope: siteConfig.googleDrive.scopes,
        ux_mode: 'popup',
        include_granted_scopes: false,
        callback: async (response: { code?: string; error?: string }) => {
          if (response.error) {
            reject(new Error(`Google OAuth error: ${response.error}`));
            return;
          }

          try {
            if (!response.code) {
              reject(new Error('No code received from Google Drive OAuth2'));
              return;
            }

            const accessToken = await this.exchangeCodeForTokens(response.code, false);
            resolve(accessToken);
          } catch (error) {
            reject(error);
          }
        }
      });

      tokenClient.requestCode({ prompt: 'consent' });
    });
  }

  /**
   * Exchanges authorization code for access/refresh tokens.
   */
  private async exchangeCodeForTokens(code: string, isRedirectMode: boolean): Promise<string> {
    const body: Record<string, string> = { code };

    // For redirect mode, include the redirect_uri that was used during authorization
    if (isRedirectMode) {
      body.redirectUri = googleDriveCallbackUri(window.location.origin);
    }

    const data = await exchangeGoogleDriveCode(body, this.username, googleDriveSignInKeyType(this.username));
    if (data.loginChallenge) {
      logger.info('No signed-in session for the Google Drive token of %s: signing in again', this.username);
      this.loginChallenge = data.loginChallenge;
    }

    if (data.refreshToken) {
      localStorage.setItem(googleRefreshTokenCredentialKey(this.username).key, data.refreshToken);
    }

    return data.accessToken;
  }

  async destroy(): Promise<void> {
    this._accessToken = undefined;
    this.loginChallenge = undefined;
    this.passwordPromise = undefined;
    this.rawWallet = undefined;
    localStorage.removeItem(googleRefreshTokenCredentialKey(this.username).key);
    forgetDriveEncryptionKey(this.username);
  }

  /**
   * The encryption key this tab keeps for the account's wallet, else the wallet password the user
   * enters, the prompt stating `operation` when given: asked once per tab, as the key the password
   * opens is then kept in memory (tab-credentials.ts) for every later operation, active ones too.
   */
  private async getEncryptionCredentials(
    operation?: OperationSummary
  ): Promise<{ password: string } | { encryptionKey: string }> {
    const encryptionKey = getDriveEncryptionKey(this.username);
    if (encryptionKey) {
      logger.info('Using the encryption key kept in this tab for the Google Drive wallet');
      return { encryptionKey };
    }

    const passwordFormOptions: PasswordFormOptions = {
      mode: PasswordFormMode.HBAUTH,
      validatePassword: (password) => this.checkWalletPassword(password),
      i18nKeysForCaptions: {
        inputPasswordPlaceholder: 'password_form.google_drive_password_placeholder'
      },
      operation
    };

    try {
      if (!this.passwordPromise) {
        this.passwordPromise = PasswordDialogModalPromise({
          isOpen: true,
          passwordFormOptions
        });
      }
      const { password } = await this.passwordPromise;

      // The password is not kept: the encryption key it opens is, once the wallet loads
      return { password };
    } catch (error) {
      logger.error('Error in getEncryptionCredentials: %s', error instanceof Error ? error.message : String(error));
      // A closed prompt ends this sign-in only: the next one asks again
      this.passwordPromise = undefined;
      throw new Error('No password from user');
    }
  }

  /**
   * The password prompt's `validatePassword`: resolves with the wrong-password message key when
   * `password` does not decrypt the wallet file, keeping the prompt open for another one, else with
   * null, closing it. A Google session failure drops the session and reads the file once more, so a
   * stale session does not let the prompt close on a password it did not check. Any other failure is
   * left to the wallet load that follows the prompt.
   */
  private async checkWalletPassword(password: string): Promise<string | null> {
    try {
      await retryAfterGoogleSignIn(
        () => this.readWalletWithPassword(password),
        (error) => {
          logger.debug('Google Drive wallet not read: %s Signing in to Google again', error instanceof Error ? error.message : String(error));
          this._accessToken = undefined;
        }
      );
      return null;
    } catch (error) {
      if (isWalletDecryptionFailure(error)) return WRONG_WALLET_PASSWORD_KEY;
      logger.debug('Google Drive wallet password not checked: %s', error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  /** Decrypts the wallet file with `password`, rejecting as wax does when it cannot */
  private async readWalletWithPassword(password: string): Promise<void> {
    const probe = await createExternalWallet(
      await getChain(),
      () => this.getAccessToken(),
      async () => ({ password }),
      siteConfig.googleDrive.walletFileName
    );
    try {
      await probe.enumStoredAccounts();
    } finally {
      await probe.close();
    }
  }

  private getWallet(
    username: string,
    keyType: keyof THiveRoles,
    forceLogin = false,
    operation?: OperationSummary
  ): Promise<IExternalWalletContent> {
    if (forceLogin || (this.currentKeyType && keyType !== this.currentKeyType)) {
      this.walletInstance = undefined;
      this._accessToken = undefined;
      this.loginChallenge = undefined;
      this.passwordPromise = undefined;
      this.rawWallet = undefined;
      // Only clear the kept encryption key on forceLogin (explicit re-auth request)
      if (forceLogin) {
        forgetDriveEncryptionKey(this.username);
      }
    }

    if (this.walletInstance)
      return this.walletInstance;

    this.walletInstance = new Promise<IExternalWalletContent>(async (resolve, reject) => {
      // Track whether we used cached WIF (to know if we should retry on failure)
      let usedCachedWif = false;
      let usedPassword = false;

      const attemptWalletLoad = async (): Promise<IExternalWalletContent> => {
        const accessToken = trackAccessToken(() => this.getAccessToken());
        const wallet = await createExternalWallet(
          await getChain(),
          accessToken.getToken,
          async (missingStorageFile) => {
            if (missingStorageFile) {
              accessToken.throwIfFailed();
              this.throwIfSigningInAgain();
              throw await waitForGoogleDriveErrorDialog({ errorType: 'wallet_not_found' });
            }

            const credentials = await this.getEncryptionCredentials(operation);

            // Track what type of credentials we're using
            if ('encryptionKey' in credentials) {
              usedCachedWif = true;
            } else {
              usedPassword = true;
            }

            return credentials;
          },
          siteConfig.googleDrive.walletFileName
        );

        // Store reference to raw wallet for WIF extraction
        this.rawWallet = wallet;

        // Load the wallet for the specified key type
        let provider: IExternalWalletContent;
        try {
          provider = await wallet.loadForHiveKey(username, keyType);
        } catch (loadError) {
          const dialogProps = missingKeyDialogProps(loadError, username, keyType);
          if (!dialogProps) throw loadError;
          if (dialogProps.errorType === 'account_not_found') this.throwIfSigningInAgain(loadError);
          logger.debug('Google Drive wallet lacks a key: %s', loadError instanceof Error ? loadError.message : String(loadError));
          // The password decrypted the wallet, so it is kept: adding the key in Hive Bridge needs no new one
          if (usedPassword) this.cacheEncryptionKeyWif(wallet);
          throw await waitForGoogleDriveErrorDialog(dialogProps);
        }

        logger.info('Obtained Google Drive wallet for user %s with key type %s', username, keyType);

        // If we used a password (not cached WIF), extract and cache the WIF now
        if (usedPassword) this.cacheEncryptionKeyWif(wallet);

        this.currentKeyType = keyType;

        return provider;
      };

      try {
        const provider = await attemptWalletLoad();
        resolve(provider);
      } catch (error) {
        // If we used cached WIF and it failed, it might be from a different Google account
        // Clear WIF and retry with password prompt
        if (
          usedCachedWif &&
          !usedPassword &&
          !(error instanceof GoogleDriveSignInCancelledError) &&
          !(error instanceof GoogleDriveSessionEndedError)
        ) {
          logger.info('Wallet load failed with cached WIF, clearing and retrying with password prompt');
          forgetDriveEncryptionKey(this.username);
          this.passwordPromise = undefined;
          usedCachedWif = false;

          try {
            const provider = await attemptWalletLoad();
            resolve(provider);
            return;
          } catch (retryError) {
            if (!(retryError instanceof GoogleDriveSignInCancelledError)) {
              logger.error('Error in getWallet retry: %s', retryError instanceof Error ? retryError.message : String(retryError));
            }
            reject(retryError);
            return;
          }
        }

        if (!(error instanceof GoogleDriveSignInCancelledError)) {
          logger.error('Error in getWallet: %s', error instanceof Error ? error.message : String(error));
        }
        reject(error);
      }
    });

    // A failed load is not kept, so the next operation tries again (e.g. after adding the key in Hive Bridge)
    const walletInstance = this.walletInstance;
    walletInstance.catch(() => {
      if (this.walletInstance === walletInstance) this.walletInstance = undefined;
    });

    return walletInstance;
  }

  private cacheEncryptionKeyWif(wallet: IExternalWallet): void {
    try {
      rememberDriveEncryptionKey(this.username, wallet.getEncryptionKeyWif());
      logger.info('Kept the encryption key of the Google Drive wallet for this tab');
    } catch (wifError) {
      logger.error('Failed to extract/cache encryption key WIF: %s', wifError instanceof Error ? wifError.message : String(wifError));
      // Non-fatal: wallet is already loaded, just won't have cached WIF next time
    }
  }

  /**
   * Gets the wallet, signing in to Google again (`forceLogin`) if the Google token or Drive access
   * failed. A cancel, a wrong password or a missing key rejects without a new Google sign-in.
   */
  private async getWalletOrSignInAgain(
    username: string,
    keyType: keyof THiveRoles,
    operation?: OperationSummary
  ): Promise<IExternalWalletContent> {
    try {
      return await this.getWallet(username, keyType, false, operation);
    } catch (error) {
      if (!needsGoogleSignInAgain(error)) throw error;
      logger.error('Error obtaining Google Drive wallet: %s Retrying with forceLogin=true', error instanceof Error ? error.message : String(error));

      return this.getWallet(username, keyType, true, operation);
    }
  }

  /**
   * Throws GoogleDriveSessionEndedError while signing in again: a Google account whose Drive lacks
   * the wallet or the key of the signed-in account must not sign in another one in its place.
   */
  private throwIfSigningInAgain(cause?: unknown): void {
    if (!this.loginChallenge) return;
    this.loginChallenge = undefined;
    throw new GoogleDriveSessionEndedError(this.username, googleDriveSignInKeyType(this.username) ?? this.keyType, { cause });
  }

  /**
   * Creates the server session again, when a code exchange fetched a login challenge for want of
   * it, by signing that challenge with the key the browser is signed in with, as a Google Drive
   * sign-in does. `provider` holds the `keyType` key of the loaded wallet. Rejects with
   * GoogleDriveSessionEndedError when the session is not made.
   */
  private async signInAgainIfNeeded(provider: IExternalWalletContent, keyType: keyof THiveRoles): Promise<void> {
    const { loginChallenge, username } = this;
    if (!loginChallenge) return;
    this.loginChallenge = undefined;
    const signInKeyType = googleDriveSignInKeyType(username) ?? this.keyType;
    try {
      const signer =
        signInKeyType === keyType || !this.rawWallet ? provider : await this.rawWallet.loadForHiveKey(username, signInKeyType);
      await signInAgainWithGoogleDrive({ username, keyType: signInKeyType, loginChallenge, pack: this.pack, signer });
      logger.info('Signed %s in again with Google Drive', username);
    } catch (error) {
      logger.error('Signing %s in again with Google Drive failed: %s', username, error instanceof Error ? error.message : String(error));
      throw new GoogleDriveSessionEndedError(username, signInKeyType, { cause: error });
    }
  }

  /** The wallet holding the `keyType` key, with the server session made again when it had ended */
  private async getSigningWallet(
    username: string,
    keyType: keyof THiveRoles,
    operation?: OperationSummary
  ): Promise<IExternalWalletContent> {
    const provider = await this.getWalletOrSignInAgain(username, keyType, operation);
    await this.signInAgainIfNeeded(provider, keyType);
    return provider;
  }

  async signChallenge({ message }: SignChallenge): Promise<string> {
    const { username, keyType } = this;
    logger.debug('in SignerGoogleDrive.signChallenge %o', { message, username, keyType });
    try {
      const provider = await this.getSigningWallet(username, keyType);

      let pk: string | null = null;
      for(const key of provider.enumStoredHiveKeys(username, keyType)) {
        pk = key.publicKey;
        break;
      }
      if (!pk) {
        throw await waitForGoogleDriveErrorDialog({ errorType: 'key_not_found', username, keyType });
      }

      if (typeof message !== "string")
        message = await crypto.subtle.digest(
          "SHA-256",
          new Uint8Array(message as ArrayBuffer)
        );

      const signature = await provider.encryptData(message, pk);

      logger.debug('google signature: %s', signature);
      return signature;
    } catch (error) {
      throw error;
    }
  }

  async signTransaction({ transaction, requiredKeyType }: SignTransaction): Promise<string> {
    try {
      const authTx = (await getChain()).createTransactionFromProto(transaction);
      const keyType = requiredKeyType ?? this.keyType;
      const operation = summarizeOperations(authTx.transaction.operations);

      const provider = await this.getSigningWallet(this.username, keyType, operation);
      await provider.signTransaction(authTx);

      await verifyAuthorityOrThrow(authTx, TTransactionPackType.HF_26, 'Google Drive');
      logger.debug('authTx.transaction.signatures: %o', authTx.transaction.signatures);
      return authTx.transaction.signatures[0];
    } catch (error) {
      if (!(error instanceof GoogleDriveSignInCancelledError) && !isUserCancelled(error)) {
        logger.error('SignerGoogleDrive.signTransaction error: %s', error instanceof Error ? error.message : String(error));
      }
      throw error;
    }
  }
}
