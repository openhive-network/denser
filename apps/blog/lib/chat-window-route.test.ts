import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { NextApiRequest, NextApiResponse } from 'next';
import type { User } from '@smart-signer/types/common';
import type { ChatWindowRouteSettings } from './chat-window-route.ts';

// Node resolves neither the tsconfig path aliases nor an extensionless import:
// point them at the packages' TypeScript source.
const ALIASES: Record<string, string> = {
  '@smart-signer/': '../../../packages/smart-signer/',
  '@hive/ui/': '../../../packages/ui/'
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const alias = Object.keys(ALIASES).find((prefix) => specifier.startsWith(prefix));
    if (!alias) return nextResolve(specifier, context);
    const source = new URL(`${ALIASES[alias]}${specifier.slice(alias.length)}.ts`, import.meta.url);
    return nextResolve(source.href, context);
  }
});

const { chatWindowHandler } = await import('./chat-window-route.ts');

const OWN_FRAME = { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' };
const SESSION_PAGE = 'https://chat.example.org/denser-session.html';

function signedIn(overrides: Partial<User> = {}): User {
  return {
    isLoggedIn: true,
    username: 'alice',
    avatarUrl: '',
    // Values of LoginType.keychain and KeyType.posting: the enums cannot load under type stripping
    loginType: 'keychain' as User['loginType'],
    keyType: 'posting' as User['keyType'],
    authenticateOnBackend: true,
    chatAuthToken: '',
    oauthConsent: {},
    strict: true,
    ...overrides
  };
}

/** Calls the route for `user` with `headers`; resolves to its status, where it sends the frame and the passes it made */
async function call({
  user = signedIn(),
  headers = OWN_FRAME,
  ...overrides
}: Partial<ChatWindowRouteSettings> & { user?: User | null; headers?: Record<string, string> } = {}) {
  const passes: string[] = [];
  const answered: { status: number; location?: string; cacheControl?: unknown } = { status: 0 };
  const res = {
    setHeader(name: string, value: unknown) {
      if (name === 'Cache-Control') answered.cacheControl = value;
    },
    status(code: number) {
      answered.status = code;
      return res;
    },
    json() {},
    redirect(code: number, location: string) {
      Object.assign(answered, { status: code, location });
    }
  };
  const handler = chatWindowHandler({
    enabled: true,
    chatUrl: 'https://chat.example.org',
    sessionUser: async () => user ?? undefined,
    hasKnownLoginType: ({ loginType }) => String(loginType) !== 'removed',
    mayOpenChat: async () => true,
    createPass: (username) => {
      passes.push(username);
      return `pass-of-${username}`;
    },
    ...overrides
  });
  await handler({ method: 'GET', headers } as unknown as NextApiRequest, res as unknown as NextApiResponse);
  assert.equal(answered.cacheControl, 'no-store');
  return { status: answered.status, location: answered.location, passes };
}

const REFUSED = { status: 302, location: `${SESSION_PAGE}#failed=yes`, passes: [] };

describe('chatWindowHandler', () => {
  it('sends a frame of this site on with a pass for the user the server signed in', async () => {
    assert.deepEqual(await call(), {
      status: 302,
      location: `${SESSION_PAGE}#user=alice&pass=pass-of-alice`,
      passes: ['alice']
    });
  });

  it('gives no pass to a script, another site or a tab of its own', async () => {
    const others: Record<string, string>[] = [
      { ...OWN_FRAME, 'sec-fetch-dest': 'empty' },
      { ...OWN_FRAME, 'sec-fetch-dest': 'object' },
      { ...OWN_FRAME, 'sec-fetch-dest': 'document' },
      { ...OWN_FRAME, 'sec-fetch-site': 'cross-site' },
      { ...OWN_FRAME, 'sec-fetch-site': 'same-site' },
      { ...OWN_FRAME, 'sec-fetch-site': 'none' },
      { 'sec-fetch-dest': 'iframe' }
    ];
    for (const headers of others) {
      assert.deepEqual(await call({ headers }), { status: 403, location: undefined, passes: [] }, JSON.stringify(headers));
    }
  });

  it('sends a browser that does not say what it loads the answer into on without a pass', async () => {
    assert.deepEqual(await call({ headers: {} }), REFUSED);
  });

  it('gives no pass without a user the server signed in with a method the app still has', async () => {
    const users = [
      null,
      signedIn({ authenticateOnBackend: false }),
      signedIn({ loginType: 'removed' as User['loginType'] })
    ];
    const mayOpenChat = async () => assert.fail('asked');
    for (const user of users) assert.deepEqual(await call({ user, mayOpenChat }), REFUSED, JSON.stringify(user));
  });

  it('gives no pass to a user the server may not sign in to the chat', async () => {
    const asked: string[] = [];
    const mayOpenChat = async ({ username }: User) => {
      asked.push(username);
      return false;
    };
    assert.deepEqual(await call({ mayOpenChat }), REFUSED);
    assert.deepEqual(asked, ['alice']);
  });

  it('is not there while the chat window is off', async () => {
    assert.deepEqual(await call({ enabled: false }), { status: 404, location: undefined, passes: [] });
  });
});
