import { Locator, Page, expect } from '@playwright/test';
import { locatorSelector } from '../../../../../blog/playwright/tests/support/locatorSelector';

export class LoginForm {
  readonly page: Page;
  readonly loginDialog: Locator;
  readonly loginFormHeader: Locator;
  readonly loginFormDescription: Locator;
  readonly usernameInput: Locator;
  readonly passwordInput: Locator;
  readonly wifInput: Locator;
  readonly saveSignInButton: Locator;
  readonly signInButton: Locator;
  readonly otherSignInOptionsButton: Locator;
  readonly otherSignInOptionsHeader: Locator;
  readonly otherSignInOptionsDescription: Locator;
  readonly otherSignInOptionsErrorMessage: Locator;
  readonly otherSignInOptionsUsernameInput: Locator;
  readonly otherSignInOptionsUsernameErrorMsg: Locator;
  readonly hiveKeychainExtensionButton: Locator;
  readonly signInWithWifButton: Locator;
  readonly hiveAuthButton: Locator;
  readonly hiveSignerButton: Locator;
  readonly goBackButton: Locator;
  readonly closeDialog: Locator;

  readonly headerEnterYourKey: Locator;
  readonly postingPrivateKeyInput: Locator;
  readonly rememberKeyForTabCheckbox: Locator;
  readonly rememberKeyOnDeviceCheckbox: Locator;
  readonly postingPrivateKeySubmitButton: Locator;
  readonly postingPrivateKeyCancelButton: Locator;

  readonly usernameErrorMessage: Locator;
  readonly passwordErrorMessage: Locator;
  readonly wifInputErrorMessage: Locator;
  readonly passwordErrorMessageEnterYourWifKey: Locator;

  readonly enterYourPasswordForm: Locator;
  readonly headerEnterYourPassword: Locator;
  readonly passwordToUnlockKeyInput: Locator;
  readonly passwordToUnlockKeySubmitButton: Locator;
  readonly passwordToUnlockKeyCancelButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.loginDialog = page.getByTestId('login-dialog');
    this.loginFormHeader = page.getByText('Sign in with safe storage');
    this.loginFormDescription = page.getByTestId('login-form-description');
    this.usernameInput = page.getByTestId('username-input');
    this.passwordInput = page.getByTestId('password-input');
    this.wifInput = page.getByTestId('wif-input');
    this.saveSignInButton = page.getByTestId('save-sign-in-button');
    this.signInButton = page.locator('[type="submit"]');
    this.otherSignInOptionsButton = page.getByTestId('other-sign-in-options-button');
    this.closeDialog = page.getByTestId('close-dialog');

    this.otherSignInOptionsHeader = page.getByText('Other sign-in options');
    this.otherSignInOptionsDescription = page.getByTestId('other-signin-options-description');
    this.otherSignInOptionsErrorMessage = page.getByTestId('other-signin-options-error-msg');
    this.otherSignInOptionsUsernameInput = page.getByTestId('other-signin-options-username-input');
    this.otherSignInOptionsUsernameErrorMsg = page.getByTestId('other-signin-username-error-msg');
    this.hiveKeychainExtensionButton = page.getByTestId('hive-keychain-extension-button');
    this.signInWithWifButton = page.getByTestId('sign-in-with-wif-button');
    this.hiveAuthButton = page.getByTestId('hive-auth-button');
    this.hiveSignerButton = page.getByTestId('hive-signer-button');
    this.goBackButton = page.getByTestId('go-back-button');

    this.headerEnterYourKey = page.getByText(/^Enter your (posting|active) key$/);
    this.postingPrivateKeyInput = page.getByTestId('posting-private-key-input');
    this.rememberKeyForTabCheckbox = page.getByTestId('remember-key-tab');
    this.rememberKeyOnDeviceCheckbox = page.getByTestId('remember-key-device');
    this.postingPrivateKeySubmitButton = page.getByTestId('password-submit-button');
    this.postingPrivateKeyCancelButton = page.getByTestId('password-cancel-button');

    this.usernameErrorMessage = page.getByTestId('username-error-message');
    this.passwordErrorMessage = page.getByTestId('password-error-message');
    this.wifInputErrorMessage = page.getByTestId('wif-input-error-message');
    this.passwordErrorMessageEnterYourWifKey = page.getByTestId('password-form-error-message');

    this.enterYourPasswordForm = page.getByTestId('enter-password-to-unlock-key');
    this.headerEnterYourPassword = page.getByText('Enter your password');
    this.passwordToUnlockKeyInput = page.getByTestId('posting-private-key-input');
    this.passwordToUnlockKeySubmitButton = page.getByTestId('password-submit-button');
    this.passwordToUnlockKeyCancelButton = page.getByTestId('password-cancel-button');
  }

  async validateDefaultLoginFormIsLoaded() {
    await this.page.waitForSelector(locatorSelector(this.loginFormDescription));
    await expect(this.loginFormDescription).toHaveText('Enter your active key and choose a password that protects it in this browser');
    await expect(this.usernameInput).toHaveAttribute('placeholder', 'Username');
    await expect(this.passwordInput).toHaveAttribute('placeholder', 'Safe storage password');
    await expect(this.wifInput).toHaveAttribute('placeholder', 'Active key or master password');
    await expect(this.saveSignInButton).toBeVisible();
    await expect(this.otherSignInOptionsButton).toBeVisible();
  }

  async validateUnlockUserWithPasswordLoginFormIsLoaded(username: string) {
    await this.page.waitForSelector(locatorSelector(this.loginFormDescription));
    await expect(this.loginFormDescription).toHaveText('Enter your Safe Storage password to unlock your key');
    await expect(this.usernameInput).toHaveAttribute('value', username);
    await expect(this.passwordInput).toHaveAttribute('placeholder', 'Safe storage password');
    await expect(this.signInButton).toBeDisabled();
    await expect(this.otherSignInOptionsButton).toBeVisible();
  }

  async validateDefaultOtherSignInOptionsFormIsLoaded() {
    await this.page.waitForSelector(locatorSelector(this.otherSignInOptionsDescription));
    await expect(this.otherSignInOptionsDescription).toHaveText(
      'Enter your username and select a sign-in method'
    );
    await expect(this.otherSignInOptionsUsernameInput).toHaveAttribute('placeholder', 'Username');
    await expect(this.hiveKeychainExtensionButton).toBeDisabled();
    await expect(this.signInWithWifButton).toBeDisabled();
    await expect(this.hiveAuthButton).toBeDisabled();
    await expect(this.hiveSignerButton).toHaveCount(0);
    await expect(this.goBackButton).toBeEnabled();
  }

  // user when username is typed in Sign in form
  async validateOtherSignInOptionsFormWithUsernameIsLoaded(username: string) {
    await this.page.waitForSelector(locatorSelector(this.otherSignInOptionsDescription));
    await expect(this.otherSignInOptionsDescription).toHaveText(
      'Enter your username and select a sign-in method'
    );
    await expect(this.otherSignInOptionsUsernameInput).toHaveAttribute('value', username);
    // Note: Keychain/MetaMask/PeakVault/Google buttons are only enabled if browser extensions
    // or required configuration (e.g., GOOGLE_DRIVE_CLIENT_ID) are available.
    // On CI (headless), these will typically be disabled. Locally with extensions, they may be enabled.
    // We only assert that WIF and HiveAuth are always enabled (no extension/config required)
    await expect(this.signInWithWifButton).toBeEnabled();
    await expect(this.hiveAuthButton).toBeEnabled();
    await expect(this.hiveSignerButton).toHaveCount(0);
    await expect(this.goBackButton).toBeEnabled();
  }

  async validateEnterYourWifKeyFormIsLoaded() {
    await this.page.waitForSelector(locatorSelector(this.headerEnterYourKey));
    await expect(this.headerEnterYourKey).toBeVisible();
    await expect(this.postingPrivateKeyInput).toBeVisible();
    await expect(this.rememberKeyForTabCheckbox).not.toBeChecked();
    await expect(this.rememberKeyOnDeviceCheckbox).not.toBeChecked();
    await expect(this.postingPrivateKeySubmitButton).toBeVisible();
    await expect(this.postingPrivateKeyCancelButton).toBeVisible();
  }

  async validateEnterYourPasswordToUnlockKeyIsLoaded() {
    await this.page.waitForSelector(locatorSelector(this.enterYourPasswordForm));
    await expect(this.headerEnterYourPassword).toHaveText('Enter your password');
    await expect(this.passwordToUnlockKeyInput).toHaveAttribute('placeholder', 'Password to unlock key');
    await expect(this.passwordToUnlockKeySubmitButton).toBeVisible();
    await expect(this.passwordToUnlockKeyCancelButton).toBeVisible();
  }

  async putEnterYourPasswordToUnlockKey(safeStoragePassword: string) {
    await this.page.waitForSelector(locatorSelector(this.enterYourPasswordForm));
    await expect(this.headerEnterYourPassword).toHaveText('Enter your password');
    await expect(this.passwordToUnlockKeyInput).toHaveAttribute('placeholder', 'Password to unlock key');
    await expect(this.passwordToUnlockKeySubmitButton).toBeVisible();
    await expect(this.passwordToUnlockKeyCancelButton).toBeVisible();
    await this.passwordToUnlockKeyInput.fill(safeStoragePassword);
    await this.passwordToUnlockKeySubmitButton.click();
  }

  async putEnterYourPasswordToUnlockKeyIfNeeded(safeStoragePassword: string) {
    if (await this.enterYourPasswordForm.isVisible()) {
      await this.putEnterYourPasswordToUnlockKey(safeStoragePassword);
    }
  }

  async closeLoginForm() {
    await this.closeDialog.click();
  }
}
