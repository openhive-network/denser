'use client';

import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label
} from '@ui/components';
import { encryptMemoWithPrivateKey } from '@smart-signer/lib/memo-crypto';
import { loadNativeMemoSigner } from '@smart-signer/lib/load-native-memo-signer';
import { OutdatedMetaMaskSnapError } from '@smart-signer/lib/metamask-snap-version';
import type { SignerTool } from '@smart-signer/lib/signer/get-signer';
import { LoginType } from '@smart-signer/types/common';
import { getAccount } from '@transaction/lib/hive-api';
import { useTranslation } from '@/wallet/i18n/client';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { NATIVE_MEMO_SIGNER_NAME } from '@/wallet/lib/native-memo-signer-name';
import { getLogger } from '@ui/lib/logging';
import {
  encryptMemoForRecipient,
  MemoKeyMismatchError,
  ServerMemoKeyUnavailableError,
  type MemoKeyRead
} from '@/wallet/lib/recipient-memo-key';
import { readServerMemoKey } from '@/wallet/lib/server-memo-key';

const logger = getLogger('app');

// The native-signer button's label for the login types that encrypt a MEMO
// themselves (see load-native-memo-signer.ts); the others use the WIF option.
const NATIVE_SIGNER_ENCRYPT_LABEL_KEY: Partial<Record<LoginType, string>> = {
  [LoginType.keychain]: 'transfers_page.encrypt_memo_with_keychain',
  [LoginType.peakvault]: 'transfers_page.encrypt_memo_with_peakvault',
  [LoginType.metamask]: 'transfers_page.encrypt_memo_with_metamask'
};

const readBrowserNodeMemoKey: MemoKeyRead = async (account) => (await getAccount(account))?.memo_key ?? null;

/** The memo `encrypt` makes for `toAccount`, to the memo key the server confirmed (see `encryptMemoForRecipient`). */
const encryptToConfirmedKey = (toAccount: string, memo: string, encrypt: (memoKey: string) => Promise<string>) =>
  encryptMemoForRecipient(toAccount, memo, {
    readFromBrowserNode: readBrowserNodeMemoKey,
    readFromServer: readServerMemoKey,
    encrypt
  });

/** The translation key of the message for a failed encryption, when it is not the generic one. */
function encryptErrorKey(error: unknown): string {
  if (error instanceof MemoKeyMismatchError) return 'transfers_page.encrypt_memo_key_mismatch';
  if (error instanceof ServerMemoKeyUnavailableError) return 'transfers_page.encrypt_memo_key_unavailable';
  return 'transfers_page.encrypt_memo_error';
}

interface EncryptMemoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fromAccount: string;
  toAccount: string;
  memo: string;
  onEncrypted: (encryptedMemo: string) => void;
}

const EncryptMemoDialog = ({
  open,
  onOpenChange,
  fromAccount,
  toAccount,
  memo,
  onEncrypted
}: EncryptMemoDialogProps) => {
  const { t } = useTranslation('common_wallet');
  const { user } = useUserClient();
  const [privateKey, setPrivateKey] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Loaded when the dialog opens: the signer modules pull in wax (DR-005).
  const [nativeSigner, setNativeSigner] = useState<SignerTool | null>(null);

  useEffect(() => {
    if (!open) return;
    let current = true;
    loadNativeMemoSigner(fromAccount, user.loginType)
      .then((signer) => {
        if (current) setNativeSigner(signer);
      })
      .catch((error) => logger.error(error, 'Error loading the native memo signer'));
    return () => {
      current = false;
    };
  }, [open, fromAccount, user.loginType]);

  useEffect(() => {
    if (!open) {
      setPrivateKey('');
      setError('');
    }
  }, [open]);

  const onEncryptWithPrivateKey = async () => {
    setLoading(true);
    setError('');
    try {
      onEncrypted(
        await encryptToConfirmedKey(toAccount, memo, (memoKey) =>
          encryptMemoWithPrivateKey(privateKey, memoKey, memo)
        )
      );
    } catch (error) {
      logger.error(error, 'Error encrypting memo with private key');
      setError(t(encryptErrorKey(error)));
    } finally {
      setLoading(false);
    }
  };

  const onEncryptWithNativeSigner = async () => {
    if (!nativeSigner) return;
    setLoading(true);
    setError('');
    try {
      // Keychain encrypts by account name: the key it used is only known from the memo it returns.
      onEncrypted(
        await encryptToConfirmedKey(toAccount, memo, (memoKey) =>
          nativeSigner.encryptData({ toAccount, toAccountMemoPublicKey: memoKey, memo })
        )
      );
    } catch (error) {
      logger.error(error, 'Error encrypting memo with native signer');
      setError(
        error instanceof OutdatedMetaMaskSnapError
          ? t('transfers_page.metamask_snap_outdated', {
              installed: error.installedVersion,
              required: error.requiredVersion
            })
          : t(encryptErrorKey(error))
      );
    } finally {
      setLoading(false);
    }
  };

  const nativeSignerLabelKey = NATIVE_SIGNER_ENCRYPT_LABEL_KEY[user.loginType];
  // Named only when its button is offered: a safe-storage session has no extension to mention.
  const offeredWalletName =
    nativeSigner && nativeSignerLabelKey ? NATIVE_MEMO_SIGNER_NAME[user.loginType] : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t('transfers_page.encrypt_memo_title')}</DialogTitle>
          <DialogDescription>
            {offeredWalletName
              ? t('transfers_page.encrypt_memo_description_with_wallet', { wallet: offeredWalletName })
              : t('transfers_page.encrypt_memo_description')}
          </DialogDescription>
        </DialogHeader>

        {user.loginType === LoginType.hiveauth && (
          <p className="text-sm text-muted-foreground" data-testid="memo-hiveauth-unsupported">
            {t('transfers_page.memo_hiveauth_unsupported')}
          </p>
        )}

        <div className="grid gap-4">
          <div>
            <Label htmlFor="encrypt-memo-plaintext">{t('transfers_page.encrypt_memo_plaintext')}</Label>
            <Input id="encrypt-memo-plaintext" disabled value={memo} />
          </div>
          <div>
            <Label htmlFor="encrypt-memo-private-key">{t('transfers_page.decode_memo_private_key')}</Label>
            <Input
              id="encrypt-memo-private-key"
              type="password"
              autoComplete="off"
              value={privateKey}
              onChange={(e) => setPrivateKey(e.target.value)}
            />
          </div>
          {error && <div className="text-sm text-destructive">{error}</div>}
        </div>

        <DialogFooter className="flex flex-row items-start gap-4 sm:flex-row-reverse sm:justify-start">
          <Button onClick={onEncryptWithPrivateKey} disabled={!privateKey || loading}>
            {t('transfers_page.encrypt_memo_with_private_key')}
          </Button>
          {nativeSigner && nativeSignerLabelKey && (
            <Button variant="ghost" onClick={onEncryptWithNativeSigner} disabled={loading}>
              {t(nativeSignerLabelKey)}
            </Button>
          )}
          <Button variant="link" onClick={() => onOpenChange(false)} disabled={loading}>
            {t('transfers_page.cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default EncryptMemoDialog;
