import '@hive/tailwindcss-config/globals.css';
import * as Sentry from '@sentry/nextjs';
import { ReactNode } from 'react';
import { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { NONCE_HEADER, parseNonce } from '@hive/middleware/lib/csp';
import Script from 'next/script';
import { Providers } from './providers';
import ClientEffects from './client-effects';
import CondenserMigration from '../components/condenser-migration';
import { getEnvVersion } from '@ui/lib/env-version';
import { ImagesHostHints } from '@ui/components/images-host-hints';
import { ApiSetsBootstrap } from '@ui/components/api-sets-bootstrap';
import { StorageCleanup } from '@ui/components/storage-cleanup';
import { LocaleProvider } from '@ui/components/locale-context';
import { DEFAULT_SHARE_IMAGE_PATH } from '@ui/lib/share-image';
import { cookieName, resolveLocale } from '../i18n/settings';

// Get basePath from build-time environment
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

const SITE_DESC = 'Hive Wallet is an online wallet for managing Hive accounts.';

const metadata = {
  metadataBase: new URL(process.env.REACT_APP_SITE_DOMAIN || 'https://wallet.hive.blog'),
  title: {
    default: 'Hive Wallet',
    template: '%s - Hive Wallet'
  },
  description: SITE_DESC,
  icons: {
    icon: `${basePath}/favicon.ico`
  },
  openGraph: {
    type: 'website',
    siteName: 'Hive Wallet',
    title: 'Hive Wallet',
    description: SITE_DESC,
    images: [DEFAULT_SHARE_IMAGE_PATH]
  },
  twitter: {
    card: 'summary',
    site: '@hiveblocks',
    title: '#Hive',
    description: SITE_DESC,
    images: [DEFAULT_SHARE_IMAGE_PATH]
  }
} as const satisfies Metadata;

export function generateMetadata(): Metadata {
  if (!process.env.REACT_APP_SENTRY_DSN) {
    return metadata;
  }

  return {
    ...metadata,
    other: { ...Sentry.getTraceData() }
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Server-side locale and language handling
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get(cookieName)?.value);
  const isRTL = locale === 'ar';
  const nonce = parseNonce((await headers()).get(NONCE_HEADER));

  // Generate stable version hash for __ENV.js cache-busting
  // Only changes when REACT_APP_* env variables change
  const envVersion = getEnvVersion();

  return (
    // suppressHydrationWarning needed because browser extensions (like Hive Keychain)
    // inject scripts into the DOM, causing hydration mismatches
    <html lang={locale} dir={isRTL ? 'rtl' : 'ltr'} suppressHydrationWarning>
      <head>
        {/* Use plain script tag for guaranteed synchronous loading of env globals */}
        <script src={`${basePath}/__ENV.js?v=${envVersion}`} nonce={nonce} />
        <ImagesHostHints />
        <ApiSetsBootstrap nonce={nonce} />
      </head>
      <body className="bg-background-secondary" suppressHydrationWarning>
        {/* Google Sign-In - loaded lazily, only when the Google Drive feature is
            configured (CSP whitelists accounts.google.com under the same condition) */}
        {process.env.REACT_APP_GOOGLE_DRIVE_CLIENT_ID && (
          <Script
            src="https://accounts.google.com/gsi/client"
            strategy="lazyOnload"
            nonce={nonce}
          />
        )}
        <LocaleProvider locale={locale}>
          <Providers nonce={nonce}>
            <CondenserMigration />
            <StorageCleanup />
            <>{children}</>
          </Providers>
          <ClientEffects />
        </LocaleProvider>
      </body>
    </html>
  );
}
