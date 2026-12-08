"use client";

import { useId } from "react";
import { useTranslation } from "@/blog/i18n/client";
import { useBeneficiaryShares } from "@/blog/features/post-editor/hooks/use-beneficiary-shares";
import {
  FormBeneficiary,
  toBroadcastBeneficiaries,
} from "@/blog/features/post-editor/lib/broadcast-beneficiaries";

/** Each beneficiary the post's `comment_options` will carry, with its share; nothing without one. */
export function PublishingBeneficiaries({ beneficiaries }: { beneficiaries: FormBeneficiary[] }) {
  const { t } = useTranslation("common_blog");
  const { formatShare } = useBeneficiaryShares();
  const headingId = useId();
  const shares = toBroadcastBeneficiaries(beneficiaries);

  if (shares.length === 0) return null;

  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground" data-testid="publishing-beneficiaries">
      <span id={headingId}>
        {t("submit_page.advanced_settings_dialog.beneficiaries", { num: shares.length })}
      </span>
      <ul aria-labelledby={headingId} className="flex flex-col gap-0.5 ps-2">
        {shares.map((share, index) => (
          <li
            key={`${share.account}:${index}`}
            className="flex min-w-0 items-baseline justify-between gap-2"
            data-testid="publishing-beneficiary"
          >
            <span className="min-w-0 break-all" data-testid="publishing-beneficiary-account">
              {share.account}
            </span>
            <span className="shrink-0 tabular-nums" data-testid="publishing-beneficiary-share">
              {formatShare(share)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
