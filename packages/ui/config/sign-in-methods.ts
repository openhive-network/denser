import type { ReadPublicEnv } from './chat';
import { isSettingOff, isSettingOn } from './setting-switch.ts';

/** The sign-in methods a deployment switches on and off with a setting of their own, besides HiveAuth and the passkey signer */
export interface SignInMethodsConfig {
  safeStorage: boolean;
  keychain: boolean;
  peakVault: boolean;
  metaMask: boolean;
  wif: boolean;
  googleDrive: boolean;
}

const ON_UNLESS_OFF: Record<Exclude<keyof SignInMethodsConfig, 'peakVault'>, string> = {
  safeStorage: 'SAFE_STORAGE_ENABLED',
  keychain: 'KEYCHAIN_ENABLED',
  metaMask: 'METAMASK_ENABLED',
  wif: 'WIF_ENABLED',
  googleDrive: 'GOOGLE_DRIVE_ENABLED'
};

/**
 * Which sign-in methods are on. Each is on unless its setting says `no` (also `false`, `off`, `0`),
 * except Peak Vault: on only when `PEAKVAULT_ENABLED` says `yes` (also `true`, `on`, `1`).
 */
export function resolveSignInMethods(read: ReadPublicEnv): SignInMethodsConfig {
  const isOn = (key: keyof typeof ON_UNLESS_OFF) => !isSettingOff(read(ON_UNLESS_OFF[key]));
  return {
    safeStorage: isOn('safeStorage'),
    keychain: isOn('keychain'),
    peakVault: isSettingOn(read('PEAKVAULT_ENABLED')),
    metaMask: isOn('metaMask'),
    wif: isOn('wif'),
    googleDrive: isOn('googleDrive')
  };
}
