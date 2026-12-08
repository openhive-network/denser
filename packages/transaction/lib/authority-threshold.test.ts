import { describe, it } from 'mocha';
import { expect } from 'chai';
import { roleWithThresholdBelowOne, type ThresholdRole } from './authority-threshold';
import type { PasswordChangeRole } from './password-change';

const roles =
  (changes: Partial<Record<PasswordChangeRole, number>>) =>
  (level: PasswordChangeRole): ThresholdRole => {
    const threshold = changes[level];
    return threshold === undefined
      ? { changed: false, value: { weight_threshold: 1 } }
      : { changed: true, value: { weight_threshold: threshold } };
  };

describe('roleWithThresholdBelowOne', () => {
  it('passes changed roles with a threshold of 1 or more', () => {
    expect(roleWithThresholdBelowOne(roles({ owner: 1, active: 2, posting: 4294967295 }))).to.equal(null);
  });

  it('names a changed role whose threshold is below 1 or not a number', () => {
    expect(roleWithThresholdBelowOne(roles({ active: 0 }))).to.equal('active');
    expect(roleWithThresholdBelowOne(roles({ posting: 0.5 }))).to.equal('posting');
    expect(roleWithThresholdBelowOne(roles({ owner: -1 }))).to.equal('owner');
    expect(roleWithThresholdBelowOne(roles({ owner: Number.NaN }))).to.equal('owner');
  });

  it('leaves an unchanged role alone, whatever the node answered', () => {
    const unchangedLow = (level: PasswordChangeRole): ThresholdRole => ({
      changed: level === 'posting',
      value: { weight_threshold: level === 'posting' ? 1 : 0 }
    });
    expect(roleWithThresholdBelowOne(unchangedLow)).to.equal(null);
  });
});
