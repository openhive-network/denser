import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  chatAppUrl,
  matrixClientOrigins,
  matrixFrameOrigins,
  matrixSessionPageUrl,
  resolveChatProvider,
  resolveMatrixChatConfig,
  rocketChatSessionPageUrl
} from './chat.ts';

const ROCKET_CHAT_URL = 'https://openhive.chat';

const readFrom =
  (values: Record<string, string>) =>
  (key: string): string | undefined =>
    values[key];

const MATRIX = resolveMatrixChatConfig(
  readFrom({
    MATRIX_ELEMENT_URL: 'https://chat.example.org/',
    MATRIX_HOMESERVER_URL: 'https://matrix.example.org/'
  })
);
const MATRIX_ELEMENT: typeof MATRIX = { ...MATRIX, client: 'element' };

describe('resolveChatProvider', () => {
  it('keeps Rocket.Chat unless Matrix is asked for', () => {
    assert.equal(resolveChatProvider(undefined), 'rocketchat');
    assert.equal(resolveChatProvider(''), 'rocketchat');
    assert.equal(resolveChatProvider('rocketchat'), 'rocketchat');
    assert.equal(resolveChatProvider('slack'), 'rocketchat');
  });

  it('selects Matrix for "matrix", in any case', () => {
    assert.equal(resolveChatProvider('matrix'), 'matrix');
    assert.equal(resolveChatProvider(' Matrix '), 'matrix');
  });
});

describe('resolveMatrixChatConfig', () => {
  it('drops trailing slashes, takes the server name from the homeserver host, and defaults the IdP', () => {
    assert.deepEqual(MATRIX, {
      elementUrl: 'https://chat.example.org',
      homeserverUrl: 'https://matrix.example.org',
      serverName: 'matrix.example.org',
      idpId: 'oidc-denser',
      defaultRoom: '#general:matrix.example.org',
      preload: 'idle',
      client: 'native'
    });
  });

  it('uses an explicit server name and IdP id, and the general room of that server', () => {
    const matrix = resolveMatrixChatConfig(
      readFrom({
        MATRIX_HOMESERVER_URL: 'https://matrix.example.org',
        MATRIX_SERVER_NAME: 'example.org',
        MATRIX_IDP_ID: 'oidc-hive'
      })
    );
    assert.equal(matrix.serverName, 'example.org');
    assert.equal(matrix.idpId, 'oidc-hive');
    assert.equal(matrix.defaultRoom, '#general:example.org');
  });

  it('uses an explicit default room', () => {
    const matrix = resolveMatrixChatConfig(
      readFrom({ MATRIX_HOMESERVER_URL: 'https://matrix.example.org', MATRIX_DEFAULT_ROOM: ' #lobby:example.org ' })
    );
    assert.equal(matrix.defaultRoom, '#lobby:example.org');
  });

  it('leaves everything but the IdP empty when nothing is configured', () => {
    assert.deepEqual(resolveMatrixChatConfig(readFrom({})), {
      elementUrl: '',
      homeserverUrl: '',
      serverName: '',
      idpId: 'oidc-denser',
      defaultRoom: '',
      preload: 'idle',
      client: 'native'
    });
  });

  it('reads when Element is preloaded, in any case', () => {
    const preloadOf = (value: string) => resolveMatrixChatConfig(readFrom({ MATRIX_CHAT_PRELOAD: value })).preload;
    assert.equal(preloadOf('idle'), 'idle');
    assert.equal(preloadOf(' Intent '), 'intent');
    assert.equal(preloadOf('OFF'), 'off');
  });

  it('preloads on idle for an empty or unknown setting', () => {
    for (const value of ['', ' ', 'always', 'no', 'intent,off']) {
      assert.equal(resolveMatrixChatConfig(readFrom({ MATRIX_CHAT_PRELOAD: value })).preload, 'idle', value);
    }
  });

  it('keeps Element only for "element", in any case, and the native client otherwise', () => {
    const clientOf = (value: string) => resolveMatrixChatConfig(readFrom({ MATRIX_CHAT_CLIENT: value })).client;
    assert.equal(clientOf('element'), 'element');
    assert.equal(clientOf(' Element '), 'element');
    for (const value of ['', 'native', 'NATIVE', 'iframe', 'element,native']) {
      assert.equal(clientOf(value), 'native', value);
    }
  });
});

describe('matrixSessionPageUrl', () => {
  it("starts at Element's session page with the expected Matrix user, the IdP and the room to open", () => {
    const url = new URL(matrixSessionPageUrl(MATRIX, 'alice'));
    assert.equal(url.origin + url.pathname, 'https://chat.example.org/denser-session.html');
    assert.equal(url.searchParams.get('user'), '@alice:matrix.example.org');
    assert.equal(url.searchParams.get('idp'), 'oidc-denser');
    assert.equal(url.searchParams.get('room'), '#general:matrix.example.org');
  });

  it('names no room when none is configured', () => {
    const url = new URL(matrixSessionPageUrl({ ...MATRIX, defaultRoom: '' }, 'alice'));
    assert.equal(url.searchParams.has('room'), false);
  });

  it("passes denser's resolved theme", () => {
    assert.equal(new URL(matrixSessionPageUrl(MATRIX, 'alice', 'dark')).searchParams.get('theme'), 'dark');
    assert.equal(new URL(matrixSessionPageUrl(MATRIX, 'alice', 'light')).searchParams.get('theme'), 'light');
  });

  it('names no theme when none is known, or for anything but light and dark', () => {
    for (const theme of [undefined, '', 'system', 'Dark', 'dark&user=@mallory:matrix.example.org']) {
      assert.equal(new URL(matrixSessionPageUrl(MATRIX, 'alice', theme)).searchParams.has('theme'), false, theme);
    }
  });

  it('names the parent origin the session page takes a login token from, when given', () => {
    const parentOf = (parentOrigin?: string) =>
      new URL(matrixSessionPageUrl(MATRIX, 'alice', 'dark', parentOrigin)).searchParams.get('parent');
    assert.equal(parentOf('https://denser.example.org'), 'https://denser.example.org');
    assert.equal(parentOf(undefined), null);
    assert.equal(parentOf(''), null);
  });

  it('names no user for ending the session only', () => {
    assert.equal(matrixSessionPageUrl(MATRIX), 'https://chat.example.org/denser-session.html');
    assert.equal(matrixSessionPageUrl(MATRIX, undefined, 'dark'), 'https://chat.example.org/denser-session.html');
    assert.equal(
      matrixSessionPageUrl(MATRIX, undefined, 'dark', 'https://denser.example.org'),
      'https://chat.example.org/denser-session.html'
    );
  });
});

describe('chat app URL and frame origin', () => {
  it('point at Element in Matrix mode', () => {
    assert.equal(chatAppUrl('matrix', MATRIX, ROCKET_CHAT_URL), 'https://chat.example.org');
    assert.deepEqual(matrixFrameOrigins('matrix', MATRIX_ELEMENT), [
      'https://chat.example.org',
      'https://matrix.example.org'
    ]);
  });

  it('list one origin when Element and the homeserver share it', () => {
    const shared = resolveMatrixChatConfig(
      readFrom({
        MATRIX_ELEMENT_URL: 'https://example.org/element/',
        MATRIX_HOMESERVER_URL: 'https://example.org',
        MATRIX_CHAT_CLIENT: 'element'
      })
    );
    assert.deepEqual(matrixFrameOrigins('matrix', shared), ['https://example.org']);
  });

  it('keep Rocket.Chat in Rocket.Chat mode, and when Matrix has no Element URL', () => {
    assert.equal(chatAppUrl('rocketchat', MATRIX, ROCKET_CHAT_URL), ROCKET_CHAT_URL);
    assert.deepEqual(matrixFrameOrigins('rocketchat', MATRIX_ELEMENT), []);
    const noElement = resolveMatrixChatConfig(readFrom({ MATRIX_CHAT_CLIENT: 'element' }));
    assert.equal(chatAppUrl('matrix', noElement, ROCKET_CHAT_URL), ROCKET_CHAT_URL);
    assert.deepEqual(matrixFrameOrigins('matrix', noElement), []);
  });

  it('frame nothing for the native client, which reaches the homeserver from the page instead', () => {
    assert.deepEqual(matrixFrameOrigins('matrix', MATRIX), []);
    assert.deepEqual(matrixClientOrigins('matrix', MATRIX), ['https://matrix.example.org']);
  });

  it('reach no homeserver from the page for Element, Rocket.Chat or a homeserver URL that does not parse', () => {
    assert.deepEqual(matrixClientOrigins('matrix', MATRIX_ELEMENT), []);
    assert.deepEqual(matrixClientOrigins('rocketchat', MATRIX), []);
    assert.deepEqual(matrixClientOrigins('matrix', { ...MATRIX, homeserverUrl: '' }), []);
  });
});

describe('rocketChatSessionPageUrl', () => {
  it("puts what the session page is to do in the fragment, which goes to no server", () => {
    const requestOf = (address: string) => {
      const url = new URL(address);
      assert.equal(url.href.replace(url.hash, ''), 'https://chat.example.org/denser-session.html');
      return Object.fromEntries(new URLSearchParams(url.hash.slice(1)));
    };
    const signIn = { user: 'alice.b-c', pass: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.c2ln_-' };
    assert.deepEqual(requestOf(rocketChatSessionPageUrl('https://chat.example.org', signIn)), signIn);
    assert.deepEqual(requestOf(rocketChatSessionPageUrl('https://chat.example.org/', { end: 'alice' })), { end: 'alice' });
  });
});
