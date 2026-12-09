import { configuredLiteAccountApp, configuredLiteChainId } from '@ui/config/public-vars';
import type { AuthorityRelay } from './lite-authority-flows';
import type { LiteRelayInfo } from './lite-relay-info-query';

/**
 * The relay the passkey flows and graduation sign through: the deployment's pinned chain and
 * lite_account app id, with what the gateway's `/info` names, which the flows refuse when it differs
 * (`refuseForeignGateway`). Null while the deployment pins no chain id.
 */
export function pinnedLiteRelay(info: Extract<LiteRelayInfo, { enabled: true }>): AuthorityRelay | null {
  if (!configuredLiteChainId) return null;
  return {
    chainId: configuredLiteChainId,
    accountApp: configuredLiteAccountApp,
    gateway: { chainId: info.chain_id, accountApp: info.apps.account }
  };
}
