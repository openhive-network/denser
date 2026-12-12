import type { LoginType, User } from '@smart-signer/types/common';
import { configuredHiveAuth, configuredSignInMethods } from '@ui/config/public-vars';

// Every LoginType and whether this deployment has it on, kept complete by tsc; spelled out so the
// module loads without the enum
const OFFERED_LOGIN_TYPES: Record<`${LoginType}`, boolean> = {
  hbauth: configuredSignInMethods.safeStorage,
  keychain: configuredSignInMethods.keychain,
  peakvault: configuredSignInMethods.peakVault,
  metamask: configuredSignInMethods.metaMask,
  google: configuredSignInMethods.googleDrive,
  hiveauth: configuredHiveAuth.enabled,
  wif: configuredSignInMethods.wif,
  // PASSKEY_SIGNERS decides only whether the sign-in dialog offers it: the wallet, which never offers
  // it, does without the setting, and a signer missing from it is refused by passkey-binding.ts
  passkey: true
};

const isLoginTypeName = (loginType: string): loginType is `${LoginType}` => Object.hasOwn(OFFERED_LOGIN_TYPES, loginType);

/**
 * Whether this deployment has the sign-in method `loginType`: one the code has, which its setting
 * leaves on. Nothing offers, signs with or keeps a session of any other.
 */
export function isLoginTypeOffered(loginType: string): boolean {
  return isLoginTypeName(loginType) && OFFERED_LOGIN_TYPES[loginType];
}

/**
 * Whether `user` signed in with a method this deployment has (`isLoginTypeOffered`). A session
 * stored with any other login type, such as a removed or switched-off method's, cannot sign and is
 * to be read as signed out.
 */
export function hasKnownLoginType({ loginType }: Pick<User, 'loginType'>): boolean {
  return isLoginTypeOffered(loginType);
}
