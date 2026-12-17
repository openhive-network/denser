import { LoginType } from '@smart-signer/types/common';
import { isLoginTypeOffered } from '@smart-signer/lib/auth/known-login-type';
import { hasCompatibleKeychain } from '@smart-signer/lib/signer/keychain-presence';
import type { CondenserLoginData } from './condenser-migration';

/** The sign-in methods a Condenser login is taken over with. */
export type CondenserLoginType = LoginType.keychain | LoginType.wif;

/**
 * How a Condenser login signs in here: by Keychain when Condenser used it and it is here (more
 * secure), else with the posting key Condenser saved. A method switched off is never used; null
 * when neither can be.
 */
export function chooseCondenserLoginType({ postingWif, loginWithKeychain }: CondenserLoginData): CondenserLoginType | null {
  if (loginWithKeychain && isLoginTypeOffered(LoginType.keychain) && hasCompatibleKeychain()) return LoginType.keychain;
  if (postingWif && postingWif !== 'none' && isLoginTypeOffered(LoginType.wif)) return LoginType.wif;
  return null;
}
