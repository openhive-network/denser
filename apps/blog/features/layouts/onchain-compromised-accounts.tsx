'use client';

import { setOnChainCompromisedAccounts } from '@ui/config/lists/compromised-accounts';

/**
 * Hands @hive.blog's blacklist, as the server used it for this page, to the browser. It is the first
 * element of <body>, so it runs before the components that check accounts.
 */
const OnChainCompromisedAccounts = ({ names }: { names: string[] }) => {
  setOnChainCompromisedAccounts(names);
  return null;
};

export default OnChainCompromisedAccounts;
