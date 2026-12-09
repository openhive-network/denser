'use client';

import { useQuery } from '@tanstack/react-query';
import type { GraduationRelay } from './lite-graduation';
import { relaysLink } from './lite-authority-state';
import { heldKeyRoles, type StoredLiteIdentity } from './lite-identity-record';
import { liteRelayInfoQuery } from './lite-relay-info-query';
import { pinnedLiteRelay } from './lite-relay-pins';

// No runtime import of @hiveio/lite-account here: the header uses this. The offer
// (`use-lite-graduation-offer`) comes with the menu items and the profile notice, the flow
// (`lite-graduation`) with the dialog.

/** Whether `identity`'s owner can sign the link here: its passkey root (secured), or the owner key this browser holds. */
const ownerCanSign = (identity: StoredLiteIdentity): boolean =>
  identity.secured || heldKeyRoles(identity).includes('owner');

/**
 * Whether `identity` may graduate here: `pinnedLiteRelay` gives the relay the link is signed through
 * (the site's chain and the pinned app), its gateway graduates (`relaysLink`) and the identity is registered and its owner can sign the link (a passkey signer gives the new account
 * its keys either way). `ownerSignedLink`: the gateway takes the owner-signed link carrying the
 * keys (`/info.features.graduate_v2`); an older one is offered, but graduating says it is off.
 */
export function useLiteGraduationAccess(identity: StoredLiteIdentity | null): {
  available: boolean;
  relay: GraduationRelay | null;
  ownerSignedLink: boolean;
} {
  const { data } = useQuery(liteRelayInfoQuery);
  const relay = data?.enabled && relaysLink(data) ? pinnedLiteRelay(data) : null;
  if (!data?.enabled || !relay || !identity?.registered || !ownerCanSign(identity)) {
    return { available: false, relay: null, ownerSignedLink: false };
  }
  return {
    available: true,
    relay,
    ownerSignedLink: data.features?.graduate_v2 === true
  };
}
