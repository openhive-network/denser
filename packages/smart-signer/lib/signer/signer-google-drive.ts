import '@smart-signer/lib/signer/zod-jitless';
import { SignChallenge, Signer, SignerOptions, SignTransaction } from '@smart-signer/lib/signer/signer';
import { THiveRoles, TTransactionPackType, type ITransaction } from '@hiveio/wax';
import { siteConfig } from "@hive/ui/config/site";
import { hasOAuthPopupIssues } from '@hive/ui/lib/browser-detect';

import { getLogger } from '@hive/ui/lib/logging';
import { getChain } from '@transaction/lib/chain';
import { verifyAuthorityOrThrow } from '@smart-signer/lib/signer/verify-authority';
import { createExternalWallet, IExternalWallet } from '@hiveio/wax-signers-external';
import { PasswordFormMode, PasswordFormOptions } from '@smart-signer/components/password-form';
import { PasswordDialogModalPromise } from '@smart-signer/components/password-dialog';
import { savedLoginName } from '@smart-signer/lib/saved-login-name';
import { OperationSummary, summarizeOperations } from '@smart-signer/lib/signer/operation-summary';
import type { GoogleDriveErrorDialogProps } from '@smart-signer/components/google-drive-error-dialog';
import { missingKeyDialogProps } from '@smart-signer/lib/signer/google-drive-missing-key';
import { GoogleDriveSignInCancelledError } from '@smart-signer/lib/signer/google-drive-sign-in-cancelled';
import { GoogleDriveSessionEndedError } from '@smart-signer/lib/signer/google-drive-session-ended';
import { GoogleDriveConsentCancelledError, googleConsentWindowError } from '@smart-signer/lib/signer/google-drive-consent-errors';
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
import { credentialEpoch, forgetDriveKeys, getDriveKey, rememberDriveKey } from '@smart-signer/lib/signer/tab-credentials';
import { signedInCheckIfSo } from '@smart-signer/lib/signer/signed-in-check';
import { SignedOutError } from '@transaction/lib/signed-out';
import { readDriveRoleKey } from '@smart-signer/lib/signer/google-drive-role-key';
import { signDigestWithWif, warmEphemeralBeekeeper } from '@smart-signer/lib/ephemeral-beekeeper';
import { getSessionTime } from '@hive/ui/lib/session-time-choice';
import * as userLocalStorage from '@smart-signer/lib/auth/user-localstore';
import { googleDriveCallbackUri } from '@smart-signer/lib/google-drive-urls';
import { KeyType, LoginType } from '@smart-signer/types/common';
import { loadGoogleIdentityServices } from '@smart-signer/lib/google-identity-script';
import { isUserCancelled } from '@ui/lib/user-cancelled';
import { PendingPrompt } from '@smart-signer/lib/signer/pending-prompt';

const logger = getLogger('app');

type HiveRole = keyof THiveRoles;

/** The roles that sign transactions, from the least to the most powerful */
const SIGNING_ROLES: readonly HiveRole[] = ['posting', 'active', 'owner'];

/** The roles whose keys a sign-in with `signInKeyType` keeps in the tab: it and those below it */
function keptRoles(signInKeyType: HiveRole): readonly HiveRole[] {
  return SIGNING_ROLES.slice(0, SIGNING_ROLES.indexOf(signInKeyType) + 1);
}

/** The SHA-256, in hex, of a challenge's bytes: of its UTF-8 encoding for a text challenge */
async function challengeDigest(message: SignChallenge['message']): Promise<string> {
  const bytes =
    typeof message === 'string'
      ? new TextEncoder().encode(message)
      : new Uint8Array(ArrayBuffer.isView(message) ? new Uint8Array(message.buffer, message.byteOffset, message.byteLength) : message);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Signs a login transaction with the private key `wif` */
const loginSignerFor = (wif: string) => ({
  async signTransaction(transaction: ITransaction): Promise<void> {
    transaction.addSignature(await signDigestWithWif(transaction.sigDigest, wif));
  }
});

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

/** The Drive holds no wallet, or the wallet lacks the key: `dialogProps` tell the user once the wallet is closed */
class MissingInDriveError extends Error {
  readonly dialogProps: GoogleDriveErrorDialogProps;

  constructor(dialogProps: GoogleDriveErrorDialogProps, options?: ErrorOptions) {
    super(`Google Drive: ${dialogProps.errorType}`, options);
    this.name = 'MissingInDriveError';
    this.dialogProps = dialogProps;
  }
}

/** What one read of the wallet file gives: the operation's key and, while signing in again, the sign-in role's */
interface WalletKeys {
  wif: string;
  signInWif?: string;
}

/** What a wallet key is read for */
interface KeyRequest {
  /** Stated by the password prompt */
  operation?: OperationSummary;
  /** Throws, keeping the password prompt closed, once the account asking is no longer signed in */
  requireSession?: () => void;
}

/** What a password prompt and the check of its password tell each other */
interface PasswordPromptState {
  isCancelled: boolean;
  /** Google's consent, asked for by the check, was not given: the reads waiting for the prompt end with it */
  consentFailure?: { error: unknown };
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
            /** Called instead of `callback` when the popup did not open or was closed */
            error_callback?: (error: { type: string }) => void;
          }): {
            requestCode: (options: { prompt: 'consent' | 'none' }) => void;
          }
        }
      }
    }
  }
}

/**
 * Signs challenges (any strings or byte arrays) or Hive transactions with Hive private keys kept in
 * a wallet file on the user's [Google Drive](https://gitlab.syncad.com/hive/wax/-/blob/develop/examples/ts/signers-external/README.md).
 *
 * Each read opens the file with the password the user enters, takes the one key the operation needs
 * and closes the wallet: neither the file, the wallet, its encryption key nor the Google access
 * token is kept. The key signs in a Beekeeper wallet that lives for the call (see
 * `ephemeral-beekeeper`), as the WIF signer's do.
 * Only the keys of the role the user signed in with and those below it are kept in the tab, once
 * they signed, until they sit unused for the safe-storage idle time (tab-credentials.ts); the key of
 * another role is read again, password and all, for every operation needing it.
 *
 * @export
 * @class SignerGoogleDrive
 * @extends {Signer}
 */
export class SignerGoogleDrive extends Signer {
  constructor(signerOptions: SignerOptions) {
    super(signerOptions, TTransactionPackType.HF_26);
    // Created to sign: the load overlaps the rest of the action, or the user entering the password
    warmEphemeralBeekeeper();
  }

  /** Google's access token while a wallet read is under way, shared by the reads that overlap */
  private _accessToken?: Promise<string>;
  private openReads = 0;
  private readonly passwordPrompt = new PendingPrompt<{ password: string }>();
  /** The login challenge a code exchange fetched for want of a server session, until a signed login uses it */
  private loginChallenge?: string;

  private getAccessTokenForRefreshToken = async (refreshToken: string): Promise<string> => {
    const data = await refreshGoogleDriveAccessToken(refreshToken);
    return data.accessToken;
  }

  /** The stored refresh token, for a signed-in user */
  private savedRefreshToken(): string | null {
    // The refresh route refuses a request without a signed-in session, so a sign-in, which has none
    // yet, asks Google for a code within the user's click instead
    if (!userLocalStorage.getUser().isLoggedIn) return null;
    return readCredential(localStorage, googleRefreshTokenCredentialKey(this.username), () =>
      ownsLegacyCredentials(this.username)
    );
  }

  /** Shares `request` with the reads that overlap until it fails, so that the next one asks again */
  private shareAccessToken(request: Promise<string>): Promise<string> {
    this._accessToken = request;
    request.catch(() => {
      // A newer request that replaced this one stays
      if (this._accessToken === request) this._accessToken = undefined;
    });
    return request;
  }

  private getAccessToken(): Promise<string> {
    if (this._accessToken)
      return this._accessToken;

    if (!hasCompatibleGoogleDriveProvider()) {
      throw new Error('Google Drive Signer is not properly configured.');
    }

    const savedRefresh = this.savedRefreshToken();
    if (savedRefresh) {
      const refreshing: Promise<string> = this.getAccessTokenForRefreshToken(savedRefresh).catch((err) => {
        logger.error('Error refreshing Google Drive access token: %s', err instanceof Error ? err.message : String(err));

        // A newer request answers for the credentials now
        if (this._accessToken && this._accessToken !== refreshing) throw err;

        localStorage.removeItem(googleRefreshTokenCredentialKey(this.username).key);

        this.destroy().catch(() => {});

        throw err;
      });

      return this.shareAccessToken(refreshing);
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

      return this.shareAccessToken(this.exchangeCodeForTokens(pendingCode, true, credentialEpoch(this.username)));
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
    if (this.openReads === 0) throw new GoogleDriveConsentCancelledError('no wallet read waits for it');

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
   * Initiates OAuth via popup (for Chrome, Firefox, etc.). Asks Google for nothing more once the
   * request is no longer shared: the user ended the reads waiting for it.
   */
  private initiatePopupFlow(): Promise<string> {
    // Already loaded when the form offered Google: the popup has to open within the user's click
    const epoch = credentialEpoch(this.username);
    const requireWanted = () => {
      if (this._accessToken !== request) throw new GoogleDriveConsentCancelledError('no wallet read waits for it');
    };
    const request: Promise<string> = loadGoogleIdentityServices()
      .then(() => {
        requireWanted();
        return this.requestCodeInPopup();
      })
      .then((code) => {
        requireWanted();
        return this.exchangeCodeForTokens(code, false, epoch);
      });
    return this.shareAccessToken(request);
  }

  /** The authorization code Google's popup gives; rejects with `googleConsentWindowError` when it was closed or blocked */
  private requestCodeInPopup(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const tokenClient = window.google.accounts.oauth2.initCodeClient({
        client_id: siteConfig.googleDrive.clientId,
        scope: siteConfig.googleDrive.scopes,
        ux_mode: 'popup',
        include_granted_scopes: false,
        callback: ({ code, error }) => {
          if (error) reject(new Error(`Google OAuth error: ${error}`));
          else if (!code) reject(new Error('No code received from Google Drive OAuth2'));
          else resolve(code);
        },
        error_callback: ({ type }) => reject(googleConsentWindowError(type))
      });

      tokenClient.requestCode({ prompt: 'consent' });
    });
  }

  /**
   * Exchanges authorization code for access/refresh tokens. The refresh token is stored unless the
   * account signed out or was switched away from since `epoch`, its `credentialEpoch` as the code
   * was asked for.
   */
  private async exchangeCodeForTokens(code: string, isRedirectMode: boolean, epoch: number): Promise<string> {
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

    if (data.refreshToken && credentialEpoch(this.username) === epoch) {
      localStorage.setItem(googleRefreshTokenCredentialKey(this.username).key, data.refreshToken);
    }

    return data.accessToken;
  }

  async destroy(): Promise<void> {
    this._accessToken = undefined;
    this.loginChallenge = undefined;
    this.passwordPrompt.drop();
    localStorage.removeItem(googleRefreshTokenCredentialKey(this.username).key);
    forgetDriveKeys(this.username);
  }

  /** The role the browser is signed in to the account with, or is signing in with */
  private get signInKeyType(): KeyType {
    return googleDriveSignInKeyType(this.username) ?? this.keyType;
  }

  /**
   * The wallet password the user enters, the prompt stating `operation` when given. Not kept: the
   * next read of the wallet asks again. Reads asking while the prompt is open share its end.
   */
  private askWalletPassword(operation?: OperationSummary): Promise<{ password: string }> {
    return this.passwordPrompt.ask(() => this.openPasswordPrompt(operation));
  }

  private async openPasswordPrompt(operation?: OperationSummary): Promise<{ password: string }> {
    const prompt: PasswordPromptState = { isCancelled: false };
    const passwordFormOptions: PasswordFormOptions = {
      mode: PasswordFormMode.HBAUTH,
      savedAs: savedLoginName(this.username, 'googleDrive'),
      validatePassword: (password) => this.checkWalletPassword(password, prompt),
      i18nKeysForCaptions: {
        inputPasswordPlaceholder: 'password_form.google_drive_password_placeholder'
      },
      operation
    };

    let answer: { password: string };
    try {
      answer = await PasswordDialogModalPromise({
        isOpen: true,
        passwordFormOptions
      });
    } catch (error) {
      prompt.isCancelled = true;
      logger.error('Error in askWalletPassword: %s', error instanceof Error ? error.message : String(error));
      throw new Error('No password from user');
    }
    if (prompt.consentFailure) throw prompt.consentFailure.error;
    return answer;
  }

  /**
   * The password prompt's `validatePassword`: resolves with the wrong-password message key when
   * `password` does not decrypt the wallet file, keeping the prompt open for another one, else with
   * null, closing it. A Google session failure drops the session and reads the file once more, so a
   * stale session does not let the prompt close on a password it did not check; when Google's
   * consent is then not given, the prompt's reads end with that. Any other failure is left to the
   * wallet read that follows the prompt. Once the prompt is cancelled it asks for no token.
   */
  private async checkWalletPassword(password: string, prompt: PasswordPromptState): Promise<string | null> {
    const requireSession = signedInCheckIfSo(this.username);
    const getToken = () => this.getAccessTokenForCheck(prompt);
    try {
      await retryAfterGoogleSignIn(
        () => this.readWalletWithPassword(password, getToken),
        (error) => {
          // The token may be another read's by now
          if (prompt.isCancelled) throw error;
          requireSession();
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

  /**
   * The access token for the check of `prompt`'s password: none once the prompt was cancelled, nor
   * once Google's consent was not given, as wax asks for a token again after a failed one. A refused
   * refresh is not final: the next call asks for consent.
   */
  private async getAccessTokenForCheck(prompt: PasswordPromptState): Promise<string> {
    if (prompt.isCancelled) throw new GoogleDriveConsentCancelledError('the password prompt was closed');
    if (prompt.consentFailure) throw prompt.consentFailure.error;
    const isRefresh = this.savedRefreshToken() !== null;
    try {
      return await this.getAccessToken();
    } catch (error) {
      if (!isRefresh) prompt.consentFailure = { error };
      throw error;
    }
  }

  /** Decrypts the wallet file with `password`, rejecting as wax does when it cannot */
  private async readWalletWithPassword(password: string, getToken: () => Promise<string>): Promise<void> {
    const probe = await createExternalWallet(
      await getChain(),
      getToken,
      async () => ({ password }),
      siteConfig.googleDrive.walletFileName
    );
    try {
      await probe.enumStoredAccounts();
    } finally {
      await probe.close();
    }
  }

  /** Opens the wallet file with the password the user enters, for `request` */
  private async openWallet({ operation, requireSession }: KeyRequest): Promise<IExternalWallet> {
    const accessToken = trackAccessToken(() => this.getAccessToken());
    return createExternalWallet(
      await getChain(),
      accessToken.getToken,
      async (missingStorageFile) => {
        if (missingStorageFile) {
          accessToken.throwIfFailed();
          this.throwIfSigningInAgain();
          throw new MissingInDriveError({ errorType: 'wallet_not_found' });
        }
        requireSession?.();
        return this.askWalletPassword(operation);
      },
      siteConfig.googleDrive.walletFileName
    );
  }

  /**
   * The private key of `keyType` read from the wallet file, a missing wallet, key or account shown
   * to the user once the wallet is closed. While signing in again (`loginChallenge`), the server
   * session is made again with the sign-in role's key.
   */
  private async readRoleKey(keyType: HiveRole, request: KeyRequest): Promise<string> {
    let keys: WalletKeys;
    try {
      keys = await this.readWalletKeys(keyType, request);
    } catch (error) {
      if (!(error instanceof MissingInDriveError)) throw error;
      throw await waitForGoogleDriveErrorDialog(error.dialogProps);
    }
    if (keys.signInWif) await this.signInAgain(keys.signInWif);
    return keys.wif;
  }

  /**
   * Opens the wallet file, reads the keys and closes it, dropping the access token once no other
   * read is under way: one going on may have no session to refresh it with until this one signed in again.
   * While signing in again, the sign-in role's key is read from the same open wallet.
   */
  private async readWalletKeys(keyType: HiveRole, request: KeyRequest): Promise<WalletKeys> {
    let wallet: IExternalWallet | undefined;
    this.openReads += 1;
    try {
      wallet = await this.openWallet(request);
      const wif = await this.readKeyOrMissing(wallet, keyType);
      logger.info('Read the %s key of %s from the Google Drive wallet', keyType, this.username);
      if (!this.loginChallenge) return { wif };
      return { wif, signInWif: this.signInKeyType === keyType ? wif : await this.readSignInKey(wallet) };
    } finally {
      this.openReads -= 1;
      if (this.openReads === 0) this._accessToken = undefined;
      // Its Beekeeper holds the file's encryption key
      await wallet?.close();
    }
  }

  private async readKeyOrMissing(wallet: IExternalWallet, keyType: HiveRole): Promise<string> {
    try {
      return await readDriveRoleKey(wallet, this.username, keyType);
    } catch (readError) {
      const dialogProps = missingKeyDialogProps(readError, this.username, keyType);
      if (!dialogProps) throw readError;
      if (dialogProps.errorType === 'account_not_found') this.throwIfSigningInAgain(readError);
      logger.debug('Google Drive wallet lacks a key: %s', readError instanceof Error ? readError.message : String(readError));
      throw new MissingInDriveError(dialogProps, { cause: readError });
    }
  }

  /** The sign-in role's key, for signing in again; rejects with GoogleDriveSessionEndedError when the file lacks it */
  private async readSignInKey(wallet: IExternalWallet): Promise<string> {
    const { username, signInKeyType } = this;
    try {
      return await readDriveRoleKey(wallet, username, signInKeyType);
    } catch (error) {
      this.loginChallenge = undefined;
      throw new GoogleDriveSessionEndedError(username, signInKeyType, { cause: error });
    }
  }

  /**
   * Reads the `keyType` key, signing in to Google again if the Google token or Drive access failed.
   * A cancel, a wrong password or a missing key rejects without a new Google sign-in, as does, with
   * SignedOutError, a failure after the signed-in user signed out.
   */
  private async readRoleKeyOrSignInAgain(keyType: HiveRole, request: KeyRequest): Promise<string> {
    const requireSession = signedInCheckIfSo(this.username);
    try {
      return await this.readRoleKey(keyType, request);
    } catch (error) {
      if (!needsGoogleSignInAgain(error)) throw error;
      requireSession();
      logger.error('Error reading the Google Drive wallet: %s Signing in to Google again', error instanceof Error ? error.message : String(error));
      this._accessToken = undefined;
      this.loginChallenge = undefined;
      return this.readRoleKey(keyType, request);
    }
  }

  /**
   * Throws GoogleDriveSessionEndedError while signing in again: a Google account whose Drive lacks
   * the wallet or the key of the signed-in account must not sign in another one in its place.
   */
  private throwIfSigningInAgain(cause?: unknown): void {
    if (!this.loginChallenge) return;
    this.loginChallenge = undefined;
    throw new GoogleDriveSessionEndedError(this.username, this.signInKeyType, { cause });
  }

  /**
   * Creates the server session again, when a code exchange fetched a login challenge for want of
   * it, by signing that challenge with `signInWif`, the key of the role the browser is signed in
   * with, as a Google Drive sign-in does. Rejects with GoogleDriveSessionEndedError when the session
   * is not made, and with SignedOutError when the user signed out meanwhile.
   */
  private async signInAgain(signInWif: string): Promise<void> {
    const { loginChallenge, username, signInKeyType } = this;
    if (!loginChallenge) return;
    this.loginChallenge = undefined;
    try {
      await signInAgainWithGoogleDrive({
        username,
        keyType: signInKeyType,
        loginChallenge,
        pack: this.pack,
        signer: loginSignerFor(signInWif)
      });
      logger.info('Signed %s in again with Google Drive', username);
    } catch (error) {
      if (error instanceof SignedOutError) throw error;
      logger.error('Signing %s in again with Google Drive failed: %s', username, error instanceof Error ? error.message : String(error));
      throw new GoogleDriveSessionEndedError(username, signInKeyType, { cause: error });
    }
  }

  /**
   * `sign`'s result with the `keyType` key: the one kept in this tab, else the one read from the
   * wallet for `request`, which is kept, once it signed, when the sign-in role covers it and the
   * account neither signed out nor was switched away from since `epoch`, its `credentialEpoch`.
   */
  private async withRoleKey<T>(
    keyType: HiveRole,
    request: KeyRequest,
    sign: (wif: string) => Promise<T>,
    // Not the stored user: a sign-in signs before it is stored
    epoch = credentialEpoch(this.username)
  ): Promise<T> {
    const keptWif = getDriveKey(this.username, keyType);
    if (keptWif) return sign(keptWif);

    const wif = await this.readRoleKeyOrSignInAgain(keyType, request);
    const result = await sign(wif);
    if (
      keptRoles(this.signInKeyType).includes(keyType) &&
      rememberDriveKey(this.username, keyType, wif, getSessionTime(), epoch)
    ) {
      logger.info('Kept the %s key of %s from the Google Drive wallet for this tab', keyType, this.username);
    }
    return result;
  }

  /**
   * Signs the SHA-256 of the challenge's bytes, of its UTF-8 encoding for a text challenge, with the
   * session's key. Rejects with SignedOutError, asking for no password, once the signed-in user signed
   * out or was switched away from.
   */
  async signChallenge({ message }: SignChallenge): Promise<string> {
    const { username, keyType } = this;
    logger.debug('in SignerGoogleDrive.signChallenge %o', { username, keyType });
    const epoch = credentialEpoch(username);
    const requireSession = signedInCheckIfSo(username);
    const digest = await challengeDigest(message);
    requireSession();
    return this.withRoleKey(keyType, { requireSession }, (wif) => signDigestWithWif(digest, wif), epoch);
  }

  async signTransaction({ transaction, requiredKeyType }: SignTransaction): Promise<string> {
    try {
      const authTx = (await getChain()).createTransactionFromProto(transaction);
      const keyType = requiredKeyType ?? this.keyType;
      const operation = summarizeOperations(authTx.transaction.operations);

      return await this.withRoleKey(keyType, { operation }, async (wif) => {
        authTx.addSignature(await signDigestWithWif(authTx.sigDigest, wif));
        await verifyAuthorityOrThrow(authTx, TTransactionPackType.HF_26, 'Google Drive');
        logger.debug('authTx.transaction.signatures: %o', authTx.transaction.signatures);
        return authTx.transaction.signatures[0];
      });
    } catch (error) {
      if (!(error instanceof GoogleDriveSignInCancelledError) && !isUserCancelled(error)) {
        logger.error('SignerGoogleDrive.signTransaction error: %s', error instanceof Error ? error.message : String(error));
      }
      throw error;
    }
  }
}
