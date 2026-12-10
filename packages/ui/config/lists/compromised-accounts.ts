/**
 * Accounts that are compromised or run by scammers. Their posts, comments and profile are shown with
 * links as plain text, without images, comments collapsed, and a note why.
 *
 * Two sources: this in-repo list, and the on-chain blacklist of @hive.blog (setOnChainCompromisedAccounts),
 * which changes without a deploy. Check an account with isCompromisedAccount.
 *
 * One account per line. Remove the line once the account is recovered or no longer a threat.
 */
const compromisedAccounts = `
airdrop-notice
airdrop.notice
airdroprewards
bemybaby
bunker.hive
communityrewards
daimusic95
danielito19
der.prophet
dianypds
dreeyorr
grecki-bazar-ewy
hellene8
hive-notice
hive-reward
hive.airdrop
hive.airdrops
hive.blog.reward
hive.notice
hiveblock.reward
iscrak
jessica-khol
juwel2018
karenb54
kcd
king.saviour
laestacion
loyalty.reward
mencho
paul.robert
smogg
sps.airdrop
sps.rewards
stefany0720
wahacoce
`
  .trim()
  .split('\n');

declare global {
  // One set per process (or page): server route bundles and the server's two module layers may each
  // evaluate this module, and all of them must check the names the root layout handed on.
  var denserOnChainCompromisedAccounts: ReadonlySet<string> | undefined;
}

/**
 * Accounts on @hive.blog's on-chain blacklist. The server sets them from its cached copy, and the page
 * passes the same names to the browser, so both render with one list.
 */
export const setOnChainCompromisedAccounts = (names: readonly string[]): void => {
  globalThis.denserOnChainCompromisedAccounts = new Set(names);
};

/** Is this account on the in-repo list or on @hive.blog's blacklist? */
export const isCompromisedAccount = (name?: string | null): boolean =>
  !!name &&
  (compromisedAccounts.includes(name) || (globalThis.denserOnChainCompromisedAccounts?.has(name) ?? false));

/**
 * Is this notification caused by a listed account ("@name mentioned you", a reply, a vote, ...)?
 * The account is the first mention in msg, or the author in url when msg names none. The url author
 * alone does not decide: in a moderator's "@mod flagged a post" it is the listed account acted on.
 */
export const isFromCompromisedAccount = (notification: { msg?: string; url?: string }): boolean => {
  const actor =
    (notification.msg || '').match(/^@([a-z0-9.-]+)/i)?.[1] ??
    (notification.url || '').match(/^@([a-z0-9.-]+)\//i)?.[1];
  return !!actor && isCompromisedAccount(actor.toLowerCase());
};

export default compromisedAccounts;
