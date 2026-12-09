'use client';

import { useQuery } from '@tanstack/react-query';
import { configuredPasskeySigners } from '@ui/config/public-vars';
import { liteAuthorityQuery } from './lite-authority-query';
import {
  passkeyRoot,
  relaysUpdateAuthority,
  securityWarning,
  type SecurityNotice
} from './lite-authority-state';
import type { AuthorityRelay } from './lite-authority-flows';
import { canSecureInSafeStorage, type StoredLiteIdentity } from './lite-identity-record';
import { liteRelayInfoQuery } from './lite-relay-info-query';
import { pinnedLiteRelay } from './lite-relay-pins';

// No runtime import of @hiveio/lite-account here: the header uses these. The flow runner
// (`use-passkey-flow`) comes with the dialogs, the flows (`lite-authority-flows`) on the click.

/**
 * Whether the deployment configures a passkey signer, its gateway relays lite authority edits and
 * `pinnedLiteRelay` gives a relay (none while an optional lite chain check names another chain than
 * the site's); when all hold, that relay: the site's chain and the pinned app, which the flows refuse
 * a gateway naming others than. Otherwise no passkey UI is shown.
 */
export function useLitePasskeyAccess(): { available: boolean; relay: AuthorityRelay | null } {
  const { data } = useQuery(liteRelayInfoQuery);
  const relay = data?.enabled && relaysUpdateAuthority(data) ? pinnedLiteRelay(data) : null;
  if (configuredPasskeySigners.length === 0 || !relay) return { available: false, relay: null };
  return { available: true, relay };
}

/** The lite account `name`'s authority, read through the gateway while `enabled`. */
export function useLiteAuthority(name: string | undefined, enabled: boolean) {
  return useQuery({ ...liteAuthorityQuery(name ?? ''), enabled: enabled && !!name });
}

/**
 * The security warning for the browser's registered lite identity, where the gateway relays
 * authority edits: from the account's authority (read while `enabled`), with its passkey's label
 * when it has one, or, until it is read, from whether this browser secured it. Elsewhere `unsecured`
 * while its keys can still move into Safe Storage. An unregistered identity has nothing on chain to
 * secure yet.
 */
export function useLiteSecurityWarning(
  identity: StoredLiteIdentity | null,
  enabled: boolean
): SecurityNotice | null {
  const { available } = useLitePasskeyAccess();
  const registered = !!identity?.registered;
  const authority = useLiteAuthority(identity?.name, available && enabled && registered);
  if (!registered || !identity) return null;
  if (!available) return canSecureInSafeStorage(identity) && !identity.secured ? { warning: 'unsecured' } : null;
  if (!authority.data) return identity.secured ? null : { warning: 'unsecured' };
  const warning = securityWarning(authority.data);
  if (!warning) return null;
  const passkeyLabel = passkeyRoot(authority.data)?.label;
  return passkeyLabel ? { warning, passkeyLabel } : { warning };
}

/** How a signer origin is shown: its host. */
export const signerHostname = (origin: string): string => new URL(origin).host;
