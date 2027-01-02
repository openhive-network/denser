import '@hive/tailwindcss-config/globals.css';
import * as Sentry from '@sentry/nextjs';
import { ReactNode, Suspense } from 'react';
import { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { NONCE_HEADER, parseNonce } from '@hive/middleware/lib/csp';
import MainBar from '../features/layouts/site-header/main-bar';
import ChatWidget from '@/blog/components/chat-widget';
import ClientEffects from '../features/layouts/site-header/client-effects';
import { Providers } from '../features/layouts/providers';
import { StorageCleanup } from '@ui/components/storage-cleanup';
import CondenserMigration from '../components/condenser-migration';
import { HomePageSync } from '../components/home-page-sync';
import { getEnvVersion } from '@ui/lib/env-version';
import { ImagesHostHints } from '@ui/components/images-host-hints';
import { ApiSetsBootstrap } from '@ui/components/api-sets-bootstrap';
import { LocaleProvider } from '@ui/components/locale-context';
import { cookieName, resolveLocale } from '../i18n/settings';
import { JsonLd } from '../components/json-ld';
import { INDEX_ROBOTS } from '../lib/seo-robots';
import { SITE_URL } from '../lib/site-url';
import { DEFAULT_SHARE_IMAGE_PATH } from '@ui/lib/share-image';
import { websiteJsonLd } from '../lib/structured-data';
import LiteApiSeed from '../features/lite-account/lite-api-seed';
import { isLiteEnabled } from '@ui/config/lite';
import { getOnChainCompromisedAccounts } from '../lib/onchain-compromised-accounts';
import OnChainCompromisedAccounts from '../features/layouts/onchain-compromised-accounts';
// Installs the read deadline of every server render before any page reads (see there).
import '../lib/render-deadline';

// Get basePath from build-time environment
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

const SITE_DESC =
  'Communities without borders. A social network owned and operated by its users, powered by Hive.';

const metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Hive',
    template: '%s - Hive'
  },
  description: SITE_DESC,
  robots: INDEX_ROBOTS,
  icons: {
    icon: `${basePath}/favicon.ico`
  },
  openGraph: {
    type: 'website',
    siteName: 'Hive',
    title: 'Hive',
    description: SITE_DESC,
    images: [DEFAULT_SHARE_IMAGE_PATH]
  },
  twitter: {
    card: 'summary',
    site: '@hiveblocks',
    title: '#Hive.io',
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
  // @hive.blog's blacklist, the same for the server render and the browser (cached on the server).
  const onChainCompromisedAccounts = await getOnChainCompromisedAccounts();

  return (
    <html
      lang={locale}
      dir={isRTL ? 'rtl' : 'ltr'}
      data-lite={isLiteEnabled() ? undefined : 'off'}
      suppressHydrationWarning
    >
      <head>
        {/* Use plain script tag for guaranteed synchronous loading of env globals */}
        <script src={`${basePath}/__ENV.js?v=${envVersion}`} nonce={nonce} />
        <ImagesHostHints />
        <ApiSetsBootstrap nonce={nonce} />
      </head>
      <body className="bg-background-secondary">
        <OnChainCompromisedAccounts names={onChainCompromisedAccounts} />
        <JsonLd data={websiteJsonLd()} />
        <Suspense fallback={null}>
          <LiteApiSeed />
        </Suspense>
        <LocaleProvider locale={locale}>
          <div className="min-h-screen">
            <Providers nonce={nonce}>
              <>
                <StorageCleanup />
                <CondenserMigration />
                <HomePageSync />
                <MainBar />
                {/* Next after the header in the Tab order, wherever it shows, not after every post */}
                <ChatWidget />
                <main className="mx-auto">{children}</main>
              </>
            </Providers>
          </div>
          <ClientEffects />
        </LocaleProvider>
      </body>
    </html>
  );
}
