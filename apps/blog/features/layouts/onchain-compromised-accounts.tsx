'use client';

import { setOnChainCompromisedAccounts } from '@ui/config/lists/compromised-accounts';

/**
 * Hands @hive.blog's blacklist, as the server used it for this page, to the browser. It renders before
 * the components that check accounts, so the server render and the hydration check the same names.
 */
const OnChainCompromisedAccounts = ({ names }: { names: string[] }) => {
  setOnChainCompromisedAccounts(names);
  return null;
};

export default OnChainCompromisedAccounts;
