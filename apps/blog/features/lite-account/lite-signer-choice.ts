import { trustedSignerOrigin } from '@ui/lib/passkey-signers';

/** The longest recorded origin a notice quotes: `meta.signer` may hold up to 2 KB of anything. */
const MAX_UNTRUSTED_HOST = 64;

/**
 * Which passkey signer a lite flow opens, from the origins recorded for the account (the stored
 * identity's `signer`, the root's `meta.signer`): text whoever wrote the record chose, so only a hint.
 */
export type SignerChoice = {
  /** The first recorded origin that is a configured signer. */
  trusted?: string;
  /** With none trusted, the host of the first recorded origin: never opened, only named in a notice. */
  untrustedHost?: string;
  /**
   * The signer to open without asking: the trusted one; else, with an untrusted origin recorded, the
   * only configured signer; else, with nothing recorded, the first configured. Absent: the user picks.
   */
  signer?: string;
};

function recordedHost(recorded: string): string {
  try {
    return new URL(recorded).host || recorded.slice(0, MAX_UNTRUSTED_HOST);
  } catch {
    return recorded.slice(0, MAX_UNTRUSTED_HOST);
  }
}

/** The signer choice for the origins `recorded`, in order of preference, among the configured `signers`. */
export function chooseSigner(recorded: readonly (string | undefined)[], signers: readonly string[]): SignerChoice {
  const origins = recorded.filter((origin): origin is string => !!origin);
  for (const origin of origins) {
    const trusted = trustedSignerOrigin(origin, signers);
    if (trusted) return { trusted, signer: trusted };
  }
  if (origins.length === 0) return signers.length > 0 ? { signer: signers[0] } : {};
  const untrustedHost = recordedHost(origins[0]);
  return signers.length === 1 ? { untrustedHost, signer: signers[0] } : { untrustedHost };
}
