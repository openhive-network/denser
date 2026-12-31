/* Sign-in with safe storage (use beekeeper wallet through hb-auth) */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthUser, OnlineClient } from '@hiveio/hb-auth';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { username } from '@smart-signer/lib/auth/utils';
import { hbauthService } from '@smart-signer/lib/hbauth-service';
import {
  Input,
  RadioGroup,
  RadioGroupItem,
  Label,
  Button,
  Separator,
  Form,
  FormField,
  FormItem,
  FormControl,
  FormMessage
} from '@hive/ui';
import Step from '../step';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { Steps } from '../form';
import StrictModeCheckbox from './strict-mode-checkbox';
import ShowValueToggle from './show-value-toggle';
import { useSafeStorageKeyCheck } from './use-safe-storage-key-check';
import { OwnerChangeNoticeView } from '@smart-signer/components/owner-change-notice';
import { useWrongPasswordError } from './use-wrong-password-error';
import { savedLoginName } from '@smart-signer/lib/saved-login-name';
import { SavedLoginField } from '@smart-signer/components/saved-login-field';
import { KeyType, LoginType } from '@smart-signer/types/common';

import { validateTypedKey } from '@smart-signer/lib/validators/validate-wif-key';
import { withTranslatedErrors } from '@smart-signer/lib/validators/translated-errors';
import { describeRefusedKey } from '@smart-signer/lib/validators/validate-key-authority';
import { findRegistrationKeyRoleHint } from '@smart-signer/lib/validators/key-role-hint';
import { passwordSchema } from '@smart-signer/lib/validators/validate-password';
import { KeyAuthorityType } from '@smart-signer/lib/utils';
import { toast } from '@ui/components/hooks/use-toast';
import { handleAuthError } from '@smart-signer/lib/auth-error';
import { findSupersededKeyWrite, SUPERSEDED_KEY_WRITE_MESSAGE } from '@smart-signer/lib/superseded-key-write';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { typedKeyPlaceholder, typedPrivateKey } from '@smart-signer/lib/master-password';
import { withSignInCheck } from '@smart-signer/lib/signer/sign-in-check';
import {
  addedKeyStrictMode,
  registerSafeStorageKey,
  type StrictModeSettings
} from '@smart-signer/lib/signer/safe-storage-registration';
import { requestPersistentKeyStorage } from '@smart-signer/lib/signer/safe-storage-keys';
import { SHARED_KEY_LOOKUP } from '@smart-signer/lib/auth/shared-key-types';
import { signInWithAddedKey } from '@smart-signer/lib/auth/added-key-sign-in';
import { getLogger } from '@ui/lib/logging';
import { unlockBeforeKeyWrite } from '@smart-signer/lib/auth/safe-storage-unlock';
import { findWrongSafeStoragePassword } from '@smart-signer/lib/wrong-safe-storage-password';

const logger = getLogger('app');

const WIF_PLACEHOLDER = 'login_form.signin_safe_storage.placeholder_wif';

export interface SafeStorageKeyUpdateProps {
  onSetStep: (step: Steps) => void;
  i18nNamespace: string;
  preferredKeyTypes: KeyType[];
  username: string;
  onUsernameChange: (username: string) => void;
  /**
   * Signs in to the app with the key safe storage holds unlocked, as the safe-storage sign-in does;
   * resolves with false when it did not run because another sign-in is pending
   */
  signIn: (loginType: LoginType, username: string, keyType: KeyType) => Promise<boolean>;
  /** Told why the sign-in after the key was added failed; the unlock step shows it */
  onSignInFailed: (error: string) => void;
}

function getFormSchema() {
  return z
    .object({
      username,
      password: passwordSchema,
      wif: z.string().min(1, {
        message: 'login_form.zod_error.wif_required'
      }),
      keyType: z.nativeEnum(KeyType, {
        invalid_type_error: 'login_form.zod_error.invalid_keytype',
        required_error: 'login_form.zod_error.keytype_required'
      }),
      isStrict: z.boolean().default(true)
    })
    .superRefine(async (val, ctx) => {
      const result = await validateTypedKey(val.keyType, val.wif);
      if (result) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: result,
          path: ['wif'],
          fatal: true
        });
        return z.NEVER;
      }
      return true;
    });
}

export type SafeStorageKeyUpdateRef = { cancel: () => Promise<void> };

type SafeStorageKeyUpdateForm = z.infer<ReturnType<typeof getFormSchema>>;

const SafeStorageKeyUpdate = forwardRef<SafeStorageKeyUpdateRef, SafeStorageKeyUpdateProps>(
  ({ onSetStep, preferredKeyTypes, i18nNamespace, username, onUsernameChange, signIn, onSignInFailed }, ref) => {
    // Set when the dialog is closed: the sign-in after the key is added must not go on
    const cancelled = useRef(false);
    useImperativeHandle(ref, () => ({
      async cancel() {
        cancelled.current = true;
      }
    }));

    const { t } = useSharedTranslation(i18nNamespace);
    const translateSignerKey = (key: string) => t(key, { ns: SMART_SIGNER_NAMESPACE });
    const authClient = useRef<OnlineClient | undefined>(undefined);
    const [loading, setLoading] = useState<boolean | undefined>(undefined);
    const [error, setError] = useState<string | null>(null);
    // undefined until safe storage answers the lookup, null when it holds no such user
    const [registeredUser, setRegisteredUser] = useState<AuthUser | null | undefined>(undefined);
    const [strictSettings, setStrictSettings] = useState<StrictModeSettings | null>(null);
    const [availableKeyTypes, setAvailableKeyTypes] = useState<KeyType[]>([]);
    const [updateSuccess, setUpdateSuccess] = useState(false);
    const [showPassword, setShowPassword] = useState<boolean>(false);
    const [showWif, setShowWif] = useState<boolean>(false);
    const form = useForm<SafeStorageKeyUpdateForm>({
      mode: 'onChange',
      resolver: withTranslatedErrors(zodResolver(getFormSchema()), translateSignerKey),
      defaultValues: {
        username,
        password: '',
        wif: '',
        keyType: preferredKeyTypes[0],
        isStrict: true
      }
    });

    // Check if user exists in hbauth and get available key types
    useEffect(() => {
      (async () => {
        try {
          setLoading(true);
          setError(null);

          // Get the hbauth client
          authClient.current = await hbauthService.getOnlineClient();

          // Check if user exists in hbauth
          const user = await authClient.current.getRegisteredUserByUsername(username);
          setRegisteredUser(user);

          if (user) {
            setStrictSettings(await authClient.current.getUserSettings(username));

            // Filter preferred key types to only those registered in hbauth
            const availableTypes = preferredKeyTypes.filter((keyType) =>
              user.registeredKeyTypes.includes(keyType as KeyAuthorityType)
            );

            setAvailableKeyTypes(availableTypes.length > 0 ? availableTypes : preferredKeyTypes);

            // Set the first available key type as default
            if (availableTypes.length > 0) {
              form.setValue('keyType', availableTypes[0]);
            }
          }
        } catch (error) {
          const errorMessage = handleAuthError(error, 'SafeStorageKeyUpdate.useEffect', translateSignerKey);
          setError(errorMessage);
        } finally {
          setLoading(false);
        }
      })();
    }, [username, preferredKeyTypes, form]);

    const selectedKeyType = form.watch('keyType');
    const strictModePicked = useRef(false);
    // Defaults to the mode the account's keys are stored with, until the user picks one
    useEffect(() => {
      if (strictModePicked.current) return;
      form.setValue('isStrict', addedKeyStrictMode(strictSettings, selectedKeyType));
    }, [strictSettings, selectedKeyType, form]);

    const keyCheck = useSafeStorageKeyCheck({
      i18nNamespace,
      fields: {
        username: form.watch('username'),
        keyType: selectedKeyType,
        wif: form.watch('wif'),
        strict: form.watch('isStrict')
      },
      showKeyError: (message) => form.setError('wif', { message }),
      revalidateKey: () => form.trigger('wif')
    });
    const wrongPassword = useWrongPasswordError(i18nNamespace, form.watch('password'));
    const shownError = error ?? wrongPassword.message;

    async function signInWithKey(client: OnlineClient, username: string, password: string, keyType: KeyType) {
      try {
        const outcome = await signInWithAddedKey(client, {
          username,
          password,
          keyType: keyType as KeyAuthorityType,
          signIn: () =>
            withSignInCheck(username, keyType as KeyAuthorityType, { password }, () =>
              signIn(LoginType.hbauth, username, keyType)
            ),
          isCancelled: () => cancelled.current
        });
        if (outcome === 'signed-in') requestPersistentKeyStorage();
        if (outcome === 'cancelled') logger.info('Sign-in with the key added for %s cancelled', username);
        if (outcome === 'pending') {
          setUpdateSuccess(false);
          onSignInFailed(
            t('login_form.signin_safe_storage.key_added_sign_in_pending', { ns: SMART_SIGNER_NAMESPACE })
          );
        }
      } catch (error) {
        onSignInFailed(handleAuthError(error, 'signInWithAddedKey', translateSignerKey));
      } finally {
        setLoading(false);
      }
    }

    // Handle key update
    async function onUpdateKey(values: SafeStorageKeyUpdateForm) {
      const { username, password, wif: typed, keyType, isStrict } = values;
      try {
        setLoading(true);
        setError(null);
        wrongPassword.clear();

        if (!registeredUser) {
          setError(t('login_form.signin_safe_storage.user_not_found'));
          setLoading(false);
          return;
        }

        if (!(await keyCheck.checkKey({ username, keyType, wif: typed, strict: isStrict }))) {
          setLoading(false);
          return;
        }
        const wif = await typedPrivateKey(username, keyType, typed);

        // Write through this app's current worker: the one held since mount may have been replaced
        const client = await hbauthService.getOnlineClient();
        authClient.current = client;

        // A wrong password must stop before the stored key is moved aside
        try {
          if (await unlockBeforeKeyWrite(client, username, password, keyType as KeyAuthorityType)) {
            logger.info('Wallet unlocked successfully for user: %s', username);
          } else {
            logger.warn('Failed to unlock wallet for user: %s, continuing with key update', username);
          }
        } catch (error) {
          if (!findWrongSafeStoragePassword(error)) throw error;
          wrongPassword.refuse(password);
          setLoading(false);
          return;
        }

        // Invalidate the existing key
        await client.invalidateExistingKey(username, keyType as KeyAuthorityType);

        // Import the new key, and for the other key type too when it is that key as well
        try {
          await registerSafeStorageKey(
            client,
            { username, password, wif, keyType: keyType as KeyAuthorityType, strict: isStrict },
            SHARED_KEY_LOOKUP
          );
        } catch (error) {
          const keyRoleHint = findRegistrationKeyRoleHint(error, keyType);
          if (!keyRoleHint) throw error;
          keyCheck.showKeyHint(await describeRefusedKey(username, keyType, wif, isStrict, keyRoleHint));
          setLoading(false);
          return;
        }

        setUpdateSuccess(true);

        toast({
          title: t('login_form.signin_safe_storage.key_updated_title'),
          description: t('login_form.signin_safe_storage.key_updated_description'),
          variant: 'success'
        });

        logger.info('Key added successfully for user: %s, keyType: %s', username, keyType);

        if (preferredKeyTypes.includes(keyType)) {
          await signInWithKey(client, username, password, keyType);
          return;
        }

        form.reset();
        setTimeout(() => {
          onSetStep(Steps.SAFE_STORAGE_LOGIN);
        }, 2000);
      } catch (error) {
        const supersededKeyWrite = findSupersededKeyWrite(error);
        const errorMessage = supersededKeyWrite
          ? t(SUPERSEDED_KEY_WRITE_MESSAGE, { ns: SMART_SIGNER_NAMESPACE, ...supersededKeyWrite })
          : handleAuthError(error, 'onUpdateKey', translateSignerKey);
        setError(errorMessage);
        setLoading(false);
      }
    }

    if (loading === undefined) return <Step loading={true}></Step>;

    return (
      <Step
        title={t('login_form.signin_safe_storage.update_key_title')}
        description={
          <div>
            <div data-testid="login-form-description">
              {registeredUser &&
                t('login_form.signin_safe_storage.update_key_description', {
                  keyType: form.getValues().keyType,
                  username
                })}
              {registeredUser === null && t('login_form.signin_safe_storage.user_not_found')}
            </div>
            {registeredUser && (
              <div className="text-xs text-muted-foreground">
                {t(`login_form.signin_safe_storage.add_key_info_${selectedKeyType}`)}
              </div>
            )}
            {shownError && <div className="text-sm text-destructive" dir="auto">{shownError}</div>}
            {updateSuccess && (
              <div className="text-sm text-green-500">
                {t('login_form.signin_safe_storage.key_updated_success')}
              </div>
            )}
          </div>
        }
        loading={loading}
      >
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onUpdateKey)} className="relative space-y-4">
            <SavedLoginField name={savedLoginName(username, 'safeStorage')} />
            <FormField
              control={form.control}
              name="username"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Input
                      {...field}
                      disabled={true}
                      autoComplete="off"
                      placeholder={t('login_form.username_placeholder')}
                      data-testid="login-form-username"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {availableKeyTypes.length > 1 && (
              <FormField
                control={form.control}
                name="keyType"
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <RadioGroup
                        onValueChange={field.onChange}
                        defaultValue={field.value}
                        className="flex flex-col space-y-1"
                        data-testid="hbauth-update-key-select-key-type"
                      >
                        {availableKeyTypes.map((type) => {
                          return (
                            <FormItem key={type} className="flex items-center space-x-3 space-y-0">
                              <FormControl>
                                <RadioGroupItem value={type} />
                              </FormControl>
                              <Label className="font-normal capitalize">{type.toLowerCase()}</Label>
                            </FormItem>
                          );
                        })}
                      </RadioGroup>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <div className="relative">
                      <Input
                        {...field}
                        type={showPassword ? 'text' : 'password'}
                        className="pe-10"
                        autoComplete="current-password"
                        placeholder={t('login_form.signin_safe_storage.placeholder_password')}
                        disabled={!registeredUser}
                        data-testid="login-form-password"
                      />
                      <ShowValueToggle
                        shown={showPassword}
                        onToggle={() => setShowPassword((prev) => !prev)}
                        label={t('login_form.signin_safe_storage.show_password')}
                      />
                    </div>
                  </FormControl>
                  {/* An emptied field is not wrong unless a submit was refused for it */}
                  {field.value || (form.formState.isSubmitted && !form.formState.isSubmitSuccessful) ? (
                    <FormMessage />
                  ) : null}
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="wif"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <div className="relative">
                      <Input
                        {...field}
                        onBlur={() => {
                          field.onBlur();
                          keyCheck.checkEnteredKey();
                        }}
                        type={showWif ? 'text' : 'password'}
                        className="pe-10"
                        // Not a login's password for the browser: it would offer to replace the one above with the key
                        autoComplete="one-time-code"
                        placeholder={t(typedKeyPlaceholder(form.getValues().keyType, WIF_PLACEHOLDER), {
                          keyType: form.getValues().keyType
                        })}
                        disabled={!registeredUser}
                        data-testid="login-form-wif"
                      />
                      <ShowValueToggle
                        shown={showWif}
                        onToggle={() => setShowWif((prev) => !prev)}
                        label={t('login_form.signin_safe_storage.show_key')}
                      />
                    </div>
                  </FormControl>
                  <FormMessage />
                  {keyCheck.ownerChangeNotice && <OwnerChangeNoticeView notice={keyCheck.ownerChangeNotice} />}
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="isStrict"
              render={({ field }) => (
                <StrictModeCheckbox
                  checked={field.value}
                  onCheckedChange={(checked) => {
                    strictModePicked.current = true;
                    field.onChange(checked);
                  }}
                  i18nNamespace={i18nNamespace}
                />
              )}
            />

            <div className="flex select-none justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => onSetStep(Steps.SAFE_STORAGE_LOGIN)}
                data-testid="login-form-back"
              >
                {t('login_form.signin_safe_storage.back')}
              </Button>
              <Button type="submit" disabled={loading || updateSuccess || !registeredUser} data-testid="login-form-update-key">
                {t('login_form.signin_safe_storage.update_key_button')}
              </Button>
            </div>
          </form>
        </Form>
      </Step>
    );
  }
);

SafeStorageKeyUpdate.displayName = 'SafeStorageKeyUpdate';

export default SafeStorageKeyUpdate;
