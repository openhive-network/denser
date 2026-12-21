/**
 * The address of the external account recovery tool both apps link and redirect to, from the
 * `REACT_APP_ACCOUNT_RECOVERY_URL` setting. Users type owner keys into that tool, so denser only
 * leads there and never embeds it or runs recovery itself.
 */

/**
 * The recovery tool's address when `value` parses as an absolute `https:` URL, normalised; null
 * for an unset, empty, relative or non-`https:` value, which means the deployment has no tool.
 */
export function accountRecoveryUrl(value: string | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === 'https:' ? url.href : null;
}
