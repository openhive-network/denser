'use client';

import { Input, ScrollArea, Separator } from '@ui/components';
import { Button } from '@ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@ui/components/dialog';
import { ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { Link } from '@hive/ui';
import { Icons } from '@ui/components/icons';
import { useStorageWithTTL } from '@ui/hooks/useStorageWithTTL';
import { StorageTTL } from '@ui/lib/storage-with-ttl';
import { toast } from '@ui/components/hooks/use-toast';
import { DEFAULT_PREFERENCES, Preferences } from '@/blog/lib/utils';
import badActorList from '@ui/config/lists/bad-actor-list';
import clsx from 'clsx';
import { Trans, useTranslation } from '@/blog/i18n/client';
import { PAYOUT_SPLIT_TEXT, PAYOUT_VALUE_COMPONENTS, PayoutSplit } from '@/blog/components/payout-split';
import { Beneficiary } from './beneficiary-item';
import { useBeneficiaryShares } from './hooks/use-beneficiary-shares';
import { textInputDir } from './lib/text-input-direction';
import { maxAcceptedPayout } from './lib/utils';
import { PostOptionRadioGroup } from './post-option-radio-group';

type AccountFormValues = {
  title: string;
  postArea: string;
  postSummary: string;
  tags: string;
  author: string;
  category: string;
  beneficiaries: {
    account: string;
    weight: string;
  }[];
  maxAcceptedPayout: number;
  payoutType: string;
};
type Template = AccountFormValues & {
  templateTitle: string;
};
type MaxPayoutOption = 'no_max' | '0' | 'custom';

const MAX_PAYOUT_OPTIONS: readonly string[] = ['no_max', '0', 'custom'];

// Keeps "100%" whole and left to right inside the translated power-up option.
const POWER_UP_COMPONENTS = { ltr: <bdi dir="ltr" /> };

function isMaxPayoutOption(value: string): value is MaxPayoutOption {
  return MAX_PAYOUT_OPTIONS.includes(value);
}

export function AdvancedSettingsPostForm({
  children,
  username,
  data,
  updateForm
}: {
  children: ReactNode;
  username: string;
  data: AccountFormValues;
  updateForm: (data: AccountFormValues) => void;
}) {
  const { t } = useTranslation('common_blog');
  const { describeShares } = useBeneficiaryShares();
  const idPrefix = useId();
  const maxPayoutHeadingId = `${idPrefix}-max-payout`;
  const authorRewardsHeadingId = `${idPrefix}-author-rewards`;
  const ownShareHintId = `${idPrefix}-own-share-hint`;
  // Username is guaranteed here since this is only accessible when logged in
  const [preferences] = useStorageWithTTL<Preferences>(
    `user-preferences-${username}`,
    DEFAULT_PREFERENCES,
    StorageTTL.PERMANENT
  );

  const maxPayoutOptions = [
    { value: 'no_max', label: t('submit_page.advanced_settings_dialog.no_limit') },
    { value: '0', label: t('submit_page.advanced_settings_dialog.decline_payout') },
    { value: 'custom', label: t('submit_page.advanced_settings_dialog.custom_value') }
  ];
  const authorRewardsOptions = [
    { value: '50%', label: <PayoutSplit /> },
    {
      value: '100%',
      label: <Trans i18nKey="submit_page.advanced_settings_dialog.power_up" components={POWER_UP_COMPONENTS} />
    }
  ];

  const [rewards, setRewards] = useState(
    preferences.blog_rewards !== '100%' ? '50%' : preferences.blog_rewards
  );
  const [templateTitle, setTemplateTitle] = useState('');
  const [maxPayout, setMaxPayout] = useState<MaxPayoutOption>(
    preferences.blog_rewards === '100%' || preferences.blog_rewards === '50%' ? 'no_max' : '0'
  );
  const [selectTemplate, setSelectTemplate] = useState('/');
  const [beneficiaries, setBeneficiaries] = useState<{ weight: string; account: string }[]>(
    data.beneficiaries
  );
  const splitRewards = useMemo(() => {
    const combinedPercentage = beneficiaries.reduce<number>((acc, beneficiary) => {
      return acc + Number(beneficiary.weight);
    }, 0);
    return 100 - combinedPercentage;
  }, [beneficiaries]);
  const [customValue, setCustomValue] = useState(
    data.maxAcceptedPayout !== 1000000 ? data.maxAcceptedPayout : '100'
  );
  const [open, setOpen] = useState(false);
  // Templates are permanent user data
  const [storedTemplates, storeTemplates] = useStorageWithTTL<Template[]>(
    `hivePostTemplates-${username}`,
    [],
    StorageTTL.PERMANENT
  );
  const hasDuplicateUsernames = beneficiaries.reduce((acc, beneficiary, index, array) => {
    const isDuplicate = array.slice(index + 1).some((b) => b.account === beneficiary.account);
    return acc || isDuplicate;
  }, false);
  const beneficiariesNames =
    beneficiaries.length !== 0 ? beneficiaries.some((beneficiary) => beneficiary.account.length < 3) : false;
  const selfBeneficiary =
    beneficiaries.length !== 0
      ? beneficiaries.some((beneficiary) => beneficiary.account === username)
      : false;
  const badActor = beneficiaries.some((beneficiary) => badActorList.includes(beneficiary.account));
  const smallWeight = beneficiaries.find((e) => Number(e.weight) <= 0);
  const isTemplateStored = storedTemplates.some((template) => template.templateTitle === templateTitle);
  const currentTemplate = storedTemplates.find((e) => e.templateTitle === selectTemplate);

  const getBeneficiaryError = (): string | null => {
    if (splitRewards < 0) return t('submit_page.advanced_settings_dialog.your_percent');
    if (hasDuplicateUsernames) return t('submit_page.advanced_settings_dialog.beneficiaries_cannot');
    if (beneficiariesNames) return t('submit_page.advanced_settings_dialog.account_name');
    if (selfBeneficiary) return t('submit_page.advanced_settings_dialog.beneficiary_cannot_be_self');
    if (smallWeight) return t('submit_page.advanced_settings_dialog.beneficiary_percent_invalid');
    if (badActor) return t('submit_page.advanced_settings_dialog.bad_actor');
    return null;
  };

  useEffect(() => {
    setMaxPayout(preferences.blog_rewards === '100%' || preferences.blog_rewards === '50%' ? 'no_max' : '0');
    setRewards(preferences.blog_rewards !== '100%' ? '50%' : preferences.blog_rewards);
  }, [preferences.blog_rewards]);

  useEffect(() => {
    setRewards(rewards);
    setMaxPayout(maxPayout);
    setBeneficiaries(beneficiaries);
    setCustomValue(customValue);
  }, [open]);

  useEffect(() => {
    if (maxPayout === '0') {
      setRewards('50%');
    }
  }, [maxPayout]);

  const handleMaxPayoutChange = (value: string) => {
    if (isMaxPayoutOption(value)) setMaxPayout(value);
  };

  const handleAddAccount = () => {
    setBeneficiaries((prev) => [...prev, { weight: '0', account: '' }]);
  };

  const handleDeleteItem = (index: number) => {
    setBeneficiaries((prev) => {
      const newItems = [...prev];
      newItems.splice(index, 1);
      return newItems;
    });
  };

  const handleEditBeneficiary = (index: number, weight: string, account: string) => {
    setBeneficiaries((prev) =>
      prev.map((beneficiary, beneficiaryIndex) =>
        index !== beneficiaryIndex ? beneficiary : { weight, account }
      )
    );
  };

  function deleteTemplate(templateName: string) {
    storeTemplates(storedTemplates.filter((e) => e.templateTitle !== templateName));
    setSelectTemplate('/');
  }

  function handleTemplates(e: string) {
    const template = storedTemplates.find((template) => template.templateTitle === e);
    if (template) {
      setBeneficiaries(template.beneficiaries);
      setRewards(template.payoutType);
      if (template.maxAcceptedPayout === 1000000) {
        setMaxPayout('no_max');
      }
      if (template.maxAcceptedPayout === 0) {
        setMaxPayout('0');
      }
      if (Number(template.maxAcceptedPayout) > 0 && Number(template.maxAcceptedPayout) < 1000000) {
        setMaxPayout('custom');
        setCustomValue(Number(template.maxAcceptedPayout));
      }
    }
    setSelectTemplate(e);
  }
  function handleTemplateTitle(e: string) {
    setSelectTemplate('/');
    setTemplateTitle(e);
  }

  function loadTemplate() {
    updateForm({
      title: currentTemplate?.title || '',
      postArea: currentTemplate?.postArea || '',
      postSummary: currentTemplate?.postSummary || '',
      tags: currentTemplate?.tags || '',
      author: currentTemplate?.author || '',
      category: currentTemplate?.category || '',
      beneficiaries: beneficiaries,
      maxAcceptedPayout: maxAcceptedPayout(customValue, maxPayout),
      payoutType: rewards
    });
    setSelectTemplate('/');
    setOpen(false);
    const templateBeneficiaries = describeShares(beneficiaries);
    toast({
      title: t('submit_page.advanced_settings_dialog.template_loaded'),
      description: templateBeneficiaries
        ? t('submit_page.advanced_settings_dialog.template_sets_beneficiaries', {
            beneficiaries: templateBeneficiaries
          })
        : undefined,
      variant: 'success'
    });
  }
  function onSave() {
    if (selectTemplate !== '/') {
      storeTemplates(
        storedTemplates.map((stored) =>
          stored.templateTitle !== selectTemplate
            ? stored
            : {
                title: data.title,
                postArea: data.postArea,
                postSummary: data.postSummary,
                tags: data.tags,
                author: data.author,
                category: data.category,
                templateTitle: selectTemplate,
                beneficiaries: beneficiaries,
                maxAcceptedPayout: maxAcceptedPayout(customValue, maxPayout),
                payoutType: rewards
              }
        )
      );
    }

    if (templateTitle !== '') {
      setTemplateTitle('');
      storeTemplates([
        ...storedTemplates,
        {
          title: data.title,
          postArea: data.postArea,
          postSummary: data.postSummary,
          tags: data.tags,
          author: data.author,
          category: data.category,
          templateTitle: templateTitle,
          beneficiaries: beneficiaries,
          maxAcceptedPayout: maxAcceptedPayout(customValue, maxPayout),
          payoutType: rewards
        }
      ]);
    }
    updateForm({
      ...data,
      beneficiaries: beneficiaries,
      maxAcceptedPayout: maxAcceptedPayout(customValue, maxPayout),
      payoutType: rewards
    });
    setSelectTemplate('/');
    setOpen(false);
    toast({
      title: t('submit_page.advanced_settings_dialog.changes_saved'),
      variant: 'success'
    });
  }

  function authorRewardsText(author_rewards: string): string {
    const def = PAYOUT_SPLIT_TEXT;
    let text;
    switch (author_rewards) {
      case '0%':
        text = t('settings_page.decline_payout');
        break;
      case '50%':
        text = def;
        break;
      case '100%':
        text = t('settings_page.power_up');
        break;
      default:
        text = def;
    }
    return text;
  }

  return (
    <Dialog open={open} onOpenChange={() => setOpen((prev) => !prev)}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        aria-modal="true"
        className="max-h-[90vh] overflow-y-auto sm:max-w-[425px]"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="text-2xl" data-testid="advanced-settings-title">
            {t('submit_page.advanced_settings_dialog.advanced_settings')}
          </DialogTitle>
          <Separator />
        </DialogHeader>
        <div className="flex flex-col gap-4 text-xs">
          <div className="flex flex-col gap-3">
            <span id={maxPayoutHeadingId} className="text-lg font-bold">
              {t('submit_page.advanced_settings_dialog.maximum_accepted_payout')}
            </span>
            <span>{t('submit_page.advanced_settings_dialog.value_of_the_maximum')}</span>
            <div className="flex flex-col gap-1">
              <PostOptionRadioGroup
                labelledBy={maxPayoutHeadingId}
                options={maxPayoutOptions}
                value={maxPayout}
                onValueChange={handleMaxPayoutChange}
                testIdPrefix="maximum-accepted-payout"
              />
              {maxPayout === 'custom' ? (
                <>
                  <Input
                    type="number"
                    value={customValue}
                    aria-labelledby={maxPayoutHeadingId}
                    onChange={(e) => setCustomValue(e.target.value)}
                    data-testid="maximum-accepted-payout-custom-value-input"
                  />
                  <div className="p-2 text-red-600">
                    {Number(customValue) < 0
                      ? t('submit_page.advanced_settings_dialog.cannot_be_less_than')
                      : Number(customValue) >= 1000000
                        ? t('submit_page.advanced_settings_dialog.cannot_be_more_than')
                        : null}
                  </div>
                </>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <span id={authorRewardsHeadingId} className="text-lg font-bold">
              {t('submit_page.advanced_settings_dialog.author_rewards')}
            </span>
            <span>{t('submit_page.advanced_settings_dialog.what_type_of_tokens')}</span>
            <PostOptionRadioGroup
              labelledBy={authorRewardsHeadingId}
              options={authorRewardsOptions}
              value={rewards}
              onValueChange={setRewards}
              disabled={maxPayout === '0'}
              testIdPrefix="autor-rewards"
            />
            <span>
              <Trans
                i18nKey="submit_page.advanced_settings_dialog.default"
                values={{ rewards: authorRewardsText(preferences.blog_rewards) }}
                components={PAYOUT_VALUE_COMPONENTS}
              />
            </span>
            <Link href={`/@${username}/settings`} className="text-destructive">
              {t('submit_page.advanced_settings_dialog.update')}
            </Link>
          </div>
          <div>
            <ul className="flex flex-col gap-2">
              <li className="flex items-center gap-5">
                <Input
                  value={splitRewards + '%'}
                  disabled
                  className="w-16"
                  aria-label={t('submit_page.advanced_settings_dialog.own_share_label')}
                  aria-describedby={ownShareHintId}
                />
                <div className="relative col-span-3">
                  <Input
                    disabled
                    dir="ltr"
                    value={username}
                    className="block w-full px-3 py-2.5 pl-11"
                    aria-label={t('submit_page.advanced_settings_dialog.own_account_label')}
                    aria-describedby={ownShareHintId}
                  />
                  <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                    <Icons.atSign className="h-5 w-5" />
                  </div>
                </div>
              </li>
              <li id={ownShareHintId} className="text-muted-foreground">
                {t('submit_page.advanced_settings_dialog.own_share_hint')}
              </li>
              {beneficiaries.map((item, index) => (
                <div className="flex" key={index}>
                  <Beneficiary
                    onChangeBeneficiary={(weight, account) => handleEditBeneficiary(index, weight, account)}
                    beneficiary={item}
                    position={index + 1}
                  />
                  <Button
                    variant="link"
                    size="xs"
                    className="text-destructive"
                    onClick={() => handleDeleteItem(index)}
                  >
                    {t('submit_page.advanced_settings_dialog.delete')}
                  </Button>
                </div>
              ))}
            </ul>
            <div className="p-2 text-destructive">{getBeneficiaryError()}</div>
            {beneficiaries.length < 8 ? (
              <Button
                variant="link"
                className="h-fit w-fit px-0 py-1 text-xs text-destructive"
                onClick={handleAddAccount}
                data-testid="add-beneficiar-account"
              >
                {t('submit_page.advanced_settings_dialog.add_account')}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-col gap-3" data-testid="post-templates-box">
            <span className="text-lg font-bold">
              {t('submit_page.advanced_settings_dialog.post_templates')}
            </span>
            <span>{t('submit_page.advanced_settings_dialog.manage_your_post_templates')}</span>
            <div className="flex flex-col gap-1">
              <ScrollArea
                className=" h-fit max-h-48 rounded-md border p-4"
                data-testid="list-of-post-templates"
              >
                {storedTemplates && storedTemplates.length > 0
                  ? storedTemplates.map((e) => (
                      <div
                        key={e.templateTitle}
                        onClick={() => handleTemplates(e.templateTitle)}
                        data-testid="template-list-item"
                        data-template-name={e.templateTitle}
                        className={clsx(
                          'cursor-pointer border-b border-border p-1 text-base hover:bg-border',
                          {
                            'border-destructive': selectTemplate === e.templateTitle
                          }
                        )}
                      >
                        {e.templateTitle}
                      </div>
                    ))
                  : (
                      <span data-testid="no-templates-message">
                        {t('submit_page.advanced_settings_dialog.no_templates_found')}
                      </span>
                    )}
              </ScrollArea>
              <Input
                placeholder={t('submit_page.advanced_settings_dialog.name_of_a_new_template')}
                value={templateTitle}
                dir={textInputDir(templateTitle)}
                onChange={(e) => handleTemplateTitle(e.target.value)}
                data-testid="name-of-a-new-template-input"
              />
              {isTemplateStored ? (
                <div className="p-2 text-destructive" data-testid="template-name-taken-error">
                  {t('submit_page.advanced_settings_dialog.template_name_is_taken')}
                </div>
              ) : null}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button
            type="submit"
            variant="redHover"
            onClick={() => onSave()}
            disabled={
              Number(customValue) < 0 ||
              Number(customValue) >= 1000000 ||
              splitRewards < 0 ||
              hasDuplicateUsernames ||
              isTemplateStored ||
              beneficiariesNames ||
              selfBeneficiary ||
              Boolean(smallWeight) ||
              badActor
            }
            data-testid="advanced-settings-save-button"
          >
            {t('submit_page.advanced_settings_dialog.save')}
          </Button>
          {currentTemplate ? (
            <Button
              variant="redHover"
              onClick={() => loadTemplate()}
              data-testid="advanced-settings-load-template-button"
            >
              {t('submit_page.advanced_settings_dialog.load')}
            </Button>
          ) : null}
          {selectTemplate !== '/' ? (
            <Button
              variant="redHover"
              onClick={() => deleteTemplate(selectTemplate)}
              data-testid="advanced-settings-delete-template-button"
            >
              {t('submit_page.advanced_settings_dialog.delete_template')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
