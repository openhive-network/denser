/**
 * Accounts that are compromised or run by scammers. Their posts, comments and profile are shown with
 * links as plain text, without images, comments collapsed, and a note why.
 *
 * One account per line. Remove the line once the account is recovered or no longer a threat.
 */
const compromisedAccounts = `
iscrak
`
  .trim()
  .split('\n');

export default compromisedAccounts;
