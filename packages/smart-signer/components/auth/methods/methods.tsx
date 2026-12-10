/* Component that represents other (secondary) auth options */
import { FC, useEffect, useState } from 'react';
import { z } from 'zod';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';

import {
  Button,
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Separator
} from '@hive/ui';
import { Icons } from '@hive/ui/components/icons';
import { Steps } from '../form';
import Step from '../step';
import MethodInfo from '../method-info';
import { username } from '@smart-signer/lib/auth/utils';
import { KeyType, LoginType } from '@smart-signer/types/common';
import { handleError } from '@ui/lib/handle-error';
import { hasCompatibleGoogleDriveProvider } from '@smart-signer/lib/signer/signer-google-drive';
import { hasCompatibleMetaMask } from '@smart-signer/lib/signer/signer-metamask';
import { loadGoogleIdentityServices } from '@smart-signer/lib/google-identity-script';
import { logger } from '@ui/lib/logger';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { withTranslatedErrors } from '@smart-signer/lib/validators/translated-errors';
import { useInjectedExtensions } from './use-injected-extensions';
import { configuredHiveAuth, configuredPasskeySigners } from '@ui/config/public-vars';

export interface MethodsProps {
  onSetStep: (step: Steps) => void;
  i18nNamespace: string;
  preferredKeyTypes: KeyType[];
  username: string;
  onUsernameChange: (username: string) => void;
  signIn: (loginType: LoginType, username: string, keyType: KeyType) => Promise<boolean>;
}

const formSchema = z.object({
  username,
  keyType: z.nativeEnum(KeyType, {
    invalid_type_error: 'Invalid keyType',
    required_error: 'keyType is required'
  }),
  loginType: z.nativeEnum(LoginType, {
    invalid_type_error: 'Invalid loginType',
    required_error: 'loginType is required'
  })
});
type MethodsFormValues = z.infer<typeof formSchema>;

type MethodInfoKey = 'metamask' | 'google' | 'keychain' | 'peakvault' | 'wif' | 'hiveauth' | 'passkey';
// Methods whose translated name is grammatically feminine (ar: "خدمة ..."); a locale whose label
// agrees in gender gives it a `label_female` form, the others fall back to `label`.
const FEMININE_NAMED_METHODS: ReadonlySet<MethodInfoKey> = new Set(['passkey']);

const Methods: FC<MethodsProps> = ({
  onSetStep,
  i18nNamespace = 'smart-signer',
  preferredKeyTypes,
  username,
  onUsernameChange,
  signIn
}) => {
  const { t } = useSharedTranslation(i18nNamespace);
  const [loading, setLoading] = useState(false);
  const form = useForm<MethodsFormValues>({
    resolver: withTranslatedErrors(zodResolver(formSchema), (key) =>
      t(key, { ns: SMART_SIGNER_NAMESPACE })
    ),
    defaultValues: {
      username: username,
      keyType: preferredKeyTypes[0],
      loginType: LoginType.hbauth
    },
    mode: 'onChange'
  });

  const { keychain: isKeychainSupported, peakvault: isPeakvaultSupported } = useInjectedExtensions();
  // The passkey signer signs posting operations only.
  const passkeyOffered = preferredKeyTypes.includes(KeyType.posting) && configuredPasskeySigners.length > 0;
  const [isMetaMaskSupported, setIsMetaMaskSupported] = useState(false);
  const [isGoogleSupported, setIsGoogleSupported] = useState(false);

  useEffect(() => {
    const googleSupported = hasCompatibleGoogleDriveProvider();
    setIsGoogleSupported(googleSupported);
    // Loaded once Google is offered: its consent popup has to open within the click on its button
    if (googleSupported) {
      loadGoogleIdentityServices().catch((error) => {
        logger.error('Error loading Google Identity Services: %s', error instanceof Error ? error.message : String(error));
      });
    }
    hasCompatibleMetaMask().then((supported) => {
      setIsMetaMaskSupported(supported);
    }).catch((error) => {
      logger.error('Error checking MetaMask compatibility: %s', error instanceof Error ? error.message : String(error));
    });
  }, []);

  useEffect(() => {
    form.trigger('keyType');

    return () => {
      form.reset();
    };
  }, [form]);

  useEffect(() => {
    const formUsername = form.getValues('username');
    if (formUsername !== username) {
      onUsernameChange(formUsername);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.getValues('username'), onUsernameChange]);

  async function onSubmit(_loginType: LoginType) {
    form.setValue('loginType', _loginType);
    const { username, keyType, loginType } = form.getValues();
    try {
      setLoading(true);
      await signIn(loginType, username, keyType);
    } catch (error: unknown) {
      handleError(error, { method: 'signIn', params: { loginType, username, keyType } });
    } finally {
      setLoading(false);
    }
  }

  function renderMethodInfo(method: MethodInfoKey, name: string) {
    return (
      <MethodInfo
        label={t('login_form.method_info.label', {
          method: name,
          context: FEMININE_NAMED_METHODS.has(method) ? 'female' : undefined
        })}
        info={t(`login_form.method_info.${method}`)}
        testId={`method-info-${method}`}
      />
    );
  }

  return (
    <Step
      loading={loading}
      title={t('login_form.other_signin_options')}
      description={
        <div>
          <div data-testid="other-signin-options-description">{t('login_form.other_signing_options_description')}</div>
        </div>
      }
    >
      <Form {...form}>
        <form className="space-y-4" name="signin" onSubmit={form.handleSubmit(() => null)}>
          {/* Username */}
          <FormField
            control={form.control}
            name="username"
            render={({ field, formState: { errors } }) => (
              <FormItem>
                <FormControl>
                  {/* Place holder, enter username if there is no user, otherwise select user from menu or enter new user*/}
                  <div className="relative flex">
                    <Input
                      placeholder={t('login_form.signin_safe_storage.placeholder_username')}
                      type="text"
                      autoComplete="username"
                      {...field}
                      data-testid="other-signin-options-username-input"
                    />
                  </div>
                  {/* Show select menu if there is length of auth users */}
                </FormControl>
                {errors.username && (
                  <FormMessage className="font-normal" data-testid="other-signin-username-error-msg">
                    {errors.username?.message!}
                  </FormMessage>
                )}
              </FormItem>
            )}
          />

          {/* Key Type selection is shown if there is more than one preferred key type */}
          {preferredKeyTypes.length > 1 && (
            <FormField
              control={form.control}
              name="keyType"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <RadioGroup
                      className="mb-8 flex"
                      onValueChange={field.onChange}
                      defaultValue={field.value}
                      {...field}
                    >
                      {preferredKeyTypes.map((type) => {
                        return (
                          <div key={type} className="flex items-center space-x-2">
                            <RadioGroupItem value={type} id={type} />
                            <Label htmlFor={type} className="capitalize">
                              {type}
                            </Label>
                          </div>
                        );
                      })}
                    </RadioGroup>
                  </FormControl>
                  <FormMessage className="font-normal" />
                </FormItem>
              )}
            />
          )}

          <div className="flex flex-col items-start">
            <div className="flex w-full items-center">
              <Button
                disabled={!form.formState.isValid || !isMetaMaskSupported}
                className="flex flex-1 justify-start py-6"
                type="button"
                variant="ghost"
                onClick={form.handleSubmit(() => onSubmit(LoginType.metamask))}
                data-testid="metamask-extension-button"
              >
                <Icons.metamask className="me-4 h-8 w-8" />
                {t('login_form.signin_with_metamask')}
              </Button>
              {renderMethodInfo('metamask', 'MetaMask')}
            </div>

            <Separator className="my-1 w-full" />
            <div className="flex w-full items-center">
              <Button
                disabled={!form.formState.isValid || !isGoogleSupported}
                className="flex flex-1 justify-start py-6"
                type="button"
                variant="ghost"
                onClick={form.handleSubmit(() => onSubmit(LoginType.google))}
                data-testid="google-button"
              >
                <Icons.google className="me-4 h-8 w-8" />
                {t('login_form.signin_with_google')}
              </Button>
              {renderMethodInfo('google', t('login_form.signin_with_google'))}
            </div>

            <Separator className="my-1 w-full" />

            <div className="flex w-full items-center">
              <Button
                disabled={!form.formState.isValid || !isKeychainSupported}
                className="flex flex-1 justify-start py-6"
                type="button"
                variant="ghost"
                onClick={form.handleSubmit(() => onSubmit(LoginType.keychain))}
                data-testid="hive-keychain-extension-button"
              >
                <Icons.hivekeychain className="me-4 h-8 w-8" />
                {t('login_form.signin_with_keychain')}
              </Button>
              {renderMethodInfo('keychain', 'Hive Keychain')}
            </div>

            <Separator className="my-1 w-full" />

            <div className="flex w-full items-center">
              <Button
                disabled={!form.formState.isValid || !isPeakvaultSupported}
                className="flex flex-1 justify-start py-6"
                type="button"
                variant="ghost"
                onClick={form.handleSubmit(() => onSubmit(LoginType.peakvault))}
                data-testid="peakvault-extension-button"
              >
                <Icons.peakvault className="me-4 h-8 w-8" />
                {t('login_form.signin_with_peakvault')}
              </Button>
              {renderMethodInfo('peakvault', 'PeakVault')}
            </div>

            <Separator className="my-1 w-full" />

            <div className="flex w-full items-center">
              <Button
                disabled={!form.formState.isValid}
                className="flex flex-1 py-6"
                type="button"
                variant="ghost"
                onClick={form.handleSubmit(() => onSubmit(LoginType.wif))}
                data-testid="sign-in-with-wif-button"
              >
                <div className="flex flex-1 items-center">
                  <Icons.keyRound className="me-4 h-8 w-8" />
                  {t('login_form.signin_with_wif')}
                </div>
              </Button>
              {renderMethodInfo('wif', 'WIF')}
            </div>

            {passkeyOffered ? (
              <>
                <Separator className="my-1 w-full" />
                <div className="flex w-full items-center">
                  <Button
                    className="flex flex-1 justify-start py-6"
                    type="button"
                    variant="ghost"
                    onClick={() => onSetStep(Steps.PASSKEY_LOGIN)}
                    data-testid="passkey-signer-button"
                  >
                    <Icons.keyRound className="me-4 h-8 w-8" />
                    {t('login_form.passkey.method')}
                  </Button>
                  {renderMethodInfo('passkey', t('login_form.passkey.method'))}
                </div>
              </>
            ) : null}

            {configuredHiveAuth.enabled ? (
              <>
                <Separator className="my-1 w-full" />
                <div className="flex w-full items-center">
                  <Button
                    disabled={!form.formState.isValid}
                    className="flex flex-1 justify-start py-6"
                    type="button"
                    variant="ghost"
                    onClick={form.handleSubmit(() => onSubmit(LoginType.hiveauth))}
                    data-testid="hive-auth-button"
                  >
                    <Icons.hiveauth className="me-4 h-8 w-8" />
                    {t('login_form.signin_with_hiveauth')}
                  </Button>
                  {renderMethodInfo('hiveauth', 'HiveAuth')}
                </div>
              </>
            ) : null}

            <Button
              className="mt-8 w-full"
              type="button"
              variant="secondary"
              onClick={() => {
                onSetStep(Steps.SAFE_STORAGE_LOGIN);
              }}
              data-testid="go-back-button"
            >
              <Icons.chevronLeft className="me-2 h-4 w-4" /> {t('login_form.go_back_button')}
            </Button>
          </div>
        </form>
      </Form>
    </Step>
  );
};

export default Methods;
