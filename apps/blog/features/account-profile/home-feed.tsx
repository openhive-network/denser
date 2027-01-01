'use client';

import { useEffect } from 'react';
import { PostListSkeleton } from '@hive/ui';
import { useUserClient } from '@smart-signer/lib/auth/use-user-client';
import { endSignOutLeave, useIsLeavingOnSignOut } from '@/blog/features/tags-pages/sign-out-leave';
import { useTrendingOnSignOut } from '@/blog/features/tags-pages/use-trending-on-sign-out';
import PostsContent from './posts-content';

/** The My friends feed as the home page: unlike at its own URL, a sign-out takes the reader to Trending. */
const HomeFeed = () => {
  const { user, isHydrated } = useUserClient();
  const hasSignedOut = useTrendingOnSignOut(user.isLoggedIn, isHydrated);
  const isLeaving = useIsLeavingOnSignOut();
  useEffect(() => endSignOutLeave, []);
  if (hasSignedOut || isLeaving) return <PostListSkeleton count={5} />;
  return <PostsContent query="feed" />;
};

export default HomeFeed;
