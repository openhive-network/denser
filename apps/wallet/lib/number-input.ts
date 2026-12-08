const DECIMAL_NUMBER = /^-?(\d+\.?\d*|\.\d+)$/;

/**
 * The number typed in a number field: NaN for an empty field or text that is not a plain decimal
 * number, so that clearing the field never reads as 0.
 */
export const parseNumberInput = (text: string): number => {
  const trimmed = text.trim();
  return DECIMAL_NUMBER.test(trimmed) ? Number(trimmed) : NaN;
};

/** The text a number field shows for `value`: empty for NaN */
export const numberInputText = (value: number): string => (Number.isNaN(value) ? '' : String(value));
