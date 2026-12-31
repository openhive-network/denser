'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { FC, PropsWithChildren, useEffect, useMemo } from 'react';
import { useTheme } from 'next-themes';
import { SignerProviderClient } from '@smart-signer/components/signer-provider-client';
import { LazyGoogleOAuthRedirectHandler } from '@smart-signer/components/lazy-google-oauth-redirect-handler';
import { isLoginTypeOffered } from '@smart-signer/lib/auth/known-login-type';
import { takeMasterPassword } from '@smart-signer/lib/master-password-policy';
import { LoginType } from '@smart-signer/types/common';
import { siteConfig } from '@ui/config/site';
import { getQueryClient } from '@/wallet/lib/react-query';
import { ThemeProvider } from '@/wallet/components/theme-provider';
import SiteHeader from '@/wallet/components/site-header';
import { ModalContainer } from '@smart-signer/components/modal-container';
import { Toaster } from '@ui/components/toaster';
import { BroadcastSettlementToasts } from '@smart-signer/components/broadcast-settlement-toasts';
import { OfflineNotice } from '@ui/components/offline-notice';
import { TailwindIndicator } from '@/wallet/components/tailwind-indicator';

// Importing the module initializes i18next for client components; it must happen before any
// component calls useTranslation
import { useTranslation } from '@/wallet/i18n/client';

// Before any sign-in form or key prompt: the wallet takes the master password for the active key
takeMasterPassword();

// As the sign-in form's check (methods.tsx), without the Drive signer's module, which loads wax
const isGoogleSignInOffered = () => isLoginTypeOffered(LoginType.google) && !!siteConfig.googleDrive.clientId;

/** `nonce`: this response's CSP nonce, for the theme's inline init script */
export const Providers: FC<PropsWithChildren<{ nonce?: string }>> = ({ children, nonce }) => {
  const queryClient = useMemo(() => getQueryClient(), []);
  const { t } = useTranslation('common_wallet');

  return (
    <QueryClientProvider client={queryClient}>
      <SignerProviderClient>
        {isGoogleSignInOffered() ? (
          <LazyGoogleOAuthRedirectHandler
            authenticateOnBackend={siteConfig.loginAuthenticateOnBackend}
            loadingText={t('login_form.completing_google_auth')}
          />
        ) : null}
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem nonce={nonce}>
          <ThemeColorMeta />
          <div className="relative flex min-h-screen flex-col">
            <SiteHeader />
            <div className="flex-1">{children}</div>
          </div>
        </ThemeProvider>
      </SignerProviderClient>
      <ModalContainer />
      <Toaster
        label={t('global.notifications_region')}
        announcementLabel={t('global.toast_announcement')}
        closeLabel={t('global.close')}
      />
      <BroadcastSettlementToasts />
      <OfflineNotice message={t('global.offline_notice')} />
      <ReactQueryDevtools initialIsOpen={false} />
      <TailwindIndicator />
    </QueryClientProvider>
  );
};

/**
 * Sets the theme-color meta tag based on current theme.
 * Extracted to avoid useTheme() at the Providers level (before ThemeProvider).
 * Uses useEffect to update the meta tag in App Router (next/head doesn't work in App Router).
 */
function ThemeColorMeta() {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    const themeColor = resolvedTheme === 'dark' ? '#030711' : '#ffffff';
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', themeColor);
  }, [resolvedTheme]);

  return null;
}
