/**
 * The text the market page renders for its numbers in the English locale (`formatNumber` of
 * `@ui/lib/locale-format`): digits grouped by commas in threes, then a fixed number of decimals.
 * Order-book and trade data are live, so an amount of 1,000 or more must pass as well.
 */
const groupedDecimal = (decimals: number) => new RegExp(`^\\d{1,3}(,\\d{3})*\\.\\d{${decimals}}$`);

/** HIVE and HBD amounts: three decimals. */
export const MARKET_AMOUNT_FORMAT = groupedDecimal(3);

/** Prices: six decimals. */
export const MARKET_PRICE_FORMAT = groupedDecimal(6);
