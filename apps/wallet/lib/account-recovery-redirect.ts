import { accountRecoveryUrl } from '@ui/lib/account-recovery-url';

/**
 * The wallet's account recovery paths (its old page and condenser's) lead to the external recovery
 * tool the deployment configures (`REACT_APP_ACCOUNT_RECOVERY_URL`); without one they are 404s.
 */
const ACCOUNT_RECOVERY_PATHS = new Set(['/recovery_step_1', '/recover_account_step_1', '/recover_account_step_2']);

/**
 * The address a path in the app (without the base path) is redirected to: the configured recovery
 * tool's, exactly, for a recovery path; null for another path or when no valid tool is configured.
 */
export function accountRecoveryRedirect(pathInApp: string, configuredUrl: string | undefined): string | null {
  return ACCOUNT_RECOVERY_PATHS.has(pathInApp) ? accountRecoveryUrl(configuredUrl) : null;
}
