import { expect } from '@playwright/test';

// One cent, with room for floating-point error in the subtraction
const PAYOUT_TOLERANCE_DOLLARS = 0.011;

/** The dollars of a payout as the English page shows it: 1234.56 for "$1,234.56". Fails on any other text. */
export function parseShownPayout(payoutText: string): number {
  expect(payoutText).toMatch(/^\$[\d,]+\.\d{2}$/);
  return parseFloat(payoutText.slice(1).replace(/,/g, ''));
}

/** Expects the shown payout to be the API's within one cent: the app rounds a half cent up, `toFixed` may not. */
export function expectShownPayoutToMatch(payoutText: string, apiPayout: number): void {
  expect(
    Math.abs(parseShownPayout(payoutText) - apiPayout),
    `payout ${payoutText} vs API ${apiPayout}`
  ).toBeLessThanOrEqual(PAYOUT_TOLERANCE_DOLLARS);
}
