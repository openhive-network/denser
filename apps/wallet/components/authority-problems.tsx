import { MAX_AUTH_WEIGHT, MAX_WEIGHT_THRESHOLD, type AuthorityProblem } from '@/wallet/lib/authority-checks';
import { useTranslation } from '@/wallet/i18n/client';
import { useLocale } from '@ui/components/locale-context';
import { formatNumber } from '@ui/lib/locale-format';

interface AuthorityProblemsProps {
  /** The role whose problems to show */
  level: string;
  problems: readonly AuthorityProblem[];
}

/** Why the edited role cannot be submitted, one line per problem. */
const AuthorityProblems = ({ level, problems: allProblems }: AuthorityProblemsProps) => {
  const { t } = useTranslation('common_wallet');
  const { locale } = useLocale();
  const problems = allProblems.filter((problem) => problem.level === level);
  if (!problems.length) return null;
  const message = (problem: AuthorityProblem) => {
    const authority = t(`authorities_page.${problem.level}_authority`);
    switch (problem.kind) {
      case 'owner_empty':
        return t('authorities_page.problems.owner_empty');
      case 'invalid_threshold':
        return t('authorities_page.problems.invalid_threshold', {
          authority,
          max: formatNumber(MAX_WEIGHT_THRESHOLD, locale)
        });
      case 'invalid_weight':
        return t('authorities_page.problems.invalid_weight', {
          authority,
          name: problem.keyOrAccount,
          max: formatNumber(MAX_AUTH_WEIGHT, locale)
        });
      case 'unreachable_threshold':
        return t('authorities_page.problems.unreachable_threshold', {
          authority,
          threshold: problem.threshold,
          total: problem.total
        });
    }
  };
  return (
    <ul
      role="alert"
      className="flex flex-col gap-1 text-sm text-destructive [overflow-wrap:anywhere]"
      data-testid={`authority-problems-${level}`}
    >
      {problems.map((problem) => (
        <li key={`${problem.kind}-${problem.kind === 'invalid_weight' ? problem.keyOrAccount : ''}`}>
          {message(problem)}
        </li>
      ))}
    </ul>
  );
};

export default AuthorityProblems;
