import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const CLIENT_ID = 'openhive_chat';

/** What the stand-in modules below read and record; they cannot import the test. */
interface Harness {
  user?: Record<string, unknown>;
  /** Whether the server may sign the session's user in to the chat */
  mayChat: boolean;
  tokenRequests: string[];
  saves: number;
}
const harness: Harness = { mayChat: true, tokenRequests: [], saves: 0 };
Object.assign(globalThis, { chatTokenTestHarness: harness });

function stub(source: string): string {
  return `data:text/javascript,${encodeURIComponent(`const h = globalThis.chatTokenTestHarness;\n${source}`)}`;
}

const STUBS: Record<string, string> = {
  next: stub('export const NextApiHandler = undefined;'),
  'iron-session': stub('export const getIronSession = async () => ({ user: h.user, save: async () => { h.saves += 1; } });'),
  '@smart-signer/lib/session': stub('export const sessionOptions = {};'),
  '@smart-signer/types/common': stub('export const User = undefined, IronSessionData = undefined;'),
  '@smart-signer/lib/csrf-protection': stub('export const checkCsrfHeader = () => true;'),
  '@hive/ui/lib/logging': stub('export const getLogger = () => ({ info() {}, warn() {}, error() {} });'),
  '@hive/ui/config/site': stub(
    `export const siteConfig = {
      chatProvider: 'rocketchat', openhiveChatIframeIntegrationEnable: true, openhiveChatClientId: '${CLIENT_ID}'
    };`
  ),
  '@smart-signer/lib/rocket-chat': stub(
    `export const getChatAuthToken = async (username) => {
      h.tokenRequests.push(username);
      return { success: true, data: { authToken: 'rc-token' } };
    };`
  ),
  '@smart-signer/lib/auth/accounts': stub('export const setSessionUser = (session, user) => { session.user = user; };'),
  '@smart-signer/lib/auth/chat-access': stub('export const mayOpenChat = async () => h.mayChat;')
};

// Under node's type stripping the `@smart-signer/` alias does not resolve
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (STUBS[specifier]) return { url: STUBS[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { getChatToken } = await import('./chat-token.ts');

/** The body the route answers; rejects with the error that refuses the request */
async function callChatToken(): Promise<unknown> {
  let answer: unknown;
  const res = {
    json(value: unknown) {
      answer = value;
    }
  };
  // @ts-expect-error - the handler reads nothing of the request but its session and only answers `json`
  await getChatToken({ headers: {} }, res);
  return answer;
}

describe('getChatToken', () => {
  beforeEach(() => {
    harness.user = { isLoggedIn: true, username: 'alice', oauthConsent: { [CLIENT_ID]: true } };
    harness.mayChat = true;
    harness.tokenRequests = [];
    harness.saves = 0;
  });

  it('gives a user who may chat and consented a token, kept in the session', async () => {
    assert.deepEqual(await callChatToken(), { ...harness.user, chatAuthToken: 'rc-token' });
    assert.deepEqual(harness.tokenRequests, ['alice']);
    assert.equal(harness.saves, 1);
  });

  it('answers 401 and mints no token for a user the server may not sign in to the chat', async () => {
    harness.mayChat = false;
    await assert.rejects(callChatToken(), { status: 401 });
    assert.deepEqual(harness.tokenRequests, []);
    assert.equal(harness.saves, 0);
  });

  it('answers 401 and mints no token without a user or their consent', async () => {
    harness.user = { ...harness.user, oauthConsent: {} };
    await assert.rejects(callChatToken(), { status: 401 });
    harness.user = undefined;
    await assert.rejects(callChatToken(), { status: 401 });
    assert.deepEqual(harness.tokenRequests, []);
  });
});
