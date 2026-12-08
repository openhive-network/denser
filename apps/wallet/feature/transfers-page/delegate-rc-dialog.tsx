import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Button,
  DialogFooter,
  Input,
  Label
} from '@ui/components';
import { useDelegateRCMutation } from './hooks/use-delegate-mutation';
import { useAccountLookup, type AccountLookupStatus } from './hooks/use-account-lookup';
import { useExistingRcDelegation } from './hooks/use-existing-rc-delegation';
import { useMinRcDelegation } from './hooks/use-min-rc-delegation';
import { useEffect, useState } from 'react';
import { handleError } from '@ui/lib/handle-error';
import { getLogger } from '@ui/lib/logging';
import { toast } from '@ui/components/hooks/use-toast';
import { findInsufficientDelegatableRc, findRcDelegationMinimum } from '@transaction/lib/not-enough-rc';
import { closesDialogOnFailure } from '@/wallet/lib/closes-dialog-on-failure';
import { withDecimalPoint } from '@/wallet/lib/decimal-input';
import { CircleSpinner } from '@ui/components/circle-spinner';
import { Slider } from '@ui/components/slider';
import { Autocompleter } from '@/wallet/components/autocompleter';
import badActorList from '@ui/config/lists/bad-actor-list';
import { useTranslation } from '@/wallet/i18n/client';
import { useLocale } from '@ui/components/locale-context';
import { formatPercent } from '@ui/lib/locale-format';
import {
  RC_INPUT_DECIMALS,
  billionsToRawRc,
  formatRcInput,
  parseRcBillions,
  rawRcToBillions,
  rcForPercent,
  rcPercentOf
} from './lib/rc-amount';
import { formatRcMinimum, formatRcSummary, toRcInputText } from './lib/rc-display';

const logger = getLogger('app');

// `misreadAmount` holds text whose separators are no decimal separator of the locale (en "1,000"),
// shown as typed and refused rather than dropping the comma into "1000".
const defaultForm: { toAccount: string; amount: string; misreadAmount: string | null } = {
  toAccount: '',
  amount: '0',
  misreadAmount: null
};
const PERCENT_PRESETS = [25, 50, 75, 100];
/** Arrow keys move the slider by 1 %, PageUp/PageDown by 10 % (Radix multiplies the step by 10). */
const SLIDER_STEP_PERCENT = 1;
/** From this share of the available RC up, the form warns that little is left for the account. */
const ALMOST_ALL_RC_PERCENT = 90;
const AMOUNT_INPUT_PATTERN = new RegExp(`^\\d*(\\.\\d{0,${RC_INPUT_DECIMALS}})?$`);
const ACCOUNT_STATUS_ID = 'delegate-rc-account-status';
const MINIMUM_NOTE_ID = 'delegate-rc-minimum';
const AMOUNT_ERROR_ID = 'delegate-rc-amount-error';
const BAD_ACTOR_ID = 'delegate-rc-bad-actor';

const ACCOUNT_STATUS_KEYS: Partial<Record<AccountLookupStatus, string>> = {
  checking: 'transfers_page.delegate_rc.checking_account',
  not_found: 'transfers_page.error.not_found',
  unreachable: 'transfers_page.error.account_check_unreachable',
  error: 'transfers_page.delegate_rc.account_check_failed'
};

const DelegateRCDialog = ({
  fromAccount,
  delegatableRC,
  creationAdjustmentRC,
  suggestedUsers
}: {
  fromAccount: string;
  /** Raw RC the account can add to its delegations now, as hived's delegate_rc check computes it */
  delegatableRC: string;
  /** Raw RC of the account creation adjustment, which counts in the RC max but cannot be delegated */
  creationAdjustmentRC: string;
  suggestedUsers: { username: string; about: string }[];
}) => {
  const { t } = useTranslation('common_wallet');
  const { locale } = useLocale();
  const delegateMutation = useDelegateRCMutation();
  const [form, setForm] = useState(defaultForm);
  const [open, setOpen] = useState(false);
  const toAccount = form.toAccount.trim();
  const accountStatus = useAccountLookup(toAccount);
  const isBadActor = badActorList.includes(toAccount);
  const existingBillions = rawRcToBillions(
    useExistingRcDelegation(fromAccount, toAccount, accountStatus === 'found')
  );
  // The new total replaces the existing delegation, so only its increase has to be delegatable.
  const maxBillions = rawRcToBillions(delegatableRC).plus(existingBillions);
  const creationAdjustmentBillions = rawRcToBillions(creationAdjustmentRC);
  const amountBillions = parseRcBillions(form.amount);
  const percent = rcPercentOf(amountBillions, maxBillions);
  const minRawRc = useMinRcDelegation(open);
  const minBillions = minRawRc === undefined ? undefined : rawRcToBillions(minRawRc);
  const isBelowMinimum = minBillions !== undefined && amountBillions.gt(0) && amountBillions.lt(minBillions);
  const isMinimumUnreachable = minBillions !== undefined && maxBillions.lt(minBillions);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setForm(defaultForm);
  };

  const setToAccount = (toAccount: string) => setForm((prev) => ({ ...prev, toAccount }));
  const setAmount = (billions: string) => setForm((prev) => ({ ...prev, amount: billions, misreadAmount: null }));
  const setPercent = (next: number) => setAmount(formatRcInput(rcForPercent(maxBillions, next)));

  const onAmountInput = (input: string) => {
    const typed = withDecimalPoint(input, locale);
    if (typed === null) {
      setForm((prev) => ({ ...prev, amount: '', misreadAmount: input }));
      return;
    }
    if (!AMOUNT_INPUT_PATTERN.test(typed)) return;
    setAmount(parseRcBillions(typed).gt(maxBillions) ? formatRcInput(maxBillions) : typed);
  };

  const onDelegate = async () => {
    const rawToSend = billionsToRawRc(amountBillions);
    try {
      await delegateMutation.mutateAsync({ toAccount, amount: rawToSend });
    } catch (error) {
      // The chain's own delegatable RC check, e.g. when RC was spent since the dialog read it
      const shortfall = findInsufficientDelegatableRc(error);
      if (shortfall) {
        logger.error(error, 'Delegating %s RC to %s exceeded the delegatable RC', rawToSend, toAccount);
        toast({
          description: t('transfers_page.delegate_rc.insufficient_rc', {
            current: formatRcSummary(rawRcToBillions(String(shortfall.current)), locale),
            needed: formatRcSummary(rawRcToBillions(String(shortfall.needed)), locale)
          }),
          variant: 'destructive'
        });
        return;
      }
      // The chain's minimum, e.g. when the account creation fee was raised since the dialog read it
      const minimum = findRcDelegationMinimum(error);
      if (minimum !== null) {
        logger.error(error, 'Delegating %s RC to %s fell below the minimum delegation', rawToSend, toAccount);
        toast({
          description: t('transfers_page.delegate_rc.below_minimum_error', {
            min: formatRcMinimum(rawRcToBillions(minimum.toString()), locale)
          }),
          variant: 'destructive'
        });
        return;
      }
      handleError(error, { method: 'delegate', params: { toAccount, amount: rawToSend } });
      // Delegating again would only bring the Google Drive dialog back, or send a delegation the node
      // took but no block was seen to include a second time
      if (closesDialogOnFailure(error)) {
        handleOpenChange(false);
      }
    }
  };

  useEffect(() => {
    if (delegateMutation.isSuccess) {
      setOpen(false);
      setForm(defaultForm);
    }
  }, [delegateMutation.isSuccess]);

  const isAmountValid = amountBillions.gt(0) && amountBillions.lte(maxBillions) && !isBelowMinimum;
  const isFormValid = isAmountValid && accountStatus === 'found' && !isBadActor && !delegateMutation.isPending;
  const accountStatusKey = ACCOUNT_STATUS_KEYS[accountStatus];
  const accountDescribedBy =
    [accountStatusKey ? ACCOUNT_STATUS_ID : null, isBadActor ? BAD_ACTOR_ID : null].filter(Boolean).join(' ') ||
    undefined;
  const isAmountMisread = form.misreadAmount !== null;
  const amountDescribedBy =
    [isAmountMisread ? AMOUNT_ERROR_ID : null, minBillions === undefined ? null : MINIMUM_NOTE_ID]
      .filter(Boolean)
      .join(' ') || undefined;
  const summary = {
    amount: formatRcSummary(amountBillions, locale),
    max: formatRcSummary(maxBillions, locale)
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outlineRed">{t('transfers_page.delegate_rc.title')}</Button>
      </DialogTrigger>
      <DialogContent closeLabel={t('global.close')}>
        <DialogHeader>
          <DialogTitle>{t('transfers_page.delegate_rc.title')}</DialogTitle>
        </DialogHeader>

        <div className="space-y-6">
          <div className="space-y-4">
            {/* The combobox is named by the autocompleter's own label; this is its visible twin. */}
            <p aria-hidden className="text-sm font-medium leading-none">
              {t('transfers_page.delegate_rc.to_account')}
            </p>
            <Autocompleter
              items={suggestedUsers}
              value={form.toAccount}
              label={t('transfers_page.delegate_rc.to_account')}
              inputProps={{
                disabled: delegateMutation.isPending,
                'aria-invalid':
                  isBadActor || accountStatus === 'not_found' || accountStatus === 'unreachable' || accountStatus === 'error',
                'aria-describedby': accountDescribedBy
              }}
              onChange={setToAccount}
            />
            {accountStatusKey ? (
              <p
                id={ACCOUNT_STATUS_ID}
                aria-live="polite"
                className={accountStatus === 'checking' ? 'text-xs text-primary/70' : 'text-xs text-destructive'}
              >
                {t(accountStatusKey)}
              </p>
            ) : null}
            {isBadActor ? (
              <p id={BAD_ACTOR_ID} role="alert" className="text-xs text-destructive">
                {t('transfers_page.bad_actors_info')}
              </p>
            ) : null}
          </div>
          <div className="space-y-4">
            <Label htmlFor="amount" className="text-sm font-medium">
              {t('transfers_page.delegate_rc.amount_label')}
            </Label>
            <div className="space-y-3">
              <Input
                type="text"
                inputMode="decimal"
                disabled={delegateMutation.isPending}
                id="amount"
                aria-invalid={isBelowMinimum || isAmountMisread}
                aria-describedby={amountDescribedBy}
                value={form.misreadAmount ?? toRcInputText(form.amount, locale)}
                onChange={(e) => onAmountInput(e.target.value)}
              />
              {isAmountMisread ? (
                <p id={AMOUNT_ERROR_ID} role="alert" className="text-xs text-destructive">
                  {t('transfers_page.error.amount_invalid')}
                </p>
              ) : null}
              <div className="space-y-2">
                <Slider
                  thumbAriaLabel={t('transfers_page.delegate_rc.slider_label')}
                  thumbAriaValueText={t('transfers_page.delegate_rc.value_text', {
                    ...summary,
                    percent: Math.round(percent)
                  })}
                  min={0}
                  max={100}
                  step={SLIDER_STEP_PERCENT}
                  disabled={delegateMutation.isPending || maxBillions.lte(0)}
                  value={[percent]}
                  onValueChange={([next]) => setPercent(next ?? 0)}
                  className="w-full"
                />
                <div className="flex justify-center text-xs">
                  <span className="font-medium">{t('transfers_page.delegate_rc.readout', summary)}</span>
                </div>
                {minBillions !== undefined ? (
                  <p
                    id={MINIMUM_NOTE_ID}
                    aria-live="polite"
                    className={
                      isBelowMinimum || isMinimumUnreachable ? 'text-xs text-destructive' : 'text-xs text-primary/70'
                    }
                  >
                    {isMinimumUnreachable
                      ? t('transfers_page.delegate_rc.minimum_unreachable', {
                          min: formatRcMinimum(minBillions, locale),
                          max: summary.max
                        })
                      : t('transfers_page.delegate_rc.minimum_note', { min: formatRcMinimum(minBillions, locale) })}
                  </p>
                ) : null}
                {existingBillions.gt(0) ? (
                  <p className="text-xs text-primary/70">
                    {t('transfers_page.delegate_rc.existing_delegation_note', {
                      existing: formatRcSummary(existingBillions, locale),
                      account: toAccount,
                      max: summary.max
                    })}
                  </p>
                ) : null}
                {creationAdjustmentBillions.gt(0) ? (
                  <p className="text-xs text-primary/70">
                    {t('transfers_page.delegate_rc.creation_adjustment_note', {
                      reserved: formatRcSummary(creationAdjustmentBillions, locale)
                    })}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {PERCENT_PRESETS.map((preset) => (
              <Button
                key={preset}
                variant="outline"
                size="sm"
                onClick={() => setPercent(preset)}
                disabled={delegateMutation.isPending}
                className="transition-all duration-200"
              >
                {formatPercent(preset, locale)}
              </Button>
            ))}
          </div>
          {isAmountValid && percent >= ALMOST_ALL_RC_PERCENT ? (
            <p role="alert" className="text-sm text-destructive">
              {t('transfers_page.delegate_rc.almost_all_warning', { percent: Math.round(percent) })}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => handleOpenChange(false)}
            disabled={delegateMutation.isPending}
          >
            {t('transfers_page.cancel')}
          </Button>
          <Button variant="redHover" onClick={onDelegate} disabled={!isFormValid}>
            {delegateMutation.isPending ? (
              <span className="flex h-5 w-12 items-center justify-center">
                <CircleSpinner loading={delegateMutation.isPending} size={18} color="#dc2626" />
              </span>
            ) : (
              t('transfers_page.delegate_rc.submit')
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default DelegateRCDialog;
