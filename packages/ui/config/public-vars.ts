import env from '@beam-australia/react-env';
import { resolveSessionTimeConfig } from '@hive/ui/lib/session-time';
import { parsePasskeySigners } from '../lib/passkey-signers';
import { resolveHiveAuthConfig } from './hiveauth';
import { resolveSignInMethods } from './sign-in-methods';

/// Contains list of public variables which can have safely set defaults and allow application build without explicit env. definition

export const configuredAIDomain = env('AI_DOMAIN') ?? 'https://api.hive.blog';
export const configuredSiteDomain = env('SITE_DOMAIN') ?? 'https://hive.blog/';
export const configuredImagesEndpoint = (env('IMAGES_ENDPOINT') ?? 'https://images.hive.blog').replace(
  /\/+$/,
  ''
);
export const configuredApiEndpoint = (env('API_ENDPOINT') ?? 'https://api.hive.blog').replace(/\/+$/, '');
export const configuredRestApiEndpoint = env('REST_API_ENDPOINT')?.replace(/\/+$/, '') || undefined;
/** The haf_fyp API root of the blog's For You feed; the feed is off when it is unset. */
export const configuredFypApiUrl = env('FYP_API_URL')?.replace(/\/+$/, '') || undefined;
/**
 * hivemind REST nodes (whitespace/comma-separated) that feeds, profiles, communities, post
 * discussions and follow lists are read from, failing over across them; while empty those reads
 * use JSON-RPC.
 */
export const configuredHivemindRestNodes = env('HIVEMIND_REST_NODES') ?? '';
export const configuredBlogDomain = env('BLOG_DOMAIN') ?? 'https://hive.blog/';
/** Whether search engines may index the site (robots.txt); off unless `yes`, so a non-production site stays out. */
export const configuredSeoAllowIndexing = env('SEO_ALLOW_INDEXING') === 'yes';
/**
 * The safe-storage idle lock (`APP_SESSION_TIME`, seconds) and the longest one the user may choose
 * (`APP_SESSION_TIME_MAX`). Blog and wallet on one origin share safe storage, so a deployment gives
 * both apps the same values.
 */
export const configuredSessionTime = resolveSessionTimeConfig(env('APP_SESSION_TIME'), env('APP_SESSION_TIME_MAX'));
/**
 * API nodes the browser fails over across; the default mirrors the CSP's own. The CSP `connect-src`
 * allows them plus every node of the API sets' catalog (`@ui/config/api-sets`).
 */
export const configuredAllowedApiNodes =
  env('ALLOWED_HIVE_API_NODES') ??
  'https://api.hive.blog https://api.syncad.com https://api.openhive.network';
/**
 * Explicit per-API-set node preferences (`<set>=<nodes>; ...`, see `parseApiSetPreferences` in
 * `@ui/config/api-sets`); a set without one derives its order from the settings above.
 */
export const configuredApiSetPreferences = env('API_SET_PREFERENCES') || undefined;
/**
 * Passkey signer sites (origins) a lite account can be secured with, in order. One configured: it
 * is used without asking; several: the guest picks one when securing the account.
 */
export const configuredPasskeySigners = parsePasskeySigners(env('PASSKEY_SIGNERS'));
/**
 * The chain lite accounts sign for is the site's own (`CHAIN_ID`): lite_account verifies signatures
 * with its L1 chain id. `LITE_CHAIN_ID` (hex) is an optional check of that: a value differing from
 * the site's chain turns the passkey flows and graduation off. `LITE_ACCOUNT_APP` is the custom_json
 * id of the lite_account app. The flows sign for these, not for what the gateway's `/info` names,
 * and refuse a gateway naming others.
 */
export const configuredLiteChainId = env('LITE_CHAIN_ID')?.trim().toLowerCase() || undefined;
export const configuredLiteAccountApp = env('LITE_ACCOUNT_APP')?.trim() || 'lite_account';
/** HiveAuth sign-in (`HIVEAUTH_ENABLED`) and the HAS relay it talks to (`HIVEAUTH_SERVER`). */
export const configuredHiveAuth = resolveHiveAuthConfig(env);
/**
 * The sign-in methods that are on (`SAFE_STORAGE_ENABLED`, `KEYCHAIN_ENABLED`, `PEAKVAULT_ENABLED`,
 * `METAMASK_ENABLED`, `WIF_ENABLED`, `GOOGLE_DRIVE_ENABLED`); read through `isLoginTypeOffered`
 * (`@smart-signer/lib/auth/known-login-type`).
 */
export const configuredSignInMethods = resolveSignInMethods(env);
