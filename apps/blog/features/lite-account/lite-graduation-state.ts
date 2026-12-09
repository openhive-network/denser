import type { LiteGraduationView } from '@hiveio/lite-account';
import { formatNumber } from '@ui/lib/locale-format';
import type { GraduationStep } from './lite-graduation';

// No runtime import of @hiveio/lite-account: the identity menu and the profile read these.

/**
 * What the identity menu and the profile offer, from the gateway's graduation read: `eligible`
 * (the upgrade, with the ledger amount and the threshold, if any), `progress` (below the threshold:
 * shown disabled, `percent` of the way), `linked` (graduated to `account`), or `none` (the policy
 * says no and there is no progress to show, e.g. not on an allow-list).
 */
export type GraduationOffer =
  | { kind: 'eligible'; rewards: number; threshold: number | null }
  | { kind: 'progress'; rewards: number; threshold: number; percent: number }
  | { kind: 'linked'; account: string }
  | { kind: 'none' };

export function graduationOffer(view: LiteGraduationView): GraduationOffer {
  if (view.linked_account) return { kind: 'linked', account: view.linked_account };
  const rewards = view.rewards_hbd;
  const threshold = view.threshold_hbd;
  if (view.eligible) return { kind: 'eligible', rewards, threshold };
  if (threshold === null || threshold <= 0) return { kind: 'none' };
  const percent = Math.min(99, Math.max(0, Math.floor((rewards / threshold) * 100)));
  return { kind: 'progress', rewards, threshold, percent };
}

// An HBD amount as the ledger shows it: three decimals.
const HBD_DECIMALS = 3;

type Translate = (key: string, options: Record<string, string | number>) => string;

/**
 * How far an offer's account is, as the menu and the profile say it: the ledger amount, the threshold
 * and the progress, the amounts in `locale`.
 */
export function graduationAmount(
  t: Translate,
  offer: Extract<GraduationOffer, { kind: 'eligible' | 'progress' }>,
  locale: string
): string {
  const formatHbd = (amount: number) => formatNumber(amount, locale, HBD_DECIMALS);
  const rewards = formatHbd(offer.rewards);
  if (offer.kind === 'progress') {
    return t('lite_account.graduation.progress', { rewards, threshold: formatHbd(offer.threshold), percent: offer.percent });
  }
  return offer.threshold === null
    ? t('lite_account.graduation.earned', { rewards })
    : t('lite_account.graduation.reached', { rewards, threshold: formatHbd(offer.threshold) });
}

/** The `POST /graduate` refusals and the flow's own failures the dialog names; any other is `unavailable`. */
const GRADUATION_ERRORS = new Set([
  'not_eligible',
  'name_taken',
  'name_invalid',
  'daily_cap',
  'graduation_disabled',
  'creator_balance',
  'rate_limited',
  'auth_failed',
  'broadcast_failed',
  'signer_keys',
  'gateway_mismatch'
]);

const errorCode = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;

/** The `lite_account.graduation.errors.*` key of a failed graduation or link step (not a signer failure). */
export function graduationErrorKey(error: unknown): string {
  const code = errorCode(error);
  return `lite_account.graduation.errors.${code && GRADUATION_ERRORS.has(code) ? code : 'unavailable'}`;
}

/** The message of a graduation whose account the chain does not show with the signed keys. */
export const KEYS_MISMATCH_KEY = 'lite_account.graduation.keys_mismatch';

/**
 * Where the dialog is: picking the name (with the last attempt's error, if any), running a step,
 * done, the account created but its link not confirmed (retrying, or with the retry's error), or
 * the account not shown with the signed keys (nothing recorded, no sign-in offered).
 */
export type GraduationFlowState =
  | { phase: 'name'; error?: string }
  | { phase: 'running'; step: GraduationStep }
  | { phase: 'done'; account: string }
  | { phase: 'link_failed'; account: string; retrying: boolean; error?: string }
  | { phase: 'verify_failed'; account: string; error: string };

const errorAccount = (error: unknown): string | undefined =>
  error instanceof Error && 'account' in error && typeof error.account === 'string' ? error.account : undefined;

/**
 * The state a failure that names an account leads to: `keys_mismatch` to `verify_failed`, and the
 * gateway's `not_eligible` naming the account it created earlier to `link_failed` for it, whose
 * retry relays the link; null for any other failure.
 */
export function graduationFailureState(error: unknown): GraduationFlowState | null {
  const code = errorCode(error);
  const account = errorAccount(error);
  if (!account) return null;
  if (code === 'keys_mismatch') return { phase: 'verify_failed', account, error: KEYS_MISMATCH_KEY };
  if (code === 'not_eligible') return { phase: 'link_failed', account, retrying: false };
  return null;
}
