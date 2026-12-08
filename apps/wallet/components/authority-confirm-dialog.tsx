'use client';

import { useEffect, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@ui/components/alert-dialog';
import { Checkbox, Label } from '@ui/components';
import type { LoginType } from '@smart-signer/types/common';
import type { AuthorityConfirmation } from '@/wallet/lib/authority-changes';
import { useTranslation } from '@/wallet/i18n/client';
import KeyChangeFollowUp from './key-change-follow-up';
import AuthorityRoleSummary from './authority-role-summary';

interface AuthorityConfirmDialogProps {
  /** The change to confirm; the dialog is open while there is one */
  confirmation: AuthorityConfirmation | null;
  loginType: `${LoginType}`;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Shows an authority change as it will be signed, with each way it can lock the user out, and asks
 * to confirm it; a change that hands control to an account or raises the owner threshold also
 * takes a tick.
 */
const AuthorityConfirmDialog = ({ confirmation, loginType, onConfirm, onCancel }: AuthorityConfirmDialogProps) => {
  const { t } = useTranslation('common_wallet');
  const [acknowledged, setAcknowledged] = useState(false);
  useEffect(() => setAcknowledged(false), [confirmation]);

  const risks = confirmation?.risks ?? [];
  const roles = confirmation?.roles ?? [];
  const memoKey = confirmation?.memoKey;
  const needsAcknowledgement = confirmation?.needsAcknowledgement ?? false;
  const changed = roles.length > 0 || memoKey !== undefined;
  return (
    <AlertDialog open={confirmation !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid="authority-confirm-dialog" className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {risks.length ? t('authorities_page.lockout.title') : t('authorities_page.confirm.title')}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2 text-left">
              {risks.map((risk) =>
                risk === 'wallet_keys' ? (
                  <KeyChangeFollowUp key={risk} loginType={loginType} />
                ) : (
                  <p key={risk}>{t(`authorities_page.lockout.${risk}`)}</p>
                )
              )}
              {changed ? null : <p>{t('authorities_page.confirm.no_changes')}</p>}
              {roles.map((change) => (
                <AuthorityRoleSummary key={change.level} change={change} />
              ))}
              {memoKey === undefined ? null : (
                <section className="flex flex-col gap-1 border-t pt-2" data-testid="authority-summary-memo">
                  <h3 className="font-semibold text-foreground">{t('authorities_page.memo_key')}</h3>
                  <span className="font-mono text-xs [overflow-wrap:anywhere]">{memoKey}</span>
                </section>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {needsAcknowledgement ? (
          <div className="flex items-start gap-2">
            <Checkbox
              id="authority-acknowledge"
              checked={acknowledged}
              onCheckedChange={(checked) => setAcknowledged(checked === true)}
            />
            <Label htmlFor="authority-acknowledge" className="text-sm">
              {t('authorities_page.confirm.acknowledge')}
            </Label>
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>{t('authorities_page.cancel')}</AlertDialogCancel>
          {changed ? (
            <AlertDialogAction onClick={onConfirm} disabled={needsAcknowledgement && !acknowledged}>
              {risks.length ? t('authorities_page.lockout.confirm') : t('authorities_page.confirm.sign')}
            </AlertDialogAction>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default AuthorityConfirmDialog;
