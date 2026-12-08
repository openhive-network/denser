import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path alias nor an extensionless import: point `@ui/…` at the
// package's TypeScript source.
const UI_ALIAS = '@ui/';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(UI_ALIAS)) {
      const source = new URL(`../../../packages/ui/${specifier.slice(UI_ALIAS.length)}.ts`, import.meta.url);
      return nextResolve(source.href, context);
    }
    return nextResolve(specifier, context);
  }
});

const { estimatedAccountValueHbdSatoshis } = await import('./estimated-account-value.ts');

const hbd = (amount: string) => ({ amount, nai: '@@000000013', precision: 3 });
const hive = (amount: string) => ({ amount, nai: '@@000000021', precision: 3 });
const price = (base: string, quote: string) => ({ base: hbd(base), quote: hive(quote) });

describe('estimatedAccountValueHbdSatoshis', () => {
  it('prices HIVE at the market median, not the haircut floor of the current median', () => {
    const feedHistory = {
      current_median_history: price('600936290290', '18092432367510'),
      market_median_history: price('27', '1000')
    };
    // 2606.870 HIVE at 0.027 HBD is 70.385 HBD; with 127.891 HBD that is 198.276 HBD (198.28 USD),
    // where the current median's 0.0332 would give 214.478.
    assert.equal(estimatedAccountValueHbdSatoshis(2606870n, 127891n, feedHistory), 198276n);
  });

  it('gives the current median value when both medians are equal', () => {
    const median = price('250', '1000');
    const feedHistory = { current_median_history: median, market_median_history: median };
    assert.equal(estimatedAccountValueHbdSatoshis(4000n, 1000n, feedHistory), 2000n);
  });
});
