import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';

const ISSUER = 'https://blog.test/oidc';
const CLIENT_ID = 'test-client';
const REDIRECT_URI = 'https://client.test/callback';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const siteConfig = {
  url: 'https://blog.test',
  oidcEnabled: true,
  oidcUrlPrefix: '/oidc',
  oidcInteractionUrlPrefix: '/interaction',
  oidcCookiesKeys: ['test-cookie-key'],
  oidcClients: JSON.stringify([
    { client_id: CLIENT_ID, client_secret: 'test-client-secret', redirect_uris: [REDIRECT_URI] }
  ]),
  oidcJwksKeys: JSON.stringify([{ ...privateKey.export({ format: 'jwk' }), use: 'sig', alg: 'RS256' }])
};

function moduleUrl(source: string): string {
  return `data:text/javascript,${encodeURIComponent(source)}`;
}

const STUBS: Record<string, string> = {
  '@ui/config/site': moduleUrl(`export const siteConfig = ${JSON.stringify(siteConfig)};`),
  '@hive/ui/lib/logging': moduleUrl('export const getLogger = () => ({ info() {}, error() {} });'),
  './get-hive-user-profile': moduleUrl('export const getHiveUserProfile = async () => ({});')
};

// Under node's type stripping the workspace aliases do not resolve
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (STUBS[specifier]) return { url: STUBS[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

let server: Server;
let origin: string;

/** Requests a path as the TLS-terminating proxy in front of the blog passes it on. */
function request(path: string): Promise<Response> {
  return fetch(`${origin}${path}`, {
    redirect: 'manual',
    headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'blog.test' }
  });
}

function authorizationPath(overrides: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: 'openid profile',
    state: 'test-state',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    ...overrides
  });
  return `/oidc/auth?${params}`;
}

before(async () => {
  const { oidc } = await import('./oidc.ts');
  assert.ok(oidc, 'the provider is created when it is enabled');
  server = createServer(oidc.callback());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server?.close();
});

describe('OIDC provider', () => {
  it('answers the discovery document with its endpoints under the public URL', async () => {
    const response = await request('/.well-known/openid-configuration');
    assert.equal(response.status, 200);
    const document = await response.json();
    assert.equal(document.issuer, ISSUER);
    assert.equal(document.authorization_endpoint, `${ISSUER}/auth`);
    assert.equal(document.token_endpoint, `${ISSUER}/token`);
    assert.equal(document.jwks_uri, `${ISSUER}/jwks`);
  });

  it("sends a registered client's authorization request to the login interaction page", async () => {
    const response = await request(authorizationPath());
    assert.equal(response.status, 303);
    assert.match(response.headers.get('location') ?? '', /^\/interaction\/[\w-]+\/login$/);
    const cookies = response.headers.getSetCookie().map((cookie) => cookie.split('=')[0]);
    assert.ok(cookies.includes('oidc_interaction'), `sets the interaction cookie, got ${cookies}`);
  });

  it('refuses a redirect URI the client did not register, without redirecting', async () => {
    const response = await request(authorizationPath({ redirect_uri: 'https://attacker.test/callback' }));
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('location'), null);
  });
});
