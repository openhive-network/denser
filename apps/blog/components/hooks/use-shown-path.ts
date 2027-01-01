'use client';

import { usePathname, useSelectedLayoutSegments } from 'next/navigation';
import { TRENDING_PATH } from '@/blog/lib/home-page';

const isRouteGroup = (segment: string) => segment.startsWith('(');

/**
 * `usePathname()`, but at `/` the path of the feed shown there: the proxy rewrites `/` to it, which
 * the URL does not tell and the rendered route does. Call it from the root layout or a layout above
 * the feed's own segments.
 */
export function useShownPath(): string | null {
  const pathname = usePathname();
  const segments = useSelectedLayoutSegments();
  if (pathname !== '/') return pathname;
  const route = (segments ?? []).filter((segment) => !isRouteGroup(segment));
  return route.length > 0 ? `/${route.join('/')}`.replace(/^\/%40/, '/@') : TRENDING_PATH;
}
