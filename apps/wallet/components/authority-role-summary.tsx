import type { WeightedAuth } from '@/wallet/lib/authority-checks';
import type { RoleChange } from '@/wallet/lib/authority-changes';
import { useTranslation } from '@/wallet/i18n/client';
import { useLocale } from '@ui/components/locale-context';
import { formatNumber } from '@ui/lib/locale-format';

const AuthList = ({ title, auths }: { title: string; auths: readonly WeightedAuth[] }) => {
  const { t } = useTranslation('common_wallet');
  const { locale } = useLocale();
  if (!auths.length) return null;
  return (
    <div>
      <p className="font-medium">{title}</p>
      <ul className="flex flex-col gap-1">
        {auths.map(({ keyOrAccount, thresholdWeight }) => (
          <li key={keyOrAccount} className="flex flex-wrap justify-between gap-x-2">
            <span className="min-w-0 font-mono text-xs [overflow-wrap:anywhere]">{keyOrAccount}</span>
            <span className="shrink-0">
              {t('authorities_page.confirm.weight', { weight: formatNumber(thresholdWeight, locale) })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** A role as the change will sign it: its threshold, every key and account with its weight, and the accounts it adds. */
const AuthorityRoleSummary = ({ change }: { change: RoleChange }) => {
  const { t } = useTranslation('common_wallet');
  const { locale } = useLocale();
  const authority = t(`authorities_page.${change.level}_authority`);
  return (
    <section className="flex flex-col gap-2 border-t pt-2" data-testid={`authority-summary-${change.level}`}>
      <h3 className="font-semibold text-foreground">{authority}</h3>
      <p>{t('authorities_page.confirm.threshold', { threshold: formatNumber(change.threshold, locale) })}</p>
      <AuthList title={t('authorities_page.confirm.keys')} auths={change.keys} />
      <AuthList title={t('authorities_page.confirm.accounts')} auths={change.accounts} />
      {change.grantedAccounts.map((account) => (
        <p key={account} className="font-medium text-destructive [overflow-wrap:anywhere]">
          {t(`authorities_page.confirm.account_added_${change.level}`, { account })}
        </p>
      ))}
    </section>
  );
};

export default AuthorityRoleSummary;
