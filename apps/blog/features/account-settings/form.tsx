'use client';

import { useTranslation } from '@/blog/i18n/client';
import { useQuery } from '@tanstack/react-query';
import { getAccountFull } from '@transaction/lib/hive-api';
import { Input } from '@ui/components/input';
import { Label } from '@ui/components/label';
import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  Settings,
  socialHandlesToSave,
  socialSettingsFromMetadata,
  socialValidation,
  validation
} from './lib/utils';
import SocialLinksFields from './social-links-fields';
import ImageUrlField from './image-url-field';
import HomePageSelect from './home-page-select';
import { type ImageField, useImageFieldUpload } from './hooks/use-image-field-upload';
import { SOCIAL_KEYS, type SocialKey } from '@/blog/features/layouts/user-profile/lib/social-links';
import { Button } from '@ui/components/button';
import { toast } from '@ui/components/hooks/use-toast';
import { useUpdateProfileMutation } from './hooks/use-update-profile-mutation';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@ui/components/select';
import { useStorageWithTTL } from '@ui/hooks/useStorageWithTTL';
import { StorageTTL } from '@ui/lib/storage-with-ttl';
import { DEFAULT_PREFERENCES, Preferences } from '@/blog/lib/utils';
import { CircleSpinner } from '@ui/components/circle-spinner';
import { PayoutSplit } from '@/blog/components/payout-split';
import { useImageUploadAvailability } from '@/blog/components/hooks/use-image-upload-availability';

const SettingsForm = ({ username }: { username: string }) => {
  const { t } = useTranslation('common_blog');
  const { data } = useQuery({
    queryKey: ['profileData', username],
    queryFn: () => getAccountFull(username)
  });
  // User preferences are permanent (no TTL) - username is guaranteed here since this is a settings page
  const [preferences, setPreferences] = useStorageWithTTL<Preferences>(
    `user-preferences-${username}`,
    DEFAULT_PREFERENCES,
    StorageTTL.PERMANENT
  );
  const profileData = data?.profile;

  const { preventFilePicker } = useImageUploadAvailability();
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const setImageField = useCallback(
    (field: ImageField, url: string) => setSettings((prev) => ({ ...prev, [field]: url })),
    []
  );
  const { upload, failedField, uploadImage } = useImageFieldUpload(username, setImageField);
  const validationCheck = validation(settings, t);
  const socialErrors = socialValidation(settings.social, t);
  const profileSettings: Settings = {
    profile_image: profileData?.profile_image ? profileData.profile_image : '',
    cover_image: profileData?.cover_image ? profileData.cover_image : '',
    name: profileData?.name ? profileData.name : '',
    about: profileData?.about ? profileData.about : '',
    location: profileData?.location ? profileData.location : '',
    website: profileData?.website ? profileData.website : '',
    blacklist_description: profileData?.blacklist_description ? profileData.blacklist_description : '',
    muted_list_description: profileData?.muted_list_description ? profileData.muted_list_description : '',
    social: socialSettingsFromMetadata(data?.posting_json_metadata)
  };

  const updateProfileMutation = useUpdateProfileMutation();

  const sameData =
    profileSettings.profile_image === settings.profile_image &&
    profileSettings.cover_image === settings.cover_image &&
    profileSettings.name === settings.name &&
    profileSettings.location === settings.location &&
    profileSettings.website === settings.website &&
    profileSettings.about === settings.about &&
    profileSettings.blacklist_description === settings.blacklist_description &&
    profileSettings.muted_list_description === settings.muted_list_description &&
    SOCIAL_KEYS.every((key) => profileSettings.social[key] === settings.social[key]);

  const disabledBtn =
    Object.values(validationCheck).some((value) => typeof value === 'string') ||
    Object.keys(socialErrors).length > 0;

  const onSocialChange = (key: SocialKey, value: string) =>
    setSettings((prev) => ({ ...prev, social: { ...prev.social, [key]: value } }));

  async function onSubmit() {
    const updateProfileParams = {
      profile_image: settings.profile_image !== '' ? settings.profile_image : undefined,
      cover_image: settings.cover_image !== '' ? settings.cover_image : undefined,
      name: settings.name !== '' ? settings.name : undefined,
      about: settings.about !== '' ? settings.about : undefined,
      location: settings.location !== '' ? settings.location : undefined,
      website: settings.website !== '' ? settings.website : undefined,
      blacklist_description:
        settings.blacklist_description !== '' ? settings.blacklist_description : undefined,
      muted_list_description:
        settings.muted_list_description !== '' ? settings.muted_list_description : undefined,
      social: socialHandlesToSave(settings.social)
    };

    try {
      await updateProfileMutation.mutateAsync(updateProfileParams);

      toast({
        title: t('settings_page.changes_saved'),
        variant: 'success'
      });
    } catch {
      // The profile mutation has reported the failure; the form keeps its input
    }
  }

  useEffect(() => {
    setSettings(profileSettings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div className="py-8">
        <h2 className="py-4 text-lg font-semibold leading-5">{t('settings_page.public_profile_settings')}</h2>
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
          <ImageUrlField
            id="profileImage"
            fileInputId="profilePicture"
            label={t('settings_page.profile_image_url')}
            value={settings.profile_image}
            validationError={validationCheck.profile_image}
            uploadPercent={upload?.field === 'profile_image' ? upload.percent : undefined}
            uploadFailed={failedField === 'profile_image'}
            uploadBlocked={upload !== null}
            onChange={(value) => setImageField('profile_image', value)}
            onFileSelected={(file) => uploadImage('profile_image', file)}
            onFilePickerClick={preventFilePicker}
          />

          <ImageUrlField
            id="coverImage"
            fileInputId="coverPicture"
            label={t('settings_page.cover_image_url')}
            value={settings.cover_image}
            validationError={validationCheck.cover_image}
            uploadPercent={upload?.field === 'cover_image' ? upload.percent : undefined}
            uploadFailed={failedField === 'cover_image'}
            uploadBlocked={upload !== null}
            onChange={(value) => setImageField('cover_image', value)}
            onFileSelected={(file) => uploadImage('cover_image', file)}
            onFilePickerClick={preventFilePicker}
          />

          <div>
            <Label htmlFor="name">{t('settings_page.profile_name')}</Label>
            <Input
              type="text"
              id="name"
              name="name"
              value={settings.name}
              onChange={(e) => setSettings((prev) => ({ ...prev, name: e.target.value }))}
            />
            <span className="pt-2 text-xs text-destructive">{validationCheck.name}</span>
          </div>

          <div>
            <Label htmlFor="about">{t('settings_page.profile_about')}</Label>
            <Input
              type="email"
              id="about"
              name="about"
              value={settings.about}
              onChange={(e) => setSettings((prev) => ({ ...prev, about: e.target.value }))}
            />
            <span className="pt-2 text-xs text-destructive">{validationCheck.about}</span>
          </div>

          <div>
            <Label htmlFor="location">{t('settings_page.profile_location')}</Label>
            <Input
              type="text"
              id="location"
              name="location"
              value={settings.location}
              onChange={(e) => setSettings((prev) => ({ ...prev, location: e.target.value }))}
            />
            <span className="pt-2 text-xs text-destructive">{validationCheck.location}</span>
          </div>

          <div>
            <Label htmlFor="website">{t('settings_page.profile_website')}</Label>
            <Input
              type="text"
              id="website"
              name="website"
              value={settings.website}
              onChange={(e) => setSettings((prev) => ({ ...prev, website: e.target.value }))}
            />
            <span className="pt-2 text-xs text-destructive">{validationCheck.website}</span>
          </div>

          <div>
            <Label htmlFor="blacklistDescription">{t('settings_page.blacklist_description')}</Label>
            <Input
              type="text"
              id="blacklistDescription"
              name="blacklistDescription"
              value={settings.blacklist_description}
              onChange={(e) => setSettings((prev) => ({ ...prev, blacklist_description: e.target.value }))}
            />
            <span className="pt-2 text-xs text-destructive">{validationCheck.blacklist_description}</span>
          </div>

          <div>
            <Label htmlFor="mutedListDescription">{t('settings_page.mute_list_description')}</Label>
            <Input
              type="text"
              id="mutedListDescription"
              name="mutedListDescription"
              value={settings.muted_list_description}
              onChange={(e) => setSettings((prev) => ({ ...prev, muted_list_description: e.target.value }))}
            />
            <span className="pt-2 text-xs text-destructive">{validationCheck.muted_list_description}</span>
          </div>
        </div>
        <SocialLinksFields social={settings.social} errors={socialErrors} onChange={onSocialChange} />
        <Button
          onClick={() => onSubmit()}
          className="my-4 w-44"
          data-testid="pps-update-button"
          disabled={
            sameData || disabledBtn || upload !== null || updateProfileMutation.isPending || data?._temporary
          }
        >
          {updateProfileMutation.isPending ? (
            <span className="flex items-center justify-center">
              <CircleSpinner loading={updateProfileMutation.isPending} size={18} color="#dc2626" />
            </span>
          ) : (
            t('settings_page.update')
          )}
        </Button>
      </div>
      <div className="py-8" data-testid="settings-preferences">
        <h2 className="py-4 text-lg font-semibold leading-5">{t('settings_page.preferences')}</h2>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
          <HomePageSelect
            value={preferences.home_page}
            onChange={(homePage) => setPreferences((prev) => ({ ...prev, home_page: homePage }))}
          />

          <div data-testid="not-safe-for-work-content">
            <Label htmlFor="not-safe-for-work-content">
              {t('settings_page.not_safe_for_work_nsfw_content')}
            </Label>
            <Select
              value={preferences.nsfw}
              onValueChange={(e: 'hide' | 'warn' | 'show') =>
                setPreferences((prev) => ({ ...prev, nsfw: e }))
              }
              name="not-safe-for-work-content"
            >
              <SelectTrigger>
                <SelectValue placeholder={t('settings_page.not_safe_for_work_nsfw_content')} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="hide">{t('settings_page.always_hide')}</SelectItem>
                  <SelectItem value="warn">{t('settings_page.always_warn')}</SelectItem>
                  <SelectItem value="show">{t('settings_page.always_show')}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div data-testid="blog-post-rewards">
            <Label htmlFor="blog-post-rewards">{t('settings_page.choose_default_blog_payout')}</Label>
            <Select
              value={preferences.blog_rewards}
              onValueChange={(e: '0%' | '50%' | '100%') =>
                setPreferences((prev) => ({ ...prev, blog_rewards: e }))
              }
              name="blog-post-rewards"
            >
              <SelectTrigger>
                <SelectValue placeholder={t('settings_page.choose_default_blog_payout')} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="0%">{t('settings_page.decline_payout')}</SelectItem>
                  <SelectItem value="50%">
                    <PayoutSplit />
                  </SelectItem>
                  <SelectItem value="100%">{t('settings_page.power_up')}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div data-testid="comment-post-rewards">
            <Label htmlFor="comment-post-rewards">{t('settings_page.choose_default_comment_payout')}</Label>
            <Select
              name="comment-post-rewards"
              value={preferences.comment_rewards}
              onValueChange={(e: '0%' | '50%' | '100%') =>
                setPreferences((prev) => ({ ...prev, comment_rewards: e }))
              }
            >
              <SelectTrigger>
                <SelectValue placeholder={t('settings_page.choose_default_comment_payout')} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="0%">{t('settings_page.decline_payout')}</SelectItem>
                  <SelectItem value="50%">
                    <PayoutSplit />
                  </SelectItem>
                  <SelectItem value="100%">{t('settings_page.power_up')}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div data-testid="referral-system">
            <Label htmlFor="referral-system">{t('settings_page.default_beneficiaries')}</Label>
            <Select
              name="referral-system"
              value={preferences.referral_system}
              onValueChange={(e: 'enabled' | 'disabled') =>
                setPreferences((prev) => ({ ...prev, referral_system: e }))
              }
            >
              <SelectTrigger>
                <SelectValue placeholder={t('settings_page.default_beneficiaries')} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="enabled">{t('settings_page.default_beneficiaries_enabled')}</SelectItem>
                  <SelectItem value="disabled">
                    {t('settings_page.default_beneficiaries_disabled')}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
    </>
  );
};

export default SettingsForm;
