import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path alias nor an extensionless import: point `@ui/…` at the
// package's TypeScript source and give the package's relative imports their `.ts`.
const UI_ALIAS = '@ui/';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(UI_ALIAS)) {
      const source = new URL(`../../../../../packages/ui/${specifier.slice(UI_ALIAS.length)}.ts`, import.meta.url);
      return nextResolve(source.href, context);
    }
    const inUi = context.parentURL?.includes('/packages/ui/');
    if (inUi && specifier.startsWith('./') && !specifier.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context);
    return nextResolve(specifier, context);
  }
});

const { formatVoteReward } = await import('./vote-reward.ts');
const { formatDollars } = await import('@ui/lib/locale-format');

describe('formatVoteReward', () => {
  it('shows a vote under $0.0001, a dust vote and a larger vote with 2 decimals in en', () => {
    assert.deepEqual(
      [0.00005, 0.003, 1.234].map((reward) => formatVoteReward(reward, 'en')),
      ['$0.00', '$0.00', '$1.23']
    );
  });

  it('shows a negative vote under $0.0001 as $0.00, not -$0.00', () => {
    assert.equal(formatVoteReward(-0.00005, 'en'), '$0.00');
  });

  it('formats every vote in ar the way formatDollars does, with 2 decimals', () => {
    const zero = formatDollars(0, 'ar');
    assert.deepEqual(
      [0.00005, 0.003, 1.234].map((reward) => formatVoteReward(reward, 'ar')),
      [zero, zero, formatDollars(1.23, 'ar')]
    );
    assert.notEqual(zero, formatDollars(0, 'ar', 0));
  });
});
