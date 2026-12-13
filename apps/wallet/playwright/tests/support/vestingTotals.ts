import { expect, type Locator, type Page } from '@playwright/test';
import { FIXTURE_API_PORT } from './apiStub';

/** The divisor the browser's `total_vesting_fund_hive` is lowered by in `lowerBrowserVestingFund`. */
const BROWSER_FUND_DIVISOR = 50n;

/** What the power down and delegate dialogs say when the wallet's server cannot answer the vesting totals. */
export const VESTING_CONVERSION_UNAVAILABLE =
  "Nothing was signed: this site's server could not confirm how many VESTS the HP amount is worth. Try again.";

/**
 * Makes the browser's API node answer a `total_vesting_fund_hive` 50 times lower than the stub's,
 * so HP converted with figures the page reads from it (as signing read them before) would sign 50
 * times the VESTS. Only the page's requests are rewritten: the wallet's server reads the stub node
 * as it is.
 */
export const lowerBrowserVestingFund = (page: Page) =>
  page.route(`http://127.0.0.1:${FIXTURE_API_PORT}/**`, async (route) => {
    const body = route.request().postData() ?? '';
    if (!body.includes('get_dynamic_global_properties')) return route.fallback();
    const response = await route.fetch();
    const answer = await response.json();
    const fund = answer.result.total_vesting_fund_hive;
    fund.amount = (BigInt(fund.amount) / BROWSER_FUND_DIVISOR).toString();
    await route.fulfill({ response, json: answer });
  });

/** Makes the wallet's `GET /api/vesting-totals` fail, as when the server cannot reach the operator's nodes. */
export const failVestingTotalsRoute = (page: Page) =>
  page.route('**/api/vesting-totals', (route) => route.fulfill({ status: 503, json: { error: { message: 'down' } } }));

/** Checks the read-only fields of a power down or delegate confirmation hold `values`, in order. */
export const expectConfirmationValues = async (confirm: Locator, values: string[]) => {
  const fields = confirm.locator('input');
  await expect(fields).toHaveCount(values.length);
  for (const [index, value] of values.entries()) await expect(fields.nth(index)).toHaveValue(value);
};
