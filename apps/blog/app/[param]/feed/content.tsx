'use client';

import { usePathname } from 'next/navigation';
import HomeFeed from '@/blog/features/account-profile/home-feed';
import PostsContent from '@/blog/features/account-profile/posts-content';

const query = 'feed';

// The proxy also serves this page at `/`, to a reader who chose it as their home page
const Content = () => (usePathname() === '/' ? <HomeFeed /> : <PostsContent query={query} />);

export default Content;
