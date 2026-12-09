import { configuredLiteAccountApp, configuredLiteChainId } from '@ui/config/public-vars';
import { siteConfig } from '@ui/config/site';
import type { AuthorityRelay } from './lite-authority-flows';
import type { LiteRelayInfo } from './lite-relay-info-query';

/** What the deployment configures: the site's L1 chain, the optional lite chain pin and the lite_account app id. */
export type LiteDeploymentPins = { siteChainId: string; liteChainId?: string; accountApp: string };

const DEPLOYMENT_PINS: LiteDeploymentPins = {
  siteChainId: siteConfig.chainId,
  liteChainId: configuredLiteChainId,
  accountApp: configuredLiteAccountApp
};

/**
 * The relay the passkey flows and graduation sign through: the site's own chain (lite_account
 * verifies L2 signatures with its HAF build's chain id, the L1 chain's) and the pinned lite_account
 * app id, with what the gateway's `/info` names, which the flows refuse when it differs
 * (`refuseForeignGateway`). Null while the deployment pins a lite chain other than the site's.
 */
export function pinnedLiteRelay(
  info: Extract<LiteRelayInfo, { enabled: true }>,
  pins: LiteDeploymentPins = DEPLOYMENT_PINS
): AuthorityRelay | null {
  const chainId = pins.siteChainId.trim().toLowerCase();
  if (pins.liteChainId !== undefined && pins.liteChainId !== chainId) return null;
  return {
    chainId,
    accountApp: pins.accountApp,
    gateway: { chainId: info.chain_id, accountApp: info.apps.account }
  };
}
