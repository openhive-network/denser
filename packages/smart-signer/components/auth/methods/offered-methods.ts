import { configuredPasskeySigners } from '@ui/config/public-vars';
import { isLoginTypeOffered } from '@smart-signer/lib/auth/known-login-type';
import { KeyType, LoginType } from '@smart-signer/types/common';

// The methods of the "other sign-in options" step, in the order it lists them
const OTHER_METHODS: readonly LoginType[] = [
  LoginType.metamask,
  LoginType.google,
  LoginType.keychain,
  LoginType.peakvault,
  LoginType.wif,
  LoginType.passkey,
  LoginType.hiveauth
];

/** Whether the sign-in dialog offers safe storage, its first step. */
export const isSafeStorageOffered = (): boolean => isLoginTypeOffered(LoginType.hbauth);

/**
 * The methods of the "other sign-in options" step this deployment offers for `preferredKeyTypes`.
 * The passkey signer signs posting operations only, with a signer `PASSKEY_SIGNERS` names.
 */
export function offeredOtherMethods(preferredKeyTypes: readonly KeyType[]): LoginType[] {
  return OTHER_METHODS.filter(
    (loginType) =>
      isLoginTypeOffered(loginType) &&
      (loginType !== LoginType.passkey ||
        (preferredKeyTypes.includes(KeyType.posting) && configuredPasskeySigners.length > 0))
  );
}
