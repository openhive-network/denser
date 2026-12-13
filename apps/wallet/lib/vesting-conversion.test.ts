import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { VestingTotalsRead } from './vesting-conversion.ts';

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

// Under node's type stripping the `@ui/` alias does not resolve, and asset-constants' enum does not
// strip: it is stood in by the protocol's HIVE and VESTS.
const MODULES: Record<string, string> = {
  '@ui/lib/asset-constants': stub(
    `const ASSETS = { HIVE: { precision: 3, nai: '@@000000021' }, VESTS: { precision: 6, nai: '@@000000037' } };
    export const getNai = (token) => ASSETS[token].nai;
    export const getPrecision = (token) => ASSETS[token].precision;
    export const createNaiAsset = (token, satoshis) => ({ amount: satoshis.toString(), ...ASSETS[token] });`
  ),
  '@ui/lib/asset-math': new URL('../../../packages/ui/lib/asset-math.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (MODULES[specifier]) return { url: MODULES[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { confirmVestingAmount, hpToVests, VestingConversionUnavailableError } = await import('./vesting-conversion.ts');

const hive = (amount: string) => ({ amount, precision: 3, nai: '@@000000021' });
const vests = (amount: string) => ({ amount, precision: 6, nai: '@@000000037' });

/** 180,000,000.000 HIVE for 330,000,000,000.000000 VESTS: 3 HP is 5,500 VESTS. */
const OPERATOR_TOTALS = {
  total_vesting_fund_hive: hive('180000000000'),
  total_vesting_shares: vests('330000000000000000')
};

const answers =
  (totals: unknown): VestingTotalsRead =>
  async () =>
    totals;

describe('hpToVests', () => {
  it('converts HP into the VESTS the chain gives for it at the totals', () => {
    assert.deepEqual(hpToVests('3', OPERATOR_TOTALS), vests('5500000000'));
    assert.deepEqual(hpToVests('10', OPERATOR_TOTALS), vests('18333333333'));
    assert.deepEqual(hpToVests('0.001', OPERATOR_TOTALS), vests('1833333'));
  });

  it('gives 50 times the VESTS when the fund is divided by 50', () => {
    const lowered = { ...OPERATOR_TOTALS, total_vesting_fund_hive: hive('3600000000') };
    assert.deepEqual(hpToVests('3', lowered), vests('275000000000'));
  });

  it('refuses totals that cannot convert HP into VESTS', () => {
    for (const totals of [
      { ...OPERATOR_TOTALS, total_vesting_fund_hive: hive('0') },
      { ...OPERATOR_TOTALS, total_vesting_fund_hive: vests('180000000000') },
      { ...OPERATOR_TOTALS, total_vesting_shares: hive('330000000000000000') },
      { ...OPERATOR_TOTALS, total_vesting_shares: vests('-1') },
      { ...OPERATOR_TOTALS, total_vesting_shares: vests('1.5') },
      { total_vesting_fund_hive: hive('180000000000') },
      null,
      'totals'
    ]) {
      assert.throws(
        () => hpToVests('3', totals),
        VestingConversionUnavailableError,
        JSON.stringify(totals)
      );
    }
  });
});

describe('confirmVestingAmount', () => {
  it('confirms the typed HP with the VESTS at the totals read, reading them anew each time', async () => {
    let reads = 0;
    const readTotals: VestingTotalsRead = async () => {
      reads++;
      return OPERATOR_TOTALS;
    };
    assert.deepEqual(await confirmVestingAmount('3', readTotals), { hp: '3', vests: vests('5500000000') });
    assert.deepEqual(await confirmVestingAmount('10', readTotals), { hp: '10', vests: vests('18333333333') });
    assert.equal(reads, 2);
  });

  it('confirms nothing when the totals cannot be read, keeping the read failure as its cause', async () => {
    const failure = new Error('503');
    const refusal = await confirmVestingAmount('3', async () => {
      throw failure;
    }).catch((error: unknown) => error);
    assert.ok(refusal instanceof VestingConversionUnavailableError);
    assert.equal(refusal.cause, failure);
  });

  it('confirms nothing when the totals read are unusable', async () => {
    await assert.rejects(confirmVestingAmount('3', answers({})), VestingConversionUnavailableError);
    await assert.rejects(confirmVestingAmount('3', answers(null)), VestingConversionUnavailableError);
  });
});
