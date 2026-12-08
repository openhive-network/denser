export interface FormBeneficiary {
  account: string;
  /** Share in percent, as typed in the advanced settings ("10" for 10%). */
  weight: string;
}

export interface BroadcastBeneficiary {
  account: string;
  /** Share in basis points (1000 for 10%), as `comment_options` carries it. */
  weight: number;
}

/**
 * The beneficiaries a new post's `comment_options` carries for the form's list: shares in basis
 * points, rows without a positive share dropped, sorted by account as the chain requires.
 */
export function toBroadcastBeneficiaries(
  beneficiaries: readonly FormBeneficiary[] | undefined
): BroadcastBeneficiary[] {
  return (beneficiaries ?? [])
    .map(({ account, weight }) => ({ account, weight: Number(weight) * 100 }))
    .filter((b) => b.weight > 0)
    .sort((a, b) => a.account.localeCompare(b.account));
}

/** A broadcast share in percent (10 for 1000 basis points). */
export const beneficiaryPercent = (beneficiary: BroadcastBeneficiary): number => beneficiary.weight / 100;
