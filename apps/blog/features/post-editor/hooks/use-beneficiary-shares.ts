"use client";

import { useCallback } from "react";
import { useLocale } from "@ui/components/locale-context";
import { formatList, formatPercent } from "@ui/lib/locale-format";
import { useTranslation } from "@/blog/i18n/client";
import {
  BroadcastBeneficiary,
  FormBeneficiary,
  beneficiaryPercent,
  toBroadcastBeneficiaries,
} from "@/blog/features/post-editor/lib/broadcast-beneficiaries";

const PERCENT_DECIMALS = 2;

/** Formatters for the beneficiaries a new post will broadcast, in the page's locale. */
export function useBeneficiaryShares() {
  const { t } = useTranslation("common_blog");
  const { locale } = useLocale();

  const formatShare = useCallback(
    (beneficiary: BroadcastBeneficiary) => {
      const percent = beneficiaryPercent(beneficiary);
      return formatPercent(percent, locale, Number.isInteger(percent) ? 0 : PERCENT_DECIMALS);
    },
    [locale]
  );

  /** "alice (10%) and bob (5%)", or null when the broadcast carries no beneficiary. */
  const describeShares = useCallback(
    (beneficiaries: readonly FormBeneficiary[] | undefined): string | null => {
      const shares = toBroadcastBeneficiaries(beneficiaries);
      if (shares.length === 0) return null;
      return formatList(
        shares.map((b) =>
          t("submit_page.beneficiary_share", { account: b.account, share: formatShare(b) })
        ),
        locale
      );
    },
    [t, locale, formatShare]
  );

  return { formatShare, describeShares };
}
