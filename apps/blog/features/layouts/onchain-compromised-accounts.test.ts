import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path alias nor strips types from a .tsx file: point `@ui/…` at the
// package's TypeScript source, and load the component (which holds no JSX) as TypeScript.
const UI_ALIAS = '@ui/';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!specifier.startsWith(UI_ALIAS)) return nextResolve(specifier, context);
    const source = new URL(`../../../../packages/ui/${specifier.slice(UI_ALIAS.length)}.ts`, import.meta.url);
    return nextResolve(source.href, context);
  },
  load(url, context, nextLoad) {
    if (!url.endsWith('/onchain-compromised-accounts.tsx')) return nextLoad(url, context);
    return { ...nextLoad(url, { ...context, format: 'module' }), format: 'module-typescript' };
  }
});

const { default: OnChainCompromisedAccounts } = await import('./onchain-compromised-accounts.tsx');
const { isCompromisedAccount, setOnChainCompromisedAccounts } = await import(
  '../../../../packages/ui/config/lists/compromised-accounts.ts'
);

describe('OnChainCompromisedAccounts', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'window');
    setOnChainCompromisedAccounts([]);
  });

  it('leaves the server set, which only the refresh writes, unchanged when rendered on the server', () => {
    setOnChainCompromisedAccounts(['fresh-refresh']);
    assert.equal(OnChainCompromisedAccounts({ names: ['stale-render'] }), null);
    assert.equal(isCompromisedAccount('fresh-refresh'), true);
    assert.equal(isCompromisedAccount('stale-render'), false);
  });

  it('seeds the browser copy with the names the server render used', () => {
    Reflect.set(globalThis, 'window', globalThis);
    setOnChainCompromisedAccounts([]);
    assert.equal(OnChainCompromisedAccounts({ names: ['from-layout'] }), null);
    assert.equal(isCompromisedAccount('from-layout'), true);
  });
});
