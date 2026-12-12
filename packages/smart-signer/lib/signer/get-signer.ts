import { SignerGoogleDrive } from '@smart-signer/lib/signer/signer-google-drive';
import { SignerHbauth } from '@smart-signer/lib/signer/signer-hbauth';
import { SignerHiveauth } from '@smart-signer/lib/signer/signer-hiveauth';
import { SignerKeychain } from '@smart-signer/lib/signer/signer-keychain';
import { SignerPeakvault } from '@smart-signer/lib/signer/signer-peakvault';
import { SignerMetaMask } from '@smart-signer/lib/signer/signer-metamask';
import { SignerPasskey } from '@smart-signer/lib/signer/signer-passkey';
import { SignerWif } from '@smart-signer/lib/signer/signer-wif';
import { LoginType } from '@smart-signer/types/common';
import { SignerOptions } from '@smart-signer/lib/signer/signer';
import { isLoginTypeOffered } from '@smart-signer/lib/auth/known-login-type';

export type SignerTool = SignerHbauth | SignerHiveauth | SignerKeychain | SignerPeakvault | SignerMetaMask | SignerGoogleDrive | SignerWif | SignerPasskey;
export type RegisteredSigners = {
  [key in LoginType]?: any;
};

const registeredSigners: RegisteredSigners = {};
registeredSigners[LoginType.hbauth] = SignerHbauth;
registeredSigners[LoginType.hiveauth] = SignerHiveauth;
registeredSigners[LoginType.keychain] = SignerKeychain;
registeredSigners[LoginType.metamask] = SignerMetaMask;
registeredSigners[LoginType.google] = SignerGoogleDrive;
registeredSigners[LoginType.peakvault] = SignerPeakvault;
registeredSigners[LoginType.wif] = SignerWif;
registeredSigners[LoginType.passkey] = SignerPasskey;

function signerFactory({
  username,
  loginType,
  keyType,
  storageType,
}: SignerOptions): SignerTool {
  return new registeredSigners[loginType]({
    username,
    loginType,
    keyType,
    storageType,
  }) as SignerTool;
}

/**
 * Creates instance of one of `SignerTool` for given `loginType` and
 * returns it. Instance signs challenges or Hive transactions with Hive
 * private keys and returns signature. Following tools are used:
 *
 * 1. [Hbauth](https://gitlab.syncad.com/hive/hb-auth), handled in
 *    SignerHbauth class.
 * 2. [Keychain](https://hive-keychain.com/), handled in SignerKeychain
 *    class.
 * 3. [Hiveauth](https://hiveauth.com/), handled in SignerHiveauthclass.
 * 4. So known "Wif" custom tool
 * 5. [Peakvault](https://vault.peakd.com/), handled in SignerPeakvault
 *    class.
 * 6. [MetaMask](https://metamask.io/), handled in SignerMetaMask class.
 * 7. [Google Drive](https://gitlab.syncad.com/hive/wax/-/blob/develop/examples/ts/signers-external/README.md),
 *    handled in SignerGoogleDrive class.
 * 8. A passkey signer (hive-passkey-signer), in a popup, handled in
 *    SignerPasskey class (posting authority only).
 *
 * A login type this deployment has switched off (`isLoginTypeOffered`) is
 * refused like an unknown one.
 *
 * @export
 * @param {SignerOptions} options
 * @returns {SignerTool}
 */
export function getSigner(options: SignerOptions): SignerTool {
  const { loginType } = options;
  if (registeredSigners[loginType] && isLoginTypeOffered(loginType)) {
    return signerFactory(options);
  }
  throw new Error('Invalid loginType');
}
