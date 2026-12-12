import { getLogger } from '@hive/ui/lib/logging';
import {
  readCondenserLanguage,
  removeCondenserKeys,
  type CondenserMigrationProfile
} from '@smart-signer/lib/condenser-migration';
import { readLocaleCookie, writeLocaleCookie } from '@ui/lib/locale-cookie';
import { cookieLanguages, cookieName } from '@/wallet/i18n/settings';

const logger = getLogger('app');

/**
 * Migrates language preference from Condenser's `language` key to Denser's `NEXT_LOCALE` cookie.
 * Only migrates if NEXT_LOCALE cookie doesn't already exist.
 */
function migrateLanguage(): void {
  try {
    // Skip if Denser already has a language set via cookie
    if (readLocaleCookie()) return;

    const locale = readCondenserLanguage(cookieLanguages);
    if (locale) {
      writeLocaleCookie(locale);
      logger.info('Condenser wallet migration: language "%s" migrated to %s cookie', locale, cookieName);
    }
  } catch (error) {
    logger.error(error, 'Condenser wallet migration: failed to migrate language');
  }
}

/**
 * Removes known Condenser localStorage keys and cookies that are no longer needed.
 */
function cleanupCondenserStorage(): void {
  removeCondenserKeys();

  // Remove Condenser's API endpoint cookie (expire it)
  document.cookie = 'user_preferred_api_endpoint=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

export const WALLET_CONDENSER_MIGRATION: CondenserMigrationProfile = {
  migratedFlagKey: 'condenser-wallet-migrated',
  logLabel: 'Condenser wallet migration',
  migrateSettings: migrateLanguage,
  // No autopost2: nothing more to migrate
  cleanupWithoutLogin: cleanupCondenserStorage,
  cleanup: cleanupCondenserStorage
};
