import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { toBroadcastBeneficiaries, beneficiaryPercent } = await import('./broadcast-beneficiaries.ts');

describe('toBroadcastBeneficiaries', () => {
  it('lists nothing without beneficiaries', () => {
    assert.deepEqual(toBroadcastBeneficiaries(undefined), []);
    assert.deepEqual(toBroadcastBeneficiaries([]), []);
  });

  it('turns percent into basis points and sorts by account', () => {
    assert.deepEqual(
      toBroadcastBeneficiaries([
        { account: 'guest4test3', weight: '10' },
        { account: 'guest4test2', weight: '5' }
      ]),
      [
        { account: 'guest4test2', weight: 500 },
        { account: 'guest4test3', weight: 1000 }
      ]
    );
  });

  it('drops rows the broadcast would not carry: zero, negative or unparsable shares', () => {
    assert.deepEqual(
      toBroadcastBeneficiaries([
        { account: 'zero', weight: '0' },
        { account: 'negative', weight: '-5' },
        { account: 'empty', weight: '' },
        { account: 'text', weight: 'ten' },
        { account: 'kept', weight: '25' }
      ]),
      [{ account: 'kept', weight: 2500 }]
    );
  });
});

describe('beneficiaryPercent', () => {
  it('reads basis points back as the percent shown', () => {
    assert.equal(beneficiaryPercent({ account: 'a', weight: 1000 }), 10);
    assert.equal(beneficiaryPercent({ account: 'a', weight: 250 }), 2.5);
  });
});
