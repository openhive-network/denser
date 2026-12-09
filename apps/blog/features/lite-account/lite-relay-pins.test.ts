import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const MAINNET = 'beeab0de00000000000000000000000000000000000000000000000000000000';
const TESTNET = '18dcf0a285365fc58b71f18b3d3fec954aa0c141c44e4e5cb4cf777b9eab274e';

// Stand in for the env-reading config modules with a deployment like the integration site's: only
// `REACT_APP_CHAIN_ID` set, no lite chain pin, the default lite_account app id.
const STUBS: Record<string, string> = {
  '@ui/config/public-vars': `export const configuredLiteChainId = undefined; export const configuredLiteAccountApp = 'lite_account';`,
  '@ui/config/site': `export const siteConfig = { chainId: '${MAINNET}' };`
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub !== undefined) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { pinnedLiteRelay } = await import('./lite-relay-pins.ts');

const info = (chainId: string, account = 'lite_account') =>
  ({ enabled: true, chain_id: chainId, apps: { account } }) as unknown as Parameters<typeof pinnedLiteRelay>[0];

describe('pinnedLiteRelay', () => {
  it('signs for the site\'s chain when the deployment sets only its chain id', () => {
    assert.deepEqual(pinnedLiteRelay(info(MAINNET)), {
      chainId: MAINNET,
      accountApp: 'lite_account',
      gateway: { chainId: MAINNET, accountApp: 'lite_account' }
    });
  });

  it('signs for the site\'s chain when the lite chain pin names the same one', () => {
    const relay = pinnedLiteRelay(info(TESTNET), { siteChainId: TESTNET.toUpperCase(), liteChainId: TESTNET, accountApp: 'lite_account_test' });
    assert.equal(relay?.chainId, TESTNET);
    assert.equal(relay?.accountApp, 'lite_account_test');
  });

  it('is off when the lite chain pin names another chain than the site\'s, whatever the gateway echoes', () => {
    for (const gatewayChain of [MAINNET, TESTNET]) {
      assert.equal(pinnedLiteRelay(info(gatewayChain), { siteChainId: TESTNET, liteChainId: MAINNET, accountApp: 'lite_account' }), null);
    }
  });
});
