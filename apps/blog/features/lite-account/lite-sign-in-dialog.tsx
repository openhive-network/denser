'use client';

import { useState, type FormEvent } from 'react';
import type { LiteAuthorityView } from '@hiveio/lite-account';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@ui/components/dialog';
import { toast } from '@ui/components/hooks/use-toast';
import { Input } from '@ui/components/input';
import { Label } from '@ui/components/label';
import { configuredPasskeySigners } from '@ui/config/public-vars';
import { useTranslation } from '@/blog/i18n/client';
import { liteAuthorityErrorKey, liteAuthorityErrorValues } from './lite-authority-errors';
import { liteAuthorityQuery } from './lite-authority-query';
import { deviceLabelGuess, passkeyRoot, vouchAuthority, type UnvouchedDevice } from './lite-authority-state';
import LiteDeviceConfirmList from './lite-device-confirm-list';
import LiteKeyLabelField from './lite-key-label-field';
import LiteSignerPicker from './lite-signer-picker';
import { forgetLiteAccount } from './lite-storage';
import { useStoredLiteIdentityState } from './use-stored-lite-identity';
import { signerHostname, useLitePasskeyAccess } from './use-lite-passkey';
import { usePasskeyFlow } from './use-passkey-flow';

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

/** The account found: its authority read, its root's signer, and its devices, which the sign-in keeps. */
type Found = { name: string; view: LiteAuthorityView; signer?: string; devices: UnvouchedDevice[] };

/** What step one says went wrong: the key, and the member an `unexpected_member` refusal names. */
type NameError = { key: string; values?: { member: string } };

/**
 * Step one: the lite name, looked up through the gateway; only a passkey-secured account whose owner
 * is the root alone, and whose posting members are devices, goes on.
 */
function NameStep({ onFound }: { onFound: (found: Found) => void }) {
  const { t } = useTranslation('common_blog');
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<NameError | null>(null);
  const [looking, setLooking] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setLooking(true);
    try {
      const view = await queryClient.fetchQuery({ ...liteAuthorityQuery(name), staleTime: 0 });
      const root = passkeyRoot(view);
      if (!root) {
        setError({ key: 'lite_account.authority_errors.not_secured' });
        return;
      }
      const { unexpected, devices } = vouchAuthority(view, { owner: [root.key] });
      if (unexpected === null) onFound({ name, view, signer: root.signer, devices });
      else setError({ key: 'lite_account.authority_errors.unexpected_member', values: { member: unexpected } });
    } catch (failure) {
      const key = liteAuthorityErrorKey(failure);
      setError(key === null ? null : { key, values: liteAuthorityErrorValues(failure) });
    } finally {
      setLooking(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="lite-sign-in-name">{t('lite_account.name_dialog.label')}</Label>
        <Input
          id="lite-sign-in-name"
          value={name}
          autoComplete="username"
          autoFocus
          onChange={(e) => setName(e.target.value.trim().toLowerCase())}
          data-testid="lite-sign-in-name"
        />
        {error ? (
          <p className="text-xs text-destructive" role="alert" data-testid="lite-sign-in-error">
            {t(error.key, { ...error.values, interpolation: { escapeValue: false } })}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="submit" disabled={!name || looking} data-testid="lite-sign-in-continue">
          {t('lite_account.passkey.continue')}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Step two: the signer (the one the account's root names, else the only one configured, else the
 * guest picks), this browser's key's label, and the passkey: a new posting key for this browser.
 * The passkey's own member is not touched.
 */
function PasskeyStep({ found, onDone }: { found: Found; onDone: () => void }) {
  const { t } = useTranslation('common_blog');
  const [stored, store] = useStoredLiteIdentityState();
  const { relay } = useLitePasskeyAccess();
  const { run, pending } = usePasskeyFlow(found.name);
  const [picked, setPicked] = useState(configuredPasskeySigners[0]);
  const [label, setLabel] = useState(() => deviceLabelGuess(navigator.userAgent));
  const signer = found.signer ?? picked;

  const signIn = () => {
    if (!relay) return;
    void run(signer, async (popup) => {
      if (!popup) return;
      const { signInOnDevice } = await import('./lite-authority-flows');
      const { identity, authenticator } = await signInOnDevice({
        name: found.name,
        current: found.view,
        popup,
        label: label.trim(),
        approvedDevices: found.devices.map((device) => device.key),
        relay
      });
      if (stored && stored.name !== identity.name) await forgetLiteAccount();
      store(identity);
      toast({
        title: t('lite_account.passkey.signed_in_title', { name: identity.name }),
        description: authenticator
          ? t('lite_account.passkey.signed_with', {
              authenticator: authenticator.description,
              interpolation: { escapeValue: false }
            })
          : undefined
      });
      onDone();
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {found.signer ? (
        <p className="text-sm" data-testid="lite-sign-in-signer">
          {t('lite_account.passkey.signer_is', { host: signerHostname(found.signer) })}
        </p>
      ) : (
        <LiteSignerPicker
          signers={configuredPasskeySigners}
          value={picked}
          onValueChange={setPicked}
          disabled={pending}
        />
      )}
      <LiteKeyLabelField
        id="lite-sign-in-label"
        label={t('lite_account.passkey.device_label')}
        hint={t('lite_account.passkey.device_label_hint')}
        value={label}
        disabled={pending}
        onChange={setLabel}
      />
      <LiteDeviceConfirmList devices={found.devices} />
      {pending ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t('lite_account.passkey.working')}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" disabled={pending} onClick={signIn} data-testid="lite-sign-in-confirm">
          {t('lite_account.passkey.sign_in_confirm')}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** "Sign in on this device": uses a passkey-secured lite account in this browser, with a key of its own. */
export default function LiteSignInDialog({ open, onOpenChange }: Props) {
  const { t } = useTranslation('common_blog');
  const [found, setFound] = useState<Found | null>(null);
  const changeOpen = (next: boolean) => {
    if (!next) setFound(null);
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="flex max-w-[460px] flex-col gap-4" data-testid="lite-sign-in-dialog">
        <DialogHeader>
          <DialogTitle>{t('lite_account.passkey.sign_in_title')}</DialogTitle>
          <DialogDescription>{t('lite_account.passkey.sign_in_description')}</DialogDescription>
        </DialogHeader>
        {found ? (
          <PasskeyStep found={found} onDone={() => changeOpen(false)} />
        ) : (
          <NameStep onFound={setFound} />
        )}
      </DialogContent>
    </Dialog>
  );
}
