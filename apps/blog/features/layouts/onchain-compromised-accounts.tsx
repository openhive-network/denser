'use client';

import { setOnChainCompromisedAccounts } from '@ui/config/lists/compromised-accounts';

/**
 * Hands @hive.blog's blacklist, as the server used it for this page, to the browser. It renders before
 * the components that check accounts, so the server render and the hydration check the same names.
 * Only the browser writes its copy: on the server the set is process-wide, shared by concurrent
 * renders, and only the layout's refresh (lib/onchain-compromised-accounts.ts) may change it.
 */
const OnChainCompromisedAccounts = ({ names }: { names: string[] }) => {
  if (typeof window !== 'undefined') setOnChainCompromisedAccounts(names);
  return null;
};

export default OnChainCompromisedAccounts;
