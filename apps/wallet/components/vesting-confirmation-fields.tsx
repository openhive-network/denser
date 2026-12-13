'use client';

import { Icons } from '@ui/components/icons';
import { Input } from '@ui/components/input';
import { useLocale } from '@ui/components/locale-context';
import { formatAsset } from '@ui/lib/asset-format';
import { formatAmount } from '@ui/lib/locale-format';
import { convertStringToBig } from '@ui/lib/helpers';
import { useTranslation } from '@/wallet/i18n/client';
import type { VestingConfirmation } from '@/wallet/lib/vesting-conversion';

const READ_ONLY_FIELD = 'text-stale-900 pointer-events-none block w-full cursor-default! px-3 py-2.5';

function ConfirmationRow({ label, value, account }: { label: string; value: string; account?: boolean }) {
  return (
    <div className="grid grid-cols-4 items-center gap-4">
      {label}
      <div className="relative col-span-3">
        <Input value={value} readOnly className={account ? `${READ_ONLY_FIELD} pl-11` : READ_ONLY_FIELD} />
        {account ? (
          <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
            <Icons.atSign className="h-5 w-5" />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The accounts of a power down or a delegation confirmation, the HP typed and the VESTS its OK signs.
 */
export function VestingConfirmationFields({
  accounts,
  confirmation
}: {
  accounts: { label: string; name: string }[];
  confirmation: VestingConfirmation;
}) {
  const { t } = useTranslation('common_wallet');
  const { locale } = useLocale();
  return (
    <>
      {accounts.map(({ label, name }) => (
        <ConfirmationRow key={label} label={label} value={name} account />
      ))}
      <ConfirmationRow
        label={t('transfers_page.amount')}
        value={formatAmount(convertStringToBig(confirmation.hp), 'HP', locale)}
      />
      <ConfirmationRow
        label={t('transfers_page.vests_amount')}
        value={formatAsset(confirmation.vests, { locale })}
      />
    </>
  );
}
