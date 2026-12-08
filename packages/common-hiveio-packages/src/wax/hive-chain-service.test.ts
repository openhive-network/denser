import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const SITE_ENDPOINT = 'https://api.hive.blog';
const ALLOWED_NODE = 'https://api.syncad.com';
const PUBLIC_NODE = 'https://anyx.io';
const AUTO_RPC_ENDPOINT_KEY = 'auto-node-endpoint';

const moduleUrl = (source: string) => ({
  url: `data:text/javascript,${encodeURIComponent(source)}`,
  shortCircuit: true
});

// The deployment's settings, and stand-ins for the modules that do not load under node's type
// stripping (the pino logger, wax's extension types, the asset constants).
const STUBS: Record<string, string> = {
  '@hive/ui/config/site': `export const siteConfig = { endpoint: '${SITE_ENDPOINT}', chainId: 'test' };`,
  '@hive/ui/config/public-vars': `export const configuredAIDomain = '${SITE_ENDPOINT}';
export const configuredAllowedApiNodes = '${SITE_ENDPOINT} ${ALLOWED_NODE}';
export const configuredApiSetPreferences = undefined;`,
  '@hive/ui/lib/logging': 'const noop = () => {}; export const getLogger = () => ({ error: noop, warn: noop, info: noop });',
  '@hive/ui/lib/asset-constants': 'export const initializeAssetConstants = () => {};',
  './extended-hive.chain': 'export const ExtendedNodeApi = undefined; export const ExtendedRestApi = undefined;',
  './rest-api-definition': 'export const EXTENDED_REST_API_DEFINITION = {};'
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) return moduleUrl(stub);
    if (specifier === '@hive/ui/config/api-sets') {
      return nextResolve(new URL('../../../ui/config/api-sets.ts', import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  }
});

class MemoryStorage {
  private readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

let sessionStorage: MemoryStorage;
beforeEach(() => {
  sessionStorage = new MemoryStorage();
  Reflect.set(globalThis, 'window', { sessionStorage, localStorage: new MemoryStorage() });
});

const { getApiEndpoints, setAutoRpcEndpoint } = await import('./hive-chain-service.ts');

describe("the browser session's automatic node switch", () => {
  it("switches to an operator API node for the session", () => {
    assert.equal(setAutoRpcEndpoint(ALLOWED_NODE), true);
    assert.deepEqual(JSON.parse(sessionStorage.getItem(AUTO_RPC_ENDPOINT_KEY) ?? 'null'), {
      replaced: SITE_ENDPOINT,
      node: ALLOWED_NODE
    });
    assert.equal(getApiEndpoints().apiEndpoint, ALLOWED_NODE);
  });

  it('refuses a public catalog node the operator does not list, keeping the configured node', () => {
    assert.equal(setAutoRpcEndpoint(PUBLIC_NODE), false);
    assert.equal(sessionStorage.getItem(AUTO_RPC_ENDPOINT_KEY), null);
    assert.equal(getApiEndpoints().apiEndpoint, SITE_ENDPOINT);
  });

  it('drops a stored switch to a public node, so the session goes back to the configured node', () => {
    sessionStorage.setItem(AUTO_RPC_ENDPOINT_KEY, JSON.stringify({ replaced: SITE_ENDPOINT, node: PUBLIC_NODE }));
    assert.equal(getApiEndpoints().apiEndpoint, SITE_ENDPOINT);
    assert.equal(sessionStorage.getItem(AUTO_RPC_ENDPOINT_KEY), null);
  });
});
