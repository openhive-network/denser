/* Sign-in with safe storage (use beekeeper wallet through hb-auth) */
import { forwardRef, ReactNode, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { AuthUser, OnlineClient } from '@hiveio/hb-auth';
import { handleAuthError, isKeyUpdateNeeded, isAlreadyRegistered } from '@smart-signer/lib/auth-error';
import { findSupersededKeyWrite, SUPERSEDED_KEY_WRITE_MESSAGE } from '@smart-signer/lib/superseded-key-write';
import { shouldOfferPasskey } from '@smart-signer/lib/auth/passkey-prompt-offer';
import {
  adoptReplacedPasskey,
  registerPasskeyUnlock,
  reusePasskeyUnlockOf
} from '@smart-signer/lib/passkey-unlock/passkey-unlock';
import { withSignInCheck } from '@smart-signer/lib/signer/sign-in-check';
import { useShownActiveCheck } from '@smart-signer/lib/auth/use-active-check-setting';
import { hiveSafeStorageUsers } from '@hive/common-hiveio-packages/lite-wallet-users';
import { SafeStorageStartError } from '@hive/common-hiveio-packages';
import PasskeyPrompt from '../passkey-prompt';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { username } from '@smart-signer/lib/auth/utils';
import { hbauthService } from '@smart-signer/lib/hbauth-service';
import { handleError } from '@ui/lib/handle-error';
import { Icons } from '@hive/ui/components/icons';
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
  FormMessage,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem
} from '@hive/ui';
import Step from '../step';
import MethodInfo from '../method-info';
import { useSharedTranslation } from '@ui/lib/i18n-client';
import { Steps } from '../form';
import { KeyType, LoginType } from '@smart-signer/types/common';
import { validateTypedKey } from '@smart-signer/lib/validators/validate-wif-key';
import { withTranslatedErrors } from '@smart-signer/lib/validators/translated-errors';
import { describeRefusedKey } from '@smart-signer/lib/validators/validate-key-authority';
import { findRegistrationKeyRoleHint } from '@smart-signer/lib/validators/key-role-hint';
import { SMART_SIGNER_NAMESPACE } from '@smart-signer/lib/i18n';
import { isMasterPassword, typedKeyPlaceholder, typedPrivateKey } from '@smart-signer/lib/master-password';
import { readLoginName, savedLoginName, type SavedSecret } from '@smart-signer/lib/saved-login-name';
import { SavedLoginField } from '@smart-signer/components/saved-login-field';
import { newPasswordSchema, passwordSchema } from '@smart-signer/lib/validators/validate-password';
import { useSafeStorageKeyCheck } from './use-safe-storage-key-check';
import { OwnerChangeNoticeView } from '@smart-signer/components/owner-change-notice';
import { useWrongPasswordError } from './use-wrong-password-error';
import {
  ACCOUNT_FIELD_ATTRIBUTE,
  SIGN_IN_FIELDS_ATTRIBUTE,
  useLinkedPasskeyUnlock
} from './use-linked-passkey-unlock';
import PasskeyTroubleLink from './passkey-trouble-link';
import ShowValueToggle from './show-value-toggle';
import ExtensionSignIn, { hasInjectedExtension } from './extension-sign-in';
import StrictModeCheckbox from './strict-mode-checkbox';
import StrictModeStatus from './strict-mode-status';
import ActiveCheckCheckbox from './active-check-checkbox';
import { useStoredStrictMode } from './use-stored-strict-mode';
import { useInjectedExtensions } from './use-injected-extensions';
import { offeredOtherMethods } from './offered-methods';
import { registerSafeStorageKey } from '@smart-signer/lib/signer/safe-storage-registration';
import { SHARED_KEY_LOOKUP } from '@smart-signer/lib/auth/shared-key-types';
import { requestPersistentKeyStorage } from '@smart-signer/lib/signer/safe-storage-keys';
import { authenticateStoredKey } from '@smart-signer/lib/auth/safe-storage-unlock';
import { findWrongSafeStoragePassword } from '@smart-signer/lib/wrong-safe-storage-password';
import { chooseSessionTime } from '@ui/lib/session-time-choice';
import { useSessionTime } from '@ui/hooks/use-session-time';
import SessionTimeSelect from './session-time-select';
import { SignInActions } from '../sign-in-form-shell';
import { getLogger } from '@ui/lib/logging';

const logger = getLogger('app');

const WIF_PLACEHOLDER = 'login_form.signin_safe_storage.placeholder_wif';

/** How long a browser may take to fill in the fields of a saved login: some ask their store for the password in between */
const SAVED_LOGIN_FILL_MS = 150;

function getFormSchema() {
  return z
    .object({
      username,
      password: passwordSchema,
      wif: z.string(),
      keyType: z.nativeEnum(KeyType, {
        invalid_type_error: 'login_form.zod_error.invalid_keytype',
        required_error: 'login_form.zod_error.keytype_required'
      }),
      userFound: z.boolean(),
      strict: z.boolean(),
      requireActiveCheck: z.boolean()
    })
    .superRefine(async (val, ctx) => {
      if (!val.userFound) {
        // A new wallet's password; an existing one is checked against no maximum
        for (const { message } of newPasswordSchema.safeParse(val.password).error?.issues ?? []) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: ['password'] });
        }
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
        if (await isMasterPassword(val.username, val.keyType, val.wif, val.password)) {
          const message = 'login_form.zod_error.password_is_master_password';
          ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: ['password'] });
        }
      }
      return true;
    });
}

export type SafeStorageRef = { cancel: () => Promise<void> };

export interface SafeStorageProps {
  onSetStep: (step: Steps) => void;
  preferredKeyTypes: KeyType[];
  i18nNamespace: string;
  isSigned?: boolean;
  signIn: (loginType: LoginType, username: string, keyType: KeyType) => Promise<boolean>;
  username: string;
  onUsernameChange: (username: string) => void;
  /** Shown on mount: why the step before this one sent the user back here */
  initialError?: string | null;
  /** Shown until the stored accounts are read; a spinner when omitted */
  placeholder?: ReactNode;
  /**
   * Whether opening the form asks the passkey of a linked account at once: when the sign-in opens,
   * not when the user comes back to it from another step
   */
  askPasskeyOnOpen?: boolean;
}

type SafeStorageForm = z.infer<ReturnType<typeof getFormSchema>>;

const SafeStorage = forwardRef<SafeStorageRef, SafeStorageProps>(
  (
    {
      onSetStep,
      signIn,
      preferredKeyTypes,
      i18nNamespace,
      isSigned,
      username,
      onUsernameChange,
      initialError = null,
      placeholder,
      askPasskeyOnOpen = true
    },
    ref
  ) => {
    useImperativeHandle(ref, () => ({
      async cancel() {
        await cancelAuth(username);
      }
    }));

    const { t } = useSharedTranslation(i18nNamespace);
    const translateSignerKey = (key: string) => t(key, { ns: SMART_SIGNER_NAMESPACE });
    const authClient = useRef<OnlineClient | undefined>(undefined);
    const [description, setDescription] = useState('');
    const [loading, setLoading] = useState<boolean | undefined>(undefined);
    const [error, setError] = useState<string | null>(initialError);
    const [showPasskeyPrompt, setShowPasskeyPrompt] = useState(false);
    const [lastAuthPassword, setLastAuthPassword] = useState<string>('');
    const pendingFinalizeRef = useRef<SafeStorageForm | null>(null);
    const passkeyUnlock = useLinkedPasskeyUnlock();
    // The account the form itself switched to, after a passkey it asked: not the user's change to ask for
    const ownUsernameChange = useRef<string | null>(null);
    // The account the user picked from the menu, whose passkey is asked at once
    const pickedUsername = useRef<string | null>(null);
    // The account whose passkey request ended without unlocking: the form offers to turn it off or set it up again
    const [troubledPasskeyUsername, setTroubledPasskeyUsername] = useState<string | null>(null);
    const [setUpAgainUsername, setSetUpAgainUsername] = useState<string | null>(null);
    const [show, setShow] = useState<{ password: boolean; wif: boolean }>({
      password: false,
      wif: false
    });
    const [authUsers, setAuthUsers] = useState<AuthUser[]>([]);
    // The form of the account and its key: another id, another form
    const [keyFormId, setKeyFormId] = useState(0);
    const keyForm = useRef<HTMLFormElement>(null);
    // What the browser is filling in under a name of its own, which the account field takes the account of
    const [filledSecret, setFilledSecret] = useState<SavedSecret | null>(null);
    const focusKeyField = useRef(false);
    const storedSessionTime = useSessionTime();
    // Stored only on sign-in: a stored choice moves every app's pages to a worker locking after it
    const [pickedSessionTime, setPickedSessionTime] = useState<number | null>(null);
    const sessionTime = pickedSessionTime ?? storedSessionTime;
    const extensions = useInjectedExtensions();
    const otherMethodsOffered = useMemo(() => offeredOtherMethods(preferredKeyTypes).length > 0, [preferredKeyTypes]);
    const form = useForm<SafeStorageForm>({
      mode: 'onChange',
      resolver: withTranslatedErrors(zodResolver(getFormSchema()), translateSignerKey),
      defaultValues: {
        username,
        password: '',
        wif: '',
        keyType: preferredKeyTypes[0],
        userFound: true,
        strict: true,
        requireActiveCheck: false
      }
    });

    /** The client of this app's current worker: the one held since mount may have been replaced */
    async function getAuthClient(): Promise<OnlineClient> {
      authClient.current = await hbauthService.getOnlineClient();
      return authClient.current;
    }

    const isSessionTimePicked = pickedSessionTime !== null && pickedSessionTime !== storedSessionTime;

    /** Stores the idle lock picked, before the client the sign-in unlocks is asked for */
    function storePickedSessionTime() {
      if (isSessionTimePicked) chooseSessionTime(pickedSessionTime);
    }

    const watchedUsername = form.watch('username');
    const keyCheck = useSafeStorageKeyCheck({
      i18nNamespace,
      fields: {
        username: watchedUsername,
        keyType: form.watch('keyType'),
        wif: form.watch('wif'),
        strict: form.watch('strict')
      },
      showKeyError: (message) => form.setError('wif', { message }),
      revalidateKey: () => form.trigger('wif')
    });
    const wrongPassword = useWrongPasswordError(i18nNamespace, form.watch('password'));
    const shownError = error ?? wrongPassword.message;

    // A password error is about the account it was entered for
    const errorUsername = useRef(watchedUsername);
    useEffect(() => {
      if (errorUsername.current === watchedUsername) return;
      errorUsername.current = watchedUsername;
      setError(null);
      wrongPassword.clear();
      setSetUpAgainUsername(null);
      // The password was typed for the account the user left
      form.resetField('password');
      // The prompt open is for the account the user left: ask the passkey of this one instead
      const aborted = passkeyUnlock.abortOtherThan(watchedUsername);
      const own = ownUsernameChange.current === watchedUsername;
      const picked = pickedUsername.current === watchedUsername;
      ownUsernameChange.current = null;
      pickedUsername.current = null;
      if (picked && !passkeyUnlock.isAsking(watchedUsername)) {
        switchPasskeyUnlock(watchedUsername, aborted);
        return;
      }
      if (aborted) setLoading(false);
      if (own || passkeyUnlock.isAsking(watchedUsername)) return;
      // Typed letter by letter, the field passes through every prefix of the name: ask for the one it settles on
      passkeyUnlock.askOnceSettled(() => switchPasskeyUnlock(watchedUsername, false));
    }, [watchedUsername]);

    /**
     * "Set up again" chosen for the account shown: the password sign-in, not another passkey request,
     * comes next, so an ask still waiting for the field to settle is dropped
     */
    function setUpAgain() {
      passkeyUnlock.abortOtherThan(watchedUsername);
      setSetUpAgainUsername(watchedUsername);
    }

    /**
     * The browser filled in another secret of the account than the key asked for, as the Safe Storage
     * password it has from another device, which goes to its own field. The key's form is then made
     * anew with the account in it: to the browser it is another form, for which it looks up that
     * account's key, and saves what is entered under the account's name.
     */
    function takeSavedLogin(secret: SavedSecret) {
      const { wif, keyType, userFound } = form.getValues();
      if (userFound || secret === String(keyType)) return;
      if (wif && secret === 'safeStorage') form.setValue('password', wif, { shouldValidate: true });
      form.resetField('wif');
      focusKeyField.current = !!keyForm.current?.contains(document.activeElement);
      setKeyFormId((id) => id + 1);
    }

    useEffect(() => {
      if (!filledSecret) return;
      const timer = setTimeout(() => {
        setFilledSecret(null);
        takeSavedLogin(filledSecret);
      }, SAVED_LOGIN_FILL_MS);
      return () => clearTimeout(timer);
    }, [filledSecret]);

    /**
     * Checks the key once its field, or the account's, is left; and the new password, which the key and
     * the account tell from the master password
     */
    function checkNewWallet() {
      keyCheck.checkEnteredKey();
      if (form.getValues().password) form.trigger('password');
    }

    // The field picked from went with its form
    useEffect(() => {
      if (!focusKeyField.current) return;
      focusKeyField.current = false;
      form.setFocus('wif');
    }, [keyFormId]);

    /** Sets the form's account to `username`, which the form, not the user, chose */
    function showAccount(username: string) {
      if (form.getValues().username !== username) ownUsernameChange.current = username;
      form.setValue('username', username);
    }

    /** Whether `username`'s safe storage is locked and has a passkey unlock on this device */
    async function hasLinkedPasskey(client: OnlineClient, username: string, users: AuthUser[]): Promise<boolean> {
      const user = users.find((auth) => auth.username === username);
      if (!user || user.unlocked) return false;
      try {
        return await client.hasPasskey(username);
      } catch (error) {
        logger.info('Passkey unlock of %s not read: %s', username, error instanceof Error ? error.message : String(error));
        return false;
      }
    }

    /**
     * Signs in with the passkey the user picks: `username`'s, or that of another account linked on
     * this device, which the form then switches to. Resolves false, the password form to fill, where
     * it does not sign in, and null where the prompt was aborted for another account.
     */
    async function signInWithLinkedPasskey(client: OnlineClient, username: string, users: AuthUser[]): Promise<boolean | null> {
      setLoading(true);
      setTroubledPasskeyUsername(null);
      const accounts = users.map((user) => user.username);
      const outcome = await passkeyUnlock.unlock(client, username, form.getValues().keyType, accounts);
      if (!outcome) return null;
      showAccount(outcome.username);
      if (outcome.unlocked) {
        await finalize({ ...form.getValues(), username: outcome.username, password: outcome.password });
        return true;
      }
      if (outcome.wrongAccount) setError(t('login_form.passkey_prompt.unlock_wrong_account', { ns: SMART_SIGNER_NAMESPACE }));
      if (outcome.trouble) setTroubledPasskeyUsername(outcome.username);
      setLoading(false);
      return false;
    }

    /**
     * Asks the passkey of `username`, which the user changed to, where it is linked on this device;
     * `aborted`: the prompt of the account the user left was open, and the form waits for it
     */
    async function switchPasskeyUnlock(username: string, aborted: boolean) {
      try {
        const client = await getAuthClient();
        if (await hasLinkedPasskey(client, username, authUsers)) {
          await signInWithLinkedPasskey(client, username, authUsers);
        } else if (aborted) {
          setLoading(false);
        }
      } catch (error) {
        setError(handleAuthError(error, 'switchPasskeyUnlock', translateSignerKey));
        setLoading(false);
      }
    }

    async function onSave(values: SafeStorageForm) {
      const { username, password, wif: typed, keyType, strict, requireActiveCheck } = values;
      try {
        setLoading(true);
        setError(null);
        if (!(await keyCheck.checkKey({ username, keyType, wif: typed, strict }))) {
          setLoading(false);
          return;
        }
        const wif = await typedPrivateKey(username, keyType, typed);
        storePickedSessionTime();
        try {
          await hbauthService.withOnlineClient((client) =>
            registerSafeStorageKey(
              client,
              { username, password, wif, keyType, strict, requireActiveCheck },
              SHARED_KEY_LOOKUP
            )
          );
        } catch (error) {
          const keyRoleHint = findRegistrationKeyRoleHint(error, keyType);
          if (!keyRoleHint) throw error;
          keyCheck.showKeyHint(await describeRefusedKey(username, keyType, wif, strict, keyRoleHint));
          setLoading(false);
          return;
        }
        await finalize(values);
        form.reset();
      } catch (error) {
        const supersededKeyWrite = findSupersededKeyWrite(error);
        const errorMessage = supersededKeyWrite
          ? t(SUPERSEDED_KEY_WRITE_MESSAGE, { ns: SMART_SIGNER_NAMESPACE, ...supersededKeyWrite })
          : handleAuthError(error, 'onSave', translateSignerKey);
        setError(errorMessage);
        setLoading(false);
      }
    }

    async function onAuthenticate(values: SafeStorageForm) {
      const { username, password, keyType } = values;
      try {
        setLoading(true);
        setError(null);
        wrongPassword.clear();
        if (isSessionTimePicked) {
          // The stored pick replaces the worker on the next client asked for: check the password first
          await hbauthService.withOnlineClient((client) => authenticateStoredKey(client, username, password, keyType));
          storePickedSessionTime();
        }
        // Check passkey support BEFORE finalize — finalize closes the dialog
        // and may unmount this component, so state updates after it are lost.
        const shouldPromptPasskey = await hbauthService.withOnlineClient(async (client) => {
          await authenticateStoredKey(client, username, password, keyType);
          await adoptReplacedPasskey(passkeyUnlock.failure(), username, password);
          // "Set up again" asks for the passkey over the record of one that did not answer
          return setUpAgainUsername === username || shouldOfferPasskey(client, username);
        });

        if (shouldPromptPasskey) {
          setLastAuthPassword(password);
          pendingFinalizeRef.current = values;
          setShowPasskeyPrompt(true);
          setLoading(false);
        } else {
          await finalize(values);
        }
      } catch (error) {
        if (findWrongSafeStoragePassword(error)) {
          wrongPassword.refuse(password);
          setLoading(false);
          return;
        }
        if (isKeyUpdateNeeded(error) || isAlreadyRegistered(error)) {
          onSetStep(Steps.SAFE_STORAGE_KEY_UPDATE);
          return;
        }
        const errorMessage = handleAuthError(error, 'onAuthenticate', translateSignerKey);
        setError(errorMessage);
        setLoading(false);
      }
    }

    {
      /* TODO: Re-work offline flow */
    }
    // async function onUnlock({ username, password }: SafeStorageForm) {
    //     try {
    //         setError(null);
    //         await authClient.current?.unlock(username, password);
    //         setAuthUsers(await authClient.current?.getAuths() || []);
    //         form.setValue('password', '');
    //         form.setValue('wif', '');
    //     } catch (error) {
    //         setError((error as AuthorizationError).message);
    //         setLoading(false);
    //     }
    // }

    {
      /* TODO: Re-work offline flow */
    }
    // async function onSign({ username, keyType }: SafeStorageForm): Promise<void> {
    //     await sign(LoginType.hbauth, username, KeyType[keyType]);
    // }

    {
      /* TODO: Belongs to offline flow */
    }
    // async function onSubmitAuth({ username }: SafeStorageForm): Promise<void> {
    //     setLoading(true);
    //     await submit(username);
    //     setLoading(false);
    // }

    /** Signs in with the key `password` just unlocked: its login transaction asks for no check of its own */
    async function finalize({ username, keyType, password }: SafeStorageForm) {
      try {
        setLoading(true);
        await withSignInCheck(username, KeyType[keyType], password ? { password } : undefined, () =>
          signIn(LoginType.hbauth, username, KeyType[keyType])
        );
        requestPersistentKeyStorage();
      } catch (error) {
        const errorMessage = handleAuthError(error, 'finalize', translateSignerKey);
        setError(errorMessage);
      } finally {
        setLoading(false);
      }
    }

    async function signInWithExtension(loginType: LoginType.keychain | LoginType.peakvault) {
      // Cover the form before validating, or a second click lands while validation is pending
      setLoading(true);
      try {
        if (!(await form.trigger('username'))) return;
        const { username, keyType } = form.getValues();
        await signIn(loginType, username, keyType);
      } catch (error) {
        handleError(error, { method: 'signIn', params: { loginType } });
      } finally {
        setLoading(false);
      }
    }

    async function cancelAuth(username: string): Promise<void> {
      passkeyUnlock.close();
      // Back to the account the form opened with, which is the form's change, not the user's
      showAccount(form.formState.defaultValues?.username ?? '');
      form.reset();
      const client = await getAuthClient();
      await client.logout(username);
      const users = await client.getAuths();
      setAuthUsers(hiveSafeStorageUsers(users));
      setLoading(false);
    }

    useEffect(() => {
      (async () => {
        try {
          // populate authUsers with existing user list
          authClient.current = await hbauthService.getOnlineClient();

          // The lite accounts' entries are the blog's own, not Hive accounts to sign in as
          const auths = hiveSafeStorageUsers(await authClient.current.getRegisteredUsers());
          setAuthUsers(auths);

          // Auto-trigger biometric unlock if a passkey is registered
          if (askPasskeyOnOpen && auths.length > 0 && username) {
            const targetUser = auths.find((a) => a.username === username) ?? auths[0];
            if (await hasLinkedPasskey(authClient.current, targetUser.username, auths)) {
              showAccount(targetUser.username);
              // Aborted for another account: the unlock that account started holds the form
              if ((await signInWithLinkedPasskey(authClient.current, targetUser.username, auths)) !== false) return;
            }
          }
          setLoading(false);
        } catch (error) {
          const errorMessage = handleAuthError(error, 'SafeStorage.useEffect', translateSignerKey);
          setError(
            error instanceof SafeStorageStartError
              ? t('login_form.signin_safe_storage.start_failed', { ns: SMART_SIGNER_NAMESPACE })
              : errorMessage
          );
          setLoading(false);
        }
      })();
      /* eslint-disable react-hooks/exhaustive-deps */
    }, []);

    const userFound = useMemo(() => {
      const formUsername = form.getValues().username;
      onUsernameChange(formUsername);
      const found = authUsers.filter((user) => user.username === formUsername)[0];

      if (found?.username) {
        if (found?.unlocked) {
          setDescription(
            t('login_form.signin_safe_storage.description_unlocked', { keyType: form.getValues().keyType })
          );
        } else {
          setDescription(t('login_form.signin_safe_storage.description_unlock'));
        }
      } else {
        setDescription(t('login_form.signin_safe_storage.description_save', { keyType: form.getValues().keyType }));
      }

      form.setValue('userFound', found ? true : false);
      return found;
      /* eslint-disable react-hooks/exhaustive-deps */
    }, [form.watch('username'), authUsers, t]);

    const storedStrict = useStoredStrictMode(userFound?.username, form.watch('keyType'));
    const storedActiveCheck = useShownActiveCheck(userFound?.username);
    const activeCheck = userFound ? storedActiveCheck : form.watch('requireActiveCheck');

    if (loading === undefined) return placeholder ?? <Step loading={true}></Step>;

    const stepTitle = t('login_form.signin_safe_storage.title');
    const stepTitleAddon = (
      <MethodInfo
        label={t('login_form.method_info.label', { method: t('login_form.safe_storage_name') })}
        info={t('login_form.method_info.safe_storage')}
        testId="method-info-safe_storage"
      />
    );
    const stepDescription = (
      <div>
        <div data-testid="login-form-description">{description}</div>
        {passkeyUnlock.relinkUsername === watchedUsername && (
          <div className="text-sm" data-testid="passkey-relink-hint">
            {t('login_form.passkey_prompt.relink_hint', { ns: SMART_SIGNER_NAMESPACE })}
          </div>
        )}
        {shownError && (
          <div className="text-sm text-destructive" data-testid="safe-storage-error" dir="auto">
            {shownError}
          </div>
        )}
      </div>
    );

    async function closePasskeyPrompt() {
      setShowPasskeyPrompt(false);
      setLastAuthPassword('');
      if (pendingFinalizeRef.current) {
        await finalize(pendingFinalizeRef.current);
        pendingFinalizeRef.current = null;
      }
    }

    // In place of the form, not under its buttons, where a phone's viewport ends before it
    if (showPasskeyPrompt) {
      // "Set up again" was the decision: the passkey is asked for at once, as the account menu's "Turn on" does
      const settingUpAgain = setUpAgainUsername === form.getValues().username;
      return (
        <Step title={stepTitle} titleAddon={stepTitleAddon} description={stepDescription} loading={loading}>
          <PasskeyPrompt
            username={form.getValues().username}
            onReuse={() => reusePasskeyUnlockOf(form.getValues().username, lastAuthPassword)}
            onCreate={() => registerPasskeyUnlock(form.getValues().username, lastAuthPassword)}
            onDone={closePasskeyPrompt}
            onCancel={settingUpAgain ? closePasskeyPrompt : undefined}
            skipOffer={settingUpAgain}
          />
        </Step>
      );
    }

    return (
      <Step title={stepTitle} titleAddon={stepTitleAddon} description={stepDescription} loading={loading}>
        <Form {...form}>
          {/*
            The key and the password are in a form each, as a browser's password manager takes the
            passwords of one form for one login: in a single form it fills the key it has saved for the
            account into the password field, and offers to replace that key with the password
          */}
          <div className="space-y-4" {...{ [SIGN_IN_FIELDS_ATTRIBUTE]: '' }}>
            <form
              key={keyFormId}
              ref={keyForm}
              className="space-y-4"
              name="register"
              onSubmit={form.handleSubmit(() => null)}
            >
              {/* Username */}
              <FormField
                control={form.control}
                name="username"
                render={({ field, formState: { errors } }) => (
                  <FormItem>
                    <FormControl>
                      {/* Place holder, enter username if there is no user, otherwise select user from menu or enter new user*/}
                      <div className="relative flex" {...{ [ACCOUNT_FIELD_ATTRIBUTE]: '' }}>
                        <Input
                          placeholder={t('login_form.signin_safe_storage.placeholder_username')}
                          type="text"
                          // A stored account signs in with its password, which the browser has under the name below
                          autoComplete={userFound ? 'off' : 'username'}
                          className={authUsers.length ? 'pe-10' : undefined}
                          data-testid="username-input"
                          {...field}
                          onChange={(event) => {
                            const { account, secret } = readLoginName(event.target.value);
                            field.onChange(account);
                            if (secret) setFilledSecret(secret);
                          }}
                          onBlur={(event) => {
                            field.onBlur();
                            passkeyUnlock.onAccountFieldBlur(event);
                            // A stored account signs in with the key safe storage holds: the key field is hidden
                            if (!form.getValues().userFound) checkNewWallet();
                          }}
                          onKeyDown={passkeyUnlock.onAccountFieldKeyDown}
                        />
                        {authUsers.length ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              className="absolute end-0 top-0 p-2"
                              onBlur={passkeyUnlock.onAccountFieldBlur}
                              aria-label={t('login_form.signin_safe_storage.choose_account')}
                            >
                              <Icons.chevronDown />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent className="absolute -end-7 w-56" side="bottom">
                              {authUsers.map(({ username }) => {
                                return (
                                  <DropdownMenuItem
                                    className="cursor-pointer p-2"
                                    key={username}
                                    onSelect={() => {
                                      pickedUsername.current = username;
                                      form.setValue('username', username);
                                      form.trigger(['username', 'wif']);
                                    }}
                                    disabled={form.getValues().username === username}
                                  >
                                    {username}
                                  </DropdownMenuItem>
                                );
                              })}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </div>
                      {/* Show select menu if there is length of auth users */}
                    </FormControl>
                    {errors.username && (
                      <FormMessage className="font-normal" data-testid="username-error-message">
                        {errors.username?.message!}
                      </FormMessage>
                    )}
                    {/* With the account it is about, not over the form; gone with the form once the offer shows */}
                    {(troubledPasskeyUsername === watchedUsername || setUpAgainUsername === watchedUsername) && (
                      <PasskeyTroubleLink
                        key={watchedUsername}
                        username={watchedUsername}
                        onSetUpAgain={setUpAgain}
                        onFocus={passkeyUnlock.onAccountNoteFocus}
                        settingUpAgain={setUpAgainUsername === watchedUsername}
                      />
                    )}
                  </FormItem>
                )}
              />

              {hasInjectedExtension(extensions) && (
                <ExtensionSignIn
                  extensions={extensions}
                  i18nNamespace={i18nNamespace}
                  disabled={loading}
                  onSignIn={signInWithExtension}
                />
              )}

              {/* WIF */}
              {!userFound && (
                <FormField
                  control={form.control}
                  name="wif"
                  render={({ field, formState: { errors } }) => (
                    <FormItem>
                      <FormControl>
                        <div className="relative">
                          <Input
                            placeholder={t(typedKeyPlaceholder(form.getValues().keyType, WIF_PLACEHOLDER), {
                              keyType: form.getValues().keyType
                            })}
                            type={show.wif ? 'text' : 'password'}
                            className="pe-10"
                            autoComplete="current-password"
                            data-testid="wif-input"
                            {...field}
                            onBlur={() => {
                              field.onBlur();
                              checkNewWallet();
                            }}
                          />
                          <ShowValueToggle
                            shown={show.wif}
                            onToggle={() => setShow((prev) => ({ ...prev, wif: !prev.wif }))}
                            label={t('login_form.signin_safe_storage.show_key')}
                          />
                        </div>
                      </FormControl>
                      {errors.wif && (
                        <FormMessage className="font-normal" data-testid="wif-input-error-message">
                          {errors.wif?.message!}
                        </FormMessage>
                      )}
                      {keyCheck.ownerChangeNotice && <OwnerChangeNoticeView notice={keyCheck.ownerChangeNotice} />}
                    </FormItem>
                  )}
                />
              )}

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
              {/* Enter in a field above signs in as in one below: a form is submitted with a button of its own, `submit` by default */}
              <button
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                disabled={!form.formState.isValid}
                onClick={form.handleSubmit(userFound ? onAuthenticate : onSave)}
              />
            </form>

            {/* Another form for another account's state: the browser looks for a login to fill in as a form appears */}
            <form
              key={userFound ? 'unlock' : 'save'}
              className="relative space-y-4"
              name="safe-storage"
              onSubmit={form.handleSubmit(() => null)}
            >
              <SavedLoginField name={savedLoginName(watchedUsername, 'safeStorage')} />
              {/* Password */}
              <FormField
                control={form.control}
                name="password"
                render={({ field, formState: { errors } }) => (
                  <FormItem>
                    <FormControl>
                      <div className="relative">
                        <Input
                          placeholder={t('login_form.signin_safe_storage.placeholder_password')}
                          type={show.password ? 'text' : 'password'}
                          className="pe-10"
                          autoComplete={userFound ? 'current-password' : 'new-password'}
                          data-testid="password-input"
                          {...field}
                        />
                        <ShowValueToggle
                          shown={show.password}
                          onToggle={() => setShow((prev) => ({ ...prev, password: !prev.password }))}
                          label={t('login_form.signin_safe_storage.show_password')}
                        />
                      </div>
                    </FormControl>
                    {/* An emptied field is not wrong yet; the disabled button tells it is needed */}
                    {field.value ? (
                      <FormMessage className="font-normal" data-testid="password-error-message"></FormMessage>
                    ) : null}
                    {/* {errors.password && <FormMessage className="font-normal">{t(errors.password?.message!)}</FormMessage>} */}
                    {!userFound && (
                      <p className="text-xs text-muted-foreground" data-testid="new-password-note">
                        {t('key_protection.new_password_note', { ns: SMART_SIGNER_NAMESPACE })}
                      </p>
                    )}
                  </FormItem>
                )}
              />

              {!userFound && (
                <FormField
                  control={form.control}
                  name="strict"
                  render={({ field }) => (
                    <StrictModeCheckbox
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      i18nNamespace={i18nNamespace}
                    />
                  )}
                />
              )}

              {!userFound && (
                <FormField
                  control={form.control}
                  name="requireActiveCheck"
                  render={({ field }) => (
                    <ActiveCheckCheckbox checked={field.value} onCheckedChange={field.onChange} />
                  )}
                />
              )}
              {userFound && storedStrict !== undefined && (
                <StrictModeStatus strict={storedStrict} i18nNamespace={i18nNamespace} />
              )}
              <SessionTimeSelect value={sessionTime} onChange={setPickedSessionTime} activeCheck={activeCheck} />
              {userFound && (
                <div className="flex justify-end">
                  <span
                    onClick={() => onSetStep(Steps.SAFE_STORAGE_KEY_UPDATE)}
                    className="max-w-max cursor-pointer text-xs text-destructive hover:opacity-80 active:opacity-60"
                    data-testid="safe-storage-key-update-link"
                  >
                    {t('login_form.signin_safe_storage.key_update')}
                  </span>
                </div>
              )}
              <SignInActions>
                {/* Show this for new user, otherwise show unlock then authorize */}
                <div className="flex select-none">
                  {userFound ? (
                    <>
                      <Button
                        className="w-full flex-1 bg-red-600 text-white hover:bg-red-500"
                        type="submit"
                        disabled={!form.formState.isValid}
                        onClick={form.handleSubmit(onAuthenticate)}
                      >
                        {t('login_form.signin_safe_storage.button_signin')}
                      </Button>
                      {/* TODO: Re-work offline flow */}
                      {/* <Button
                                                        className='w-full flex-1 ml-2'
                                                        type="submit"
                                                        variant={"outline"}
                                                        disabled={!form.formState.isDirty}
                                                        onClick={form.handleSubmit(onUnlock)}
                                                    >
                                                        {t("login_form.signin_safe_storage.button_unlock")}
                                                    </Button> */}
                    </>
                  ) : (
                    <Button
                      className="w-full flex-1 bg-red-600 text-white hover:bg-red-500"
                      type="submit"
                      data-testid="save-sign-in-button"
                      disabled={!form.formState.isValid}
                      onClick={form.handleSubmit(onSave)}
                    >
                      {t('login_form.signin_safe_storage.button_save')}
                    </Button>
                  )}
                </div>

                {otherMethodsOffered ? (
                  <>
                    <Separator className="my-4" />

                    <Button
                      className="w-full"
                      data-testid="other-sign-in-options-button"
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        cancelAuth(username);
                        onSetStep(Steps.OTHER_LOGIN_OPTIONS);
                      }}
                    >
                      <Icons.keyRound className="me-2 h-4 w-4" />
                      {t('login_form.other_signin_options')}
                    </Button>
                  </>
                ) : null}
              </SignInActions>
            </form>
          </div>

          {/* TODO: Re-work offline flow */}
          {/* (
                        <form onSubmit={form.handleSubmit(onSubmitAuth)}>
                            <p className="mb-4">
                                {t("login_form.signin_safe_storage.description_unlocked_detailed")}
                            </p>

                            <Button className="w-full mb-4" type="submit" disabled={isSigned} onClick={form.handleSubmit(onSign)}>{t("login_form.signin_safe_storage.button_sign_auth")}</Button>

                            <Button className='w-full' type='submit' disabled={form.getFieldState('keyType').invalid || !isSigned}>
                                {t("login_form.signin_safe_storage.button_signin_unlocked")}
                            </Button>
                            <Separator className='my-4' />

                            <Button className='w-full' type='button' variant="secondary" onClick={() => {
                                cancelAuth();
                                onSetStep(Steps.SAFE_STORAGE_LOGIN);
                            }}>
                                {t("login_form.signin_safe_storage.button_cancel")}
                            </Button>
                        </form>
                    ) */}
        </Form>
      </Step>
    );
  }
);

SafeStorage.displayName = 'SafeStorage';

export default SafeStorage;
