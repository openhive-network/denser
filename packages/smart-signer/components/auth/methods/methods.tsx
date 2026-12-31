/* Component that represents other (secondary) auth options */
import { FC, Fragment, ReactNode, useEffect, useMemo, useState } from 'react';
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
import { readLoginName } from '@smart-signer/lib/saved-login-name';
import { withTranslatedErrors } from '@smart-signer/lib/validators/translated-errors';
import { useInjectedExtensions } from './use-injected-extensions';
import { isLoginTypeOffered } from '@smart-signer/lib/auth/known-login-type';
import { isSafeStorageOffered, offeredOtherMethods } from './offered-methods';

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
  const offeredMethods = useMemo(() => offeredOtherMethods(preferredKeyTypes), [preferredKeyTypes]);
  const [isMetaMaskSupported, setIsMetaMaskSupported] = useState(false);
  const [isGoogleSupported, setIsGoogleSupported] = useState(false);

  useEffect(() => {
    // Neither Google nor MetaMask is looked for on a deployment that does not offer it
    const googleSupported = isLoginTypeOffered(LoginType.google) && hasCompatibleGoogleDriveProvider();
    setIsGoogleSupported(googleSupported);
    // Loaded once Google is offered: its consent popup has to open within the click on its button
    if (googleSupported) {
      loadGoogleIdentityServices().catch((error) => {
        logger.error('Error loading Google Identity Services: %s', error instanceof Error ? error.message : String(error));
      });
    }
    if (!isLoginTypeOffered(LoginType.metamask)) return;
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

  function renderMethodButton(
    loginType: LoginType,
    icon: ReactNode,
    label: string,
    testId: string,
    supported = true
  ) {
    return (
      <Button
        disabled={!form.formState.isValid || !supported}
        className="flex flex-1 justify-start py-6"
        type="button"
        variant="ghost"
        onClick={form.handleSubmit(() => onSubmit(loginType))}
        data-testid={testId}
      >
        {icon}
        {label}
      </Button>
    );
  }

  function renderMethodRow(loginType: LoginType) {
    switch (loginType) {
      case LoginType.metamask:
        return (
          <>
            {renderMethodButton(
              loginType,
              <Icons.metamask className="me-4 h-8 w-8" />,
              t('login_form.signin_with_metamask'),
              'metamask-extension-button',
              isMetaMaskSupported
            )}
            {renderMethodInfo('metamask', 'MetaMask')}
          </>
        );
      case LoginType.google:
        return (
          <>
            {renderMethodButton(
              loginType,
              <Icons.google className="me-4 h-8 w-8" />,
              t('login_form.signin_with_google'),
              'google-button',
              isGoogleSupported
            )}
            {renderMethodInfo('google', t('login_form.signin_with_google'))}
          </>
        );
      case LoginType.keychain:
        return (
          <>
            {renderMethodButton(
              loginType,
              <Icons.hivekeychain className="me-4 h-8 w-8" />,
              t('login_form.signin_with_keychain'),
              'hive-keychain-extension-button',
              isKeychainSupported
            )}
            {renderMethodInfo('keychain', 'Hive Keychain')}
          </>
        );
      case LoginType.peakvault:
        return (
          <>
            {renderMethodButton(
              loginType,
              <Icons.peakvault className="me-4 h-8 w-8" />,
              t('login_form.signin_with_peakvault'),
              'peakvault-extension-button',
              isPeakvaultSupported
            )}
            {renderMethodInfo('peakvault', 'PeakVault')}
          </>
        );
      case LoginType.wif:
        return (
          <>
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
          </>
        );
      case LoginType.passkey:
        return (
          <>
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
          </>
        );
      case LoginType.hiveauth:
        return (
          <>
            {renderMethodButton(
              loginType,
              <Icons.hiveauth className="me-4 h-8 w-8" />,
              t('login_form.signin_with_hiveauth'),
              'hive-auth-button'
            )}
            {renderMethodInfo('hiveauth', 'HiveAuth')}
          </>
        );
      default:
        return null;
    }
  }

  function renderMethod(loginType: LoginType) {
    return <div className="flex w-full items-center">{renderMethodRow(loginType)}</div>;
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
                      onChange={(event) => field.onChange(readLoginName(event.target.value).account)}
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
            {offeredMethods.map((loginType, index) => (
              <Fragment key={loginType}>
                {index > 0 ? <Separator className="my-1 w-full" /> : null}
                {renderMethod(loginType)}
              </Fragment>
            ))}

            {isSafeStorageOffered() ? (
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
            ) : null}
          </div>
        </form>
      </Form>
    </Step>
  );
};

export default Methods;
