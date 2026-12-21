import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path alias nor an extensionless import: point it at the source.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@ui/lib/account-recovery-url') {
      return nextResolve(new URL('../../../packages/ui/lib/account-recovery-url.ts', import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  }
});

const { accountRecoveryRedirect } = await import('./account-recovery-redirect.ts');

const TOOL = 'https://recovery.example/start/';
const RECOVERY_PATHS = ['/recovery_step_1', '/recover_account_step_1', '/recover_account_step_2'];

describe('accountRecoveryRedirect', () => {
  for (const path of RECOVERY_PATHS) {
    it(`sends ${path} to the configured tool`, () => {
      assert.equal(accountRecoveryRedirect(path, TOOL), TOOL);
    });

    for (const value of [undefined, '', 'http://recovery.example/', '/recovery']) {
      it(`gives ${path} no redirect with the setting ${JSON.stringify(value)}`, () => {
        assert.equal(accountRecoveryRedirect(path, value), null);
      });
    }
  }

  for (const path of ['/recover_account_step_3', '/recovery_step_1/x', '/Recovery_step_1', '/@alice/password', '/']) {
    it(`leaves ${path} alone`, () => {
      assert.equal(accountRecoveryRedirect(path, TOOL), null);
    });
  }
});
