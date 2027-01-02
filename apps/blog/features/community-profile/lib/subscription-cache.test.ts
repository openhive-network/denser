import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import { applySubscription } from './subscription-cache.ts';

const COMMUNITY = 'hive-200001';
const USERNAME = 'alice';
const QUERY_KEY = ['community', COMMUNITY, USERNAME];

describe('applySubscription', () => {
  for (const subscribed of [true, false]) {
    it(`keeps the viewer's role and title when ${subscribed ? 'subscribing' : 'unsubscribing'}`, () => {
      const queryClient = new QueryClient();
      queryClient.setQueryData(QUERY_KEY, {
        name: COMMUNITY,
        context: { subscribed: !subscribed, role: 'member', title: 'Writer' }
      });

      applySubscription(queryClient, { community: COMMUNITY, username: USERNAME }, subscribed, (list) => list);

      assert.deepEqual(queryClient.getQueryData(QUERY_KEY), {
        name: COMMUNITY,
        context: { subscribed, role: 'member', title: 'Writer', _temporary: true }
      });
      queryClient.clear();
    });
  }
});
